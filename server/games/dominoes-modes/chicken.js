// Chicken Foot: a dominoes mode (settings.variant 'chicken') played with a double-nine or a
// double-twelve set, 2 to 8 players.
//
// Rules used here:
// - Hand 1 starts from the set's top double (9-9 or 12-12), hand 2 from the next one down, and so
//   on to 0-0 (settings.cfRounds 0 = every double; 3 or 5 = a shorter game from the top). Whoever
//   holds the starting double lays it in the center; if nobody does, players draw one tile each in
//   turn until it turns up. The player after them goes first.
// - Six tiles must be played on the center double (the spokes) before anything else.
// - A double played anywhere else is a "chicken": three tiles (the toes of its foot) must be played
//   on it before play can go anywhere else.
// - Otherwise a tile goes on any open end (the tip of a spoke or a toe).
// - Nothing fits: draw one tile. Play it if it fits, else pass. Nothing to draw: pass.
// - The hand ends when someone plays their last tile, or when everyone passed in a row (blocked).
//   Every player then scores the pips left in their hand (0-0 counts 50) as penalty points.
// - After the last hand, the lowest score wins.
//
// The board (cf in the view): center { t, a, b, n, by }; branches [{ id, from, slot, v, tiles }],
// where from = 'c' (a spoke off the center) or the n of the double the toe grows from, slot = the
// spoke (0-5) or toe (0-2) number, v = the open number at its tip and tiles = { t, a, b, by, n }
// from the root out (a faces the root). A branch whose last tile is a double is closed: its toes
// carry on. need = { from, left } while spokes or toes are still owed.
const { GameError, shuffle } = require('../base');

const SETS = [9, 12];
const ROUNDS = [0, 3, 5];
const SPOKES = 6;
const TOES = 3;
// Tiles in each hand by player count.
const HAND_SIZES = {
  9: { 2: 21, 3: 14, 4: 11, 5: 8, 6: 7, 7: 6, 8: 5 },
  12: { 2: 21, 3: 18, 4: 15, 5: 13, 6: 12, 7: 10, 8: 9 },
};

const numsOf = (t) => t.split('-').map(Number);
const isDouble = (t) => { const [a, b] = numsOf(t); return a === b; };
// What a tile left in hand costs: its pips, 50 for the double blank.
const penaltyOf = (t) => (t === '0-0' ? 50 : numsOf(t)[0] + numsOf(t)[1]);
const handPenalty = (hand) => hand.reduce((n, t) => n + penaltyOf(t), 0);
const sortHand = (hand) => hand.sort((x, y) => { const [a, b] = numsOf(x); const [c, d] = numsOf(y); return a - c || b - d; });
function tilesOf(top) {
  const out = [];
  for (let a = 0; a <= top; a++) for (let b = a; b <= top; b++) out.push(`${a}-${b}`);
  return out;
}
const handSize = (set, players) => HAND_SIZES[set][Math.min(8, Math.max(2, players))];
const totalRounds = (s) => { const all = (s.cfSet || 9) + 1; return s.cfRounds ? Math.min(s.cfRounds, all) : all; };

function defaultSettings() { return { cfSet: 9, cfRounds: 0 }; }
function cleanSettings(s, cur) {
  return {
    cfSet: SETS.includes(Number(s.cfSet)) ? Number(s.cfSet) : cur.cfSet ?? 9,
    cfRounds: ROUNDS.includes(Number(s.cfRounds)) ? Number(s.cfRounds) : cur.cfRounds ?? 0,
  };
}

// ---------- the board ----------
const closed = (b) => { const last = b.tiles[b.tiles.length - 1]; return !!last && last.a === last.b; };
// The ends a tile may go on now: the owed spokes or toes if any, else every open tip.
function openEnds(room) {
  const cf = room.cf;
  if (!cf?.center) return null;
  const owed = cf.branches.filter((b) => !b.tiles.length);
  const ends = {};
  for (const b of owed.length ? owed : cf.branches.filter((x) => !closed(x))) ends[b.id] = b.v;
  return ends;
}
function fits(tile, ends) {
  if (!ends) return [];
  const [a, b] = numsOf(tile);
  return Object.entries(ends).filter(([, v]) => a === v || b === v).map(([id]) => id);
}
const playsFor = (hand, ends) => hand.map((tile) => ({ tile, sides: fits(tile, ends) })).filter((p) => p.sides.length);
function need(cf) {
  const owed = cf?.branches.filter((b) => !b.tiles.length) || [];
  return owed.length ? { from: owed[0].from, left: owed.length, v: owed[0].v } : null;
}
function addBranches(cf, from, count, v) {
  for (let slot = 0; slot < count; slot++) cf.branches.push({ id: `b${cf.nextId++}`, from, slot, v, tiles: [] });
}

