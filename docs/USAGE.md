# TetraCubeDB: Using the Dataset API

*How to store a numeric dataset as a pattern and read it back exactly. Plain and honest:
what it is good at, and what it is not.*

---

## What it does for you

You send a list of integers. The server studies the shape of the data, stores it as a
compact rule plus a small residual instead of the raw bytes, and hands it back to you exactly,
bit for bit, whenever you ask. No special software on your side: the server encodes when you
store and decodes when you read.

On smooth, structured data this is much smaller on disk than the raw numbers, and meaningfully
smaller than ordinary compression (measured several times smaller than gzip on scientific
fields and terrain). On data with no structure, such as already-compressed or random data, it
does not shrink, and it tells you so rather than pretending. See `docs/EVIDENCE.md` for the
numbers.

## What it does not do

- It is **not faster** than a plain store. It trades reconstruction compute for smaller storage.
- It does **not** shrink random or already-compressed data. There is no free lunch.
- In the default seamless mode the server reconstructs your data, so it **can read it**. If you
  need the server to be unable to read it, use the passphrase option below.

## Authentication

Every call needs an API client. An admin issues you a `client_id` and `api_key`. Send them as
the server expects (see your deployment's auth header). All dataset calls are namespaced, and
you may only use namespaces your client is permitted.

## Store a dataset

```
POST /v1/dataset/:namespace/:key
Content-Type: application/json

{ "values": [ ...integers... ], "shape": { "w": 256, "h": 256 } }
```

- `values` is required: an array of integers (in 32-bit range). Floats or out-of-range values
  are refused on purpose, so data is never silently rounded or wrapped and lost.
- `shape` is optional. Supply `{ w, h }` for 2d data (a field, a heightmap, an image plane) so
  the server can use the 2d model. Omit it for a 1d series; the server treats it as a signal.

Response:

```
{ "ok": true, "key": "...", "lens": "poly2D",
  "form": "structured 2d field", "structured": true,
  "n": 65536, "rawBytes": 262144, "storedBytes": 7816, "ratio": 33.5, "sealed": false }
```

`lens` tells you which model was used (`poly2D`, `predict1D`, or `raw`). `raw` with
`structured: false` means there was no pattern to exploit, stored honestly as-is.

## Read a dataset

```
GET /v1/dataset/:namespace/:key
```

Returns the capsule, not the decoded values: `{ "ok": true, "capsule": "<base64>", "sealed":
false, "lens": "poly2D", "n": 65536, "bytes": 7816 }`. The server does not decode. You
reconstruct the data on your side with the zero-install decoder (`client/decode.js`): base64
decode the capsule to bytes, decrypt it first if it is sealed, then `decode(bytes)`. The
decoder uses only standard browser APIs (no install), verifies the checksum that travels
inside the capsule, and refuses to return anything that does not match. The win of getting the
small capsule instead of the full data is the saved bandwidth; the cost is a little decode
work on your side.

## Metadata without reading the data

```
GET /v1/dataset/:namespace/:key/info   ->  { lens, type, n, bytes, sealed }
```

## Delete

```
DELETE /v1/dataset/:namespace/:key
```

## Optional: encrypt at rest (the server cannot read it)

Add a passphrase header on store:

```
x-capsule-passphrase: your secret phrase
```

When you store with a passphrase, the dataset is sealed (encrypted) at rest and marked
`sealed`, and the server never stores the passphrase. On read the server serves the sealed
bytes it cannot read; you decrypt them on your side with the same passphrase, then decode. So
the passphrase is sent only on store, never on read. The honest cost: if you lose the
passphrase the data is unrecoverable, which is the price of the server being unable to read it.
(For full end-to-end where the server never sees the passphrase at all, seal on the client
before storing; that is the stronger mode and is the natural next step.)

## Which data benefits

- **Wins a lot:** scientific fields, simulation output, terrain and heightmaps, images as
  numeric planes, smooth sensor and telemetry archives.
- **Wins a little:** noisy but still trending time series.
- **Does not win:** random data, encrypted blobs, and data already in a compressed format
  (these come back at about 1x, stored raw, and reported as such).
