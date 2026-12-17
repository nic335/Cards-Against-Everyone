// Go Fish (Pêche / Va à la pêche): a standard 52-card deck, 2 to 6 players. Each player gets 7
// cards (5 with 4 or more players); the rest is the pond. On your turn you ask another player for
// a rank you already hold. If they have any, they hand them all over and you ask again. If not,
// "Go Fish!": you draw from the pond; drawing the rank you asked for lets you go again, anything
// else ends your turn. Four of a rank make a book, laid down at once. A player whose hand runs
// empty draws a card from the pond on their turn (with an empty pond they are out). The game ends
// when all 13 books are down; the most books wins (ties share the win).
//
// ---------- Contract with the client (public/js/gofish.js) ----------
// Game id 'gofish'. Cards are strings: rank + suit, ranks A 2 3 4 5 6 7 8 9 10 J Q K, suits C D H S
// ('10H', 'QS', 'AC').
//
// Client -> server (socket.io, each with an ack callback { ok, error? }):
//   fish:ask { targetId, rank }       on your turn; you must hold that rank, target must hold cards.
//                                     ack { ok, got: n, drew: bool } (got 0 = Go Fish)
//   fish:addBot / fish:removeBot { playerId }   host, lobby or game over
//   game:start, game:lobby, settings:update { maxPlayers 2-6, turnTime, lang }, room:game { game }
//   (shared with the other games)
//
// Server -> client: 'state' with viewFor(playerId):
//   { game: 'gofish', code, lang, phase: 'lobby' | 'playing' | 'gameOver', round, hostId,
//     settings: { maxPlayers, turnTime, musicStyle, public }, screens, simSpeed,
//     seats: [playerId...] (turn order), turn: playerId | null,
//     pond: number (cards left to draw),
//     moveNo: number (changes on every move),
//     lastAsk: null | { n, askerId, targetId, rank, got, fished, drewMatch, card?, again }
//        got = cards handed over (0 = Go Fish); fished = drew from the pond;
//        drewMatch = the drawn card was the asked rank (then card = that card, shown to all);
//        again = the asker plays again.
//     log: [{ n, kind, ... }] last 12, newest last; kinds:
//        ask   { playerId, targetId, rank, got }
//        fish  { playerId, match, card? }        (card only when match)
//        book  { playerId, rank }
//        draw  { playerId }                       (empty hand refilled from the pond)
//        out   { playerId }                       (no cards and the pond is empty)
//     turnEndsIn: ms | null (time limit), awayEndsIn: ms | null (current player dropped out),
//     gameWinnerId: playerId | null, winners: [playerId...] (all tied winners, at game over),
//     results: null | [{ playerId, name, books, ranks }] best first (game over),
//     players: [{ id, name, connected, isBot, sim, score (= books), cards, books: [rank...], out }],
//     me: null | { id, hand: [card...] sorted by rank, canAsk: [rank...] (ranks you hold),
//                  drew: card | null (what you drew from the pond on your last Go Fish, until the next move) } }
//
// Bots: added by the host (isBot) or the dev's sim players; they remember who asked for what.
// Settings: turnTime (seconds, 0 = off) asks for you when time runs out; a player who dropped out
// on their turn is played for after FISH_AWAY_MS (20 s).
const crypto = require('crypto');
const { BaseRoom, GameError, shuffle, clampInt } = require('./base');

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['C', 'D', 'H', 'S'];
const rankOf = (c) => c.slice(0, -1);
const byRank = (a, b) => RANKS.indexOf(rankOf(a)) - RANKS.indexOf(rankOf(b)) || SUITS.indexOf(a.slice(-1)) - SUITS.indexOf(b.slice(-1));
const newDeck = () => RANKS.flatMap((r) => SUITS.map((s) => r + s));
const handSize = (n) => (n <= 3 ? 7 : 5);

const MIN_PLAYERS = 2;
const MAX_SEATS = 6;
const TURN_TIMES = [0, 15, 20, 30, 45, 60];
const AWAY_MS = Number(process.env.FISH_AWAY_MS ?? 20000);
const BOT_DELAYS = { fast: [150, 400], normal: [900, 1900], slow: [2000, 4000] };

