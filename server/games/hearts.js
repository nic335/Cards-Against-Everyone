// Hearts (Dame de pique): a trick-taking game for 3 to 6 players where points are bad. Every heart
// is worth 1 point and the queen of spades 13. Each hand starts with everyone passing 3 cards
// (left, right, across, then a hand with no passing; across is skipped with an odd number of
// players). The 2 of clubs leads the first trick; follow suit if you can. No points on the first
// trick (unless your hand holds nothing else), and hearts can't be led until one has been played
// (unless you hold only hearts). The highest card of the suit led takes the trick and leads the
// next one. Take all 26 points in one hand ("shooting the moon") and everyone else gets 26
// instead. When someone reaches the target score, the lowest score wins (ties share the win).
//
// ---------- Contract with the client (public/js/hearts.js) ----------
// Game id 'hearts'. Cards are strings: rank + suit, ranks 2-10 J Q K A, suits C D H S ('QS', '10H').
// 4 players use all 52 cards; the 2s and 3s of diamonds and spades go first for other counts
// (REMOVED), so everyone gets the same number of cards. The 2 of clubs always stays.
//
// Client -> server (each with an ack callback { ok, error? }):
//   hearts:pass { cards: [3 cards] }   while passing, once per hand
//   hearts:play { card }               on your turn, one of me.plays
//   hearts:addBot / hearts:removeBot { playerId }   host, lobby or game over
//   game:start, game:lobby, settings:update { maxPlayers 3-6, target, turnTime, lang }, room:game
//
// Server -> client: 'state' with viewFor(playerId):
//   { game: 'hearts', code, lang, phase: 'lobby' | 'passing' | 'playing' | 'handOver' | 'gameOver',
//     round (hand number), hostId, settings: { maxPlayers, target, turnTime, musicStyle, public },
//     seats: [playerId...] (clockwise), turn: playerId | null, moveNo (changes on every move),
//     passDir: 'left' | 'right' | 'across' | 'none', heartsBroken, trickNo (1-based),
//     trick: [{ by, card }] (the trick being played, in order), lastTrick: null | { n, cards: [{ by, card }],
//       winnerId, points } (the last finished trick), lastHand: null | { round, points: { id: n },
//       moonBy: id | null, totals: { id: n } } (set when a hand ends), nextIn: ms | null (handOver),
//     turnEndsIn, awayEndsIn, gameWinnerId, winners: [id...], results: null | [{ playerId, name, score }]
//       lowest first (game over),
//     players: [{ id, name, connected, isBot, sim, score (total points, lower is better), handPoints,
//       tricks, cards, passed }],
//     me: null | { id, hand: [card...] sorted, plays: [card...] (legal now, empty when not your turn),
//       passed: bool, passTo: playerId | null, passedCards: [card...], received: [card...] (this hand) } }
//
// Bots: added by the host (isBot) or the dev's sim players (botPass(), botPlay()). Settings:
// turnTime (seconds, 0 = off) plays or passes for you when time runs out; a player who dropped out
// is played for after HEARTS_AWAY_MS (20 s). A player who leaves mid-game is replaced by a bot
// holding their cards and score.
const crypto = require('crypto');
const { BaseRoom, GameError, shuffle, clampInt } = require('./base');

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['C', 'D', 'S', 'H'];
const rankOf = (c) => c.slice(0, -1);
const suitOf = (c) => c.slice(-1);
const value = (c) => RANKS.indexOf(rankOf(c));
const byCard = (a, b) => SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)) || value(a) - value(b);
const REMOVED = { 3: ['2D'], 4: [], 5: ['2D', '2S'], 6: ['2D', '2S', '3D', '3S'] };
const newDeck = (n) => RANKS.flatMap((r) => SUITS.map((s) => r + s)).filter((c) => !REMOVED[n].includes(c));
const pointsOf = (c) => (suitOf(c) === 'H' ? 1 : c === 'QS' ? 13 : 0);
const isPoint = (c) => pointsOf(c) > 0;
const passDirs = (n) => (n % 2 === 0 ? ['left', 'right', 'across', 'none'] : ['left', 'right', 'none']);

const MIN_PLAYERS = 3;
const MAX_SEATS = 6;
const TARGETS = [50, 75, 100, 150];
const TURN_TIMES = [0, 15, 20, 30, 45, 60];
const PASS_COUNT = 3;
const AWAY_MS = Number(process.env.HEARTS_AWAY_MS ?? 20000);
const HAND_PAUSE_MS = Number(process.env.HEARTS_PAUSE_MS ?? 7000);
const BOT_DELAYS = { fast: [120, 300], normal: [700, 1500], slow: [1800, 3500] };

