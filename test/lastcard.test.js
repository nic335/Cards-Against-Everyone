// Last Card: the rules on their own (LastCardRoom), then whole games over sockets.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

process.env.MIN_REVEAL_MS = '0';
const { LastCardRoom, newDeck, canPlay, botMove, pointsOf, handPoints } = require('../server/games/lastcard');

// A started room with n players; then the hands, top card and turn are set by hand.
function room(n, settings = {}) {
  const r = new LastCardRoom('TEST', 'en', () => {});
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  Object.assign(r.settings, settings);
  r.start(ids[0]);
  return { r, ids };
}
function rig(r, ids, { hands, top, color, turn = 0, dir = 1 }) {
  hands.forEach((h, i) => { r.pl(ids[i]).hand = [...h]; });
  r.top = top;
  r.color = color || top[0];
  r.dir = dir;
  r.pending = null;
  r.drawn = null;
  r.exposed = null;
  r.turn = ids[turn];
}
const hand = (r, id) => r.pl(id).hand;
const total = (r) => [...r.players.values()].reduce((n, p) => n + p.hand.length, 0) + r.deck.length + r.discard.length + 1;

test('the deck: 108 cards, 25 per color, 4 wilds and 4 wild +4s; points', () => {
  const d = newDeck();
  assert.strictEqual(d.length, 108);
  for (const c of 'RYGB') assert.strictEqual(d.filter((x) => x[0] === c).length, 25);
  assert.strictEqual(d.filter((x) => x === 'WC').length, 4);
  assert.strictEqual(d.filter((x) => x === 'W4').length, 4);
  assert.strictEqual(d.filter((x) => x === 'R0').length, 1);
  assert.strictEqual(d.filter((x) => x === 'R7').length, 2);
  assert.strictEqual(pointsOf('G7'), 7);
  assert.strictEqual(pointsOf('BS'), 20);
  assert.strictEqual(pointsOf('W4'), 50);
  assert.strictEqual(handPoints(['R1', 'YD', 'WC']), 71);
});

test('matching: same color, same number or symbol, wilds anywhere; Draws only stack when allowed', () => {
  const at = { top: 'R5', color: 'R' };
  assert.ok(canPlay('R9', at));
  assert.ok(canPlay('B5', at));
  assert.ok(!canPlay('B6', at));
  assert.ok(canPlay('WC', at) && canPlay('W4', at));
  assert.ok(canPlay('GS', { top: 'YS', color: 'Y' }), 'symbol on symbol');
  assert.ok(!canPlay('G5', { top: 'WC', color: 'B' }), 'a wild only leaves its color');
  assert.ok(canPlay('B5', { top: 'WC', color: 'B' }));
  const pending = { kind: 'two', count: 2 };
  assert.ok(!canPlay('RD', { ...at, pending }));
  assert.ok(canPlay('BD', { ...at, pending, stacking: true }));
  assert.ok(canPlay('W4', { ...at, pending, stacking: true }));
  assert.ok(!canPlay('RD', { ...at, pending: { kind: 'four', count: 4 }, stacking: true }), 'no +2 on a +4');
});

test('bots: keep wilds for last, attack a player close to going out, pick their main color', () => {
  assert.strictEqual(botMove(['R9', 'R2', 'WC', 'B5'], { top: 'R5', color: 'R' }).card, 'R9', 'the highest card of the color held most');
  assert.strictEqual(botMove(['R9', 'RS', 'RD'], { top: 'R5', color: 'R', nextCards: 1 }).card, 'RD');
  const w = botMove(['WC', 'G1', 'G2', 'B3'], { top: 'R5', color: 'R' });
  assert.deepStrictEqual(w, { card: 'WC', color: 'G' });
  assert.ok(botMove(['G1'], { top: 'R5', color: 'R' }).draw);
  assert.ok(botMove(['G1'], { top: 'R5', color: 'R', pending: { kind: 'two', count: 2 } }).take);
});

