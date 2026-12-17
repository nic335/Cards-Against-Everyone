// Cheat (also called BS or I Doubt It; Menteur in French): 3 to 10 players, the whole 52-card deck
// dealt out. Players take turns laying 1 to 4 cards face down on the pile and saying what they are:
// the rank must be the next one in order (A, 2, 3 ... K, then A again), or with settings.claim
// 'near' the same rank as the last claim or one up or down. Lying is allowed. After every play there
// is a short window (settings.callTime) when the next player has to wait and anyone else may call
// "Cheat!"; calls stay open after it until the next play. The cards are turned over, and if any of
// them isn't the rank claimed the liar takes the whole pile, otherwise the caller does. The first
// player to run out of cards wins, once their last play has stood (nobody called, or a call proved
// them honest).
//
// ---------- Contract with the client (public/js/cheat.js) ----------
// Game id 'cheat'. Cards are strings: rank + suit ('10H', 'QS', 'AC'), ranks A 2 ... 10 J Q K.
//
// Client -> server (socket.io, each with an ack callback { ok, error? }):
//   cheat:play { cards, rank }   on your turn (stage 'play'); 1-4 cards from your hand; rank must be in `need`
//   cheat:call                   from a play until the next one (not during 'reveal'), anyone but its player
//   cheat:pass                   stage 'call': "I believe it" (the window closes once everyone passed)
//   cheat:addBot / cheat:removeBot { playerId }   host, lobby or game over
//   game:start, game:lobby, settings:update { maxPlayers 3-10, claim 'next'|'near', callTime 2|3|5|8 s, turnTime, lang }
//
// Server -> client: 'state' with viewFor(playerId):
//   { game: 'cheat', code, lang, phase: 'lobby' | 'playing' | 'gameOver', round, hostId, settings, screens, simSpeed,
//     seats: [playerId...], turn: playerId | null (who plays next; also during 'call' and 'reveal'),
//     stage: 'play' | 'call' | 'reveal' | null,
//     need: [rank...] (ranks the next play may claim), pile: number (cards on the pile),
//     moveNo: number (changes on every move),
//     lastPlay: null | { n, playerId, count, rank }          the play on top of the pile
//     callEndsIn: ms | null (stage 'call'), passed: [playerId...] (said they believe it),
//     reveal: null | { n, callerId, playerId, rank, cards, lie, takerId, count }   the last call, until the next play
//     log: [{ n, kind, ... }] last 12, newest last; kinds:
//        play   { playerId, count, rank }
//        call   { playerId (caller), targetId, rank, lie, takerId, count (pile size taken) }
//        out    { playerId }   (played their last cards and it stood: the winner)
//     turnEndsIn: ms | null, awayEndsIn: ms | null,
//     gameWinnerId, winners: [playerId], results: null | [{ playerId, name, cards, lies, caught, calls, goodCalls }] best first,
//     players: [{ id, name, connected, isBot, sim, cards, score, caught, calls, goodCalls, lies (null until game over) }],
//     me: null | { id, hand: [card...] sorted, canPlay: bool, canCall: bool } }
//
// Bots (isBot, added by the host) and the dev's sim players bluff when they must (and now and then
// when they needn't) and call when the claim looks unlikely from their own hand.
const crypto = require('crypto');
const { BaseRoom, GameError, shuffle, clampInt } = require('./base');

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['C', 'D', 'H', 'S'];
const rankOf = (c) => c.slice(0, -1);
const byRank = (a, b) => RANKS.indexOf(rankOf(a)) - RANKS.indexOf(rankOf(b)) || SUITS.indexOf(a.slice(-1)) - SUITS.indexOf(b.slice(-1));
const newDeck = () => RANKS.flatMap((r) => SUITS.map((s) => r + s));
const step = (r, d) => RANKS[(RANKS.indexOf(r) + d + RANKS.length) % RANKS.length];

const MIN_PLAYERS = 3;
const MAX_SEATS = 10;
const TURN_TIMES = [0, 15, 20, 30, 45, 60];
const CALL_TIMES = [2, 3, 5, 8];
const CLAIMS = ['next', 'near'];
const AWAY_MS = Number(process.env.CHEAT_AWAY_MS ?? 20000);
const BOT_DELAYS = { fast: [150, 400], normal: [1000, 2200], slow: [2200, 4200] };
const callMs = (s) => (process.env.CHEAT_CALL_MS != null ? Number(process.env.CHEAT_CALL_MS) : s.callTime * 1000);
const revealMs = () => Number(process.env.CHEAT_REVEAL_MS ?? 3200);
const rnd = () => crypto.randomInt(1000000) / 1000000;