// A decent player: sheds the tile that costs the most (the double blank first), likes doubles
// (the next player has to answer them), and keeps numbers it can follow up on.
function botMove(hand, ends, { canDraw = false } = {}) {
  const plays = playsFor(hand, ends);
  if (!plays.length) return canDraw ? { draw: true } : { pass: true };
  const count = (n, without) => hand.filter((t) => t !== without && numsOf(t).includes(n)).length;
  let best = null;
  for (const { tile, sides } of plays) {
    const [a, b] = numsOf(tile);
    for (const side of sides) {
      const open = a === ends[side] ? b : a;
      const score = penaltyOf(tile) * 10 + (a === b ? 8 : 0) + count(open, tile) * 3;
      if (!best || score > best.score) best = { tile, side, score };
    }
  }
  return { tile: best.tile, side: best.side };
}

// ---------- a hand ----------
function newRound(room) {
  clearTimeout(room.timers.next);
  room.round += 1;
  room.seats = [...room.order];
  const set = room.settings.cfSet || 9;
  const start = set - (room.round - 1);
  const deck = shuffle(tilesOf(set));
  const size = handSize(set, room.seats.length);
  for (const id of room.seats) room.pl(id).hand = sortHand(deck.splice(0, size));
  room.boneyard = deck;
  room.line = [];
  room.ends = null;
  room.arms = [];
  room.passes = new Set();
  room.results = null;
  room.log = [];
  room.cf = { set, start, center: null, branches: [], nextId: 0, drew: null };
  room.phase = 'playing';
  room.moveNo += 1;
  // Whoever holds the starting double lays it; if nobody does, draw in turn until someone gets it.
  const double = `${start}-${start}`;
  const n = room.seats.length;
  let holder = room.seats.find((id) => room.pl(id).hand.includes(double));
  for (let i = (room.round - 1) % n, guard = 0; !holder && room.boneyard.length && guard < 200; i = (i + 1) % n, guard++) {
    const id = room.seats[i];
    const tile = room.boneyard.pop();
    room.pl(id).hand.push(tile);
    sortHand(room.pl(id).hand);
    room.addLog({ kind: 'draw', playerId: id });
    if (tile === double) holder = id;
  }
  const p = room.pl(holder);
  p.hand = p.hand.filter((t) => t !== double);
  room.moveNo += 1;
  room.cf.center = { t: double, a: start, b: start, by: holder, n: room.moveNo };
  addBranches(room.cf, 'c', SPOKES, start);
  room.addLog({ kind: 'start', playerId: holder, tile: double });
  room.leadId = holder;
  room.turn = holder;
  room.advance();
  room.touch();
}

const requireTurn = (room, playerId) => {
  if (room.phase !== 'playing') throw new GameError('wrong_phase');
  if (playerId !== room.turn) throw new GameError('not_your_turn');
  return room.pl(playerId);
};
const canDraw = (room, p) => room.cf?.drew !== p.id && room.boneyard.length > 0 && !playsFor(p.hand, openEnds(room)).length;
function nextTurn(room) {
  room.advance();
  room.cf.drew = null;
}

function play(room, playerId, tile, side) {
  const p = requireTurn(room, playerId);
  if (typeof tile !== 'string' || !p.hand.includes(tile)) throw new GameError('tile_not_in_hand');
  const sides = fits(tile, openEnds(room));
  if (!sides.length) throw new GameError('doesnt_fit');
  if (!sides.includes(side)) {
    // Any owed spoke or toe of the same number is the same move.
    const v = room.cf.branches.find((b) => b.id === side)?.v;
    const same = sides.filter((id) => room.cf.branches.find((b) => b.id === id).v === v);
    if (same.length) side = same[0];
    else if (side == null || sides.every((id) => room.cf.branches.find((b) => b.id === id).v === room.cf.branches.find((b) => b.id === sides[0]).v)) side = sides[0];
    else throw new GameError('doesnt_fit');
  }
  const branch = room.cf.branches.find((b) => b.id === side);
  const [x, y] = numsOf(tile);
  const outer = x === branch.v ? y : x;
  room.moveNo += 1;
  const entry = { t: tile, a: branch.v, b: outer, by: playerId, n: room.moveNo };
  branch.tiles.push(entry);
  branch.v = outer;
  if (x === y) addBranches(room.cf, entry.n, TOES, x);
  p.hand = p.hand.filter((t) => t !== tile);
  room.passes = new Set();
  room.addLog({ kind: 'play', playerId, tile, side, chicken: x === y });
  room.touch();
  if (!p.hand.length) { room.addLog({ kind: 'domino', playerId }); finishRound(room, 'domino', playerId); return; }
  nextTurn(room);
}

function draw(room, playerId) {
  const p = requireTurn(room, playerId);
  if (!room.boneyard.length) throw new GameError('boneyard_empty');
  if (playsFor(p.hand, openEnds(room)).length) throw new GameError('has_play');
  if (room.cf.drew === playerId) throw new GameError('already_drew');
  p.hand.push(room.boneyard.pop());
  sortHand(p.hand);
  room.cf.drew = playerId;
  room.passes = new Set();
  room.moveNo += 1;
  room.addLog({ kind: 'draw', playerId });
  room.touch();
}

