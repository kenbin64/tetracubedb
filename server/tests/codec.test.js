'use strict';
// Round-trip and honesty tests for the TetraCubeDB codec.
// Proves: lossless byte-for-byte on every case, geometric win on structured data,
// honest raw fallback on random data, and correct handling of edge shapes.
// Run: node tetracubedb/server/tests/codec.test.js

const { encode, decode } = require('../codec');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };

function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function lensOf(cap) { const hl = cap.readUInt32LE(4); return JSON.parse(cap.slice(8, 8 + hl).toString('utf8')).lens; }
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// ---- datasets (structured numeric, integer-quantized) ----
function field(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny + 300 * Math.cos(4 * nx + ny)); } return a; }
function heightmap(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(1500 + 800 * Math.sin(2 * nx) + 600 * Math.cos(1.7 * ny) + 200 * Math.sin(6 * nx) * Math.sin(5 * ny)); } return a; }
function telemetry(n) { const a = new Int32Array(n), r = rng(7); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.02 * i + 120 * Math.sin(i / 200) + 40 * Math.sin(i / 47) + (r() * 6 - 3)); return a; }
function noisy(n) { const a = new Int32Array(n), r = rng(11); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.02 * i + 120 * Math.sin(i / 200) + (r() * 200 - 100)); return a; }
function randomData(n) { const a = new Int32Array(n), r = rng(99); for (let i = 0; i < n; i++) a[i] = Math.round(r() * 4000); return a; }

function roundTrip(name, data, meta) {
  const cap = encode(data, meta);
  const back = decode(cap);
  const lossless = eq(Int32Array.from(data), back);
  const raw = data.length * 4;
  const ratio = cap.length ? raw / cap.length : 1;
  ok(lossless, `${name}: lossless round trip (${data.length} ints, lens=${lensOf(cap)}, ${raw}B raw -> ${cap.length}B, ${ratio.toFixed(1)}x)`);
  return { cap, lossless, raw, ratio, lens: lensOf(cap) };
}

console.log('\n== 1. Structured data: lossless, and the geometric lens wins ==');
const f = roundTrip('Scientific field 256x256', field(256, 256), { type: '2d', w: 256, h: 256 });
ok(f.lens === 'poly2D' && f.ratio > 1.5, 'field uses poly2D and beats raw');
const t = roundTrip('Terrain heightmap 256x256', heightmap(256, 256), { type: '2d', w: 256, h: 256 });
ok(t.lens === 'poly2D' && t.ratio > 1.5, 'terrain uses poly2D and beats raw');
const s = roundTrip('Sensor telemetry 65k', telemetry(1 << 16), { type: '1d' });
ok(s.lens === 'predict1D' && s.ratio > 1.5, 'telemetry uses predict1D and beats raw');

console.log('\n== 2. The honest middle and the honest non-win ==');
roundTrip('Telemetry + heavy noise 65k', noisy(1 << 16), { type: '1d' });
const rnd = roundTrip('Random control 65k', randomData(1 << 16), { type: '1d' });
ok(rnd.lens === 'raw', 'random data correctly falls back to raw (no false geometric win)');

console.log('\n== 3. Edge cases: lossless on awkward shapes and values ==');
ok(eq(Int32Array.from([]), decode(encode([], { type: '1d' }))), 'empty array round-trips');
ok(eq(Int32Array.from([42]), decode(encode([42], { type: '1d' }))), 'single element round-trips');
ok(eq(Int32Array.from([5, 9]), decode(encode([5, 9], { type: '1d' }))), 'two elements round-trip');
const small = field(3, 3); ok(eq(Int32Array.from(small), decode(encode(small, { type: '2d', w: 3, h: 3 }))), '3x3 block (smaller than block size) round-trips');
const odd = field(17, 17); ok(eq(Int32Array.from(odd), decode(encode(odd, { type: '2d', w: 17, h: 17 }))), '17x17 (partial blocks, not a multiple of 16) round-trips');
const flat = new Int32Array(64 * 64).fill(7); const flatRT = roundTrip('Constant 64x64', flat, { type: '2d', w: 64, h: 64 }); ok(flatRT.lossless && flatRT.ratio > 10, 'constant field round-trips and compresses greatly');
const negs = new Int32Array(1000); for (let i = 0; i < 1000; i++) negs[i] = Math.round(100 * Math.sin(i / 10) - 5000); ok(eq(negs, decode(encode(negs, { type: '1d' }))), 'negative values round-trip');

console.log('\n== 4. Integrity: a tampered capsule is refused, never silently wrong ==');
const cap = encode(field(64, 64), { type: '2d', w: 64, h: 64 });
const tampered = Buffer.from(cap); tampered[tampered.length - 1] ^= 0xff;   // flip a residual byte
let refused = false; try { decode(tampered); } catch (_) { refused = true; }
ok(refused, 'a corrupted capsule throws (hash verify) rather than returning wrong data');

console.log(`\n==============================\n  ${pass} passed, ${fail} failed\n==============================`);
process.exit(fail ? 1 : 0);