// The ranks a play may claim after `last` (null = the first play of the game).
function needAfter(last, claim) {
  if (!last) return claim === 'near' ? [...RANKS] : ['A'];
  return claim === 'near' ? [step(last, -1), last, step(last, 1)] : [step(last, 1)];
}

// What a bot lays down: { cards, rank }. hand: its cards; need: ranks it may claim; upcoming: the
// ranks it will probably have to claim on its next turns (cards worth keeping).
function botPlay(hand, need, upcoming = []) {
  const count = (r) => hand.filter((c) => rankOf(c) === r).length;
  const honest = need.filter((r) => count(r)).sort((a, b) => count(b) - count(a));
  // Cards worth losing in a lie: ranks it won't need soon, fewest of a kind first.
  const spare = [...hand].sort((a, b) => (upcoming.includes(rankOf(a)) - upcoming.includes(rankOf(b))) || count(rankOf(a)) - count(rankOf(b)) || rnd() - 0.5);
  if (honest.length) {
    const rank = honest[0];
    const cards = hand.filter((c) => rankOf(c) === rank);
    // Now and then a sneaky extra card slips in.
    const extra = spare.find((c) => rankOf(c) !== rank);
    if (extra && cards.length < 4 && hand.length > cards.length + 2 && rnd() < 0.25) cards.push(extra);
    return { cards, rank };
  }
  const rank = need[crypto.randomInt(need.length)];
  const n = Math.min(hand.length, rnd() < 0.3 ? 2 : 1);
  return { cards: spare.slice(0, n), rank };
}

// Whether a bot calls Cheat on `count` cards claimed as `rank`. held: how many of that rank it holds;
// left: cards the player has left after the play; pile: cards on the pile (the price of being wrong).
function botCalls({ count, held, left, pile }) {
  if (count + held > 4) return true; // there aren't that many
  let p = 0.04 + 0.1 * (count - 1) + 0.12 * held;
  if (left === 0) p += 0.55; // they'd win: worth a shot
  else if (left <= 2) p += 0.15;
  if (pile > 12) p -= 0.06;
  return rnd() < Math.max(0.02, Math.min(0.9, p));
}

class CheatRoom extends BaseRoom {
  constructor(code, lang, onChange) {
    super(code, lang, onChange);
    this.resetGame();
  }

  get game() { return 'cheat'; }
  get maxSeats() { return MAX_SEATS; }
  defaultSettings() { return { maxPlayers: 8, claim: 'next', callTime: 3, turnTime: 0 }; }
  initPlayer(p) { p.hand = []; p.lies = 0; p.caught = 0; p.calls = 0; p.goodCalls = 0; }

