// Dominoes, Mexican Train mode (settings.variant 'train', server/games/dominoes-modes/train.js):
// the rules on their own, whole games with bots, then a game over sockets.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

process.env.MIN_REVEAL_MS = '0';
const { DominoesRoom } = require('../server/games/dominoes');
const train = require('../server/games/dominoes-modes/train');

const { TILES, MEX } = train;
const pipsOf = (t) => t.split('-').map(Number).reduce((a, b) => a + b, 0);
// A Mexican Train room with n seated players (the host picks the mode first: it opens 8 seats).
function room(n, settings = {}) {
  const r = new DominoesRoom('TEST', 'en', () => {});
  const ids = [r.addPlayer('P1').id];
  r.updateSettings(ids[0], { variant: 'train', ...settings });
  for (let i = 1; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  return { r, ids };
}
const pl = (r, id) => r.players.get(id);
const trainOf = (r, id) => r.train.trains.find((x) => x.id === id);
const err = (re) => (e) => re.test(e.code || e.message);
function assertConserved(r) {
  const all = [...[...r.players.values()].flatMap((p) => p.hand), ...r.boneyard, ...r.train.trains.flatMap((x) => x.tiles.map((e) => e.t))];
  assert.strictEqual(all.length, 90, 'every tile but the engine is in play');
  assert.strictEqual(new Set(all).size, 90, 'no tile twice');
  assert.ok(!all.includes(`${r.train.engine}-${r.train.engine}`), 'the engine is in the station');
}
// Each train: its first tile matches the engine, tiles touch on the same number, v is its tip.
function assertTrains(r) {
  for (const tr of r.train.trains) {
    let v = r.train.engine;
    for (const e of tr.tiles) {
      assert.strictEqual(e.a, v, `${tr.id}: ${e.t} touches the tile before it`);
      const [lo, hi] = e.t.split('-').map(Number);
      assert.deepStrictEqual([Math.min(e.a, e.b), Math.max(e.a, e.b)], [lo, hi]);
      v = e.b;
    }
    assert.strictEqual(tr.v, v);
  }
}
// Rig a round: these hands, this boneyard, these trains ({ id: [tiles in order] }), whose turn.
function rig(r, hands, boneyard, turn, trains = {}) {
  for (const [id, h] of Object.entries(hands)) pl(r, id).hand = [...h];
  r.boneyard = [...boneyard];
  r.passes = new Set();
  r.train.doubleOpen = null;
  r.train.drew = false;
  for (const tr of r.train.trains) {
    tr.tiles = [];
    tr.v = r.train.engine;
    tr.open = tr.id === MEX;
    for (const t of trains[tr.id] || []) {
      const [x, y] = t.split('-').map(Number);
      const b = x === tr.v ? y : x;
      tr.tiles.push({ t, a: tr.v, b, by: null, n: 0 });
      tr.v = b;
    }
  }
  r.turn = turn;
}

test('the double-twelve set, engines and hand sizes', () => {
  assert.strictEqual(TILES.length, 91);
  assert.strictEqual(new Set(TILES).size, 91);
  assert.strictEqual(TILES.reduce((n, t) => n + pipsOf(t), 0), 1092);
  assert.deepStrictEqual([1, 2, 13, 14].map(train.engineFor), [12, 11, 0, 0]);
  assert.deepStrictEqual([2, 4, 5, 6, 7, 8].map(train.handSize), [15, 15, 12, 12, 10, 10]);
  for (const n of [2, 4, 5, 8]) {
    const { r, ids } = room(n);
    r.start(ids[0]);
    assert.strictEqual(r.phase, 'playing');
    assert.strictEqual(r.train.engine, 12);
    assert.ok(ids.every((id) => pl(r, id).hand.length === train.handSize(n)));
    assert.strictEqual(r.train.trains.length, n + 1, 'a train each and the Mexican train');
    assert.ok(r.train.trains.every((x) => x.v === 12 && !x.tiles.length));
    assert.ok(trainOf(r, MEX).open && ids.every((id) => !trainOf(r, id).open));
    assertConserved(r);
    assert.strictEqual(r.turn, ids[0]);
  }
});

test('settings: the mode opens 8 seats, the classic game keeps 4', () => {
  const r = new DominoesRoom('T', 'en', () => {});
  const host = r.addPlayer('Host').id;
  assert.strictEqual(r.settings.variant, 'classic');
  assert.strictEqual(r.settings.maxPlayers, 4);
  r.updateSettings(host, { variant: 'train' });
  assert.strictEqual(r.settings.maxPlayers, 8);
  r.updateSettings(host, { maxPlayers: 12, rounds: 7 });
  assert.strictEqual(r.settings.maxPlayers, 8);
  assert.strictEqual(r.settings.rounds, 7);
  r.updateSettings(host, { rounds: 5, variant: 'nope' });
  assert.strictEqual(r.settings.rounds, 7, 'only offered round counts');
  assert.strictEqual(r.settings.variant, 'train');
  for (let i = 0; i < 5; i++) r.addPlayer(`P${i}`);
  r.updateSettings(host, { variant: 'classic' });
  assert.strictEqual(r.settings.maxPlayers, 4);
  assert.throws(() => r.start(host), err(/room_full/), 'six players can\'t start a classic game');
  r.updateSettings(host, { variant: 'train' });
  r.start(host);
  assert.strictEqual(r.phase, 'playing');
});

test('where a tile may go: your train, the Mexican train and open trains', () => {
  const { r, ids: [a, b, c] } = room(3);
  r.start(a);
  rig(r, { [a]: ['5-12', '3-4'], [b]: ['7-12', '1-1'], [c]: ['0-12', '2-3'] }, ['6-6'], a);
  assert.deepStrictEqual(train.playsFor(r.train, a, pl(r, a).hand), [{ tile: '5-12', sides: [a, MEX] }]);
  assert.throws(() => r.play(a, '5-12', b), err(/doesnt_fit/), 'not on a closed train');
  assert.throws(() => r.play(a, '3-4', a), err(/doesnt_fit/));
  assert.throws(() => r.play(b, '7-12', b), err(/not_your_turn/));
  r.play(a, '5-12', a);
  assert.deepStrictEqual(trainOf(r, a).tiles.map((e) => [e.a, e.b]), [[12, 5]]);
  assert.strictEqual(trainOf(r, a).v, 5);
  assert.strictEqual(r.turn, b);
  // b has nothing for its train... it does: 12-7. It goes on the Mexican train.
  r.play(b, '7-12', MEX);
  assert.strictEqual(trainOf(r, MEX).v, 7);
  // c: nothing fits (its 12-0 fits its own train), so check a pass instead with a rigged hand.
  rig(r, { [a]: ['5-6'], [b]: ['1-1'], [c]: ['2-3'] }, ['9-10'], c, { [a]: ['5-12'] });
  assert.throws(() => r.pass(c), err(/must_draw/));
  r.draw(c);
  assert.deepStrictEqual(pl(r, c).hand, ['2-3', '9-10']);
  assert.throws(() => r.draw(c), err(/boneyard_empty|already_drew/));
  r.pass(c);
  assert.ok(trainOf(r, c).open, 'a pass puts a marker on your train');
  assert.strictEqual(r.turn, a);
  // Now c's train is open to everyone; a plays on it, and c closes it again by playing on it.
  pl(r, a).hand = ['2-12', '5-6'];
  assert.deepStrictEqual(train.playsFor(r.train, a, pl(r, a).hand).find((p) => p.tile === '2-12').sides.sort(), [c, MEX].sort());
  r.play(a, '2-12', c);
  assert.ok(trainOf(r, c).open, 'still open: only its owner closes it');
  pl(r, b).hand = ['1-1', '0-9'];
  r.boneyard = [];
  r.pass(b);
  assert.ok(trainOf(r, b).open);
  pl(r, c).hand = ['2-3', '9-10'];
  r.play(c, '2-3', c);
  assert.ok(!trainOf(r, c).open, 'playing on your own train takes the marker off');
  assertTrains(r);
});

test('a double: play again, and it must be covered before anything else', () => {
  const { r, ids: [a, b, c] } = room(3);
  r.start(a);
  r.train.engine = 11; // as in round 2
  rig(r, { [a]: ['4-11', '4-4', '0-1', '4-9'], [b]: ['4-6', '3-11', '1-2'], [c]: ['3-3', '7-8'] }, ['10-12', '9-9', '5-5'], a);
  r.play(a, '4-11', a);
  assert.strictEqual(r.turn, b);
  r.turn = a;
  r.train.drew = false;
  r.play(a, '4-4', a);
  assert.strictEqual(r.turn, a, 'a double: play again');
  assert.strictEqual(r.train.doubleOpen, a);
  assert.deepStrictEqual(train.playsFor(r.train, a, pl(r, a).hand), [{ tile: '4-9', sides: [a] }]);
  assert.throws(() => r.play(a, '0-1', MEX), err(/cover_double|doesnt_fit/));
  r.play(a, '4-9', a);
  assert.strictEqual(r.train.doubleOpen, null, 'covered');
  assert.strictEqual(r.turn, b);
  // b plays a double on the Mexican train and can't cover it: draws, passes, and c must cover it.
  pl(r, b).hand = ['6-11', '6-6', '1-2'];
  r.play(b, '6-11', MEX);
  r.turn = b;
  r.train.drew = false;
  r.play(b, '6-6', MEX);
  assert.strictEqual(r.train.doubleOpen, MEX);
  assert.strictEqual(r.turn, b);
  r.boneyard = ['0-0'];
  r.draw(b);
  r.pass(b);
  assert.ok(trainOf(r, b).open);
  assert.strictEqual(r.turn, c);
  pl(r, c).hand = ['3-3', '2-6', '7-11'];
  assert.deepStrictEqual(train.playsFor(r.train, c, pl(r, c).hand), [{ tile: '2-6', sides: [MEX] }], 'only the double can be played on');
  assert.throws(() => r.play(c, '7-11', c), err(/cover_double/));
  r.play(c, '2-6', MEX);
  assert.strictEqual(r.train.doubleOpen, null);
  assertTrains(r);
});

test('the round ends: going out, or blocked; everyone scores their own pips', () => {
  const { r, ids: [a, b, c] } = room(3, { rounds: 4 });
  r.start(a);
  rig(r, { [a]: ['1-12'], [b]: ['5-6', '10-10'], [c]: ['0-0', '0-3'] }, ['7-9'], a);
  r.play(a, '1-12', MEX);
  assert.strictEqual(r.phase, 'roundEnd');
  assert.strictEqual(r.results.reason, 'domino');
  assert.strictEqual(r.results.winnerId, a);
  assert.ok(r.results.low);
  assert.deepStrictEqual(r.results.hands.map((x) => x.pips), [0, 31, 3]);
  assert.deepStrictEqual([a, b, c].map((id) => pl(r, id).score), [0, 31, 3]);
  clearTimeout(r.timers.next);
  r.next(a);
  assert.strictEqual(r.round, 2);
  assert.strictEqual(r.train.engine, 11);
  assert.strictEqual(r.turn, b, 'the first player moves one seat each round');
  // Blocked: the boneyard is empty and everyone passes in a row.
  rig(r, { [a]: ['0-1'], [b]: ['2-3', '4-4'], [c]: ['0-2'] }, [], b);
  r.pass(b);
  r.pass(c);
  assert.strictEqual(r.phase, 'playing');
  r.pass(a);
  assert.strictEqual(r.phase, 'roundEnd');
  assert.strictEqual(r.results.reason, 'blocked');
  assert.strictEqual(r.results.winnerId, a, 'fewest pips');
  assert.deepStrictEqual([a, b, c].map((id) => pl(r, id).score), [1, 44, 5]);
  clearTimeout(r.timers.next);
});

test('after the last round the lowest total wins', () => {
  const { r, ids: [a, b] } = room(2, { rounds: 1 });
  r.start(a);
  rig(r, { [a]: ['9-12', '8-8'], [b]: ['1-12'] }, [], a);
  r.play(a, '9-12', a);
  r.play(b, '1-12', b);
  assert.strictEqual(r.phase, 'gameOver');
  assert.strictEqual(r.gameWinnerId, b);
  assert.strictEqual(pl(r, a).score, 16);
});

test('someone leaving: their tiles go back, their train opens', () => {
  const { r, ids: [a, b, c] } = room(3);
  r.start(a);
  const left = pl(r, b).hand.length;
  const bone = r.boneyard.length;
  r.turn = b;
  r.removePlayer(b);
  assert.strictEqual(r.boneyard.length, bone + left);
  assert.ok(trainOf(r, b).open);
  assert.strictEqual(r.turn, c);
  assert.strictEqual(r.phase, 'playing');
});

test('whole games with bots, 2 to 8 players: tiles kept, trains valid, 13 rounds, lowest wins', () => {
  for (let n = 2; n <= 8; n++) {
    const { r, ids } = room(n);
    r.start(ids[0]);
    let moves = 0;
    let doubles = 0;
    let opened = 0;
    while (r.phase !== 'gameOver') {
      if (r.phase === 'roundEnd') { clearTimeout(r.timers.next); r.newRound(); continue; }
      const before = r.moveNo;
      r.autoMove(r.turn);
      assert.ok(r.moveNo > before, 'a bot always moves');
      if (r.phase === 'playing') {
        assertConserved(r);
        assertTrains(r);
        if (r.train.doubleOpen) doubles++;
        if (r.train.trains.some((x) => x.owner && x.open)) opened++;
      }
      if (++moves > 20000) throw new Error('game never ends');
    }
    clearTimeout(r.timers.next);
    assert.strictEqual(r.round, 13);
    const low = Math.min(...ids.map((id) => pl(r, id).score));
    assert.strictEqual(pl(r, r.gameWinnerId).score, low);
    assert.ok(doubles > 0 && opened > 0, 'doubles and markers come up in a whole game');
  }
});

test('the view: plays shaped like the classic game, the trains, no other hands', () => {
  const { r, ids: [a, b] } = room(2);
  r.start(a);
  const v = r.viewFor(a);
  assert.strictEqual(v.settings.variant, 'train');
  assert.strictEqual(v.train.engine, 12);
  assert.strictEqual(v.train.trains.length, 3);
  assert.ok(v.me.plays.every((p) => Array.isArray(p.sides) && p.sides.every((s) => [a, MEX].includes(s))));
  assert.strictEqual(v.me.canDraw, !v.me.plays.length);
  assert.ok(!JSON.stringify(v).includes(JSON.stringify(pl(r, b).hand)));
  assert.deepStrictEqual(r.viewFor(b).me.plays, [], 'not b\'s turn');
});

// ---------- over sockets ----------
const PORT = 3993;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-mt-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '', DOM_ROUND_END_MS: '300' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve) => server.stdout.on('data', (d) => { if (String(d).includes('running')) resolve(); }));
});
const sockets = [];
afterEach(() => { sockets.splice(0).forEach((s) => s.disconnect()); });
after(async () => {
  const exited = new Promise((r) => server.once('exit', r));
  server.kill();
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true });
});
function client() {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  s.state = null;
  s.on('state', (st) => { s.state = st; });
  s.call = (ev, payload = {}) => new Promise((res) => s.emit(ev, payload, res));
  return s;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await wait(20); }
  throw new Error('timeout');
}