// What a bot asks for. mem.has: ranks each player is known to hold (they asked for them, or were
// seen getting them); mem.denied: ranks each player said they don't have (until they draw).
// hand: the bot's cards; others: players it may ask (id + card count).
function botAsk(hand, others, mem = {}) {
  const targets = others.filter((o) => o.cards > 0);
  if (!hand.length || !targets.length) return null;
  const count = new Map();
  for (const c of hand) count.set(rankOf(c), (count.get(rankOf(c)) || 0) + 1);
  const mine = [...count.keys()];
  // Someone is known to hold a rank we have: ask them, most cards first.
  const known = [];
  for (const o of targets) for (const r of mem.has?.get(o.id) || []) if (count.has(r)) known.push({ id: o.id, rank: r, n: count.get(r) });
  if (known.length) {
    known.sort((a, b) => b.n - a.n);
    return { targetId: known[0].id, rank: known[0].rank };
  }
  // Otherwise the rank we hold most of, from someone who hasn't just said no to it.
  const best = Math.max(...count.values());
  const ranks = shuffle(mine.filter((r) => count.get(r) === best)).concat(shuffle(mine.filter((r) => count.get(r) !== best)));
  for (const rank of ranks) {
    const open = targets.filter((o) => !mem.denied?.get(o.id)?.has(rank));
    if (open.length) {
      const most = Math.max(...open.map((o) => o.cards));
      const pick = shuffle(open.filter((o) => o.cards === most))[0];
      return { targetId: pick.id, rank };
    }
  }
  return { targetId: shuffle([...targets])[0].id, rank: ranks[0] };
}

class GoFishRoom extends BaseRoom {
  constructor(code, lang, onChange) {
    super(code, lang, onChange);
    this.resetGame();
  }

  get game() { return 'gofish'; }
  get maxSeats() { return MAX_SEATS; }
  defaultSettings() { return { maxPlayers: MAX_SEATS, turnTime: 0 }; }
  initPlayer(p) { p.hand = []; p.books = []; p.out = false; p.drew = null; }

