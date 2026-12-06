const crypto = require('crypto');
const cards = require('./cards');
const stats = require('./stats');
const { RoomLibrary } = require('./library');

const RANDO_ID = 'rando';
// Music styles a room can pick (the tracks for each live in public/js/audio.js).
const MUSIC_STYLES = ['classic', 'lounge', 'arcade', 'chill', 'silly', 'edm', 'vibes'];
const MAX_PLAYERS = 16; // the most a room allows; the host picks the room's limit (settings.maxPlayers)
const ROUND_END_DELAY = 8000;
const CZAR_GRACE = 25000;
// How long a player who dropped out (closed the app, lost signal) keeps their lobby seat and,
// for the host, the host role, before the room moves on without them.
const RECONNECT_GRACE = 120000;
const SIM_NAMES = ['Bender', 'Marvin', 'HAL', 'Wall-E', 'Gizmo', 'Data', 'Clippy', 'R2', 'Robocop', 'Optimus', 'Siri-ously', 'Tamagotchi'];

const shuffle = (arr) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

const clampInt = (v, min, max, def) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

class GameError extends Error {}

class Deck {
  constructor(items) { this.draw = shuffle(items); this.discard = []; }
  take() {
    if (!this.draw.length) { this.draw = shuffle(this.discard); this.discard = []; }
    return this.draw.pop();
  }
  get size() { return this.draw.length + this.discard.length; }
}

class Room {
  constructor(code, lang, onChange) {
    this.code = code;
    this.lang = lang;
    this.onChange = onChange;
    this.players = new Map();
    this.order = [];
    this.hostId = null;
    this.phase = 'lobby';
    this.settings = {
      packs: lang === 'fr' ? ['fr-base', 'community-fr'] : ['en-base', 'community-en'],
      scoreToWin: 7,
      handSize: 10,
      blanks: 5,
      rando: false,
      redraw: true,
      dumpTrade: 0, // Dump & Trade: every this many rounds, everyone may vote to swap their hand (0 = off)
      cardEditing: false,
      musicStyle: 'classic',
      maxPlayers: 10,
      public: false, // listed under "Open games" on the home screen
    };
    this.library = new RoomLibrary(this, GameError);
    this.lastActive = Date.now();
    this.createdAt = Date.now();
    this.timers = {};
    this.simSpeed = 'normal';
    this.screens = 0;
    // Prompts already shown in this room (lowercased text), kept across games so "play again"
    // deals the ones nobody has seen yet before repeating any. Cleared once the whole deck was seen.
    this.seenBlack = new Set();
    this.resetGame();
  }

  resetGame() {
    this.round = 0;
    this.czarId = null;
    this.black = null;
    this.submissions = [];
    this.focusSub = null;
    this.czarChoice = null;
    this.winner = null;
    this.gameWinnerId = null;
    this.history = [];
    this.nextCardId = 1;
    this.dumpVotes = new Set(); // players who voted for a Dump & Trade
    this.lastDump = 0; // round of the last Dump & Trade (0 = none yet)
    this.dumpCount = 0;
    for (const p of this.players.values()) { p.score = 0; p.hand = []; p.submitted = null; }
  }

