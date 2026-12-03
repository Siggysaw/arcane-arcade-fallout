// Step 2 of regenerating the Rulebook compendium (dev tool, not loaded by Foundry).
//   1) python3 tools/rulebook/convert_rulebook.py <book.html> <out-dir>
//        -> writes art, fonts, css/rulebook.css and packs-src/rulebook/rulebook.json under <out-dir>
//   2) node tools/rulebook/compile_rulebook.mjs <out-dir>/packs-src/rulebook packs/rulebook
//        (needs: npm i @foundryvtt/foundryvtt-cli; run with Foundry closed)
// Then copy <out-dir>/assets/* and <out-dir>/css/rulebook.css into the system.
// Page and entry ids are deterministic, so links to the rulebook stay valid across rebuilds.
import { compilePack } from '@foundryvtt/foundryvtt-cli'
const [src, dest] = process.argv.slice(2)
await compilePack(src, dest, { log: true })
