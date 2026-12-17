// Dominoes: the rules on their own (DominoesRoom), then whole games over sockets,
// and switching a room to dominoes and back from the lobby.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

process.env.MIN_REVEAL_MS = '0';
const { DominoesRoom, TILES, pipsOf, fits, botMove, handPips } = require('../server/games/dominoes');

// A room with n seated players and no timers left running.
function room(n, settings = {}) {
  const r = new DominoesRoom('TEST', 'en', () => {});
  const ids = [];
  for (let i = 0; i < n; i++) ids.push(r.addPlayer(`P${i + 1}`).id);
  Object.assign(r.settings, settings);
  return { r, ids };
}
const pl = (r, id) => r.players.get(id);
const hands = (r) => [...r.players.values()].flatMap((p) => p.hand || []);
const isDouble = (t) => { const [a, b] = t.split('-'); return a === b; };
const lineTiles = (r) => [...r.line, ...(r.arms || []).flatMap((m) => m.tiles)].map((x) => x.t);
// Every tile is somewhere (a hand, the boneyard or the line), once.
function assertConserved(r) {
  const all = [...hands(r), ...r.boneyard, ...lineTiles(r)];
  assert.strictEqual(all.length, 28, 'all 28 tiles are in play');
  assert.strictEqual(new Set(all).size, 28, 'no tile twice');
  assert.ok(all.every((t) => TILES.includes(t)));
}
// The line's numbers match where tiles touch, and the open ends are its outside numbers.
function assertLine(r) {
  for (const x of r.line) {
    const [lo, hi] = x.t.split('-').map(Number);
    assert.deepStrictEqual([Math.min(x.a, x.b), Math.max(x.a, x.b)], [lo, hi], `${x.t} shows its own numbers`);
  }
  for (let i = 0; i + 1 < r.line.length; i++) assert.strictEqual(r.line[i].b, r.line[i + 1].a, `tiles ${i} and ${i + 1} touch on the same number`);
  if (r.line.length) assert.deepStrictEqual(r.ends, { left: r.line[0].a, right: r.line[r.line.length - 1].b });
  else assert.strictEqual(r.ends, null);
}
// Rig a hand in progress: these hands, this line (left to right, as [a, b] pairs), this boneyard.
function rig(r, handsById, lineAB = [], boneyard = [], turn) {
  for (const [id, h] of Object.entries(handsById)) pl(r, id).hand = [...h];
  r.line = lineAB.map(([a, b], i) => ({ t: `${Math.min(a, b)}-${Math.max(a, b)}`, a, b, by: null, n: i + 1 }));
  r.ends = r.line.length ? { left: r.line[0].a, right: r.line[r.line.length - 1].b } : null;
  r.boneyard = [...boneyard];
  r.passes = new Set();
  if (turn) r.turn = turn;
}
const err = (re) => (e) => re.test(e.code || e.message);
// Plays the whole current hand with the bot's choices, checking the tiles and the line after every move.
function playHand(r) {
  let moves = 0;
  while (r.phase === 'playing') {
    r.autoMove(r.turn);
    assertConserved(r);
    assertLine(r);
    if (++moves > 500) throw new Error('hand never ends');
  }
  return moves;
}

test('tiles, pips and where a tile fits', () => {
  assert.strictEqual(TILES.length, 28);
  assert.strictEqual(new Set(TILES).size, 28);
  assert.ok(TILES.every((t) => /^[0-6]-[0-6]$/.test(t) && Number(t[0]) <= Number(t[2])));
  assert.ok(TILES.includes('0-0') && TILES.includes('6-6') && TILES.includes('3-5'));
  assert.strictEqual(TILES.filter(isDouble).length, 7);
  assert.strictEqual(pipsOf('3-5'), 8);
  assert.strictEqual(pipsOf('0-0'), 0);
  assert.strictEqual(pipsOf('6-6'), 12);
  assert.strictEqual(TILES.reduce((n, t) => n + pipsOf(t), 0), 168);
  assert.strictEqual(handPips(['1-2', '6-6', '0-0']), 15);
  assert.strictEqual(handPips([]), 0);
  assert.deepStrictEqual(fits('3-5', null), ['left'], 'anything opens the line');
  assert.deepStrictEqual(fits('3-5', { left: 3, right: 1 }), ['left']);
  assert.deepStrictEqual(fits('3-5', { left: 1, right: 5 }), ['right']);
  assert.deepStrictEqual(fits('3-5', { left: 5, right: 3 }), ['left', 'right']);
  assert.deepStrictEqual(fits('4-4', { left: 4, right: 4 }), ['left', 'right'], 'both ends show a 4: the tile goes where the player puts it');
  assert.deepStrictEqual(fits('2-4', { left: 4, right: 4 }), ['left', 'right']);
  assert.deepStrictEqual(fits('0-1', { left: 2, right: 6 }), []);
});