  // ---------- players ----------
  addPlayer(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!name) throw new GameError('name_required');
    if ([...this.players.values()].filter((p) => !p.isBot).length >= this.settings.maxPlayers) throw new GameError('room_full');
    if ([...this.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new GameError('name_taken');
    const p = {
      id: crypto.randomUUID(), token: crypto.randomBytes(18).toString('base64url'), name,
      score: 0, hand: [], submitted: null, connected: true, joinedAt: Date.now(),
    };
    this.players.set(p.id, p);
    this.order.push(p.id);
    if (!this.hostId) this.hostId = p.id;
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') this.fillHand(p);
    this.touch();
    return p;
  }

  // A player who lost their session (closed every tab, cleared the browser, switched phones) gets
  // their seat back by joining again with the same name, but only while that seat is disconnected.
  findDisconnected(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return [...this.players.values()].find((p) => !p.isBot && !p.sim && !p.connected && p.name.toLowerCase() === name);
  }

  findByToken(token) {
    if (typeof token !== 'string' || !token) return undefined;
    return [...this.players.values()].find((p) => p.token === token && !p.isBot && !p.sim);
  }

  addSimBot() {
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    const name = SIM_NAMES.find((n) => !taken.has(n.toLowerCase())) || `Bot ${this.players.size + 1}`;
    const p = this.addPlayer(name);
    p.sim = true;
    delete p.token;
    return p;
  }

  removeSimBots() {
    for (const p of [...this.players.values()]) if (p.sim) this.removePlayer(p.id);
  }

  setSimSpeed(speed) {
    if (!['fast', 'normal', 'slow'].includes(speed)) throw new GameError('invalid_speed');
    this.simSpeed = speed;
  }

  setFocus(by, submissionId) {
    if (this.phase !== 'judging') throw new GameError('wrong_phase');
    if (by !== this.czarId) throw new GameError('not_czar');
    const s = submissionId && this.submissions.find((x) => x.id === submissionId);
    // The czar's choice stays private until they pick the winner: it is not part of anyone's view.
    this.czarChoice = s && s.revealed ? s.id : null;
  }

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = connected;
    clearTimeout(this.timers[`drop-${playerId}`]);
    if (!connected) {
      if (this.phase === 'lobby') {
        this.timers[`drop-${playerId}`] = setTimeout(() => { if (!p.connected) this.removePlayer(playerId); }, RECONNECT_GRACE);
      }
      // The host keeps the role while they may come back; after the grace period it moves on.
      if (playerId === this.hostId) {
        clearTimeout(this.timers.host);
        this.timers.host = setTimeout(() => {
          delete this.timers.host;
          if (!this.players.get(this.hostId)?.connected) { this.reassignHost(); this.onChange(this); }
        }, RECONNECT_GRACE);
      }
      if (playerId === this.czarId && (this.phase === 'playing' || this.phase === 'judging')) {
        clearTimeout(this.timers.czar);
        this.timers.czar = setTimeout(() => {
          const czar = this.players.get(this.czarId);
          if (czar && !czar.connected) this.abortRound();
        }, CZAR_GRACE);
      }
    } else {
      if (playerId === this.czarId) clearTimeout(this.timers.czar);
      if (playerId === this.hostId) { clearTimeout(this.timers.host); delete this.timers.host; }
      // Nobody else takes the role while a dropped host's grace period runs.
      else if (!this.timers.host && !this.players.get(this.hostId)?.connected) this.hostId = playerId;
    }
    this.checkAllSubmitted();
    this.checkDump();
    this.touch();
  }

  reassignHost() {
    const next = this.order.map((id) => this.players.get(id)).find((p) => p && p.connected && !p.isBot && !p.sim);
    if (next) this.hostId = next.id;
  }

  removePlayer(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    clearTimeout(this.timers[`drop-${playerId}`]);
    clearTimeout(this.timers[`bot-${playerId}`]);
    delete this.timers[`bot-${playerId}`];
    this.discardWhite(p.hand);
    this.library.leave(playerId);
    this.players.delete(playerId);
    this.dumpVotes.delete(playerId);
    this.order = this.order.filter((id) => id !== playerId);
    if (this.hostId === playerId) { clearTimeout(this.timers.host); delete this.timers.host; this.hostId = null; this.reassignHost(); }
    const humansLeft = [...this.players.values()].filter((x) => !x.isBot).length;
    if (['playing', 'judging', 'roundEnd'].includes(this.phase) && (this.activePlayers().length < 3 || humansLeft < 2)) {
      this.endGame(null);
    } else if (this.phase === 'playing' || this.phase === 'judging') {
      if (playerId === this.czarId) this.abortRound();
      else {
        const sub = this.submissions.find((s) => s.playerId === playerId);
        if (sub) this.discardWhite(sub.cards);
        this.submissions = this.submissions.filter((s) => s !== sub);
        if (this.phase === 'judging' && !this.submissions.length) this.abortRound();
        else this.checkAllSubmitted();
      }
    }
    if (['playing', 'judging', 'roundEnd'].includes(this.phase)) this.checkDump();
    this.touch();
  }

  activePlayers() {
    return this.order.map((id) => this.players.get(id)).filter(Boolean);
  }

