# TetraCubeDB: Architecture and Honest Specification

*Reference document. Written first, before the prototype, so the build has something to
hold to. Built on the existing Node server (tetracubedb/server) and client
(tetracubedb/client) as they stand.*

---

## 0. Status (as built, June 2026)

The engine is built and tested: 92 passing checks across the server suites (encode/decode
lossless, fuzz, metadata, encryption, hardening, the ingestor, the dataset API, and the
zero-install client decoder). The measured results and the honest limits live in
`docs/EVIDENCE.md`; the cost-and-benefit benchmark is in `docs/BENCHMARK.md`. Run the proof
with `node server/tests/*.test.js` and `node server/tests/benchmark.js`.

**The operating mode is client-side decode: the server encodes on store and SERVES the
capsule; it does NOT decode on read. The client reconstructs the data with a zero-install
decoder (`client/decode.js`) that uses only web-standard browser APIs (DecompressionStream,
crypto.subtle), because the rules to rebuild it travel inside the capsule header.** The
honest consequences, stated plainly so the rest of the document is read in this light:

- The win is **storage and last-mile bandwidth**: the small capsule is what is stored AND
  what travels, not the full data. The cost is a little reconstruction work on the client,
  which is the accepted trade.
- The server spends **no decode CPU**, and when a dataset is sealed the server **cannot read
  it at all** (it is decrypted on the client), so server-holds-nothing is real for sealed
  data rather than aspirational.
- The zero-install path requires the capsule's compressor to be `deflate` (decoded by the
  native DecompressionStream). A `brotli` capsule needs a small bundled brotli decoder, so
  for no-install serving the data is stored with deflate (the codec default).

Components built: `codec.js` (the lossless rule+residual codec), `ingestor.js` (observes the
form and routes to the right lens, honest when there is none), `capsule-store.js` (the store
layer + SQLite backend), `secure-capsule.js` (at-rest encryption with a user-held key),
`capsule_api.js` (the dataset endpoints at `/v1/dataset`, serve-the-capsule), and
`client/decode.js` + `client/json-capsule.js` (the zero-install client decoder and the
JSON-to-capsule bridge). FastTrack v2 is the first app: its game data is stored through the
capsules and read back by the client decoder (`server/tests/fasttrack-bridge.test.mjs`).

## 1. What it is

TetraCubeDB is a store-the-pattern server and database. Instead of holding data as raw
bytes, it holds the generative pattern, the rules, and the residual needed to
reconstruct the data exactly, together with the metadata required to decode it. The data
is unraveled, reconstructed, on the client, in software the user runs, for use and
real-time processing. It also presents a familiar database interface, so administrators
and programmers can work with it like a conventional store, while underneath it is
dimensional, so relational joins are used only when a query genuinely needs them.

The brand idea is the fabric and the fields that carry the edges. The engineering idea
underneath is a lossless codec: store the rule plus a residual, rebuild on demand.

## 2. What it is not (the honest non-claims, kept up front on purpose)

- **It is not faster than a conventional store.** It trades compute for storage: the
  client spends reconstruction compute to save server storage and transmission. The win
  is storage, bandwidth, and privacy when encrypted, never speed. No speed claim is made.
- **It is not universal compression.** The storage win is real only on structured,
  compressible data, and there is always a residual. On random or already-compressed
  data it does not shrink, and it reports that honestly. (Reference: geo-compress
  measured roughly 8.8x on scientific fields, 5.8x on terrain, and 0.9x on random.)
- **Encoding alone does not make the server hold nothing.** Encoded data is still the
  user's data, folded. Server-holds-nothing is true only with encryption where the user
  holds the key, or with self-hosting.
- **It is not dimensional math that magically removes joins.** "No joins" is a
  denormalized, entity-document data model with its own tradeoffs; joins remain available
  when a query needs them.

## 3. The core idea: derive, do not store

For each object: fit a generative rule that predicts most of the data, store the rule and
the seed it needs, compute the residual as the exact difference between the data and what
the rule produces, and store that too. Reconstruction is rule output plus residual, which
equals the original by construction, so it is lossless. The win is the ratio of pattern
to residual: highly structured data is mostly rule and a thin residual and compresses
greatly; random data is all residual and does not compress. There is no free lunch, and
that is stated as a feature.

## 4. Components (mapping to existing code and the working pieces)

- **Server** (tetracubedb/server/): `index.js` (API), `store.js` (the store, extended to
  hold {rules, residual, metadata} per object), `processor.js` (the encode pipeline),
  `manifold_runtime.js` and `gyroid_core.js` (the dimensional substrate), `auth.js`
  (access control).
