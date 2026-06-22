'use strict';
// The mirrored generator: the same predictor reflected through one (multiplicative) sits
// beside the one reflected through zero (additive). Each is lossless; the encoder keeps
// whichever leaves the thinner seam. This proves the inverse twin earns its place on
// multiplicative data and stays out of the way on additive data.
// Run: node tetracubedb/server/tests/mirror.test.js

const { encode, decode } = require('../codec');

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };
function eq(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function lensOf(cap) { const hl = cap.readUInt32LE(4); return JSON.parse(cap.slice(8, 8 + hl).toString('utf8')).lens; }
function ratio(data, cap) { return (data.length * 4) / cap.length; }

// multiplicative: a constant-ratio (compound / exponential) series. additive prediction
// cannot fold this (it is not linear); the ratio prediction can.
function compound(n, start, rate) { const a = new Int32Array(n); let v = start; for (let i = 0; i < n; i++) { a[i] = Math.round(v); v *= rate; } return a; }
// additive: linear trend plus sinusoid, the home ground of the difference predictor.
function additive(n) { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = Math.round(500 + 0.3 * i + 80 * Math.sin(i / 90)); return a; }

console.log('\n== Multiplicative data: the inverse twin wins and folds where the additive lens cannot ==');
const comp = compound(10000, 5000, 1.001);
const cCap = encode(comp, { type: '1d' });
ok(lensOf(cCap) === 'predictMul', `compound series chose predictMul (the ratio mirror), ${ratio(comp, cCap).toFixed(1)}x`);
ok(eq(Int32Array.from(comp), decode(cCap)), 'compound series round-trips exactly (lossless)');

console.log('\n== Additive data: the inverse twin stays out of the way ==');
const add = additive(10000);
const aCap = encode(add, { type: '1d' });
ok(lensOf(aCap) === 'predict1D', `linear+sine series chose predict1D (the difference mirror), ${ratio(add, aCap).toFixed(1)}x`);
ok(eq(Int32Array.from(add), decode(aCap)), 'additive series round-trips exactly (lossless)');

console.log('\n== The void of the multiplicative mirror (division by zero) is handled, still lossless ==');
const withZeros = new Int32Array([10, 0, 5, 0, 0, 7, 14, 28, 0, 3]);
const zCap = encode(withZeros, { type: '1d' });
ok(eq(Int32Array.from(withZeros), decode(zCap)), 'a series containing zeros round-trips exactly (no divide-by-zero break)');

console.log('\n== Both mirrors are exact inverses: encode then decode is identity ==');
for (const [name, d] of [['compound', comp], ['additive', add]]) {
  ok(eq(Int32Array.from(d), decode(encode(d, { type: '1d' }))), `${name}: inverse of forward returns the original`);
}

console.log(`\n==============================\n  ${pass} passed, ${fail} failed\n==============================`);
process.exit(fail ? 1 : 0);
