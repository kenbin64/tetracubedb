'use strict';
// Hardening (phase 4). Proves the codec refuses what would silently corrupt data,
// guards its version, stays all-or-nothing, and reports an honest decode-latency number
// so the real-time goal is bounded by a measured figure, not a claim.
// Run: node tetracubedb/server/tests/hardening.test.js

const { encode, decode } = require('../codec');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
const throws = (fn) => { try { fn(); return false; } catch (_) { return true; } };
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function field(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny); } return a; }

console.log('\n== 1. No silent data loss: non-integers and out-of-range are refused ==');
ok(throws(() => encode([1, 2.5, 3], { type: '1d' })), 'a float value is refused (would otherwise be truncated and lost)');
ok(throws(() => encode([1, 3e9, 3], { type: '1d' })), 'an out-of-Int32-range value is refused');
ok(throws(() => encode([1, NaN, 3], { type: '1d' })), 'NaN is refused');
ok(!throws(() => encode([1, 2, 3], { type: '1d' })), 'ordinary integers are accepted');

console.log('\n== 2. Shape validation: a 2d shape that does not match is refused ==');
ok(throws(() => encode(field(8, 8), { type: '2d', w: 8, h: 9 })), 'a 2d shape whose w*h != length is refused');
ok(throws(() => encode(field(8, 8), { type: '2d', w: 0, h: 8 })), 'a non-positive dimension is refused');
ok(!throws(() => encode(field(8, 8), { type: '2d', w: 8, h: 8 })), 'a matching 2d shape is accepted');

console.log('\n== 3. Version guard: a future capsule version is refused, not misread ==');
const cap = encode(field(16, 16), { type: '2d', w: 16, h: 16 });
const hl = cap.readUInt32LE(4);
const hs = cap.slice(8, 8 + hl).toString('utf8').replace('"v":1', '"v":9');
ok(Buffer.byteLength(hs, 'utf8') === hl, 'version edit keeps the header length (test precondition)');
const future = Buffer.concat([cap.slice(0, 8), Buffer.from(hs, 'utf8'), cap.slice(8 + hl)]);
ok(throws(() => decode(future)), 'a capsule with an unknown version is refused');

console.log('\n== 4. All-or-nothing: a malformed capsule never yields partial data ==');
ok(throws(() => decode(Buffer.from('not a capsule at all'))), 'garbage in is refused, no partial output');
ok(throws(() => decode(cap.slice(0, cap.length - 5))), 'a truncated capsule is refused');

console.log('\n== 5. Decode-latency budget: an honest measured number, not a speed claim ==');
const big = field(256, 256);
const bigCap = encode(big, { type: '2d', w: 256, h: 256 });
const N = 50;
decode(bigCap); // warm up
const t0 = process.hrtime.bigint();
for (let i = 0; i < N; i++) decode(bigCap);
const t1 = process.hrtime.bigint();
const msPer = Number(t1 - t0) / 1e6 / N;
ok(eq(Int32Array.from(big), decode(bigCap)), '256x256 still decodes exactly');
console.log(`  INFO decode latency: ${msPer.toFixed(2)} ms for 65536 ints (${(65536 / (msPer / 1000) / 1e6).toFixed(1)}M ints/sec) on this machine`);
ok(msPer < 250, `decode latency is bounded and measured (${msPer.toFixed(2)} ms < 250 ms budget)`);

console.log(`\n==============================\n  ${pass} passed, ${fail} failed\n==============================`);
process.exit(fail ? 1 : 0);
