// Mexican Train: a mode of the Dominoes room (settings.variant 'train'). DominoesRoom hands its
// moves here (see `variant` in ../dominoes.js); the room keeps the players, seats, timers and log.
//
// Rules used here: a double-twelve set (91 tiles). Round 1's engine is the 12-12, round 2's the
// 11-11, and so on down (settings.rounds of them: 13 = down to the 0-0). The engine sits in the
// station (the hub); everyone else is dealt 15 tiles (2-4 players), 12 (5-6) or 10 (7-8), the rest
// is the boneyard. Every player has a personal train off the hub, and there is one shared Mexican
// train anyone may play on. A train starts with a tile matching the engine.
// On your turn, play one tile on your own train, the Mexican train, or another player's train that
// has a marker (is open). Nothing fits: draw one tile and play it if you can; otherwise pass, and a
// marker goes on your train (others may play on it) until you play on it again.
// A double: play it, then play again. The double must be covered (a tile played on it) before
// anything else is played anywhere; whoever can't cover it draws one, then passes with a marker.
// The round ends when someone plays their last tile, or when the boneyard is empty and everyone
// passed in a row. Everyone scores the pips left in their hand; after the last round the lowest
// total wins.
const { GameError, shuffle } = require('../base');

const SET = 12;
const TILES = [];
for (let a = 0; a <= SET; a++) for (let b = a; b <= SET; b++) TILES.push(`${a}-${b}`);
const TILE_SET = new Set(TILES);
const ROUNDS = [13, 7, 4, 1];
const MAX_PLAYERS = 8;
const MEX = 'mex';
const numsOf = (t) => t.split('-').map(Number);
const pipsOf = (t) => { const [a, b] = numsOf(t); return a + b; };
const isDouble = (t) => { const [a, b] = numsOf(t); return a === b; };
const handPips = (hand) => hand.reduce((n, t) => n + pipsOf(t), 0);
const sortHand = (hand) => hand.sort((x, y) => { const [a, b] = numsOf(x); const [c, d] = numsOf(y); return a - c || b - d; });
const handSize = (n) => (n <= 4 ? 15 : n <= 6 ? 12 : 10);
const engineFor = (round) => Math.max(0, SET - (round - 1));

function defaultSettings() { return { rounds: 13 }; }
function cleanSettings(s, cur) { return { rounds: ROUNDS.includes(Number(s.rounds)) ? Number(s.rounds) : (cur.rounds || 13) }; }

// The trains a player may play on right now: an uncovered double first, else their own train,
// the Mexican train and every open train.
function targetsFor(st, playerId) {
  if (st.doubleOpen) return st.trains.filter((tr) => tr.id === st.doubleOpen);
  return st.trains.filter((tr) => tr.id === MEX || tr.owner === playerId || tr.open);
}
// Legal moves, shaped like the classic game's: [{ tile, sides: [trainId] }].
function playsFor(st, playerId, hand) {
  const targets = targetsFor(st, playerId);
  return hand.map((tile) => {
    const [a, b] = numsOf(tile);
    return { tile, sides: targets.filter((tr) => a === tr.v || b === tr.v).map((tr) => tr.id) };
  }).filter((p) => p.sides.length);
}

// The bot: covers doubles when it must, prefers its own train (taking its marker off), plays a
// double when it holds a tile to follow it with, and otherwise gets rid of its heaviest tiles.
function botMove(st, playerId, hand, { canDraw = false } = {}) {
  const plays = playsFor(st, playerId, hand);
  if (!plays.length) return canDraw ? { draw: true } : { pass: true };
  const own = st.trains.find((tr) => tr.owner === playerId);
  let best = null;
  for (const { tile, sides } of plays) {
    const [a, b] = numsOf(tile);
    for (const side of sides) {
      const tr = st.trains.find((x) => x.id === side);
      const outer = a === tr.v ? b : a;
      const follow = hand.filter((t) => t !== tile && numsOf(t).includes(outer)).length;
      let score = pipsOf(tile) * 2 + follow * 3;
      if (side === own?.id) score += own.open ? 30 : 12;
      else if (side === MEX) score += 6;
      else score += 9;
      if (a === b) score += follow ? 25 : -20;
      if (!best || score > best.score) best = { tile, side, score };
    }
  }
  return { tile: best.tile, side: best.side };
}

