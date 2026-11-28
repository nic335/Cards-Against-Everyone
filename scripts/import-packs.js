// Imports official Cards Against Humanity packs from JSON Against Humanity
// (https://github.com/crhallberg/json-against-humanity), licensed CC BY-NC-SA 4.0.
// Usage: node scripts/import-packs.js [path/to/cah-all-compact.json]
const fs = require('fs');
const path = require('path');

const SRC_URL = 'https://raw.githubusercontent.com/crhallberg/json-against-humanity/latest/cah-all-compact.json';
const OUT_DIR = path.join(__dirname, '..', 'data', 'packs');

const PACKS = [
  ['10', 'en-base', 'Base Set'],
  ['76', 'en-red', 'Red Box Expansion'],
  ['67', 'en-blue', 'Blue Box Expansion'],
  ['23', 'en-green', 'Green Box Expansion'],
  ['144', 'en-absurd', 'Absurd Box'],
  ['96', 'en-family', 'Family Edition'],
  ['128', 'en-science', 'Science Pack'],
  ['157', 'en-food', 'Food Pack'],
  ['152', 'en-fantasy', 'Fantasy Pack'],
  ['172', 'en-scifi', 'Sci-Fi Pack'],
  ['162', 'en-90s', '90s Nostalgia Pack'],
  ['114', 'en-2000s', '2000s Nostalgia Pack'],
  ['176', 'en-www', 'World Wide Web Pack'],
  ['62', 'en-geek', 'Geek Pack'],
  ['171', 'en-dad', 'Dad Pack'],
  ['146', 'en-college', 'College Pack'],
];

const clean = (s) => s.replace(/\r/g, '').trim();

async function main() {
  const local = process.argv[2];
  const data = local
    ? JSON.parse(fs.readFileSync(local, 'utf8'))
    : await (await fetch(SRC_URL)).json();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [srcId, id, name] of PACKS) {
    const p = data.packs[srcId];
    if (!p) { console.warn('missing pack', srcId); continue; }
    const black = [...new Map(p.black.map((i) => {
      const b = data.black[i];
      return [b.text, { text: clean(b.text), pick: Math.max(1, Math.min(3, b.pick || 1)) }];
    })).values()];
    const white = [...new Set(p.white.map((i) => clean(data.white[i])))];
    const out = { id, name, lang: 'en', official: true, source: 'Cards Against Humanity (CC BY-NC-SA 4.0)', black, white };
    fs.writeFileSync(path.join(OUT_DIR, `${id}.json`), JSON.stringify(out));
    console.log(`${id}: ${black.length} black, ${white.length} white`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
