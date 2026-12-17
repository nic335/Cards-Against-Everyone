// Last Card (Dernière carte): a color-matching shedding game. 108 cards: in each of four colors
// (red, yellow, green, blue) one 0, two each of 1-9, and two each of Skip, Reverse and Draw Two;
// plus four Wilds and four Wild Draw Fours. Each player gets 7 cards; one card is turned up.
//
// On your turn play a card of the same color or the same number/symbol as the top card, or a Wild
// (you then pick the color), or draw one card (you may play it at once if it fits; option: keep
// drawing until one fits). Skip: the next player loses their turn. Reverse: the order turns around
// (with two players it works as a Skip). Draw Two: the next player draws 2 and loses their turn.
// Wild Draw Four: the next player draws 4 and loses their turn, or challenges it: if the player who
// played it held a card of the color in play they draw the 4 instead, otherwise the challenger
// draws 6. Option: stack Draw Twos and Draw Fours onto each other (then there's no challenge).
//
// Down to one card you must call "Last card!" (on your turn before playing your second-to-last
// card, or right after). Anyone who catches you before the next player moves makes you draw 2.
// The first to empty their hand wins the hand and scores the cards left in the others' hands
// (numbers at face value, action cards 20, wilds 50). First to the target score wins the game
// (target 0: a single hand).
const crypto = require('crypto');
const { BaseRoom, GameError, shuffle, clampInt } = require('./base');

const COLORS = ['R', 'Y', 'G', 'B'];
const ACTIONS = ['S', 'R', 'D']; // Skip, Reverse, Draw Two
const WILD = 'WC';
const FOUR = 'W4';
const MAX_SEATS = 10;
const TARGETS = [0, 100, 200, 300, 500];
const TURN_TIMES = [0, 10, 15, 20, 30, 45, 60];
const CATCH_PENALTY = 2;
const ROUND_END_DELAY = Number(process.env.LC_ROUND_END_MS ?? 15000);
const AWAY_MS = Number(process.env.LC_AWAY_MS ?? 20000);
const BOT_DELAYS = { fast: [150, 400], normal: [800, 1700], slow: [1800, 4000] };

const isWild = (c) => c === WILD || c === FOUR;
const colorOf = (c) => (isWild(c) ? null : c[0]);
const faceOf = (c) => (isWild(c) ? c : c.slice(1)); // '0'-'9', 'S', 'R', 'D', or the wild itself
const isCard = (c) => typeof c === 'string' && (isWild(c) || (COLORS.includes(c[0]) && c.length === 2 && /^[0-9SRD]$/.test(c[1])));
const pointsOf = (c) => (isWild(c) ? 50 : ACTIONS.includes(faceOf(c)) ? 20 : Number(faceOf(c)));
const handPoints = (hand) => hand.reduce((n, c) => n + pointsOf(c), 0);

function newDeck() {
  const deck = [];
  for (const col of COLORS) {
    deck.push(`${col}0`);
    for (let k = 0; k < 2; k++) {
      for (let n = 1; n <= 9; n++) deck.push(`${col}${n}`);
      for (const a of ACTIONS) deck.push(`${col}${a}`);
    }
  }
  for (let k = 0; k < 4; k++) deck.push(WILD, FOUR);
  return deck;
}

const SORT_FACE = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'S', 'R', 'D'];
function sortHand(hand) {
  const rank = (c) => (isWild(c) ? 100 + (c === FOUR ? 1 : 0) : COLORS.indexOf(c[0]) * 20 + SORT_FACE.indexOf(faceOf(c)));
  return hand.sort((a, b) => rank(a) - rank(b));
}

// Whether this card can go on the pile now. pending: a Draw Two/Four waiting on this player.
function canPlay(card, { top, color, pending = null, stacking = false }) {
  if (!isCard(card)) return false;
  if (pending) {
    if (!stacking) return false;
    if (pending.kind === 'four') return card === FOUR;
    return card === FOUR || faceOf(card) === 'D';
  }
  if (isWild(card)) return true;
  if (colorOf(card) === color) return true;
  return !isWild(top) && faceOf(card) === faceOf(top);
}

