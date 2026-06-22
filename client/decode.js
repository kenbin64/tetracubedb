// tetracubedb/client/decode.js
//
// The universal, zero-install decoder. It reconstructs a TetraCubeDB capsule using
// ONLY web-standard APIs that every modern browser already has: DecompressionStream,
// crypto.subtle, and DataView. No library, no native module, no build step. The same
// file runs in the browser and in Node 18+, because both expose those standards.
//
// This is the client side of "the server stores and serves the pattern, the client
// reconstructs it." The rules needed to rebuild the data travel inside the capsule
// header (lens, shape, parameters, compressor, residual coding, and a checksum), so a
// page that includes this small decoder can read the data with nothing installed.
//
// Honest scope: the zero-install path requires the capsule's compressor to be 'deflate'
// (decoded by the native DecompressionStream). A 'brotli' capsule needs a small bundled
// brotli decoder, so for no-install serving the data is stored with deflate.
//
// Capsule layout (bytes): "TQB1" | u32 headerLen | header(JSON) | u32 ruleLen | rule | residual
// header = { v, lens, type, shape, B, Q, n, dtype, comp, rescode, hash }

const MAGIC = 'TQB1';

function u32le(bytes, off) {
  return (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0;
}
function bytesToI32(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Int32Array(bytes.byteLength >> 2);
  for (let i = 0; i < out.length; i++) out[i] = dv.getInt32(i * 4, true);
  return out;
}
function i32ToBytes(arr) {
  const out = new Uint8Array(arr.length * 4);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < arr.length; i++) dv.setInt32(i * 4, arr[i], true);
  return out;
}

async function inflate(bytes, comp) {
  if (!comp || comp === 'deflate') {
    // 'deflate' (zlib/RFC 1950) is accepted by DecompressionStream on Node 18+ and every
    // browser. We deliberately do NOT use 'deflate-raw', which only exists from Node 21.2.
    const ds = new DecompressionStream('deflate');
    const ab = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(ab);
  }
  if (comp === 'brotli') throw new Error('brotli capsule needs a bundled brotli decoder; serve deflate for zero-install decode');
  throw new Error('unknown compressor: ' + comp);
}
// Web Crypto is a global in browsers and in Node 20+. Node 18 lacks the global, so fall back
// to its built-in Web Crypto. The dynamic import is only ever reached under Node (a browser
// takes the first branch), so the browser path stays zero-install with nothing to fetch.
let _subtle;
async function subtleCrypto() {
  if (_subtle) return _subtle;
  if (typeof crypto !== 'undefined' && crypto.subtle) _subtle = crypto.subtle;
  else _subtle = (await import('node:crypto')).webcrypto.subtle;
  return _subtle;
}
async function sha256hex(bytes) {
  const subtle = await subtleCrypto();
  const h = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- the pure-math reconstruction (identical arithmetic to the encoder) ------
function blockPredict(qc, xx, yy, bw, bh, Q) {
  const x = bw > 1 ? (xx / (bw - 1)) * 2 - 1 : 0, y = bh > 1 ? (yy / (bh - 1)) * 2 - 1 : 0;
  return Math.round((qc[0] + qc[1] * x + qc[2] * y + qc[3] * x * y + qc[4] * x * x + qc[5] * y * y) / Q);
}
function poly2Dpredict(coeffs, w, h, B, Q) {
  const pred = new Int32Array(w * h); let ci = 0;
  for (let by = 0; by < h; by += B) for (let bx = 0; bx < w; bx += B) {
    const bw = Math.min(B, w - bx), bh = Math.min(B, h - by);
    const qc = coeffs.slice(ci, ci + 6); ci += 6;
    for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) pred[(by + yy) * w + (bx + xx)] = blockPredict(qc, xx, yy, bw, bh, Q);
  }
  return pred;
}
function predict1Dreconstruct(res) {
  const n = res.length, out = new Int32Array(n);
  if (n > 0) out[0] = res[0]; if (n > 1) out[1] = out[0] + res[1];
  for (let i = 2; i < n; i++) out[i] = (2 * out[i - 1] - out[i - 2]) + res[i];
  return out;
}
function mulPredict(a, b) { if (b === 0) return a; return Math.round((a * a) / b); }
function predictMulReconstruct(res) {
  const n = res.length, out = new Int32Array(n);
  if (n > 0) out[0] = res[0]; if (n > 1) out[1] = out[0] + res[1];
  for (let i = 2; i < n; i++) out[i] = mulPredict(out[i - 1], out[i - 2]) + res[i];
  return out;
}
function sparseDeserialize(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getInt32(0, true), nz = dv.getInt32(4, true), out = new Int32Array(n);
  const idxOff = 8, valOff = 8 + nz * 4; let pos = -1;
  for (let k = 0; k < nz; k++) { pos += dv.getInt32(idxOff + k * 4, true); out[pos] = dv.getInt32(valOff + k * 4, true); }
  return out;
}

// ---- decode(capsule) -> Int32Array, verified, or throws -----------------------
export async function decode(capsule) {
  const bytes = capsule instanceof Uint8Array ? capsule : new Uint8Array(capsule);
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== MAGIC) throw new Error('not a TetraCubeDB capsule');
  const headerLen = u32le(bytes, 4);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLen)));
  if (header.v !== 1) throw new Error('unsupported capsule version: ' + header.v);
  let off = 8 + headerLen;
  const ruleLen = u32le(bytes, off); off += 4;
  const rule = bytes.subarray(off, off + ruleLen); off += ruleLen;
  const residual = bytes.subarray(off);
  const rescode = header.rescode || 'dense';

  const resBytes = await inflate(residual, header.comp);
  const resArr = rescode === 'sparse' ? sparseDeserialize(resBytes) : bytesToI32(resBytes);

  let out;
  if (header.lens === 'raw') out = resArr;
  else if (header.lens === 'predict1D') out = predict1Dreconstruct(resArr);
  else if (header.lens === 'predictMul') out = predictMulReconstruct(resArr);
  else if (header.lens === 'poly2D') {
    const coeffs = bytesToI32(await inflate(rule, header.comp));
    const pred = poly2Dpredict(coeffs, header.shape.w, header.shape.h, header.B, header.Q);
    out = new Int32Array(header.n);
    for (let i = 0; i < header.n; i++) out[i] = pred[i] + resArr[i];
  } else throw new Error('unknown lens: ' + header.lens);

  if (out.length !== header.n) throw new Error('length mismatch on decode');
  if ((await sha256hex(i32ToBytes(out))) !== header.hash) throw new Error('hash mismatch: reconstruction is NOT byte-identical');
  return out;
}

export default { decode };
