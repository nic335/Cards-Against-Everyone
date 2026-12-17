// Go Fish: the rules on their own (GoFishRoom), then a whole game over sockets and switching to it.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const { GoFishRoom, botAsk, rankOf, RANKS } = require('../server/games/gofish');

function room(n, settings = {}) {
  const r = new GoFishRoom('TEST', 'en', () => {});
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  Object.assign(r.settings, settings);
  return { r, ids };
}
const all = (r) => [...r.players.values()];
const cardsIn = (r) => all(r).reduce((n, p) => n + p.hand.length + p.books.length * 4, 0) + r.pond.length;
function playOut(r) {
  let moves = 0;
  while (r.phase === 'playing') {
    r.autoMove(r.turn);
    assert.strictEqual(cardsIn(r), 52, 'no card lost or made up');
    if (++moves > 3000) throw new Error('game never ends');
  }
  return moves;
}
// Sets every hand and the pond by hand (no books checked), with the turn on the first player.
function rig(r, ids, hands, pond = []) {
  ids.forEach((id, i) => { r.players.get(id).hand = [...hands[i]]; });
  r.pond = [...pond];
  r.turn = ids[0];
}

test('deal: 7 cards each for 2-3 players, 5 for 4-6; 2 to 6 players', () => {
  for (let n = 2; n <= 6; n++) {
    const { r, ids } = room(n);
    r.start(ids[0]);
    const size = n <= 3 ? 7 : 5;
    for (const p of all(r)) assert.strictEqual(p.hand.length + p.books.length * 4, size);
    assert.strictEqual(cardsIn(r), 52);
    assert.ok(r.players.has(r.turn));
    r.destroy();
  }
  const { r, ids } = room(1);
  assert.throws(() => r.start(ids[0]), /need_players/);
  const { r: big } = room(6);
  assert.throws(() => big.addPlayer('P7'), /room_full/);
});

test('asking: cards handed over and go again; Go Fish draws; a lucky draw goes again', () => {
  const { r, ids } = room(3);
  r.start(ids[0]);
  const [a, b, c] = ids;
  rig(r, ids, [['5H', 'KS'], ['5C', '5D', '9H'], ['2C']], ['QH', '5S', 'JD']);
  assert.throws(() => r.ask(b, a, '5'), /not_your_turn/);
  assert.throws(() => r.ask(a, b, '9'), /rank_not_in_hand/);
  assert.throws(() => r.ask(a, a, '5'), /invalid_target/);
  assert.deepStrictEqual(r.ask(a, b, '5'), { got: 2, drew: false });
  assert.deepStrictEqual(r.players.get(a).hand, ['5C', '5D', '5H', 'KS']);
  assert.strictEqual(r.turn, a, 'goes again');
  assert.strictEqual(r.lastAsk.again, true);
  // Go Fish: draws JD (pond top is the end), not a K, so the turn moves on.
  assert.deepStrictEqual(r.ask(a, c, 'K'), { got: 0, drew: true });
  assert.strictEqual(r.viewFor(a).me.drew, 'JD');
  assert.strictEqual(r.viewFor(b).me.drew, null);
  assert.strictEqual(r.lastAsk.card, undefined, 'a plain draw stays secret');
  assert.strictEqual(r.turn, b);
  // B asks C for a 9, draws the 5S: no match, turn to C. Then rig a lucky draw for C.
  r.ask(b, c, '9');
  assert.strictEqual(r.turn, c);
  r.pond = ['2H'];
  r.ask(c, a, '2');
  assert.strictEqual(r.lastAsk.drewMatch, true);
  assert.strictEqual(r.lastAsk.card, '2H');
  assert.strictEqual(r.turn, c, 'drew the rank asked for: goes again');
  r.destroy();
});

test('books: four of a kind are laid down; the game ends when all 13 are down', () => {
  const { r, ids } = room(2);
  r.start(ids[0]);
  const [a, b] = ids;
  rig(r, ids, [['7C', '7D', '7H', 'AS'], ['7S', 'KD']], ['3C']);
  r.ask(a, b, '7');
  assert.deepStrictEqual(r.players.get(a).books.slice(-1), ['7']);
  assert.ok(!r.players.get(a).hand.some((c) => rankOf(c) === '7'));
  assert.ok(r.log.some((l) => l.kind === 'book' && l.rank === '7'));
  // The last book: 12 down already, 6 each; A takes the last one and wins 7 to 6.
  r.players.get(a).books = RANKS.slice(0, 6);
  r.players.get(b).books = RANKS.slice(6, 12);
  rig(r, ids, [['KC', 'KD', 'KH'], ['KS']], []);
  r.ask(a, b, 'K');
  assert.strictEqual(r.phase, 'gameOver');
  assert.deepStrictEqual(r.winners, [a]);
  assert.strictEqual(r.results[0].books, 7);
  r.destroy();
});

