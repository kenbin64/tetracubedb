'use strict';
/**
 * TETRACUBEDB CODEC - store the rule and the residual, reconstruct exactly.
 *
 * Lossless by construction: a lens predicts the data from a compact rule, the
 * residual is the exact difference, and decode = predict + residual, verified
 * against a hash of the original. Built from the geo-compress geometric lenses
 * (the rule fit) and the bfx-convert capsule semantics (hash verify, raw
 * fallback, all-or-nothing). The honest scope holds: it wins on structured data
 * and correctly does not win on random data, where it falls back to raw.
 *
 * Lenses:
 *   poly2D    - per-block degree-2 surface fit (fields, heightmaps, images)
 *   predict1D - second-difference predictive coding (smooth signals, telemetry)
 *   raw       - no model; carries the data so a capsule never grows much
 *
 * Capsule (Buffer): MAGIC | u32 headerLen | header(JSON) | u32 ruleLen | rule | residual
 *   header = { v, lens, type, shape, B, Q, n, dtype, hash }
 *
 * Integer data only (Int32 range). Node 18+, standard zlib + crypto.
 */
const zlib = require('zlib');
const crypto = require('crypto');

const MAGIC = Buffer.from('TQB1');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Pluggable entropy stage for the rule and residual. The capsule records which one it
// used, so the format is non-obsoleting: plug in a stronger conventional compressor and
// every new capsule gets smaller, while capsules written earlier still decode with the
// compressor they named. Our floor is always the conventional result (the raw fallback
// uses the same stage), so we can never do worse than the status quo we ride on top of.
const COMP = {
  deflate: {
    // zlib 'deflate' (RFC 1950, with header), NOT raw deflate. This is the format the
    // web-standard DecompressionStream('deflate') accepts, so the zero-install client
    // decoder works on Node 18+ and in every browser. Raw deflate ('deflate-raw') is only
    // accepted by DecompressionStream from Node 21.2 onward, which would break older clients.
    pack: (buf) => zlib.deflateSync(buf, { level: 9 }),
    unpack: (buf) => zlib.inflateSync(buf),
  },
  brotli: {
    pack: (buf) => zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }),
    unpack: (buf) => zlib.brotliDecompressSync(buf),
  },
};
const DEFAULT_COMP = 'deflate';
const i32buf = (arr) => Buffer.from(Int32Array.from(arr).buffer);
// copy out of a possibly-unaligned slice into a fresh Int32Array
const bufToI32 = (buf) => { const a = new Int32Array(buf.length / 4); for (let i = 0; i < a.length; i++) a[i] = buf.readInt32LE(i * 4); return a; };

// ---- least squares for a degree-2 surface (6 coeffs) ------------------------
function solve6(M, b) {
  const n = 6, A = M.map((r, i) => Array.from(r).concat(b[i]));
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-9) continue;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let i = 0; i < n; i++) x[i] = Math.abs(A[i][i]) < 1e-9 ? 0 : A[i][n] / A[i][i];
  return x;
}

// predict one block's value from its 6 quantized coeffs (identical in fit + decode)
function blockPredict(qc, xx, yy, bw, bh, Q) {
  const x = bw > 1 ? xx / (bw - 1) * 2 - 1 : 0, y = bh > 1 ? yy / (bh - 1) * 2 - 1 : 0;
  return Math.round((qc[0] + qc[1] * x + qc[2] * y + qc[3] * x * y + qc[4] * x * x + qc[5] * y * y) / Q);
}

// ---- poly2D: fit the rule (coeffs) and the full prediction ------------------
function poly2Dfit(data, w, h, B, Q) {
  const coeffs = [], pred = new Int32Array(w * h);
  for (let by = 0; by < h; by += B) for (let bx = 0; bx < w; bx += B) {
    const bw = Math.min(B, w - bx), bh = Math.min(B, h - by);
    const M = Array.from({ length: 6 }, () => new Float64Array(6)), rhs = new Float64Array(6);
    for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
      const x = bw > 1 ? xx / (bw - 1) * 2 - 1 : 0, y = bh > 1 ? yy / (bh - 1) * 2 - 1 : 0;
      const phi = [1, x, y, x * y, x * x, y * y], v = data[(by + yy) * w + (bx + xx)];
      for (let a = 0; a < 6; a++) { rhs[a] += phi[a] * v; for (let b2 = 0; b2 < 6; b2++) M[a][b2] += phi[a] * phi[b2]; }
    }
    const qc = solve6(M, rhs).map(v => Math.round(v * Q));     // the rule, stored AND used to predict
    for (const v of qc) coeffs.push(v);
    for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) pred[(by + yy) * w + (bx + xx)] = blockPredict(qc, xx, yy, bw, bh, Q);
  }
  return { coeffs, pred };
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

