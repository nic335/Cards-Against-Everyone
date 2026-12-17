// Music: Kevin MacLeod (incompetech.com), CC BY 4.0 (titles in README "Credits").
// Each style has two tracks per part of the game: one plays to the end, then the other.
// Files live in /audio/tracks/<name>.mp3, loudness-matched; a track shared by two styles is downloaded once.
// Sound effects are synthesized with Web Audio.
export const STYLES = {
  classic: {
    lobby: ['local-forecast-elevator', 'merry-go'], playing: ['fluffing-a-duck', 'quirky-dog'],
    judging: ['sneaky-snitch', 'amazing-plan'], gameover: ['monkeys-spinning-monkeys', 'happy-alley'],
  },
  lounge: {
    lobby: ['lobby-time', 'airport-lounge'], playing: ['bossa-antigua', 'hep-cats'],
    judging: ['investigations', 'spy-glass'], gameover: ['easy-lemon', 'george-street-shuffle'],
  },
  arcade: {
    lobby: ['pixelland', 'arcadia'], playing: ['itty-bitty-8-bit', 'bit-quest'],
    judging: ['8bit-dungeon-boss', 'space-fighter-loop'], gameover: ['pixel-peeker-polka-faster', 'pixel-peeker-polka-slower'],
  },
  chill: {
    lobby: ['wallpaper', 'fretless'], playing: ['carefree', 'rollin-at-5'],
    judging: ['hackbeat', 'groove-grove'], gameover: ['sidewalk-shade', 'bright-wish'],
  },
  silly: {
    lobby: ['scheming-weasel-faster', 'fun-in-a-bottle'], playing: ['8bit-dungeon-level', 'run-amok'],
    judging: ['investigations', 'hidden-agenda'], gameover: ['carefree', 'spazzmatica-polka'],
  },
  edm: {
    lobby: ['electrodoodle', 'club-diver'], playing: ['pamgaea', 'electro-cabello'],
    judging: ['ouroboros', 'volatile-reaction'], gameover: ['raving-energy', 'neon-laser-horizon'],
  },
  vibes: {
    lobby: ['life-of-riley', 'daily-beetle'], playing: ['feelin-good', 'upbeat-forever'],
    judging: ['funky-chunk', 'funkorama'], gameover: ['beachfront-celebration', 'cheery-monday'],
  },
};
// Which of a part's tracks is up next, per style and part (advances when a track ends).
const turn = {};
const SCENE_VOL = { lobby: 0.55, playing: 0.45, judging: 0.5, gameover: 0.55 };
const FADE = 1.2;

let ctx = null;
let master; let musicBus; let sfxBus; let reverb; let noise;
const players = {};
let key = 'cae.audio';
let isScreen = false;
let scene = null;
let wantMusic = false;
let currentTrack = null;
const listeners = new Set();

// style: 'room' follows the room's music style; any key of STYLES is this player's own choice.
export const settings = { music: 'auto', sfx: true, volume: 0.8, style: 'room' };
let roomStyle = 'classic';
export const getRoomStyle = () => roomStyle;
// The TV screen always follows the room; a player may have picked their own style.
export const currentStyle = () => (!isScreen && STYLES[settings.style] ? settings.style : STYLES[roomStyle] ? roomStyle : 'classic');

