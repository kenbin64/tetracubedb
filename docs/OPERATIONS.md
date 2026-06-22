# TetraCubeDB: Operations Guide

*For the administrator running the server. How to install, run, secure, back up, and verify it,
with the honest posture stated so nothing is assumed that is not true.*

---

## What runs

A Node service (`server/index.js`): an Express REST API plus a WebSocket server, on port 4747
by default. Storage is SQLite via `better-sqlite3`, a native module that compiles on install.
The dataset capsule engine (codec, ingestor, store, encryption) is pure JavaScript on top of it.

## Requirements

- Node 18 or newer.
- A toolchain for the native build of `better-sqlite3` (on a typical Linux host: `python3`,
  `make`, and a C++ compiler such as `g++`). Without it, `npm install` cannot build the database
  module and the server will not start.

## Install and run

```
cd server
npm install                 # builds better-sqlite3; needs the toolchain above
node index.js               # or: npm start
```

On first boot with no clients, the server prints a bootstrap admin `client_id` and `api_key`
once. Save them immediately; the key is not shown again.

## Configuration (environment)

- `PORT` — listen port (default 4747).
- `DATA_DIR` — where the SQLite file lives (default `/var/lib/tetracubedb`). Keep this
  **outside** the app directory so it survives redeploys.
- `ALLOWED_ORIGINS` — comma-separated CORS allowlist for browser clients.

See `server/.env.example` for the template.

## Verify the build before trusting it

The proof is in the repository and should be rerun on the box after install:

```
cd server
node tests/codec.test.js          # lossless round trip, integrity, edge cases
node tests/vigorous.test.js       # fuzz, metadata, encryption round trip
node tests/hardening.test.js      # input validation, version guard, decode latency
node tests/ingestor.test.js       # form detection
node tests/capsule-api.test.js    # dataset store/fetch/seal logic
node tests/benchmark.js           # codec vs gzip, the honest comparison
```

All test suites should report `0 failed`. The benchmark prints the storage ratios for this
machine; expect large gains on structured data and about 1x on random or compressed data.

## Data model on disk

Dataset capsules live in the `manifold_capsules` table: `key` (namespaced as `ns::key`), the
`capsule` blob, and `lens`, `type`, `n`, `bytes`, `sealed`, and timestamps for listing and
auditing. A sealed row holds ciphertext the server cannot read without the user's passphrase.

## Backups

Back up the SQLite file in `DATA_DIR`. Because data is stored folded (rule plus residual), the
backup is already compact for structured datasets. A capsule is self-describing and
checksummed, so a restored file verifies itself on read; a corrupted capsule is refused rather
than served wrong.

## Security posture (state it plainly)

- **Client-decode model:** the server encodes on store and SERVES the capsule; it does not
  decode on read. Clients reconstruct with the zero-install decoder. For an unsealed dataset the
  server still holds bytes it can decode itself, so an unsealed dataset is not zero-knowledge;
  do not describe it that way.
- **Sealed datasets:** when a client supplies `x-capsule-passphrase` on store, that dataset is
  encrypted at rest (AES-256-GCM, key derived with scrypt) and the server never stores the
  passphrase. The server serves only ciphertext and the client decrypts and decodes, so the
  server genuinely cannot read sealed contents. Losing the passphrase loses the data. (The
  server still sees the passphrase briefly at store time; sealing on the client before storing
  removes even that, and is the stronger end-to-end mode.)
- **Access control:** API clients are namespaced; a client may only touch permitted namespaces.
  API keys are bcrypt-hashed at rest. Issue least-privilege clients; reserve admin clients.
- **Transport:** terminate TLS in front of the service (reverse proxy). The passphrase header
  must only ever travel over TLS.

## Limits to operate within

- Reconstruction costs CPU on every read in this mode. For very hot datasets, weigh the decode
  cost against the storage saving (see `docs/EVIDENCE.md`, the break-even discussion).
- The engine is for integer numeric arrays. Other data types are a future codec, not a current
  claim.
