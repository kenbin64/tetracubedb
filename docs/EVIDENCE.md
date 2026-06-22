# TetraCubeDB: Evidence and Honest Claims

*Written to answer one question without flattering anyone: does storing the pattern instead
of the bytes actually help, and how much, and where does it stop helping. Show, not tell.
Every number here is produced by a script in this repository and can be rerun.*

*Reproduce: `node server/tests/benchmark.js` (the table below), `node server/tests/codec.test.js`,
`node server/tests/vigorous.test.js`, `node server/tests/hardening.test.js` (lossless and
safety), `node server/tests/ingestor.test.js` (form detection).*

---

## 1. The measured result

The honest test is not "does it beat raw bytes." Anything beats raw bytes. The honest test
is: does it beat ordinary, off-the-shelf compression (gzip) on the same data, and does it
correctly fail to beat it when the data has no structure to exploit. Measured on this
machine, integers, lossless in every row:

| Dataset | gzip | codec | lens | gain vs gzip |
|---|---|---|---|---|
| Scientific field (smooth 2d) | 4.43x | 33.47x | poly2D | **7.55x** |
| Terrain heightmap (2d) | 5.86x | 30.35x | poly2D | **5.18x** |
| Sensor telemetry (smooth 1d) | 3.86x | 5.83x | predict1D | **1.51x** |
| Telemetry + heavy noise (1d) | 2.72x | 2.72x | raw | 1.00x |
| Already-compressed blob (1d) | 1.21x | 1.21x | raw | 1.00x |
| Pure random (1d) | 1.00x | 1.00x | raw | 1.00x |

"Gain vs gzip" above 1 means the geometric model earned its keep over a generic tool.
At 1.00 it did not, and it says so by falling back to raw rather than inventing a win.

This is the comparison against one baseline. Because the right baseline moves as conventional
technology improves, `docs/BENCHMARK.md` runs the same test against a second, stronger
conventional compressor (Brotli) and shows two things: our result never falls materially below
conventional (our floor is conventional plus a fixed ~192 byte self-description cost), and our
result improves when the conventional stage improves (we ride it rather than competing with it).
That is what keeps the claim from going obsolete.

## 2. What this supports (the narrow claim, and it is real)

On smooth, structured numeric data the approach delivers a large and genuine advantage over
general-purpose compression: several times smaller than gzip on scientific fields and
terrain, a real but modest gain on smooth time series. This class of data is not exotic. It
is most of scientific computing, simulation output, sensor and telemetry archives, medical
and geospatial imaging, and similar. For that class, storing the rule and a thin residual is
a measurable, reproducible, lossless storage win, and a smaller footprint means less disk and
less energy spent holding and moving it. That much is demonstrated, not asserted.

## 3. What this does NOT support (the broad claim, argued against itself)

The tempting statement is "if industry adopted this, the data-farm and power problem is solved
overnight." That statement does not survive scrutiny, and here is the scrutiny, made on
purpose against the conclusion that would please us.

1. **Storage is a minority of where data-center energy goes.** The dominant draws are compute
   and cooling, and the fastest-growing draw is AI compute, not storage. Shrinking stored
   bytes does not touch the compute or the cooling. A method that only addresses storage
   cannot, by arithmetic, "solve" a problem whose larger parts it never reaches.

2. **Decode trades disk energy for processor energy.** In this build the client reconstructs
   the data on every read (the server only serves the capsule). Reconstruction costs CPU, and
   CPU costs power; the cost simply moves to the client rather than disappearing. For data read
   rarely (cold archives) the storage and bandwidth saving wins easily. For data read constantly
   (hot data) the repeated client-side decode can cost more energy than the storage it saved.
   There is a break-even read frequency, and below it the method helps, above it it can hurt.
   Honesty requires naming that break-even, not hiding it.

3. **The win is narrow.** Much of what fills data centers is already high-entropy: video and
   images in their own compressed formats, encrypted blobs, and model weights, all of which
   this method leaves at roughly 1x, as the table shows for the already-compressed row. The
   large multipliers apply to a specific and important class, not to bytes in general.

4. **The fair baseline is stronger than gzip.** We beat gzip on structured data, which is the
   right first comparison, but the rigorous baseline is modern compression (such as zstd at
   high levels) and domain formats (Parquet for columns, FITS for astronomy, and so on). The
   claim is only as strong as the baseline it beats, and the next measurement must be against
   those, on real public datasets, not synthetic ones.

5. **"Overnight" and "industry adopts" are not technical claims.** Even an excellent method
   diffuses slowly, and adoption is not evidence of physics.

## 4. The honest verdict

There is a real, measured, reproducible storage-compression advantage on an important class of
structured data, large enough to matter for the storage and transmission of that class. There
is no demonstrated basis for the claim that this alone solves data-center energy, because the
larger energy costs are compute and cooling, the server-side decode adds compute, and much
stored data is outside the class that benefits. The right framing is the modest true one: a
strong, lossless, domain-aware storage codec that meaningfully reduces the footprint of
structured scientific and sensor data, offered through a familiar database, with the cost
moved to reconstruction compute. That is genuinely useful and genuinely defensible. The
sweeping version is not.

## 5. Is this just telling Ken what he wants to hear?

The question deserves a direct answer because it was asked directly. The guard against that is
built into this document: the numbers are generated by a script anyone can run, not quoted from
memory; the limits in section 3 are stated against the flattering conclusion, not around it; the
no-win rows are reported as no-win; and the next required measurement (against zstd and domain
formats on real data) is named even though it could weaken the result. A claim that can be
rerun, that names its own break-even, and that lists the data it fails on is the opposite of a
hallucination. If a future measurement against a stronger baseline shrinks the gain, this
document should be updated to say so, in the same plain terms.

## 6. What would make it peer-reviewable

A submission-grade version needs, at minimum:

- **Real datasets, public and cited**, across the claimed class (scientific fields, terrain,
  sensor archives) and outside it (already-compressed media), so the boundary is shown, not
  described.
- **A stronger baseline**: zstd at high level and the relevant domain format, alongside gzip.
- **Lossless verification** of every reconstruction, by checksum, reported as a pass rate
  (this repository already enforces it: decode verifies a SHA-256 of the original and refuses
  any mismatch).
- **Cost accounting**: encode and decode time and energy (CPU-seconds, and Joules where it can
  be measured), so the storage saving and the compute cost are on the same page.
- **A net-energy model** with the break-even read frequency made explicit, so a reader can see
  for which workloads the method saves energy and for which it does not.
- **Declared scope**: the data classes where it wins and where it does not, stated up front.

Until those are in hand, the claim that travels is the narrow one in section 2 and the verdict
in section 4. Nothing larger should leave this document without the measurement that earns it.