test('branching off doubles: setting, branch ends, plays on a branch, bots finish games', () => {
  assert.deepStrictEqual(fits('4-6', { left: 1, right: 2, '5u': 4 }), ['5u'], 'a branch tip is an end like the others');
  // A hand set up by hand: P1 leads 5-5, which opens up/down branches with 'all'.
  const { r, ids } = room(2, { mode: 'block', spinners: 'all' });
  r.start(ids[0]);
  pl(r, ids[0]).hand = ['5-5', '0-1', '0-2'];
  pl(r, ids[1]).hand = ['3-5', '1-5', '2-3'];
  r.turn = ids[0];
  r.play(ids[0], '5-5', 'left');
  assert.deepStrictEqual(r.arms.map((m) => [m.id, m.dir, m.v]), [[`${r.line[0].n}u`, 'up', 5], [`${r.line[0].n}d`, 'down', 5]]);
  const up = r.arms[0].id;
  const v = r.viewFor(ids[1]);
  assert.deepStrictEqual(v.me.plays.find((x) => x.tile === '3-5').sides, ['left', 'right', up, r.arms[1].id]);
  r.play(ids[1], '3-5', up);
  assert.strictEqual(r.arms[0].v, 3, 'the branch tip moved');
  assert.deepStrictEqual(r.arms[0].tiles.map((e) => [e.a, e.b]), [[5, 3]], 'a faces the double');
  assert.deepStrictEqual(r.ends, { left: 5, right: 5 }, 'the main line did not change');
  assert.strictEqual(r.line.length, 1);
  // 'off' (the default) never branches; 'first' branches only once.
  assert.strictEqual(new DominoesRoom('X', 'en', () => {}).settings.spinners, 'off');
  for (const sp of ['off', 'first', 'all']) {
    for (let g = 0; g < 6; g++) {
      const { r: q, ids: qi } = room(3, { spinners: sp, target: 60 });
      q.start(qi[0]);
      let guard = 0;
      while (q.phase !== 'gameOver') {
        if (q.phase === 'roundEnd') { q.minReveal = 0; q.roundEndedAt = 0; q.next(qi[0]); continue; }
        q.autoMove(q.turn);
        assertConserved(q);
        if (sp === 'off') assert.strictEqual(q.arms.length, 0);
        if (sp === 'first') assert.ok(q.arms.length <= 2);
        for (const m of q.arms) {
          const d = q.line.find((e) => e.n === m.at);
          assert.ok(d && d.a === d.b, 'branches grow from a double in the main line');
          let at = d.a;
          for (const e of m.tiles) { assert.strictEqual(e.a, at); at = e.b; }
          assert.strictEqual(at, m.v);
        }
        assert.ok(++guard < 5000, 'game ends');
      }
      q.destroy();
    }
  }
  r.destroy();
});

test('bots: play a tile that fits, draw or pass when nothing does', () => {
  const ends = { left: 2, right: 6 };
  assert.deepStrictEqual(botMove(['0-1', '3-4'], ends, { canDraw: true }), { draw: true });
  assert.deepStrictEqual(botMove(['0-1', '3-4'], ends, { canDraw: false }), { pass: true });
  const m = botMove(['0-1', '2-5', '6-6'], ends, { canDraw: true });
  assert.ok(m.tile, 'plays when it can');
  assert.ok(fits(m.tile, ends).includes(m.side), `${m.tile} goes ${m.side}`);
  const first = botMove(['0-1', '5-5', '2-3'], null, { canDraw: true });
  assert.ok(['0-1', '5-5', '2-3'].includes(first.tile), 'leads any tile');
});

