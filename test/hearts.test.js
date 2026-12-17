// Hearts: the rules on their own (HeartsRoom), then a whole game over sockets.
process.env.HEARTS_PAUSE_MS = '0';
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const { HeartsRoom, legalPlays, trickWinner, botPass, botPlay, newDeck, pointsOf } = require('../server/games/hearts');

function room(n, settings = {}) {
  const r = new HeartsRoom('TEST', 'en', () => {});
  r.settings.maxPlayers = 6;
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  Object.assign(r.settings, settings);
  return { r, ids };
}
const all = (r) => r.seats.map((id) => r.players.get(id));
// Plays the current hand out with the bots' moves, checking the cards on the way.
function playHand(r) {
  let moves = 0;
  const round = r.round;
  while (r.round === round && (r.phase === 'passing' || r.phase === 'playing')) {
    if (r.phase === 'passing') {
      for (const id of r.seats) if (!r.players.get(id).passed) r.autoMove(id);
    } else {
      const legal = r.playsFor(r.turn);
      assert.ok(legal.length, 'someone always has a legal card');
      r.autoMove(r.turn);
    }
    if (++moves > 500) throw new Error('hand never ends');
  }
}

test('deck: everyone gets the same cards, the 2 of clubs always in, 26 points', () => {
  for (const n of [3, 4, 5, 6]) {
    const d = newDeck(n);
    assert.strictEqual(d.length % n, 0);
    assert.ok(d.includes('2C'));
    assert.strictEqual(d.reduce((s, c) => s + pointsOf(c), 0), 26);
  }
  const { r, ids } = room(2);
  assert.throws(() => r.start(ids[0]), /need_players/);
  const { r: r4, ids: i4 } = room(4);
  r4.start(i4[0]);
  assert.strictEqual(r4.phase, 'passing');
  assert.strictEqual(r4.passDir, 'left');
  for (const p of all(r4)) assert.strictEqual(p.hand.length, 13);
  r4.destroy();
});

test('legal plays: 2 of clubs first, follow suit, no points on trick 1, hearts must be broken', () => {
  assert.deepStrictEqual(legalPlays(['2C', '5H', 'AS'], [], true, false), ['2C']);
  assert.deepStrictEqual(legalPlays(['3C', '9C', 'QS'], [{ by: 'a', card: '2C' }], true, false), ['3C', '9C']);
  assert.deepStrictEqual(legalPlays(['QS', '5H', '7D'], [{ by: 'a', card: '2C' }], true, false), ['7D']);
  assert.deepStrictEqual(legalPlays(['QS', '5H'], [{ by: 'a', card: '2C' }], true, false), ['5H'], 'only points: a heart, not the queen');
  assert.deepStrictEqual(legalPlays(['5H', '7D'], [], false, false), ['7D']);
  assert.deepStrictEqual(legalPlays(['5H', '7H'], [], false, false), ['5H', '7H'], 'only hearts: may lead them');
  assert.deepStrictEqual(legalPlays(['5H', '7D'], [], false, true), ['5H', '7D']);
  assert.deepStrictEqual(legalPlays(['QS', '5H', '7D'], [{ by: 'a', card: '4C' }], false, false), ['QS', '5H', '7D']);
  assert.strictEqual(trickWinner([{ card: '4C' }, { card: 'AH' }, { card: '9C' }, { card: '5C' }]), 2);
});

test('passing: 3 cards to the left, then right, across and none; cards really move', () => {
  const { r, ids } = room(4);
  r.start(ids[0]);
  const [a, b] = ids;
  assert.strictEqual(r.viewFor(a).me.passTo, b);
  const give = r.players.get(a).hand.slice(0, 3);
  assert.throws(() => r.pass(a, give.slice(0, 2)), /invalid_cards/);
  r.pass(a, give);
  assert.throws(() => r.pass(a, give), /already_passed/);
  for (const id of ids.slice(1)) r.autoMove(id);
  assert.strictEqual(r.phase, 'playing');
  assert.deepStrictEqual([...r.players.get(b).received].sort(), [...give].sort());
  assert.ok(give.every((c) => r.players.get(b).hand.includes(c)));
  assert.ok(r.players.get(r.turn).hand.includes('2C'), 'the 2 of clubs leads');
  const dirs = [];
  for (let i = 0; i < 4; i++) { if (r.phase === 'handOver') r.newHand(); dirs.push(r.passDir); playHand(r); }
  assert.deepStrictEqual(dirs, ['left', 'right', 'across', 'none']);
  r.destroy();
  const { r: r3, ids: i3 } = room(3);
  r3.start(i3[0]);
  const d3 = [];
  for (let i = 0; i < 3; i++) { if (r3.phase === 'handOver') r3.newHand(); d3.push(r3.passDir); playHand(r3); }
  assert.deepStrictEqual(d3, ['left', 'right', 'none'], 'no across with 3');
  r3.destroy();
});