// The color a player (or a bot) would call: the one they hold most of.
function bestColor(hand) {
  const n = Object.fromEntries(COLORS.map((c) => [c, 0]));
  for (const c of hand) if (!isWild(c)) n[c[0]] += 1 + pointsOf(c) / 100;
  const best = COLORS.reduce((a, b) => (n[b] > n[a] ? b : a));
  return n[best] > 0 ? best : COLORS[crypto.randomInt(COLORS.length)];
}

// A decent, honest player. Returns { card, color } to play, { draw: true }, or (facing a pending
// Draw) { take: true } / { challenge: true }.
// nextCards: how many cards the next player holds (attack them when they're close to going out).
function botMove(hand, { top, color, pending = null, stacking = false, nextCards = 7, challengeable = false, rnd = Math.random } = {}) {
  const ok = hand.filter((c) => canPlay(c, { top, color, pending, stacking }));
  const pick = (card) => ({ card, color: isWild(card) ? bestColor(hand.filter((c) => c !== card)) : undefined });
  if (pending) {
    if (ok.length) return pick(ok.find((c) => c !== FOUR) || ok[0]);
    if (challengeable && rnd() < 0.25) return { challenge: true };
    return { take: true };
  }
  if (!ok.length) return { draw: true };
  const plain = ok.filter((c) => !isWild(c));
  if (plain.length) {
    const actions = plain.filter((c) => ACTIONS.includes(faceOf(c)));
    if (nextCards <= 2 && actions.length) {
      return pick(actions.find((c) => faceOf(c) === 'D') || actions.find((c) => faceOf(c) === 'S') || actions[0]);
    }
    // Stay in the color held most, and get rid of high cards first.
    const counts = Object.fromEntries(COLORS.map((c) => [c, hand.filter((x) => colorOf(x) === c).length]));
    plain.sort((a, b) => counts[colorOf(b)] - counts[colorOf(a)] || pointsOf(b) - pointsOf(a));
    return pick(plain[0]);
  }
  // Only wilds fit. A Draw Four is only played honestly (no card of the color in play).
  if (ok.includes(WILD)) return pick(WILD);
  return pick(FOUR);
}

class LastCardRoom extends BaseRoom {
  constructor(code, lang, onChange) {
    super(code, lang, onChange);
    this.resetGame();
  }

  get game() { return 'lastcard'; }
  get maxSeats() { return MAX_SEATS; }
  defaultSettings() {
    return { target: 200, handSize: 7, maxPlayers: 8, stacking: false, challenge: true, drawUntil: false, turnTime: 0 };
  }
  initPlayer(p) { p.hand = []; p.points = 0; p.called = false; }

  resetGame() {
    clearTimeout(this.timers.next);
    this.round = 0;
    this.seats = [];
    this.deck = [];
    this.discard = [];
    this.top = null;
    this.color = null;
    this.dir = 1;
    this.turn = null;
    this.pending = null;
    this.drawn = null;
    this.exposed = null;
    this.results = null;
    this.handWinnerId = null;
    this.log = [];
    this.moveNo = 0;
    this.gameWinnerId = null;
    for (const p of this.players.values()) this.initPlayer(p);
  }

  // ---------- lobby ----------
  addBot(by) {
    this.requireHost(by);
    if (this.inGame) throw new GameError('game_in_progress');
    return this.addPlayer(this.freeBotName(), { isBot: true });
  }

  removeBot(by, playerId) {
    this.requireHost(by);
    if (this.inGame) throw new GameError('game_in_progress');
    const p = this.players.get(playerId);
    if (!p || !(p.isBot || p.sim)) throw new GameError('not_allowed');
    this.removePlayer(playerId);
  }

  updateSettings(by, s) {
    this.requireHost(by);
    if (this.inGame) throw new GameError('game_in_progress');
    const flag = (k) => (s[k] === undefined ? this.settings[k] : !!s[k]);
    this.settings = {
      ...this.settings,
      target: TARGETS.includes(Number(s.target)) ? Number(s.target) : this.settings.target,
      handSize: clampInt(s.handSize, 5, 10, this.settings.handSize),
      maxPlayers: clampInt(s.maxPlayers, 2, MAX_SEATS, this.settings.maxPlayers),
      stacking: flag('stacking'),
      challenge: flag('challenge'),
      drawUntil: flag('drawUntil'),
      turnTime: TURN_TIMES.includes(Number(s.turnTime)) ? Number(s.turnTime) : this.settings.turnTime,
    };
    if (typeof s.lang === 'string' && ['en', 'fr'].includes(s.lang)) this.lang = s.lang;
    this.touch();
  }

