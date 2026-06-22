'use strict';
/**
 * EXPERIMENT - does the residual stand better as edges than as flat bytes.
 *
 * "One supports the other": the rule paints the smooth fill, the residual is the edges,
 * and the two should brace each other. Today we deflate the residual flat. This asks, with
 * numbers and before changing any format, whether coding the residual as edges (sparse:
 * where it is nonzero, and by how much) beats deflating it flat, and on what data.
 *
 * It is a measurement, not a product change. If edges win on edge-heavy data and lose on
 * smooth data, that is the honest result and it tells us exactly where the brace belongs.
 * Run: node tetracubedb/server/tests/edge-residual-experiment.js
 */
const zlib = require('zlib');
const deflate = (buf) => zlib.deflateRawSync(buf, { level: 9 });
const i32 = (arr) => Buffer.from(Int32Array.from(arr).buffer);

// the additive rule's residual (same predictor the codec uses for 1d)
function residual1d(data) {
  const n = data.length, r = new Int32Array(n);
  if (n > 0) r[0] = data[0]; if (n > 1) r[1] = data[1] - data[0];
  for (let i = 2; i < n; i++) r[i] = data[i] - (2 * data[i - 1] - data[i - 2]);
  return r;
}
// flat coding: deflate the residual as-is (what the codec does now)
function dense(res) { return deflate(i32(res)).length; }
// edge coding: keep only the nonzero positions (as gaps) and their values, then deflate
function sparse(res) {
  const idx = [], val = []; let last = -1, nz = 0;
  for (let i = 0; i < res.length; i++) if (res[i] !== 0) { idx.push(i - last); last = i; val.push(res[i]); nz++; }
  const head = i32([res.length, nz]);
  return { bytes: deflate(Buffer.concat([head, i32(idx), i32(val)])).length, density: nz / res.length };
}

// edge-heavy: piecewise-constant, the difference predictor leaves zeros except at the steps
function steps(n, segs) { const a = new Int32Array(n); let v = 1000; for (let i = 0; i < n; i++) { if (i % Math.floor(n / segs) === 0) v = 500 + ((i * 2654435761) >>> 8) % 4000; a[i] = v; } return a; }
// smooth: linear + sinusoid, the residual is small everywhere, not concentrated
function smooth(n) { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.3 * i + 80 * Math.sin(i / 90) + 30 * Math.sin(i / 13)); return a; }
// mixed: smooth regions punctuated by sharp jumps
function mixed(n) { const a = new Int32Array(n); for (let i = 0; i < n; i++) { let v = 1000 + 200 * Math.sin(i / 70); if (i % 800 > 780) v += 3000; a[i] = Math.round(v); } return a; }

const sets = [['Edge-heavy (piecewise constant)', steps(16384, 40)], ['Smooth (linear + sine)', smooth(16384)], ['Mixed (smooth with sharp jumps)', mixed(16384)]];

console.log('\n  Residual coded flat vs coded as edges (after the same additive rule)');
console.log('  Dataset                            nonzero %   flat B   edges B   winner');
console.log('  ' + '-'.repeat(74));
for (const [name, data] of sets) {
  const res = residual1d(data);
  const d = dense(res), s = sparse(res);
  const winner = s.bytes < d * 0.97 ? 'EDGES support it' : (d < s.bytes * 0.97 ? 'flat is better' : 'about the same');
  console.log('  ' + name.padEnd(34) + (s.density * 100).toFixed(1).padStart(7) + '%  ' + String(d).padStart(7) + '  ' + String(s.bytes).padStart(8) + '   ' + winner);
}
console.log('\n  Reading: where the residual is sparse (its energy at the edges), coding it as edges');
console.log('  lets it stand thinner, so the two cards brace on a smaller seam. Where it is dense');
console.log('  (smooth data), flat wins and edges are not the right brace. Honest either way.\n');
