// Dominoes, Chicken Foot mode (settings.variant 'chicken'): the rules on their own, then a whole
// game over sockets.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

process.env.MIN_REVEAL_MS = '0';
process.env.DOM_ROUND_END_MS = '1';
const { DominoesRoom } = require('../server/games/dominoes');
const CF = require('../server/games/dominoes-modes/chicken');

// A room with n seated players set to Chicken Foot, no timers left running.
function room(n, settings = {}) {
  const r = new DominoesRoom('TEST', 'en', () => {});
  const host = r.addPlayer('P1');
  r.updateSettings(host.id, { variant: 'chicken', maxPlayers: 8, ...settings });
  const ids = [host.id];
  for (let i = 1; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  return { r, ids };
}
const pl = (r, id) => r.players.get(id);
const stop = (r) => Object.values(r.timers).forEach(clearTimeout);
const err = (re) => (e) => re.test(e.code || e.message);
const boardTiles = (r) => (r.cf?.center ? [r.cf.center.t, ...r.cf.branches.flatMap((b) => b.tiles.map((x) => x.t))] : []);
function assertConserved(r) {
  const set = r.settings.cfSet;
  const total = ((set + 1) * (set + 2)) / 2;
  const all = [...[...r.players.values()].flatMap((p) => p.hand), ...r.boneyard, ...boardTiles(r)];
  assert.strictEqual(all.length, total, `all ${total} tiles are in play`);
  assert.strictEqual(new Set(all).size, total, 'no tile twice');
}
// Every branch touches on matching numbers, starting from the number it grows from.
function assertBoard(r) {
  const cf = r.cf;
  const doubles = new Map([['c', cf.center.a]]);
  for (const b of cf.branches) for (const e of b.tiles) if (e.a === e.b) doubles.set(e.n, e.a);
  for (const b of cf.branches) {
    let v = doubles.get(b.from);
    assert.notStrictEqual(v, undefined, `${b.id} grows from a double`);
    for (const e of b.tiles) {
      assert.strictEqual(e.a, v, `${e.t} on ${b.id} touches ${v}`);
      const [lo, hi] = e.t.split('-').map(Number);
      assert.deepStrictEqual([Math.min(e.a, e.b), Math.max(e.a, e.b)], [lo, hi]);
      v = e.b;
    }
    assert.strictEqual(b.v, v, `${b.id}'s open number`);
  }
  assert.strictEqual(cf.branches.filter((b) => b.from === 'c').length, 6, 'six spokes');
  for (const [n] of doubles) if (n !== 'c') assert.strictEqual(cf.branches.filter((b) => b.from === n).length, 3, 'three toes on each chicken');
}
function playHand(r) {
  let moves = 0;
  while (r.phase === 'playing') {
    r.autoMove(r.turn);
    assertConserved(r);
    assertBoard(r);
    if (++moves > 2000) throw new Error('hand never ends');
  }
  return moves;
}

test('chicken foot: sets, hand sizes and penalties', () => {
  assert.strictEqual(CF.tilesOf(9).length, 55);
  assert.strictEqual(CF.tilesOf(12).length, 91);
  assert.strictEqual(CF.handSize(9, 2), 21);
  assert.strictEqual(CF.handSize(9, 4), 11);
  assert.strictEqual(CF.handSize(12, 4), 15);
  assert.strictEqual(CF.handSize(12, 8), 9);
  assert.strictEqual(CF.penaltyOf('0-0'), 50, 'the double blank costs 50');
  assert.strictEqual(CF.penaltyOf('3-9'), 12);
  assert.strictEqual(CF.handPenalty(['0-0', '1-2', '12-12']), 77);
  assert.strictEqual(CF.totalRounds({ cfSet: 9, cfRounds: 0 }), 10);
  assert.strictEqual(CF.totalRounds({ cfSet: 12, cfRounds: 0 }), 13);
  assert.strictEqual(CF.totalRounds({ cfSet: 12, cfRounds: 5 }), 5);
});

test('chicken foot: settings, seats and the start of a hand', () => {
  const { r, ids } = room(3, { cfSet: 12, cfRounds: 3 });
  assert.strictEqual(r.settings.variant, 'chicken');
  assert.strictEqual(r.settings.cfSet, 12);
  assert.strictEqual(r.settings.cfRounds, 3);
  r.updateSettings(ids[0], { cfSet: 7, cfRounds: 4 });
  assert.strictEqual(r.settings.cfSet, 12, 'only 9 or 12');
  assert.strictEqual(r.settings.cfRounds, 3);
  r.start(ids[0]);
  stop(r);
  assert.strictEqual(r.phase, 'playing');
  assert.strictEqual(r.cf.center.t, '12-12', 'hand 1 starts on the top double');
  assert.strictEqual(r.cf.branches.length, 6);
  assert.ok(r.cf.branches.every((b) => !b.tiles.length && b.v === 12));
  const holder = r.cf.center.by;
  assert.notStrictEqual(r.turn, holder, 'the player after the one who laid it goes first');
  assertConserved(r);
  const v = r.viewFor(ids[0]);
  assert.strictEqual(v.variant, 'chicken');
  assert.strictEqual(v.rounds, 3);
  assert.deepStrictEqual(v.cf.need, { from: 'c', left: 6, v: 12 });
  // Hand 2 starts on 11-11.
  r.round = 1;
  r.newRound();
  stop(r);
  assert.strictEqual(r.cf.center.t, '11-11');
});

test('chicken foot: spokes first, then three toes on every chicken', () => {
  const { r, ids } = room(2);
  r.start(ids[0]);
  stop(r);
  const [a, b] = [r.turn, ids.find((id) => id !== r.turn)];
  // Rig: the center is 9-9, spokes are owed; a holds a 9-spoke and an unrelated tile.
  pl(r, a).hand = ['3-9', '1-2', '5-5'];
  pl(r, b).hand = ['5-9', '4-4'];
  assert.throws(() => r.play(a, '1-2', 'b0'), err(/doesnt_fit/));
  assert.throws(() => r.play(b, '5-9', 'b0'), err(/not_your_turn/));
  r.play(a, '3-9', 'b3');
  assert.strictEqual(r.cf.branches.find((x) => x.id === 'b3').v, 3);
  // Fill the other five spokes directly.
  const spokes = r.cf.branches.filter((x) => !x.tiles.length);
  assert.strictEqual(spokes.length, 5);
  for (const [i, sp] of spokes.entries()) { sp.tiles.push({ t: `${i}-9`, a: 9, b: i, by: null, n: 900 + i }); sp.v = i; }
  // Now a 5-9 can only go on an open tip showing a 9 or a 5: none; 5-5 needs a 5 (the spoke with 0-9 ... 4-9 has tips 0..4).
  r.turn = b;
  pl(r, b).hand = ['4-4', '6-6'];
  r.play(b, '4-4', spokes[4].id);
  const toes = r.cf.branches.filter((x) => x.from !== 'c');
  assert.strictEqual(toes.length, 3, 'a double makes a chicken with three toes');
  assert.deepStrictEqual(r.viewFor(a).cf.need, { from: r.cf.branches.find((x) => x.id === spokes[4].id).tiles[1].n, left: 3, v: 4 });
  // While toes are owed, nothing else is open: a 0 tip is there but can't be used.
  pl(r, a).hand = ['0-1', '4-7'];
  assert.deepStrictEqual(r.viewFor(a).me.plays, [{ tile: '4-7', sides: toes.map((x) => x.id) }]);
  assert.throws(() => r.play(a, '0-1', spokes[0].id), err(/doesnt_fit/));
  r.play(a, '4-7', toes[1].id);
  assert.strictEqual(r.viewFor(b).cf.need.left, 2);
});

test('chicken foot: draw once, then pass; the double blank costs 50', () => {
  const { r, ids } = room(2);
  r.start(ids[0]);
  stop(r);
  const a = r.turn;
  const b = ids.find((id) => id !== a);
  pl(r, a).hand = ['1-2'];
  pl(r, b).hand = ['0-0', '3-4'];
  r.boneyard = ['2-3', '1-1'];
  assert.throws(() => r.pass(a), err(/must_draw/));
  r.draw(a);
  assert.deepStrictEqual(pl(r, a).hand, ['1-1', '1-2']);
  assert.throws(() => r.draw(a), err(/already_drew|boneyard_empty/), 'one tile per turn');
  r.pass(a);
  assert.strictEqual(r.turn, b);
  r.draw(b);
  r.pass(b);
  // Boneyard empty, nobody can play: blocked.
  assert.strictEqual(r.boneyard.length, 0);
  r.pass(a);
  assert.strictEqual(r.phase, 'roundEnd');
  assert.strictEqual(r.results.reason, 'blocked');
  assert.ok(r.results.penalty);
  const pen = Object.fromEntries(r.results.hands.map((h) => [h.playerId, h.pips]));
  assert.strictEqual(pen[a], 2 + 3);
  assert.strictEqual(pen[b], 50 + 7 + 5);
  assert.strictEqual(r.results.winnerId, a, 'fewest pips wins a blocked hand');
  assert.strictEqual(pl(r, a).score, 5, 'penalty points add up');
  assert.strictEqual(pl(r, b).score, 62);
  stop(r);
});

test('chicken foot: bots play whole games, lowest total wins', () => {
  for (const [set, n] of [[9, 2], [9, 4], [12, 3], [9, 8]]) {
    const { r, ids } = room(n, { cfSet: set, cfRounds: set === 12 ? 3 : 0 });
    r.start(ids[0]);
    const rounds = CF.totalRounds(r.settings);
    for (let h = 1; h <= rounds; h++) {
      assert.strictEqual(r.round, h);
      assert.strictEqual(r.cf.center.a, set - h + 1, `hand ${h} starts on the next double down`);
      assertConserved(r);
      playHand(r);
      const outs = r.results.hands;
      assert.strictEqual(outs.length, n);
      if (r.results.reason === 'domino') assert.strictEqual(outs.find((x) => x.playerId === r.results.winnerId).tiles.length, 0);
      if (h < rounds) { assert.strictEqual(r.phase, 'roundEnd'); stop(r); r.newRound(); }
    }
    assert.strictEqual(r.phase, 'gameOver');
    const low = Math.min(...[...r.players.values()].map((p) => p.score));
    assert.strictEqual(pl(r, r.gameWinnerId).score, low);
    stop(r);
  }
});

test('chicken foot: a player leaving mid-hand', () => {
  const { r, ids } = room(3);
  r.start(ids[0]);
  stop(r);
  const gone = r.turn;
  const tiles = pl(r, gone).hand.length;
  const yard = r.boneyard.length;
  r.removePlayer(gone);
  assert.strictEqual(r.boneyard.length, yard + tiles, 'their tiles go back to the boneyard');
  assert.notStrictEqual(r.turn, gone);
  assert.ok(r.players.has(r.turn));
  playHand(r);
  stop(r);
});

// ---------- over sockets ----------
const PORT = 3991;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-cf-'));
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

test('sockets: a short Chicken Foot game against bots', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Nic', lang: 'fr', game: 'dominoes' });
  assert.ok(made.ok);
  await until(() => host.state?.game === 'dominoes');
  assert.ok((await host.call('settings:update', { variant: 'chicken', cfSet: 9, cfRounds: 3, maxPlayers: 8 })).ok);
  for (let i = 0; i < 4; i++) assert.ok((await host.call('dom:addBot')).ok);
  assert.ok((await host.call('dev:auth', { key: '' })).ok);
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok);
  await until(() => host.state.players.length === 5 && host.state.settings.variant === 'chicken');
  assert.ok((await host.call('game:start')).ok);
  await until(() => host.state.phase === 'playing');
  assert.strictEqual(host.state.variant, 'chicken');
  assert.strictEqual(host.state.cf.center.t, '9-9');
  assert.strictEqual(host.state.rounds, 3);
  const seen = new Set();
  let myMoves = 0;
  const end = Date.now() + 120000;
  while (host.state.phase !== 'gameOver') {
    if (Date.now() > end) throw new Error('game never ended');
    const st = host.state;
    seen.add(st.round);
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
    } else if (st.phase === 'roundEnd') {
      assert.ok(st.results.penalty);
      const res = await host.call('game:next');
      if (!res.ok && res.error !== 'wrong_phase') throw new Error(res.error);
    }
    await wait(15);
  }
  assert.ok(myMoves > 0);
  assert.deepStrictEqual([...seen].sort(), [1, 2, 3]);
  const st = host.state;
  const low = Math.min(...st.players.map((p) => p.score));
  assert.strictEqual(st.players.find((p) => p.id === st.gameWinnerId).score, low, 'lowest score wins');
});