// Which cards may be played: hand, trick so far, first trick of the hand?, hearts broken?
function legalPlays(hand, trick, first, broken) {
  if (!hand.length) return [];
  if (first && !trick.length) return hand.includes('2C') ? ['2C'] : [];
  if (!trick.length) {
    const nonHearts = hand.filter((c) => suitOf(c) !== 'H');
    return broken || !nonHearts.length ? [...hand] : nonHearts;
  }
  const lead = suitOf(trick[0].card);
  const follow = hand.filter((c) => suitOf(c) === lead);
  if (follow.length) return follow;
  if (first) {
    const clean = hand.filter((c) => !isPoint(c));
    if (clean.length) return clean;
    const hearts = hand.filter((c) => c !== 'QS');
    return hearts.length ? hearts : [...hand];
  }
  return [...hand];
}

// The index in the trick of the card that takes it.
function trickWinner(trick) {
  const lead = suitOf(trick[0].card);
  let best = 0;
  trick.forEach((t, i) => { if (suitOf(t.card) === lead && value(t.card) > value(trick[best].card)) best = i; });
  return best;
}

// The 3 cards a bot passes: the queen of spades and the high spades, then high hearts, then
// whatever is highest, keeping low spades that protect the queen.
function botPass(hand) {
  const spades = hand.filter((c) => suitOf(c) === 'S').length;
  const danger = (c) => {
    const v = value(c);
    if (c === 'QS') return 100;
    if (suitOf(c) === 'S' && v > 10) return spades >= 5 ? v : 90 + v; // A K of spades catch the queen
    if (suitOf(c) === 'S') return v - 20; // low spades are safe to keep
    if (suitOf(c) === 'H') return 40 + v;
    return v + 10;
  };
  return [...hand].sort((a, b) => danger(b) - danger(a)).slice(0, PASS_COUNT);
}

// A bot's card: duck under the winning card when it can, dump the queen and high hearts when it
// can't follow, and take a trick only when it costs nothing.
function botPlay(hand, trick, first, broken, nPlayers) {
  const legal = legalPlays(hand, trick, first, broken);
  if (legal.length <= 1) return legal[0];
  const low = (cs) => cs.reduce((a, b) => (value(b) < value(a) ? b : a));
  const high = (cs) => cs.reduce((a, b) => (value(b) > value(a) ? b : a));
  const qsOut = !hand.includes('QS');
  if (!trick.length) {
    // Lead low, preferring a suit other than hearts; don't lead high spades while the queen is out.
    const safe = legal.filter((c) => !(suitOf(c) === 'S' && value(c) >= 10) && c !== 'QS');
    const pool = safe.length ? safe : legal;
    const nonHearts = pool.filter((c) => suitOf(c) !== 'H');
    return low(nonHearts.length ? nonHearts : pool);
  }
  const lead = suitOf(trick[0].card);
  const following = suitOf(legal[0]) === lead;
  if (!following) {
    if (legal.includes('QS')) return 'QS';
    const hs = legal.filter((c) => suitOf(c) === 'H');
    if (hs.length) return high(hs);
    const spadesHigh = legal.filter((c) => suitOf(c) === 'S' && value(c) > 10);
    if (spadesHigh.length && !qsOut) return high(spadesHigh);
    return high(legal);
  }
  const best = trick[trickWinner(trick)].card;
  const pts = trick.reduce((n, t) => n + pointsOf(t.card), 0);
  const under = legal.filter((c) => value(c) < value(best));
  const last = trick.length === nPlayers - 1;
  if (first) return high(legal.filter((c) => c !== 'QS').length ? legal.filter((c) => c !== 'QS') : legal);
  // Last to play on a clean trick: take it with the highest card (not the queen).
  if (last && !pts) {
    const ok = legal.filter((c) => c !== 'QS');
    if (ok.length) return high(ok);
  }
  if (under.length) {
    if (lead === 'S' && under.includes('QS')) return 'QS'; // someone above took the queen's trick
    return high(under);
  }
  // Has to take it: as high as possible, but never the queen when there's a choice.
  const ok = legal.filter((c) => c !== 'QS');
  return high(ok.length ? ok : legal);
}

class HeartsRoom extends BaseRoom {
  constructor(code, lang, onChange) {
    super(code, lang, onChange);
    this.resetGame();
  }

  get game() { return 'hearts'; }
  get maxSeats() { return MAX_SEATS; }
  defaultSettings() { return { maxPlayers: 4, target: 100, turnTime: 0 }; }
  initPlayer(p) {
    p.hand = []; p.score = 0; p.handPoints = 0; p.tricks = 0;
    p.passed = null; p.received = [];
  }

