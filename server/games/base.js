// What every game room has, whatever is played in it: seats, the host, reconnecting, the room's
// music, public listing, kicking and the dev's simulated players. A new game extends BaseRoom and
// adds its own rules (start, backToLobby, viewFor, adminSummary, syncTurnTimer, driveBots), then
// registers itself in games/index.js. (Cards Against Humanity's Room in game.js predates this
// class and still carries its own copy of this plumbing.)
const crypto = require('crypto');
const { GameError, MUSIC_STYLES } = require('../game');
const results = require('../results');

const RECONNECT_GRACE = 120000; // how long a dropped player keeps their lobby seat (and the host role)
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

// Games without a card library still answer its socket events (with an error).
const NO_LIBRARY = {
  presence: new Map(),
  presenceList: () => [],
  leave() {},
  list() { throw new GameError('editing_off'); },
  setPresence() { throw new GameError('editing_off'); },
  startEdit() { throw new GameError('editing_off'); },
  save() { throw new GameError('editing_off'); },
  create() { throw new GameError('editing_off'); },
  remove() { throw new GameError('editing_off'); },
  restore() { throw new GameError('editing_off'); },
};

class BaseRoom {
  constructor(code, lang, onChange) {
    this.code = code;
    this.lang = lang;
    this.onChange = onChange;
    this.players = new Map();
    this.order = [];
    this.hostId = null;
    this.phase = 'lobby';
    this.settings = { ...this.defaultSettings(), musicStyle: 'classic', public: false };
    this.library = NO_LIBRARY;
    this.lastActive = Date.now();
    this.createdAt = Date.now();
    this.timers = {};
    this.minReveal = Number(process.env.MIN_REVEAL_MS ?? 5000);
    this.simSpeed = 'normal';
    this.screens = 0;
    this.round = 0;
    this.gameWinnerId = null;
  }

  // ---------- for each game to fill in ----------
  get game() { return 'base'; }
  defaultSettings() { return { maxPlayers: 8 }; }
  get maxSeats() { return 16; } // the most the maxPlayers setting allows
  // The game's own fields on a new player (hand, score...).
  initPlayer() {}
  // Players counted against maxPlayers. By default bots take a seat too.
  seated() { return [...this.players.values()]; }
  // A player left for good (already removed from players and order).
  onPlayerLeft() {}
  // A player dropped out or came back.
  onConnection() {}
  get inGame() { return this.phase !== 'lobby' && this.phase !== 'gameOver'; }