// ---- predict1D: second-difference predictor (rule is fixed, no coeffs) ------
function predict1Dresidual(data) {
  const n = data.length, res = new Int32Array(n);
  if (n > 0) res[0] = data[0]; if (n > 1) res[1] = data[1] - data[0];
  for (let i = 2; i < n; i++) res[i] = data[i] - (2 * data[i - 1] - data[i - 2]);
  return res;
}
function predict1Dreconstruct(res) {
  const n = res.length, out = new Int32Array(n);
  if (n > 0) out[0] = res[0]; if (n > 1) out[1] = out[0] + res[1];
  for (let i = 2; i < n; i++) out[i] = (2 * out[i - 1] - out[i - 2]) + res[i];
  return out;
}

// ---- the same predictor, mirrored through one instead of zero ----------------
// The additive predictor above is the two opposed directions meeting at the void at zero:
// minus to fold, plus to unfold, continuing the difference. This twin is the identical
// structure mirrored through one: it continues the ratio instead of the difference
// (geometric, not arithmetic). It is lossless for the same reason as its twin, the residual
// is the exact integer difference and the prediction uses only already-reconstructed values,
// so the decoder reproduces it bit for bit. Zero is the void of this mirror (division),
// guarded by holding the last value.
function mulPredict(a, b) {
  if (b === 0) return a;
  return Math.round((a * a) / b);   // a * (a / b): continue the ratio; deterministic on both sides
}
function predictMulResidual(data) {
  const n = data.length, res = new Int32Array(n);
  if (n > 0) res[0] = data[0]; if (n > 1) res[1] = data[1] - data[0];
  for (let i = 2; i < n; i++) res[i] = data[i] - mulPredict(data[i - 1], data[i - 2]);
  return res;
}
function predictMulReconstruct(res) {
  const n = res.length, out = new Int32Array(n);
  if (n > 0) out[0] = res[0]; if (n > 1) out[1] = out[0] + res[1];
  for (let i = 2; i < n; i++) out[i] = mulPredict(out[i - 1], out[i - 2]) + res[i];
  return out;
}

// ---- input validation: refuse silent data loss ------------------------------
// The codec stores integers in Int32 range. Anything else (a float, an out-of-range
// value) would be silently truncated by the conversion and lost while the round trip
// still "passed" against the truncated hash. So reject it up front, loudly, and tell
// the caller to quantize first. Int32Array input is integer and in range by its type.
const I32_LO = -2147483648, I32_HI = 2147483647;
function assertEncodable(data, meta) {
  if (!(data instanceof Int32Array)) {
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`value at index ${i} is not an integer; the codec stores integers, quantize first`);
      if (v < I32_LO || v > I32_HI) throw new Error(`value at index ${i} (${v}) is out of Int32 range`);
    }
  }
  if (meta.type === '2d') {
    if (!Number.isInteger(meta.w) || !Number.isInteger(meta.h) || meta.w <= 0 || meta.h <= 0) throw new Error('2d encoding requires positive integer w and h');
    if (meta.w * meta.h !== data.length) throw new Error(`2d shape ${meta.w}x${meta.h} does not match data length ${data.length}`);
  }
}

// ---- the residual as edges: code only where it is nonzero -------------------
// The smooth rule paints the fill; the residual is the edges. Where the residual is
// sparse, its energy concentrated at boundaries, coding only the nonzero positions (as
// gaps) and their values lets it stand on a thinner seam than deflating it flat. Layout:
// [n, nz] then nz gap-deltas then nz values, all i32, then the compressor on top.
function sparseSerialize(res) {
  const idx = [], val = []; let last = -1;
  for (let i = 0; i < res.length; i++) if (res[i] !== 0) { idx.push(i - last); last = i; val.push(res[i]); }
  return Buffer.concat([Buffer.from(Int32Array.from([res.length, idx.length]).buffer), i32buf(idx), i32buf(val)]);
}
function sparseDeserialize(buf) {
  const n = buf.readInt32LE(0), nz = buf.readInt32LE(4), out = new Int32Array(n);
  const idxOff = 8, valOff = 8 + nz * 4; let pos = -1;
  for (let k = 0; k < nz; k++) { pos += buf.readInt32LE(idxOff + k * 4); out[pos] = buf.readInt32LE(valOff + k * 4); }
  return out;
}
// pack a residual the smaller of two ways: flat, or as edges. Never worse than flat.
function packResidual(C, resArr) {
  const denseBuf = C.pack(i32buf(resArr));
  const sparseBuf = C.pack(sparseSerialize(resArr));
  return sparseBuf.length < denseBuf.length ? { buf: sparseBuf, rescode: 'sparse' } : { buf: denseBuf, rescode: 'dense' };
}