  // ---------- settings ----------
  updateSettings(by, s) {
    this.requireHost(by);
    if (this.phase !== 'lobby') throw new GameError('game_in_progress');
    const packs = Array.isArray(s.packs) ? [...new Set(s.packs.filter((id) => cards.hasPack(id)))] : this.settings.packs;
    this.settings = {
      packs,
      scoreToWin: clampInt(s.scoreToWin, 1, 30, this.settings.scoreToWin),
      handSize: clampInt(s.handSize, 5, 12, this.settings.handSize),
      blanks: clampInt(s.blanks, 0, 50, this.settings.blanks),
      // Lowering it never removes anyone; it only stops new joins.
      maxPlayers: clampInt(s.maxPlayers, 3, MAX_PLAYERS, this.settings.maxPlayers),
      rando: s.rando === undefined ? this.settings.rando : !!s.rando,
      redraw: s.redraw === undefined ? this.settings.redraw : !!s.redraw,
      dumpTrade: clampInt(s.dumpTrade, 0, 20, this.settings.dumpTrade),
      cardEditing: s.cardEditing === undefined ? this.settings.cardEditing : !!s.cardEditing,
      musicStyle: MUSIC_STYLES.includes(s.musicStyle) ? s.musicStyle : this.settings.musicStyle,
      public: this.settings.public, // changed with setPublic, at any time
    };
    if (!this.settings.cardEditing) for (const pid of [...this.library.presence.keys()]) this.library.leave(pid);
    if (typeof s.lang === 'string' && cards.LANGS.includes(s.lang)) this.lang = s.lang;
    this.touch();
  }

  // A public room is listed on the home screen so anyone can join without the code.
  // Like the music, it can change at any time (to fill seats mid-game).
  setPublic(by, on) {
    this.requireHost(by);
    this.settings = { ...this.settings, public: !!on };
    this.touch();
  }

  // What the home screen's "Open games" list shows about a public room.
  publicSummary() {
    const seated = [...this.players.values()].filter((p) => !p.isBot);
    return {
      code: this.code, lang: this.lang, phase: this.phase, round: this.round,
      host: this.players.get(this.hostId)?.name || null, players: seated.length, max: this.settings.maxPlayers,
    };
  }

  // The room's music can change at any time (unlike the other settings, which lock once the game starts).
  setMusicStyle(by, style) {
    this.requireHost(by);
    if (!MUSIC_STYLES.includes(style)) throw new GameError('invalid');
    this.settings = { ...this.settings, musicStyle: style };
    this.touch();
  }

  requireHost(by) {
    if (by !== this.hostId) throw new GameError('not_host');
  }

  // ---------- game flow ----------
  start(by) {
    this.requireHost(by);
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') throw new GameError('game_in_progress');
    const humans = [...this.players.values()].filter((p) => !p.isBot);
    if (humans.length + (this.settings.rando ? 1 : 0) < 3) throw new GameError('need_players');

    // The library applies this room's edits, removals and new cards (when card editing is on).
    const { black, white } = this.library.deckCards();
    const uniqWhite = [...new Map(white.map((w) => [w.text.toLowerCase(), w])).values()];
    const uniqBlack = [...new Map(black.map((b) => [b.text.toLowerCase(), b])).values()];
    if (uniqBlack.length < 1) throw new GameError('not_enough_black');
    if (uniqWhite.length < humans.length * this.settings.handSize + 20) throw new GameError('not_enough_white');

    this.resetGame();
    // Unseen prompts are drawn first; the ones from earlier games wait in the discard pile.
    const seen = (b) => this.seenBlack.has(b.text.toLowerCase());
    if (uniqBlack.every(seen)) this.seenBlack.clear();
    this.blackDeck = new Deck(uniqBlack.filter((b) => !seen(b)));
    this.blackDeck.discard = uniqBlack.filter(seen);
    this.whiteDeck = new Deck([
      ...uniqWhite.map((w) => ({ ...w })),
      ...Array.from({ length: this.settings.blanks }, () => ({ text: '', blank: true })),
    ]);

    this.players.delete(RANDO_ID);
    this.order = this.order.filter((id) => id !== RANDO_ID);
    if (this.settings.rando) {
      this.players.set(RANDO_ID, {
        id: RANDO_ID, name: 'Rando Cardrissian', isBot: true, connected: true, score: 0, hand: [], submitted: null,
      });
      this.order.push(RANDO_ID);
    }
    if (this.tracked) stats.gameStarted();
    for (const p of this.players.values()) if (!p.isBot) this.fillHand(p);
    this.czarIndex = -1;
    this.newRound();
  }

  // Card usage is recorded for real games only, not for a dev's simulated players.
  get tracked() { return ![...this.players.values()].some((p) => p.sim); }

  drawWhite() {
    const c = this.whiteDeck.take();
    return c ? { ...c, id: this.nextCardId++ } : null;
  }