test('an empty hand draws from the pond on its turn; with an empty pond that player is out', () => {
  const { r, ids } = room(3);
  r.start(ids[0]);
  const [a, b, c] = ids;
  for (const id of ids) r.players.get(id).books = [];
  r.players.get(a).books = ['A', '2', '3', '4', '5', '6', '7', '8'];
  rig(r, ids, [['9C'], ['9D', 'JC'], ['QC']], ['10C']);
  r.ask(a, b, '9'); // A gets the 9D and goes again with 2 cards
  assert.strictEqual(r.turn, a);
  r.ask(a, c, '9'); // Go Fish: draws 10C, turn to B
  assert.strictEqual(r.turn, b);
  assert.strictEqual(r.pond.length, 0);
  r.ask(b, c, 'J'); // nothing to draw; C next
  assert.strictEqual(r.turn, c);
  r.ask(c, b, 'Q');
  // B now has no cards and the pond is empty: out, so A plays.
  rig(r, ids, [['9C'], [], ['9D']], []);
  r.beginTurn(b);
  assert.strictEqual(r.players.get(b).out, true);
  assert.strictEqual(r.turn, c);
  r.destroy();
});

test('bots: ask someone known to hold the rank, avoid ranks just denied', () => {
  const mem = { has: new Map([['x', new Set(['Q'])]]), denied: new Map() };
  assert.deepStrictEqual(botAsk(['QH', '3C', '3D'], [{ id: 'x', cards: 4 }, { id: 'y', cards: 6 }], mem), { targetId: 'x', rank: 'Q' });
  const m2 = { has: new Map(), denied: new Map([['y', new Set(['3'])]]) };
  assert.deepStrictEqual(botAsk(['3C', '3D', 'QH'], [{ id: 'x', cards: 0 }, { id: 'y', cards: 6 }], m2), { targetId: 'y', rank: 'Q' });
  assert.strictEqual(botAsk([], [{ id: 'y', cards: 3 }]), null);
});

test('whole games with 2 to 6 players end with all 13 books; players leaving mid-game', () => {
  for (let n = 2; n <= 6; n++) {
    for (let k = 0; k < 5; k++) {
      const { r, ids } = room(n);
      r.start(ids[0]);
      playOut(r);
      assert.strictEqual(r.phase, 'gameOver');
      assert.strictEqual(all(r).reduce((x, p) => x + p.books.length, 0), 13);
      const top = Math.max(...all(r).map((p) => p.books.length));
      assert.ok(r.winners.length >= 1 && r.winners.every((id) => r.players.get(id).books.length === top));
      assert.strictEqual(r.results.length, n);
      r.destroy();
    }
  }
  const { r } = room(4);
  r.start(r.order[0]);
  r.autoMove(r.turn);
  r.removePlayer(r.turn); // leaves on their turn: their cards go back to the pond
  assert.strictEqual(r.phase, 'playing');
  assert.ok(r.players.has(r.turn));
  let moves = 0;
  while (r.phase === 'playing') { r.autoMove(r.turn); if (++moves > 3000) throw new Error('never ends'); }
  assert.strictEqual(all(r).reduce((x, p) => x + p.books.length, 0) + r.lostBooks, 13);
  const { r: two, ids: t } = room(2);
  two.start(t[0]);
  two.removePlayer(t[1]);
  assert.strictEqual(two.phase, 'gameOver', 'alone at the table: game over');
});

