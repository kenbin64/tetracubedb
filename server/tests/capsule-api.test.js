'use strict';
// The dataset API in the serve-the-capsule model: the server stores (encoding) and serves
// the capsule; it does NOT decode on read. The client reconstructs it, decrypting first if
// sealed. Tested against the in-memory backend; codec.decode and secure.open stand in for
// the client here (the real zero-install client decoder is proven in client-decode.test.mjs).
// Run: node tetracubedb/server/tests/capsule-api.test.js

const { datasetOps } = require('../capsule_api');
const { createMemoryBackend } = require('../capsule-store');
const codec = require('../codec');
const secure = require('../secure-capsule');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function eqArr(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function field(w, h) { const a = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a.push(Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny)); } return a; }

const ops = datasetOps(createMemoryBackend());

// stand-in for the client: fetch the served capsule, decrypt if sealed, then decode
function clientRead(key, passphrase) {
  const out = ops.fetchCapsule(key);
  if (!out) return null;
  let cap = out.capsule;
  if (out.info.sealed) cap = secure.open(cap, passphrase);
  return Array.from(codec.decode(cap));
}

console.log('\n== Server stores and serves the capsule; the client decodes ==');
const values = field(64, 64);
const s = ops.store('sci::field-1', values, { shape: { w: 64, h: 64 } });
ok(s.structured && s.storedBytes < s.rawBytes, `stored "${s.form}" (${s.ratio.toFixed(1)}x, ${s.storedBytes}B for ${s.rawBytes}B)`);
const served = ops.fetchCapsule('sci::field-1');
ok(served && Buffer.isBuffer(served.capsule) && served.info.lens, 'GET serves the raw capsule and info, with no server-side decode');
ok(eqArr(values, clientRead('sci::field-1')), 'the client reconstructs the original from the served capsule');

console.log('\n== Sealed: server serves ciphertext it cannot read, the client decrypts then decodes ==');
const ss = ops.store('sci::secret-1', values, { shape: { w: 64, h: 64 }, passphrase: 'open sesame' });
ok(ss.sealed, 'storing with a passphrase marks it sealed');
ok(ops.fetchCapsule('sci::secret-1').info.sealed, 'the server serves it marked sealed (it holds nothing it can read)');
ok(eqArr(values, clientRead('sci::secret-1', 'open sesame')), 'the client decrypts with the passphrase, then decodes, to the original');
let wrong = false; try { clientRead('sci::secret-1', 'wrong'); } catch (_) { wrong = true; }
ok(wrong, 'a wrong passphrase fails on the client; the server never held the key');

console.log('\n== No-structure path, info without decoding, and delete ==');
let s2 = 12345; const r = () => { s2 = (s2 * 1664525 + 1013904223) >>> 0; return s2 / 4294967296; };
const noise = []; for (let i = 0; i < 4096; i++) noise.push(Math.round((r() - 0.5) * 2e9));
const ns = ops.store('misc::noise', noise);
ok(!ns.structured && ns.lens === 'raw', 'random data is stored raw and reported as no win');
ok(eqArr(noise, clientRead('misc::noise')), 'random data round-trips exactly');
const info = ops.info('sci::field-1');
ok(info && info.lens && info.n === values.length, 'info() reports lens and count without decoding');
ok(ops.del('sci::field-1') && ops.fetchCapsule('sci::field-1') === null, 'delete removes the dataset');

console.log('\n== Two ways: server-decode and client-decode agree, both lossless ==');
const tw = field(48, 48);
ops.store('cmp::field', tw, { shape: { w: 48, h: 48 } });
const serverSide = Array.from(ops.decodeOnServer('cmp::field'));   // server reconstructs from the capsule
const clientSide = clientRead('cmp::field');                       // client reconstructs from the same package
ok(eqArr(tw, serverSide), 'server-decode reconstructs the original exactly');
ok(eqArr(tw, clientSide), 'client-decode reconstructs the original exactly');
ok(eqArr(serverSide, clientSide), 'the two decode paths produce byte-identical results');
let serverSealedFailed = false; try { ops.decodeOnServer('sci::secret-1'); } catch (_) { serverSealedFailed = true; }
ok(serverSealedFailed, 'a sealed capsule cannot be decoded on the server (only the client, with the passphrase)');

console.log('\n== Input validation flows through (no silent data loss) ==');
let floatRejected = false; try { ops.store('bad::floats', [1, 2.5, 3]); } catch (_) { floatRejected = true; }
ok(floatRejected, 'non-integer values are refused at the API layer too');

console.log(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
