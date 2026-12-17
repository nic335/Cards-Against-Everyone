// Finished games of every game but Cards Against Humanity (whose rounds are in history.js), for the
// player profiles page (/players.html, GET /api/players). Kept in $DATA_DIR/game-results.json, newest
// MAX_GAMES. A game calls room.recordGame() (games/base.js) once when it ends; that fills in:
//   { at, game, variant, room, lang, rounds, low, players: [{ name, place, score, bot, won }], extra }
// place 1 = best (ties share a place); low = the lowest score is best (Mexican Train, Chicken Foot).
// Nothing is saved until init(dataDir) is called.
const fs = require('fs');
const path = require('path');

const MAX_GAMES = 5000;
let file = null;
let data = fresh();
let timer = null;

function fresh() { return { since: Date.now(), games: [] }; }

function init(dataDir) {
  file = path.join(dataDir, 'game-results.json');
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    data = { ...fresh(), ...d, games: Array.isArray(d.games) ? d.games : [] };
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read game results:', e.message);
    data = fresh();
  }
}
function write() {
  clearTimeout(timer);
  timer = null;
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
    fs.renameSync(`${file}.tmp`, file);
  } catch (e) { console.error('Could not save game results:', e.message); }
}
function save() {
  if (!file || timer) return;
  timer = setTimeout(write, 2000);
  timer.unref?.();
}
const flush = () => { if (timer) write(); };

function record(entry) {
  if (!entry?.game || !(entry.players?.length >= 2)) return null;
  const e = { at: Date.now(), ...entry };
  data.games.push(e);
  if (data.games.length > MAX_GAMES) data.games.splice(0, data.games.length - MAX_GAMES);
  save();
  return e;
}

const all = () => data.games;
const since = () => data.since;
module.exports = { init, flush, record, all, since };