  // ---------- results for the player profiles ----------
  // Call once when a game ends (after gameWinnerId is set). score(p) = the player's final score;
  // low = lowest score is best; winners = ids that won (default [gameWinnerId]); extra = anything the
  // game wants to keep (small). Places: winners first, then by score; equal scores share a place.
  // Not recorded with the dev's sim players in the room, without a human, or twice for one game.
  recordGame({ score = () => 0, low = false, winners, variant, extra } = {}) {
    const all = [...this.players.values()];
    if (this.recorded || all.some((p) => p.sim) || !all.some((p) => !p.isBot) || all.length < 2) return null;
    this.recorded = true; // reset by start()
    const won = new Set((winners || [this.gameWinnerId]).filter(Boolean));
    const rows = all.map((p) => ({ name: p.name, score: Number(score(p)) || 0, bot: !!p.isBot, won: won.has(p.id) }));
    rows.sort((a, b) => (b.won - a.won) || (low ? a.score - b.score : b.score - a.score));
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      r.place = prev && !!prev.won === !!r.won && prev.score === r.score ? prev.place : i + 1;
      if (!r.bot) delete r.bot;
      if (!r.won) delete r.won;
    });
    return results.record({
      game: this.game, ...(variant ? { variant } : {}), room: this.code, lang: this.lang, rounds: this.round || 0,
      ...(low ? { low: true } : {}), players: rows, ...(extra ? { extra } : {}),
    });
  }

  // ---------- players ----------
  addPlayer(name, extra = {}) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!name) throw new GameError('name_required');
    if (this.seated().length >= this.settings.maxPlayers) throw new GameError('room_full');
    if ([...this.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new GameError('name_taken');
    const p = {
      id: crypto.randomUUID(), token: crypto.randomBytes(18).toString('base64url'), name,
      connected: true, joinedAt: Date.now(), ...extra,
    };
    this.initPlayer(p);
    this.players.set(p.id, p);
    this.order.push(p.id);
    if (!this.hostId && !p.isBot && !p.sim) this.hostId = p.id;
    this.touch();
    return p;
  }

  // Someone already seated in another game of this room (when the host switches games).
  adoptPlayer(old) {
    const p = { id: old.id, token: old.token, name: old.name, connected: old.connected, joinedAt: old.joinedAt, socketId: old.socketId };
    if (old.sim) { p.sim = true; delete p.token; }
    if (old.isBot) p.isBot = true;
    this.initPlayer(p);
    this.players.set(p.id, p);
    this.order.push(p.id);
    return p;
  }

  findDisconnected(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return [...this.players.values()].find((p) => !p.isBot && !p.sim && !p.connected && p.name.toLowerCase() === name);
  }

  findByToken(token) {
    if (typeof token !== 'string' || !token) return undefined;
    return [...this.players.values()].find((p) => p.token === token && !p.isBot && !p.sim);
  }

  freeBotName() {
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    return SIM_NAMES.find((n) => !taken.has(n.toLowerCase())) || `Bot ${this.players.size + 1}`;
  }

  addSimBot() {
    const p = this.addPlayer(this.freeBotName(), { sim: true });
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

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = connected;
    clearTimeout(this.timers[`drop-${playerId}`]);
    if (!connected) {
      if (this.phase === 'lobby') {
        this.timers[`drop-${playerId}`] = setTimeout(() => {
          if (!p.connected && this.phase === 'lobby') { this.removePlayer(playerId); this.onChange(this); }
        }, RECONNECT_GRACE);
      }
      if (playerId === this.hostId) {
        clearTimeout(this.timers.host);
        this.timers.host = setTimeout(() => {
          delete this.timers.host;
          if (!this.players.get(this.hostId)?.connected) { this.reassignHost(); this.onChange(this); }
        }, RECONNECT_GRACE);
      }
    } else if (playerId === this.hostId) {
      clearTimeout(this.timers.host); delete this.timers.host;
    } else if (!this.timers.host && !this.players.get(this.hostId)?.connected && !p.isBot && !p.sim) {
      this.hostId = playerId;
    }
    this.onConnection(p);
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
    this.players.delete(playerId);
    this.order = this.order.filter((id) => id !== playerId);
    if (this.hostId === playerId) { clearTimeout(this.timers.host); delete this.timers.host; this.hostId = null; this.reassignHost(); }
    this.onPlayerLeft(p);
    this.touch();
  }

  activePlayers() { return this.order.map((id) => this.players.get(id)).filter(Boolean); }

  // ---------- room settings that any game has ----------
  setPublic(by, on) {
    this.requireHost(by);
    this.settings = { ...this.settings, public: !!on };
    this.touch();
  }

  publicSummary() {
    return {
      code: this.code, lang: this.lang, phase: this.phase, round: this.round, game: this.game,
      host: this.players.get(this.hostId)?.name || null, players: this.seated().length, max: this.settings.maxPlayers,
    };
  }

  setMusicStyle(by, style) {
    this.requireHost(by);
    if (!MUSIC_STYLES.includes(style)) throw new GameError('invalid');
    this.settings = { ...this.settings, musicStyle: style };
    this.touch();
  }

  requireHost(by) {
    if (by !== this.hostId) throw new GameError('not_host');
  }

  kick(by, playerId) {
    this.requireHost(by);
    if (playerId === by) throw new GameError('not_allowed');
    this.removePlayer(playerId);
  }

  touch() { this.lastActive = Date.now(); }
  destroy() { Object.values(this.timers).forEach(clearTimeout); this.timers = {}; }
}

module.exports = { BaseRoom, GameError, shuffle, clampInt, RECONNECT_GRACE };