  discardWhite(list) {
    if (!this.whiteDeck) return;
    for (const c of list) {
      this.whiteDeck.discard.push(c.blank ? { text: '', blank: true } : { key: c.key, text: c.text, author: c.author });
    }
  }

  // Applies a library change to the decks of a game in progress. Cards already in hands keep their text.
  syncDeckCard(card) {
    const deck = card.type === 'black' ? this.blackDeck : this.whiteDeck;
    if (!deck) return;
    const out = card.deleted || card.removed;
    let found = false;
    for (const pile of ['draw', 'discard']) {
      deck[pile] = deck[pile].filter((c) => {
        if (c.key !== card.key) return true;
        found = true;
        if (out) return false;
        c.text = card.text;
        if (card.type === 'black') c.pick = card.pick || 1;
        return true;
      });
    }
    if (out || found) return;
    const inPlay = this.black?.key === card.key
      || [...this.players.values()].some((p) => p.hand?.some((c) => c.key === card.key))
      || this.submissions.some((s) => s.cards.some((c) => c.key === card.key));
    if (inPlay) return;
    const entry = card.type === 'black'
      ? { key: card.key, text: card.text, pick: card.pick || 1, author: card.author }
      : { key: card.key, text: card.text, author: card.author };
    deck.draw.splice(crypto.randomInt(deck.draw.length + 1), 0, entry);
  }

  fillHand(p, size = this.settings.handSize) {
    if (!this.whiteDeck) return;
    const drawn = [];
    while (p.hand.length < size) {
      const c = this.drawWhite();
      if (!c) break;
      p.hand.push(c);
      drawn.push(c);
    }
    if (drawn.length && this.tracked) stats.dealt(drawn);
  }

  newRound() {
    Object.keys(this.timers).filter((k) => k === 'next' || k === 'czar').forEach((k) => clearTimeout(this.timers[k]));
    const eligible = this.order.filter((id) => {
      const p = this.players.get(id);
      return p && !p.isBot && p.connected;
    });
    if (!eligible.length) { this.phase = 'lobby'; return; }
    const humansInOrder = this.order.filter((id) => !this.players.get(id).isBot);
    let idx = this.czarIndex;
    for (let i = 0; i < humansInOrder.length; i++) {
      idx = (idx + 1) % humansInOrder.length;
      if (this.players.get(humansInOrder[idx]).connected) break;
    }
    this.czarIndex = idx;
    this.czarId = humansInOrder[idx];

    if (this.black) this.blackDeck.discard.push(this.black);
    if (!this.blackDeck.draw.length) this.seenBlack.clear(); // every prompt was shown: start a fresh cycle
    this.black = this.blackDeck.take();
    this.seenBlack.add(this.black.text.toLowerCase());
    if (this.tracked) stats.shown(this.black);
    this.round += 1;
    this.submissions = [];
    this.focusSub = null;
    this.czarChoice = null;
    this.winner = null;
    this.phase = 'playing';
    const extra = this.black.pick >= 3 ? 2 : 0;
    for (const p of this.players.values()) {
      p.submitted = null;
      if (!p.isBot) this.fillHand(p, this.settings.handSize + (p.id === this.czarId ? 0 : extra));
    }
    const rando = this.players.get(RANDO_ID);
    if (rando) {
      const played = [];
      for (let tries = 0; played.length < this.black.pick && tries < 200; tries++) {
        const c = this.drawWhite();
        if (!c) break;
        if (c.blank) this.discardWhite([c]); else played.push(c);
      }
      if (played.length === this.black.pick) this.recordSubmission(rando, played);
    }
    this.touch();
  }

  recordSubmission(p, played) {
    p.submitted = played;
    this.submissions.push({ id: crypto.randomBytes(6).toString('hex'), playerId: p.id, cards: played, revealed: false });
  }

  submit(playerId, cardIds, blankTexts = {}) {
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (playerId === this.czarId) throw new GameError('czar_cannot_play');
    const p = this.players.get(playerId);
    if (!p || p.submitted) throw new GameError('already_submitted');
    if (!Array.isArray(cardIds) || cardIds.length !== this.black.pick || new Set(cardIds).size !== cardIds.length) {
      throw new GameError('wrong_card_count');
    }
    const played = cardIds.map((id) => {
      const c = p.hand.find((h) => h.id === id);
      if (!c) throw new GameError('card_not_in_hand');
      if (c.blank) {
        const text = String(blankTexts?.[id] ?? '').replace(/\s+/g, ' ').trim().slice(0, cards.MAX_TEXT);
        if (!text) throw new GameError('blank_empty');
        return { ...c, text, written: true };
      }
      return c;
    });
    p.hand = p.hand.filter((h) => !cardIds.includes(h.id));
    this.recordSubmission(p, played);
    this.checkAllSubmitted();
    this.touch();
  }

