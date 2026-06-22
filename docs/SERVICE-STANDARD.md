# TetraCubeDB Service Standard: Delta-Only, No Duplicates

*Three rules for how the server holds and hands out data: store nothing twice, never re-send
what has not changed, and send only the change when a client already has a base. None of these
is novel; they are standard practice (content-addressed storage, HTTP conditional requests,
binary deltas) applied consistently to the capsule store. Each is a real win only when its
precondition holds, and that honest condition is stated for each.*

---

## 1. No duplicate data (content addressing)

Every stored capsule is addressed by the hash of its bytes. The capsule already carries a
SHA-256 of the original data in its header; the stored object is keyed by the capsule hash.
Identical content is therefore stored exactly once and reference-counted. A name (the
`namespace/key` a user writes to) is a mutable pointer to a content hash, the way a git ref
points to a commit. Storing the same data twice adds a pointer, not bytes.

- **Build:** the store gains a content table (`hash -> capsule bytes, refcount`) and a name
  table (`namespace/key -> hash`). On store, hash the capsule: if the hash already exists, bump
  the refcount and repoint the name; otherwise insert. On overwrite or delete, decrement the old
  hash's refcount and garbage-collect content at refcount zero.
- **Honest tradeoff:** content is immutable. Updating a key writes a new content object and
  repoints the name; the old content lives until its refcount reaches zero. Dedup wins only when
  content actually repeats; unique content gets a hash and a pointer and nothing more.

## 2. Never re-serve static (conditional requests)

Each capsule's ETag is its content hash. A read sends `If-None-Match: <hash the client holds>`;
if that equals the current content hash for the name, the server replies `304 Not Modified`
with no body. Unchanged content is never sent twice.

- **Build:** the GET sets `ETag: <content hash>` and honors `If-None-Match` by returning 304 on
  a match. The client caches capsules by hash. This is plain HTTP, nothing custom.
- **Honest tradeoff:** the client must keep a cache, and the name-to-hash pointer must be current.
  Invalidation is simply repointing the name on write; a stale pointer would serve stale data, so
  the write path must repoint atomically.

## 3. Send only the delta (when versions are close)

When a client holds version A (hash hA) and the current is B (hash hB), the client asks with its
base hA. The server replies with exactly one of:

- **304** if hA equals hB (the client is already current),
- a **binary patch hA to hB** when A and B are close (the small case, the point of this rule),
- the **full B capsule** when there is no base, or A and B are too divergent for a patch to be
  smaller than B.

The patch is a standard binary diff of the capsule bytes (bsdiff-style). Because a capsule is
rule plus residual, there is a tighter option when only the data changed a little and the fitted
rule did not: send just the residual delta, which is then tiny. The client applies the patch to
its cached base capsule, then decodes with the zero-install decoder.

- **Honest tradeoff (no free lunch again):** a delta is smaller than the whole only when B is
  close to A. A wholly different dataset makes the patch as large as the data, so the server
  sends the full capsule instead. Computing and applying patches costs CPU on both ends; it is
  the same trade as the codec, paid where it pays.

## 4. The natural fit: data that evolves in steps

For anything that changes incrementally (a FastTrack game, a sensor stream, an event log), do
not store each whole snapshot. Store the base (the seed or initial state) plus the ordered
deltas (the events or moves), and derive any later state by replaying them. This is delta-only by
construction, dedups trivially because each event is small and distinct, and is exactly how
multiplayer netcode already works: send the move, not the whole board.

- **FastTrack v2 persistence:** store the initial state (seed plus players) once, then the stream
  of move events. The turn-by-turn state is derived by replay, never stored whole. The capsule
  store holds the base plus the event stream; a client can rebuild the state at any point by
  replaying from the base. This makes the game's storage naturally delta-only and tiny.

## 5. Honest scope (standard techniques, applied consistently)

These are well established: content-addressed storage (git, restic, IPFS), HTTP conditional
requests (ETag, If-None-Match, 304), and binary deltas (bsdiff, rsync rolling hashes, zstd
dictionaries). The standard here is applying all three consistently on top of the capsule store
so the server never holds or hands out a redundant byte it can avoid. The contribution is the
discipline and the integration, not the invention of the methods.

Each rule is a conditional win, and the conditions are the honest part: dedup wins when content
repeats, conditional serving wins when clients re-request unchanged data, deltas win when
versions are close. Where a condition fails, the standard falls back to the plain full capsule,
which is never worse than serving without the standard at all.

## 6. Build status

- **Already in place:** every capsule carries a SHA-256 (the basis for both the dedup key and the
  ETag); the serve-the-capsule API; the zero-install client decoder.
- **To add:** the content-addressed store layer (hash to bytes with refcount, name to hash
  pointer, garbage collection); conditional GET (ETag and If-None-Match to 304); delta GET
  (client base hash to a patch) with a small patch-apply step on the client; and the base-plus-
  events representation for sequential data, with FastTrack v2's persistence built on it.
