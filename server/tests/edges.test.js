'use strict';
// The residual-as-edges coder, through the real codec: chosen where the residual is sparse
// (edges), not chosen where it is dense (smooth), lossless either way. This is "one supports
// the other" made operative: the smooth rule and the edge residual brace on a thinner seam.
// Run: node tetracubedb/server/tests/edges.test.js

const { encode, decode } = require('../codec');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function hdr(cap) { const hl = cap.readUInt32LE(4); return JSON.parse(cap.slice(8, 8 + hl).toString('utf8')); }
function ratio(data, cap) { return (data.length * 4) / cap.length; }

function steps(n, segs) { const a = new Int32Array(n); let v = 1000; for (let i = 0; i < n; i++) { if (i % Math.floor(n / segs) === 0) v = 500 + ((i * 2654435761) >>> 8) % 4000; a[i] = v; } return a; }
function smooth(n) { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.3 * i + 80 * Math.sin(i / 90) + 30 * Math.sin(i / 13)); return a; }

console.log('\n== Edge-heavy data: the codec codes the residual as edges, and stays lossless ==');
const e = steps(16384, 40);
const eCap = encode(e, { type: '1d' });
ok(hdr(eCap).rescode === 'sparse', `piecewise-constant residual coded as edges (rescode=sparse), ${ratio(e, eCap).toFixed(0)}x`);
ok(eq(Int32Array.from(e), decode(eCap)), 'edge-heavy data round-trips exactly');

console.log('\n== Smooth data: edges are not the right brace, the codec falls back to flat ==');
const s = smooth(16384);
const sCap = encode(s, { type: '1d' });
ok(hdr(sCap).rescode === 'dense', 'smooth residual coded flat (rescode=dense), edges correctly not chosen');
ok(eq(Int32Array.from(s), decode(sCap)), 'smooth data round-trips exactly');

console.log('\n== The choice never hurts: it is the smaller of flat and edges ==');
ok(ratio(e, eCap) > ratio(s, sCap), 'the edge-heavy case, which the edges brace, ends up the more compressible of the two');

console.log(`\n==============================\n  ${pass} passed, ${fail} failed\n==============================`);
process.exit(fail ? 1 : 0);