test('the deal: 7 tiles each, the rest in the boneyard; the highest double leads', () => {
  for (let n = 2; n <= 4; n++) {
    for (let k = 0; k < 10; k++) {
      const { r, ids } = room(n);
      r.start(ids[0]);
      assert.strictEqual(r.phase, 'playing');
      assert.ok(ids.every((id) => pl(r, id).hand.length === 7));
      assert.strictEqual(r.boneyard.length, 28 - 7 * n);
      assert.strictEqual(r.line.length, 0);
      assert.strictEqual(r.ends, null);
      assertConserved(r);
      const dealt = hands(r);
      const doubles = dealt.filter(isDouble);
      const pool = doubles.length ? doubles : dealt;
      const top = Math.max(...pool.map(pipsOf));
      assert.ok(pl(r, r.turn).hand.some((t) => pool.includes(t) && pipsOf(t) === top), `the holder of the ${doubles.length ? 'highest double' : 'heaviest tile'} leads`);
      assert.strictEqual(r.leadId, r.turn);
      if (n === 4) assert.strictEqual(r.boneyard.length, 0, 'no boneyard with 4 players');
      r.destroy();
    }
  }
});

test('placing tiles: sides, orientation of the line, illegal moves', () => {
  const { r, ids } = room(2, { mode: 'block' });
  const [A, B] = ids;
  r.start(A);
  rig(r, { [A]: ['3-5', '5-5', '0-1', '2-2'], [B]: ['3-6', '1-2', '4-4', '0-6'] }, [], [], A);
  assert.throws(() => r.play(B, '3-6', 'left'), err(/not_your_turn/));
  assert.throws(() => r.play(A, '6-6', 'left'), err(/tile_not_in_hand/));
  r.play(A, '3-5', 'right'); // side ignored for the first tile
  assert.deepStrictEqual(r.ends, { left: 3, right: 5 });
  assert.strictEqual(r.line[0].t, '3-5');
  assertLine(r);
  assert.strictEqual(r.turn, B);
  assert.throws(() => r.play(B, '1-2', 'left'), err(/doesnt_fit/));
  assert.throws(() => r.play(B, '3-6', 'right'), err(/doesnt_fit/), 'fits on the left only');
  assert.throws(() => r.pass(B), err(/has_play/));
  assert.throws(() => r.draw(B), err(/has_play|boneyard_empty/));
  r.play(B, '3-6', 'left');
  assert.deepStrictEqual(r.line.map((x) => [x.a, x.b]), [[6, 3], [3, 5]], 'the 3 turns to face the line');
  assert.deepStrictEqual(r.ends, { left: 6, right: 5 });
  r.play(A, '5-5', 'right');
  assert.deepStrictEqual(r.line[2], { ...r.line[2], t: '5-5', a: 5, b: 5 });
  r.play(B, '0-6', 'left');
  assert.deepStrictEqual(r.line[0].a, 0);
  assert.deepStrictEqual(r.ends, { left: 0, right: 5 });
  r.play(A, '0-1', 'left');
  assert.deepStrictEqual([r.line[0].a, r.line[0].b], [1, 0]);
  assertLine(r);
  assert.strictEqual(r.line.length, 5);
  // B holds 1-2 and 4-4: 1-2 fits on the left (the 1).
  r.play(B, '1-2', 'left');
  assert.deepStrictEqual(r.line.map((x) => [x.a, x.b]), [[2, 1], [1, 0], [0, 6], [6, 3], [3, 5], [5, 5]]);
  assert.deepStrictEqual(r.ends, { left: 2, right: 5 });
  assert.deepStrictEqual(r.line.map((x) => x.by), [B, A, B, B, A, A]);
  r.destroy();
});

