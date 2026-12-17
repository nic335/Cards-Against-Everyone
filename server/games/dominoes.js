// Dominoes (Dominos): classic double-six block and draw games for 2 to 4 players.
//
// Rules used here: 28 tiles ("a-b", a <= b, 0..6), 7 tiles each, the rest is the boneyard (none
// with 4 players). Hand 1 is led by whoever holds the highest double (no double: the heaviest
// tile); later hands by the last hand's winner. A tile goes on either open end of the line when
// one of its numbers matches. Draw game (settings.mode 'draw'): nothing fits, draw from the
// boneyard until something does, then pass once it's empty. Block game: nothing fits, pass.
// Domino: emptying your hand wins the hand and scores the pips left in every other hand. Blocked
// (everyone passed in a row): the lowest pip total wins and scores the others' pips; a tie for
// lowest scores nobody. First to settings.target points wins the game.
// Branching (settings.spinners): 'first' = the first double laid in the main line, 'all' = every
// double in the main line, opens two more ends (up and down) that grow their own branch. Doubles
// inside a branch don't branch again.
// Other ways to play (settings.variant) live in ./dominoes-modes/: each is a module of functions
// that take the room (newRound, play, draw, pass, autoMove, onPlayerLeft, view...). 'classic' is
// this file's own rules. Mexican Train: ./dominoes-modes/train.js;
// Chicken Foot: ./dominoes-modes/chicken.js.
const crypto = require('crypto');
const { BaseRoom, GameError, shuffle, clampInt } = require('./base');

const MAX_SEATS = 8; // Mexican Train and Chicken Foot seat 8; the classic game 4
const CLASSIC_SEATS = 4;
const MODES = { train: require('./dominoes-modes/train'), chicken: require('./dominoes-modes/chicken') };
const VARIANTS = ['classic', ...Object.keys(MODES)];
const HAND = 7;
const TARGETS = [50, 100, 150, 200, 250];
const TURN_TIMES = [0, 15, 20, 30, 45, 60];
const ROUND_END_DELAY = Number(process.env.DOM_ROUND_END_MS ?? 15000);
const AWAY_MS = Number(process.env.DOM_AWAY_MS ?? 20000);
const BOT_DELAYS = { fast: [150, 400], normal: [700, 1600], slow: [1800, 3800] };

const TILES = [];
for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) TILES.push(`${a}-${b}`);
const TILE_SET = new Set(TILES);
const numsOf = (t) => t.split('-').map(Number);
const pipsOf = (t) => { const [a, b] = numsOf(t); return a + b; };
const isDouble = (t) => { const [a, b] = numsOf(t); return a === b; };
const handPips = (hand) => hand.reduce((n, t) => n + pipsOf(t), 0);
const sortHand = (hand) => hand.sort((x, y) => { const [a, b] = numsOf(x); const [c, d] = numsOf(y); return a - c || b - d; });

const SPINNERS = ['off', 'first', 'all'];
// The open ends this tile can go on. ends maps an end id ('left', 'right', or a branch like
// '12u' / '12d') to its open number; null = the first tile: anywhere, called 'left'.
function fits(tile, ends) {
  if (!ends) return ['left'];
  const [a, b] = numsOf(tile);
  return Object.entries(ends).filter(([, v]) => a === v || b === v).map(([id]) => id);
}
const playsFor = (hand, ends) => hand.map((tile) => ({ tile, sides: fits(tile, ends) })).filter((p) => p.sides.length);

// A decent player: plays its heaviest tile (doubles first on a tie), on the side that leaves an
// open number it holds the most of. Draws or passes when nothing fits.
function botMove(hand, ends, { canDraw = false } = {}) {
  const plays = playsFor(hand, ends);
  if (!plays.length) return canDraw ? { draw: true } : { pass: true };
  const count = (n, without) => hand.filter((t) => t !== without && numsOf(t).includes(n)).length;
  let best = null;
  for (const { tile, sides } of plays) {
    const [a, b] = numsOf(tile);
    for (const side of sides) {
      let open = a === b ? a : null;
      if (open === null) {
        if (!ends) open = Math.max(count(a, tile), count(b, tile)) === count(a, tile) ? a : b;
        else open = a === ends[side] ? b : a;
      }
      const score = pipsOf(tile) * 10 + (a === b ? 5 : 0) + count(open, tile) * 3;
      if (!best || score > best.score) best = { tile, side, score };
    }
  }
  return { tile: best.tile, side: best.side };
}

