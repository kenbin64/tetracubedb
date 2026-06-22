// tests/client-decode.test.mjs
// Proves the zero-install client decoder (client/decode.js, web-standard APIs only)
// reconstructs exactly what the server encoder (codec.js) produced, with no library.
// This is the "server serves the pattern, the client reads it with nothing installed"
// path, validated headless because Node exposes the same DecompressionStream and
// crypto.subtle the browser does.
// Run: node tests/client-decode.test.mjs   (from tetracubedb/server)
import { createRequire } from 'module';
import { decode } from '../../client/decode.js';
const require = createRequire(import.meta.url);
const { encode } = require('../codec.js');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function rng(s) { return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function field(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny); } return a; }
function telemetry(n) { const a = new Int32Array(n), r = rng(7); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.02 * i + 120 * Math.sin(i / 200) + (r() * 6 - 3)); return a; }
function compound(n) { const a = new Int32Array(n); let v = 5000; for (let i = 0; i < n; i++) { a[i] = Math.round(v); v *= 1.001; } return a; }
function steps(n, segs) { const a = new Int32Array(n); let v = 1000; for (let i = 0; i < n; i++) { if (i % Math.floor(n / segs) === 0) v = 500 + ((i * 2654435761) >>> 8) % 4000; a[i] = v; } return a; }
function randomFull(n) { const a = new Int32Array(n), r = rng(99); for (let i = 0; i < n; i++) a[i] = Math.round((r() - 0.5) * 2e9); return a; }

console.log('\n== zero-install client decode matches the server encoder, every lens ==');
const cases = [
  ['2d field (poly2D)', field(128, 128), { type: '2d', w: 128, h: 128 }],
  ['1d telemetry (predict1D)', telemetry(8000), { type: '1d' }],
  ['compound (predictMul)', compound(8000), { type: '1d' }],
  ['edge-heavy (sparse residual)', steps(8192, 40), { type: '1d' }],
  ['random (raw)', randomFull(4096), { type: '1d' }],
];
for (const [name, data, meta] of cases) {
  const cap = encode(data, meta);            // server-side encode (Node)
  const back = await decode(cap);            // client-side decode (web standards only)
  ok(eq(Int32Array.from(data), back), `${name}: client reconstructs the server capsule exactly`);
}

console.log('\n== integrity travels with the package: a tampered capsule is refused on the client ==');
const cap = encode(field(64, 64), { type: '2d', w: 64, h: 64 });
const tampered = Uint8Array.from(cap); tampered[tampered.length - 1] ^= 0xff;
let refused = false; try { await decode(tampered); } catch (_) { refused = true; }
ok(refused, 'the client refuses a corrupted capsule (the checksum is in the package)');

console.log('\n== honest limit: a brotli capsule asks for a bundled decoder, it does not silently fail ==');
const brotliCap = encode(telemetry(2000), { type: '1d', comp: 'brotli' });
let asked = false; try { await decode(brotliCap); } catch (e) { asked = e.message.includes('brotli'); }
ok(asked, 'a brotli capsule reports it needs a bundled brotli decoder (zero-install path is deflate)');

console.log(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
