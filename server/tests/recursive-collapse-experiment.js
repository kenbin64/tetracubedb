'use strict';
/**
 * EXPERIMENT - does the next rung pay. Do the corners converge again.
 *
 * The codec collapses a field to a coefficient field (a corner per block). The question is
 * whether that coefficient field itself folds to a higher corner, and whether climbing is
 * where the leverage is. Two measurements, both honest:
 *   1. the rule vs residual split of a real capsule (where is the weight actually sitting)
 *   2. folding the coefficient field again vs just deflating it (does rung two pay)
 * Run: node tetracubedb/server/tests/recursive-collapse-experiment.js
 */
const zlib = require('zlib');
const { encode, poly2Dfit } = require('../codec');
const deflate = (b) => zlib.deflateRawSync(b, { level: 9 }).length;
const i32 = (a) => Buffer.from(Int32Array.from(a).buffer);
function field(w, h) { const a = new Int32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = x / w, ny = y / h; a[y * w + x] = Math.round(2000 + 900 * Math.sin(3 * nx) * Math.cos(2.5 * ny) + 500 * nx * ny + 300 * Math.cos(4 * nx + ny)); } return a; }

const w = 256, h = 256, B = 16;
const data = field(w, h);

// --- 1. where is the weight: rule vs residual in a real capsule ---
const cap = encode(data, { type: '2d', w, h });
const hl = cap.readUInt32LE(4); const o = 8 + hl; const ruleLen = cap.readUInt32LE(o);
const resLen = cap.length - (o + 4 + ruleLen);
console.log('\n  1. Where the weight sits in a real capsule (256x256 field)');
console.log(`     total capsule: ${cap.length} B   rule: ${ruleLen} B (${(100 * ruleLen / cap.length).toFixed(1)}%)   residual: ${resLen} B (${(100 * resLen / cap.length).toFixed(1)}%)`);
console.log('     The rule is the small part. Climbing folds the rule again, which is the small part.');

// --- 2. does the coefficient field fold again ---
const { coeffs } = poly2Dfit(data, w, h, B, 16);   // 6 coeffs per block
const bx = w / B, by = h / B, nb = bx * by;          // 16 x 16 = 256 corners
const flat = deflate(i32(coeffs));                   // rung 1 only: deflate the corners
let fold = 0;
for (let k = 0; k < 6; k++) {
  const plane = new Int32Array(nb);
  for (let b = 0; b < nb; b++) plane[b] = coeffs[b * 6 + k];   // one coefficient across all corners
  const r = poly2Dfit(plane, bx, by, B, 16);                    // fold the plane to a higher corner
  const res2 = new Int32Array(nb); for (let i = 0; i < nb; i++) res2[i] = plane[i] - r.pred[i];
  fold += deflate(i32(r.coeffs)) + deflate(i32(res2));
}
console.log('\n  2. Does the field of corners fold again (rung two)');
console.log(`     rung 1 (deflate the corners):        ${flat} B`);
console.log(`     rung 2 (fold the corners, then code): ${fold} B`);
const gain = flat / fold;
console.log(`     ${gain > 1.05 ? 'rung two pays: ' + gain.toFixed(2) + 'x on the rule' : (gain < 0.95 ? 'rung two costs more than it saves' : 'rung two is about even')}`);

// --- 3. what climbing rung two does to the whole capsule ---
const saved = flat - fold;
console.log('\n  3. Effect on the whole capsule');
console.log(`     best case saving from rung two: ${saved > 0 ? saved : 0} B out of ${cap.length} B  (${(100 * Math.max(0, saved) / cap.length).toFixed(2)}%)`);
console.log('     The leverage is in the residual (the void/edges), not in climbing the rule.\n');
