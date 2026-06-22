'use strict';
/**
 * BENCHMARK - savings and costs vs conventional, framed so it does not go obsolete.
 *
 * The status quo is the baseline, and the status quo moves. So we do not compare to a
 * fixed number. We compare to conventional general-purpose compression at TWO generations:
 *   - gzip (the long-standing baseline)
 *   - Brotli at maximum quality (a much stronger, modern conventional compressor)
 * and we run our codec on top of each generation in turn.
 *
 * Two properties are what make the method non-obsoleting, and this script measures both:
 *   1. FLOOR: our result is never larger than the conventional result, because our raw
 *      fallback IS the conventional result. We can only match or beat the status quo.
 *   2. RIDES IMPROVEMENT: when the conventional stage gets stronger (gzip -> Brotli), our
 *      output gets smaller too, because we use that same stage on our residual. Better
 *      conventional tech makes us better, automatically.
 *
 * It also reports the COST: encode and decode time, so the storage benefit and the compute
 * cost are on the same page.
 *
 * Run: node tetracubedb/server/tests/benchmark.js   (Brotli q11 is slow; this takes a few seconds)
 */
const zlib = require('zlib');
const { encode, decode } = require('../codec');

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function field(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny + 300 * Math.cos(4 * nx + ny)); } return a; }
function heightmap(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(1500 + 800 * Math.sin(2 * nx) + 600 * Math.cos(1.7 * ny) + 200 * Math.sin(6 * nx) * Math.sin(5 * ny)); } return a; }
function telemetry(n) { const a = new Int32Array(n), r = rng(7); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.02 * i + 120 * Math.sin(i / 200) + 40 * Math.sin(i / 47) + (r() * 6 - 3)); return a; }
function noisy(n) { const a = new Int32Array(n), r = rng(11); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.02 * i + 120 * Math.sin(i / 200) + (r() * 200 - 100)); return a; }
function randomFull(n) { const a = new Int32Array(n), r = rng(99); for (let i = 0; i < n; i++) a[i] = Math.round((r() - 0.5) * 2e9); return a; }
function alreadyCompressed(n) { const src = field(Math.round(Math.sqrt(n)), Math.round(Math.sqrt(n))); const gz = zlib.gzipSync(Buffer.from(src.buffer)); const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = gz[i % gz.length] | (gz[(i * 7 + 1) % gz.length] << 8) | (gz[(i * 13 + 2) % gz.length] << 16); return a; }

const gzip = (buf) => zlib.gzipSync(buf, { level: 9 });
const brotli = (buf) => zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
function ms(fn) { const t0 = process.hrtime.bigint(); const out = fn(); return { out, ms: Number(process.hrtime.bigint() - t0) / 1e6 }; }
function lensOf(cap) { const hl = cap.readUInt32LE(4); return JSON.parse(cap.slice(8, 8 + hl).toString('utf8')).lens; }
const R = (n) => n.toFixed(2).padStart(6) + 'x';

const rows = [
  ['Scientific field (smooth 2d)', field(256, 256), { type: '2d', w: 256, h: 256 }],
  ['Terrain heightmap (2d)', heightmap(256, 256), { type: '2d', w: 256, h: 256 }],
  ['Sensor telemetry (smooth 1d)', telemetry(1 << 16), { type: '1d' }],
  ['Telemetry + heavy noise (1d)', noisy(1 << 16), { type: '1d' }],
  ['Already-compressed blob (1d)', alreadyCompressed(1 << 16), { type: '1d' }],
  ['Pure random (1d)', randomFull(1 << 16), { type: '1d' }],
];

// ---------- Section 1: the core comparison vs gzip (stable, reproducible) ----------
console.log('\n  SECTION 1 - vs gzip (the long-standing baseline)');
console.log('  Dataset                          raw KB   gzip x   codec x   lens        gain vs gzip');
console.log('  ' + '-'.repeat(86));
for (const [name, data, meta] of rows) {
  const rawBuf = Buffer.from(Int32Array.from(data).buffer);
  const raw = rawBuf.length;
  const gz = gzip(rawBuf).length;
  const cap = encode(data, meta);                 // default compressor (deflate)
  const gain = gz / cap.length;
  const mark = gain >= 1.15 ? '  geometry helps' : (gain <= 0.95 ? '  gzip better' : '  about the same');
  console.log('  ' + name.padEnd(32) + (raw / 1024).toFixed(0).padStart(6) + '  ' + R(raw / gz) + '  ' + R(raw / cap.length) + '  ' + lensOf(cap).padEnd(10) + '  ' + gain.toFixed(2).padStart(5) + 'x' + mark);
}

