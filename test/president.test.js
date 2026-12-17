// Asshole / President: the rules on their own (PresidentRoom), then whole games over sockets,
// and switching a room between games from the lobby.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

process.env.MIN_REVEAL_MS = '0';
const { PresidentRoom, playError, botMove, botGive, swapPlan, titlesFor, valueOf } = require('../server/games/president');

// A room with n seated players and no timers left running.
function room(n, settings = {}) {
  const r = new PresidentRoom('TEST', 'en', () => {});
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  Object.assign(r.settings, settings);
  return { r, ids };
}
// Plays the whole current round with the bot's choices; returns how many moves it took.
function playRound(r) {
  let moves = 0;
  while (r.phase === 'swapping') for (const s of r.swaps.filter((x) => !x.given)) r.autoGive(s.high);
  while (r.phase === 'playing') {
    r.autoMove(r.turn);
    if (++moves > 2000) throw new Error('round never ends');
  }
  return moves;
}
const cardsIn = (r) => [...r.players.values()].reduce((n, p) => n + p.hand.length, 0);

test('rules: legal plays, ranks with 2 on top, sets must match in size', () => {
  assert.strictEqual(playError(['5H'], null), null);
  assert.strictEqual(playError(['5H', '5S'], null), null);
  assert.strictEqual(playError(['5H', '6S'], null), 'same_rank');
  const pile = { count: 2, value: valueOf('9C') };
  assert.strictEqual(playError(['10H', '10S'], pile), null);
  assert.strictEqual(playError(['8H', '8S'], pile), 'too_low');
  assert.strictEqual(playError(['9H', '9S'], pile), 'too_low');
  assert.strictEqual(playError(['9H', '9S'], pile, true), null, 'equal rank allowed with the skip rule');
  assert.strictEqual(playError(['KH'], pile), 'wrong_card_count');
  // 2s cut: one 2 on a pair, two 2s on three or four of a kind (not one).
  assert.strictEqual(playError(['2H'], { count: 2, value: valueOf('KC') }), null);
  assert.strictEqual(playError(['2H', '2S'], { count: 4, value: valueOf('9C') }), null);
  assert.strictEqual(playError(['2H', '2S'], { count: 3, value: valueOf('9C') }), null);
  assert.strictEqual(playError(['2H'], { count: 3, value: valueOf('9C') }), 'wrong_card_count');
  assert.strictEqual(playError(['2H'], { count: 2, value: valueOf('2C') }), 'wrong_card_count', 'nothing cuts 2s');
  assert.ok(valueOf('2C') > valueOf('AC') && valueOf('AC') > valueOf('KC') && valueOf('3C') === 0);
  assert.deepStrictEqual(titlesFor(3), ['president', 'citizen', 'asshole']);
  assert.deepStrictEqual(titlesFor(5), ['president', 'vicePresident', 'citizen', 'viceAsshole', 'asshole']);
  assert.deepStrictEqual(swapPlan(['a', 'b', 'c']), [{ high: 'a', low: 'c', count: 2 }]);
  assert.deepStrictEqual(swapPlan(['a', 'b', 'c', 'd']), [{ high: 'a', low: 'd', count: 2 }, { high: 'b', low: 'c', count: 1 }]);
});

test('bots: shed low cards, keep sets, save 2s, give back their worst', () => {
  assert.deepStrictEqual(botMove(['4C', '4D', '9H', 'KS', '2C'], null).cards, ['4C', '4D']);
  assert.deepStrictEqual(botMove(['2C', '2D'], null).cards, ['2C', '2D']);
  const pile = { count: 1, value: valueOf('8C') };
  assert.deepStrictEqual(botMove(['4C', '9D', '9H', 'JS', '2C'], pile).cards, ['JS'], 'a single before breaking a pair');
  assert.ok(botMove(['3C', '4D', '5H', '6S', '7C', '2C'], { count: 1, value: valueOf('AC') }).pass, 'keeps its 2 early on');
  assert.deepStrictEqual(botMove(['2C'], { count: 1, value: valueOf('AC') }).cards, ['2C'], 'goes out with it');
  assert.deepStrictEqual(botMove(['5C', '2D'], { count: 2, value: valueOf('KC') }).cards, ['2D'], 'cuts a pair with a 2 to go out');
  assert.deepStrictEqual(botMove(['2D', '2S', 'AC'], { count: 4, value: valueOf('9C') }).cards, ['2D', '2S'], 'two 2s on a four');
  assert.deepStrictEqual(botGive(['3C', '3D', '5H', '9S', 'AC'], 2), ['5H', '9S']);
});

