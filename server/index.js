'use strict';
/**
 * TetraCubeDB server — the focused build for tetracubedb.com.
 *
 * It hosts two things and nothing else:
 *   1. The ButterflyFx manifold database: the capsule store, "store the pattern, not the
 *      bytes". The server encodes on write and SERVES the capsule; the browser rebuilds the
 *      data with the zero-install web-standard decoder (client/decode.js). The rules to
 *      rebuild travel inside the capsule, so no software is installed to read it.
 *   2. FastTrack (the game): the web client is served from public/fasttrack, with a delta
 *      relay for peer multiplayer added alongside that client.
 *
 * Reads are public. Writes to the database require the x-write-key header (DATASET_WRITE_KEY),
 * so a public visitor can read and decode but not overwrite. Runs on PORT (default 4747).
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const { createCapsuleRouter } = require('./capsule_api');
const { createSqliteBackend, createMemoryBackend } = require('./capsule-store');
const ingestor = require('./ingestor');

const PORT = parseInt(process.env.PORT || '4747', 10);
const WRITE_KEY = process.env.DATASET_WRITE_KEY || '';
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '8mb' }));

// CORS: reads are public, so the browser decoder demo can fetch from anywhere.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-write-key, x-capsule-passphrase');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.get('/health', (_req, res) =>
  res.json({ ok: true, service: 'tetracubedb', features: ['manifold-db', 'fasttrack'] }));

// ── The ButterflyFx manifold database (capsule store) ──────────────────────────
// Default to the persistent SQLite store. TCDB_STORE=memory uses an in-memory backend that
// needs no native module (handy for a quick local run on a machine without better-sqlite3
// built); in that mode data does not persist across restarts.
let capsuleBackend;
if ((process.env.TCDB_STORE || 'sqlite') === 'memory') {
  capsuleBackend = createMemoryBackend();
  console.log('[tetracubedb] capsule store: in-memory (dev/test, not persistent)');
} else {
  const Database = require('better-sqlite3');
  const dbPath = path.join(DATA_DIR, 'capsules.sqlite');
  capsuleBackend = createSqliteBackend(new Database(dbPath));
  console.log('[tetracubedb] capsule store: sqlite at ' + dbPath);
}

// reads public; writes need the configured key (no key configured => writes refused)
const writeGate = (req, res, next) => {
  if (req.method === 'GET') return next();
  if (WRITE_KEY && req.get('x-write-key') === WRITE_KEY) return next();
  return res.status(403).json({ error: 'writes require a valid x-write-key header' });
};
app.use('/v1/dataset', createCapsuleRouter({
  backend: capsuleBackend,
  requireAuth: writeGate,
  checkNamespace: () => true,
}));

// Seed one tiny public demo capsule so the landing page proves the round-trip with no write.
if (!capsuleBackend.has('demo::sine')) {
  const vals = Array.from({ length: 512 }, (_, i) => Math.round(1000 * Math.sin(i / 12)) + 1000);
  const r = ingestor.ingest(vals, {});
  capsuleBackend.put('demo::sine', r.capsule,
    { lens: r.lens, type: r.meta.type, n: r.profile.n, bytes: r.capsule.length, sealed: false });
  console.log(`[tetracubedb] seeded demo::sine (${r.lens}, ${vals.length} values -> ${r.capsule.length} bytes)`);
}

// ── Static: the zero-install decoder, the landing page, the FastTrack web client ─
app.use('/client', express.static(path.join(__dirname, '..', 'client')));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.listen(PORT, () => console.log(`[tetracubedb] listening on :${PORT} (manifold-db + fasttrack)`));