test('block mode: nothing fits = pass; no drawing', () => {
  const { r, ids } = room(3, { mode: 'block' });
  const [A, B, C] = ids;
  r.start(A);
  rig(r, { [A]: ['0-1', '6-6'], [B]: ['0-2', '3-3'], [C]: ['4-6', '1-1'] }, [[4, 5]], [], A);
  assert.throws(() => r.draw(A), err(/boneyard_empty/));
  const v = r.viewFor(A);
  assert.deepStrictEqual(v.me.plays, []);
  assert.strictEqual(v.me.canDraw, false);
  assert.strictEqual(v.me.canPass, true);
  r.pass(A);
  assert.strictEqual(r.turn, B);
  assert.strictEqual(r.phase, 'playing');
  r.pass(B);
  assert.strictEqual(r.turn, C);
  assert.throws(() => r.pass(C), err(/has_play/));
  r.play(C, '4-6', 'left');
  assert.strictEqual(r.turn, A);
  r.play(A, '6-6', 'left');
  assert.strictEqual(r.phase, 'playing');
  r.destroy();
});

test('draw mode: draw one at a time until a tile fits, then pass only when the boneyard is empty', () => {
  const { r, ids } = room(2, { mode: 'draw' });
  const [A, B] = ids;
  r.start(A);
  // Line 6-6: B needs a 6. The boneyard holds tiles without a 6, then one with.
  const boneyard = ['1-1', '2-2', '5-6', '1-2'];
  // A holds every other tile so all 28 are accounted for.
  const aHand = TILES.filter((t) => !boneyard.includes(t) && t !== '0-2' && t !== '6-6');
  rig(r, { [A]: aHand, [B]: ['0-2'] }, [[6, 6]], boneyard, B);
  assertConserved(r);
  assert.throws(() => r.pass(B), err(/must_draw/), 'no passing while the boneyard has tiles');
  const before = pl(r, B).hand.length;
  let drawn = 0;
  while (!pl(r, B).hand.some((t) => fits(t, r.ends).length)) {
    assert.strictEqual(r.viewFor(B).me.canDraw, true);
    r.draw(B);
    drawn++;
    assert.strictEqual(pl(r, B).hand.length, before + drawn);
    assert.strictEqual(r.turn, B, 'still B\'s turn while drawing');
    assertConserved(r);
    if (drawn > 4) throw new Error('drew too many');
  }
  assert.ok(pl(r, B).hand.includes('5-6'));
  assert.throws(() => r.draw(B), err(/has_play/), 'stops drawing once a tile fits');
  assert.strictEqual(r.viewFor(B).me.canDraw, false);
  assert.deepStrictEqual(r.viewFor(B).me.plays.map((x) => x.tile), ['5-6']);
  r.play(B, '5-6', 'left');
  assert.deepStrictEqual(r.ends, { left: 5, right: 6 });
  // Boneyard empty and nothing fits: pass.
  rig(r, { [A]: pl(r, A).hand, [B]: pl(r, B).hand }, [[5, 6], [6, 6]], [], B);
  r.boneyard = [];
  pl(r, B).hand = pl(r, B).hand.filter((t) => !fits(t, r.ends).length);
  const v = r.viewFor(B).me;
  assert.strictEqual(v.canDraw, false);
  assert.strictEqual(v.canPass, true);
  assert.throws(() => r.draw(B), err(/boneyard_empty/));
  r.pass(B);
  assert.strictEqual(r.turn, A);
  r.destroy();
});

test('domino: the player who empties their hand scores the pips left in every other hand', () => {
  const { r, ids } = room(3, { mode: 'block', target: 250 });
  const [A, B, C] = ids;
  r.start(A);
  rig(r, { [A]: ['2-3'], [B]: ['6-6', '0-1'], [C]: ['4-5'] }, [[3, 4]], [], A);
  r.play(A, '2-3', 'left');
  assert.strictEqual(r.phase, 'roundEnd');
  assert.strictEqual(r.results.reason, 'domino');
  assert.strictEqual(r.results.winnerId, A);
  assert.strictEqual(r.results.gained, 13 + 9);
  assert.strictEqual(pl(r, A).score, 22);
  assert.strictEqual(pl(r, B).score, 0);
  const hb = r.results.hands.find((h) => h.playerId === B);
  assert.strictEqual(hb.pips, 13);
  assert.deepStrictEqual([...hb.tiles].sort(), ['0-1', '6-6']);
  // The winner leads the next hand.
  r.next(r.hostId);
  assert.strictEqual(r.phase, 'playing');
  assert.strictEqual(r.round, 2);
  assert.strictEqual(r.turn, A);
  assert.ok(ids.every((id) => pl(r, id).hand.length === 7));
  assertConserved(r);
  r.destroy();
});

