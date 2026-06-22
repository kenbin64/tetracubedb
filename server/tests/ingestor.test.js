'use strict';
// The ingestor observes the form and routes correctly, and stays honest on no-structure.
// Run: node tetracubedb/server/tests/ingestor.test.js

const { ingest, profile } = require('../ingestor');
const { decode } = require('../codec');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function field(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny); } return a; }
function telemetry(n) { const a = new Int32Array(n), r = rng(7); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.02 * i + 120 * Math.sin(i / 200) + (r() * 6 - 3)); return a; }
function randomFull(n) { const a = new Int32Array(n), r = rng(3); for (let i = 0; i < n; i++) a[i] = Math.round((r() - 0.5) * 2e9); return a; }

console.log('\n== The ingestor detects the form and routes to the right lens ==');
const f = ingest(field(128, 128), { w: 128, h: 128 });
// the ingestor tries the 2d and 1d forms and keeps the smaller; correctness is that it
// found exploitable structure and stayed lossless, whichever lens won.
ok(f.structured && f.ratio > 5 && eq(Int32Array.from(field(128, 128)), decode(f.capsule)), `2d field -> ${f.form} via ${f.lens} (${f.ratio.toFixed(1)}x), lossless`);

const t = ingest(telemetry(20000));
ok(t.lens === 'predict1D' && t.structured && eq(Int32Array.from(telemetry(20000)), decode(t.capsule)), `1d telemetry -> ${t.form} (${t.ratio.toFixed(1)}x), lossless`);

console.log('\n== The ingestor stays honest when there is no structure ==');
const r = ingest(randomFull(20000));
ok(r.lens === 'raw' && !r.structured && eq(Int32Array.from(randomFull(20000)), decode(r.capsule)), `random -> ${r.form}, reported as no win, still lossless`);

console.log('\n== It does not hallucinate a 2d shape it was not given ==');
const p = profile(new Int32Array(10000));   // 100x100 is square, but no hint and no guess flag
ok(p.candidates.length === 1 && p.candidates[0].type === '1d', 'a square-length array with no shape hint is not silently treated as 2d');
const p2 = profile(new Int32Array(10000), { guess2d: true });
ok(p2.candidates.some(c => c.type === '2d' && c.w === 100), 'a 2d guess is offered only when explicitly allowed');

console.log('\n== The profile reports honest structure signals ==');
ok(profile(field(64, 64), { w: 64, h: 64 }).roughness < profile(randomFull(4096)).roughness, 'a smooth field profiles as less rough than random data');

console.log(`\n==============================\n  ${pass} passed, ${fail} failed\n==============================`);
process.exit(fail ? 1 : 0);