  start(by) {
    this.recorded = false;
    this.requireHost(by);
    if (this.inGame) throw new GameError('game_in_progress');
    if (this.players.size < 2) throw new GameError('need_players');
    if (this.players.size > MAX_SEATS) throw new GameError('room_full');
    this.resetGame();
    this.dealer = crypto.randomInt(this.players.size);
    this.newRound();
  }

  backToLobby(by) {
    this.requireHost(by);
    this.phase = 'lobby';
    this.resetGame();
    this.touch();
  }

  // ---------- helpers ----------
  pl(id) { return id ? this.players.get(id) : null; }
  live() { return this.seats.filter((id) => this.players.has(id)); }
  // The player `steps` seats on from this one, in the current direction (left players don't count).
  nextFrom(id, steps = 1) {
    const n = this.seats.length;
    let i = this.seats.indexOf(id);
    if (i < 0) return this.live()[0] || null;
    let cur = id;
    for (let k = 0, left = steps; left > 0 && k < n * (steps + 1); k++) {
      i = (((i + this.dir) % n) + n) % n;
      if (this.players.has(this.seats[i])) { cur = this.seats[i]; left -= 1; }
    }
    return cur;
  }

  addLog(entry) {
    this.log.push({ ...entry, n: this.moveNo });
    if (this.log.length > 30) this.log.splice(0, this.log.length - 30);
  }

  // Draws cards for a player, reshuffling the discard pile (all but the top card) when needed.
  drawCards(id, count) {
    const p = this.pl(id);
    const got = [];
    for (let k = 0; k < count; k++) {
      if (!this.deck.length && this.discard.length) {
        this.deck = shuffle(this.discard);
        this.discard = [];
        this.addLog({ kind: 'reshuffle' });
      }
      if (!this.deck.length) break;
      got.push(this.deck.pop());
    }
    if (p) {
      p.hand.push(...got);
      sortHand(p.hand);
      if (p.hand.length > 1) p.called = false;
      if (this.exposed === id && p.hand.length > 1) this.exposed = null;
    }
    return got;
  }

  // Someone else moved: a player who didn't call "Last card!" can't be caught any more.
  closeCatch(by) {
    if (this.exposed && this.exposed !== by) this.exposed = null;
  }

  setTurn(id) {
    this.turn = id;
    this.drawn = null;
    this.moveNo += 1;
  }

  // ---------- rounds ----------
  newRound() {
    clearTimeout(this.timers.next);
    this.round += 1;
    this.seats = [...this.order];
    const n = this.seats.length;
    this.deck = shuffle(newDeck());
    this.discard = [];
    this.dir = 1;
    this.pending = null;
    this.drawn = null;
    this.exposed = null;
    this.results = null;
    this.handWinnerId = null;
    this.log = [];
    for (const id of this.seats) { const p = this.pl(id); p.hand = []; p.called = false; }
    this.dealer = ((this.dealer ?? 0) + 1) % n;
    for (let k = 0; k < this.settings.handSize; k++) for (let i = 1; i <= n; i++) this.pl(this.seats[(this.dealer + i) % n]).hand.push(this.deck.pop());
    for (const id of this.seats) sortHand(this.pl(id).hand);
    // The first card turned up is never a wild (one goes back into the deck).
    let top = this.deck.pop();
    while (isWild(top)) { this.deck.unshift(top); top = this.deck.pop(); }
    this.top = top;
    this.color = colorOf(top);
    this.phase = 'playing';
    const dealerId = this.seats[this.dealer];
    let first = this.nextFrom(dealerId, 1);
    const face = faceOf(top);
    this.moveNo += 1;
    this.addLog({ kind: 'start', card: top });
    if (face === 'S') { this.addLog({ kind: 'skip', playerId: first }); first = this.nextFrom(first, 1); } else if (face === 'R' && n > 2) { this.dir = -1; first = dealerId; this.addLog({ kind: 'reverse' }); } else if (face === 'R') { this.addLog({ kind: 'skip', playerId: first }); first = this.nextFrom(first, 1); } else if (face === 'D') {
      this.drawCards(first, 2);
      this.addLog({ kind: 'draw', playerId: first, count: 2, forced: true });
      first = this.nextFrom(first, 1);
    }
    this.setTurn(first);
    this.touch();
  }