test('blocked: lowest pip total wins the others\' pips; a tie for lowest scores nobody', () => {
  {
    const { r, ids } = room(3, { mode: 'block', target: 250 });
    const [A, B, C] = ids;
    r.start(A);
    rig(r, { [A]: ['0-1', '1-1'], [B]: ['0-0', '2-2'], [C]: ['6-6'] }, [[5, 4]], [], A);
    r.pass(A);
    r.pass(B);
    assert.strictEqual(r.phase, 'playing');
    r.pass(C);
    assert.strictEqual(r.phase, 'roundEnd', 'everyone passed in a row: blocked');
    assert.strictEqual(r.results.reason, 'blocked');
    assert.strictEqual(r.results.winnerId, A, 'A has 3 pips, B 4, C 12');
    assert.strictEqual(r.results.gained, 16);
    assert.strictEqual(pl(r, A).score, 16);
    r.destroy();
  }
  {
    const { r, ids } = room(3, { mode: 'block', target: 250 });
    const [A, B, C] = ids;
    r.start(A);
    const leader = r.leadId;
    rig(r, { [A]: ['1-2'], [B]: ['0-3'], [C]: ['6-6'] }, [[5, 4]], [], A);
    r.pass(A); r.pass(B); r.pass(C);
    assert.strictEqual(r.phase, 'roundEnd');
    assert.strictEqual(r.results.reason, 'blocked');
    assert.strictEqual(r.results.winnerId, null, 'a tie for lowest');
    assert.strictEqual(r.results.gained, 0);
    assert.ok(ids.every((id) => pl(r, id).score === 0));
    r.next(r.hostId);
    assert.strictEqual(r.leadId, leader, 'the last leader leads again');
    assert.strictEqual(r.turn, leader);
    r.destroy();
  }
});

test('the game ends when someone reaches the target', () => {
  const { r, ids } = room(2, { mode: 'block', target: 50 });
  const [A, B] = ids;
  r.start(A);
  pl(r, A).score = 45;
  rig(r, { [A]: ['2-3'], [B]: ['0-5'] }, [[3, 4]], [], A);
  r.play(A, '2-3', 'left');
  assert.strictEqual(r.phase, 'gameOver');
  assert.strictEqual(r.gameWinnerId, A);
  assert.strictEqual(pl(r, A).score, 50);
  assert.throws(() => r.play(B, '0-5', 'left'), err(/wrong_phase|not_your_turn/));
  r.destroy();
});

test('bots play whole games with 2, 3 and 4 players in both modes', () => {
  for (const mode of ['draw', 'block']) {
    for (let n = 2; n <= 4; n++) {
      const { r, ids } = room(n, { mode, target: 100 });
      r.start(ids[0]);
      let handsPlayed = 0;
      while (r.phase !== 'gameOver') {
        assertConserved(r);
        playHand(r);
        handsPlayed++;
        assert.ok(['roundEnd', 'gameOver'].includes(r.phase), r.phase);
        const res = r.results;
        assert.ok(['domino', 'blocked'].includes(res.reason));
        assert.strictEqual(res.hands.length, n);
        if (res.reason === 'domino') {
          assert.strictEqual(res.hands.find((h) => h.playerId === res.winnerId).tiles.length, 0);
          assert.strictEqual(res.gained, res.hands.reduce((s, h) => s + h.pips, 0));
        } else if (res.winnerId) {
          const low = Math.min(...res.hands.map((h) => h.pips));
          assert.strictEqual(res.hands.find((h) => h.playerId === res.winnerId).pips, low);
          assert.strictEqual(res.gained, res.hands.reduce((s, h) => s + h.pips, 0) - low);
        } else assert.strictEqual(res.gained, 0);
        if (r.phase === 'roundEnd') r.next(r.hostId);
        if (handsPlayed > 200) throw new Error('game never ends');
      }
      const scores = ids.map((id) => pl(r, id).score);
      const top = Math.max(...scores);
      assert.ok(top >= 100, `${mode}/${n}: someone reached the target`);
      assert.strictEqual(pl(r, r.gameWinnerId).score, top);
      r.destroy();
    }
  }
});

