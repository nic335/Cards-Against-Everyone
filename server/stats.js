// Card usage, kept across games and restarts in $DATA_DIR/card-stats.json, for the card manager:
// for every card (by type and text, so the same text in several packs shares its numbers) how often it was
// shown, dealt, played, won and traded away; and every combination played (a prompt with its answers),
// how many times and how many times it won. Cards are matched by text, case and spacing aside, and keep
// their history when they are edited in the card manager (see rename()).
//
// Nothing is saved until init(dataDir) is called (the server does it; tests that build a Room alone don't).
const fs = require('fs');
const path = require('path');

const SEP = '␟'; // between the texts of a combination key
const MAX_TEXT = 300;
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const keyOf = (type, text) => `${type}:${norm(text).toLowerCase()}`;

let file = null;
let data = fresh();
let timer = null;
// card key -> Set of combination keys it is part of (rebuilt at load, never saved)
let index = new Map();

function fresh() { return { since: Date.now(), games: 0, rounds: 0, cards: {}, combos: {} }; }

function reindex() {
  index = new Map();
  for (const [ck, c] of Object.entries(data.combos)) link(ck, c);
}
function link(ck, c) {
  for (const k of [keyOf('black', c.b), ...c.w.map((w) => keyOf('white', w))]) {
    if (!index.has(k)) index.set(k, new Set());
    index.get(k).add(ck);
  }
}
function unlink(ck, c) {
  for (const k of [keyOf('black', c.b), ...c.w.map((w) => keyOf('white', w))]) index.get(k)?.delete(ck);
}

function init(dataDir) {
  file = path.join(dataDir, 'card-stats.json');
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    data = { ...fresh(), ...d, cards: d.cards || {}, combos: d.combos || {} };
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read card stats:', e.message);
    data = fresh();
  }
  reindex();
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
  } catch (e) { console.error('Could not save card stats:', e.message); }
}
const flush = () => { if (timer) write(); };

function card(type, text) {
  const k = keyOf(type, text);
  return (data.cards[k] ||= { type, text: norm(text).slice(0, MAX_TEXT) });
}
const bump = (o, field, n = 1) => { o[field] = (o[field] || 0) + n; };

// ---------- recording (called by the game) ----------
function gameStarted() { data.games += 1; save(); return data.games; }
function shown(black) {
  if (!black?.text) return;
  const c = card('black', black.text);
  bump(c, 'shown');
  c.last = Date.now();
  c.g = data.games; // game number it was last seen in (see gamesAgo())
  save();
}
function dealt(list) {
  for (const w of list) {
    if (!w || w.blank || !w.text) continue;
    const c = card('white', w.text);
    bump(c, 'dealt');
    c.g = data.games;
  }
  save();
}
function traded(list) {
  for (const w of list) if (w && !w.blank && w.text) bump(card('white', w.text), 'traded');
  save();
}
// One judged round: the prompt, every answer played (subs: [{ cards: [{text, written}], won, rando }]).
function round(black, subs) {
  if (!black?.text || !subs.length) return;
  const now = Date.now();
  data.rounds += 1;
  const b = card('black', black.text);
  bump(b, 'played', subs.length);
  bump(b, 'rounds');
  for (const s of subs) {
    const whites = s.cards.map((x) => norm(x.text).slice(0, MAX_TEXT)).filter(Boolean);
    if (!whites.length) continue;
    for (const [i, w] of whites.entries()) {
      const c = card('white', w);
      bump(c, 'played');
      if (s.won) bump(c, 'wins');
      if (s.cards[i]?.written) c.written = true;
      c.last = now;
    }
    const ck = [keyOf('black', black.text), ...whites.map((w) => keyOf('white', w))].join(SEP);
    let combo = data.combos[ck];
    if (!combo) { combo = data.combos[ck] = { b: norm(black.text).slice(0, MAX_TEXT), w: whites, n: 0, wins: 0, first: now }; link(ck, combo); }
    combo.n += 1;
    if (s.won) combo.wins += 1;
    if (s.rando) bump(combo, 'rando');
    if (s.cards.some((x) => x.written)) combo.written = true;
    combo.last = now;
  }
  if (subs.some((s) => s.won)) bump(b, 'wins');
  b.last = now;
  save();
}