test('a round: 52 cards dealt, 3 of clubs leads, turns go around, everyone gets a place', () => {
  const { r, ids } = room(4);
  r.start(ids[0]);
  assert.strictEqual(r.phase, 'playing');
  assert.strictEqual(cardsIn(r), 52);
  assert.ok([...r.players.values()].every((p) => p.hand.length === 13));
  assert.ok(r.pl(r.turn).hand.includes('3C'), 'the 3 of clubs leads round 1');
  assert.throws(() => r.pass(r.turn), /must_lead/);
  const other = ids.find((id) => id !== r.turn);
  assert.throws(() => r.play(other, [r.pl(other).hand[0]]), /not_your_turn/);
  playRound(r);
  assert.strictEqual(r.phase, 'roundEnd');
  assert.strictEqual(r.results.length, 4);
  assert.deepStrictEqual(r.results.map((x) => x.title), ['president', 'vicePresident', 'viceAsshole', 'asshole']);
  assert.deepStrictEqual(r.results.map((x) => x.gained), [3, 2, 1, 0]);
  assert.strictEqual([...r.players.values()].reduce((n, p) => n + p.points, 0), 6);
});

test('passing, trick won by the last player, and a 2 ends the trick at once', () => {
  const { r, ids } = room(3);
  r.start(ids[0]);
  const [a, b, c] = ids.map((id) => r.pl(id));
  // Rig the hands so the moves are known.
  a.hand = ['3C', '5C', 'KC']; b.hand = ['4D', '6D', 'QD']; c.hand = ['7H', '2H', '8H'];
  r.seats = ids; r.turn = a.id; r.pile = null;
  r.play(a.id, ['3C']);
  assert.strictEqual(r.turn, b.id);
  r.play(b.id, ['4D']);
  r.pass(c.id);
  r.play(a.id, ['5C']);
  r.play(b.id, ['6D']);
  assert.strictEqual(r.turn, a.id, 'c passed earlier and sits out the trick');
  r.pass(a.id);
  assert.strictEqual(r.pile, null, 'everyone else passed: the trick ends');
  assert.strictEqual(r.turn, b.id, 'and b, who played last, leads');
  r.play(b.id, ['QD']);
  r.play(c.id, ['2H']);
  assert.strictEqual(r.pile, null, 'a 2 ends the trick');
  assert.strictEqual(r.turn, c.id);
  // A single 2 cuts a pair, and its player leads next.
  a.hand = ['9C', '9D', 'KC']; b.hand = ['2D', '4S', '6D']; c.hand = ['7H', '8H'];
  r.turn = a.id;
  r.play(a.id, ['9C', '9D']);
  assert.throws(() => r.play(b.id, ['2D', '4S']), /same_rank/);
  r.play(b.id, ['2D']);
  assert.strictEqual(r.pile, null);
  assert.strictEqual(r.turn, b.id);
});

test('same rank skips the next player when that rule is on', () => {
  const { r, ids } = room(3, { equalSkip: true });
  r.start(ids[0]);
  const [a, b, c] = ids.map((id) => r.pl(id));
  a.hand = ['5C', '9C', 'KC']; b.hand = ['5D', '6D', 'QD']; c.hand = ['7H', '8H', 'JH'];
  r.seats = ids; r.turn = a.id; r.pile = null;
  r.play(a.id, ['5C']);
  r.play(b.id, ['5D']);
  assert.strictEqual(r.turn, a.id, 'c was skipped');
});

