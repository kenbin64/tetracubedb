'use strict';
/**
 * AI INGESTOR - observe the form, then store it.
 *
 * The honest engineering: the ingestor profiles incoming data (its range, its
 * smoothness, whether it carries exploitable structure), decides which form fits
 * (a 2d field, a 1d signal, or no structure worth modeling), routes it to the
 * matching lens, and reports plainly when there is nothing to exploit so the system
 * never overclaims a win it did not earn.
 *
 * What it does NOT do, stated on purpose: it does not understand the data, and it does
 * not invent a dimensionality the data did not declare. A flat array does not carry its
 * own width; a 2d shape must be known or supplied, not guessed into existence. The
 * ingestor measures form; it does not hallucinate it. That distinction is the honesty.
 *
 * (The larger framing - a system that watches for pattern and form rather than merely
 * holding bytes - is the motivating idea. The claim made here is only the measured one.)
 */
const codec = require('./codec');

// mean absolute second difference, normalized by spread: ~0 is smooth, larger is rougher
function roughness(a) {
  const n = a.length;
  if (n < 3) return 0;
  let s = 0; for (let i = 2; i < n; i++) s += Math.abs(a[i] - 2 * a[i - 1] + a[i - 2]);
  let mn = a[0], mx = a[0]; for (let i = 0; i < n; i++) { if (a[i] < mn) mn = a[i]; if (a[i] > mx) mx = a[i]; }
  const spread = (mx - mn) || 1;
  return (s / (n - 2)) / spread;
}

// profile the data and propose candidate forms to try
function profile(data, hints = {}) {
  const a = data instanceof Int32Array ? data : Int32Array.from(data);
  const n = a.length;
  let mn = n ? a[0] : 0, mx = n ? a[0] : 0;
  for (let i = 0; i < n; i++) { if (a[i] < mn) mn = a[i]; if (a[i] > mx) mx = a[i]; }
  const candidates = [{ type: '1d' }];
  if (hints.w && hints.h && hints.w * hints.h === n) {
    candidates.push({ type: '2d', w: hints.w, h: hints.h });
  } else if (hints.guess2d && !hints.w) {
    const r = Math.round(Math.sqrt(n));
    if (r >= 2 && r * r === n) candidates.push({ type: '2d', w: r, h: r });   // only when explicitly allowed to guess a square
  }
  return { n, min: mn, max: mx, roughness: roughness(a), candidates };
}

// ingest: profile, try each candidate form, keep the smallest, report honestly
function ingest(data, hints = {}) {
  const p = profile(data, hints);
  let best = null, bestMeta = null;
  for (const meta of p.candidates) {
    const cap = codec.encode(data, meta);
    if (!best || cap.length < best.length) { best = cap; bestMeta = meta; }
  }
  const hl = best.readUInt32LE(4);
  const header = JSON.parse(best.slice(8, 8 + hl).toString('utf8'));
  const raw = data.length * 4;
  const form = header.lens === 'raw'
    ? 'no exploitable structure: stored raw'
    : (header.type === '2d' ? 'structured 2d field' : 'structured 1d signal');
  return {
    capsule: best,
    meta: bestMeta,
    lens: header.lens,
    form,
    structured: header.lens !== 'raw',
    rawBytes: raw,
    storedBytes: best.length,
    ratio: best.length ? raw / best.length : 1,
    profile: p,
  };
}

module.exports = { ingest, profile };
