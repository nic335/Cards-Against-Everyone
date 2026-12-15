// Drives simulated "sim" players (dev mode) so a single developer can test full games.
const crypto = require('crypto');

const DELAYS = { fast: [150, 500], normal: [1200, 4000], slow: [3000, 9000] };
const BLANK_TEXTS = {
  en: ['A suspiciously warm sandwich.', 'My browser history.', 'Accidentally replying all.', 'A very confident pigeon.'],
  fr: ['Un sandwich étrangement tiède.', 'Mon historique de navigation.', 'Répondre à tous par erreur.', 'Un pigeon très sûr de lui.'],
};

const pick = (arr) => arr[crypto.randomInt(arr.length)];
const delay = (room, scale = 1) => {
  const [min, max] = DELAYS[room.simSpeed] || DELAYS.normal;
  return Math.round((min + crypto.randomInt(max - min + 1)) * scale);
};

function schedule(room, key, ms, fn, onChange) {
  if (room.timers[key]) return;
  room.timers[key] = setTimeout(() => {
    delete room.timers[key];
    try { fn(); } catch { /* state moved on; the broadcast below reschedules */ }
    onChange(room);
  }, ms);
}

// Before a bot plays, it "browses" then "picks" cards, so the TV shows it like a real player.
function fidget(room, bot, total) {
  const key = `botact-${bot.id}`;
  if (!room.emitActivity || room.timers[key]) return;
  const still = () => room.phase === 'playing' && !bot.submitted && bot.id !== room.czarId;
  room.timers[key] = setTimeout(() => {
    if (still()) room.emitActivity(bot.id, 'scroll', 0);
    room.timers[key] = setTimeout(() => {
      delete room.timers[key];
      if (still()) room.emitActivity(bot.id, 'select', room.black?.pick || 1);
    }, Math.round(total * 0.4));
  }, Math.round(total * 0.25));
}

function driveBots(room, onChange) {
  const humansOnline = [...room.players.values()].some((p) => p.connected && !p.isBot && !p.sim);
  if (!humansOnline) return;
  const bots = [...room.players.values()].filter((p) => p.sim);
  if (!bots.length) return;

  if (room.phase === 'playing') {
    for (const bot of bots) {
      if (bot.id === room.czarId || bot.submitted) continue;
      const ms = delay(room);
      if (!room.timers[`bot-${bot.id}`]) fidget(room, bot, ms);
      schedule(room, `bot-${bot.id}`, ms, () => {
        if (room.phase !== 'playing' || bot.submitted || bot.id === room.czarId) return;
        const n = room.black.pick;
        const hand = [...bot.hand];
        for (let i = hand.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [hand[i], hand[j]] = [hand[j], hand[i]]; }
        hand.length = Math.min(hand.length, n);
        const blanks = Object.fromEntries(hand.filter((c) => c.blank).map((c) => [c.id, pick(BLANK_TEXTS[room.lang] || BLANK_TEXTS.en)]));
        room.submit(bot.id, hand.map((c) => c.id), blanks);
      }, onChange);
    }
  }

  const czar = room.players.get(room.czarId);
  if (room.phase === 'judging' && czar?.sim) {
    const hidden = room.submissions.find((s) => !s.revealed);
    if (hidden) {
      schedule(room, `bot-${czar.id}`, delay(room, 0.5), () => room.reveal(czar.id, hidden.id), onChange);
    } else if (!room.czarChoice) {
      schedule(room, `bot-${czar.id}`, delay(room, 0.6), () => room.setFocus(czar.id, pick(room.submissions).id), onChange);
    } else {
      schedule(room, `bot-${czar.id}`, delay(room, 0.8), () => room.pickWinner(czar.id, room.czarChoice), onChange);
    }
  }
}

module.exports = { driveBots };