// ---------- the room's moves in this mode (room = a DominoesRoom) ----------
function newRound(room) {
  clearTimeout(room.timers.next);
  room.round += 1;
  room.seats = [...room.order];
  const engine = engineFor(room.round);
  const deck = shuffle(TILES.filter((t) => t !== `${engine}-${engine}`));
  const size = handSize(room.seats.length);
  for (const id of room.seats) room.pl(id).hand = sortHand(deck.splice(0, size));
  room.boneyard = deck;
  room.line = [];
  room.ends = null;
  room.arms = [];
  room.passes = new Set();
  room.results = null;
  room.log = [];
  room.train = {
    engine,
    trains: [...room.seats.map((id) => ({ id, owner: id, tiles: [], v: engine, open: false })), { id: MEX, owner: null, tiles: [], v: engine, open: true }],
    doubleOpen: null,
    drew: false,
  };
  // The first player moves one seat on each round.
  const lead = room.seats[(room.round - 1) % room.seats.length];
  room.leadId = lead;
  room.turn = lead;
  room.phase = 'playing';
  room.moveNo += 1;
  room.touch();
}

const canDraw = (room, p) => room.boneyard.length > 0 && !room.train.drew && !playsFor(room.train, p.id, p.hand).length;

function play(room, playerId, tile, side) {
  const p = room.requireTurn(playerId);
  const st = room.train;
  if (typeof tile !== 'string' || !TILE_SET.has(tile) || !p.hand.includes(tile)) throw new GameError('tile_not_in_hand');
  const move = playsFor(st, playerId, [tile])[0];
  if (!move) throw new GameError(st.doubleOpen ? 'cover_double' : 'doesnt_fit');
  if (!move.sides.includes(side)) {
    if (move.sides.length === 1 && (side == null || side === 'left')) side = move.sides[0];
    else throw new GameError('doesnt_fit');
  }
  const tr = st.trains.find((x) => x.id === side);
  const [x, y] = numsOf(tile);
  const outer = x === tr.v ? y : x;
  room.moveNo += 1;
  tr.tiles.push({ t: tile, a: tr.v, b: outer, by: playerId, n: room.moveNo });
  tr.v = outer;
  if (tr.owner === playerId) tr.open = false;
  p.hand = p.hand.filter((t) => t !== tile);
  room.passes = new Set();
  const dbl = x === y;
  if (st.doubleOpen === tr.id && !dbl) st.doubleOpen = null;
  room.addLog({ kind: 'play', playerId, tile, side, double: dbl || undefined });
  room.touch();
  if (!p.hand.length) { room.addLog({ kind: 'domino', playerId }); finishRound(room, 'domino', playerId); return; }
  if (dbl) {
    // Play again: the double has to be covered first.
    st.doubleOpen = tr.id;
    st.drew = false;
    return;
  }
  nextTurn(room);
}

function draw(room, playerId) {
  const p = room.requireTurn(playerId);
  const st = room.train;
  if (!room.boneyard.length) throw new GameError('boneyard_empty');
  if (st.drew) throw new GameError('already_drew');
  if (playsFor(st, playerId, p.hand).length) throw new GameError('has_play');
  p.hand.push(room.boneyard.pop());
  sortHand(p.hand);
  st.drew = true;
  room.moveNo += 1;
  room.addLog({ kind: 'draw', playerId });
  room.touch();
}

function pass(room, playerId) {
  const p = room.requireTurn(playerId);
  const st = room.train;
  if (playsFor(st, playerId, p.hand).length) throw new GameError('has_play');
  if (canDraw(room, p)) throw new GameError('must_draw');
  const own = st.trains.find((tr) => tr.owner === playerId);
  if (own) own.open = true;
  room.passes.add(playerId);
  room.moveNo += 1;
  room.addLog({ kind: 'pass', playerId });
  room.touch();
  const seated = room.seats.filter((id) => room.players.has(id));
  if (!room.boneyard.length && seated.every((id) => room.passes.has(id))) { room.addLog({ kind: 'blocked', playerId: null }); finishRound(room, 'blocked'); return; }
  nextTurn(room);
}