test('sockets: Mexican Train against 3 bots, from create to game over', async () => {
  const host = client();
  assert.ok((await host.call('room:create', { name: 'Nic', lang: 'en', game: 'dominoes' })).ok);
  await until(() => host.state?.game === 'dominoes');
  assert.ok((await host.call('settings:update', { variant: 'train', rounds: 4 })).ok);
  await until(() => host.state.settings.variant === 'train' && host.state.settings.maxPlayers === 8 && host.state.settings.rounds === 4);
  for (let i = 0; i < 3; i++) assert.ok((await host.call('dom:addBot')).ok);
  assert.ok((await host.call('dev:auth', { key: '' })).ok);
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok);
  await until(() => host.state.players.length === 4);
  assert.ok((await host.call('game:start')).ok);
  await until(() => host.state.phase === 'playing');
  assert.strictEqual(host.state.me.hand.length, 15, '4 players: 15 tiles each');
  const engines = new Set();
  let myMoves = 0;
  const end = Date.now() + 150000;
  while (host.state.phase !== 'gameOver') {
    if (Date.now() > end) { const s = host.state; console.log(JSON.stringify({ phase: s.phase, round: s.round, turn: s.turn, me: s.me.id, plays: s.me.plays, cd: s.me.canDraw, cp: s.me.canPass, bone: s.boneyard, log: s.log.slice(-4), tr: s.train && s.train.trains.map((x) => [x.id.slice(0, 4), x.v, x.open, x.tiles.length]), dbl: s.train?.doubleOpen })); throw new Error('game never ended'); }
    const st = host.state;
    if (st.train) engines.add(st.train.engine);
    if (st.phase === 'playing' && st.turn === st.me.id) {
      const { me } = st;
      let res;
      if (me.plays.length) res = await host.call('dom:play', { tile: me.plays[0].tile, side: me.plays[0].sides[0] });
      else if (me.canDraw) res = await host.call('dom:draw');
      else if (me.canPass) res = await host.call('dom:pass');
      else throw new Error('my turn with nothing to do');
      if (!res.ok && res.error !== 'not_your_turn') throw new Error(res.error);
      if (res.ok) myMoves++;
      await until(() => host.state !== st, 2000).catch(() => {});
    } else await until(() => host.state !== st, 3000).catch(() => {});
  }
  assert.ok(myMoves > 0);
  assert.deepStrictEqual([...engines].sort((x, y) => y - x), [12, 11, 10, 9]);
  assert.strictEqual(host.state.round, 4);
  const low = Math.min(...host.state.players.map((p) => p.score));
  assert.strictEqual(host.state.players.find((p) => p.id === host.state.gameWinnerId).score, low);
});