test('a hand: 7 cards each, a numbered card up top, turns go around and the cards add up', () => {
  const { r, ids } = room(4);
  assert.strictEqual(r.phase, 'playing');
  assert.ok(ids.every((id) => hand(r, id).length === 7 || r.log.some((e) => e.kind === 'draw' && e.playerId === id)));
  assert.notStrictEqual(r.top, 'WC');
  assert.notStrictEqual(r.top, 'W4');
  assert.strictEqual(total(r), 108);
  rig(r, ids, { hands: [['R1', 'G2'], ['R3', 'B3'], ['Y4', 'Y5'], ['B6', 'B7']], top: 'R9' });
  assert.throws(() => r.play(ids[1], 'R3'), /not_your_turn/);
  assert.throws(() => r.play(ids[0], 'G2'), /cant_play/);
  assert.throws(() => r.play(ids[0], 'B9'), /card_not_in_hand/);
  r.play(ids[0], 'R1');
  assert.strictEqual(r.turn, ids[1]);
  assert.strictEqual(r.exposed, ids[0], 'down to one card without calling');
  r.play(ids[1], 'R3');
  assert.strictEqual(r.top, 'R3');
  assert.strictEqual(r.exposed, ids[1], 'the next player moved: only they can be caught now');
});

test('skip, reverse (a skip with two players) and draw two', () => {
  const { r, ids } = room(4);
  rig(r, ids, { hands: [['RS', 'R1', 'R2'], ['R3', 'R4'], ['R5', 'R6'], ['RR', 'R8', 'R9']], top: 'R0' });
  r.play(ids[0], 'RS');
  assert.strictEqual(r.turn, ids[2], 'player 2 skipped');
  r.play(ids[2], 'R5');
  r.play(ids[3], 'RR');
  assert.strictEqual(r.dir, -1);
  assert.strictEqual(r.turn, ids[2], 'back the other way');

  const two = room(2);
  rig(two.r, two.ids, { hands: [['YR', 'Y1', 'Y2'], ['B1', 'B2']], top: 'Y0' });
  two.r.play(two.ids[0], 'YR');
  assert.strictEqual(two.r.turn, two.ids[0], 'reverse with two players: play again');

  const d = room(3);
  rig(d.r, d.ids, { hands: [['GD', 'G1', 'G2'], ['B1', 'B2'], ['Y1', 'Y2']], top: 'G5' });
  d.r.play(d.ids[0], 'GD');
  assert.strictEqual(hand(d.r, d.ids[1]).length, 4, 'drew 2');
  assert.strictEqual(d.r.turn, d.ids[2], 'and lost their turn');
});

test('wild +4: take it, or challenge (guilty: they draw 4; honest: you draw 6)', () => {
  const { r, ids } = room(3);
  rig(r, ids, { hands: [['W4', 'R1', 'G1'], ['B1', 'B2'], ['Y1', 'Y2']], top: 'R5' });
  assert.throws(() => r.play(ids[0], 'W4'), /pick_color/);
  r.play(ids[0], 'W4', 'B');
  assert.strictEqual(r.turn, ids[1]);
  assert.strictEqual(r.pending.count, 4);
  assert.throws(() => r.draw(ids[1]), /must_take/);
  r.challenge(ids[1]);
  assert.strictEqual(hand(r, ids[0]).length, 6, 'guilty: had a red card, draws 4');
  assert.strictEqual(hand(r, ids[1]).length, 2);
  assert.strictEqual(r.turn, ids[1], 'the challenger plays as usual');
  assert.strictEqual(r.color, 'B');

  const h = room(3);
  rig(h.r, h.ids, { hands: [['W4', 'G1', 'G2'], ['B1', 'B2'], ['Y1', 'Y2']], top: 'R5' });
  h.r.play(h.ids[0], 'W4', 'G');
  h.r.challenge(h.ids[1]);
  assert.strictEqual(hand(h.r, h.ids[1]).length, 8, 'honest: the challenger draws 6');
  assert.strictEqual(h.r.turn, h.ids[2]);

  const t = room(3);
  rig(t.r, t.ids, { hands: [['W4', 'G1', 'G2'], ['B1', 'B2'], ['Y1', 'Y2']], top: 'R5' });
  t.r.play(t.ids[0], 'W4', 'G');
  t.r.take(t.ids[1]);
  assert.strictEqual(hand(t.r, t.ids[1]).length, 6);
  assert.strictEqual(t.r.turn, t.ids[2]);
});

