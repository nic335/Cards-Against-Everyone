// Asshole, also called President (Trou de cul / Président): a shedding game with a standard
// 52-card deck. The whole deck is dealt; the first to get rid of their cards is President, the
// last is Asshole. Between rounds the Asshole hands their best cards to the President, who gives
// back any cards they like (Vice-Asshole and Vice-President swap one card with 4+ players).
//
// Rules used here: ranks run 3 (low) ... K, A, 2 (high); suits don't matter. The leader plays one
// card or a set of the same rank (pair, three, four); each next player plays as many cards of a
// higher rank, or passes and sits out the rest of that trick. 2s cut: one 2 beats a single or a
// pair, two 2s beat three or four of a kind (cutCount). A 2 can't be beaten, so it ends the trick at once. When everyone else passed, the last player to play leads again (if they went out,
// the next player still holding cards does). Round 1 is led by whoever holds the 3 of clubs, later
// rounds by the Asshole. Option: playing the same rank as the top skips the next player.
// Each round gives points by finishing place (last = 0, then 1, 2...); the most points after the
// chosen number of rounds wins.
const crypto = require('crypto');
const { BaseRoom, GameError, shuffle, clampInt } = require('./base');

const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
const SUITS = ['C', 'D', 'H', 'S'];
const TOP = RANKS.length - 1; // the 2
const rankOf = (c) => c.slice(0, -1);
const valueOf = (c) => RANKS.indexOf(rankOf(c));
const byValue = (a, b) => valueOf(a) - valueOf(b) || SUITS.indexOf(a.slice(-1)) - SUITS.indexOf(b.slice(-1));
const sortHand = (hand) => hand.sort(byValue);
const newDeck = () => RANKS.flatMap((r) => SUITS.map((s) => r + s));
// How many 2s cut a set of this many cards: one for a single or a pair, two for three or four.
const cutCount = (n) => Math.ceil(n / 2);
const isCard = (c) => typeof c === 'string' && SUITS.includes(c.slice(-1)) && RANKS.includes(rankOf(c));

const MAX_SEATS = 8;
const TURN_TIMES = [0, 15, 20, 30, 45, 60];
const ROUND_END_DELAY = Number(process.env.PRES_ROUND_END_MS ?? 15000);
// A player who dropped out on their turn (or while they owe cards in the swap) is played for
// after this long, so the table never waits forever.
const AWAY_MS = Number(process.env.PRES_AWAY_MS ?? 20000);
const BOT_DELAYS = { fast: [150, 400], normal: [700, 1700], slow: [1800, 4000] };

// Titles by finishing place for n players.
function titlesFor(n) {
  return Array.from({ length: n }, (_, i) => {
    if (i === 0) return 'president';
    if (i === n - 1) return 'asshole';
    if (n >= 4 && i === 1) return 'vicePresident';
    if (n >= 4 && i === n - 2) return 'viceAsshole';
    return 'citizen';
  });
}

// Who swaps with whom, from last round's finishing order (best first).
function swapPlan(order) {
  const n = order.length;
  if (n < 3) return [];
  const plan = [{ high: order[0], low: order[n - 1], count: 2 }];
  if (n >= 4) plan.push({ high: order[1], low: order[n - 2], count: 1 });
  return plan;
}

// Why these cards can't go on this pile (null = they can).
function playError(cards, pile, equalSkip) {
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > 4 || new Set(cards).size !== cards.length) return 'wrong_card_count';
  if (!cards.every(isCard)) return 'card_not_in_hand';
  const v = valueOf(cards[0]);
  if (!cards.every((c) => valueOf(c) === v)) return 'same_rank';
  if (!pile) return null;
  if (v === TOP && pile.value !== TOP && cards.length === cutCount(pile.count)) return null; // cut with 2s
  if (cards.length !== pile.count) return 'wrong_card_count';
  if (v > pile.value || (equalSkip && v === pile.value)) return null;
  return 'too_low';
}

function groupsOf(hand) {
  const g = new Map();
  for (const c of [...hand].sort(byValue)) {
    const v = valueOf(c);
    if (!g.has(v)) g.set(v, []);
    g.get(v).push(c);
  }
  return [...g.entries()].map(([value, cards]) => ({ value, cards }));
}

