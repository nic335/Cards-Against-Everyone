// Every game the site can host. A room plays one of them; the home screen's game switch picks
// which one "Create a game" makes, and the host can switch the room's game from the lobby
// (everyone keeps their seat). To add a game: write a room class (see base.js and president.js),
// add it here, give it a screen in public/js (like president.js) and its strings in i18n.js.
const { Room } = require('../game');
const { driveBots } = require('../bots');
const { PresidentRoom } = require('./president');
const { DominoesRoom } = require('./dominoes');
const { LastCardRoom } = require('./lastcard');
const { GoFishRoom } = require('./gofish');
const { CheatRoom } = require('./cheat');
const { HeartsRoom } = require('./hearts');

const GAMES = {
  cah: {
    Room,
    maxSeats: 16,
    drive: (room, onChange) => driveBots(room, onChange),
    // Cards Against Humanity's Room keeps its own player fields (it predates BaseRoom).
    adopt(room, old) {
      if (old.isBot && !old.sim) return null; // other games' bots have no place here (only Rando, added at start)
      const p = { id: old.id, token: old.token, name: old.name, connected: old.connected, joinedAt: old.joinedAt, socketId: old.socketId, score: 0, hand: [], submitted: null };
      if (old.sim) { p.sim = true; delete p.token; }
      room.players.set(p.id, p);
      room.order.push(p.id);
      return p;
    },
  },
  president: {
    Room: PresidentRoom,
    maxSeats: 8,
    drive: (room, onChange) => room.driveBots(onChange),
    adopt: (room, old) => (old.id === 'rando' ? null : room.adoptPlayer(old)),
  },
  dominoes: {
    Room: DominoesRoom,
    maxSeats: 8, // Mexican Train; the classic game seats 4
    drive: (room, onChange) => room.driveBots(onChange),
    adopt: (room, old) => (old.id === 'rando' || (old.isBot && room.players.size >= 4) ? null : room.adoptPlayer(old)), // 4 seats: extra bots stay behind
  },
  lastcard: {
    Room: LastCardRoom,
    maxSeats: 10,
    drive: (room, onChange) => room.driveBots(onChange),
    adopt: (room, old) => (old.id === 'rando' ? null : room.adoptPlayer(old)),
  },
  gofish: {
    Room: GoFishRoom,
    maxSeats: 6,
    drive: (room, onChange) => room.driveBots(onChange),
    // Bots come along only while every person still has a seat (Go Fish seats 6).
    adopt(room, old, from) {
      if (old.id === 'rando') return null;
      if (old.isBot && !old.sim) {
        const people = [...from.players.values()].filter((p) => !p.isBot || p.sim).length;
        const bots = [...room.players.values()].filter((p) => p.isBot && !p.sim).length;
        if (people + bots >= 6) return null;
      }
      return room.adoptPlayer(old);
    },
  },
  cheat: {
    Room: CheatRoom,
    maxSeats: 10,
    drive: (room, onChange) => room.driveBots(onChange),
    adopt: (room, old) => (old.id === 'rando' ? null : room.adoptPlayer(old)),
  },
  hearts: {
    Room: HeartsRoom,
    maxSeats: 6,
    drive: (room, onChange) => room.driveBots(onChange),
    // Bots come along only while every person still has a seat (Hearts seats 6).
    adopt(room, old, from) {
      if (old.id === 'rando') return null;
      if (old.isBot && !old.sim) {
        const people = [...from.players.values()].filter((p) => !p.isBot || p.sim).length;
        const bots = [...room.players.values()].filter((p) => p.isBot && !p.sim).length;
        if (people + bots >= 6) return null;
      }
      return room.adoptPlayer(old);
    },
  },
};
const GAME_IDS = Object.keys(GAMES);
const gameOf = (room) => room.game || 'cah';

function createRoom(game, code, lang, onChange) {
  const def = GAMES[game] || GAMES.cah;
  return new def.Room(code, lang, onChange);
}

// The same room (code, people, host, music, public listing) playing another game, from the lobby.
function switchGame(old, game, onChange) {
  const room = createRoom(game, old.code, old.lang, onChange);
  for (const id of old.order) {
    const p = old.players.get(id);
    if (p) GAMES[game].adopt(room, p, old);
  }
  const host = room.players.get(old.hostId);
  room.hostId = host && !host.isBot && !host.sim ? host.id : null;
  if (!room.hostId) room.reassignHost();
  room.settings = {
    ...room.settings,
    musicStyle: old.settings.musicStyle,
    public: old.settings.public,
  };
  room.simSpeed = old.simSpeed;
  room.screens = old.screens;
  room.createdAt = old.createdAt;
  old.destroy();
  // Players who had dropped out get their grace period (and the host theirs) again in the new room.
  for (const p of room.players.values()) if (!p.connected && !p.isBot && !p.sim) room.setConnected(p.id, false);
  return room;
}

const drive = (room, onChange) => GAMES[gameOf(room)]?.drive(room, onChange);

module.exports = { GAMES, GAME_IDS, gameOf, createRoom, switchGame, drive };