test('stacking passes the cards on; without it a +2 lands at once', () => {
  const { r, ids } = room(3, { stacking: true });
  rig(r, ids, { hands: [['RD', 'R1', 'R2'], ['BD', 'B2', 'B3'], ['W4', 'Y2', 'Y3']], top: 'R5' });
  r.play(ids[0], 'RD');
  r.play(ids[1], 'BD');
  assert.throws(() => r.play(ids[2], 'Y2'), /must_take/);
  r.play(ids[2], 'W4', 'Y');
  assert.strictEqual(r.pending.count, 8);
  assert.ok(!r.pending.challengeable, 'a stacked +4 can\'t be challenged');
  r.take(ids[0]);
  assert.strictEqual(hand(r, ids[0]).length, 10);
  assert.strictEqual(r.turn, ids[1]);
});

test('drawing: play the drawn card or keep it; draw until it fits', () => {
  const { r, ids } = room(3);
  rig(r, ids, { hands: [['G1', 'G2'], ['B1', 'B2'], ['Y1', 'Y2']], top: 'R5' });
  r.deck.push('R7');
  r.draw(ids[0]);
  assert.strictEqual(r.drawn.card, 'R7');
  assert.throws(() => r.play(ids[0], 'G1'), /must_play_drawn|cant_play/);
  assert.throws(() => r.draw(ids[0]), /already_drew/);
  r.play(ids[0], 'R7');
  assert.strictEqual(r.turn, ids[1]);
  r.deck.push('G9');
  r.draw(ids[1]);
  assert.strictEqual(r.turn, ids[2], 'nothing playable: the turn moves on');

  const u = room(2, { drawUntil: true });
  rig(u.r, u.ids, { hands: [['G1', 'G2'], ['B1', 'B2']], top: 'R5' });
  u.r.deck.push('R2', 'B9', 'G8');
  const got = u.r.draw(u.ids[0]).drawn;
  assert.deepStrictEqual(got, ['G8', 'B9', 'R2']);
  assert.strictEqual(u.r.drawn.card, 'R2');
  u.r.keep(u.ids[0]);
  assert.strictEqual(u.r.turn, u.ids[1]);
});

test('"Last card!": call it in time, or get caught and draw 2', () => {
  const { r, ids } = room(3);
  rig(r, ids, { hands: [['R1', 'R2'], ['R3', 'B2', 'B3'], ['Y1', 'Y2']], top: 'R5' });
  r.call(ids[0]);
  r.play(ids[0], 'R1');
  assert.strictEqual(r.exposed, null, 'called before playing');
  assert.throws(() => r.catchOut(ids[1], ids[0]), /too_late/);
  r.play(ids[1], 'R3');
  r.draw(ids[2]);
  if (r.turn === ids[2]) r.keep(ids[2]);
  // Forgot to call this time.
  rig(r, ids, { hands: [['R1', 'R2'], ['R3', 'B2', 'B3'], ['Y1', 'Y2']], top: 'R5' });
  r.pl(ids[0]).called = false;
  r.play(ids[0], 'R1');
  assert.ok(r.viewFor(ids[2]).exposed === ids[0]);
  assert.ok(r.viewFor(ids[0]).me.canCall);
  r.catchOut(ids[2], ids[0]);
  assert.strictEqual(hand(r, ids[0]).length, 3);
  assert.ok(r.log.some((e) => e.kind === 'caught' && e.by === ids[2]));
  // Calling right after playing also works, if nobody was quicker.
  rig(r, ids, { hands: [['R1', 'R2'], ['R3', 'B2', 'B3'], ['Y1', 'Y2']], top: 'R5' });
  r.pl(ids[0]).called = false;
  r.play(ids[0], 'R1');
  r.call(ids[0]);
  assert.throws(() => r.catchOut(ids[1], ids[0]), /too_late/);
  // The window closes when the next player moves.
  rig(r, ids, { hands: [['R1', 'R2'], ['R3', 'B2', 'B3'], ['Y1', 'Y2']], top: 'R5' });
  r.pl(ids[0]).called = false;
  r.play(ids[0], 'R2');
  r.play(ids[1], 'R3');
  assert.throws(() => r.catchOut(ids[2], ids[0]), /too_late/);
});