// ---------- dealing ----------
// How many games ago a card was last shown (prompt) or dealt (answer), in any room, across restarts:
// 0 = the game before the one being started. null = never (or before this was recorded).
function gamesAgo(type, text) {
  const c = data.cards[keyOf(type, text)];
  return c && Number.isInteger(c.g) ? Math.max(0, data.games - c.g) : null;
}

// ---------- the card manager ----------
// A card's numbers and every combination it was part of, the most played first.
function usage(type, text, limit = 200) {
  const k = keyOf(type, text);
  const c = data.cards[k] || {};
  const combos = [...(index.get(k) || [])].map((ck) => data.combos[ck]).filter(Boolean)
    .sort((a, b) => b.n - a.n || b.wins - a.wins || b.last - a.last);
  return {
    type,
    text: norm(text),
    shown: c.shown || 0, dealt: c.dealt || 0, played: c.played || 0, wins: c.wins || 0, traded: c.traded || 0,
    rounds: c.rounds || 0, last: c.last || null,
    combos: combos.slice(0, limit).map((x) => ({ black: x.b, whites: x.w, n: x.n, wins: x.wins, rando: x.rando || 0, written: !!x.written, first: x.first, last: x.last })),
    total: combos.length,
    since: data.since,
  };
}
// Played / wins per card, for sorting the card list ("type:lowercase text" -> [played, wins]).
function summary() {
  const out = {};
  for (const [k, c] of Object.entries(data.cards)) if (c.played || c.shown) out[k] = [c.played || 0, c.wins || 0, c.shown || 0];
  return { since: data.since, games: data.games, rounds: data.rounds, cards: out };
}

// For the Hall of Fame: the numbers of the given cards ("type:lowercase text" keys; null = every card)
// and every combination one of them was part of.
function forKeys(keys) {
  const cardsOut = {};
  for (const [k, c] of Object.entries(data.cards)) {
    if (keys && !keys.has(k)) continue;
    if (c.played || c.shown || c.wins) cardsOut[k] = { type: c.type, text: c.text, shown: c.shown || 0, played: c.played || 0, wins: c.wins || 0, rounds: c.rounds || 0, traded: c.traded || 0, written: !!c.written, last: c.last || null };
  }
  let cks;
  if (!keys) cks = Object.keys(data.combos);
  else { const set = new Set(); for (const k of keys) for (const ck of index.get(k) || []) set.add(ck); cks = [...set]; }
  const combos = cks.map((ck) => data.combos[ck]).filter(Boolean)
    .map((x) => ({ black: x.b, whites: x.w, n: x.n, wins: x.wins, rando: x.rando || 0, written: !!x.written, first: x.first, last: x.last }));
  return { since: data.since, games: data.games, rounds: data.rounds, cards: cardsOut, combos };
}

// A card's text changed in the card manager: its history follows it (merged into the new text's, if any).
function rename(type, oldText, newText) {
  const ok = keyOf(type, oldText);
  const nk = keyOf(type, newText);
  if (ok === nk) { if (data.cards[ok]) data.cards[ok].text = norm(newText); save(); return; }
  const from = data.cards[ok];
  if (from) {
    const to = card(type, newText);
    for (const f of ['shown', 'dealt', 'played', 'wins', 'traded', 'rounds']) if (from[f]) bump(to, f, from[f]);
    to.last = Math.max(to.last || 0, from.last || 0) || undefined;
    if (Number.isInteger(from.g)) to.g = Math.max(to.g ?? from.g, from.g);
    delete data.cards[ok];
  }
  for (const ck of [...(index.get(ok) || [])]) {
    const c = data.combos[ck];
    if (!c) continue;
    unlink(ck, c);
    delete data.combos[ck];
    const moved = type === 'black'
      ? { ...c, b: norm(newText) }
      : { ...c, w: c.w.map((w) => (keyOf('white', w) === ok ? norm(newText) : w)) };
    const nck = [keyOf('black', moved.b), ...moved.w.map((w) => keyOf('white', w))].join(SEP);
    const into = data.combos[nck];
    if (into) {
      into.n += moved.n; into.wins += moved.wins;
      if (moved.rando) bump(into, 'rando', moved.rando);
      into.first = Math.min(into.first, moved.first); into.last = Math.max(into.last, moved.last);
    } else { data.combos[nck] = moved; link(nck, moved); }
  }
  index.delete(ok);
  save();
}

// For tests.
function reset() { data = fresh(); reindex(); }

module.exports = { init, flush, gameStarted, shown, dealt, traded, round, gamesAgo, usage, summary, forKeys, rename, keyOf, reset };