test('the view hides other hands and lists my legal moves', () => {
  const { r, ids } = room(3, { mode: 'draw' });
  const [A, B, C] = ids;
  r.start(A);
  for (const id of ids) {
    const v = r.viewFor(id);
    assert.strictEqual(v.game, 'dominoes');
    assert.deepStrictEqual(v.me.hand.sort(), [...pl(r, id).hand].sort());
    assert.strictEqual(typeof v.boneyard, 'number');
    assert.strictEqual(v.boneyard, 7);
    for (const p of v.players) {
      assert.strictEqual(p.hand, undefined, 'no hands in the players list');
      assert.strictEqual(p.tiles, 7);
    }
    // Nobody else's tiles appear anywhere in my view.
    const json = JSON.stringify(v);
    for (const other of ids.filter((x) => x !== id)) for (const t of pl(r, other).hand) assert.ok(!json.includes(`"${t}"`), `${t} is hidden`);
    for (const t of r.boneyard) assert.ok(!json.includes(`"${t}"`), 'the boneyard is hidden');
    if (id === r.turn) {
      assert.strictEqual(v.me.plays.length, 7, 'every tile opens the line');
      assert.strictEqual(v.me.canDraw, false);
      assert.strictEqual(v.me.canPass, false);
    } else {
      assert.deepStrictEqual(v.me.plays, []);
      assert.strictEqual(v.me.canDraw, false);
      assert.strictEqual(v.me.canPass, false);
    }
  }
  assert.strictEqual(r.viewFor('nobody').me, null);
  // Mid-hand: plays match fits().
  rig(r, { [A]: ['3-5', '5-6', '0-0'], [B]: ['1-1'], [C]: ['2-2'] }, [[5, 3], [3, 6]], ['4-4'], A);
  const me = r.viewFor(A).me;
  const bySide = Object.fromEntries(me.plays.map((x) => [x.tile, [...x.sides].sort()]));
  assert.deepStrictEqual(bySide, { '3-5': ['left'], '5-6': ['left', 'right'] });
  assert.strictEqual(me.canDraw, false);
  assert.strictEqual(r.viewFor(B).me.canDraw, false, 'not B\'s turn');
  r.destroy();
});

test('a player leaving mid-hand: their tiles go back to the boneyard and the hand goes on', () => {
  const { r, ids } = room(3, { mode: 'draw' });
  r.start(ids[0]);
  r.autoMove(r.turn);
  const leaver = r.turn;
  r.removePlayer(leaver); // leaves on their turn
  assert.strictEqual(r.phase, 'playing');
  assert.ok(r.players.has(r.turn) && r.turn !== leaver);
  const all = [...hands(r), ...r.boneyard, ...lineTiles(r)];
  assert.strictEqual(all.length, 28);
  assert.strictEqual(new Set(all).size, 28);
  playHand(r);
  assert.strictEqual(r.results.hands.length, 2);
  // Down to one player: the game is over.
  if (r.phase === 'roundEnd') r.next(r.hostId);
  r.removePlayer(r.order.find((id) => id !== r.hostId) || r.order[0]);
  assert.strictEqual(r.phase, 'gameOver');
  r.destroy();
});