test('going out scores the others\' cards; one-hand games end there, target games go on', () => {
  const { r, ids } = room(3, { target: 0 });
  rig(r, ids, { hands: [['R1'], ['B9', 'WC'], ['YS', 'Y2']], top: 'R5' });
  r.pl(ids[0]).called = true;
  r.play(ids[0], 'R1');
  assert.strictEqual(r.phase, 'gameOver');
  assert.strictEqual(r.gameWinnerId, ids[0]);
  assert.strictEqual(r.pl(ids[0]).points, 59 + 22);
  assert.strictEqual(r.results[0].gained, 81);

  const g = room(2, { target: 100 });
  rig(g.r, g.ids, { hands: [['RD'], ['B9', 'B8']], top: 'R5' });
  g.r.play(g.ids[0], 'RD');
  assert.strictEqual(g.r.phase, 'roundEnd');
  assert.strictEqual(hand(g.r, g.ids[1]).length, 4, 'a +2 to go out still lands');
  assert.ok(g.r.pl(g.ids[0]).points > 17);
  g.r.next(g.ids[0]);
  assert.strictEqual(g.r.phase, 'playing');
  assert.strictEqual(g.r.round, 2);
  g.r.destroy();
});

test('bots play whole games out, with any rules, without losing a card', () => {
  for (let k = 0; k < 60; k++) {
    const n = 2 + (k % 6);
    const { r, ids } = room(n, { target: k % 4 ? 0 : 150, stacking: k % 2 === 0, drawUntil: k % 3 === 0 });
    let moves = 0;
    while (r.phase !== 'gameOver') {
      if (r.phase === 'roundEnd') { r.newRound(); continue; }
      r.autoMove(r.turn, { whole: true, forgetful: moves % 5 === 0 });
      if (r.exposed && moves % 2) r.catchOut(ids.find((id) => id !== r.exposed), r.exposed);
      if (r.phase === 'playing') assert.strictEqual(total(r), 108);
      if (++moves > 20000) throw new Error('game never ends');
    }
    assert.ok(r.players.has(r.gameWinnerId));
    r.destroy();
  }
});

test('leaving mid-hand: cards go back, the turn moves on, two players left keep playing', () => {
  const { r, ids } = room(3);
  r.turn = ids[1];
  const before = total(r);
  r.removePlayer(ids[1]);
  assert.strictEqual(r.turn, ids[2]);
  assert.strictEqual(total(r), before, 'their cards went back into the deck');
  r.removePlayer(ids[2]);
  assert.strictEqual(r.phase, 'gameOver', 'one player left');
});

// ---------- over sockets ----------
const PORT = 3996;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-lc-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '', LC_ROUND_END_MS: '60000' }, stdio: ['ignore', 'pipe', 'inherit'],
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