function pass(room, playerId) {
  const p = requireTurn(room, playerId);
  if (playsFor(p.hand, openEnds(room)).length) throw new GameError('has_play');
  if (canDraw(room, p)) throw new GameError('must_draw');
  room.passes.add(playerId);
  room.moveNo += 1;
  room.addLog({ kind: 'pass', playerId });
  room.touch();
  const seated = room.seats.filter((id) => room.players.has(id));
  if (seated.every((id) => room.passes.has(id))) { room.addLog({ kind: 'blocked', playerId: null }); finishRound(room, 'blocked'); return; }
  nextTurn(room);
}

function finishRound(room, reason, winnerId = null) {
  const ids = room.seats.filter((id) => room.players.has(id));
  const pen = new Map(ids.map((id) => [id, handPenalty(room.pl(id).hand)]));
  if (reason === 'blocked') {
    const low = Math.min(...pen.values());
    const lows = ids.filter((id) => pen.get(id) === low);
    winnerId = lows.length === 1 ? lows[0] : null;
  }
  for (const id of ids) room.pl(id).score += pen.get(id);
  room.results = {
    reason, winnerId, gained: 0, penalty: true,
    hands: ids.map((id) => ({ playerId: id, name: room.pl(id).name, tiles: [...room.pl(id).hand], pips: pen.get(id) })),
  };
  room.lastWinnerId = winnerId;
  room.turn = null;
  room.moveNo += 1;
  room.touch();
  if (room.round >= totalRounds(room.settings)) {
    const best = [...room.players.values()].sort((a, b) => a.score - b.score)[0];
    room.endGame(best?.id || null);
    return;
  }
  room.scheduleNextRound();
}

function onPlayerLeft(room, p) {
  clearTimeout(room.timers[`bot-${p.id}`]);
  if (!room.inGame) return;
  if (room.players.size < 2) { room.endGame([...room.players.keys()][0] || null); return; }
  if (room.phase !== 'playing') return;
  room.boneyard.push(...p.hand);
  shuffle(room.boneyard);
  room.passes.delete(p.id);
  if (room.turn === p.id) {
    const i = room.seats.indexOf(p.id);
    const n = room.seats.length;
    for (let step = 1; step <= n; step++) {
      const id = room.seats[(i + step) % n];
      if (room.players.has(id)) { room.turn = id; break; }
    }
    room.cf.drew = null;
  }
  if (room.leadId === p.id) room.leadId = room.turn;
  if (room.lastWinnerId === p.id) room.lastWinnerId = null;
  room.moveNo += 1;
  const seated = room.seats.filter((id) => room.players.has(id));
  if (room.passes.size && seated.every((id) => room.passes.has(id))) finishRound(room, 'blocked');
}

function autoMove(room, playerId) {
  const p = room.pl(playerId);
  if (room.phase !== 'playing' || room.turn !== playerId || !p) return;
  for (let guard = 0; guard < 3; guard++) {
    const move = botMove(p.hand, openEnds(room), { canDraw: canDraw(room, p) });
    if (move.draw) { draw(room, playerId); continue; }
    if (move.pass) pass(room, playerId);
    else play(room, playerId, move.tile, move.side);
    return;
  }
}

const placed = (room) => (room.cf?.center ? 1 + room.cf.branches.reduce((n, b) => n + b.tiles.length, 0) : 0);

// The classic view, with this mode's board and moves.
function view(room, base, me) {
  const myTurn = !!me && room.phase === 'playing' && room.turn === me.id && !!room.cf;
  const plays = myTurn ? playsFor(me.hand, openEnds(room)) : [];
  const mayDraw = myTurn && !plays.length && canDraw(room, me);
  const cf = room.cf ? {
    set: room.cf.set, start: room.cf.start, center: room.cf.center, need: need(room.cf),
    branches: room.cf.branches.map(({ id, from, slot, v, tiles }) => ({ id, from, slot, v, tiles })),
  } : null;
  return {
    ...base,
    variant: 'chicken',
    rounds: totalRounds(room.settings),
    cf,
    me: me ? { ...base.me, plays, canDraw: mayDraw, canPass: myTurn && !plays.length && !mayDraw } : null,
  };
}

module.exports = {
  id: 'chicken', MAX_PLAYERS: 8, SETS, ROUNDS, defaultSettings, cleanSettings,
  newRound, play, draw, pass, finishRound, autoMove, onPlayerLeft, placed, view, openEnds, canDraw,
  // for tests
  botMove, penaltyOf, handPenalty, tilesOf, handSize, totalRounds, HAND_SIZES, SPOKES, TOES,
};