// A simple, decent player: sheds its lowest cards first, keeps sets together, saves 2s.
// ownerLeft: cards left to whoever played the top of the pile.
function botMove(hand, pile, { equalSkip = false, ownerLeft = 13 } = {}) {
  const groups = groupsOf(hand);
  if (!groups.length) return { pass: true };
  if (!pile) {
    if (groups.length === 1) return { cards: groups[0].cards }; // the last set: out
    // Two sets left and one of them is 2s: play the 2s (they win the trick), then go out.
    if (groups.length === 2 && groups[1].value === TOP) return { cards: groups[1].cards };
    const lead = groups.find((g) => g.value !== TOP) || groups[0];
    return { cards: lead.cards };
  }
  const ok = groups.filter((g) => g.cards.length >= pile.count && (g.value > pile.value || (equalSkip && g.value === pile.value)));
  const twos = groups.find((g) => g.value === TOP);
  const cut = cutCount(pile.count);
  if (pile.count > 1 && pile.value !== TOP && twos && twos.cards.length >= cut && !ok.some((g) => g.value !== TOP)) {
    // Only 2s can answer this set: cut it when going out or close to it, or when the hand is small.
    if (hand.length === cut || hand.length - cut <= 4 || ownerLeft <= 2) return { cards: twos.cards.slice(0, cut) };
    return { pass: true };
  }
  if (!ok.length) return { pass: true };
  // Playing these would empty the hand: always do it.
  const finishing = ok.find((g) => g.cards.length === pile.count && hand.length === pile.count);
  if (finishing) return { cards: finishing.cards };
  const exact = ok.filter((g) => g.cards.length === pile.count);
  const choice = exact[0] || ok[0];
  // Hold on to 2s (and Aces, when breaking a set) while the hand is still big, unless the
  // player on top is about to go out.
  const big = hand.length - pile.count > 4 && ownerLeft > 2;
  if (big && choice.value === TOP) return { pass: true };
  if (big && !exact.length && choice.value >= TOP - 1) return { pass: true };
  return { cards: choice.cards.slice(0, pile.count) };
}

// The cards a President (or Vice) gives back: the lowest, singles before breaking a set.
function botGive(hand, count) {
  const groups = groupsOf(hand);
  const size = new Map(groups.map((g) => [g.value, g.cards.length]));
  return [...hand].sort((a, b) => (size.get(valueOf(a)) === 1 ? 0 : 1) - (size.get(valueOf(b)) === 1 ? 0 : 1) || byValue(a, b)).slice(0, count);
}

class PresidentRoom extends BaseRoom {
  constructor(code, lang, onChange) {
    super(code, lang, onChange);
    this.resetGame();
  }

  get game() { return 'president'; }
  get maxSeats() { return MAX_SEATS; }
  defaultSettings() {
    return { rounds: 5, maxPlayers: MAX_SEATS, swaps: true, equalSkip: false, turnTime: 0 };
  }
  initPlayer(p) { p.hand = []; p.points = 0; p.title = null; }

  resetGame() {
    clearTimeout(this.timers.next);
    this.round = 0;
    this.seats = [];
    this.turn = null;
    this.pile = null;
    this.lastTrick = null;
    this.lastPlayBy = null;
    this.passed = new Set();
    this.finishOrder = [];
    this.lastOrder = null;
    this.swaps = [];
    this.results = null;
    this.log = [];
    this.moveNo = 0;
    this.gameWinnerId = null;
    for (const p of this.players.values()) this.initPlayer(p);
  }

  // ---------- lobby ----------
  addBot(by) {
    this.requireHost(by);
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('game_in_progress');
    return this.addPlayer(this.freeBotName(), { isBot: true });
  }

  removeBot(by, playerId) {
    this.requireHost(by);
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('game_in_progress');
    const p = this.players.get(playerId);
    if (!p || !(p.isBot || p.sim)) throw new GameError('not_allowed');
    this.removePlayer(playerId);
  }

  updateSettings(by, s) {
    this.requireHost(by);
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('game_in_progress');
    this.settings = {
      ...this.settings,
      rounds: clampInt(s.rounds, 1, 20, this.settings.rounds),
      maxPlayers: clampInt(s.maxPlayers, 3, MAX_SEATS, this.settings.maxPlayers),
      swaps: s.swaps === undefined ? this.settings.swaps : !!s.swaps,
      equalSkip: s.equalSkip === undefined ? this.settings.equalSkip : !!s.equalSkip,
      turnTime: TURN_TIMES.includes(Number(s.turnTime)) ? Number(s.turnTime) : this.settings.turnTime,
    };
    if (typeof s.lang === 'string' && ['en', 'fr'].includes(s.lang)) this.lang = s.lang;
    this.touch();
  }