- **Encoder**: `geo-compress.js` (currently in match-game), the store-the-rule encoder,
  to be integrated into the processor and store.
- **Decoder / unravel**: `bfx-convert.js` (in butterflyfx-storage), the lossless convert
  and reverse, with its atomic all-or-nothing and space-check guards, to be integrated
  into the client decoder.
- **Client** (tetracubedb/client/`tetracube_client.js`): the software the user runs that
  unravels and reconstructs for real-time use, with the download-time decoder.
- **Encryption**: the secure-store pattern (from the agent-addon), encryption at rest
  with a user-held key, to make server-holds-nothing true rather than aspirational.

## 5. Data model and metadata

Each stored object: `{ id, rules, residual, metadata }`, optionally encrypted as a whole.

Metadata is required to reconstruct, and includes at least:
- codec name and version,
- original file type or data type,
- dimensions or shape,
- a checksum of the original (to verify the reconstruction),
- the encoding parameters the decoder needs.

The database layer presents a familiar table or collection interface. Entities are
documents (the existing manifold.entity.json style). Joins are optional; relationships
that are needed are modeled in the entity or resolved at query time.

## 6. The pipeline

1. **Encode** (client or server, to be decided): data -> fit rule + compute residual ->
   `{rules, residual, metadata}` -> optionally encrypt -> hand to store.
2. **Store**: hold the encoded (and encrypted) object plus its metadata.
3. **Retrieve**: send the encoded object and metadata to the client.
4. **Decode / unravel** (client): optionally decrypt -> rule output + residual ->
   reconstruct -> verify against the stored checksum -> usable data for real-time
   processing.

Two safety rules carried from the convert work: reconstruction is atomic, all-or-nothing,
so a failure never yields a partial or corrupt object; and every reconstruction is
verified against the checksum before it is handed to the user.

## 7. Server-holds-nothing

Encryption at rest with a user-held key: the server stores ciphertext it cannot read, the
client holds the key and decrypts then unravels. Or the deployment is self-hosted. Either
way the claim "the server keeps nothing of yours that it can read" becomes literally true.
Without one of these, the server holds the user's data in folded form, and the claim is
not yet earned. This resolves the server-holds-nothing tension flagged in the earlier
audit.

## 8. The database interface

Familiar to administrators and programmers: collections, records, create-read-update-
delete, and queries. Dimensional underneath, with the entity-document model meaning most
reads need no join. The honest tradeoff is the usual one for denormalized stores: fast
reads, and more care needed for cross-entity consistency on writes. Joins are supported
for the cases that truly need them, so nothing is lost, only made optional.

## 9. Honest tradeoffs, summarized

- Compute for storage: smaller and cheaper to move, at the cost of reconstruction compute.
- Storage and bandwidth win on structured data; no win on random or compressed data.
- A residual always exists; lossless is by construction, not by luck.
- Real-time is a goal bounded by decode latency, not a speed claim.
- Joins optional is a data-model choice with a consistency tradeoff, not magic.
- Privacy via encryption with a user-held key, not via encoding alone.

## 10. Claims and non-claims, precise (for any messaging)

**It does:** store the pattern, rules, and residual losslessly; save storage and bandwidth
on structured data; reconstruct on the client for real-time use; keep nothing readable on
the server when encrypted with a user-held key; present a familiar, join-optional
interface.

**It does not:** run faster than a plain store; compress arbitrary or random data; remove
the user's data from the server by encoding alone; or rely on any speed, zero-loss-by-luck,
or zero-anything claim.

## 11. Build phases

1. **Documentation** (this) - the reference.
2. **Prototype** - integrate the encoder into the store and processor, the decoder into
   the client, end to end; a lossless round trip on a real structured dataset; the storage
   ratio measured honestly.
3. **Vigorous testing** - lossless round trip across data types (structured, random, empty,
   very large, edge cases); metadata correctness; atomicity, no partial or corrupt output;
   checksum verification; encryption round trip; failure modes.
4. **Hardening** - error handling and partial-failure safety, space checks, the user-held
   key and access control, versioning and migration, a decode-latency budget for real-time.
5. **Make it real** - productionize and deploy per the deploy topology, with the
   server-holds-nothing posture in place and documentation for users and admins.

## 12. Open decisions to settle before or during the prototype

- Does encoding happen on the client or the server? (Client encoding keeps plaintext off
  the server entirely; server encoding is simpler but holds plaintext briefly.)
- Key management: how the user holds and supplies the key without losing it.
- First target datasets: which structured kinds to prove on first (scientific fields,
  terrain, time series), where the win is real and measurable.
- Query surface: how much of a conventional query language to expose.
- Versioning and migration: how stored objects survive a codec change.
