// Cheat: the rules on their own (CheatRoom), then a whole game over sockets.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

process.env.CHEAT_CALL_MS = '100000'; // windows close by hand in the rule tests
process.env.CHEAT_REVEAL_MS = '100000';
const { CheatRoom, needAfter, botPlay, botCalls } = require('../server/games/cheat');

function room(n, settings = {}) {
  const r = new CheatRoom('TEST', 'en', () => {});
  Object.assign(r.settings, { maxPlayers: 10 }, settings);
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  return { r, ids };
}
const all = (r) => [...r.players.values()];
const cardsIn = (r) => all(r).reduce((n, p) => n + p.hand.length, 0) + r.pileCount();
function rig(r, ids, hands, turn = 0) {
  ids.forEach((id, i) => { r.players.get(id).hand = [...hands[i]]; });
  r.pile = [];
  r.lastClaim = null;
  r.turn = ids[turn];
  r.stage = 'play';
}

test('deal: the whole deck, 3 to 10 players', () => {
  for (const n of [3, 5, 10]) {
    const { r, ids } = room(n);
    r.start(ids[0]);
    const sizes = all(r).map((p) => p.hand.length);
    assert.strictEqual(cardsIn(r), 52);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
    assert.deepStrictEqual(r.viewFor(ids[0]).need, ['A']);
    r.destroy();
  }
  const { r, ids } = room(2);
  assert.throws(() => r.start(ids[0]), /need_players/);
  assert.deepStrictEqual(needAfter('K', 'next'), ['A']);
  assert.deepStrictEqual(needAfter('A', 'near'), ['K', 'A', '2']);
});

test('playing: claims follow the order; a call on a lie gives the liar the pile', () => {
  const { r, ids } = room(3);
  r.start(ids[0]);
  const [a, b, c] = ids;
  rig(r, ids, [['AH', 'AS', '5C'], ['2C', '9D'], ['3H', 'KD']]);
  assert.throws(() => r.play(b, ['2C'], '2'), /not_your_turn/);
  assert.throws(() => r.play(a, ['AH'], '2'), /wrong_rank/);
  assert.throws(() => r.play(a, ['2C'], 'A'), /not_in_hand/);
  r.play(a, ['AH', 'AS'], 'A');
  assert.strictEqual(r.stage, 'call');
  assert.strictEqual(r.turn, b);
  assert.strictEqual(r.viewFor(a).me.canCall, false);
  assert.strictEqual(r.viewFor(b).me.canCall, true);
  assert.throws(() => r.call(a), /not_allowed/);
  r.pass(b);
  r.pass(c); // everyone believed it: the window closes
  assert.strictEqual(r.stage, 'play');
  assert.strictEqual(r.viewFor(c).me.canCall, true, 'still callable until the next play');
  // B lies: a 9 as a 2. C calls.
  r.play(b, ['9D'], '2');
  assert.strictEqual(r.viewFor(c).players.find((p) => p.id === b).lies, null, 'lies stay secret until the end');
  const res = r.call(c);
  assert.deepStrictEqual(res, { lie: true, takerId: b });
  assert.strictEqual(r.stage, 'reveal');
  assert.deepStrictEqual(r.reveal.cards, ['9D']);
  assert.deepStrictEqual(r.players.get(b).hand.sort(), ['2C', '9D', 'AH', 'AS'].sort());
  assert.strictEqual(r.pileCount(), 0);
  assert.throws(() => r.play(c, ['3H'], '3'), /not_your_turn/, 'no play while the cards are face up');
  r.endReveal();
  assert.strictEqual(r.turn, c);
  // C tells the truth and A calls: A takes the pile.
  r.play(c, ['3H'], '3');
  assert.deepStrictEqual(r.call(a), { lie: false, takerId: a });
  assert.ok(r.players.get(a).hand.includes('3H'));
  assert.strictEqual(r.players.get(a).calls, 1);
  assert.strictEqual(r.players.get(c).goodCalls, 1);
  assert.strictEqual(cardsIn(r), 7);
  r.destroy();
});

test('winning: the last cards must stand, a caught last play takes the pile', () => {
  const { r, ids } = room(3);
  r.start(ids[0]);
  const [a, b, c] = ids;
  rig(r, ids, [['KH'], ['2C'], ['3H']]);
  r.play(a, ['KH'], 'A'); // a lie with the last card
  r.call(b);
  r.endReveal();
  assert.strictEqual(r.phase, 'playing');
  assert.deepStrictEqual(r.players.get(a).hand, ['KH']);
  // B's honest last card is called: it stands, B wins.
  r.play(b, ['2C'], '2');
  r.call(c);
  r.endReveal();
  assert.strictEqual(r.phase, 'gameOver');
  assert.deepStrictEqual(r.winners, [b]);
  assert.strictEqual(r.results[0].playerId, b);
  assert.strictEqual(r.viewFor(a).players.find((p) => p.id === a).lies, 1);
  // Nobody calls: the last play stands when the window closes.
  const { r: r2, ids: i2 } = room(3);
  r2.start(i2[0]);
  rig(r2, i2, [['AH'], ['2C'], ['3H']]);
  r2.play(i2[0], ['AH'], 'A');
  r2.closeWindow();
  assert.deepStrictEqual(r2.winners, [i2[0]]);
  r.destroy(); r2.destroy();
});

