// Round history for the Hall of Fame page (/hall.html), kept in $DATA_DIR/round-history.json:
// every judged round with its prompt, every answer and who played it, who won, when, and the room's
// language. The newest MAX_ROUNDS are kept. Card stats (stats.js) keep the totals; this keeps the stories.
//
// Nothing is saved until init(dataDir) is called (the server does it; tests that build a Room alone don't).
const fs = require('fs');
const path = require('path');

const MAX_ROUNDS = 5000;
const MAX_TEXT = 300;
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const keyOf = (type, text) => `${type}:${norm(text).toLowerCase()}`;

let file = null;
let data = fresh();
let timer = null;

function fresh() { return { since: Date.now(), rounds: [] }; }

function init(dataDir) {
  file = path.join(dataDir, 'round-history.json');
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    data = { ...fresh(), ...d, rounds: Array.isArray(d.rounds) ? d.rounds : [] };
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read round history:', e.message);
    data = fresh();
  }
}
function save() {
  if (!file || timer) return;
  timer = setTimeout(write, 2000);
  timer.unref?.();
}
function write() {
  clearTimeout(timer);
  timer = null;
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
    fs.renameSync(`${file}.tmp`, file);
  } catch (e) { console.error('Could not save round history:', e.message); }
}
const flush = () => { if (timer) write(); };

// One judged round. subs: [{ name, cards: [{ text, written }], won, rando }].
function record({ room, lang, round, game, czar, black, subs, timedOut }) {
  if (!black?.text || !subs?.length) return null;
  const entry = {
    at: Date.now(),
    room: String(room || ''),
    lang: String(lang || ''),
    round: round || 0,
    ...(game ? { g: game } : {}), // game number (stats.js), so the player profiles can tell games apart
    czar: norm(czar).slice(0, 40),
    b: norm(black.text).slice(0, MAX_TEXT),
    pick: black.pick || 1,
    subs: subs.map((s) => ({
      name: norm(s.name).slice(0, 40) || '?',
      w: s.cards.map((c) => norm(c.text).slice(0, MAX_TEXT)),
      ...(s.won ? { won: true } : {}),
      ...(s.rando ? { rando: true } : {}),
      ...(s.cards.some((c) => c.written) ? { written: true } : {}),
    })),
    ...(timedOut ? { timedOut: true } : {}),
  };
  data.rounds.push(entry);
  if (data.rounds.length > MAX_ROUNDS) data.rounds.splice(0, data.rounds.length - MAX_ROUNDS);
  save();
  return entry;
}

// Rounds whose prompt, or any answer played, is one of the given cards ("type:lowercase text" keys).
// keys = null: every round.
function roundsFor(keys) {
  if (!keys) return data.rounds;
  return data.rounds.filter((r) => keys.has(keyOf('black', r.b)) || r.subs.some((s) => s.w.some((w) => keys.has(keyOf('white', w)))));
}

// A card's text changed in the card manager: its past rounds follow it.
function rename(type, oldText, newText) {
  const ok = keyOf(type, oldText);
  let changed = false;
  for (const r of data.rounds) {
    if (type === 'black' && keyOf('black', r.b) === ok) { r.b = norm(newText); changed = true; }
    if (type === 'white') {
      for (const s of r.subs) s.w = s.w.map((w) => (keyOf('white', w) === ok ? ((changed = true), norm(newText)) : w));
    }
  }
  if (changed) save();
}

// Who played each combination (prompt + answers), for the card manager: comboKey -> [{ name, n, wins }],
// the most wins first. The key is the prompt and answers, lowercased, joined by ␟ (as in stats.js).
function namesFor(combos) {
  const want = new Set(combos.map((c) => [keyOf('black', c.black), ...c.whites.map((w) => keyOf('white', w))].join('␟')));
  const out = new Map();
  for (const r of data.rounds) {
    for (const s of r.subs) {
      const k = [keyOf('black', r.b), ...s.w.map((w) => keyOf('white', w))].join('␟');
      if (!want.has(k)) continue;
      const name = s.rando ? 'Rando Cardrissian' : s.name;
      if (!out.has(k)) out.set(k, new Map());
      const e = out.get(k).get(name) || { name, n: 0, wins: 0 };
      e.n += 1; if (s.won) e.wins += 1;
      out.get(k).set(name, e);
    }
  }
  return (c) => [...(out.get([keyOf('black', c.black), ...c.whites.map((w) => keyOf('white', w))].join('␟'))?.values() || [])]
    .sort((a, b) => b.wins - a.wins || b.n - a.n);
}

const since = () => data.since;
// Every round kept, oldest first (the player profiles page, /players.html, works out its numbers from them).
const all = () => data.rounds;
function reset() { data = fresh(); }

module.exports = { init, flush, record, roundsFor, namesFor, rename, since, all, reset, keyOf };