test('swaps: the Asshole gives their 2 best cards, the President picks 2 to give back; the Asshole leads', () => {
  const { r, ids } = room(4);
  r.start(ids[0]);
  playRound(r);
  const order = r.lastOrder;
  r.next(r.hostId);
  assert.strictEqual(r.phase, 'swapping');
  const pres = r.pl(order[0]);
  const ass = r.pl(order[3]);
  assert.strictEqual(pres.hand.length, 15);
  assert.strictEqual(ass.hand.length, 11);
  const swap = r.swaps[0];
  const best = Math.max(...ass.hand.map(valueOf));
  assert.ok(swap.taken.every((c) => valueOf(c) >= best), 'the best cards were taken');
  assert.throws(() => r.give(ass.id, [ass.hand[0]]), /not_allowed/);
  assert.throws(() => r.give(pres.id, [pres.hand[0]]), /wrong_card_count/);
  const back = pres.hand.slice(0, 2);
  r.give(pres.id, back);
  assert.strictEqual(r.phase, 'swapping', 'the Vice-President still owes a card');
  r.autoGive(order[1]);
  assert.strictEqual(r.phase, 'playing');
  assert.ok(back.every((c) => ass.hand.includes(c)));
  assert.ok([...r.players.values()].every((p) => p.hand.length === 13));
  assert.strictEqual(r.turn, ass.id, 'the Asshole leads');
});

test('a whole game with every number of players ends with a winner; players leaving mid-round', () => {
  for (let n = 3; n <= 8; n++) {
    const { r, ids } = room(n, { rounds: 3 });
    r.start(ids[0]);
    for (let round = 1; round <= 3; round++) {
      assert.strictEqual(cardsIn(r), 52);
      playRound(r);
      if (round < 3) { assert.strictEqual(r.phase, 'roundEnd'); r.next(r.hostId); }
    }
    assert.strictEqual(r.phase, 'gameOver');
    assert.ok(r.players.has(r.gameWinnerId));
    const top = Math.max(...[...r.players.values()].map((p) => p.points));
    assert.strictEqual(r.players.get(r.gameWinnerId).points, top);
    r.destroy();
  }
  const { r, ids } = room(4, { rounds: 2 });
  r.start(ids[0]);
  r.autoMove(r.turn);
  r.removePlayer(r.turn); // leaves on their turn
  assert.strictEqual(r.phase, 'playing');
  assert.ok(r.players.has(r.turn));
  r.removePlayer(ids.find((id) => r.players.has(id) && id !== r.turn));
  playRound(r);
  assert.strictEqual(r.results.length, 2);
  r.destroy();
});

test('a player who dropped out on their turn is played for after a while; a time limit plays for anyone', async () => {
  process.env.PRES_AWAY_MS = '60';
  delete require.cache[require.resolve('../server/games/president')];
  const { PresidentRoom: Fresh } = require('../server/games/president');
  const r = new Fresh('T2', 'en', () => r.syncTurnTimer());
  const ids = ['A', 'B', 'C'].map((n) => r.addPlayer(n).id);
  r.start(ids[0]);
  const first = r.turn;
  r.setConnected(first, false);
  r.syncTurnTimer();
  assert.ok(r.viewFor(ids[0]).awayEndsIn > 0);
  await new Promise((res) => setTimeout(res, 150));
  assert.notStrictEqual(r.turn, first, 'their move was made for them');
  r.destroy();
  delete process.env.PRES_AWAY_MS;
});

// ---------- over sockets ----------
const PORT = 3997;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-pres-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '', PRES_ROUND_END_MS: '60000' }, stdio: ['ignore', 'pipe', 'inherit'],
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