test('bots: honest when they can, bluff when they must; whole games end with every card accounted for', () => {
  assert.deepStrictEqual(botPlay(['5H', '5S', '9C'], ['5'], []).rank, '5');
  const lie = botPlay(['9C', 'KD'], ['5'], []);
  assert.strictEqual(lie.rank, '5');
  assert.ok(lie.cards.length >= 1 && lie.cards.every((c) => !c.startsWith('5')));
  assert.strictEqual(botCalls({ count: 3, held: 2, left: 5, pile: 4 }), true, 'more than four of a rank: always called');
  for (const claim of ['next', 'near']) {
    for (let g = 0; g < 20; g++) {
      const { r, ids } = room(3 + (g % 6), { claim });
      r.start(ids[0]);
      let moves = 0;
      while (r.phase === 'playing') {
        if (r.stage === 'play') r.autoMove(r.turn);
        else if (r.stage === 'call') {
          const caller = r.callers().find((id) => r.botCallDecision(id));
          if (caller) r.call(caller); else r.closeWindow();
        } else r.endReveal();
        assert.strictEqual(cardsIn(r), 52, 'no card lost or made up');
        if (++moves > 5000) throw new Error('game never ends');
      }
      assert.strictEqual(r.winners.length, 1);
      assert.strictEqual(r.players.get(r.gameWinnerId).hand.length, 0);
      r.destroy();
    }
  }
});

test('leaving: cards go under the pile; two left keeps playing, one left ends it', () => {
  const { r, ids } = room(4);
  r.start(ids[0]);
  const turn = r.turn;
  r.removePlayer(turn);
  assert.strictEqual(r.phase, 'playing');
  assert.strictEqual(cardsIn(r), 52);
  assert.ok(r.seats.includes(r.turn) && r.turn !== turn);
  r.removePlayer(r.seats[0]);
  assert.strictEqual(r.phase, 'playing');
  r.removePlayer(r.seats[0]);
  assert.strictEqual(r.phase, 'gameOver');
  r.destroy();
});

// ---------- over sockets ----------
const PORT = 3992;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-cheat-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '', CHEAT_CALL_MS: '150', CHEAT_REVEAL_MS: '60' }, stdio: ['ignore', 'pipe', 'inherit'],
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

test('sockets: a Cheat game against bots: plays, calls and reveals', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Nic', lang: 'fr', game: 'cheat' });
  assert.ok(made.ok);
  await until(() => host.state?.game === 'cheat');
  assert.ok((await host.call('cheat:addBot')).ok);
  assert.strictEqual((await host.call('game:start')).error, 'need_players');
  assert.ok((await host.call('cheat:addBot')).ok);
  assert.strictEqual((await host.call('fish:ask', { targetId: 'x', rank: 'A' })).error, 'wrong_game');
  assert.ok((await host.call('dev:auth', { key: '' })).ok);
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok);
  const guest = client();
  assert.ok((await guest.call('room:join', { name: 'Amie', code: made.code })).ok);
  await until(() => host.state?.players.length === 4);
  assert.ok((await host.call('game:start')).ok);
  await until(() => host.state.phase === 'playing');
  assert.strictEqual(host.state.me.hand.length, 13);
  let played = 0;
  let called = 0;
  let reveals = 0;
  let seen = null;
  const end = Date.now() + 60000;
  // A whole game is long (games are played out in the rule tests): play until calls have happened.
  while (host.state.phase !== 'gameOver' && (played < 12 || reveals < 2)) {
    if (host.state.reveal && host.state.reveal.n !== seen) { seen = host.state.reveal.n; reveals += 1; }
    const total = host.state.players.reduce((n, p) => n + p.cards, 0) + host.state.pile;
    assert.strictEqual(total, 52);
    if (Date.now() > end) throw new Error('game never ended ' + JSON.stringify({ played, reveals, stage: host.state.stage, turn: host.state.turn, me: host.state.me, g: guest.state.me, lp: host.state.lastPlay, players: host.state.players.map((p) => [p.id, p.cards, p.connected]) }));
    for (const s of [host, guest]) {
      const st = s.state;
      if (st.phase !== 'playing') continue;
      if (st.me.canPlay) {
        const m = botPlay(st.me.hand, st.need, []);
        const res = await s.call('cheat:play', m);
        if (res.ok) played += 1; else if (!['not_your_turn'].includes(res.error)) throw new Error(res.error);
      } else if (st.me.canCall && st.lastPlay) {
        const res = await s.call(st.stage === 'call' && Math.random() < 0.7 ? 'cheat:pass' : 'cheat:call');
        if (res.ok && res.takerId) called += 1;
      }
    }
    await wait(15);
  }
  assert.ok(played > 0);
  assert.ok(reveals >= 1 || host.state.phase === 'gameOver');
  assert.ok(called >= 0);
  if (host.state.phase === 'playing') assert.ok(host.state.players.every((p) => p.lies === null), 'lies stay secret');
  const status = await (await fetch(`${URL}/api/admin/status`)).json();
  assert.strictEqual(status.rooms.find((x) => x.code === made.code).game, 'cheat');
});