  pendingPlayers() {
    if (this.phase !== 'playing') return [];
    return this.activePlayers().filter((p) => !p.isBot && p.id !== this.czarId && p.connected && !p.submitted);
  }

  checkAllSubmitted() {
    if (this.phase !== 'playing') return;
    const humanSubs = this.submissions.filter((s) => s.playerId !== RANDO_ID).length;
    if (this.pendingPlayers().length === 0 && humanSubs >= 1 && this.submissions.length >= 2) {
      shuffle(this.submissions);
      this.phase = 'judging';
    }
  }

  forceJudging(by) {
    this.requireHost(by);
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    if (this.submissions.length < 2) throw new GameError('need_submissions');
    shuffle(this.submissions);
    this.phase = 'judging';
    this.touch();
  }

  reveal(by, submissionId) {
    if (this.phase !== 'judging') throw new GameError('wrong_phase');
    if (by !== this.czarId) throw new GameError('not_czar');
    const s = this.submissions.find((x) => x.id === submissionId);
    if (!s) throw new GameError('not_found');
    if (!s.revealed) {
      s.revealed = true;
      // The card just flipped is what everyone sees on their black card (and highlighted).
      this.focusSub = s.id;
    }
    this.touch();
  }

  pickWinner(by, submissionId) {
    if (this.phase !== 'judging') throw new GameError('wrong_phase');
    if (by !== this.czarId) throw new GameError('not_czar');
    if (this.submissions.some((s) => !s.revealed)) throw new GameError('reveal_all_first');
    const s = this.submissions.find((x) => x.id === submissionId);
    if (!s) throw new GameError('not_found');
    const winner = this.players.get(s.playerId);
    if (winner) winner.score += 1;
    this.winner = { submissionId: s.id, playerId: s.playerId, name: winner?.name || '?' };
    this.history.push({ black: this.black, cards: s.cards.map((c) => c.text), name: this.winner.name });
    if (this.tracked) stats.round(this.black, this.submissions.map((sub) => ({ cards: sub.cards, won: sub === s, rando: sub.playerId === RANDO_ID })));
    for (const sub of this.submissions) this.discardWhite(sub.cards);
    if (winner && winner.score >= this.settings.scoreToWin) {
      this.endGame(winner.id);
    } else {
      this.phase = 'roundEnd';
      this.roundEndsAt = Date.now() + ROUND_END_DELAY;
      clearTimeout(this.timers.next);
      this.timers.next = setTimeout(() => { if (this.phase === 'roundEnd') { this.newRound(); this.onChange(this); } }, ROUND_END_DELAY);
    }
    this.touch();
  }

  next(by) {
    if (this.phase !== 'roundEnd') throw new GameError('wrong_phase');
    if (by !== this.czarId && by !== this.hostId) throw new GameError('not_allowed');
    this.newRound();
  }

  redraw(playerId) {
    if (!this.settings.redraw) throw new GameError('not_allowed');
    if (this.phase !== 'playing') throw new GameError('wrong_phase');
    const p = this.players.get(playerId);
    if (!p || p.submitted || playerId === this.czarId) throw new GameError('not_allowed');
    if (p.score < 1) throw new GameError('no_points');
    p.score -= 1;
    if (this.tracked) stats.traded(p.hand);
    this.discardWhite(p.hand);
    const size = p.hand.length;
    p.hand = [];
    this.fillHand(p, size);
    this.touch();
  }

  // ---------- Dump & Trade ----------
  // Every `dumpTrade` rounds (counted from the start or the last one), players may vote to throw away
  // their whole hand and draw new cards. It happens once every connected player voted, for everyone at once.
  dumpVoters() { return this.activePlayers().filter((p) => !p.isBot && !p.sim && p.connected); }
  dumpReadyIn() {
    const every = this.settings.dumpTrade;
    return every ? Math.max(0, this.lastDump + every - this.round) : null;
  }

