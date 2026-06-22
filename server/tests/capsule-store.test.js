'use strict';
// End-to-end store integration: put -> backend -> get, lossless through the store layer.
// Uses the in-memory backend so it runs without the native database; the SQLite backend
// is the same interface, so this proves the integration logic the server depends on.
// Run: node tetracubedb/server/tests/capsule-store.test.js

const { createStore, createMemoryBackend } = require('../capsule-store');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function field(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny); } return a; }
function telemetry(n) { const a = new Int32Array(n), r = rng(7); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.02 * i + 120 * Math.sin(i / 200) + (r() * 6 - 3)); return a; }

const backend = createMemoryBackend();
const store = createStore(backend);

console.log('\n== Store integration: write, read back, lossless through the store ==');

const f = field(128, 128);
const rf = store.put('grid/field-a', f, { type: '2d', w: 128, h: 128 });
ok(eq(Int32Array.from(f), store.get('grid/field-a')), `2d field stored and read back exactly (lens=${rf.lens}, ${rf.bytes}B for ${f.length * 4}B raw)`);

const tel = telemetry(20000);
const rt = store.put('series/sensor-1', tel, { type: '1d' });
ok(eq(Int32Array.from(tel), store.get('series/sensor-1')), `1d telemetry stored and read back exactly (lens=${rt.lens}, ${rt.bytes}B for ${tel.length * 4}B raw)`);

console.log('\n== Store semantics: keys, info, update, delete, miss ==');
ok(store.has('grid/field-a') && store.has('series/sensor-1'), 'has() reports stored keys');
ok(store.keys().length === 2, 'keys() lists both objects');
const info = store.info('grid/field-a');
ok(info && info.lens === 'poly2D' && info.n === f.length, 'info() returns lens and element count without decoding');
ok(store.get('does/not/exist') === null, 'a missing key returns null, not an error');

// update in place: overwrite with new data, read the new data
const f2 = field(128, 128).map(v => v + 1000);
store.put('grid/field-a', f2, { type: '2d', w: 128, h: 128 });
ok(eq(Int32Array.from(f2), store.get('grid/field-a')) && store.keys().length === 2, 'overwriting a key replaces its data and does not add a key');

ok(store.del('series/sensor-1') === true && !store.has('series/sensor-1') && store.keys().length === 1, 'del() removes an object');

console.log('\n== Integrity through the store: a tampered capsule is refused on read ==');
const cap = backend.get('grid/field-a');
cap[cap.length - 1] ^= 0xff;   // corrupt the stored bytes directly
let refused = false; try { store.get('grid/field-a'); } catch (_) { refused = true; }
ok(refused, 'reading a corrupted stored object throws rather than returning wrong data');

console.log(`\n==============================\n  ${pass} passed, ${fail} failed\n==============================`);
process.exit(fail ? 1 : 0);