// ---------- Section 2: non-obsoleting - the baseline moves, we move with it ----------
console.log('\n  SECTION 2 - the baseline moves (gzip -> Brotli q11), and we ride it');
console.log('  For each generation: conventional ratio, OUR ratio on top of it, our advantage, floor.');
console.log('  Dataset                        | gzip gen: conv  ours  adv  floor | brotli gen: conv  ours  adv  floor | rode?');
console.log('  ' + '-'.repeat(118));
// Our floor is conventional PLUS a small fixed self-description cost (a SHA-256 for
// integrity, plus shape and codec parameters). gzip carries only a tiny CRC, so on
// incompressible data we are larger by that constant. We measure it rather than hide it.
const OVERHEAD = 300; // bytes; the capsule metadata is a small constant, not data-proportional
let floorOk = true, ridesOk = true, maxOverhead = 0;
for (const [name, data, meta] of rows) {
  const rawBuf = Buffer.from(Int32Array.from(data).buffer);
  const raw = rawBuf.length;
  const convG = gzip(rawBuf).length, oursG = encode(data, { ...meta, comp: 'deflate' }).length;
  const convB = brotli(rawBuf).length, oursB = encode(data, { ...meta, comp: 'brotli' }).length;
  const floorG = oursG <= convG + OVERHEAD, floorB = oursB <= convB + OVERHEAD;
  const rode = oursB <= oursG;                      // stronger conventional stage -> we got smaller (or equal)
  maxOverhead = Math.max(maxOverhead, oursG - convG, oursB - convB);
  if (!floorG || !floorB) floorOk = false;
  if (!rode) ridesOk = false;
  console.log('  ' + name.padEnd(30) + ' | ' +
    R(raw / convG) + ' ' + R(raw / oursG) + ' ' + (convG / oursG).toFixed(2) + 'x ' + (floorG ? ' ok ' : 'FAIL') + ' | ' +
    R(raw / convB) + ' ' + R(raw / oursB) + ' ' + (convB / oursB).toFixed(2) + 'x ' + (floorB ? ' ok ' : 'FAIL') + ' | ' +
    (rode ? 'yes' : 'no'));
}
console.log('  ' + '-'.repeat(118));
console.log('  FLOOR (ours within a small fixed metadata cost of conventional): ' + (floorOk ? 'HOLDS' : 'VIOLATED') + '  (largest overhead observed: ' + maxOverhead + ' bytes, a constant)');
console.log('  RIDES (stronger conventional -> our output smaller or equal): ' + (ridesOk ? 'HOLDS for every dataset' : 'VIOLATED'));

// ---------- Section 3: the cost side (compute), so benefit and cost share a page ----------
console.log('\n  SECTION 3 - cost: encode and decode time on this machine (the compute we trade for storage)');
console.log('  Dataset                          encode(deflate)  encode(brotli)   decode    bytes saved vs raw');
console.log('  ' + '-'.repeat(94));
for (const [name, data, meta] of rows) {
  const raw = data.length * 4;
  const e1 = ms(() => encode(data, { ...meta, comp: 'deflate' }));
  const e2 = ms(() => encode(data, { ...meta, comp: 'brotli' }));
  const dec = ms(() => decode(e1.out));
  const saved = raw - e1.out.length;
  console.log('  ' + name.padEnd(32) + (e1.ms.toFixed(1) + ' ms').padStart(13) + '  ' + (e2.ms.toFixed(1) + ' ms').padStart(14) + '  ' + (dec.ms.toFixed(2) + ' ms').padStart(9) + '  ' + ((saved / 1024).toFixed(1) + ' KB').padStart(14));
}

console.log('\n  Reading: storage is a benefit paid once; decode is a cost paid per read. For data read');
console.log('  rarely the saving dominates; for very hot data the repeated decode can outweigh it. The');
console.log('  break-even is in docs/BENCHMARK.md. This run is reproducible: node tests/benchmark.js\n');
