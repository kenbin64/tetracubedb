'use strict';
/**
 * CAPSULE API - the dataset endpoints. The server encodes on store and SERVES the capsule;
 * it does NOT decode on read. The client reconstructs the data with the zero-install
 * web-standard decoder (client/decode.js), because the rules to rebuild it travel inside
 * the capsule header. This is the better trade for the goal: it saves server storage AND
 * last-mile bandwidth (the small capsule travels, not the big data), spends no decode CPU on
 * the server, and when a dataset is sealed the server cannot read it at all. The cost is a
 * little decode work on the client, which is the accepted trade. An optional per-request
 * passphrase encrypts at rest; the server never stores the passphrase, and a sealed capsule
 * is decrypted on the client, so the server holds nothing it can read.
 *
 * datasetOps(backend) holds the testable logic (proven against an in-memory backend).
 * createCapsuleRouter(...) is the thin Express layer that runs with the live SQLite backend.
 */
const ingestor = require('./ingestor');
const secure = require('./secure-capsule');
const codec = require('./codec');

// ---- testable core: store encodes, fetch decodes -------------------------------
function datasetOps(backend) {
  return {
    store(key, values, opts = {}) {
      const res = ingestor.ingest(values, opts.shape || {});      // server-side encode (auto form)
      let bytes = res.capsule, sealed = false;
      if (opts.passphrase) { bytes = secure.seal(res.capsule, opts.passphrase); sealed = true; }
      backend.put(key, bytes, { lens: res.lens, type: res.meta.type, n: res.profile.n, bytes: bytes.length, sealed });
      return { key, lens: res.lens, form: res.form, structured: res.structured, n: res.profile.n,
        rawBytes: res.rawBytes, storedBytes: bytes.length, ratio: res.ratio, sealed };
    },
    // The server serves the capsule; it does NOT decode. The client reconstructs it with
    // the zero-install web-standard decoder (and decrypts first, if sealed). This wins
    // last-mile bandwidth (the small capsule travels, not the big data), spends no decode
    // CPU on the server, and keeps a sealed capsule unreadable by the server.
    fetchCapsule(key) {
      const stored = backend.get(key);
      if (!stored) return null;
      return { capsule: stored, info: (backend.info ? backend.info(key) : null) || {} };
    },
    info(key) { return backend.info ? backend.info(key) : null; },
    // Comparison mode: the server reconstructs the values from the capsule itself. Only possible
    // for an unsealed capsule; a sealed one is decrypted only on the client, with the passphrase.
    decodeOnServer(key) {
      const stored = backend.get(key);
      if (!stored) return null;
      return codec.decode(stored);
    },
    has(key) { return backend.has(key); },
    del(key) { return backend.del(key); },
    keys() { return backend.keys(); },
  };
}

// ---- Express layer: live SQLite backend, auth + namespace per route ------------
function createCapsuleRouter({ backend, requireAuth, checkNamespace }) {
  const express = require('express');
  const router = express.Router();
  const ops = datasetOps(backend);
  const k = (ns, key) => `${ns}::${key}`;
  const pass = (req) => req.get('x-capsule-passphrase') || undefined;

  router.post('/:ns/:key', requireAuth, (req, res) => {
    const { ns, key } = req.params;
    if (!checkNamespace(req.client, ns)) return res.status(403).json({ error: 'Namespace not permitted' });
    const body = req.body || {};
    if (!Array.isArray(body.values)) return res.status(400).json({ error: 'body.values (array of integers) required' });
    try { return res.status(201).json({ ok: true, ...ops.store(k(ns, key), body.values, { shape: body.shape, passphrase: pass(req) }) }); }
    catch (e) { return res.status(400).json({ error: e.message }); }
  });

  router.get('/:ns/:key', requireAuth, (req, res) => {
    const { ns, key } = req.params;
    if (!checkNamespace(req.client, ns)) return res.status(403).json({ error: 'Namespace not permitted' });
    const out = ops.fetchCapsule(k(ns, key));
    if (!out) return res.status(404).json({ error: 'Not found' });
    const info = out.info;
    return res.json({
      ok: true,
      capsule: Buffer.from(out.capsule).toString('base64'),
      sealed: !!info.sealed, lens: info.lens, type: info.type, n: info.n, bytes: info.bytes,
      decode: 'client-side: base64-decode, decrypt if sealed, then client/decode.js',
    });
  });

  // Comparison mode: server-side decode. The server reconstructs the values and returns them.
  // This is the baseline to compare against client-side decode; it spends server CPU and puts
  // the full data on the wire. A sealed capsule cannot be decoded here (it has no passphrase).
  router.get('/:ns/:key/values', requireAuth, (req, res) => {
    const { ns, key } = req.params;
    if (!checkNamespace(req.client, ns)) return res.status(403).json({ error: 'Namespace not permitted' });
    const info = ops.info(k(ns, key));
    if (!info) return res.status(404).json({ error: 'Not found' });
    if (info.sealed) return res.status(409).json({ error: 'sealed capsule: the server cannot decode it; decode on the client with the passphrase' });
    try {
      const values = ops.decodeOnServer(k(ns, key));
      return res.json({ ok: true, n: values.length, lens: info.lens, type: info.type,
        values: Array.from(values), decode: 'server-side (comparison baseline)' });
    } catch (e) { return res.status(500).json({ error: e.message }); }
  });

  router.get('/:ns/:key/info', requireAuth, (req, res) => {
    const { ns, key } = req.params;
    if (!checkNamespace(req.client, ns)) return res.status(403).json({ error: 'Namespace not permitted' });
    const info = ops.info(k(ns, key));
    if (!info) return res.status(404).json({ error: 'Not found' });
    return res.json(info);
  });

  router.delete('/:ns/:key', requireAuth, (req, res) => {
    const { ns, key } = req.params;
    if (!checkNamespace(req.client, ns)) return res.status(403).json({ error: 'Namespace not permitted' });
    return res.json({ ok: true, deleted: ops.del(k(ns, key)) });
  });

  return router;
}

module.exports = { datasetOps, createCapsuleRouter };