  resetGame() {
    this.round = 0;
    this.seats = [];
    this.turn = null;
    this.trick = [];
    this.trickNo = 0;
    this.lastTrick = null;
    this.lastHand = null;
    this.heartsBroken = false;
    this.moveNo = 0;
    this.results = null;
    this.winners = [];
    this.gameWinnerId = null;
    this.nextAt = null;
    clearTimeout(this.timers.next);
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
    this.settings = {
      ...this.settings,
      maxPlayers: clampInt(s.maxPlayers, MIN_PLAYERS, MAX_SEATS, this.settings.maxPlayers),
      target: TARGETS.includes(Number(s.target)) ? Number(s.target) : this.settings.target,
      turnTime: TURN_TIMES.includes(Number(s.turnTime)) ? Number(s.turnTime) : this.settings.turnTime,
    };
    if (typeof s.lang === 'string' && ['en', 'fr'].includes(s.lang)) this.lang = s.lang;
    this.touch();
  }

  start(by) {
    this.requireHost(by);
    if (this.inGame) throw new GameError('game_in_progress');
    if (this.players.size < MIN_PLAYERS) throw new GameError('need_players');
    if (this.players.size > MAX_SEATS) throw new GameError('room_full');
    this.resetGame();
    this.recorded = false;
    this.seats = [...this.order];
    this.newHand();
    this.touch();
  }

  backToLobby(by) {
    this.requireHost(by);
    this.phase = 'lobby';
    this.resetGame();
    this.touch();
  }

  // ---------- a hand ----------
  pl(id) { return id ? this.players.get(id) : null; }
  get passDir() { return this.round ? passDirs(this.seats.length)[(this.round - 1) % passDirs(this.seats.length).length] : 'none'; }
  passTarget(id) {
    const n = this.seats.length;
    const i = this.seats.indexOf(id);
    const step = { left: 1, right: n - 1, across: n / 2 }[this.passDir];
    return step ? this.seats[(i + step) % n] : null;
  }

  newHand() {
    clearTimeout(this.timers.next);
    delete this.timers.next;
    this.nextAt = null;
    this.round += 1;
    this.trick = [];
    this.trickNo = 1;
    this.lastTrick = null;
    this.heartsBroken = false;
    this.turn = null;
    const deck = shuffle(newDeck(this.seats.length));
    const size = deck.length / this.seats.length;
    this.seats.forEach((id, i) => {
      const p = this.pl(id);
      p.hand = deck.slice(i * size, (i + 1) * size).sort(byCard);
      p.handPoints = 0; p.tricks = 0; p.passed = null; p.received = [];
    });
    this.moveNo += 1;
    if (this.passDir === 'none') this.beginPlay();
    else this.phase = 'passing';
  }

  pass(playerId, cards) {
    if (this.phase !== 'passing') throw new GameError('wrong_phase');
    const p = this.pl(playerId);
    if (!p || !this.seats.includes(playerId)) throw new GameError('not_allowed');
    if (p.passed) throw new GameError('already_passed');
    if (!Array.isArray(cards) || cards.length !== PASS_COUNT || new Set(cards).size !== PASS_COUNT || !cards.every((c) => p.hand.includes(c))) throw new GameError('invalid_cards');
    p.passed = [...cards];
    this.moveNo += 1;
    this.touch();
    if (this.seats.every((id) => this.pl(id).passed)) this.exchange();
  }

  exchange() {
    const gifts = this.seats.map((id) => [this.passTarget(id), this.pl(id).passed]);
    for (const id of this.seats) { const p = this.pl(id); p.hand = p.hand.filter((c) => !p.passed.includes(c)); }
    for (const [to, cards] of gifts) { const q = this.pl(to); q.hand.push(...cards); q.hand.sort(byCard); q.received = [...cards]; }
    this.beginPlay();
  }

  beginPlay() {
    this.phase = 'playing';
    this.turn = this.seats.find((id) => this.pl(id).hand.includes('2C'));
    this.moveNo += 1;
  }

  playsFor(id) {
    const p = this.pl(id);
    if (this.phase !== 'playing' || this.turn !== id || !p) return [];
    return legalPlays(p.hand, this.trick, this.trickNo === 1, this.heartsBroken);
  }