export const TITLES = {
  'local-forecast-elevator': 'Local Forecast – Elevator', 'fluffing-a-duck': 'Fluffing a Duck', 'sneaky-snitch': 'Sneaky Snitch',
  'monkeys-spinning-monkeys': 'Monkeys Spinning Monkeys', 'lobby-time': 'Lobby Time', 'bossa-antigua': 'Bossa Antigua',
  investigations: 'Investigations', 'easy-lemon': 'Easy Lemon', pixelland: 'Pixelland', 'itty-bitty-8-bit': 'Itty Bitty 8 Bit',
  '8bit-dungeon-boss': '8bit Dungeon Boss', 'pixel-peeker-polka-faster': 'Pixel Peeker Polka – faster', wallpaper: 'Wallpaper',
  carefree: 'Carefree', hackbeat: 'Hackbeat', 'sidewalk-shade': 'Sidewalk Shade', 'scheming-weasel-faster': 'Scheming Weasel (faster)',
  '8bit-dungeon-level': '8bit Dungeon Level', electrodoodle: 'Electrodoodle', pamgaea: 'Pamgaea', ouroboros: 'Ouroboros',
  'raving-energy': 'Raving Energy', 'life-of-riley': 'Life of Riley', 'feelin-good': 'Feelin Good', 'funky-chunk': 'Funky Chunk',
  'beachfront-celebration': 'Beachfront Celebration',
  'merry-go': 'Merry Go', 'quirky-dog': 'Quirky Dog', 'amazing-plan': 'Amazing Plan', 'happy-alley': 'Happy Alley',
  'airport-lounge': 'Airport Lounge', 'hep-cats': 'Hep Cats', 'spy-glass': 'Spy Glass', 'george-street-shuffle': 'George Street Shuffle',
  arcadia: 'Arcadia', 'bit-quest': 'Bit Quest', 'space-fighter-loop': 'Space Fighter Loop', 'pixel-peeker-polka-slower': 'Pixel Peeker Polka – slower',
  fretless: 'Fretless', 'rollin-at-5': 'Rollin at 5', 'groove-grove': 'Groove Grove', 'bright-wish': 'Bright Wish',
  'fun-in-a-bottle': 'Fun in a Bottle', 'run-amok': 'Run Amok', 'hidden-agenda': 'Hidden Agenda', 'spazzmatica-polka': 'Spazzmatica Polka',
  'club-diver': 'Club Diver', 'electro-cabello': 'Electro Cabello', 'volatile-reaction': 'Volatile Reaction', 'neon-laser-horizon': 'Neon Laser Horizon',
  'daily-beetle': 'Daily Beetle', 'upbeat-forever': 'Upbeat Forever', funkorama: 'Funkorama', 'cheery-monday': 'Cheery Monday',
};
// What is audible right now (null when silent or not started yet).
export const nowPlaying = () => (currentTrack ? { style: currentStyle(), title: TITLES[currentTrack] || currentTrack } : null);
export function setRoomStyle(style) {
  if (!STYLES[style] || style === roomStyle) return;
  roomStyle = style;
  refreshMusic();
  listeners.forEach((fn) => fn());
}

export function configure(opts) {
  key = opts.key || key;
  isScreen = !!opts.screen;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved) Object.assign(settings, saved);
    else if (opts.muted) Object.assign(settings, { music: 'off', sfx: false });
  } catch { /* ignore */ }
}

export function save(patch) {
  Object.assign(settings, patch);
  localStorage.setItem(key, JSON.stringify(settings));
  if (master) master.gain.setTargetAtTime(settings.volume, ctx.currentTime, 0.05);
  refreshMusic();
  listeners.forEach((fn) => fn());
}
// Returns a function that removes the listener.
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
// Called whenever the audible track changes (for "now playing" displays).
const trackListeners = new Set();
export const onTrack = (fn) => { trackListeners.add(fn); return () => trackListeners.delete(fn); };
export const isUnlocked = () => !!ctx && ctx.state === 'running';

function ensureCtx() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = settings.volume; master.connect(ctx.destination);
  musicBus = ctx.createGain(); musicBus.connect(master);
  sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);
  reverb = ctx.createConvolver();
  const len = ctx.sampleRate * 1.6;
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.5;
  }
  reverb.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.25;
  reverb.connect(wet); wet.connect(master);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  // When the browser suspends or resumes audio (tab in the background, phone call, lock screen), bring the music in line.
  ctx.addEventListener('statechange', () => refreshMusic());
  return ctx;
}

export function unlock() {
  if (!ensureCtx()) return;
  if (ctx.state !== 'running') ctx.resume().then(() => { refreshMusic(); listeners.forEach((fn) => fn()); });
  else refreshMusic();
}
['pointerdown', 'keydown', 'touchend'].forEach((ev) => addEventListener(ev, unlock, { capture: true, passive: true }));