  voteDump(playerId, on = true) {
    if (!this.settings.dumpTrade) throw new GameError('not_allowed');
    if (!['playing', 'judging', 'roundEnd'].includes(this.phase)) throw new GameError('wrong_phase');
    if (this.dumpReadyIn() > 0) throw new GameError('dump_not_yet');
    const p = this.players.get(playerId);
    if (!p || p.isBot || p.sim) throw new GameError('not_allowed');
    if (on) this.dumpVotes.add(playerId); else this.dumpVotes.delete(playerId);
    const done = this.checkDump();
    this.touch();
    return done;
  }

  checkDump() {
    if (!this.dumpVotes.size || this.dumpReadyIn() !== 0) return false;
    const voters = this.dumpVoters();
    if (!voters.length || !voters.every((p) => this.dumpVotes.has(p.id))) return false;
    // New cards are drawn before the old ones go back, so nobody gets their own cards again.
    const old = [];
    for (const p of this.players.values()) {
      if (p.isBot || !p.hand.length) continue;
      const size = p.hand.length;
      old.push(...p.hand);
      p.hand = [];
      this.fillHand(p, size);
    }
    this.discardWhite(old);
    this.dumpVotes.clear();
    this.lastDump = this.round;
    this.dumpCount += 1;
    return true;
  }

  abortRound() {
    if (this.phase !== 'playing' && this.phase !== 'judging') return;
    for (const s of this.submissions) {
      const p = this.players.get(s.playerId);
      if (p && !p.isBot) p.hand.push(...s.cards.map((c) => (c.written ? { ...c, text: '', written: false } : c)));
    }
    this.submissions = [];
    this.newRound();
    this.onChange(this);
  }

  endGame(winnerId) {
    clearTimeout(this.timers.next);
    this.phase = 'gameOver';
    this.gameWinnerId = winnerId;
  }

  backToLobby(by) {
    this.requireHost(by);
    this.players.delete(RANDO_ID);
    this.order = this.order.filter((id) => id !== RANDO_ID);
    this.phase = 'lobby';
    this.resetGame();
    this.touch();
  }

  kick(by, playerId) {
    this.requireHost(by);
    if (playerId === by) throw new GameError('not_allowed');
    this.removePlayer(playerId);
  }

  touch() { this.lastActive = Date.now(); }

  // Packs are read when a game starts. This adds the cards added to the room's packs since then
  // (custom packs, community cards) to the draw piles, shuffled in. Cards already in the game,
  // whether in a pile, a hand, on the table or in play, are skipped, by key and by text.
  refreshDecks(by) {
    this.requireHost(by);
    if (!this.blackDeck || this.phase === 'lobby') return { black: 0, white: 0 };
    const { black, white } = this.library.deckCards();
    const inHands = [...this.players.values()].flatMap((p) => p.hand || []);
    const onTable = this.submissions.flatMap((s) => s.cards || []);
    const add = (deck, cards, alsoInGame) => {
      const keys = new Set();
      const texts = new Set();
      for (const c of [...deck.draw, ...deck.discard, ...alsoInGame]) {
        if (c?.key) keys.add(c.key);
        if (c?.text) texts.add(c.text.toLowerCase());
      }
      let added = 0;
      for (const c of cards) {
        const text = c.text.toLowerCase();
        if (keys.has(c.key) || texts.has(text)) continue;
        keys.add(c.key);
        texts.add(text);
        deck.draw.splice(crypto.randomInt(deck.draw.length + 1), 0, { ...c });
        added++;
      }
      return added;
    };
    const result = { black: add(this.blackDeck, black, [this.black]), white: add(this.whiteDeck, white, [...inHands, ...onTable]) };
    this.touch();
    return result;
  }

  destroy() { Object.values(this.timers).forEach(clearTimeout); }