class DominoesRoom extends BaseRoom {
  constructor(code, lang, onChange) {
    super(code, lang, onChange);
    this.resetGame();
  }

  get game() { return 'dominoes'; }
  get maxSeats() { return MAX_SEATS; }
  defaultSettings() {
    const extra = Object.values(MODES).reduce((o, m) => ({ ...o, ...m.defaultSettings() }), {});
    return { target: 100, maxPlayers: CLASSIC_SEATS, mode: 'draw', spinners: 'off', turnTime: 0, variant: 'classic', ...extra };
  }
  // The mode module for settings.variant, or null for the classic game.
  get variant() { return MODES[this.settings.variant] || null; }
  seatCap(variant = this.settings.variant) { return MODES[variant]?.MAX_PLAYERS || CLASSIC_SEATS; }
  initPlayer(p) { p.hand = []; p.score = 0; }

  resetGame() {
    clearTimeout(this.timers.next);
    this.round = 0;
    this.seats = [];
    this.turn = null;
    this.leadId = null;
    this.lastWinnerId = null;
    this.line = [];
    this.ends = null;
    this.arms = [];
    this.boneyard = [];
    this.passes = new Set();
    this.results = null;
    this.log = [];
    this.moveNo = 0;
    this.gameWinnerId = null;
    this.train = null;
    this.cf = null;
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
    const variant = VARIANTS.includes(s.variant) ? s.variant : this.settings.variant;
    const extra = Object.values(MODES).reduce((o, m) => ({ ...o, ...m.cleanSettings(s, this.settings) }), {});
    this.settings = {
      ...this.settings,
      ...extra,
      variant,
      target: TARGETS.includes(Number(s.target)) ? Number(s.target) : this.settings.target,
      // Switching the way to play opens (or closes) the seats it allows.
      maxPlayers: variant !== this.settings.variant ? this.seatCap(variant)
        : Math.min(this.seatCap(variant), clampInt(s.maxPlayers, 2, MAX_SEATS, this.settings.maxPlayers)),
      mode: ['draw', 'block'].includes(s.mode) ? s.mode : this.settings.mode,
      spinners: SPINNERS.includes(s.spinners) ? s.spinners : this.settings.spinners,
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
    if (this.players.size > this.seatCap()) throw new GameError('room_full');
    this.resetGame();
    this.newRound();
  }

  backToLobby(by) {
    this.requireHost(by);
    this.phase = 'lobby';
    this.resetGame();
    this.touch();
  }

  // ---------- hands ----------
  pl(id) { return id ? this.players.get(id) : null; }
  inHand(id) { return this.seats.includes(id) && this.players.has(id); }

  newRound() {
    if (this.variant) { this.variant.newRound(this); return; }
    clearTimeout(this.timers.next);
    this.round += 1;
    this.seats = [...this.order];
    const deck = shuffle([...TILES]);
    for (const id of this.seats) { const p = this.pl(id); p.hand = sortHand(deck.splice(0, HAND)); }
    this.boneyard = deck;
    this.line = [];
    this.ends = null;
    this.arms = [];
    this.passes = new Set();
    this.results = null;
    this.log = [];
    let lead = this.lastWinnerId && this.inHand(this.lastWinnerId) ? this.lastWinnerId : null;
    if (!lead) {
      // The highest double (or, with none dealt, the heaviest tile) leads.
      const rank = (t) => (isDouble(t) ? 100 : 0) + pipsOf(t);
      let best = -1;
      for (const id of this.seats) for (const t of this.pl(id).hand) if (rank(t) > best) { best = rank(t); lead = id; }
    }
    this.leadId = lead;
    this.turn = lead;
    this.phase = 'playing';
    this.moveNo += 1;
    this.touch();
  }

  requireTurn(playerId) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId !== this.turn) throw new GameError('not_your_turn');
    return this.pl(playerId);
  }

  // Every open end: the two of the main line and the tips of the branches.
  openEnds() {
    if (!this.ends) return null;
    const ends = { ...this.ends };
    for (const arm of this.arms) ends[arm.id] = arm.v;
    return ends;
  }

  canDraw(p) { return this.settings.mode === 'draw' && this.boneyard.length > 0 && !playsFor(p.hand, this.openEnds()).length; }

  // A double just laid in the main line: does it open two branches?
  maybeSpin(entry) {
    const rule = this.settings.spinners;
    if (entry.a !== entry.b || rule === 'off' || (rule === 'first' && this.arms.length)) return;
    for (const dir of ['up', 'down']) this.arms.push({ id: `${entry.n}${dir[0]}`, at: entry.n, dir, v: entry.a, tiles: [] });
  }

  play(playerId, tile, side) {
    if (this.variant) { this.variant.play(this, playerId, tile, side); return; }
    const p = this.requireTurn(playerId);
    if (typeof tile !== 'string' || !TILE_SET.has(tile) || !p.hand.includes(tile)) throw new GameError('tile_not_in_hand');
    const sides = fits(tile, this.openEnds());
    if (!sides.length) throw new GameError('doesnt_fit');
    if (!this.ends) side = 'left';
    else if (!sides.includes(side)) {
      if (sides.length === 1 && side == null) side = sides[0];
      else throw new GameError('doesnt_fit');
    }
    const [x, y] = numsOf(tile);
    this.moveNo += 1;
    const entry = { t: tile, by: playerId, n: this.moveNo };
    const arm = this.arms.find((m) => m.id === side);
    if (!this.ends) { entry.a = x; entry.b = y; this.line.push(entry); this.ends = { left: x, right: y }; this.maybeSpin(entry); } else if (arm) {
      // a = the number facing the double, b = the new tip.
      const outer = x === arm.v ? y : x;
      entry.a = arm.v; entry.b = outer;
      arm.tiles.push(entry);
      arm.v = outer;
    } else if (side === 'left') {
      const outer = x === this.ends.left ? y : x;
      entry.a = outer; entry.b = this.ends.left;
      this.line.unshift(entry);
      this.ends = { ...this.ends, left: outer };
      this.maybeSpin(entry);
    } else {
      const outer = x === this.ends.right ? y : x;
      entry.a = this.ends.right; entry.b = outer;
      this.line.push(entry);
      this.ends = { ...this.ends, right: outer };
      this.maybeSpin(entry);
    }
    p.hand = p.hand.filter((t) => t !== tile);
    this.passes = new Set();
    this.addLog({ kind: 'play', playerId, tile, side });
    this.touch();
    if (!p.hand.length) { this.addLog({ kind: 'domino', playerId }); this.finishRound('domino', playerId); return; }
    this.advance();
  }

  draw(playerId) {
    if (this.variant) { this.variant.draw(this, playerId); return; }
    const p = this.requireTurn(playerId);
    if (this.settings.mode !== 'draw' || !this.boneyard.length) throw new GameError('boneyard_empty');
    if (playsFor(p.hand, this.openEnds()).length) throw new GameError('has_play');
    p.hand.push(this.boneyard.pop());
    sortHand(p.hand);
    this.moveNo += 1;
    this.addLog({ kind: 'draw', playerId });
    this.touch();
  }

  pass(playerId) {
    if (this.variant) { this.variant.pass(this, playerId); return; }
    const p = this.requireTurn(playerId);
    if (playsFor(p.hand, this.openEnds()).length) throw new GameError('has_play');
    if (this.canDraw(p)) throw new GameError('must_draw');
    this.passes.add(playerId);
    this.moveNo += 1;
    this.addLog({ kind: 'pass', playerId });
    this.touch();
    const seated = this.seats.filter((id) => this.players.has(id));
    if (seated.every((id) => this.passes.has(id))) { this.addLog({ kind: 'blocked', playerId: null }); this.finishRound('blocked'); return; }
    this.advance();
  }

  advance() {
    const n = this.seats.length;
    let i = this.seats.indexOf(this.turn);
    for (let step = 0; step < n; step++) {
      i = (i + 1) % n;
      if (this.players.has(this.seats[i])) { this.turn = this.seats[i]; return; }
    }
  }

  finishRound(reason, winnerId = null) {
    const ids = this.seats.filter((id) => this.players.has(id));
    const pips = new Map(ids.map((id) => [id, handPips(this.pl(id).hand)]));
    if (reason === 'blocked') {
      const low = Math.min(...pips.values());
      const lows = ids.filter((id) => pips.get(id) === low);
      winnerId = lows.length === 1 ? lows[0] : null;
    }
    let gained = 0;
    if (winnerId) {
      gained = ids.filter((id) => id !== winnerId).reduce((n, id) => n + pips.get(id), 0);
      this.pl(winnerId).score += gained;
    }
    this.results = {
      reason, winnerId, gained,
      hands: ids.map((id) => ({ playerId: id, name: this.pl(id).name, tiles: [...this.pl(id).hand], pips: pips.get(id) })),
    };
    this.lastWinnerId = winnerId || this.leadId;
    this.turn = null;
    this.moveNo += 1;
    this.touch();
    const best = [...this.players.values()].sort((a, b) => b.score - a.score)[0];
    if (best && best.score >= this.settings.target) { this.endGame(best.id); return; }
    this.scheduleNextRound();
  }

  scheduleNextRound() {
    this.phase = 'roundEnd';
    this.roundEndedAt = Date.now();
    this.roundEndsAt = this.roundEndedAt + ROUND_END_DELAY;
    clearTimeout(this.timers.next);
    this.timers.next = setTimeout(() => { if (this.phase === 'roundEnd') { this.newRound(); this.onChange(this); } }, ROUND_END_DELAY);
  }

  next(by) {
    if (this.phase !== 'roundEnd') throw new GameError('wrong_phase');
    if (by !== this.hostId) throw new GameError('not_host');
    if (this.nextIn() > 0) throw new GameError('too_soon');
    this.newRound();
  }

  nextIn() { return this.phase === 'roundEnd' ? Math.max(0, this.roundEndedAt + this.minReveal - Date.now()) : 0; }

  endGame(winnerId) {
    clearTimeout(this.timers.next);
    this.phase = 'gameOver';
    this.turn = null;
    this.gameWinnerId = winnerId;
    const v = this.settings.variant || 'classic';
    this.recordGame({ score: (p) => p.score, low: v !== 'classic', variant: v });
  }

  addLog(entry) {
    this.log.push({ ...entry, n: this.moveNo });
    if (this.log.length > 30) this.log.splice(0, this.log.length - 30);
  }

  // ---------- leaving and dropping out ----------
  onPlayerLeft(p) {
    clearTimeout(this.timers[`bot-${p.id}`]);
    if (!this.inGame) return;
    if (this.players.size < 2) { this.endGame([...this.players.keys()][0] || null); return; }
    if (this.phase !== 'playing') return;
    if (this.variant) { this.variant.onPlayerLeft(this, p); return; }
    // Their tiles go back to the boneyard in a draw game (out of play in a block game); the hand goes on.
    if (this.settings.mode === 'draw') { this.boneyard.push(...p.hand); shuffle(this.boneyard); }
    this.passes.delete(p.id);
    if (this.turn === p.id) {
      const i = this.seats.indexOf(p.id);
      const n = this.seats.length;
      for (let step = 1; step <= n; step++) {
        const id = this.seats[(i + step) % n];
        if (this.players.has(id)) { this.turn = id; break; }
      }
    }
    if (this.leadId === p.id) this.leadId = this.turn;
    if (this.lastWinnerId === p.id) this.lastWinnerId = null;
    this.moveNo += 1;
    const seated = this.seats.filter((id) => this.players.has(id));
    if (this.passes.size && seated.every((id) => this.passes.has(id))) this.finishRound('blocked');
  }

  // Plays for someone who isn't there (a bot, a player who dropped out, or time ran out).
  autoMove(playerId) {
    const p = this.pl(playerId);
    if (this.phase !== 'playing' || this.turn !== playerId || !p) return;
    if (this.variant) { this.variant.autoMove(this, playerId); return; }
    // Draws as many tiles as it takes, then plays or passes.
    for (let guard = 0; guard < 30; guard++) {
      const move = botMove(p.hand, this.openEnds(), { canDraw: this.canDraw(p) });
      if (move.draw) { this.draw(playerId); continue; }
      if (move.pass) this.pass(playerId);
      else this.play(playerId, move.tile, move.side);
      return;
    }
  }

  // ---------- time limits and away players ----------
  syncTurnTimer() {
    let key = null;
    let ms = 0;
    if (this.phase === 'playing' && this.turn) {
      const p = this.pl(this.turn);
      const human = p && !p.isBot && !p.sim;
      if (this.settings.turnTime) { key = `t:${this.round}:${this.turn}:${this.placedCount()}:${this.passes.size}`; ms = this.settings.turnTime * 1000; } else if (human && !p.connected) { key = `a:${this.moveNo}`; ms = AWAY_MS; }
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
      try { this.autoMove(this.turn); } catch (e) { console.error('Dominoes time limit:', e.message); }
      this.onChange(this);
    }, ms);
  }

  placedCount() { return this.line.length + this.arms.reduce((n, m) => n + m.tiles.length, 0) + (this.variant?.placed(this) || 0); }

  driveBots(onChange) {
    const humansOnline = [...this.players.values()].some((p) => p.connected && !p.isBot && !p.sim);
    if (!humansOnline || this.phase !== 'playing') return;
    const p = this.pl(this.turn);
    if (!p || !(p.isBot || p.sim)) return;
    const key = `bot-${p.id}`;
    if (this.timers[key]) return;
    const [min, max] = BOT_DELAYS[this.simSpeed] || BOT_DELAYS.normal;
    const move = this.moveNo;
    this.timers[key] = setTimeout(() => {
      delete this.timers[key];
      try { if (this.moveNo === move) this.autoMove(p.id); } catch { /* the game moved on */ }
      onChange(this);
    }, min + crypto.randomInt(max - min + 1) + (this.placedCount() ? 0 : 500));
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
      boneyard: this.boneyard.length, line: this.line.length,
      players: this.activePlayers().map((p) => ({
        name: p.name, score: p.score, connected: !!p.connected, bot: !!(p.isBot || p.sim), host: p.id === this.hostId,
        czar: false, played: false, hand: p.hand.length,
      })),
    };
  }

  viewFor(playerId) {
    const me = this.players.get(playerId);
    const myTurn = !!me && this.phase === 'playing' && this.turn === me.id;
    const plays = myTurn && !this.variant ? playsFor(me.hand, this.openEnds()) : [];
    const canDraw = myTurn && !plays.length && !this.variant && this.canDraw(me);
    const view = {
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
      leadId: this.leadId,
      line: this.line,
      ends: this.ends,
      arms: this.arms,
      boneyard: this.boneyard.length,
      moveNo: this.moveNo,
      log: this.log.slice(-12),
      results: this.results,
      roundEndsIn: this.phase === 'roundEnd' ? Math.max(0, this.roundEndsAt - Date.now()) : null,
      nextIn: this.phase === 'roundEnd' ? this.nextIn() : null,
      turnEndsIn: !this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      awayEndsIn: this.turnIsAway && this.turnEndsAt ? Math.max(0, this.turnEndsAt - Date.now()) : null,
      gameWinnerId: this.gameWinnerId,
      winner: null,
      history: [],
      players: this.activePlayers().map((p) => ({
        id: p.id, name: p.name, connected: p.connected, isBot: !!p.isBot, sim: !!p.sim,
        score: p.score, tiles: p.hand.length, passed: this.passes.has(p.id), inRound: this.seats.includes(p.id),
      })),
      me: me ? { id: me.id, hand: [...me.hand], plays, canDraw, canPass: myTurn && !plays.length && !canDraw } : null,
    };
    return this.variant ? this.variant.view(this, view, me) : view;
  }
}

module.exports = { DominoesRoom, MODES, VARIANTS, SPINNERS, TILES, pipsOf, fits, playsFor, botMove, handPips, isDouble, TARGETS };