// ---------- music ----------
// One player per track, created once and reused. Each player knows by itself whether it should be heard
// (`active`), so refreshMusic() can always bring every player in line with what is wanted, instead of
// trusting a single "current track" that an old play() failure or a skipped fade could leave out of date.
function player(name) {
  if (players[name]) return players[name];
  const el = new Audio(`/audio/tracks/${name}.mp3`);
  el.loop = false;
  el.preload = 'none';
  el.crossOrigin = 'anonymous';
  const gain = ctx.createGain();
  gain.gain.value = 0;
  ctx.createMediaElementSource(el).connect(gain);
  gain.connect(musicBus);
  const p = { name, el, gain, active: false, level: 0, playId: 0, stopTimer: 0 };
  // When a track finishes, the other track of the same part takes over (then back again).
  el.addEventListener('ended', () => {
    if (!p.active) return;
    p.active = false;
    p.level = 0;
    p.gain.gain.cancelScheduledValues(0);
    p.gain.gain.value = 0;
    const k = `${currentStyle()}:${scene}`;
    turn[k] = (turn[k] || 0) + 1;
    refreshMusic();
  });
  players[name] = p;
  return p;
}

function rampTo(p, level) {
  const now = ctx.currentTime;
  const g = p.gain.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(level, now + FADE);
  p.level = level;
}

// Fades a player out and pauses it. Without a running audio context there is nothing to fade with
// (and some browsers then send the element straight to the speakers), so it is paused and muted at once.
function stopPlayer(p, now) {
  p.active = false;
  p.playId++; // a play() still loading must not count any more
  clearTimeout(p.stopTimer);
  if (now || !ctx || ctx.state !== 'running') {
    p.el.pause();
    p.el.muted = true;
    p.gain.gain.cancelScheduledValues(0);
    p.gain.gain.value = 0;
    p.level = 0;
    return;
  }
  if (p.level > 0 || !p.el.paused) rampTo(p, 0);
  p.stopTimer = setTimeout(() => { if (!p.active) { p.el.pause(); p.el.muted = true; } }, FADE * 1000 + 100);
}

function startPlayer(p) {
  clearTimeout(p.stopTimer);
  p.active = true;
  p.el.muted = false;
  const id = ++p.playId;
  p.el.play().catch(() => {
    // Only the latest play() of a player that should still be heard counts; an old one that failed
    // (for example because a fade-out paused it while it was loading) changes nothing.
    if (id !== p.playId || !p.active) return;
    stopPlayer(p, true);
    if (currentTrack === p.name) { currentTrack = null; trackListeners.forEach((fn) => fn()); }
  });
}

// The track for a style and part right now (a part's tracks alternate as each one ends).
function trackFor(style, part) {
  const list = [].concat(STYLES[style]?.[part] || []);
  return list.length ? list[(turn[`${style}:${part}`] || 0) % list.length] : null;
}

export function musicEnabled(screensConnected = 0) {
  if (settings.music === 'off') return false;
  if (settings.music === 'on' || isScreen) return true;
  return screensConnected === 0;
}

let lastScreens = 0;
export function setScene(next, screensConnected = 0) {
  lastScreens = screensConnected;
  scene = next;
  refreshMusic();
}

function refreshMusic() {
  wantMusic = !!scene && musicEnabled(lastScreens);
  const running = !!ctx && ctx.state === 'running';
  // Players are keyed by track, so switching style crossfades to the new style's track for this scene.
  // Coming back to a part resumes its track where it was paused.
  const target = running && wantMusic ? trackFor(currentStyle(), scene) : null;
  // Every other player is silenced, every time: nothing may keep playing once music is off.
  for (const p of Object.values(players)) {
    if (p.name !== target && (p.active || !p.el.paused || p.level > 0)) stopPlayer(p, !running);
  }
  const prev = currentTrack;
  currentTrack = target;
  if (target) {
    const p = player(target);
    const level = SCENE_VOL[scene] ?? 0.5;
    if (!p.active) startPlayer(p);
    if (p.level !== level) rampTo(p, level);
  }
  if (prev !== currentTrack) trackListeners.forEach((fn) => fn());
}

