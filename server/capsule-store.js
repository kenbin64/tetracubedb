'use strict';
/**
 * CAPSULE STORE - the derive-not-store layer over any blob backend.
 *
 * put(key, data, meta) encodes the data to a capsule (rule + residual + metadata)
 * and hands the capsule to the backend. get(key) fetches the capsule and decodes
 * it back, verified byte-for-byte. The store logic is backend-agnostic, so it is
 * tested against an in-memory backend, and a SQLite adapter is provided for the
 * server. The metadata needed to reconstruct lives inside the capsule header; the
 * backend also keeps a small info record (lens, type, n, bytes) for listing.
 */
const codec = require('./codec');

function readHeader(capsule) {
  const hl = capsule.readUInt32LE(4);
  return JSON.parse(capsule.slice(8, 8 + hl).toString('utf8'));
}

// ---- the store: encode on put, decode on get -------------------------------
function createStore(backend) {
  return {
    put(key, data, meta = {}) {
      const cap = codec.encode(data, meta);
      const h = readHeader(cap);
      const info = { lens: h.lens, type: h.type, n: h.n, bytes: cap.length };
      backend.put(key, cap, info);
      return { key, ...info };
    },
    get(key) {
      const cap = backend.get(key);
      if (!cap) return null;
      return codec.decode(cap);   // verified; throws on corruption rather than returning wrong data
    },
    info(key) { return backend.info ? backend.info(key) : null; },
    has(key) { return backend.has(key); },
    del(key) { return backend.del(key); },
    keys() { return backend.keys(); },
  };
}

// ---- in-memory backend (for tests and ephemeral use) -----------------------
function createMemoryBackend() {
  const m = new Map();
  return {
    put(key, capsule, info) { m.set(key, { capsule: Buffer.from(capsule), info }); },
    get(key) { const e = m.get(key); return e ? e.capsule : null; },
    info(key) { const e = m.get(key); return e ? e.info : null; },
    has(key) { return m.has(key); },
    del(key) { return m.delete(key); },
    keys() { return [...m.keys()]; },
    bytes() { let b = 0; for (const e of m.values()) b += e.capsule.length; return b; },
  };
}

// ---- SQLite backend (server use; requires better-sqlite3) ------------------
// Pass an open better-sqlite3 database. Stores capsules as BLOBs in their own table.
function createSqliteBackend(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS manifold_capsules (
      key        TEXT PRIMARY KEY,
      capsule    BLOB    NOT NULL,
      lens       TEXT,
      type       TEXT,
      n          INTEGER,
      bytes      INTEGER,
      sealed     INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );`);
  const up = db.prepare(`
    INSERT INTO manifold_capsules (key, capsule, lens, type, n, bytes, sealed, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?, unixepoch(), unixepoch())
    ON CONFLICT(key) DO UPDATE SET
      capsule=excluded.capsule, lens=excluded.lens, type=excluded.type,
      n=excluded.n, bytes=excluded.bytes, sealed=excluded.sealed, updated_at=unixepoch()`);
  const sel = db.prepare('SELECT capsule FROM manifold_capsules WHERE key=?');
  const selInfo = db.prepare('SELECT lens, type, n, bytes, sealed FROM manifold_capsules WHERE key=?');
  const ex = db.prepare('SELECT 1 FROM manifold_capsules WHERE key=?');
  const dq = db.prepare('DELETE FROM manifold_capsules WHERE key=?');
  const ak = db.prepare('SELECT key FROM manifold_capsules');
  return {
    put(key, capsule, info) { up.run(key, capsule, info.lens, info.type, info.n, info.bytes, info.sealed ? 1 : 0); },
    get(key) { const r = sel.get(key); return r ? r.capsule : null; },
    info(key) { const r = selInfo.get(key); return r ? { ...r, sealed: !!r.sealed } : null; },
    has(key) { return !!ex.get(key); },
    del(key) { return dq.run(key).changes > 0; },
    keys() { return ak.all().map(r => r.key); },
  };
}

module.exports = { createStore, createMemoryBackend, createSqliteBackend };