test('a dropped player is played for after a while; a time limit plays for anyone; hands start on their own', async () => {
  process.env.DOM_AWAY_MS = '60';
  process.env.DOM_ROUND_END_MS = '80';
  delete require.cache[require.resolve('../server/games/dominoes')];
  const { DominoesRoom: Fresh } = require('../server/games/dominoes');
  const r = new Fresh('T2', 'en', () => r.syncTurnTimer());
  const ids = ['A', 'B'].map((n) => r.addPlayer(n).id);
  r.start(ids[0]);
  const first = r.turn;
  r.setConnected(first, false);
  r.syncTurnTimer();
  assert.ok(r.viewFor(ids[0]).awayEndsIn > 0);
  await new Promise((res) => setTimeout(res, 200));
  assert.notStrictEqual(r.turn, first, 'their move was made for them');
  assert.strictEqual(r.line.length, 1);
  r.setConnected(first, true);
  r.backToLobby(r.hostId);
  r.updateSettings(r.hostId, { turnTime: 15 });
  r.start(r.hostId);
  r.syncTurnTimer();
  const t = r.viewFor(ids[0]).turnEndsIn;
  assert.ok(t > 14000 && t <= 15000, 'the clock runs for a connected player');
  // A hand that ends moves to the next one after DOM_ROUND_END_MS.
  rig(r, { [ids[0]]: ['0-1'], [ids[1]]: ['2-2'] }, [[1, 3]], [], ids[0]);
  r.play(ids[0], '0-1', 'left');
  assert.strictEqual(r.phase, 'roundEnd');
  assert.ok(r.viewFor(ids[0]).roundEndsIn <= 80);
  await new Promise((res) => setTimeout(res, 200));
  assert.strictEqual(r.phase, 'playing');
  assert.strictEqual(r.round, 2);
  assert.strictEqual(r.turn, ids[0], 'the winner leads');
  r.destroy();
  delete process.env.DOM_AWAY_MS;
  delete process.env.DOM_ROUND_END_MS;
});

test('settings: only the listed targets and modes, 2 to 4 players', () => {
  const { r, ids } = room(1);
  assert.throws(() => r.start(ids[0]), err(/need_players/));
  r.updateSettings(ids[0], { target: 77, mode: 'nope', maxPlayers: 9, turnTime: 7 });
  assert.deepStrictEqual([r.settings.target, r.settings.mode, r.settings.maxPlayers, r.settings.turnTime], [100, 'draw', 4, 0]);
  r.updateSettings(ids[0], { target: 250, mode: 'block', maxPlayers: 2, turnTime: 30 });
  assert.deepStrictEqual([r.settings.target, r.settings.mode, r.settings.maxPlayers, r.settings.turnTime], [250, 'block', 2, 30]);
  r.addBot(ids[0]);
  assert.throws(() => r.addBot(ids[0]), err(/room_full/));
  r.destroy();
});

// ---------- over sockets ----------
const PORT = 3995;
const URL = `http://localhost:${PORT}`;
let server;
let dataDir;
before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cae-dom-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT, DATA_DIR: dataDir, ADMIN_KEY: '', DOM_ROUND_END_MS: '400' }, stdio: ['ignore', 'pipe', 'inherit'],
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

test('sockets: a dominoes game against bots, from create to game over', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Nic', lang: 'fr' });
  assert.ok(made.ok);
  await until(() => host.state);
  assert.ok((await host.call('room:game', { game: 'dominoes' })).ok);
  await until(() => host.state?.game === 'dominoes');
  assert.strictEqual((await host.call('game:start')).error, 'need_players');
  assert.strictEqual((await host.call('pres:addBot')).error, 'wrong_game');
  assert.ok((await host.call('dom:addBot')).ok);
  assert.ok((await host.call('dom:addBot')).ok);
  assert.ok((await host.call('settings:update', { target: 50, mode: 'draw' })).ok);
  assert.ok((await host.call('dev:auth', { key: '' })).ok); // open on a dev machine
  assert.ok((await host.call('dev:speed', { speed: 'fast' })).ok, 'fast bots for the test');
  await until(() => host.state?.players.length === 3 && host.state.settings.target === 50);
  assert.ok((await host.call('game:start')).ok);
  await until(() => host.state.phase === 'playing');
  assert.strictEqual(host.state.me.hand.length, 7);
  // The human plays a legal move from the view every time it's their turn.
  const rounds = new Set();
  let myMoves = 0;
  let wrongTried = false;
  const end = Date.now() + 90000;
  while (host.state.phase !== 'gameOver') {
    if (Date.now() > end) throw new Error('game never ended');
    const st = host.state;
    rounds.add(st.round);
    if (st.phase === 'playing' && st.turn === st.me.id) {
      const { me } = st;
      let res;
      if (!wrongTried && st.ends && me.hand.some((t) => !me.plays.some((p) => p.tile === t))) {
        const bad = me.hand.find((t) => !me.plays.some((p) => p.tile === t));
        assert.strictEqual((await host.call('dom:play', { tile: bad, side: 'left' })).error, 'doesnt_fit');
        wrongTried = true;
      }
      if (me.plays.length) res = await host.call('dom:play', { tile: me.plays[0].tile, side: me.plays[0].sides[0] });
      else if (me.canDraw) res = await host.call('dom:draw');
      else if (me.canPass) res = await host.call('dom:pass');
      else throw new Error('my turn with nothing to do');
      if (!res.ok && res.error !== 'not_your_turn') throw new Error(res.error);
      if (res.ok) myMoves++;
      await until(() => host.state !== st, 2000).catch(() => {});
    } else if (st.phase === 'roundEnd') {
      assert.strictEqual(st.results.hands.length, 3);
      const res = await host.call('game:next'); // the hand may already have moved on by itself
      if (!res.ok && res.error !== 'wrong_phase') throw new Error(res.error);
    }
    await wait(15);
  }
  assert.ok(myMoves > 0);
  const st = host.state;
  assert.ok(st.players.some((p) => p.id === st.gameWinnerId));
  assert.ok(Math.max(...st.players.map((p) => p.score)) >= 50);
  // The admin panel lists it.
  const status = await (await fetch(`${URL}/api/admin/status`)).json();
  const card = status.rooms.find((x) => x.code === made.code);
  assert.strictEqual(card.game, 'dominoes');
  assert.strictEqual(card.players.length, 3);
});