function nextTurn(room) {
  room.train.drew = false;
  room.advance();
}

function finishRound(room, reason, winnerId = null) {
  const ids = room.seats.filter((id) => room.players.has(id));
  const pips = new Map(ids.map((id) => [id, handPips(room.pl(id).hand)]));
  if (reason === 'blocked') {
    const low = Math.min(...pips.values());
    const lows = ids.filter((id) => pips.get(id) === low);
    winnerId = lows.length === 1 ? lows[0] : null;
  }
  for (const id of ids) room.pl(id).score += pips.get(id);
  room.results = {
    reason, winnerId, gained: 0, low: true,
    hands: ids.map((id) => ({ playerId: id, name: room.pl(id).name, tiles: [...room.pl(id).hand], pips: pips.get(id) })),
  };
  room.lastWinnerId = winnerId;
  room.turn = null;
  room.moveNo += 1;
  room.touch();
  if (room.round >= (room.settings.rounds || 13)) {
    const best = [...room.players.values()].sort((a, b) => a.score - b.score)[0];
    room.endGame(best ? best.id : null);
    return;
  }
  room.scheduleNextRound();
}

function onPlayerLeft(room, p) {
  if (room.phase !== 'playing') return;
  room.boneyard.push(...p.hand);
  shuffle(room.boneyard);
  // Their train stays on the table, open to everyone.
  const own = room.train.trains.find((tr) => tr.owner === p.id);
  if (own) own.open = true;
  room.passes.delete(p.id);
  if (room.turn === p.id) {
    room.train.drew = false;
    const i = room.seats.indexOf(p.id);
    const n = room.seats.length;
    for (let step = 1; step <= n; step++) {
      const id = room.seats[(i + step) % n];
      if (room.players.has(id)) { room.turn = id; break; }
    }
  }
  if (room.leadId === p.id) room.leadId = room.turn;
  room.moveNo += 1;
  const seated = room.seats.filter((id) => room.players.has(id));
  if (!room.boneyard.length && room.passes.size && seated.every((id) => room.passes.has(id))) finishRound(room, 'blocked');
}

function autoMove(room, playerId) {
  const p = room.pl(playerId);
  for (let guard = 0; guard < 40; guard++) {
    if (room.phase !== 'playing' || room.turn !== playerId || !p) return;
    const move = botMove(room.train, playerId, p.hand, { canDraw: canDraw(room, p) });
    if (move.draw) { draw(room, playerId); continue; }
    if (move.pass) { pass(room, playerId); return; }
    play(room, playerId, move.tile, move.side);
    // After a double the same player goes again (the loop covers it).
  }
}

const placed = (room) => room.train ? room.train.trains.reduce((n, tr) => n + tr.tiles.length, 0) : 0;

function view(room, base, me) {
  const st = room.train;
  const myTurn = !!me && room.phase === 'playing' && room.turn === me.id && !!st;
  const plays = myTurn ? playsFor(st, me.id, me.hand) : [];
  const draw = myTurn && !plays.length && canDraw(room, me);
  base.train = st ? {
    engine: st.engine, doubleOpen: st.doubleOpen, drew: st.drew, set: SET,
    trains: st.trains.map((tr) => ({ id: tr.id, owner: tr.owner, open: tr.open, v: tr.v, tiles: tr.tiles })),
  } : null;
  if (base.me) Object.assign(base.me, { plays, canDraw: draw, canPass: myTurn && !plays.length && !draw });
  return base;
}

module.exports = {
  id: 'train', SET, TILES, ROUNDS, MAX_PLAYERS, MEX,
  defaultSettings, cleanSettings, handSize, engineFor, targetsFor, playsFor, botMove,
  newRound, play, draw, pass, finishRound, onPlayerLeft, autoMove, placed, view,
};