  play(playerId, card) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId !== this.turn) throw new GameError('not_your_turn');
    const p = this.pl(playerId);
    if (!p.hand.includes(card)) throw new GameError('card_not_in_hand');
    if (!this.playsFor(playerId).includes(card)) throw new GameError('illegal_card');
    p.hand = p.hand.filter((c) => c !== card);
    this.trick.push({ by: playerId, card });
    if (suitOf(card) === 'H') this.heartsBroken = true;
    this.moveNo += 1;
    this.touch();
    if (this.trick.length < this.seats.length) {
      this.turn = this.seats[(this.seats.indexOf(playerId) + 1) % this.seats.length];
      return;
    }
    const w = this.trick[trickWinner(this.trick)].by;
    const points = this.trick.reduce((n, t) => n + pointsOf(t.card), 0);
    const winner = this.pl(w);
    winner.handPoints += points;
    winner.tricks += 1;
    this.lastTrick = { n: this.trickNo, cards: this.trick, winnerId: w, points };
    this.trick = [];
    if (this.seats.every((id) => !this.pl(id).hand.length)) { this.endHand(); return; }
    this.trickNo += 1;
    this.turn = w;
  }

  endHand() {
    this.turn = null;
    const players = this.seats.map((id) => this.pl(id));
    const moon = players.find((p) => p.handPoints === 26);
    const points = {};
    for (const p of players) {
      points[p.id] = moon ? (p === moon ? 0 : 26) : p.handPoints;
      p.score += points[p.id];
    }
    this.lastHand = { round: this.round, points, moonBy: moon?.id || null, totals: Object.fromEntries(players.map((p) => [p.id, p.score])) };
    this.moveNo += 1;
    if (players.some((p) => p.score >= this.settings.target)) { this.finish(); return; }
    this.phase = 'handOver';
    this.nextAt = Date.now() + HAND_PAUSE_MS;
    this.timers.next = setTimeout(() => {
      delete this.timers.next;
      if (this.phase !== 'handOver') return;
      this.newHand();
      this.onChange(this);
    }, HAND_PAUSE_MS);
  }

  finish() {
    if (this.phase === 'gameOver') return;
    this.phase = 'gameOver';
    this.turn = null;
    this.nextAt = null;
    clearTimeout(this.timers.next);
    const players = this.activePlayers();
    const low = Math.min(...players.map((p) => p.score));
    this.winners = players.length ? players.filter((p) => p.score === low).map((p) => p.id) : [];
    this.gameWinnerId = this.winners[0] || null;
    this.results = [...players].sort((a, b) => a.score - b.score).map((p) => ({ playerId: p.id, name: p.name, score: p.score }));
    // Player stats (BaseRoom.recordGame, when that branch is in): lowest score wins.
    if (typeof this.recordGame === 'function') this.recordGame({ score: (p) => p.score, low: true, winners: this.winners });
    this.moveNo += 1;
    clearTimeout(this.timers.turn);
    delete this.timers.turn;
    this.turnKey = null;
  }

  // ---------- leaving ----------
  // Hearts needs every seat filled: a bot takes over the leaver's cards and score.
  onPlayerLeft(p) {
    clearTimeout(this.timers[`bot-${p.id}`]);
    if (!this.inGame || !this.seats.includes(p.id)) { this.seats = this.seats.filter((id) => id !== p.id); return; }
    const humans = [...this.players.values()].some((q) => !q.isBot && !q.sim);
    if (!humans) { this.finish(); return; }
    const b = this.addPlayer(this.freeBotName(), { isBot: true });
    for (const k of ['hand', 'score', 'handPoints', 'tricks', 'passed', 'received']) b[k] = p[k];
    this.seats = this.seats.map((id) => (id === p.id ? b.id : id));
    if (this.turn === p.id) this.turn = b.id;
    for (const t of this.trick) if (t.by === p.id) t.by = b.id;
    if (this.lastTrick) for (const t of this.lastTrick.cards) if (t.by === p.id) t.by = b.id;
    this.moveNo += 1;
  }

  // Plays or passes for someone who isn't there (a bot, a player who dropped out, or time ran out).
  autoMove(playerId) {
    const p = this.pl(playerId);
    if (!p) return;
    if (this.phase === 'passing' && !p.passed) this.pass(playerId, botPass(p.hand));
    else if (this.phase === 'playing' && this.turn === playerId) this.play(playerId, botPlay(p.hand, this.trick, this.trickNo === 1, this.heartsBroken, this.seats.length));
  }

  // ---------- time limits and away players ----------
  syncTurnTimer() {
    let key = null;
    let ms = 0;
    let who = [];
    const away = (p) => p && !p.isBot && !p.sim && !p.connected;
    if (this.phase === 'playing' && this.turn) {
      who = [this.turn];
      if (this.settings.turnTime) { key = `t:${this.moveNo}`; ms = this.settings.turnTime * 1000; } else if (away(this.pl(this.turn))) { key = `a:${this.moveNo}`; ms = AWAY_MS; }
    } else if (this.phase === 'passing') {
      const pending = this.seats.filter((id) => !this.pl(id).passed);
      if (this.settings.turnTime) { key = `tp:${this.round}`; ms = this.settings.turnTime * 1000; who = pending; } else {
        who = pending.filter((id) => away(this.pl(id)));
        if (who.length) { key = `ap:${this.round}:${who.join(',')}`; ms = AWAY_MS; }
      }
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
      for (const id of who) {
        try { this.autoMove(id); } catch (e) { console.error('Hearts time limit:', e.message); }
      }
      this.onChange(this);
    }, ms);
  }

  driveBots(onChange) {
    const humansOnline = [...this.players.values()].some((p) => p.connected && !p.isBot && !p.sim);
    if (!humansOnline) return;
    let ids = [];
    if (this.phase === 'passing') ids = this.seats.filter((id) => !this.pl(id).passed);
    else if (this.phase === 'playing' && this.turn) ids = [this.turn];
    const [min, max] = BOT_DELAYS[this.simSpeed] || BOT_DELAYS.normal;
    for (const id of ids) {
      const p = this.pl(id);
      if (!p || !(p.isBot || p.sim)) continue;
      const key = `bot-${id}`;
      if (this.timers[key]) continue;
      const move = this.moveNo;
      const phase = this.phase;
      // The first card of a trick waits a little longer, so everyone sees the last trick.
      const extra = phase === 'playing' && !this.trick.length && this.lastTrick ? min : 0;
      this.timers[key] = setTimeout(() => {
        delete this.timers[key];
        try { if (this.phase === phase && (phase === 'passing' || this.moveNo === move)) this.autoMove(id); } catch { /* the game moved on */ }
        onChange(this);
      }, min + extra + crypto.randomInt(max - min + 1));
    }
  }

  // ---------- views ----------
  adminSummary() {
    const nameOf = (id) => this.players.get(id)?.name || null;
    return {
      game: this.game, code: this.code, lang: this.lang, phase: this.phase, round: this.round,
      createdAt: this.createdAt, lastActive: this.lastActive,
      host: nameOf(this.hostId), czar: null, black: null, submissions: 0,
      turn: nameOf(this.turn), waitingFor: this.phase === 'passing' ? this.seats.filter((id) => !this.pl(id).passed).map(nameOf) : this.turn ? [nameOf(this.turn)] : [],
      winner: null, gameWinner: nameOf(this.gameWinnerId), screens: this.screens,
      settings: { ...this.settings, packs: [] }, decks: null, library: null,
      players: this.activePlayers().map((p) => ({
        name: p.name, score: p.score, connected: !!p.connected, bot: !!(p.isBot || p.sim), host: p.id === this.hostId,
        czar: false, played: !!p.passed, hand: p.hand.length, title: null,
      })),
    };
  }

  viewFor(playerId) {
    const me = this.players.get(playerId);
    const seated = me && this.seats.includes(playerId);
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
      moveNo: this.moveNo,
      passDir: this.passDir,
      heartsBroken: this.heartsBroken,
      trickNo: this.trickNo,
      trick: this.trick,
      lastTrick: this.lastTrick,
      lastHand: this.lastHand,
      nextIn: this.phase === 'handOver' && this.nextAt ? Math.max(0, this.nextAt - Date.now()) : null,
      turnEndsIn: !this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      awayEndsIn: this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      gameWinnerId: this.gameWinnerId,
      winners: this.winners,
      results: this.results,
      winner: null,
      history: [],
      players: this.activePlayers().map((p) => ({
        id: p.id, name: p.name, connected: p.connected, isBot: !!p.isBot, sim: !!p.sim,
        score: p.score, handPoints: p.handPoints, tricks: p.tricks, cards: p.hand.length, passed: !!p.passed,
      })),
      me: me ? {
        id: me.id, hand: [...me.hand], plays: this.playsFor(playerId),
        passed: !!me.passed, passTo: seated && this.phase === 'passing' ? this.passTarget(playerId) : null,
        passedCards: me.passed ? [...me.passed] : [], received: [...(me.received || [])],
      } : null,
    };
  }
}

module.exports = { HeartsRoom, RANKS, SUITS, REMOVED, newDeck, legalPlays, trickWinner, botPass, botPlay, pointsOf, passDirs };