export function duck(seconds = 2, level = 0.25) {
  if (!ctx) return;
  const now = ctx.currentTime;
  musicBus.gain.cancelScheduledValues(now);
  musicBus.gain.setTargetAtTime(level, now, 0.08);
  musicBus.gain.setTargetAtTime(1, now + seconds, 0.4);
}

// ---------- sound effects ----------
function env(g, t0, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
}

function noiseHit(t0, { freq = 2000, q = 1, type = 'bandpass', peak = 0.5, attack = 0.003, decay = 0.1, sweepTo, dest = sfxBus } = {}) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.setValueAtTime(freq, t0); f.Q.value = q;
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t0 + attack + decay);
  const g = ctx.createGain();
  env(g, t0, peak, attack, decay);
  src.connect(f); f.connect(g); g.connect(dest);
  src.loop = true;
  src.start(t0, Math.random() * 0.5);
  src.stop(t0 + attack + decay + 0.05);
}

function tone(t0, { freq = 440, to, type = 'sine', peak = 0.3, attack = 0.005, decay = 0.2, dest = sfxBus, send = false, detune = 0 } = {}) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  o.detune.value = detune;
  if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + attack + decay);
  const g = ctx.createGain();
  env(g, t0, peak, attack, decay);
  o.connect(g); g.connect(dest);
  if (send) g.connect(reverb);
  o.start(t0); o.stop(t0 + attack + decay + 0.05);
}

function brass(t0, freq, dur, peak = 0.12) {
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass'; f.Q.value = 2;
  f.frequency.setValueAtTime(600, t0);
  f.frequency.linearRampToValueAtTime(3200, t0 + 0.06);
  f.frequency.exponentialRampToValueAtTime(1200, t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.04);
  g.gain.setValueAtTime(peak, t0 + dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  f.connect(g); g.connect(sfxBus); g.connect(reverb);
  for (const d of [-8, 0, 8]) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = freq; o.detune.value = d;
    o.connect(f); o.start(t0); o.stop(t0 + dur + 0.05);
  }
}