  start(by) {
    this.recorded = false;
    this.requireHost(by);
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('game_in_progress');
    if (this.players.size < 3) throw new GameError('need_players');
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

  // ---------- rounds ----------
  pl(id) { return id ? this.players.get(id) : null; }
  cardsLeft(id) { return this.pl(id)?.hand.length || 0; }
  activeIds() { return this.seats.filter((id) => this.cardsLeft(id) > 0); }

  newRound() {
    clearTimeout(this.timers.next);
    this.round += 1;
    this.seats = [...this.order];
    const n = this.seats.length;
    const deck = shuffle(newDeck());
    for (const id of this.seats) { const p = this.pl(id); p.hand = []; }
    // Dealt one at a time, starting left of the dealer (who moves one seat each round).
    this.dealer = ((this.dealer ?? 0) + 1) % n;
    deck.forEach((c, i) => this.pl(this.seats[(this.dealer + 1 + i) % n]).hand.push(c));
    for (const id of this.seats) sortHand(this.pl(id).hand);
    this.finishOrder = [];
    this.passed = new Set();
    this.pile = null;
    this.lastTrick = null;
    this.lastPlayBy = null;
    this.results = null;
    this.log = [];
    this.moveNo += 1;
    // Titles come from last round, among the players still here.
    const prev = (this.lastOrder || []).filter((id) => this.seats.includes(id));
    this.swaps = [];
    if (this.settings.swaps && prev.length >= 3) {
      for (const { high, low, count } of swapPlan(prev)) {
        const lowP = this.pl(low);
        const taken = [...lowP.hand].sort(byValue).slice(-count);
        lowP.hand = lowP.hand.filter((c) => !taken.includes(c));
        this.pl(high).hand.push(...taken);
        sortHand(this.pl(high).hand);
        this.swaps.push({ high, low, count, taken, given: null });
      }
    }
    if (this.swaps.length) { this.phase = 'swapping'; this.touch(); } else this.startPlay();
  }

  // The President (and Vice) give cards back to the Asshole (and Vice).
  give(playerId, cards) {
    if (this.phase !== 'swapping') throw new GameError('wrong_phase');
    const swap = this.swaps.find((s) => s.high === playerId && !s.given);
    if (!swap) throw new GameError('not_allowed');
    const p = this.pl(playerId);
    if (!Array.isArray(cards) || cards.length !== swap.count || new Set(cards).size !== cards.length) throw new GameError('wrong_card_count');
    if (!cards.every((c) => p.hand.includes(c))) throw new GameError('card_not_in_hand');
    p.hand = p.hand.filter((c) => !cards.includes(c));
    const low = this.pl(swap.low);
    if (low) { low.hand.push(...cards); sortHand(low.hand); }
    swap.given = [...cards];
    this.moveNo += 1;
    if (this.swaps.every((s) => s.given)) this.startPlay();
    this.touch();
  }

  startPlay() {
    this.phase = 'playing';
    const prev = (this.lastOrder || []).filter((id) => this.seats.includes(id));
    const asshole = prev.length >= 2 ? prev[prev.length - 1] : null;
    const clubs = this.seats.find((id) => this.pl(id)?.hand.includes('3C'));
    let lead = asshole && this.cardsLeft(asshole) ? asshole : clubs;
    if (!lead || !this.cardsLeft(lead)) lead = this.activeIds()[0];
    this.turn = lead;
    this.pile = null;
    this.passed = new Set();
    this.moveNo += 1;
    this.touch();
  }

  play(playerId, cards) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId !== this.turn) throw new GameError('not_your_turn');
    const p = this.pl(playerId);
    const err = playError(cards, this.pile, this.settings.equalSkip);
    if (err) throw new GameError(err);
    if (!cards.every((c) => p.hand.includes(c))) throw new GameError('card_not_in_hand');
    const value = valueOf(cards[0]);
    const equal = !!this.pile && value === this.pile.value;
    p.hand = p.hand.filter((c) => !cards.includes(c));
    const sorted = [...cards].sort(byValue);
    this.pile = { count: cards.length, value, rank: RANKS[value], plays: [...(this.pile?.plays || []), { playerId, cards: sorted }] };
    this.lastPlayBy = playerId;
    this.moveNo += 1;
    this.addLog({ kind: 'play', playerId, cards: sorted });
    if (!p.hand.length) {
      this.finishOrder.push(playerId);
      this.addLog({ kind: 'out', playerId, place: this.finishOrder.length });
    }
    this.touch();
    if (this.activeIds().length <= 1) { this.finishRound(); return; }
    if (value === TOP) { this.endTrick(); return; } // nothing beats a 2
    if (equal) this.addLog({ kind: 'skip', playerId: this.nextActiveAfter(playerId) });
    this.advance(playerId, equal ? 1 : 0);
  }

  pass(playerId) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId !== this.turn) throw new GameError('not_your_turn');
    if (!this.pile) throw new GameError('must_lead');
    this.passed.add(playerId);
    this.moveNo += 1;
    this.addLog({ kind: 'pass', playerId });
    this.advance(playerId, 0);
    this.touch();
  }

  // The next player still holding cards after this seat (passed players too, when asked).
  nextActiveAfter(id, ignorePassed = false) {
    const n = this.seats.length;
    const start = this.seats.indexOf(id);
    for (let i = 1; i <= n; i++) {
      const next = this.seats[(start + i + n) % n];
      if (next !== id && this.cardsLeft(next) && (ignorePassed || !this.passed.has(next))) return next;
    }
    return null;
  }

  // Moves the turn on from this seat; back at the last player to play means everyone passed.
  advance(fromId, skip) {
    const n = this.seats.length;
    let i = this.seats.indexOf(fromId);
    for (let step = 0; step < n; step++) {
      i = (i + 1) % n;
      const id = this.seats[i];
      if (id === this.lastPlayBy) { this.endTrick(); return; }
      if (!this.cardsLeft(id) || this.passed.has(id)) continue;
      if (skip > 0) { skip -= 1; continue; }
      this.turn = id;
      return;
    }
    this.endTrick();
  }

  endTrick() {
    const by = this.lastPlayBy;
    const last = this.pile?.plays[this.pile.plays.length - 1] || null;
    this.lastTrick = last;
    const lead = this.cardsLeft(by) ? by : this.nextActiveAfter(by, true);
    this.passed = new Set();
    this.pile = null;
    this.lastPlayBy = null;
    this.moveNo += 1;
    if (!lead) { this.finishRound(); return; }
    this.turn = lead;
    this.addLog({ kind: 'trick', playerId: by, lead });
  }

  finishRound() {
    for (const id of this.activeIds()) this.finishOrder.push(id); // the one left holding cards
    const order = this.finishOrder.filter((id) => this.players.has(id));
    const titles = titlesFor(order.length);
    this.results = order.map((id, i) => {
      const p = this.pl(id);
      const gained = order.length - 1 - i;
      p.points += gained;
      p.title = titles[i];
      return { playerId: id, name: p.name, title: titles[i], gained, left: p.hand.length };
    });
    for (const p of this.players.values()) if (!order.includes(p.id)) p.title = null;
    this.lastOrder = order;
    this.turn = null;
    this.pile = null;
    this.moveNo += 1;
    if (this.round >= this.settings.rounds) {
      const last = new Map(order.map((id, i) => [id, i]));
      const best = [...this.players.values()].sort((a, b) => b.points - a.points || (last.get(a.id) ?? 99) - (last.get(b.id) ?? 99))[0];
      this.endGame(best?.id || null);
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

  addLog(entry) {
    this.log.push({ ...entry, n: this.moveNo });
    if (this.log.length > 30) this.log.splice(0, this.log.length - 30);
  }

  // ---------- leaving and dropping out ----------
  onPlayerLeft(p) {
    clearTimeout(this.timers[`bot-${p.id}`]);
    if (!this.inGame) return;
    if (this.players.size < 2) { this.endGame(null); return; }
    if (this.phase === 'swapping') {
      for (const s of this.swaps) if (!s.given && (s.high === p.id || s.low === p.id)) s.given = [];
      if (this.swaps.every((s) => s.given)) this.startPlay();
      return;
    }
    if (this.phase === 'playing') {
      // Their cards leave with them; their seat stays in this round's order so turns still work.
      const wasTurn = this.turn === p.id;
      if (this.activeIds().length <= 1) { this.finishRound(); return; }
      if (wasTurn) this.advance(p.id, 0); // (back at the last player to play still ends the trick)
    }
  }

  // Plays for someone who isn't there (a bot, a player who dropped out, or time ran out).
  autoMove(playerId) {
    const p = this.pl(playerId);
    if (this.phase !== 'playing' || this.turn !== playerId || !p) return;
    const owner = this.pile ? this.pile.plays[this.pile.plays.length - 1].playerId : null;
    const move = botMove(p.hand, this.pile, { equalSkip: this.settings.equalSkip, ownerLeft: owner ? this.cardsLeft(owner) : 13 });
    if (move.pass && this.pile) this.pass(playerId);
    else this.play(playerId, move.cards || [p.hand[0]]);
  }

  autoGive(playerId) {
    const swap = this.swaps.find((s) => s.high === playerId && !s.given);
    if (this.phase !== 'swapping' || !swap) return;
    this.give(playerId, botGive(this.pl(playerId).hand, swap.count));
  }

  // ---------- time limits and away players ----------
  // Called before every broadcast. Playing: a countdown per move when the room has a time limit,
  // or AWAY_MS for a player who dropped out on their turn. Swapping: the same for the givers.
  syncTurnTimer() {
    let key = null;
    let ms = 0;
    const human = (p) => p && !p.isBot && !p.sim;
    if (this.phase === 'playing' && this.turn) {
      const p = this.pl(this.turn);
      if (this.settings.turnTime) { key = `t:${this.moveNo}`; ms = this.settings.turnTime * 1000; } else if (human(p) && !p.connected) { key = `a:${this.moveNo}`; ms = AWAY_MS; }
    } else if (this.phase === 'swapping') {
      const away = this.swaps.filter((s) => !s.given && human(this.pl(s.high)) && !this.pl(s.high).connected).map((s) => s.high);
      if (this.settings.turnTime) { key = `ts:${this.round}`; ms = Math.max(30, this.settings.turnTime) * 1000; } else if (away.length) { key = `as:${this.round}:${away.join(',')}`; ms = AWAY_MS; }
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
      try { this.timeUp(); } catch (e) { console.error('President time limit:', e.message); }
      this.onChange(this);
    }, ms);
  }

  timeUp() {
    if (this.phase === 'playing') this.autoMove(this.turn);
    else if (this.phase === 'swapping') {
      for (const s of this.swaps.filter((x) => !x.given)) {
        const p = this.pl(s.high);
        if (this.settings.turnTime || (p && !p.connected)) this.autoGive(s.high);
      }
    }
  }

  // Bots (added in the lobby, or a dev's simulated players) play after a short pause.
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
    if (this.phase === 'playing' && bot(this.pl(this.turn))) {
      const id = this.turn;
      const move = this.moveNo;
      later(`bot-${id}`, this.pile ? 0 : 500, () => { if (this.moveNo === move) this.autoMove(id); });
    }
    if (this.phase === 'swapping') {
      for (const s of this.swaps) if (!s.given && bot(this.pl(s.high))) later(`bot-${s.high}`, 300, () => this.autoGive(s.high));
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
        czar: false, played: false, hand: p.hand.length, title: p.title,
      })),
    };
  }

  viewFor(playerId) {
    const me = this.players.get(playerId);
    const place = new Map(this.finishOrder.map((id, i) => [id, i + 1]));
    const awayEndsIn = this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null;
    let mySwap = null;
    if (me) {
      const s = this.swaps.find((x) => x.high === me.id || x.low === me.id);
      if (s) {
        const high = s.high === me.id;
        mySwap = { role: high ? 'high' : 'low', with: high ? s.low : s.high, count: s.count, taken: s.taken, given: s.given, done: !!s.given };
      }
    }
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
      pile: this.pile,
      lastTrick: this.lastTrick,
      moveNo: this.moveNo,
      log: this.log.slice(-12),
      finishOrder: this.finishOrder,
      results: this.results,
      swaps: this.phase === 'swapping' ? this.swaps.map((s) => ({ high: s.high, low: s.low, count: s.count, done: !!s.given })) : [],
      roundEndsIn: this.phase === 'roundEnd' ? Math.max(0, this.roundEndsAt - Date.now()) : null,
      nextIn: this.phase === 'roundEnd' ? this.nextIn() : null,
      turnEndsIn: !this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      awayEndsIn,
      gameWinnerId: this.gameWinnerId,
      winner: null,
      history: [],
      players: this.activePlayers().map((p) => ({
        id: p.id, name: p.name, connected: p.connected, isBot: !!p.isBot, sim: !!p.sim,
        score: p.points, cards: p.hand.length, title: p.title,
        place: place.get(p.id) || null, passed: this.passed.has(p.id), inRound: this.seats.includes(p.id),
      })),
      me: me ? { id: me.id, hand: [...me.hand], swap: mySwap } : null,
    };
  }
}

module.exports = { PresidentRoom, RANKS, SUITS, valueOf, cutCount, playError, botMove, botGive, swapPlan, titlesFor, newDeck };