test('scoring: every hand gives out 26 points; shooting the moon gives the others 26', () => {
  for (const n of [3, 4, 5, 6]) {
    const { r, ids } = room(n);
    r.start(ids[0]);
    playHand(r);
    const pts = Object.values(r.lastHand.points).reduce((s, x) => s + x, 0);
    assert.ok(pts === 26 || (r.lastHand.moonBy && pts === 26 * (n - 1)), `${n} players: ${pts}`);
    r.destroy();
  }
  const { r, ids } = room(4);
  r.start(ids[0]);
  r.phase = 'playing';
  for (const p of all(r)) { p.hand = []; p.handPoints = 0; }
  r.players.get(ids[0]).handPoints = 26 - 1;
  r.players.get(ids[0]).hand = ['AH'];
  r.players.get(ids[1]).hand = ['2C'];
  r.players.get(ids[2]).hand = ['3C'];
  r.players.get(ids[3]).hand = ['4C'];
  r.trickNo = 13; r.heartsBroken = true; r.turn = ids[0];
  r.play(ids[0], 'AH');
  r.play(ids[1], '2C'); r.play(ids[2], '3C'); r.play(ids[3], '4C');
  assert.strictEqual(r.lastHand.moonBy, ids[0]);
  assert.deepStrictEqual(ids.map((id) => r.lastHand.points[id]), [0, 26, 26, 26]);
  r.destroy();
});

test('a whole game: ends at the target, lowest score wins', () => {
  const { r, ids } = room(4, { target: 50 });
  r.start(ids[0]);
  let hands = 0;
  while (r.phase !== 'gameOver') {
    if (r.phase === 'handOver') r.newHand();
    playHand(r);
    if (++hands > 60) throw new Error('game never ends');
  }
  const low = Math.min(...all(r).map((p) => p.score));
  assert.ok(all(r).some((p) => p.score >= 50));
  assert.ok(r.winners.every((id) => r.players.get(id).score === low));
  assert.strictEqual(r.results[0].score, low);
  r.destroy();
});

test('bots: pass the queen, duck under, dump points when void', () => {
  assert.ok(botPass(['QS', '2C', '3D', '4D', 'AH', '5C']).includes('QS'));
  assert.strictEqual(botPlay(['3S', 'QS', '9D'], [{ card: 'KS' }], false, true, 4), 'QS', 'queen under the king');
  assert.strictEqual(botPlay(['QS', '5H', '9H'], [{ card: 'KD' }], false, true, 4), 'QS', 'void: dump the queen');
  assert.strictEqual(botPlay(['4D', '8D', 'JD'], [{ card: '9D' }, { card: '2D' }], false, true, 4), '8D', 'highest card under');
});

test('leaving mid-game: a bot takes the seat, cards and score', () => {
  const { r, ids } = room(4);
  r.start(ids[0]);
  const hand = [...r.players.get(ids[1]).hand];
  r.removePlayer(ids[1]);
  assert.strictEqual(r.seats.length, 4);
  const bot = r.players.get(r.seats[1]);
  assert.ok(bot.isBot);
  assert.deepStrictEqual(bot.hand, hand);
  playHand(r);
  assert.ok(r.lastHand);
  r.destroy();
});

// ---------- over sockets ----------
const PORT = 3989;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-hearts-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '', HEARTS_PAUSE_MS: '50' }, stdio: ['ignore', 'pipe', 'inherit'],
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

test('sockets: a Hearts game against bots, from create to game over', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Nic', lang: 'fr', game: 'hearts' });
  assert.ok(made.ok);
  await until(() => host.state?.game === 'hearts');
  assert.ok((await host.call('hearts:addBot')).ok);
  assert.strictEqual((await host.call('game:start')).error, 'need_players');
  assert.ok((await host.call('hearts:addBot')).ok);
  assert.ok((await host.call('settings:update', { target: 50 })).ok);
  assert.strictEqual((await host.call('fish:ask', {})).error, 'wrong_game');
  assert.ok((await host.call('dev:auth', { key: '' })).ok);
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok);
  const guest = client();
  assert.ok((await guest.call('room:join', { name: 'Amie', code: made.code })).ok);
  await until(() => host.state?.players.length === 4);
  assert.ok((await host.call('game:start')).ok);
  await until(() => host.state.phase === 'passing');
  assert.strictEqual(host.state.me.hand.length, 13);
  let played = 0;
  const end = Date.now() + 90000;
  while (host.state.phase !== 'gameOver') {
    if (Date.now() > end) throw new Error('game never ended');
    for (const s of [host, guest]) {
      const st = s.state;
      if (st.phase === 'passing' && !st.me.passed) {
        const res = await s.call('hearts:pass', { cards: botPass(st.me.hand) });
        if (!res.ok && res.error !== 'already_passed' && res.error !== 'wrong_phase') throw new Error(res.error);
      } else if (st.phase === 'playing' && st.turn === st.me.id && st.me.plays.length) {
        const res = await s.call('hearts:play', { card: st.me.plays[0] });
        if (res.ok) played += 1; else if (!['not_your_turn', 'illegal_card', 'card_not_in_hand', 'wrong_phase'].includes(res.error)) throw new Error(res.error);
      }
    }
    await wait(10);
  }
  assert.ok(played > 0);
  const st = host.state;
  assert.ok(st.players.some((p) => p.score >= 50));
  assert.ok(st.winners.includes(st.gameWinnerId));
  assert.strictEqual(st.results.length, 4);
});

test('sockets: switching a room to Hearts', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Host', lang: 'en' });
  const a = client();
  await a.call('room:join', { name: 'Ann', code: made.code });
  await until(() => host.state?.players.length === 2);
  assert.ok((await host.call('room:game', { game: 'hearts' })).ok);
  await until(() => a.state?.game === 'hearts');
  assert.strictEqual((await host.call('game:start')).error, 'need_players');
  assert.ok((await host.call('hearts:addBot')).ok);
  assert.ok((await host.call('game:start')).ok);
  await until(() => a.state.phase === 'passing' && a.state.me.hand.length === 17);
});