test('sockets: a Last Card game against bots, from create to game over', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Nic', lang: 'fr', game: 'lastcard' });
  assert.ok(made.ok);
  await until(() => host.state?.game === 'lastcard');
  assert.strictEqual((await host.call('game:start')).error, 'need_players');
  assert.ok((await host.call('lc:addBot')).ok);
  assert.ok((await host.call('lc:addBot')).ok);
  assert.strictEqual((await host.call('pres:addBot')).error, 'wrong_game');
  assert.ok((await host.call('settings:update', { target: 100, handSize: 5, stacking: true })).ok);
  assert.ok((await host.call('dev:auth', { key: '' })).ok);
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok);
  const guest = client();
  assert.ok((await guest.call('room:join', { name: 'Amie', code: made.code })).ok);
  await until(() => host.state?.players.length === 4);
  assert.ok((await host.call('game:start')).ok);
  await until(() => host.state.phase === 'playing');
  assert.strictEqual(host.state.me.hand.length, host.state.players.find((p) => p.id === host.state.me.id).cards);
  assert.ok(!('hand' in host.state.players[1]), 'other hands stay hidden');
  let hands = new Set();
  const end = Date.now() + 90000;
  while (host.state.phase !== 'gameOver') {
    if (Date.now() > end) throw new Error('game never ended');
    for (const s of [host, guest]) {
      const st = s.state;
      hands.add(st.round);
      if (st.phase === 'playing' && st.turn === st.me.id) {
        let res;
        if (st.me.drawn) res = await s.call('lc:play', { card: st.me.drawn, color: 'R' });
        else {
          const m = botMove(st.me.hand, { top: st.top, color: st.color, pending: st.pending, stacking: st.settings.stacking, challengeable: st.pending?.challengeable, rnd: () => 0.9 });
          if (st.me.canCall && st.me.hand.length === 2) await s.call('lc:call');
          if (m.take) res = await s.call('lc:take');
          else if (m.draw) res = await s.call('lc:draw');
          else res = await s.call('lc:play', { card: m.card, color: m.color });
        }
        if (!res.ok && !['not_your_turn', 'cant_play', 'wrong_phase', 'must_take'].includes(res.error)) throw new Error(res.error);
      } else if (st.phase === 'playing' && st.exposed && st.exposed !== st.me.id) {
        await s.call('lc:catch', { playerId: st.exposed });
      } else if (st.phase === 'roundEnd' && s === host) {
        assert.strictEqual(st.results.length, 4);
        await s.call('game:next');
      }
    }
    await wait(15);
  }
  const st = host.state;
  assert.ok(st.players.some((p) => p.id === st.gameWinnerId));
  assert.ok(st.players.find((p) => p.id === st.gameWinnerId).score >= 100);
  const status = await (await fetch(`${URL}/api/admin/status`)).json();
  assert.strictEqual(status.rooms.find((x) => x.code === made.code).game, 'lastcard');
});

test('sockets: switching a room to Last Card and back; everyone keeps their seat', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Host', lang: 'en', game: 'president' });
  const a = client();
  await a.call('room:join', { name: 'Ann', code: made.code });
  await until(() => host.state?.players.length === 2);
  assert.ok((await host.call('pres:addBot')).ok);
  assert.ok((await host.call('room:game', { game: 'lastcard' })).ok);
  await until(() => a.state?.game === 'lastcard');
  assert.deepStrictEqual(a.state.players.map((p) => p.name), ['Host', 'Ann', a.state.players[2].name]);
  assert.ok(a.state.players[2].isBot, 'bots move over between card table games');
  assert.ok((await host.call('lc:removeBot', { playerId: a.state.players[2].id })).ok);
  await until(() => a.state.players.length === 2);
  assert.ok((await host.call('game:start')).ok, 'two people are enough');
  await until(() => a.state?.phase === 'playing' && a.state.me.hand.length >= 7);
  assert.strictEqual((await host.call('room:game', { game: 'cah' })).error, 'game_in_progress');
});