test('a player who dropped out on their turn is played for after a while', async () => {
  process.env.FISH_AWAY_MS = '60';
  delete require.cache[require.resolve('../server/games/gofish')];
  const { GoFishRoom: Fresh } = require('../server/games/gofish');
  const r = new Fresh('T2', 'en', () => r.syncTurnTimer());
  const ids = ['A', 'B', 'C'].map((n) => r.addPlayer(n).id);
  r.start(ids[0]);
  const move = r.moveNo;
  r.setConnected(r.turn, false);
  r.syncTurnTimer();
  assert.ok(r.viewFor(ids[0]).awayEndsIn > 0);
  await new Promise((res) => setTimeout(res, 150));
  assert.ok(r.moveNo > move, 'their ask was made for them');
  r.destroy();
  delete process.env.FISH_AWAY_MS;
});

// ---------- over sockets ----------
const PORT = 3994;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-fish-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '' }, stdio: ['ignore', 'pipe', 'inherit'],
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

test('sockets: a Go Fish game against bots, from create to game over', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Nic', lang: 'fr', game: 'gofish' });
  assert.ok(made.ok);
  await until(() => host.state?.game === 'gofish');
  assert.strictEqual((await host.call('game:start')).error, 'need_players');
  assert.ok((await host.call('fish:addBot')).ok);
  assert.ok((await host.call('fish:addBot')).ok);
  assert.strictEqual((await host.call('pres:play', { cards: ['3C'] })).error, 'wrong_game');
  assert.ok((await host.call('dev:auth', { key: '' })).ok);
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok);
  const guest = client();
  assert.ok((await guest.call('room:join', { name: 'Amie', code: made.code })).ok);
  await until(() => host.state?.players.length === 4);
  assert.ok((await host.call('game:start')).ok);
  await until(() => host.state.phase === 'playing');
  assert.strictEqual(host.state.me.hand.length + host.state.players.find((p) => p.id === host.state.me.id).books.length * 4, 5);
  assert.strictEqual(guest.state.me.hand.every((c) => !host.state.me.hand.includes(c)), true);
  let asked = 0;
  const end = Date.now() + 60000;
  while (host.state.phase !== 'gameOver') {
    if (Date.now() > end) throw new Error('game never ended');
    for (const s of [host, guest]) {
      const st = s.state;
      if (st.phase === 'playing' && st.turn === st.me.id && st.me.hand.length) {
        const others = st.players.filter((p) => p.id !== st.me.id).map((p) => ({ id: p.id, cards: p.cards }));
        const m = botAsk(st.me.hand, others);
        if (!m) continue;
        const res = await s.call('fish:ask', { targetId: m.targetId, rank: m.rank });
        if (res.ok) { asked += 1; assert.strictEqual(typeof res.got, 'number'); } else if (!['not_your_turn', 'rank_not_in_hand', 'target_empty'].includes(res.error)) throw new Error(res.error);
      }
    }
    await wait(15);
  }
  assert.ok(asked > 0);
  const st = host.state;
  assert.strictEqual(st.players.reduce((n, p) => n + p.score, 0), 13);
  assert.ok(st.winners.includes(st.gameWinnerId));
  assert.strictEqual(st.results.length, 4);
  const status = await (await fetch(`${URL}/api/admin/status`)).json();
  assert.strictEqual(status.rooms.find((x) => x.code === made.code).game, 'gofish');
});

test('sockets: switching a room to Go Fish and back; too many players for it', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Host', lang: 'en' });
  const a = client();
  await a.call('room:join', { name: 'Ann', code: made.code });
  await until(() => host.state?.players.length === 2);
  assert.ok((await host.call('room:game', { game: 'gofish' })).ok);
  await until(() => a.state?.game === 'gofish');
  assert.deepStrictEqual(a.state.players.map((p) => p.name), ['Host', 'Ann']);
  assert.ok((await host.call('game:start')).ok, 'two players are enough');
  await until(() => a.state.phase === 'playing' && a.state.me.hand.length > 0);
  assert.strictEqual((await host.call('room:game', { game: 'president' })).error, 'game_in_progress');
  await host.call('game:lobby');
  assert.ok((await host.call('room:game', { game: 'president' })).ok);
  await until(() => a.state?.game === 'president');
  for (let i = 0; i < 5; i++) await host.call('pres:addBot');
  await until(() => a.state.players.length === 7);
  // Go Fish seats 6: the bots come along only while there are seats.
  assert.ok((await host.call('room:game', { game: 'gofish' })).ok);
  await until(() => a.state?.game === 'gofish' && a.state.players.length === 6);
  assert.deepStrictEqual(a.state.players.slice(0, 2).map((p) => p.name), ['Host', 'Ann']);
});
