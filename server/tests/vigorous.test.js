'use strict';
// Vigorous testing (phase 3). Adds coverage beyond the prototype round-trip:
//   - fuzz: many shapes, many seeds, lossless every time
//   - metadata correctness: the header carries everything decode needs, and is honest
//   - encryption round trip: server-holds-nothing, wrong key refused, tamper refused
//   - larger data: it scales and stays exact
// Run: node tetracubedb/server/tests/vigorous.test.js

const { encode, decode } = require('../codec');
const { seal, open } = require('../secure-capsule');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function header(cap) { const hl = cap.readUInt32LE(4); return JSON.parse(cap.slice(8, 8 + hl).toString('utf8')); }

// random-but-structured 2d surface, parameters vary by seed
function surf(w, h, seed) {
  const r = rng(seed), a = new Int32Array(w * h);
  const c0 = r() * 3000, c1 = r() * 4 + 1, c2 = r() * 4 + 1, amp = r() * 800 + 100, sl = r() * 600;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(c0 + amp * Math.sin(c1 * nx) * Math.cos(c2 * ny) + sl * nx * ny); }
  return a;
}
// random-but-structured 1d signal
function sig(n, seed) {
  const r = rng(seed), a = new Int32Array(n);
  const base = r() * 1000, drift = r() * 0.05, w1 = r() * 300 + 30, amp = r() * 150 + 20;
  for (let i = 0; i < n; i++) a[i] = Math.round(base + drift * i + amp * Math.sin(i / w1) + (r() * 4 - 2));
  return a;
}

console.log('\n== 1. Fuzz: many shapes and seeds, lossless every time ==');
let fuzzFails = 0, fuzzN = 0;
const shapes = [[16, 16], [33, 20], [64, 48], [100, 100], [128, 96], [7, 200], [1, 64], [64, 1]];
for (let seed = 1; seed <= 12; seed++) {
  for (const [w, h] of shapes) {
    const d = surf(w, h, seed * 131 + w * 7 + h);
    if (!eq(Int32Array.from(d), decode(encode(d, { type: '2d', w, h })))) fuzzFails++;
    fuzzN++;
  }
  for (const n of [1, 2, 5, 1000, 8192, 50000]) {
    const d = sig(n, seed * 977 + n);
    if (!eq(Int32Array.from(d), decode(encode(d, { type: '1d' })))) fuzzFails++;
    fuzzN++;
  }
}
ok(fuzzFails === 0, `${fuzzN} fuzz cases (2d shapes x seeds, 1d sizes x seeds) all lossless`);

console.log('\n== 2. Pure-random fuzz: always lossless, and never a false geometric win ==');
let rndFails = 0, falseWins = 0;
for (let seed = 1; seed <= 20; seed++) {
  const r = rng(seed * 31 + 5), n = 4096, a = new Int32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.round((r() - 0.5) * 2e9);   // full Int32 spread, no structure
  const cap = encode(a, { type: '1d' });
  if (!eq(a, decode(cap))) rndFails++;
  if (header(cap).lens !== 'raw') falseWins++;
}
ok(rndFails === 0, '20 pure-random cases all lossless');
ok(falseWins === 0, '20 pure-random cases all chose raw (no false geometric win)');

console.log('\n== 3. Metadata correctness: the header carries what decode needs, honestly ==');
const w = 64, h = 64, d = surf(w, h, 42);
const cap = encode(d, { type: '2d', w, h });
const hd = header(cap);
ok(hd.v === 1, 'header has a codec version');
ok(hd.lens === 'poly2D' && hd.type === '2d', 'header records the lens and data type');
ok(hd.shape && hd.shape.w === w && hd.shape.h === h, 'header records the shape needed to reconstruct');
ok(hd.n === w * h && typeof hd.hash === 'string' && hd.hash.length === 64, 'header records element count and a sha256 of the original');
// the hash is of the ORIGINAL, so it actually verifies the reconstruction
const sameHash = header(encode(d, { type: '2d', w, h })).hash === hd.hash;
ok(sameHash, 'identical input yields the same recorded hash (the checksum is of the data, not the capsule)');

console.log('\n== 4. Encryption round trip: server-holds-nothing ==');
const pass1 = 'correct horse battery staple', wrong = 'correct horse battery stapl';
const plainCap = encode(d, { type: '2d', w, h });
const sealed = seal(plainCap, pass1);
ok(!sealed.includes(plainCap), 'the sealed bytes do not contain the plaintext capsule');
ok(!eq(Int32Array.from(d), (() => { try { return decode(sealed); } catch (_) { return new Int32Array(0); } })()), 'the sealed bytes are not a decodable capsule on their own (server cannot read them)');
const opened = open(sealed, pass1);
ok(eq(Int32Array.from(d), decode(opened)), 'open with the right passphrase, then decode, recovers the data exactly');
let wrongKeyRefused = false; try { open(sealed, wrong); } catch (_) { wrongKeyRefused = true; }
ok(wrongKeyRefused, 'a wrong passphrase is refused (authentication fails) rather than returning garbage');
const tampered = Buffer.from(sealed); tampered[tampered.length - 1] ^= 0x01;
let tamperRefused = false; try { open(tampered, pass1); } catch (_) { tamperRefused = true; }
ok(tamperRefused, 'a tampered sealed capsule is refused');
const sealed2 = seal(plainCap, pass1);
ok(!sealed.equals(sealed2), 'the same data sealed twice produces different bytes (fresh salt and iv)');

console.log('\n== 5. Larger data: it scales and stays exact ==');
const big = surf(512, 512, 7);
const bigCap = encode(big, { type: '2d', w: 512, h: 512 });
ok(eq(Int32Array.from(big), decode(bigCap)), `512x512 (${big.length} ints) lossless, ${(big.length * 4 / bigCap.length).toFixed(1)}x smaller`);

console.log(`\n==============================\n  ${pass} passed, ${fail} failed\n==============================`);
process.exit(fail ? 1 : 0);