  requireTurn(playerId) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId !== this.turn) throw new GameError('not_your_turn');
    return this.pl(playerId);
  }

  play(playerId, card, color) {
    const p = this.requireTurn(playerId);
    if (!isCard(card) || !p.hand.includes(card)) throw new GameError('card_not_in_hand');
    if (this.drawn && card !== this.drawn.card) throw new GameError('must_play_drawn');
    if (!canPlay(card, { top: this.top, color: this.color, pending: this.pending, stacking: this.settings.stacking })) throw new GameError(this.pending ? 'must_take' : 'cant_play');
    if (isWild(card) && !COLORS.includes(color)) throw new GameError('pick_color');
    this.closeCatch(playerId);
    p.hand.splice(p.hand.indexOf(card), 1);
    this.discard.push(this.top);
    const prevColor = this.color;
    this.top = card;
    this.color = isWild(card) ? color : colorOf(card);
    this.moveNo += 1;
    this.addLog({ kind: 'play', playerId, card, color: this.color });
    if (p.hand.length === 1 && !p.called) { this.exposed = playerId; this.exposedAt = this.moveNo; }
    this.touch();

    const face = faceOf(card);
    const stackable = this.settings.stacking;
    if (!p.hand.length) {
      // Going out on a Draw card still makes the next player draw (those cards count for the score).
      const victim = this.nextFrom(playerId, 1);
      const owed = (this.pending?.count || 0) + (face === 'D' ? 2 : card === FOUR ? 4 : 0);
      if (owed && victim !== playerId) { this.drawCards(victim, owed); this.addLog({ kind: 'draw', playerId: victim, count: owed, forced: true }); }
      this.pending = null;
      this.finishRound(playerId);
      return;
    }
    if (face === 'D' || card === FOUR) {
      const kind = card === FOUR ? 'four' : 'two';
      const count = (this.pending?.count || 0) + (kind === 'four' ? 4 : 2);
      const victim = this.nextFrom(playerId, 1);
      const challengeable = kind === 'four' && !this.pending && this.settings.challenge;
      if (stackable || challengeable) {
        this.pending = { count, kind, from: playerId, prevColor, challengeable };
        this.setTurn(victim);
      } else {
        this.pending = null;
        this.drawCards(victim, count);
        this.addLog({ kind: 'draw', playerId: victim, count, forced: true });
        this.setTurn(this.nextFrom(victim, 1));
      }
      return;
    }
    if (face === 'S' || (face === 'R' && this.live().length === 2)) {
      const skipped = this.nextFrom(playerId, 1);
      this.addLog({ kind: 'skip', playerId: skipped });
      this.setTurn(this.nextFrom(playerId, 2));
      return;
    }
    if (face === 'R') {
      this.dir = -this.dir;
      this.addLog({ kind: 'reverse' });
    }
    this.setTurn(this.nextFrom(playerId, 1));
  }

  draw(playerId) {
    const p = this.requireTurn(playerId);
    if (this.pending) throw new GameError('must_take');
    if (this.drawn) throw new GameError('already_drew');
    this.closeCatch(playerId);
    const opts = { top: this.top, color: this.color };
    let got = [];
    let fits = null;
    do {
      const one = this.drawCards(playerId, 1);
      if (!one.length) break;
      got.push(one[0]);
      if (canPlay(one[0], opts)) fits = one[0];
    } while (this.settings.drawUntil && !fits);
    this.moveNo += 1;
    this.addLog({ kind: 'draw', playerId, count: got.length });
    this.touch();
    if (fits) this.drawn = { card: fits };
    else this.setTurn(this.nextFrom(playerId, 1));
    return { drawn: got };
  }

  // Keeps the card just drawn (when it could have been played) and ends the turn.
  keep(playerId) {
    this.requireTurn(playerId);
    if (!this.drawn) throw new GameError('not_allowed');
    this.addLog({ kind: 'keep', playerId });
    this.setTurn(this.nextFrom(playerId, 1));
    this.touch();
  }

  // Takes the Draw Two/Four (stacked) cards waiting on this player; their turn is over.
  take(playerId) {
    this.requireTurn(playerId);
    if (!this.pending) throw new GameError('not_allowed');
    this.closeCatch(playerId);
    const { count } = this.pending;
    this.pending = null;
    this.drawCards(playerId, count);
    this.addLog({ kind: 'draw', playerId, count, forced: true });
    this.setTurn(this.nextFrom(playerId, 1));
    this.touch();
  }

  // Challenges a Wild Draw Four: was it played while holding a card of the color in play?
  challenge(playerId) {
    this.requireTurn(playerId);
    const pend = this.pending;
    if (!pend || !pend.challengeable) throw new GameError('not_allowed');
    this.closeCatch(playerId);
    this.pending = null;
    const from = this.pl(pend.from);
    const guilty = !!from && from.hand.some((c) => colorOf(c) === pend.prevColor);
    if (guilty) {
      this.drawCards(pend.from, 4);
      this.addLog({ kind: 'challenge', playerId, against: pend.from, guilty: true, count: 4 });
      this.setTurn(playerId); // the challenger plays as usual
    } else {
      this.drawCards(playerId, 6);
      this.addLog({ kind: 'challenge', playerId, against: pend.from, guilty: false, count: 6 });
      this.setTurn(this.nextFrom(playerId, 1));
    }
    this.touch();
  }

  // "Last card!": on your turn with two cards (before playing one), or right after going down to one.
  call(playerId) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    const p = this.pl(playerId);
    if (!p || p.called) throw new GameError('not_allowed');
    const n = p.hand.length;
    if (!(n === 1 || (n === 2 && this.turn === playerId))) throw new GameError('not_allowed');
    p.called = true;
    if (this.exposed === playerId) this.exposed = null;
    this.moveNo += 1;
    this.addLog({ kind: 'call', playerId });
    this.touch();
  }

  // Catches a player down to one card who didn't call: they draw 2.
  catchOut(playerId, target) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (!this.players.has(playerId)) throw new GameError('not_in_room');
    if (!target || this.exposed !== target || target === playerId) throw new GameError('too_late');
    this.exposed = null;
    this.drawCards(target, CATCH_PENALTY);
    this.moveNo += 1;
    this.addLog({ kind: 'caught', playerId: target, by: playerId, count: CATCH_PENALTY });
    this.touch();
  }

  finishRound(winnerId) {
    const winner = this.pl(winnerId);
    const others = this.live().filter((id) => id !== winnerId);
    let gained = 0;
    const rows = others.map((id) => {
      const p = this.pl(id);
      const pts = handPoints(p.hand);
      gained += pts;
      return { playerId: id, name: p.name, left: p.hand.length, points: pts, hand: [...p.hand] };
    }).sort((a, b) => a.points - b.points);
    if (winner) winner.points += gained;
    this.results = [{ playerId: winnerId, name: winner?.name || '?', left: 0, points: 0, gained, hand: [] }, ...rows];
    this.handWinnerId = winnerId;
    this.turn = null;
    this.pending = null;
    this.drawn = null;
    this.exposed = null;
    this.moveNo += 1;
    this.addLog({ kind: 'out', playerId: winnerId, gained });
    const target = this.settings.target;
    if (!target || (winner && winner.points >= target)) {
      const best = [...this.players.values()].sort((a, b) => b.points - a.points)[0];
      this.endGame(target ? best?.id || null : winnerId);
      return;
    }
    this.phase = 'roundEnd';
    this.roundEndedAt = Date.now();
    this.roundEndsAt = this.roundEndedAt + ROUND_END_DELAY;
    clearTimeout(this.timers.next);
    this.timers.next = setTimeout(() => { if (this.phase === 'roundEnd') { this.newRound(); this.onChange(this); } }, ROUND_END_DELAY);
  }

  next(by) {
    if (this.phase !== 'roundEnd') throw new GameError('wrong_phase');
    if (by !== this.hostId) throw new GameError('not_allowed');
    if (this.nextIn() > 0) throw new GameError('too_soon');
    this.newRound();
  }

  nextIn() { return this.phase === 'roundEnd' ? Math.max(0, this.roundEndedAt + this.minReveal - Date.now()) : 0; }

  endGame(winnerId) {
    clearTimeout(this.timers.next);
    this.phase = 'gameOver';
    this.turn = null;
    this.gameWinnerId = winnerId;
    this.recordGame({ score: (p) => p.points });
  }

  // ---------- leaving and dropping out ----------
  onPlayerLeft(p) {
    clearTimeout(this.timers[`bot-${p.id}`]);
    if (!this.inGame) return;
    if (this.players.size < 2) { this.endGame(this.players.size ? [...this.players.keys()][0] : null); return; }
    if (this.phase !== 'playing') return;
    // Their cards go back into the deck.
    this.deck.unshift(...p.hand);
    p.hand = [];
    if (this.exposed === p.id) this.exposed = null;
    if (this.live().length < 2) { this.finishRound(this.live()[0]); return; }
    if (this.pending?.from === p.id) this.pending = { ...this.pending, challengeable: false };
    if (this.turn === p.id) {
      if (this.pending) this.pending = null; // nobody left to answer it
      this.setTurn(this.nextFrom(p.id, 1));
    }
  }

  // Plays for someone who isn't there (a bot, a player who dropped out, or time ran out).
  // whole: finish the turn in one go (draw, then play or keep what was drawn).
  autoMove(playerId, { whole = false, forgetful = false } = {}) {
    const p = this.pl(playerId);
    if (this.phase !== 'playing' || this.turn !== playerId || !p) return;
    const ctx = { top: this.top, color: this.color, pending: this.pending, stacking: this.settings.stacking };
    if (this.drawn) {
      const card = this.drawn.card;
      if (canPlay(card, ctx)) {
        if (p.hand.length === 2 && !p.called && !forgetful) this.call(playerId);
        this.play(playerId, card, isWild(card) ? bestColor(p.hand.filter((c) => c !== card)) : undefined);
      } else this.keep(playerId);
      return;
    }
    const next = this.nextFrom(playerId, 1);
    const move = botMove(p.hand, { ...ctx, nextCards: this.pl(next)?.hand.length ?? 7, challengeable: !!this.pending?.challengeable });
    if (move.take) { this.take(playerId); return; }
    if (move.challenge) { this.challenge(playerId); return; }
    if (move.draw) {
      this.draw(playerId);
      if (whole && this.turn === playerId && this.drawn) this.autoMove(playerId, { forgetful });
      return;
    }
    if (p.hand.length === 2 && !p.called && !forgetful) this.call(playerId);
    this.play(playerId, move.card, move.color);
  }

  // ---------- time limits and away players ----------
  syncTurnTimer() {
    let key = null;
    let ms = 0;
    if (this.phase === 'playing' && this.turn) {
      const p = this.pl(this.turn);
      const human = p && !p.isBot && !p.sim;
      if (this.settings.turnTime) { key = `t:${this.moveNo}`; ms = this.settings.turnTime * 1000; } else if (human && !p.connected) { key = `a:${this.moveNo}`; ms = AWAY_MS; }
    }
    if (key === this.turnKey) return;
    clearTimeout(this.timers.turn);
    delete this.timers.turn;
    this.turnKey = key;
    this.turnEndsAt = key ? Date.now() + ms : null;
    this.turnIsAway = !!key && key.startsWith('a');
    if (!key) return;
    this.timers.turn = setTimeout(() => {
      delete this.timers.turn;
      if (this.turnKey !== key) return;
      this.turnKey = null;
      try { this.timeUp(); } catch (e) { console.error('Last Card time limit:', e.message); }
      this.onChange(this);
    }, ms);
  }

  timeUp() {
    if (this.phase === 'playing') this.autoMove(this.turn, { whole: true });
  }

  // Bots (added in the lobby, or a dev's simulated players) play after a short pause, call
  // "Last card!" most of the time, and sometimes catch a player who forgot.
  driveBots(onChange) {
    const humansOnline = [...this.players.values()].some((p) => p.connected && !p.isBot && !p.sim);
    if (!humansOnline) return;
    const [min, max] = BOT_DELAYS[this.simSpeed] || BOT_DELAYS.normal;
    const later = (key, extra, fn) => {
      if (this.timers[key]) return;
      this.timers[key] = setTimeout(() => {
        delete this.timers[key];
        try { fn(); } catch { /* the game moved on; the broadcast reschedules */ }
        onChange(this);
      }, min + crypto.randomInt(max - min + 1) + extra);
    };
    const bot = (p) => p && (p.isBot || p.sim);
    if (this.phase !== 'playing') return;
    const turnP = this.pl(this.turn);
    if (bot(turnP)) {
      const id = this.turn;
      const move = this.moveNo;
      // Give people a moment to catch a player who forgot to call before the next bot moves.
      const extra = this.exposed && this.exposed !== id ? 1200 : 0;
      later(`bot-${id}`, extra, () => { if (this.moveNo === move) this.autoMove(id, { forgetful: Math.random() < 0.12 }); });
    }
    const exposure = this.exposed ? `${this.exposed}:${this.exposedAt}` : null;
    if (exposure && exposure !== this.catchTry) {
      this.catchTry = exposure;
      const catcher = this.live().map((id) => this.pl(id)).find((p) => bot(p) && p.id !== this.exposed);
      if (catcher && Math.random() < 0.7) {
        const target = this.exposed;
        later(`catch-${catcher.id}`, 900, () => { if (this.exposed === target) this.catchOut(catcher.id, target); });
      }
    }
  }

  // ---------- views ----------
  adminSummary() {
    const nameOf = (id) => this.players.get(id)?.name || null;
    return {
      game: this.game, code: this.code, lang: this.lang, phase: this.phase, round: this.round,
      createdAt: this.createdAt, lastActive: this.lastActive,
      host: nameOf(this.hostId), czar: null, black: null, submissions: 0,
      turn: nameOf(this.turn), waitingFor: this.turn ? [nameOf(this.turn)] : [],
      winner: null, gameWinner: nameOf(this.gameWinnerId), screens: this.screens,
      settings: { ...this.settings, packs: [] }, decks: null, library: null,
      players: this.activePlayers().map((p) => ({
        name: p.name, score: p.points, connected: !!p.connected, bot: !!(p.isBot || p.sim), host: p.id === this.hostId,
        czar: false, played: false, hand: p.hand.length,
      })),
    };
  }

  viewFor(playerId) {
    const me = this.players.get(playerId);
    const myTurn = !!me && this.turn === me.id && this.phase === 'playing';
    return {
      game: this.game,
      code: this.code,
      lang: this.lang,
      phase: this.phase,
      round: this.round,
      hostId: this.hostId,
      settings: this.settings,
      screens: this.screens,
      simSpeed: this.simSpeed,
      seats: this.seats,
      turn: this.turn,
      dir: this.dir,
      top: this.top,
      color: this.color,
      pending: this.pending ? { count: this.pending.count, kind: this.pending.kind, from: this.pending.from, challengeable: this.pending.challengeable } : null,
      deckCount: this.deck.length,
      exposed: this.exposed,
      moveNo: this.moveNo,
      log: this.log.slice(-12),
      results: this.results,
      handWinnerId: this.handWinnerId,
      roundEndsIn: this.phase === 'roundEnd' ? Math.max(0, this.roundEndsAt - Date.now()) : null,
      nextIn: this.phase === 'roundEnd' ? this.nextIn() : null,
      turnEndsIn: !this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      awayEndsIn: this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      gameWinnerId: this.gameWinnerId,
      winner: null,
      history: [],
      players: this.activePlayers().map((p) => ({
        id: p.id, name: p.name, connected: p.connected, isBot: !!p.isBot, sim: !!p.sim,
        score: p.points, cards: p.hand.length, called: !!p.called && p.hand.length === 1, inRound: this.seats.includes(p.id),
      })),
      me: me ? {
        id: me.id,
        hand: [...me.hand],
        drawn: myTurn && this.drawn ? this.drawn.card : null,
        canCall: this.phase === 'playing' && !me.called && (me.hand.length === 1 || (me.hand.length === 2 && myTurn)),
      } : null,
    };
  }
}

module.exports = { LastCardRoom, COLORS, WILD, FOUR, newDeck, canPlay, botMove, bestColor, pointsOf, handPoints, colorOf, faceOf, isWild, TARGETS };
