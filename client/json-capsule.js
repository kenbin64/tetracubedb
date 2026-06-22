// tetracubedb/client/json-capsule.js
// Bridge any JSON-able value (a game state, a record) to the integer array the capsule
// store accepts, and back. Used on the client: serialize a state to store it, and rebuild
// it after the zero-install decoder returns the integers. UTF-8 bytes are carried one per
// integer. Web-standard only (TextEncoder/TextDecoder), so it runs in the browser and Node.
//
// Honest note: small JSON text compresses little or not at all, so for turn-by-turn game
// state the value is the unified store, the integrity check, the client-side decode, and
// optional encryption, not size. Heavier structured data is where the compression lives.
export function jsonToInts(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const out = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i];
  return out;
}

export function intsToJson(ints) {
  const bytes = new Uint8Array(ints.length);
  for (let i = 0; i < ints.length; i++) bytes[i] = ints[i] & 0xff;
  return JSON.parse(new TextDecoder().decode(bytes));
}

export default { jsonToInts, intsToJson };