// ---- capsule assembly -------------------------------------------------------
function pack(header, ruleBuf, residualBuf) {
  const h = Buffer.from(JSON.stringify(header), 'utf8');
  const hl = Buffer.alloc(4); hl.writeUInt32LE(h.length, 0);
  const rl = Buffer.alloc(4); rl.writeUInt32LE(ruleBuf.length, 0);
  return Buffer.concat([MAGIC, hl, h, rl, ruleBuf, residualBuf]);
}

/**
 * encode(data, meta) -> Buffer capsule
 *   data: Int32Array or number[]  (integer values)
 *   meta: { type:'2d', w, h, B?, Q? } | { type:'1d' } | { type:'raw' }  plus optional { dtype }
 * Chooses the requested lens, then keeps whichever is smaller: that lens or raw.
 */
function encode(data, meta = {}) {
  assertEncodable(data, meta);
  const arr = data instanceof Int32Array ? data : Int32Array.from(data);
  const n = arr.length;
  const dataBuf = i32buf(arr);
  const hash = sha(dataBuf);
  const dtype = meta.dtype || 'i32';
  const B = meta.B || 16, Q = meta.Q || 16;
  const comp = COMP[meta.comp] ? meta.comp : DEFAULT_COMP;
  const C = COMP[comp];

  const candidates = [];   // each carries its raw residual array; packing picks flat vs edges

  if (meta.type === '2d' && meta.w && meta.h) {
    const { coeffs, pred } = poly2Dfit(arr, meta.w, meta.h, B, Q);
    const residual = new Int32Array(n); for (let i = 0; i < n; i++) residual[i] = arr[i] - pred[i];
    candidates.push({ lens: 'poly2D', shape: { w: meta.w, h: meta.h }, ruleArr: coeffs, resArr: residual });
  } else if (meta.type === '1d') {
    candidates.push({ lens: 'predict1D', shape: { n }, ruleArr: null, resArr: predict1Dresidual(arr) });   // mirror through zero
    candidates.push({ lens: 'predictMul', shape: { n }, ruleArr: null, resArr: predictMulResidual(arr) }); // mirror through one
  }
  // raw fallback always available: the conventional result, our guaranteed floor
  candidates.push({ lens: 'raw', shape: { n }, ruleArr: null, resArr: arr });

  let best = null;
  for (const c of candidates) {
    const ruleBuf = c.ruleArr ? C.pack(i32buf(c.ruleArr)) : Buffer.alloc(0);
    const { buf: resBuf, rescode } = packResidual(C, c.resArr);
    const header = { v: 1, lens: c.lens, type: meta.type || 'raw', shape: c.shape, B, Q, n, dtype, comp, rescode, hash };
    const cap = pack(header, ruleBuf, resBuf);
    if (!best || cap.length < best.length) best = cap;
  }
  return best;
}

/**
 * decode(capsule) -> Int32Array, verified byte-for-byte against the stored hash.
 * Throws (never returns partial/corrupt data) if anything fails to verify.
 */
function decode(capsule) {
  if (!capsule.slice(0, 4).equals(MAGIC)) throw new Error('not a TetraCubeDB capsule');
  const headerLen = capsule.readUInt32LE(4);
  const header = JSON.parse(capsule.slice(8, 8 + headerLen).toString('utf8'));
  if (header.v !== 1) throw new Error('unsupported capsule version: ' + header.v);
  const comp = header.comp || DEFAULT_COMP;
  const C = COMP[comp];
  if (!C) throw new Error('unknown compressor: ' + comp);
  const rescode = header.rescode || 'dense';
  let off = 8 + headerLen;
  const ruleLen = capsule.readUInt32LE(off); off += 4;
  const rule = capsule.slice(off, off + ruleLen); off += ruleLen;
  const residual = capsule.slice(off);
  const resArr = rescode === 'sparse' ? sparseDeserialize(C.unpack(residual)) : bufToI32(C.unpack(residual));

  let out;
  if (header.lens === 'raw') {
    out = resArr;
  } else if (header.lens === 'predict1D') {
    out = predict1Dreconstruct(resArr);
  } else if (header.lens === 'predictMul') {
    out = predictMulReconstruct(resArr);
  } else if (header.lens === 'poly2D') {
    const coeffs = bufToI32(C.unpack(rule));
    const pred = poly2Dpredict(coeffs, header.shape.w, header.shape.h, header.B, header.Q);
    out = new Int32Array(header.n); for (let i = 0; i < header.n; i++) out[i] = pred[i] + resArr[i];
  } else {
    throw new Error('unknown lens: ' + header.lens);
  }
  if (out.length !== header.n) throw new Error('length mismatch on decode');
  if (sha(i32buf(out)) !== header.hash) throw new Error('hash mismatch: reconstruction is NOT byte-identical');
  return out;
}

module.exports = { encode, decode, MAGIC, COMPRESSORS: Object.keys(COMP), poly2Dfit };