  // Everything about this room for the admin dashboard (never sent to players).
  adminSummary() {
    const nameOf = (id) => this.players.get(id)?.name || null;
    const playing = this.phase === 'playing';
    return {
      code: this.code,
      lang: this.lang,
      phase: this.phase,
      round: this.round,
      createdAt: this.createdAt,
      lastActive: this.lastActive,
      host: nameOf(this.hostId),
      czar: this.phase === 'lobby' ? null : nameOf(this.czarId),
      black: this.phase === 'lobby' || !this.black ? null : { text: this.black.text, pick: this.black.pick },
      submissions: this.submissions.length,
      waitingFor: this.pendingPlayers().map((p) => p.name),
      winner: this.winner?.name || null,
      gameWinner: nameOf(this.gameWinnerId),
      screens: this.screens,
      settings: { ...this.settings, packs: this.settings.packs.map((id) => cards.packName(id)) },
      decks: this.whiteDeck ? { black: this.blackDeck.size, white: this.whiteDeck.size } : null,
      library: this.settings.cardEditing
        ? { inLibrary: this.library.presence.size, edited: this.library.edits.size, created: this.library.custom.size, removed: this.library.removed.size }
        : null,
      players: this.activePlayers().map((p) => ({
        name: p.name,
        score: p.score,
        connected: !!p.connected,
        bot: !!(p.isBot || p.sim),
        host: p.id === this.hostId,
        czar: this.phase !== 'lobby' && p.id === this.czarId,
        played: playing && !!p.submitted,
        hand: p.hand?.length || 0,
      })),
    };
  }

  // ---------- views ----------
  viewFor(playerId) {
    const me = this.players.get(playerId);
    const pending = new Set(this.pendingPlayers().map((p) => p.id));
    return {
      code: this.code,
      lang: this.lang,
      phase: this.phase,
      round: this.round,
      hostId: this.hostId,
      czarId: this.czarId,
      settings: this.settings,
      black: this.black,
      roundEndsIn: this.phase === 'roundEnd' ? Math.max(0, this.roundEndsAt - Date.now()) : null,
      screens: this.screens,
      simSpeed: this.simSpeed,
      focusSub: this.phase === 'judging' ? this.focusSub : null,
      dump: this.settings.dumpTrade && this.phase !== 'lobby' ? (() => {
        const voters = this.dumpVoters();
        return {
          readyIn: this.dumpReadyIn(),
          votes: voters.filter((p) => this.dumpVotes.has(p.id)).map((p) => p.id),
          needed: voters.length,
          count: this.dumpCount,
        };
      })() : null,
      players: this.activePlayers().map((p) => ({
        id: p.id, name: p.name, score: p.score, connected: p.connected, isBot: !!p.isBot, sim: !!p.sim,
        submitted: !!p.submitted, pending: pending.has(p.id),
      })),
      submissionCount: this.submissions.length,
      submissions: this.phase === 'judging' || this.phase === 'roundEnd' || (this.phase === 'gameOver' && this.winner)
        // Order is fixed when judging starts (shuffled) and never changes while cards are revealed.
        ? this.submissions.map((s) => ({
          id: s.id,
          revealed: s.revealed || this.phase !== 'judging',
          cards: s.revealed || this.phase !== 'judging' ? s.cards.map((c) => ({ text: c.text, written: !!c.written })) : null,
          playerName: this.phase !== 'judging' ? this.players.get(s.playerId)?.name : undefined,
        }))
        : [],
      winner: this.winner,
      gameWinnerId: this.gameWinnerId,
      history: this.phase === 'gameOver' ? this.history : [],
      me: me ? {
        id: me.id, hand: me.hand.map((c) => ({ id: c.id, text: c.text, blank: !!c.blank })), submitted: me.submitted?.map((c) => c.text) || null,
      } : null,
    };
  }
}

class RoomManager {
  constructor(onChange) {
    this.rooms = new Map();
    this.onChange = onChange;
    setInterval(() => this.cleanup(), 60000).unref();
  }

  create(lang) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code;
    do { code = Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join(''); } while (this.rooms.has(code));
    const room = new Room(code, cards.LANGS.includes(lang) ? lang : 'en', this.onChange);
    this.rooms.set(code, room);
    return room;
  }

  get(code) { return this.rooms.get(String(code || '').toUpperCase().trim()); }

  // Public rooms with someone in them: lobbies first, then the fullest.
  listPublic() {
    return [...this.rooms.values()]
      .filter((r) => r.settings.public && [...r.players.values()].some((p) => p.connected && !p.isBot))
      .map((r) => r.publicSummary())
      .filter((r) => r.players < r.max)
      .sort((a, b) => (a.phase === 'lobby' ? 0 : 1) - (b.phase === 'lobby' ? 0 : 1) || b.players - a.players)
      .slice(0, 50);
  }

  cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const anyone = [...room.players.values()].some((p) => p.connected && !p.isBot && !p.sim);
      if (!anyone && now - room.lastActive > 30 * 60000) { room.destroy(); this.rooms.delete(code); }
    }
  }
}

module.exports = { Room, RoomManager, GameError, RANDO_ID, MUSIC_STYLES };
