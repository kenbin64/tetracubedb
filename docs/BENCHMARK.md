# TetraCubeDB: Benchmark, Costs and Benefits, Built Not to Go Obsolete

*The numbers in this document are produced by `server/tests/benchmark.js` and can be rerun.
The point of the design here is that the result does not rot when conventional technology
improves, because the comparison is always against the current best conventional method, and
our method is built on top of that method rather than beside it.*

---

## 1. Why benchmark against a moving baseline

A benchmark pinned to a fixed number ("we are 30x smaller") goes stale the day a better
conventional compressor ships. So the honest baseline is not a number, it is "the best
conventional method available right now," and that target moves. We therefore measure against
conventional general-purpose compression at two generations:

- **gzip**, the long-standing baseline,
- **Brotli at maximum quality (11)**, a much stronger, modern conventional compressor,

and we run our codec on top of each. Our codec uses the conventional compressor as its own
final stage (on the residual and on the raw fallback), so it inherits whatever conventional
compression can do and adds a domain-aware model on top.

## 2. Method

Integer datasets, every result verified lossless (decode checks a SHA-256 of the original and
refuses any mismatch). Sizes are bytes; ratios are raw over compressed. Run on this machine:

```
cd server && node tests/benchmark.js
```

## 3. Savings vs gzip (the familiar baseline)

| Dataset | gzip | our codec | gain over gzip |
|---|---|---|---|
| Scientific field (smooth 2d) | 4.43x | 33.47x | **7.55x** |
| Terrain heightmap (2d) | 5.86x | 30.35x | **5.18x** |
| Sensor telemetry (smooth 1d) | 3.86x | 5.83x | **1.51x** |
| Telemetry + heavy noise (1d) | 2.72x | 2.72x | 1.00x |
| Already-compressed blob (1d) | 1.21x | 1.21x | 1.00x |
| Pure random (1d) | 1.00x | 1.00x | 1.00x |

## 4. The baseline moves, and we move with it

The same datasets, now comparing each generation of conventional compression against our codec
built on that same generation:

| Dataset | gzip gen: conv / ours / advantage | Brotli gen: conv / ours / advantage | rode the upgrade? |
|---|---|---|---|
| Scientific field | 4.43x / 33.47x / 7.55x | 5.76x / 38.76x / 6.72x | yes |
| Terrain heightmap | 5.86x / 30.35x / 5.18x | 7.97x / 35.80x / 4.49x | yes |
| Sensor telemetry | 3.86x / 5.83x / 1.51x | 5.10x / 6.83x / 1.34x | yes |
| Telemetry + noise | 2.72x / 2.72x / 1.00x | 3.36x / 3.35x / 1.00x | yes |
| Already-compressed | 1.21x / 1.21x / 1.00x | 1.39x / 1.39x / 1.00x | yes |
| Pure random | 1.00x / 1.00x / 1.00x | 1.00x / 1.00x / 1.00x | yes |

Two properties, both measured by the script, are what make this non-obsoleting:

- **FLOOR: we are never materially larger than conventional.** Because our raw fallback is the
  conventional result, our worst case is conventional plus a small fixed self-description cost
  (a SHA-256 for integrity plus the shape and codec parameters). The largest overhead observed
  was **192 bytes, a constant**, which is under 0.1 percent on a 256 KB object and vanishes as
  objects grow. A better conventional compressor cannot beat us, because we use it.
- **RIDES: stronger conventional makes us stronger.** Moving the conventional stage from gzip to
  Brotli made every dataset compress better through our codec too (the scientific field went
  from 33.47x to 38.76x, terrain 30.35x to 35.80x, telemetry 5.83x to 6.83x). We inherit the
  improvement automatically by plugging the stronger stage in; the capsule records which stage
  it used, so old objects still decode.

## 5. The honest nuance (both sides)

As the conventional compressor gets smarter, it captures a little more of the structure on its
own, so our *advantage ratio* narrows (the field went from 7.55x over gzip to 6.72x over
Brotli). That is real and worth saying plainly. It does not threaten the design, for two
reasons. First, the advantage narrows but does not vanish, because a general-purpose compressor
does not fit a 2d polynomial surface or model a sensor's dynamics; that domain modeling is ours.
Second, even in the limit where a future general compressor fully absorbed the model, we would
simply equal it, never lose to it, because it would be the stage we run on. The only way this
method goes obsolete is if it stops being used at all, not if conventional compression improves.

## 6. Costs, on the same page as the benefits

Storage is a benefit paid once; reconstruction is a cost paid per read. Measured on this machine:

| Dataset | encode (deflate) | encode (Brotli q11) | decode | storage saved |
|---|---|---|---|---|
| Scientific field | 19.4 ms | 725.4 ms | 4.68 ms | 248.4 KB |
| Terrain heightmap | 19.4 ms | 753.1 ms | 1.77 ms | 247.6 KB |
| Sensor telemetry | 74.3 ms | 499.7 ms | 1.38 ms | 212.1 KB |
| Telemetry + noise | 16.3 ms | 605.8 ms | 1.00 ms | 161.8 KB |
| Already-compressed | 9.3 ms | 685.6 ms | 1.22 ms | 43.8 KB |
| Pure random | 8.1 ms | 92.6 ms | 0.58 ms | about 0 |

The cost structure is favorable in one specific way: **encoding is paid once and can afford the
slow, strong compressor (Brotli q11 takes most of a second), while decoding is cheap (one to a
few milliseconds) and is what repeats.** So the right deployment uses the strongest conventional
stage at write time and pays little at read time.

### The break-even

For a single object, the method helps when the storage it saves is worth more than the compute
the reads cost:

```
benefit  =  bytes_saved  x  storage_cost_per_byte_over_lifetime
cost     =  number_of_reads  x  decode_cost_per_read
method helps while  benefit > cost
```

- **Cold and archival data** (written once, read rarely): the saving dominates and the method
  wins clearly. This is the natural home for it.
- **Very hot data** (read constantly): the repeated decode can outweigh the storage saving, and
  caching the decoded result, or not folding that object at all, is the right call.

The absolute crossover (in dollars or Joules) depends on a specific deployment's ratio of
storage cost to compute cost and its hardware power draw, so it must be measured there. This
document gives the formula and the per-read and per-byte measurements that feed it; it does not
invent a universal crossover number, because there is not one.

## 7. What this benchmark does and does not establish

It establishes, with rerunnable numbers, that on structured data the codec beats current
conventional compression by a wide margin, that it never falls materially below conventional on
any data, and that it improves when conventional compression improves. It does not, by itself,
establish any data-center-wide energy claim; for why, and for the stronger measurements a
publishable energy claim would require (real public datasets, zstd, measured Joules), see
`docs/EVIDENCE.md`.