  resetGame() {
    this.round = 0;
    this.seats = [];
    this.turn = null;
    this.stage = null;
    this.pile = []; // [{ by, cards }] oldest first
    this.lastClaim = null;
    this.lastPlay = null;
    this.passed = new Set();
    this.reveal = null;
    this.log = [];
    this.moveNo = 0;
    this.results = null;
    this.winners = [];
    this.gameWinnerId = null;
    this.callEndsAt = null;
    for (const k of ['window', 'reveal']) { clearTimeout(this.timers?.[k]); if (this.timers) delete this.timers[k]; }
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
      claim: CLAIMS.includes(s.claim) ? s.claim : this.settings.claim,
      callTime: CALL_TIMES.includes(Number(s.callTime)) ? Number(s.callTime) : this.settings.callTime,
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
    this.round = 1;
    this.recorded = false;
    this.phase = 'playing';
    this.seats = [...this.order];
    const deck = shuffle(newDeck());
    const first = crypto.randomInt(this.seats.length);
    deck.forEach((c, i) => this.pl(this.seats[(first + i) % this.seats.length]).hand.push(c));
    for (const id of this.seats) this.pl(id).hand.sort(byRank);
    this.moveNo = 1;
    this.turn = this.seats[first];
    this.stage = 'play';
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
  need() { return needAfter(this.lastClaim, this.settings.claim); }
  pileCount() { return this.pile.reduce((n, x) => n + x.cards.length, 0); }
  nextAfter(id) {
    const i = this.seats.indexOf(id);
    return this.seats[(i + 1) % this.seats.length];
  }
  // Everyone who may call on the play on top: seated, not its player, and there (bots count).
  callers() {
    const by = this.lastPlay?.playerId;
    return this.seats.filter((id) => id !== by && this.pl(id) && (this.pl(id).connected || this.pl(id).isBot || this.pl(id).sim));
  }

  play(playerId, cards, rank) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId !== this.turn || this.stage !== 'play') throw new GameError('not_your_turn');
    const p = this.pl(playerId);
    if (!Array.isArray(cards) || cards.length < 1 || cards.length > 4 || new Set(cards).size !== cards.length) throw new GameError('invalid');
    if (!cards.every((c) => p.hand.includes(c))) throw new GameError('not_in_hand');
    if (!this.need().includes(rank)) throw new GameError('wrong_rank');
    p.hand = p.hand.filter((c) => !cards.includes(c));
    this.pile.push({ by: playerId, cards: [...cards] });
    this.moveNo += 1;
    this.lastClaim = rank;
    this.lastPlay = { n: this.moveNo, playerId, count: cards.length, rank };
    this.reveal = null;
    this.addLog({ kind: 'play', playerId, count: cards.length, rank });
    this.turn = this.nextAfter(playerId);
    this.openWindow();
    this.touch();
    return { count: cards.length };
  }

  openWindow() {
    this.stage = 'call';
    this.passed = new Set();
    const ms = callMs(this.settings);
    this.callEndsAt = Date.now() + ms;
    clearTimeout(this.timers.window);
    const n = this.moveNo;
    this.timers.window = setTimeout(() => {
      delete this.timers.window;
      if (this.moveNo !== n || this.stage !== 'call') return;
      this.closeWindow();
      this.onChange(this);
    }, ms);
  }

  pass(playerId) {
    if (this.phase !== 'playing' || this.stage !== 'call') throw new GameError('wrong_phase');
    if (!this.callers().includes(playerId)) throw new GameError('not_allowed');
    this.passed.add(playerId);
    if (this.callers().every((id) => this.passed.has(id))) this.closeWindow();
    else this.touch();
  }

  // Nobody called: the play stands. A player who just laid down their last cards wins.
  closeWindow() {
    if (this.stage !== 'call') return;
    clearTimeout(this.timers.window);
    delete this.timers.window;
    this.callEndsAt = null;
    const by = this.pl(this.lastPlay?.playerId);
    this.moveNo += 1;
    if (by && !by.hand.length) { this.addLog({ kind: 'out', playerId: by.id }); this.finish(by.id); return; }
    this.stage = 'play';
    this.touch();
  }

  // Whether the play on top can still be called: from the moment it lands until the next play.
  get callable() { return this.phase === 'playing' && !!this.lastPlay && !this.reveal && (this.stage === 'call' || this.stage === 'play'); }

  call(callerId) {
    if (!this.callable) throw new GameError('wrong_phase');
    if (!this.seats.includes(callerId) || callerId === this.lastPlay?.playerId) throw new GameError('not_allowed');
    clearTimeout(this.timers.window);
    delete this.timers.window;
    this.callEndsAt = null;
    const top = this.pile[this.pile.length - 1];
    const { playerId, rank } = this.lastPlay;
    const lie = top.cards.some((c) => rankOf(c) !== rank);
    const takerId = lie ? playerId : callerId;
    const taken = this.pile.flatMap((x) => x.cards);
    const taker = this.pl(takerId);
    taker.hand.push(...taken);
    taker.hand.sort(byRank);
    this.pile = [];
    const caller = this.pl(callerId);
    const liar = this.pl(playerId);
    caller.calls += 1;
    if (lie) { caller.goodCalls += 1; liar.caught += 1; }
    this.moveNo += 1;
    this.reveal = { n: this.moveNo, callerId, playerId, rank, cards: [...top.cards], lie, takerId, count: taken.length };
    this.addLog({ kind: 'call', playerId: callerId, targetId: playerId, rank, lie, takerId, count: taken.length });
    // The cards stay face up for a moment before the next play.
    this.stage = 'reveal';
    clearTimeout(this.timers.reveal);
    const n = this.moveNo;
    const done = () => {
      delete this.timers.reveal;
      if (this.moveNo !== n || this.stage !== 'reveal') return;
      this.endReveal();
      this.onChange(this);
    };
    this.timers.reveal = setTimeout(done, revealMs());
    this.touch();
    return { lie, takerId };
  }

  endReveal() {
    if (this.stage !== 'reveal') return;
    clearTimeout(this.timers.reveal);
    delete this.timers.reveal;
    const by = this.pl(this.lastPlay?.playerId);
    this.moveNo += 1;
    // An honest last play that was called: it stood, so its player wins.
    if (by && !by.hand.length && this.reveal && !this.reveal.lie) { this.addLog({ kind: 'out', playerId: by.id }); this.finish(by.id); return; }
    this.stage = 'play';
    this.touch();
  }

  finish(winnerId) {
    if (this.phase === 'gameOver') return;
    this.phase = 'gameOver';
    this.turn = null;
    this.stage = null;
    for (const k of ['window', 'reveal', 'turn']) { clearTimeout(this.timers[k]); delete this.timers[k]; }
    this.turnKey = null;
    this.callEndsAt = null;
    const players = this.activePlayers();
    this.gameWinnerId = winnerId && this.players.has(winnerId) ? winnerId : null;
    this.winners = this.gameWinnerId ? [this.gameWinnerId] : [];
    // Player stats (when the stats hook is there): fewest cards left is best.
    this.recordGame?.({ score: (p) => p.hand.length, low: true, winners: this.winners, extra: { lies: Object.fromEntries(players.map((p) => [p.name, p.lies])) } });
    this.results = [...players].sort((a, b) => (b.id === this.gameWinnerId) - (a.id === this.gameWinnerId) || a.hand.length - b.hand.length)
      .map((p) => ({ playerId: p.id, name: p.name, cards: p.hand.length, lies: p.lies, caught: p.caught, calls: p.calls, goodCalls: p.goodCalls }));
    this.moveNo += 1;
  }

  addLog(entry) {
    if (entry.kind === 'play') {
      const top = this.pile[this.pile.length - 1];
      if (top && top.cards.some((c) => rankOf(c) !== entry.rank)) this.pl(entry.playerId).lies += 1;
    }
    this.log.push({ ...entry, n: this.moveNo });
    if (this.log.length > 30) this.log.splice(0, this.log.length - 30);
  }

  // ---------- leaving ----------
  onPlayerLeft(p) {
    clearTimeout(this.timers[`bot-${p.id}`]);
    if (!this.inGame) return;
    // Their cards go to the bottom of the pile, unseen.
    if (p.hand.length) this.pile.unshift({ by: null, cards: [...p.hand] });
    const wasTurn = this.turn === p.id;
    const next = this.nextAfter(p.id);
    const wasTop = this.lastPlay?.playerId === p.id;
    this.seats = this.seats.filter((id) => id !== p.id);
    if (this.seats.length < 2) { this.finish(this.seats[0]); return; }
    this.moveNo += 1;
    if (wasTurn) this.turn = next;
    if (this.stage === 'call') {
      if (wasTop) this.closeWindow(); // nobody left to catch
      else if (this.callers().every((id) => this.passed.has(id))) this.closeWindow();
    }
  }

  setConnected(playerId, connected) {
    super.setConnected(playerId, connected);
    // Someone dropping out shouldn't hold the call window open.
    if (!connected && this.stage === 'call' && this.callers().length && this.callers().every((id) => this.passed.has(id))) this.closeWindow();
  }

  // Plays for someone who isn't there (a bot, a player who dropped out, or time ran out).
  upcoming(id) {
    // The ranks this player will likely have to claim on their next two turns.
    const n = this.seats.length;
    if (this.settings.claim === 'near' || !this.lastClaim) return [];
    const gap = (this.seats.indexOf(id) - this.seats.indexOf(this.turn) + n) % n;
    return [step(this.lastClaim, 1 + gap + n), step(this.lastClaim, 1 + gap + 2 * n)];
  }

  autoMove(playerId) {
    const p = this.pl(playerId);
    if (this.phase !== 'playing' || this.turn !== playerId || this.stage !== 'play' || !p) return;
    const move = botPlay(p.hand, this.need(), this.upcoming(playerId));
    this.play(playerId, move.cards, move.rank);
  }

  botCallDecision(id) {
    const p = this.pl(id);
    const lp = this.lastPlay;
    if (!p || !lp) return false;
    return botCalls({ count: lp.count, held: p.hand.filter((c) => rankOf(c) === lp.rank).length, left: this.pl(lp.playerId)?.hand.length ?? 1, pile: this.pileCount() });
  }

  // ---------- time limits and away players ----------
  syncTurnTimer() {
    let key = null;
    let ms = 0;
    if (this.phase === 'playing' && this.turn && this.stage === 'play') {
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
      try { this.autoMove(this.turn); } catch (e) { console.error('Cheat time limit:', e.message); }
      this.onChange(this);
    }, ms);
  }

  driveBots(onChange) {
    const humansOnline = [...this.players.values()].some((p) => p.connected && !p.isBot && !p.sim);
    if (!humansOnline || this.phase !== 'playing') return;
    const [min, max] = BOT_DELAYS[this.simSpeed] || BOT_DELAYS.normal;
    const move = this.moveNo;
    if (this.stage === 'play') {
      const p = this.pl(this.turn);
      if (!p || !(p.isBot || p.sim)) return;
      const key = `bot-${p.id}`;
      if (this.timers[key]) return;
      const id = p.id;
      this.timers[key] = setTimeout(() => {
        delete this.timers[key];
        try { if (this.moveNo === move) this.autoMove(id); } catch { /* the game moved on */ }
        onChange(this);
      }, min + crypto.randomInt(max - min + 1));
      return;
    }
    if (this.stage !== 'call') return;
    // Each bot makes up its mind once per play: call (after a moment, for the drama) or believe it.
    const window = Math.max(50, (this.callEndsAt || Date.now()) - Date.now());
    for (const id of this.callers()) {
      const p = this.pl(id);
      if (!(p.isBot || p.sim) || this.passed.has(id)) continue;
      const key = `bot-${id}`;
      if (this.timers[key]) continue;
      const calls = this.botCallDecision(id);
      const wait = Math.min(window * 0.8, min * 0.6 + crypto.randomInt(Math.max(1, max - min)));
      this.timers[key] = setTimeout(() => {
        delete this.timers[key];
        try {
          if (this.moveNo === move && this.stage === 'call') { if (calls) this.call(id); else this.pass(id); }
        } catch { /* the game moved on */ }
        onChange(this);
      }, wait);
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
        name: p.name, score: p.hand.length, connected: !!p.connected, bot: !!(p.isBot || p.sim), host: p.id === this.hostId,
        czar: false, played: false, hand: p.hand.length, title: null,
      })),
    };
  }

  viewFor(playerId) {
    const me = this.players.get(playerId);
    const playing = this.phase === 'playing';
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
      stage: this.stage,
      need: playing ? this.need() : [],
      pile: this.pileCount(),
      moveNo: this.moveNo,
      lastPlay: this.lastPlay,
      callEndsIn: this.stage === 'call' && this.callEndsAt ? Math.max(0, this.callEndsAt - Date.now()) : null,
      passed: [...this.passed],
      reveal: this.reveal,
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
        // score: the winner gets 1 (the shared podium sorts by it), everyone else 0.
        cards: p.hand.length, score: p.id === this.gameWinnerId ? 1 : 0,
        caught: p.caught, calls: p.calls, goodCalls: p.goodCalls,
        lies: this.phase === 'gameOver' ? p.lies : null, // (during the game it would give lies away)
      })),
      me: me ? {
        id: me.id,
        hand: [...me.hand],
        canPlay: playing && this.stage === 'play' && this.turn === me.id,
        canCall: this.callable && this.lastPlay.playerId !== me.id && this.seats.includes(me.id) && !(this.stage === 'call' && this.passed.has(me.id)),
      } : null,
    };
  }
}

module.exports = { CheatRoom, RANKS, rankOf, newDeck, needAfter, botPlay, botCalls, CALL_TIMES, TURN_TIMES };