test('sockets: switching to dominoes and back keeps everyone\'s seat', async () => {
  const host = client();
  const made = await host.call('room:create', { name: 'Host', lang: 'en', game: 'president' });
  const a = client();
  await a.call('room:join', { name: 'Ann', code: made.code });
  await until(() => host.state?.players.length === 2);
  assert.strictEqual(host.state.game, 'president');
  assert.strictEqual((await a.call('room:game', { game: 'dominoes' })).error, 'not_host');
  assert.ok((await host.call('room:game', { game: 'dominoes' })).ok);
  await until(() => a.state?.game === 'dominoes');
  assert.deepStrictEqual(a.state.players.map((p) => p.name), ['Host', 'Ann']);
  assert.strictEqual(a.state.hostId, made.playerId);
  assert.strictEqual((await a.call('dom:addBot')).error, 'not_host');
  assert.ok((await host.call('dom:addBot')).ok);
  await until(() => a.state.players.length === 3);
  const bot = a.state.players.find((p) => p.isBot);
  assert.ok((await host.call('dom:removeBot', { playerId: bot.id })).ok);
  await until(() => a.state.players.length === 2);
  // Two humans can play: start, then no switching mid-game.
  assert.ok((await host.call('game:start')).ok);
  await until(() => a.state.phase === 'playing' && a.state.me.hand.length === 7);
  assert.strictEqual(a.state.boneyard, 14);
  const notMine = a.state.turn === a.state.me.id ? host : a;
  assert.strictEqual((await notMine.call('dom:play', { tile: notMine.state.me.hand[0], side: 'left' })).error, 'not_your_turn');
  assert.strictEqual((await host.call('room:game', { game: 'cah' })).error, 'game_in_progress');
  // A session resumed in the new game still works.
  const resumed = client();
  assert.ok((await resumed.call('room:resume', { code: made.code, token: made.token })).ok);
  await until(() => resumed.state?.game === 'dominoes' && resumed.state.me?.hand.length === 7);
  await resumed.call('game:lobby');
  await until(() => a.state.phase === 'lobby');
  // Back to Cards Against Humanity, then President: the same people, the same host.
  assert.ok((await resumed.call('room:game', { game: 'cah' })).ok);
  await until(() => a.state?.game === undefined && a.state.players.length === 2);
  assert.ok((await resumed.call('room:game', { game: 'president' })).ok);
  await until(() => a.state?.game === 'president');
  assert.deepStrictEqual(a.state.players.map((p) => p.name), ['Host', 'Ann']);
  assert.strictEqual(a.state.hostId, made.playerId);
  assert.ok((await resumed.call('room:game', { game: 'dominoes' })).ok);
  await until(() => a.state?.game === 'dominoes');
  await resumed.call('room:public', { on: true });
  const list = await a.call('rooms:public');
  assert.strictEqual(list.rooms.find((x) => x.code === made.code).game, 'dominoes');
});