  resetGame() {
    this.round = 0;
    this.seats = [];
    this.turn = null;
    this.pond = [];
    this.lastAsk = null;
    this.log = [];
    this.moveNo = 0;
    this.results = null;
    this.winners = [];
    this.gameWinnerId = null;
    this.lostBooks = 0;
    this.mem = { has: new Map(), denied: new Map() };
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
      turnTime: TURN_TIMES.includes(Number(s.turnTime)) ? Number(s.turnTime) : this.settings.turnTime,
    };
    if (typeof s.lang === 'string' && ['en', 'fr'].includes(s.lang)) this.lang = s.lang;
    this.touch();
  }

  start(by) {
    this.recorded = false;
    this.requireHost(by);
    if (this.inGame) throw new GameError('game_in_progress');
    if (this.players.size < MIN_PLAYERS) throw new GameError('need_players');
    if (this.players.size > MAX_SEATS) throw new GameError('room_full');
    this.resetGame();
    this.round = 1;
    this.phase = 'playing';
    this.seats = [...this.order];
    this.pond = shuffle(newDeck());
    const size = handSize(this.seats.length);
    for (let i = 0; i < size; i++) for (const id of this.seats) this.pl(id).hand.push(this.pond.pop());
    for (const id of this.seats) { const p = this.pl(id); p.hand.sort(byRank); this.takeBooks(p); }
    this.moveNo = 1;
    this.beginTurn(this.seats[crypto.randomInt(this.seats.length)]);
    this.touch();
  }

  backToLobby(by) {
    this.requireHost(by);
    this.phase = 'lobby';
    this.resetGame();
    this.touch();
  }

  // ---------- play ----------
  pl(id) { return id ? this.players.get(id) : null; }
  booksDown() { return [...this.players.values()].reduce((n, p) => n + p.books.length, 0) + (this.lostBooks || 0); }
  memSet(map, id) { if (!map.has(id)) map.set(id, new Set()); return map.get(id); }

  // Lays down every four of a kind in this hand.
  takeBooks(p) {
    const count = new Map();
    for (const c of p.hand) count.set(rankOf(c), (count.get(rankOf(c)) || 0) + 1);
    for (const [rank, n] of count) {
      if (n < 4) continue;
      p.hand = p.hand.filter((c) => rankOf(c) !== rank);
      p.books.push(rank);
      this.memSet(this.mem.has, p.id).delete(rank);
      this.addLog({ kind: 'book', playerId: p.id, rank });
    }
  }

  draw(p) {
    const card = this.pond.pop();
    if (!card) return null;
    p.hand.push(card);
    p.hand.sort(byRank);
    this.mem.denied.delete(p.id);
    return card;
  }

  // Gives the turn to this player, or the next one who can play. An empty hand draws a card
  // from the pond first; with an empty pond that player is out.
  beginTurn(id) {
    if (this.booksDown() >= RANKS.length || this.phase !== 'playing') { this.finish(); return; }
    const n = this.seats.length;
    let i = Math.max(0, this.seats.indexOf(id));
    for (let step = 0; step < n; step++, i = (i + 1) % n) {
      const p = this.pl(this.seats[i]);
      if (!p || p.out) continue;
      if (!p.hand.length) {
        if (this.draw(p)) this.addLog({ kind: 'draw', playerId: p.id });
        else { p.out = true; this.addLog({ kind: 'out', playerId: p.id }); continue; }
      }
      // Nobody else to ask: fish instead (or, with an empty pond, nothing left to do).
      if (!this.targetsFor(p.id).length) {
        if (!this.pond.length) continue;
        this.draw(p);
        this.addLog({ kind: 'fish', playerId: p.id, match: false });
        this.takeBooks(p);
        if (this.booksDown() >= RANKS.length) { this.finish(); return; }
        continue;
      }
      this.turn = p.id;
      return;
    }
    this.finish();
  }

  targetsFor(id) {
    return this.seats.filter((x) => x !== id && this.pl(x) && this.pl(x).hand.length > 0);
  }

  nextAfter(id) {
    const i = this.seats.indexOf(id);
    return this.seats[(i + 1) % this.seats.length];
  }

  ask(playerId, targetId, rank) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId !== this.turn) throw new GameError('not_your_turn');
    const p = this.pl(playerId);
    const t = this.pl(targetId);
    if (!RANKS.includes(rank)) throw new GameError('invalid');
    if (!p.hand.some((c) => rankOf(c) === rank)) throw new GameError('rank_not_in_hand');
    if (!t || targetId === playerId || !this.seats.includes(targetId)) throw new GameError('invalid_target');
    if (!t.hand.length) throw new GameError('target_empty');
    for (const q of this.players.values()) q.drew = null;
    this.moveNo += 1;
    const given = t.hand.filter((c) => rankOf(c) === rank);
    const ask = { n: this.moveNo, askerId: playerId, targetId, rank, got: given.length, fished: false, drewMatch: false, again: false };
    this.memSet(this.mem.has, playerId).add(rank);
    let again;
    if (given.length) {
      t.hand = t.hand.filter((c) => rankOf(c) !== rank);
      p.hand.push(...given);
      p.hand.sort(byRank);
      this.memSet(this.mem.has, targetId).delete(rank);
      this.addLog({ kind: 'ask', playerId, targetId, rank, got: given.length });
      again = true;
    } else {
      this.memSet(this.mem.denied, targetId).add(rank);
      this.memSet(this.mem.has, targetId).delete(rank);
      this.addLog({ kind: 'ask', playerId, targetId, rank, got: 0 });
      const card = this.draw(p);
      if (card) {
        ask.fished = true;
        ask.drewMatch = rankOf(card) === rank;
        p.drew = card;
        if (ask.drewMatch) ask.card = card;
        this.addLog({ kind: 'fish', playerId, match: ask.drewMatch, ...(ask.drewMatch ? { card } : {}) });
      }
      again = ask.drewMatch;
    }
    this.takeBooks(p);
    ask.again = again;
    this.lastAsk = ask;
    this.touch();
    this.beginTurn(again ? playerId : this.nextAfter(playerId));
    return { got: ask.got, drew: ask.fished };
  }

  finish() {
    if (this.phase === 'gameOver') return;
    this.phase = 'gameOver';
    this.turn = null;
    const players = this.activePlayers();
    const most = Math.max(0, ...players.map((p) => p.books.length));
    this.winners = most ? players.filter((p) => p.books.length === most).map((p) => p.id) : [];
    this.gameWinnerId = this.winners[0] || null;
    this.recordGame({ score: (p) => p.books.length, winners: this.winners });
    this.results = [...players].sort((a, b) => b.books.length - a.books.length)
      .map((p) => ({ playerId: p.id, name: p.name, books: p.books.length, ranks: [...p.books] }));
    this.moveNo += 1;
    clearTimeout(this.timers.turn);
    delete this.timers.turn;
    this.turnKey = null;
  }

  addLog(entry) {
    this.log.push({ ...entry, n: this.moveNo });
    if (this.log.length > 30) this.log.splice(0, this.log.length - 30);
  }

  // ---------- leaving ----------
  onPlayerLeft(p) {
    clearTimeout(this.timers[`bot-${p.id}`]);
    this.mem.has.delete(p.id);
    this.mem.denied.delete(p.id);
    if (!this.inGame) return;
    // Their cards go back into the pond; their books leave with them (counted so the game still ends).
    this.lostBooks = (this.lostBooks || 0) + p.books.length;
    this.pond.push(...p.hand);
    shuffle(this.pond);
    const wasTurn = this.turn === p.id;
    const i = this.seats.indexOf(p.id);
    this.seats = this.seats.filter((id) => id !== p.id);
    if (this.players.size < MIN_PLAYERS) { this.finish(); return; }
    this.moveNo += 1;
    if (wasTurn) this.beginTurn(this.seats[i % this.seats.length]);
  }

  // Asks for someone who isn't there (a bot, a player who dropped out, or time ran out).
  autoMove(playerId) {
    const p = this.pl(playerId);
    if (this.phase !== 'playing' || this.turn !== playerId || !p) return;
    const others = this.targetsFor(playerId).map((id) => ({ id, cards: this.pl(id).hand.length }));
    const move = botAsk(p.hand, others, this.mem);
    if (move) this.ask(playerId, move.targetId, move.rank);
  }

  // ---------- time limits and away players ----------
  syncTurnTimer() {
    let key = null;
    let ms = 0;
    if (this.phase === 'playing' && this.turn) {
      const p = this.pl(this.turn);
      if (this.settings.turnTime) { key = `t:${this.moveNo}`; ms = this.settings.turnTime * 1000; } else if (p && !p.isBot && !p.sim && !p.connected) { key = `a:${this.moveNo}`; ms = AWAY_MS; }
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
      try { this.autoMove(this.turn); } catch (e) { console.error('Go Fish time limit:', e.message); }
      this.onChange(this);
    }, ms);
  }

  driveBots(onChange) {
    const humansOnline = [...this.players.values()].some((p) => p.connected && !p.isBot && !p.sim);
    if (!humansOnline || this.phase !== 'playing') return;
    const p = this.pl(this.turn);
    if (!p || !(p.isBot || p.sim)) return;
    const key = `bot-${p.id}`;
    if (this.timers[key]) return;
    const [min, max] = BOT_DELAYS[this.simSpeed] || BOT_DELAYS.normal;
    const move = this.moveNo;
    const id = p.id;
    this.timers[key] = setTimeout(() => {
      delete this.timers[key];
      try { if (this.moveNo === move) this.autoMove(id); } catch { /* the game moved on */ }
      onChange(this);
    }, min + crypto.randomInt(max - min + 1));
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
        name: p.name, score: p.books.length, connected: !!p.connected, bot: !!(p.isBot || p.sim), host: p.id === this.hostId,
        czar: false, played: false, hand: p.hand.length, title: null,
      })),
    };
  }

  viewFor(playerId) {
    const me = this.players.get(playerId);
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
      pond: this.pond.length,
      moveNo: this.moveNo,
      lastAsk: this.lastAsk,
      log: this.log.slice(-12),
      turnEndsIn: !this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      awayEndsIn: this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      gameWinnerId: this.gameWinnerId,
      winners: this.winners,
      results: this.results,
      winner: null,
      history: [],
      players: this.activePlayers().map((p) => ({
        id: p.id, name: p.name, connected: p.connected, isBot: !!p.isBot, sim: !!p.sim,
        score: p.books.length, cards: p.hand.length, books: [...p.books], out: !!p.out,
      })),
      me: me ? { id: me.id, hand: [...me.hand], canAsk: [...new Set(me.hand.map(rankOf))], drew: me.drew || null } : null,
    };
  }
}

module.exports = { GoFishRoom, RANKS, SUITS, rankOf, newDeck, handSize, botAsk };
