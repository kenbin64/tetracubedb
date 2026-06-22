'use strict';
/**
 * SECURE CAPSULE - the server-holds-nothing primitive.
 *
 * seal(capsule, passphrase) encrypts a capsule with a key derived from the user's
 * passphrase. The server stores only the sealed bytes; it never sees the passphrase
 * or the key, so it cannot read what it holds. open(sealed, passphrase) recovers the
 * capsule, and fails loudly on a wrong passphrase or any tampering.
 *
 * AES-256-GCM is authenticated encryption: decryption verifies an authentication tag,
 * so a wrong key or a single flipped byte throws rather than returning garbage. The key
 * is derived from the passphrase with scrypt (slow by design, to resist guessing), using
 * a fresh random salt per object so identical data seals to different bytes.
 *
 * Honest scope: this makes server-holds-nothing literally true only while the user keeps
 * the passphrase. Lose the passphrase and the data is gone; that is the cost of the
 * server being unable to read it. Key custody and recovery are a hardening concern.
 *
 * Sealed layout (Buffer): MAGIC(4) | salt(16) | iv(12) | tag(16) | ciphertext
 */
const crypto = require('crypto');

const MAGIC = Buffer.from('TQBS');
const KDF = { N: 1 << 15, r: 8, p: 1 };   // scrypt cost; ~tens of ms per derive

function deriveKey(passphrase, salt) {
  return crypto.scryptSync(Buffer.from(String(passphrase), 'utf8'), salt, 32,
    { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: 128 * 1024 * 1024 });
}

function seal(capsule, passphrase) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(capsule), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, salt, iv, tag, ct]);
}

function open(sealed, passphrase) {
  if (!Buffer.isBuffer(sealed) || sealed.length < 48 || !sealed.slice(0, 4).equals(MAGIC)) {
    throw new Error('not a sealed capsule');
  }
  const salt = sealed.slice(4, 20), iv = sealed.slice(20, 32), tag = sealed.slice(32, 48), ct = sealed.slice(48);
  const key = deriveKey(passphrase, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);   // throws on wrong key or tamper
}

module.exports = { seal, open, MAGIC };