const SFX = {
  tap: (t) => tone(t, { freq: 700, to: 950, peak: 0.12, decay: 0.05 }),
  select: (t) => { tone(t, { freq: 520, to: 780, peak: 0.16, decay: 0.08 }); noiseHit(t, { freq: 4000, peak: 0.08, decay: 0.03 }); },
  deal: (t) => noiseHit(t, { freq: 1200, sweepTo: 5000, type: 'bandpass', q: 0.8, peak: 0.22, attack: 0.02, decay: 0.12 }),
  play: (t) => { noiseHit(t, { freq: 600, sweepTo: 6000, q: 0.7, peak: 0.3, attack: 0.05, decay: 0.25 }); tone(t + 0.05, { freq: 300, to: 900, peak: 0.08, decay: 0.25 }); },
  flip: (t) => { noiseHit(t, { freq: 2500, sweepTo: 900, q: 1.2, peak: 0.35, attack: 0.002, decay: 0.07 }); noiseHit(t + 0.06, { freq: 3500, q: 2, peak: 0.18, decay: 0.04 }); },
  pop: (t) => tone(t, { freq: 380, to: 900, peak: 0.2, decay: 0.12, send: true }),
  czar: (t) => { tone(t, { freq: 880, peak: 0.18, decay: 0.35, send: true }); tone(t + 0.14, { freq: 1320, peak: 0.16, decay: 0.5, send: true }); },
  error: (t) => tone(t, { freq: 150, type: 'square', peak: 0.08, decay: 0.15 }),
  submitDone: (t) => { tone(t, { freq: 660, peak: 0.12, decay: 0.12 }); tone(t + 0.09, { freq: 990, peak: 0.12, decay: 0.2, send: true }); },
  drumroll: (t, dur = 1.8) => {
    for (let x = 0; x < dur; x += 0.034) {
      const p = 0.06 + 0.3 * (x / dur) ** 1.5;
      noiseHit(t + x, { freq: 1800, q: 0.9, peak: p, decay: 0.05 });
      tone(t + x, { freq: 190, peak: p * 0.4, decay: 0.04, type: 'triangle' });
    }
    noiseHit(t + dur, { freq: 7000, type: 'highpass', peak: 0.35, attack: 0.002, decay: 1.6 });
    tone(t + dur, { freq: 70, to: 40, type: 'sine', peak: 0.5, decay: 0.5 });
  },
  fanfare: (t) => {
    const n = [523.25, 659.25, 783.99];
    n.forEach((f, i) => brass(t + i * 0.12, f, 0.16));
    [523.25, 659.25, 783.99, 1046.5].forEach((f) => brass(t + 0.4, f, 1.1, 0.07));
    noiseHit(t + 0.4, { freq: 6000, type: 'highpass', peak: 0.2, decay: 1.2 });
  },
  // Countdown for a time limit's last seconds: u goes from 0 (10 s left) to 1 (1 s left), so each
  // tick is higher, louder and gets a second beat, like a clock speeding up.
  tick: (t, u = 0) => {
    const f = 880 * 2 ** (u * 0.75);
    tone(t, { freq: f, type: 'square', peak: 0.05 + 0.07 * u, decay: 0.07 });
    noiseHit(t, { freq: 5000, q: 3, peak: 0.12 + 0.12 * u, decay: 0.025 });
    if (u >= 0.5) tone(t + 0.25, { freq: f * 0.75, type: 'square', peak: 0.04 + 0.05 * u, decay: 0.05 });
  },
  timeUp: (t) => {
    tone(t, { freq: 220, to: 110, type: 'sawtooth', peak: 0.18, attack: 0.01, decay: 0.6 });
    tone(t, { freq: 233, to: 116, type: 'sawtooth', peak: 0.14, attack: 0.01, decay: 0.6 });
  },
  // An emoji reaction: a soft bubble pop, its pitch set by which emoji (i = 0..7).
  react: (t, i = 0) => tone(t, { freq: 500 + i * 70, to: 900 + i * 90, peak: 0.1, decay: 0.09, send: true }),
  // Sparkle: a few quick high chimes.
  sparkle: (t) => [1568, 2093, 2637, 3136].forEach((f, i) => tone(t + i * 0.045, { freq: f, peak: 0.05, decay: 0.18, send: true })),
  // Win streak: a rising arpeggio that gets longer with the streak.
  streak: (t, n = 2) => {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568];
    notes.slice(0, Math.min(notes.length, n + 2)).forEach((f, i) => tone(t + i * 0.08, { freq: f, type: 'triangle', peak: 0.13, decay: 0.25, send: true }));
  },
  firework: (t) => {
    noiseHit(t, { freq: 400, sweepTo: 2500, q: 0.6, peak: 0.12, attack: 0.15, decay: 0.05 });
    noiseHit(t + 0.2, { freq: 900, type: 'lowpass', peak: 0.4, attack: 0.002, decay: 0.5 });
    noiseHit(t + 0.22, { freq: 6000, type: 'highpass', peak: 0.12, decay: 0.9 });
  },
  // Your turn to judge: a big low swell under the czar chime.
  czarBig: (t) => { tone(t, { freq: 110, to: 220, type: 'sawtooth', peak: 0.06, attack: 0.25, decay: 0.4 }); SFX.czar(t + 0.2); },
  // A new round: a quick card riffle.
  shuffle: (t) => { for (let i = 0; i < 9; i++) noiseHit(t + i * 0.035, { freq: 1800 + i * 250, q: 1.5, peak: 0.12, decay: 0.03 }); },
  sad: (t) => [392, 370, 349, 330].forEach((f, i) => tone(t + i * 0.28, { freq: f, type: 'triangle', peak: 0.15, decay: i === 3 ? 0.9 : 0.26, send: true })),
};

export function sfx(name, ...args) {
  if (!settings.sfx || !ensureCtx() || ctx.state !== 'running' || !SFX[name]) return;
  SFX[name](ctx.currentTime + 0.01, ...args);
}
