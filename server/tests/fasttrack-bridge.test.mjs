// tests/fasttrack-bridge.test.mjs
// Proves the FastTrack-to-new-server bridge end to end with the real pieces: a real v2
// game state is stored through the new capsule server and read back by the zero-install
// client decoder, byte-identical. This is "FastTrack data through the capsules, decoded on
// the client" demonstrated, not described. Headless.
// Run: node tests/fasttrack-bridge.test.mjs   (from tetracubedb/server)
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { decode } from '../../client/decode.js';
import { jsonToInts, intsToJson } from '../../client/json-capsule.js';
import { loadRules } from '../../../kensgames/kensgames/fasttrack/v2/engine/rules.js';
import { createState } from '../../../kensgames/kensgames/fasttrack/v2/engine/state.js';

const require = createRequire(import.meta.url);
const { datasetOps } = require('../capsule_api.js');
const { createMemoryBackend } = require('../capsule-store.js');

const here = dirname(fileURLToPath(import.meta.url));
const doc = JSON.parse(readFileSync(join(here, '..', '..', '..', 'kensgames', 'kensgames', 'fasttrack', 'fasttrack.rules.json'), 'utf8'));
const R = loadRules(doc);

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n); } };

console.log('\n== A real v2 game state, stored on the new server, read back by the zero-install client ==');

// 1. a real FastTrack v2 state
const state = createState({ rules: R, players: [{ name: 'Red' }, { name: 'Blue', isAI: true }, { name: 'Green' }], seed: 11 });
const originalJson = JSON.stringify(state);

// 2. client serializes it to the integer array the capsule store takes
const ints = jsonToInts(state);

// 3. the server stores it (encoding into a capsule) and serves it; it never decodes
const ops = datasetOps(createMemoryBackend());
const put = ops.store('fasttrack::save-1', ints);
const served = ops.fetchCapsule('fasttrack::save-1');

// 4. the client decodes the served capsule with the web-standard decoder, then rebuilds the state
const backInts = await decode(served.capsule);
const restored = intsToJson(Array.from(backInts));

ok(JSON.stringify(restored) === originalJson, 'the v2 state survives the round trip through the new server byte-for-byte');
ok(restored.pegs.length === state.pegs.length && restored.players.length === 3, 'players and 15 pegs (3 x 5) come back intact');
ok(restored.deck.drawPile.length === 54, 'the 54-card deck comes back intact');

const rawBytes = new TextEncoder().encode(originalJson).length;
console.log(`  INFO state JSON ${rawBytes} B  ->  stored capsule ${put.storedBytes} B  (lens=${put.lens})`);
console.log('  INFO honest: small JSON state, so the value here is the unified store + integrity + client decode, not size.');

console.log('\n== Integrity rides in the package: a tampered save is refused on the client ==');
const cap2 = Uint8Array.from(served.capsule); cap2[cap2.length - 1] ^= 0xff;
let refused = false; try { await decode(cap2); } catch (_) { refused = true; }
ok(refused, 'a corrupted save is refused by the client decoder, never silently restored wrong');

console.log(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