test('sockets: a President game against bots, from create to game over', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Nic', lang: 'fr', game: 'president' });
  assert.ok(made.ok);
  await until(() => host.state?.game === 'president');
  assert.strictEqual((await host.call('game:start')).error, 'need_players');
  assert.ok((await host.call('pres:addBot')).ok);
  assert.ok((await host.call('pres:addBot')).ok);
  assert.ok((await host.call('pres:addBot')).ok);
  assert.strictEqual((await host.call('game:submit', { cardIds: [1] })).error, 'wrong_game');
  assert.ok((await host.call('settings:update', { rounds: 2, maxPlayers: 6 })).ok);
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).error, 'dev tools stay dev-only');
  assert.ok((await host.call('dev:auth', { key: '' })).ok); // open on a dev machine
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok, 'fast bots for the test');
  const guest = client();
  assert.ok((await guest.call('room:join', { name: 'Amie', code: made.code })).ok);
  await until(() => host.state?.players.length === 5);
  assert.ok((await host.call('game:start')).ok);
  // Both humans play the bot's way until the game is over.
  const { botMove: move, botGive: give } = require('../server/games/president');
  let rounds = new Set();
  const end = Date.now() + 60000;
  while (host.state.phase !== 'gameOver') {
    if (Date.now() > end) throw new Error('game never ended');
    for (const s of [host, guest]) {
      const st = s.state;
      rounds.add(st.round);
      if (st.phase === 'playing' && st.turn === st.me.id) {
        const m = move(st.me.hand, st.pile, {});
        const res = m.pass && st.pile ? await s.call('pres:pass') : await s.call('pres:play', { cards: m.cards || [st.me.hand[0]] });
        if (!res.ok && res.error !== 'not_your_turn') throw new Error(res.error);
      } else if (st.phase === 'swapping' && st.me.swap?.role === 'high' && !st.me.swap.done) {
        assert.ok(st.me.swap.taken.every((c) => st.me.hand.includes(c)), 'the best cards arrived');
        await s.call('pres:give', { cards: give(st.me.hand, st.me.swap.count) });
      } else if (st.phase === 'roundEnd' && s === host) {
        assert.strictEqual(st.results.length, 5);
        await s.call('game:next');
      }
    }
    await wait(15);
  }
  assert.ok(rounds.has(2));
  const st = host.state;
  assert.ok(st.players.some((p) => p.id === st.gameWinnerId));
  assert.strictEqual(st.players.reduce((n, p) => n + p.score, 0), 20, 'two rounds of 4+3+2+1+0 points');
  // The admin panel lists it.
  const status = await (await fetch(`${URL}/api/admin/status`)).json();
  assert.strictEqual(status.rooms.find((x) => x.code === made.code).game, 'president');
});

test('sockets: the host switches the room between games; everyone keeps their seat', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Host', lang: 'en' });
  const a = client();
  const b = client();
  await a.call('room:join', { name: 'Ann', code: made.code });
  await b.call('room:join', { name: 'Bob', code: made.code });
  await until(() => host.state?.players.length === 3);
  assert.strictEqual(host.state.game, undefined, 'Cards Against Humanity rooms are the default');
  assert.strictEqual((await a.call('room:game', { game: 'president' })).error, 'not_host');
  assert.ok((await host.call('room:game', { game: 'president' })).ok);
  await until(() => a.state?.game === 'president' && b.state?.game === 'president');
  assert.deepStrictEqual(a.state.players.map((p) => p.name), ['Host', 'Ann', 'Bob']);
  assert.strictEqual(a.state.hostId, made.playerId);
  assert.ok((await host.call('pres:addBot')).ok);
  // Leaving and coming back works in the new game with the old session.
  const resumed = client();
  assert.ok((await resumed.call('room:resume', { code: made.code, token: made.token })).ok);
  await until(() => resumed.state?.game === 'president');
  // Back to Cards Against Humanity: the bot stays behind, people stay.
  assert.ok((await resumed.call('room:game', { game: 'cah' })).ok);
  await until(() => a.state?.game === undefined && a.state.players.length === 3);
  assert.ok((await resumed.call('game:start')).ok, 'and a CAH game starts as before');
  await until(() => a.state?.phase === 'playing' && a.state.me.hand.length === 10);
  assert.strictEqual((await resumed.call('room:game', { game: 'president' })).error, 'game_in_progress');
  // Open games say which game a public room plays.
  await resumed.call('game:lobby');
  await resumed.call('room:game', { game: 'president' });
  await resumed.call('room:public', { on: true });
  const list = await a.call('rooms:public');
  assert.strictEqual(list.rooms.find((x) => x.code === made.code).game, 'president');
});
