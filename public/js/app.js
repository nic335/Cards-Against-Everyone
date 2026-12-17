import { t, tErr, getLang, setLang } from './i18n.js';
import { burst, fireworks } from './confetti.js';
import * as fx from './fx.js';
import * as pres from './president.js';
import * as fish from './gofish.js';
import * as cheat from './cheat.js';
import * as hearts from './hearts.js';
import * as lastcard from './lastcard.js';
import * as dom from './dominoes.js';
import * as audio from './audio.js';
import { initCast, castRoom, castStatus, castDevice, onCastChange, toggleCast } from './cast.js';
import {
  $, esc, h, vibrate, randomId, ICONS, avatar, nameHue, hashStr, blackHTML, cardHTML, backHTML, setBlackAnswers,
  keyed, createSub, updateSub, toast, sheet, confirmSheet, promptSheet, enhanceScrollers,
} from './ui.js';

// ---------- seats (several independent players in one browser, for the dev simulator) ----------
const params = new URLSearchParams(location.search);
const SEAT = params.get('seat');
const WATCH = params.get('watch')?.toUpperCase() || null;
const CAST = !!WATCH && params.get('cast') === '1'; // running on a Chromecast (inside /cast.html)
if (WATCH && ['en', 'fr'].includes(params.get('lang'))) setLang(params.get('lang'), false);
const prefix = SEAT ? `cae.s${SEAT}.` : 'cae.';
const ls = {
  get: (k) => localStorage.getItem(prefix + k),
  set: (k, v) => localStorage.setItem(prefix + k, v),
  del: (k) => localStorage.removeItem(prefix + k),
};
if (params.has('dev')) ls.set('dev', JSON.stringify({ key: params.get('dev') || '' }));

const store = {
  get name() { return ls.get('name') || ''; },
  set name(v) { ls.set('name', v); },
  get session() { try { return JSON.parse(ls.get('session')); } catch { return null; } },
  set session(v) { if (v) ls.set('session', JSON.stringify(v)); else ls.del('session'); },
  get device() {
    let d = ls.get('device');
    if (!d) { d = randomId(); ls.set('device', d); }
    return d;
  },
  get dev() { try { return JSON.parse(ls.get('dev')); } catch { return null; } },
};

// The TV screen keeps its own sound settings, so a player's choices in the same browser
// (music off, their own style) never leak onto the TV. The TV always plays the room's music.
audio.configure({ key: WATCH ? 'cae.tv.audio' : `${prefix}audio`, screen: !!WATCH, muted: params.get('mute') === '1' });

// Lobby and home on a computer scale up with the window, so a big monitor or a zoomed-out browser
// isn't left with a small column in the middle. Width decides, capped by height so the lobby's
// settings stay mostly in view. The layout is designed for about 1560 x 820.
function fitPage() {
  const k = Math.max(1, Math.min(innerWidth / 1560, innerHeight / 820));
  document.documentElement.style.setProperty('--fit', k.toFixed(3));
}
fitPage();
addEventListener('resize', fitPage);

function setUrl(mut) {
  const u = new URL(location.href);
  mut(u.searchParams);
  ['name', 'create', 'join', 'bots', 'mute'].forEach((k) => u.searchParams.delete(k));
  history.replaceState(null, '', u);
}

// ---------- games ----------
// The games a room can play (see server/games/index.js). The home screen's switch picks the one
// "Create a game" makes; the host can change a room's game from the lobby. To add one: a server
// room class, a screen module like president.js, an entry here and its strings in i18n.js.
const GAMES = [
  { id: 'cah', icon: '🃏' },
  { id: 'president', icon: '👑' },
  { id: 'gofish', icon: '🐟' },
  { id: 'cheat', icon: '🤥' },
  { id: 'hearts', icon: '♥️' },
  { id: 'lastcard', icon: '🌈' },
  { id: 'dominoes', icon: '<i class="d-ico"></i>' },
];
const gameOf = (s) => s?.game || 'cah';
// The card table games (everything but Cards Against Humanity): each one's screen module.
const TABLE_GAMES = { president: pres, lastcard, dominoes: dom, gofish: fish, cheat, hearts };
const tableGame = (s) => TABLE_GAMES[gameOf(s)] || null;
const gameIcon = (id) => GAMES.find((g) => g.id === id)?.icon || '🃏';
// The title for a game: the site's own name for Cards Against Humanity, the game's name for the others
// (with the site's name as a small line above it). Every game in GAMES gets it from its game_<id> string.
const gameTitle = (id) => (id === 'cah' ? t('appName') : t(`game_${id}`));
function logoHTML(id) {
  const words = gameTitle(id).split(' ');
  const main = words.length > 2 ? `${esc(words.slice(0, 2).join(' '))}<br>${esc(words.slice(2).join(' '))}` : esc(words.join(' '));
  return `<h1 class="logo">${id === 'cah' ? '' : `<small class="logo-kicker">${esc(t('appName'))}</small>`}${main}</h1>`;
}
// The browser tab says which game is on: the room's, or the one picked on the home screen.
function syncDocTitle() {
  const id = state ? gameOf(state) : homeGame.get();
  const title = id === 'cah' ? t('appName') : `${gameTitle(id)} · ${t('appName')}`;
  if (document.title !== title) document.title = title;
  // The TV keeps its header when the host switches games, so its title follows here.
  document.querySelectorAll('[data-game-title]').forEach((e) => { if (e.textContent !== gameTitle(id)) e.textContent = gameTitle(id); });
  document.querySelectorAll('[data-game-logo]').forEach((e) => { if (e.dataset.gameLogo !== id) { e.dataset.gameLogo = id; e.innerHTML = logoHTML(id); } });
}
const homeGame = {
  get: () => (GAMES.some((g) => g.id === localStorage.getItem('cae.game')) ? localStorage.getItem('cae.game') : 'cah'),
  set: (id) => localStorage.setItem('cae.game', id),
};

// ---------- socket ----------
// A Chromecast gets a watch-only pass for its room (?st=) from the phone that cast it.
const SCREEN_PASS = WATCH ? params.get('st') : null;
const socket = io({ transports: ['websocket', 'polling'], auth: SCREEN_PASS ? { watch: WATCH, screenToken: SCREEN_PASS } : {} });
// The site password is on, and this browser (outside the LAN) hasn't entered it yet.
let locked = false;
socket.on('connect_error', (e) => {
  if (e.message !== 'password_required' || locked) return;
  locked = true;
  $('#conn').classList.add('hidden');
  render();
});
let state = null;
let prevState = null;
let watchError = null;
const dev = { enabled: false };

function emit(event, payload = {}) {
  return new Promise((resolve) => {
    socket.timeout(8000).emit(event, payload, (err, res) => resolve(err ? { ok: false, error: 'network' } : res));
  });
}
async function act(event, payload) {
  const res = await emit(event, payload);
  if (!res.ok) { toast(tErr(res.error), 'err'); vibrate(80); audio.sfx('error'); }
  return res;
}
function onJoined(res) {
  store.session = { code: res.code, token: res.token };
  setUrl((p) => p.set('room', res.code));
  if (window.parent !== window) window.parent.postMessage({ type: 'cae:joined', seat: SEAT, code: res.code }, location.origin);
}

// ---------- one game per browser ----------
// Every tab of this browser shares the saved session. A second tab (opened to browse the Card
// Workshop, say) asks the others first and leaves the game where it is. A tab that loses the game
// to another tab or device keeps the session, so "Play here" can take it back.
let bumped = null; // { code } while this tab's game is being played somewhere else
let takeOver = false;
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('cae.tabs') : null;
tabs?.addEventListener('message', ({ data: m }) => {
  if (m?.type === 'who' && m.prefix === prefix && state?.me && store.session?.token === m.token) {
    tabs.postMessage({ type: 'here', prefix, token: m.token });
  }
});
function openInAnotherTab(token) {
  if (!tabs) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onMsg = ({ data: m }) => { if (m?.type === 'here' && m.prefix === prefix && m.token === token) done(true); };
    const done = (v) => { clearTimeout(timer); tabs.removeEventListener('message', onMsg); resolve(v); };
    const timer = setTimeout(() => done(false), 300);
    tabs.addEventListener('message', onMsg);
    tabs.postMessage({ type: 'who', prefix, token });
  });
}
function bump() {
  if (!store.session) return;
  bumped = { code: store.session.code };
  state = null;
  $('#conn').classList.add('hidden');
  redrawHome();
}
function redrawHome() { if (current?.key === 'home') current = null; render(); }
async function resumeSession() {
  const res = await emit('room:resume', store.session);
  if (res.ok) { bumped = null; return true; }
  store.session = null; state = null; bumped = null; redrawHome();
  return false;
}
function playHere() {
  if (socket.connected) { resumeSession(); return; }
  takeOver = true;
  socket.connect();
}

let autoTried = false;
async function autoJoin() {
  if (autoTried || state) return;
  autoTried = true;
  const name = params.get('name');
  if (!name) return;
  store.name = name;
  let res = null;
  if (params.get('create')) res = await act('room:create', { name, lang: getLang(), game: params.get('game') || homeGame.get() });
  else if (params.get('join')) res = await act('room:join', { name, code: params.get('join') });
  if (!res?.ok) return;
  onJoined(res);
  if (params.get('bots')) await act('dev:addBots', { count: +params.get('bots') });
}

socket.on('connect', async () => {
  $('#conn').classList.add('hidden');
  if (store.dev) {
    const r = await emit('dev:auth', { key: store.dev.key });
    dev.enabled = r.ok;
    if (!r.ok && params.has('dev')) toast(tErr(r.error), 'err');
    renderDevButton();
  }
  if (WATCH) {
    const r = await emit('room:watch', { code: WATCH });
    watchError = r.ok ? null : r.error;
    render();
    return;
  }
  const s = store.session;
  if (s) {
    const skipCheck = takeOver;
    takeOver = false;
    if (!skipCheck && !state && await openInAnotherTab(s.token)) { bump(); return; }
    if (await resumeSession()) return;
  }
  autoJoin();
});
socket.on('disconnect', (reason) => {
  // The server only hangs up on a player when their game was opened in another tab or device.
  if (reason === 'io server disconnect') { if (!bumped) bump(); return; }
  const c = $('#conn'); c.textContent = t('reconnecting'); c.classList.remove('hidden');
});
socket.on('state', (s) => { prevState = state; state = s; render(); });
// ---------- play/judge time limit ----------
// The server sends the time left (turnEndsIn, ms); every [data-turn-clock] element counts it down.
let turnDeadline = null;
let lastTick = null;
const fmtClock = (ms) => { const sec = Math.ceil(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
const fmtTurnTime = (v) => (!v ? t('off') : v >= 60 && v % 60 === 0 ? `${v / 60} min` : `${v} s`);
function tickClocks() {
  const left = turnDeadline === null ? null : Math.max(0, turnDeadline - Date.now());
  document.querySelectorAll('[data-turn-clock]').forEach((n) => {
    n.classList.toggle('hidden', left === null);
    n.classList.toggle('low', left !== null && left <= 10000);
    const html = left === null ? '' : `<span class="ic">⏱</span><b>${fmtClock(left)}</b>`;
    if (n.innerHTML !== html) n.innerHTML = html;
  });
  // The last 10 seconds tick (faster and higher toward the end), then a buzzer at zero.
  const urgent = left !== null && left <= 10000 && onTheClock();
  fx.glow('danger', urgent && left > 0);
  if (left === null || left > 10000) { lastTick = null; return; }
  const sec = Math.ceil(left / 1000);
  const key = `${state?.round}:${state?.phase}:${state?.moveNo ?? ''}:${sec}`;
  if (key === lastTick) return;
  lastTick = key;
  if (tableGame(state) && !urgent) return; // a clock on every move: only tick for whoever has to play
  if (sec > 0) audio.sfx('tick', (10 - sec) / 9); else audio.sfx('timeUp');
  // The last three seconds count down in big numbers for whoever still has to act (and the TV).
  if (urgent && sec > 0 && sec <= 3) fx.countdown(sec);
  if (urgent && sec === 0) fx.shake($('#app'));
}
// Whether this screen is the one the clock is waiting on: a player who hasn't played, the judge, or the TV.
function onTheClock() {
  if (!state) return false;
  if (WATCH) return true;
  const meId = state.me?.id;
  if (tableGame(state)?.onTheClock) return tableGame(state).onTheClock(state);
  if (gameOf(state) === 'president') {
    if (state.phase === 'playing') return state.turn === meId;
    return state.phase === 'swapping' && state.me?.swap?.role === 'high' && !state.me.swap.done;
  }
  if (gameOf(state) === 'gofish') return state.phase === 'playing' && state.turn === meId;
  if (state.phase === 'playing') return state.czarId !== meId && !state.me?.submitted;
  if (state.phase === 'judging') return state.czarId === meId;
  return false;
}
socket.on('state', (s) => {
  // The server usually moves on a moment before this screen's clock reaches zero: buzz anyway.
  const ended = turnDeadline !== null && lastTick && !lastTick.endsWith(':0') && turnDeadline - Date.now() < 1500
    && (s.turnEndsIn == null || s.phase !== prevState?.phase || s.round !== prevState?.round);
  if (ended) audio.sfx('timeUp');
  turnDeadline = s.turnEndsIn == null ? null : Date.now() + s.turnEndsIn;
  tickClocks();
});
setInterval(tickClocks, 250);
// ---------- hand activity for the TV screen ----------
// Tells the TV what this player is doing with their hand (never which cards), throttled.
let actTimer = null;
let actQueued = null;
let actLast = 0;
function handActivity(kind) {
  if (!state?.screens || state.phase !== 'playing') return; // only matters while a TV is watching
  // A bit of scrolling never hides a pick, swap or write that is still waiting to be sent.
  if (!(kind === 'scroll' && actQueued && actQueued.kind !== 'scroll')) actQueued = { kind, selected: ui.selected.length };
  else actQueued.selected = ui.selected.length;
  const send = () => { actTimer = null; actLast = Date.now(); if (actQueued) socket.emit('hand:activity', actQueued); actQueued = null; };
  const wait = 250 - (Date.now() - actLast);
  if (wait <= 0) send(); else if (!actTimer) actTimer = setTimeout(send, wait);
}

// ---------- card library data (live) ----------
const lib = { cards: null, packsKey: '', presence: [], loading: false };
const libOn = () => !!state?.settings?.cardEditing && !!state.me;
socket.on('lib:presence', (list) => { lib.presence = list; refreshLibrary(); });
socket.on('lib:card', (card) => {
  if (!lib.cards) return;
  const i = lib.cards.findIndex((c) => c.key === card.key);
  if (card.deleted) { if (i >= 0) lib.cards.splice(i, 1); } else if (i >= 0) lib.cards[i] = card; else lib.cards.unshift(card);
  refreshLibrary();
});
function refreshLibrary() {
  if (current?.key === 'library' || current?.key === 'lobby') current.update?.();
  libSheet?.refresh();
}
async function loadLibrary(force) {
  const key = JSON.stringify(state.settings.packs);
  if (!force && (lib.cards && lib.packsKey === key)) return;
  if (lib.loading) return;
  lib.loading = true;
  const res = await emit('lib:list');
  lib.loading = false;
  if (!res.ok) return;
  lib.cards = res.cards;
  lib.packsKey = key;
  refreshLibrary();
}
let presenceTimer = null;
let presenceQueued = null;
// Presence updates are throttled (they are sent while typing) but the last one always goes out.
function sendPresence(p, now = false) {
  presenceQueued = p;
  if (now) { clearTimeout(presenceTimer); presenceTimer = null; emit('lib:presence', presenceQueued || {}); return; }
  if (presenceTimer) return;
  presenceTimer = setTimeout(() => { presenceTimer = null; emit('lib:presence', presenceQueued || {}); }, 120);
}
let libSheet = null; // the open card/create sheet, so it can follow live changes

socket.on('kicked', ({ reason }) => {
  if (reason === 'other_device') { bump(); return; } // keep the session: the other tab is using it
  store.session = null; state = null; render();
  toast(t('kicked'), 'err');
});

// ---------- rendering ----------
let current = null; // { key, el, update }
const ui = { selected: [], blanks: {}, focusSub: null, peek: null, packs: null, round: 0 };
const SUSPENSE_MS = 1900;
const FINAL_HOLD_MS = 3200;
const reveal = { suspenseUntil: 0, finalUntil: 0 };
const revealReady = () => Date.now() >= reveal.suspenseUntil;
const holdingFinal = () => state?.phase === 'gameOver' && !!state.winner && Date.now() < reveal.finalUntil;
const quipFor = (s) => { const q = t('quips'); return q[hashStr(`${s.code}|${s.round}|${s.winner?.name}`) % q.length]; };

function screenKey() {
  if (locked) return 'lock';
  if (WATCH) return tableGame(state) ? `pgame-${gameOf(state)}` : 'stream';
  if (location.hash === '#/workshop') return 'workshop';
  if (!state) return 'home';
  if (location.hash === '#/library' && libOn()) return 'library';
  if (state.phase === 'lobby') return tableGame(state) ? `lobby-${gameOf(state)}` : 'lobby'; // a new game: a new lobby
  if (state.phase === 'gameOver' && !holdingFinal()) return 'over';
  return tableGame(state) ? `pgame-${gameOf(state)}` : 'game';
}

const presApi = { getState: () => state, act, leaveGame: () => leaveGame(), soundButton: (id) => soundButton(id), bindSound: (r) => bindSound(r), WATCH };
const screens = {
  lock: Lock, home: Home, lobby: Lobby, game: Game, over: GameOver, workshop: Workshop, stream: Stream, library: Library,
  'pgame-president': () => pres.Table(presApi), 'lobby-president': Lobby,
  'pgame-lastcard': () => lastcard.Table(presApi), 'lobby-lastcard': Lobby,
  'pgame-dominoes': () => dom.Table(presApi), 'lobby-dominoes': Lobby,
  'pgame-gofish': () => fish.Table({ ...presApi, podiumHTML, animatePodium }), 'lobby-gofish': Lobby,
  'pgame-cheat': () => cheat.Table({ ...presApi, podiumHTML, animatePodium }), 'lobby-cheat': Lobby,
  'pgame-hearts': () => hearts.Table(presApi), 'lobby-hearts': Lobby,
};

function render() {
  // Start the drumroll before drawing, so the first frame with a winner still hides it.
  if (state?.winner && prevState && prevState !== state && !prevState.winner) startSuspense(state.phase === 'gameOver');
  const key = screenKey();
  if (!current || current.key !== key) {
    current?.destroy?.();
    const app = $('#app');
    const scr = screens[key]();
    app.replaceChildren(scr.el);
    current = { key, ...scr };
    window.scrollTo(0, 0);
  }
  current.update?.();
  enhanceScrollers(current.el);
  document.body.dataset.screen = key;
  syncDocTitle();
  document.body.dataset.phase = state?.phase || '';
  reactButton(key);
  effects();
  if (!WATCH) castRoom(state?.me ? state.code : null, getLang());
}
if (!WATCH) initCast();
window.addEventListener('hashchange', render);

const STYLE_KEYS = Object.keys(audio.STYLES);
const styleName = (k) => t(`style_${k}`);
const styleOptions = (selected) => STYLE_KEYS.map((k) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${esc(styleName(k))}</option>`).join('');

function sceneMusic() {
  if (!state) { audio.setScene(null); return; }
  audio.setRoomStyle(state.settings?.musicStyle);
  const ph = state.phase;
  const scene = ph === 'lobby' ? 'lobby' : ph === 'playing' ? 'playing' : ph === 'gameOver' && !holdingFinal() ? 'gameover' : 'judging';
  audio.setScene(scene, state.screens || 0);
}
audio.onChange(sceneMusic);

function startSuspense(final) {
  reveal.suspenseUntil = Date.now() + SUSPENSE_MS;
  reveal.finalUntil = final ? reveal.suspenseUntil + FINAL_HOLD_MS : 0;
  audio.duck(SUSPENSE_MS / 1000 + 3, 0.2);
  audio.sfx('drumroll', SUSPENSE_MS / 1000 - 0.05);
  setTimeout(() => {
    const w = state?.winner;
    const mine = !!w && w.playerId === state?.me?.id;
    audio.sfx(w?.playerId === 'rando' ? 'sad' : 'fanfare');
    burst(final ? 320 : mine || WATCH ? 220 : 90);
    vibrate(mine ? [60, 40, 120] : 40);
    render();
    celebrate(w, mine, final);
  }, SUSPENSE_MS);
  if (final) setTimeout(() => { burst(260); render(); }, SUSPENSE_MS + FINAL_HOLD_MS);
}

// The extras on top of the winner's reveal: a spotlight, sparkles on the winning card, emoji rain,
// a "+1" on your score, win streaks, and fireworks when it wins the game.
function celebrate(w, mine, final) {
  if (!w) return;
  fx.spotlight(2200);
  const rando = w.playerId === 'rando';
  setTimeout(() => fx.sparkle($('.sub.winner'), 18), 120);
  if (rando) fx.rain(['🤖', '😭', '🌧️', '🙃'], 26);
  else if (mine) {
    fx.rain(['🏆', '🎉', '⭐', '😂', '👑'], 34);
    fx.glow('gold', true, 2800);
    setTimeout(() => fx.floatText($('#scores'), '+1', 'gold'), 350);
  } else if (WATCH) fx.rain(['🎉', '😂', '🔥', '👏'], 30);
  const n = rando ? 0 : fx.noteWin(w.playerId, state.round);
  if (n >= 2) {
    setTimeout(() => {
      const text = mine ? t('streakYou', n) : t(n >= 3 ? 'streakHot3' : 'streakHot', w.name, n);
      fx.banner(`<span class="fx-flame">🔥</span><b>${esc(text)}</b>`, { kind: 'streak', ms: 2200 });
      audio.sfx('streak', n);
      if (!fx.calm()) fx.rain(['🔥'], 14 + n * 4, 900);
    }, 1100);
  }
  if (final) fireworks(WATCH ? 10 : 7, 3000, () => audio.sfx('firework'));
}

// Emoji reactions: a small button on the side opens a tray; everyone in the room (and the TV) sees them float up.
let reactEl = null;
function reactButton(key) {
  const show = !WATCH && !!state?.me && (key === 'over' || key === 'game' || key.startsWith('lobby') || key.startsWith('pgame'));
  if (!show) { reactEl?.classList.add('hidden'); return; }
  if (!reactEl) {
    reactEl = h(`<div class="react-dock"><div class="react-tray" role="group" aria-label="${esc(t('reactions'))}">
      ${fx.REACTIONS.map((e, i) => `<button data-i="${i}" aria-label="${e}">${e}</button>`).join('')}</div>
      <button class="react-fab" aria-label="${esc(t('reactions'))}" aria-expanded="false">😀</button></div>`);
    const fab = $('.react-fab', reactEl);
    fab.onclick = () => {
      if (reactDrag.moved) { reactDrag.moved = false; return; } // the end of a drag isn't a tap
      const open = reactEl.classList.toggle('open'); fab.setAttribute('aria-expanded', String(open)); audio.sfx('tap');
    };
    dragReactDock(reactEl, fab);
    reactEl.querySelectorAll('[data-i]').forEach((b) => {
      b.onclick = () => {
        socket.emit('game:react', { emoji: fx.REACTIONS[+b.dataset.i] });
        vibrate(8);
        b.classList.remove('sent'); void b.offsetWidth; b.classList.add('sent');
      };
    });
    document.body.appendChild(reactEl);
  }
  reactEl.classList.remove('hidden');
}
// The 😀 button can be dragged anywhere along the left or right edge (it snaps to the nearer one).
// The spot is kept on this device as { side, y } with y a fraction of the screen's height.
const reactDrag = { moved: false };
function placeReactDock(dock, pos) {
  if (!pos) return;
  const y = Math.max(70, Math.min(innerHeight - 70, pos.y * innerHeight));
  dock.classList.add('placed');
  dock.classList.toggle('left', pos.side === 'left');
  dock.style.top = `${y - 22}px`;
  dock.style.left = pos.side === 'left' ? '10px' : 'auto';
  dock.style.right = pos.side === 'left' ? 'auto' : '10px';
}
function savedReactPos() {
  try { const p = JSON.parse(ls.get('reactPos')); return p && typeof p.y === 'number' ? p : null; } catch { return null; }
}
function dragReactDock(dock, fab) {
  placeReactDock(dock, savedReactPos());
  addEventListener('resize', () => placeReactDock(dock, savedReactPos()));
  let start = null;
  fab.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    reactDrag.moved = false;
    // Keep getting the pointer's moves even when a quick drag leaves the button behind.
    try { fab.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
  });
  fab.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (!reactDrag.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8) return;
    if (!reactDrag.moved) {
      reactDrag.moved = true;
      dock.classList.remove('open');
      fab.setAttribute('aria-expanded', 'false');
      dock.classList.add('dragging');
    }
    // While dragging, the button follows the finger freely; it snaps to an edge on release.
    dock.classList.remove('left');
    // The button is the dock's right end (the closed tray sits to its left), so place it by its right side.
    dock.style.right = `${Math.max(0, Math.min(innerWidth - 44, innerWidth - e.clientX - 22))}px`;
    dock.style.left = 'auto';
    dock.style.top = `${Math.max(0, Math.min(innerHeight - 44, e.clientY - 22))}px`;
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    dock.classList.remove('dragging');
    if (!reactDrag.moved) return;
    const pos = { side: e.clientX < innerWidth / 2 ? 'left' : 'right', y: Math.max(0, Math.min(1, e.clientY / innerHeight)) };
    ls.set('reactPos', JSON.stringify(pos));
    placeReactDock(dock, pos);
    vibrate(10);
    audio.sfx('tap');
    // A touch drag may not be followed by a click: don't let the flag swallow the next real tap.
    setTimeout(() => { reactDrag.moved = false; }, 400);
  };
  fab.addEventListener('pointerup', end);
  fab.addEventListener('pointercancel', end);
}
socket.on('game:reaction', ({ name, emoji, playerId } = {}) => {
  const i = fx.REACTIONS.indexOf(emoji);
  if (i < 0) return;
  fx.floatEmoji(emoji, playerId === state?.me?.id ? t('you') : name);
  audio.sfx('react', i);
});

function effects() {
  sceneMusic();
  if (!state || !prevState || prevState === state) return;
  const p = prevState;
  prevState = state;
  const meId = state.me?.id;
  if (state.players.length > p.players.length) {
    audio.sfx('pop');
    if (state.phase === 'lobby') for (const x of state.players) if (!p.players.some((y) => y.id === x.id) && x.id !== meId) fx.floatEmoji('👋', x.name);
  }
  if (gameOf(state) !== gameOf(p)) { toast(t('gameSwitched', t(`game_${gameOf(state)}`))); audio.sfx('shuffle'); return; }
  if (tableGame(state)) { tableGame(state).effects(state, p, { WATCH }); return; }
  if (state.phase === 'playing' && p.phase !== 'playing' && p.phase !== 'judging' && p.phase !== 'roundEnd') fx.resetStreak();
  if (current?.key === 'library' && p.phase === 'lobby' && state.phase === 'playing') { toast(t('gameStartedLib')); vibrate([30, 40, 30]); }
  if (state.dump && p.dump) {
    if (state.dump.count > p.dump.count) {
      if (!WATCH) toast(t('dumpDone'));
      audio.sfx('deal');
      vibrate([30, 40, 30, 40, 60]);
    } else {
      const nameById = (id) => state.players.find((x) => x.id === id)?.name || '?';
      for (const id of state.dump.votes) {
        if (!p.dump.votes.includes(id) && id !== meId) { toast(t('dumpVoted', nameById(id), state.dump.votes.length, state.dump.needed)); audio.sfx('tap'); }
      }
      for (const id of p.dump.votes) {
        if (!state.dump.votes.includes(id) && id !== meId && state.players.some((x) => x.id === id && x.connected)) toast(t('dumpUnvoted', nameById(id)));
      }
    }
  }
  if (state.phase === 'playing' && state.round !== p.round) {
    audio.sfx('deal');
    audio.sfx('shuffle');
    const czarName = state.players.find((x) => x.id === state.czarId)?.name || '?';
    if (state.czarId === meId) {
      audio.sfx('czarBig'); vibrate([30, 60, 30]);
      fx.banner(`<span class="fx-crown">${ICONS.crown}</span><b>${esc(t('youAreCzar'))}</b><small>${esc(t('czarWait'))}</small>`, { kind: 'czar', ms: 2000 });
      fx.glow('czar', true, 2400);
    } else if (!WATCH) {
      fx.banner(`<small>${esc(t('roundOf', state.round))}</small><b>${esc(t('czarRound', czarName))}</b>`, { kind: 'round', ms: 1500 });
    }
  } else if (state.phase === 'playing' && state.submissionCount > p.submissionCount) {
    audio.sfx(WATCH ? 'deal' : 'tap');
    if (!WATCH) setTimeout(() => fx.sparkle($('#pile'), 6), 300);
  }
  // The judge dropped out: say what happened instead of silently moving on.
  const n = state.notice;
  if (n && JSON.stringify(n) !== JSON.stringify(p.notice)) {
    const msg = n.kind === 'judgeHandoff' ? (meId && state.czarId === meId ? t('noticeYouJudge', n.name) : t('noticeJudgeHandoff', n.name, n.to))
      : n.kind === 'judgeGone' ? t('noticeJudgeGone', n.name) : t('noticeNotEnough');
    toast(msg);
    if (n.kind === 'judgeHandoff' && state.czarId === meId) { audio.sfx('czar'); vibrate([30, 60, 30]); }
  }
  if (state.phase === 'judging' && p.phase === 'playing') {
    audio.sfx('submitDone');
    if (!WATCH) fx.banner(`<b>${esc(t('allIn'))}</b>`, { kind: 'allin', ms: 1200 });
    if (state.czarId === meId) vibrate([40, 40, 40]);
  }
}

// ---------- sound & dev sheets ----------
function soundButton(id = 'sound') {
  const on = audio.settings.sfx || audio.settings.music !== 'off';
  return `<button class="icon-btn" id="${id}" aria-label="${esc(t('sound'))}">${on ? ICONS.sound : ICONS.mute}</button>`;
}

function soundSheet() {
  let offRelabel = () => {};
  sheet(`<h3>${esc(t('sound'))}</h3>
    <div class="setting" style="display:block">
      <div class="s-label"><b>${esc(t('music'))}</b><small>${esc(t('musicAutoDesc'))}</small></div>
      <div class="segmented" id="music" style="margin-top:10px">
        <button data-m="auto">${esc(t('musicAuto'))}</button><button data-m="on">${esc(t('on'))}</button><button data-m="off">${esc(t('off'))}</button>
      </div>
    </div>
    <div class="setting"><div class="s-label"><b>${esc(t('myMusic'))}</b><small>${esc(t('myMusicDesc'))}</small></div>
      <select class="select" id="mystyle"><option value="room">${esc(t('styleRoom', styleName(audio.getRoomStyle())))}</option>${styleOptions(audio.settings.style)}</select></div>
    ${state?.me && state.hostId === state.me.id ? `<div class="setting"><div class="s-label"><b>${esc(t('roomMusic'))}</b><small>${esc(t('roomMusicDesc'))}</small></div>
      <select class="select" id="roomstyle">${styleOptions(state.settings.musicStyle)}</select></div>` : ''}
    <div class="setting"><div class="s-label"><b>${esc(t('sfx'))}</b></div>
      <label class="switch"><input type="checkbox" id="sfx" ${audio.settings.sfx ? 'checked' : ''}><span></span></label></div>
    <div class="setting"><div class="s-label"><b>${esc(t('fxSetting'))}</b><small>${esc(t('fxSettingDesc'))}</small></div>
      <label class="switch"><input type="checkbox" id="fxon" ${fx.enabled() ? 'checked' : ''}><span></span></label></div>
    <div class="setting"><div class="s-label"><b>${esc(t('volume'))}</b></div>
      <input type="range" class="range" id="vol" min="0" max="1" step="0.05" value="${audio.settings.volume}"></div>
    <p class="fineprint">${esc(t('musicCredit'))}</p>`, (el) => {
    const mine = $('#mystyle', el);
    mine.value = audio.STYLES[audio.settings.style] ? audio.settings.style : 'room';
    mine.onchange = () => { audio.unlock(); audio.save({ style: mine.value }); };
    const roomSel = $('#roomstyle', el);
    if (roomSel) roomSel.onchange = () => { audio.unlock(); act('music:style', { style: roomSel.value }); };
    // Keep the "Room's choice (…)" label current if the host changes it while this is open.
    const relabel = () => { mine.options[0].textContent = t('styleRoom', styleName(audio.getRoomStyle())); };
    offRelabel = audio.onChange(relabel);
    const sync = () => el.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === audio.settings.music));
    sync();
    el.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { audio.unlock(); audio.save({ music: b.dataset.m }); sync(); }; });
    $('#sfx', el).onchange = (e) => { audio.save({ sfx: e.target.checked }); audio.sfx('select'); };
    $('#vol', el).oninput = (e) => audio.save({ volume: +e.target.value });
    $('#fxon', el).onchange = (e) => { fx.setEnabled(e.target.checked); if (e.target.checked) fx.sparkle(e.target, 10); };
  }).then(() => { offRelabel(); const b = $('#sound'); if (b) b.outerHTML = soundButton(); bindSound(); });
}
function bindSound(root = document) { const b = $('#sound', root); if (b) b.onclick = soundSheet; }

function openStream() { window.open(`/?watch=${state.code}`, '_blank', 'noopener'); }

function renderDevButton() {
  let b = $('#devbtn');
  if (!dev.enabled || WATCH) { b?.remove(); return; }
  if (!b) {
    b = h('<button id="devbtn" class="dev-pill">DEV</button>');
    b.onclick = devSheet;
    document.body.appendChild(b);
  }
}

function devSheet() {
  const inRoom = !!state?.me;
  sheet(`<h3>${esc(t('devTools'))}</h3>
    ${inRoom ? `<p class="muted" style="margin-top:-6px">${esc(t('devHint'))}</p>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small" data-add="1">${esc(t('addBots', 1))}</button>
        <button class="btn small" data-add="3">${esc(t('addBots', 3))}</button>
        <button class="btn small danger" data-rm>${esc(t('removeBots'))}</button>
      </div>
      <div class="setting" style="display:block;margin-top:12px"><div class="s-label"><b>${esc(t('botSpeed'))}</b></div>
        <div class="segmented" style="margin-top:8px">${['fast', 'normal', 'slow'].map((s) => `<button data-speed="${s}" class="${state.simSpeed === s ? 'on' : ''}">${esc(t(s))}</button>`).join('')}</div>
      </div>` : `<button class="btn primary block" data-solo>${esc(t('soloTest'))}</button>`}
    <div class="stack" style="margin-top:14px">
      ${inRoom ? `<button class="btn block" data-stream>${ICONS.tv.replace('<svg', '<svg width="18" height="18"')} ${esc(t('openStream'))}</button>` : ''}
      <a class="btn block" href="/dev.html" target="_blank">${esc(t('simulator'))}</a>
    </div>`, (el, close) => {
    el.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => act('dev:addBots', { count: +b.dataset.add }); });
    $('[data-rm]', el)?.addEventListener('click', () => act('dev:removeBots'));
    el.querySelectorAll('[data-speed]').forEach((b) => {
      b.onclick = async () => {
        await act('dev:speed', { speed: b.dataset.speed });
        el.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('on', x === b));
      };
    });
    $('[data-stream]', el)?.addEventListener('click', openStream);
    $('[data-solo]', el)?.addEventListener('click', async () => {
      const res = await act('room:create', { name: store.name || 'Dev', lang: getLang() });
      if (!res.ok) return;
      onJoined(res);
      await act('dev:addBots', { count: 3 });
      close();
    });
  });
}

// ---------- Home ----------
function Home() {
  const fr = getLang() === 'fr';
  const game = homeGame.get();
  const fan = game === 'president'
    ? `<div class="fan p-fan">${pres.playingCard('2H')}${pres.playingCard('AS')}${pres.playingCard('3C')}</div>`
    : TABLE_GAMES[game]?.homeFan ? TABLE_GAMES[game].homeFan() : `<div class="fan">
      ${cardHTML({ type: 'white', text: fr ? 'Une raclette à 3 h du matin.' : 'A disappointing birthday party.' })}
      ${cardHTML({ type: 'black', text: fr ? 'Ce soir, entre amis : _.' : 'What ruins friendships faster than _?' })}
      ${cardHTML({ type: 'white', text: fr ? 'Ce jeu de cartes.' : 'This card game.' })}
    </div>`;
  const el = h(`<div class="screen home">
    <div class="row">
      ${soundButton()}
      <div class="spacer"></div>
      <div class="lang-toggle"><button data-lang="en">EN</button><button data-lang="fr">FR</button></div>
    </div>
    ${fan}
    ${logoHTML(game)}
    <p class="tagline">${esc(game === 'president' ? t('p_tagline') : game === 'lastcard' ? t('l_tagline') : TABLE_GAMES[game]?.tagline ? t(TABLE_GAMES[game].tagline) : t('tagline'))}</p>
    <div class="game-switch" role="group" aria-label="${esc(t('gameSwitch'))}">
      ${GAMES.map((g) => `<button data-game="${g.id}" class="${g.id === game ? 'on' : ''}"><span class="gs-ic">${g.icon}</span>${esc(t(`game_${g.id}`))}</button>`).join('')}
    </div>
    ${bumped ? `<div class="panel bumped">
      <b>${esc(t('openElsewhere'))}</b><small class="muted">${esc(t('openElsewhereDesc', bumped.code))}</small>
      <button class="btn accent block" id="playHere">${esc(t('playHere'))}</button>
    </div>` : ''}
    <div class="stack">
      <input class="input" id="name" maxlength="20" autocomplete="nickname" placeholder="${esc(t('yourName'))}" value="${esc(store.name)}">
      <button class="btn primary block" id="create">${esc(t('createGame'))}</button>
      <div class="divider">${esc(t('or'))}</div>
      <div class="row">
        <input class="input code grow" id="code" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="${esc(t('roomCode'))}" value="${esc(params.get('room') || '')}">
        <button class="btn accent" id="join">${esc(t('joinGame'))}</button>
      </div>
    </div>
    <div class="panel open-games">
      <h3>${esc(t('openGames'))}</h3>
      <div class="og-list" id="openGames"><p class="muted og-empty">…</p></div>
    </div>
    <a class="workshop-link" href="/hub.html">
      <div class="mini-cards"><span></span><span></span></div>
      <div><b>${esc(t('hubLink'))}</b><small>${esc(t('hubLinkDesc'))}</small></div>
    </a>
    <p class="fineprint">${esc(t('license'))}</p>
  </div>`);

  el.querySelectorAll('[data-lang]').forEach((b) => {
    b.classList.toggle('on', b.dataset.lang === getLang());
    b.onclick = () => { setLang(b.dataset.lang); current = null; render(); };
  });
  el.querySelectorAll('[data-game]').forEach((b) => {
    b.onclick = () => { if (b.dataset.game === game) return; homeGame.set(b.dataset.game); audio.sfx('select'); current = null; render(); };
  });
  const nameIn = $('#name', el);
  const codeIn = $('#code', el);
  const getName = () => {
    const n = nameIn.value.trim();
    if (!n) { toast(tErr('name_required'), 'err'); nameIn.focus(); return null; }
    store.name = n;
    return n;
  };
  $('#create', el).onclick = async (e) => {
    const name = getName(); if (!name) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    const res = await act('room:create', { name, lang: getLang(), game });
    btn.disabled = false;
    if (res.ok) onJoined(res);
  };
  const join = async () => {
    const name = getName(); if (!name) return;
    const code = codeIn.value.trim().toUpperCase();
    if (code.length !== 4) { codeIn.focus(); return; }
    const res = await act('room:join', { name, code });
    if (res.ok) onJoined(res);
  };
  $('#join', el).onclick = join;
  $('#playHere', el)?.addEventListener('click', playHere);
  codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  if (params.get('room') && !store.name) setTimeout(() => nameIn.focus(), 400);
  bindSound(el);

  // Open games: public rooms anyone can join without the code. Refreshed every few seconds.
  const og = $('#openGames', el);
  async function loadOpenGames() {
    if (!socket.connected) return;
    const res = await emit('rooms:public');
    if (!res.ok) return;
    if (!res.rooms.length) { og.innerHTML = `<p class="muted og-empty">${esc(t('noOpenGames'))}</p>`; return; }
    og.innerHTML = res.rooms.map((r) => `<div class="og-row">
        ${avatar(r.host || '?')}
        <div class="grow"><b><span class="og-game" title="${esc(t(`game_${r.game || 'cah'}`))}">${gameIcon(r.game || 'cah')}</span>${esc(t('gameOf', r.host || '?'))}</b>
          <small>${esc(t(`game_${r.game || 'cah'}`))} · ${esc(t('seats', r.players, r.max))} · ${esc(r.phase === 'lobby' ? t('openInLobby') : t('openPlaying', r.round))} · ${esc(r.lang.toUpperCase())}</small></div>
        <button class="btn small accent" data-join="${esc(r.code)}">${esc(t('joinGame'))}</button>
      </div>`).join('');
    og.querySelectorAll('[data-join]').forEach((b) => {
      b.onclick = async () => {
        const name = getName(); if (!name) return;
        b.disabled = true;
        const res2 = await act('room:join', { name, code: b.dataset.join });
        b.disabled = false;
        if (res2.ok) onJoined(res2); else loadOpenGames();
      };
    });
  }
  loadOpenGames();
  const ogTimer = setInterval(loadOpenGames, 5000);
  socket.on('connect', loadOpenGames);
  return { el, destroy: () => { clearInterval(ogTimer); socket.off('connect', loadOpenGames); } };
}

// ---------- Password (outside visitors, when the host turned it on) ----------
function Lock() {
  const el = h(`<div class="screen home lock">
    ${logoHTML(homeGame.get())}
    <form class="stack" id="lf">
      <p class="tagline"><b>${esc(t('lockTitle'))}</b><br>${esc(t('lockDesc'))}</p>
      <input class="input" id="pw" type="password" autocomplete="current-password" placeholder="${esc(t('password'))}" required>
      <button class="btn primary block">${esc(t('enter'))}</button>
    </form>
  </div>`);
  $('#lf', el).onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button', e.currentTarget);
    btn.disabled = true;
    const res = await fetch('/api/access/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('#pw', el).value }) }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : { error: 'network' };
    btn.disabled = false;
    if (res?.ok) { location.reload(); return; }
    toast(tErr(data.error || 'network'), 'err');
    vibrate(80);
  };
  setTimeout(() => $('#pw', el)?.focus(), 300);
  return { el };
}

// ---------- Lobby ----------
async function loadPacks(force) {
  if (!ui.packs || force) ui.packs = await fetch('/api/packs').then((r) => r.json()).then((l) => (Array.isArray(l) ? l : [])).catch(() => []);
  return ui.packs;
}

async function leaveGame() {
  if (!(await confirmSheet(t('leaveConfirm')))) return;
  await emit('room:leave');
  store.session = null; state = null;
  setUrl((p) => p.delete('room'));
  render();
}

function inviteLink() { return `${location.origin}/?room=${state.code}`; }
async function share() {
  const url = inviteLink();
  if (navigator.share) {
    try { await navigator.share({ title: t('appName'), text: `${t('appName')} — ${state.code}`, url }); return; } catch { /* cancelled */ }
  }
  try { await navigator.clipboard.writeText(url); toast(t('copied')); } catch { await promptSheet(t('shareInvite'), url); }
}

function playerChip(p, { kick } = {}) {
  const isMe = p.id === state.me?.id;
  const tags = [
    p.id === state.hostId ? `<span class="tag">${esc(t('host'))}</span>` : '',
    p.isBot || p.sim ? '<span class="tag bot">BOT</span>' : '',
    !p.connected ? `<span class="muted" style="font-size:12px">${esc(t('disconnected'))}</span>` : '',
  ].join('');
  const x = kick && !isMe && !p.isBot ? `<button class="x" data-kick="${p.id}" aria-label="${esc(t('kick'))}">×</button>` : '';
  return `<div class="player-chip ${p.connected ? '' : 'off'}">${avatar(p.name)}<span>${esc(p.name)}${isMe ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>${tags}${x}</div>`;
}

function bindKicks(container) {
  container.querySelectorAll('[data-kick]').forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      const p = state.players.find((x) => x.id === b.dataset.kick);
      if (p && await confirmSheet(t('kickConfirm', p.name))) act('player:kick', { playerId: p.id });
    };
  });
}

function Lobby() {
  const tg = tableGame(state); // President, Last Card...
  const isPres = !!tg;
  const el = h(`<div class="screen lobby ${isPres ? 'p-lobby' : ''}">
    <div class="topbar">
      <button class="icon-btn" id="leave" aria-label="${esc(t('leave'))}">${ICONS.leave}</button>
      <h2>${esc(t('lobby'))} · ${esc(t(`game_${gameOf(state)}`))}</h2>
      ${soundButton()}
      ${isPres ? '' : `<button class="btn small" id="add">${ICONS.plus.replace('<svg', '<svg width="16" height="16"')} ${esc(t('addCard'))}</button>`}
    </div>
    <div class="lobby-cols"><div class="lobby-side">
    <div class="room-code-wrap">
      <small>${esc(t('roomCode'))}</small>
      <div class="room-code">${state.code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
      <button class="btn small accent" id="share">${ICONS.share.replace('<svg', '<svg width="16" height="16"')} ${esc(t('shareInvite'))}</button>
    </div>
    <div class="stack">
      <div class="panel"><h3>${esc(t('gameSwitch'))}</h3><div class="game-switch" id="gameSw"></div><small class="muted" id="gameSwHint" style="display:block;margin-top:8px;font-size:12.5px"></small></div>
      <div class="panel"><h3>${esc(t('players'))} <span id="pcount"></span></h3><div class="player-list" id="players"></div><div class="p-bots" id="bots"></div></div>
      <div class="panel stream-panel hidden" id="libPanel">
        <div class="row">
          <div class="stream-icon">${ICONS.library}</div>
          <div class="grow"><b>${esc(t('library'))}</b><small class="muted" id="libHere">${esc(t('libraryDesc'))}</small></div>
          <button class="btn small accent" id="openLib">${esc(t('openLibrary'))}</button>
        </div>
      </div>
      <div class="panel stream-panel">
        <div class="row">
          <div class="stream-icon">${ICONS.tv}</div>
          <div class="grow"><b>${esc(t('streamScreen'))}</b><small class="muted" id="screens">${esc(t('streamScreenDesc'))}</small></div>
          <button class="btn small" id="stream">${esc(t('openStream'))}</button>
        </div>
        <button class="btn small block cast-btn hidden" id="cast"></button>
      </div>
    </div>
    </div>
    <div class="lobby-settings" id="settings"></div>
    <div class="lobby-actions" id="actions"></div>
    </div>
  </div>`);
  bindSound(el);
  $('#stream', el).onclick = openStream;
  const castBtn = $('#cast', el);
  castBtn.onclick = toggleCast;
  function syncCast() {
    const st = castStatus();
    castBtn.classList.toggle('hidden', st === 'unavailable');
    castBtn.classList.toggle('on', st === 'connected');
    castBtn.disabled = st === 'connecting';
    const label = st === 'connected' ? t('castStop', castDevice()) : st === 'connecting' ? t('castConnecting') : t('castToTv');
    castBtn.innerHTML = `${ICONS.cast.replace('<svg', '<svg width="16" height="16"')} ${esc(label)}`;
  }
  syncCast();
  const offCast = onCastChange(syncCast);
  $('#leave', el).onclick = leaveGame;
  $('#share', el).onclick = share;
  $('#add', el)?.addEventListener('click', () => { location.hash = '#/workshop'; });
  $('#openLib', el).onclick = () => { location.hash = '#/library'; };
  let lastSettingsKey = '';
  loadPacks(true).then(() => { lastSettingsKey = ''; update(); });

  function send(patch) { act('settings:update', { ...state.settings, ...patch }); }

  function renderSettings() {
    const s = state.settings;
    const isHost = state.hostId === state.me?.id;
    const dis = isHost ? '' : 'disabled';
    const packs = ui.packs || [];
    const groups = [
      [t('communityPacks'), packs.filter((p) => p.community)],
      [t('customPacks'), packs.filter((p) => p.custom)],
      ['English', packs.filter((p) => !p.community && !p.custom && p.lang === 'en')],
      ['Français', packs.filter((p) => !p.community && !p.custom && p.lang === 'fr')],
    ].filter(([, list]) => list.length);
    const stepper = (key, min, max, fmt = (v) => v) => `<div class="stepper">
        <button ${dis} data-step="${key}" data-d="-1" data-min="${min}" data-max="${max}">−</button><span>${esc(String(fmt(s[key])))}</span>
        <button ${dis} data-step="${key}" data-d="1" data-min="${min}" data-max="${max}">+</button></div>`;
    // Steps through a fixed list of values (the time limits).
    const cycle = (key, values, fmt) => {
      const i = Math.max(0, values.indexOf(s[key] || 0));
      return `<div class="stepper">
        <button ${dis} data-cycle="${key}" data-v="${values[Math.max(0, i - 1)]}">−</button><span>${esc(fmt(s[key] || 0))}</span>
        <button ${dis} data-cycle="${key}" data-v="${values[Math.min(values.length - 1, i + 1)]}">+</button></div>`;
    };
    const TURN_TIMES = [0, 30, 45, 60, 90, 120, 180, 300];
    const sw = (key) => `<label class="switch"><input type="checkbox" ${dis} data-switch="${key}" ${s[key] ? 'checked' : ''}><span></span></label>`;
    const box = $('#settings', el);
    // Redrawn on every change: keep each column where the player had scrolled it.
    const scrolled = [...box.querySelectorAll('.settings-panel, .packs-body')].map((n) => n.scrollTop);
    // Two panels: settings and card packs, each its own column on a wide screen.
    const common = `<div class="setting"><div class="s-label"><b>${esc(t('publicGame'))}</b><small>${esc(t('publicGameDesc'))}</small></div>
        <label class="switch"><input type="checkbox" ${dis} data-public ${s.public ? 'checked' : ''}><span></span></label></div>
      <div class="setting"><div class="s-label"><b>${esc(t('roomMusic'))}</b><small>${esc(t('roomMusicDesc'))}</small></div>
        <select class="select" data-music ${dis}>${styleOptions(s.musicStyle)}</select></div>`;
    if (isPres) {
      box.innerHTML = `<div class="panel settings-panel"><h3>${esc(t('settings'))}</h3><div class="settings-grid">
        ${tg.settingsHTML(s, dis, { stepper, cycle, sw, fmtTurnTime })}${common}</div></div>
        <div class="packs-panel p-rules-col">${tg.rulesHTML(s)}</div>`;
    } else box.innerHTML = `<div class="panel settings-panel"><h3>${esc(t('settings'))}</h3>
      <div class="settings-grid">
      <div class="setting"><div class="s-label"><b>${esc(t('scoreToWin'))}</b></div>${stepper('scoreToWin', 1, 30)}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('handSize'))}</b></div>${stepper('handSize', 5, 12)}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 3, 16)}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('blanks'))}</b></div>${stepper('blanks', 0, 50)}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('rando'))}</b><small>${esc(t('randoDesc'))}</small></div>${sw('rando')}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('redraw'))}</b><small>${esc(t('redrawDesc'))}</small></div>${sw('redraw')}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('czarMode'))}</b><small>${esc(t('czarModeDesc'))}</small></div>
        <select class="select" data-czar-mode ${dis}>${['rotate', 'winner'].map((m) => `<option value="${m}" ${(s.czarMode || 'rotate') === m ? 'selected' : ''}>${esc(t(`czarMode_${m}`))}</option>`).join('')}</select></div>
      <div class="setting"><div class="s-label"><b>${esc(t('playTime'))}</b><small>${esc(t('playTimeDesc'))}</small></div>${cycle('playTime', TURN_TIMES, fmtTurnTime)}</div>
      ${s.playTime ? `<div class="setting"><div class="s-label"><b>${esc(t('blankTime'))}</b><small>${esc(t('blankTimeDesc'))}</small></div>${cycle('blankTime', [0, 5, 10, 15, 20, 30, 45, 60], (v) => (v ? `+${fmtTurnTime(v)}` : t('off')))}</div>` : ''}
      <div class="setting"><div class="s-label"><b>${esc(t('judgeTime'))}</b><small>${esc(t('judgeTimeDesc'))}</small></div>${cycle('judgeTime', TURN_TIMES, fmtTurnTime)}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('dumpTrade'))}</b><small>${esc(t('dumpTradeDesc'))}</small></div>${stepper('dumpTrade', 0, 20, (v) => (v ? t('everyN', v) : t('off')))}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('publicGame'))}</b><small>${esc(t('publicGameDesc'))}</small></div>
        <label class="switch"><input type="checkbox" ${dis} data-public ${s.public ? 'checked' : ''}><span></span></label></div>
      <div class="setting"><div class="s-label"><b>${esc(t('cardEditing'))}</b><small>${esc(t('cardEditingDesc'))}</small></div>${sw('cardEditing')}</div>
      <div class="setting"><div class="s-label"><b>${esc(t('roomMusic'))}</b><small>${esc(t('roomMusicDesc'))}</small></div>
        <select class="select" data-music ${dis}>${styleOptions(s.musicStyle)}</select></div>
      </div></div>
      <div class="panel packs-panel"><div class="row packs-head"><h3 class="grow">${esc(t('packs'))}</h3>
        <button class="btn small ghost" data-refresh-packs>↻ ${esc(t('refreshPacks'))}</button></div>
        <div class="packs-body">
        ${groups.map(([name, list]) => `<div class="pack-group"><small>${esc(name)}</small><div class="pack-list">
          ${list.map((p) => `<button class="pack ${s.packs.includes(p.id) ? 'on' : ''}" ${dis} data-pack="${p.id}">
            <b>${esc(p.name)}${p.community || p.custom ? ` · ${p.lang.toUpperCase()}` : ''}</b><small>${esc(t('cardsCount', p.black, p.white))}</small></button>`).join('')}
        </div></div>`).join('')}
      </div></div>`;
    box.querySelectorAll('.settings-panel, .packs-body').forEach((n, i) => { n.scrollTop = scrolled[i] || 0; });
    box.querySelectorAll('[data-step]').forEach((b) => {
      b.onclick = () => {
        const k = b.dataset.step;
        const v = Math.min(+b.dataset.max, Math.max(+b.dataset.min, (s[k] || 0) + +b.dataset.d));
        if (v !== s[k]) send({ [k]: v });
      };
    });
    box.querySelectorAll('[data-cycle]').forEach((b) => {
      b.onclick = () => { const k = b.dataset.cycle; const v = Number.isNaN(+b.dataset.v) ? b.dataset.v : +b.dataset.v; if (v !== (s[k] || 0)) send({ [k]: v }); }; // (numbers, or words like 'draw')
    });
    box.querySelectorAll('[data-switch]').forEach((i) => { i.onchange = () => send({ [i.dataset.switch]: i.checked }); });
    $('[data-public]', box).onchange = (e) => act('room:public', { on: e.target.checked });
    // Pulls new cards into the list (and their counts), e.g. cards just added to a pack in the Workshop.
    $('[data-refresh-packs]', box)?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      await loadPacks(true);
      lastSettingsKey = '';
      update();
      toast(t('packsReloaded'));
    });
    $('[data-czar-mode]', box)?.addEventListener('change', (e) => send({ czarMode: e.target.value }));
    $('[data-music]', box).onchange = (e) => { audio.unlock(); send({ musicStyle: e.target.value }); };
    box.querySelectorAll('[data-pack]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.pack;
        b.classList.toggle('on');
        send({ packs: s.packs.includes(id) ? s.packs.filter((x) => x !== id) : [...s.packs, id] });
      };
    });
  }

  function update() {
    if (!state) return;
    const isHost = state.hostId === state.me?.id;
    const list = $('#players', el);
    keyed(list, state.players, (p) => `${p.id}:${p.connected}:${p.id === state.hostId}:${isHost}`, (p) => h(playerChip(p, { kick: isHost })));
    bindKicks(list);
    $('#pcount', el).textContent = `· ${state.players.length}`;
    // Which game this room plays; the host can switch it (everyone stays in the room).
    const gsw = $('#gameSw', el);
    const gKey = `${gameOf(state)}:${isHost}:${getLang()}`;
    if (gsw.dataset.k !== gKey) {
      gsw.dataset.k = gKey;
      gsw.innerHTML = GAMES.map((g) => `<button data-game="${g.id}" class="${g.id === gameOf(state) ? 'on' : ''}" ${isHost ? '' : 'disabled'}><span class="gs-ic">${g.icon}</span>${esc(t(`game_${g.id}`))}</button>`).join('');
      gsw.querySelectorAll('[data-game]').forEach((b) => {
        b.onclick = async () => {
          if (b.dataset.game === gameOf(state)) return;
          if (await confirmSheet(t('switchGameConfirm', t(`game_${b.dataset.game}`)))) { homeGame.set(b.dataset.game); act('room:game', { game: b.dataset.game }); }
        };
      });
      $('#gameSwHint', el).textContent = isHost ? t('gameSwitchHost') : t('gameSwitchGuest');
    }
    const bots = $('#bots', el);
    const botCount = state.players.filter((p) => p.isBot || p.sim).length;
    const bKey = `${gameOf(state)}:${isPres && isHost}:${botCount}:${state.players.length}:${getLang()}`;
    if (bots.dataset.k !== bKey) {
      bots.dataset.k = bKey;
      bots.innerHTML = isPres && isHost ? `<button class="btn small" data-addbot ${state.players.length >= state.settings.maxPlayers ? 'disabled' : ''}>🤖 ${esc(t('p_addBot'))}</button>
        ${botCount ? `<button class="btn small ghost danger" data-rmbot>${esc(t('p_removeBot'))}</button>` : ''}` : '';
      const botEv = tg?.botEvents || { add: 'pres:addBot', remove: 'pres:removeBot' };
      $('[data-addbot]', bots)?.addEventListener('click', () => act(botEv.add));
      $('[data-rmbot]', bots)?.addEventListener('click', () => {
        const last = [...state.players].reverse().find((p) => p.isBot || p.sim);
        if (last) act(botEv.remove, { playerId: last.id });
      });
    }
    const scr = $('#screens', el);
    scr.textContent = state.screens ? t('screensConnected', state.screens) : t('streamScreenDesc');
    scr.classList.toggle('live', !!state.screens);
    $('#libPanel', el).classList.toggle('hidden', !state.settings.cardEditing);
    const here = $('#libHere', el);
    const inLib = state.settings.cardEditing ? lib.presence.length : 0;
    here.textContent = inLib ? t('inLibrary', inLib) : t('libraryDesc');
    here.classList.toggle('live', !!inLib);
    const key = JSON.stringify([state.settings, isHost, !!ui.packs, getLang()]);
    if (key !== lastSettingsKey) { lastSettingsKey = key; renderSettings(); }
    const humans = state.players.filter((p) => !p.isBot).length;
    const enough = isPres ? state.players.length >= (tg.minPlayers || 3) : humans + (state.settings.rando ? 1 : 0) >= 3;
    const actions = $('#actions', el);
    const aKey = `${isHost}:${enough}`;
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = isHost
        ? `<button class="btn primary block ${enough ? 'pulse' : ''}" id="start" ${enough ? '' : 'disabled'}>${esc(t('startGame'))}</button>
           ${enough ? '' : `<div class="center muted" style="font-size:13px;font-weight:600">${esc(t(tg?.needPlayers || (tg?.minPlayers === 2 ? 'l_needPlayers' : isPres ? 'p_needPlayers' : 'needPlayers')))}</div>`}`
        : `<div class="status center"><span class="waiting-dots">${esc(t('waitingHost'))}</span></div>`;
      const st = $('#start', actions);
      if (st) st.onclick = () => act('game:start');
    }
  }
  return { el, update, destroy: offCast };
}

// ---------- Game ----------
function Game() {
  const el = h(`<div class="screen game wide">
    <div class="game-top">
      <button class="icon-btn" id="leave" aria-label="${esc(t('leave'))}">${ICONS.leave}</button>
      <div class="round" id="round"></div>
      <div class="spacer"></div>
      ${state.settings.cardEditing ? `<button class="icon-btn" id="lib" aria-label="${esc(t('library'))}">${ICONS.library}</button>` : ''}
      <span class="turn-clock hidden" data-turn-clock></span>
      <button class="dump-pill hidden" id="dump"></button>
      ${soundButton()}
      <button class="score-pill" id="scores"></button>
    </div>
    <div class="stage">
      <div class="black-slot" id="black"></div>
      <div id="status"></div>
      <div id="center" style="width:100%;display:flex;flex-direction:column;align-items:center;gap:12px"></div>
    </div>
    <div class="hand-area" id="handArea">
      <div class="hand-hint" id="hint"></div>
      <div class="hand" id="hand"></div>
      <div class="hand-actions" id="actions"></div>
    </div>
  </div>`);
  $('#leave', el).onclick = leaveGame;
  $('#scores', el).onclick = showScores;
  $('#lib', el)?.addEventListener('click', () => { location.hash = '#/library'; });
  $('#dump', el).onclick = async () => {
    const d = state.dump;
    if (!d || d.readyIn > 0) { if (d) toast(t('dumpIn', d.readyIn)); return; }
    const mine = d.votes.includes(me().id);
    if (!mine && !(await confirmSheet(t('dumpConfirm')))) return;
    const r = await act('game:dump', { on: !mine });
    if (r.ok && !mine && !r.done) toast(t('dumpMine'));
  };
  // Flicking through the hand shows up on the TV as this player's cards shuffling.
  $('#hand', el).addEventListener('scroll', () => { if (!isCzar() && !me()?.submitted) handActivity('scroll'); }, { passive: true });
  fx.shine($('#hand', el));
  fx.shine($('#center', el));
  bindSound(el);
  let blackKey = '';
  let centerMode = '';
  let lastScore = null;
  // Dump & Trade nudge: once a third of the players have voted and a minute has passed, the pill
  // briefly pops now and then for players who haven't voted yet.
  const NUDGE_AFTER = 60000, NUDGE_EVERY = 60000;
  let dumpSince = 0, lastNudge = 0;
  const nudgeTimer = setInterval(() => {
    const d = state?.dump, btn = $('#dump', el);
    const waiting = d && d.readyIn === 0 && d.votes.length > 0 && d.votes.length * 3 >= d.needed && state.me && !d.votes.includes(state.me.id);
    if (!waiting) { dumpSince = 0; return; }
    const now = Date.now();
    if (!dumpSince) { dumpSince = now; lastNudge = 0; }
    if (now - dumpSince < NUDGE_AFTER || now - lastNudge < NUDGE_EVERY) return;
    lastNudge = now;
    btn.classList.remove('nudge'); void btn.offsetWidth; btn.classList.add('nudge');
  }, 1000);

  const me = () => state.me;
  const isCzar = () => state.czarId === state.me?.id;
  const isHost = () => state.hostId === state.me?.id;
  const nameOf = (id) => state.players.find((p) => p.id === id)?.name || '?';

  function focusId() {
    if (state.phase === 'judging') return isCzar() ? ui.focusSub : ui.peek || state.focusSub;
    return revealReady() ? state.winner?.submissionId : null;
  }

  function focusedAnswers() {
    // The czar's black card also follows the card they just flipped, until they tap one to pick.
    const id = state.phase === 'judging' && isCzar() ? ui.focusSub || state.focusSub : focusId();
    const sub = state.submissions.find((s) => s.id === id);
    return sub?.cards ? sub.cards.map((c) => c.text) : null;
  }

  function updateBlack() {
    const slot = $('#black', el);
    const key = `${state.round}|${state.black?.text}`;
    if (key !== blackKey) {
      blackKey = key;
      slot.innerHTML = cardHTML({ type: 'black', text: state.black.text, pick: state.black.pick, author: state.black.author, cls: 'enter' });
    }
    let answers = focusedAnswers();
    if (!answers && state.phase === 'playing' && ui.selected.length) {
      answers = ui.selected.map((id) => {
        const c = me().hand.find((x) => x.id === id);
        return c ? (c.blank ? ui.blanks[id] || '…' : c.text) : '';
      });
      if (answers.length < state.black.pick && state.black.text.includes('_')) {
        answers = [...answers, ...Array(state.black.pick - answers.length).fill('')];
      }
    }
    setBlackAnswers(slot, state.black, answers);
  }

  function statusInfo() {
    const pick = state.black.pick;
    // A reminder of who won the round before, in case someone missed the winner screen.
    const lw = state.lastWinner;
    const recap = lw ? (lw.playerId === me().id ? t('lastRoundYou') : t('lastRoundWon', lw.name)) : '';
    if (state.phase === 'playing') {
      if (isCzar()) return [t('youAreCzar'), 'czar', recap];
      if (me().submitted) return [t('played'), 'good', recap];
      return [t('pickCards', pick), '', recap];
    }
    if (state.phase === 'judging') {
      if (isCzar()) return [state.submissions.some((s) => !s.revealed) ? t('tapToReveal') : t('tapToPick'), 'czar', recap];
      return [state.czarAwayEndsIn != null ? t('czarAway', nameOf(state.czarId)) : t('czarIsJudging', nameOf(state.czarId)), '', recap];
    }
    if (state.winner) {
      if (!revealReady()) return [t('andTheWinnerIs'), 'suspense'];
      const mine = state.winner.playerId === me().id;
      return [mine ? t('youWin') : t('wins', state.winner.name), mine ? 'good' : 'czar', state.winner.timedOut ? t('timeUpRandom') : quipFor(state)];
    }
    return ['', ''];
  }

  function updateStatus() {
    const [text, cls, quip] = statusInfo();
    const slot = $('#status', el);
    const k = `${text}|${cls}|${quip}`;
    if (slot.dataset.k !== k) {
      slot.dataset.k = k;
      slot.innerHTML = text ? `<div class="status ${cls}">${esc(text)}</div>${quip ? `<div class="quip">${esc(quip)}</div>` : ''}` : '';
    }
  }

  async function onSubTap(id) {
    const sub = state.submissions.find((s) => s.id === id);
    if (!sub || state.phase !== 'judging') return;
    if (!sub.revealed) {
      if (isCzar()) { vibrate(15); await act('game:reveal', { submissionId: id }); }
      return;
    }
    vibrate(10);
    audio.sfx('select');
    if (isCzar()) {
      // The czar's choice stays on this phone; nobody else sees it until they confirm the winner.
      ui.focusSub = ui.focusSub === id ? null : id;
    } else {
      ui.peek = (ui.peek || state.focusSub) === id ? null : id;
      ui.peekBase = state.focusSub;
    }
    update();
  }

  function updateCenter() {
    const center = $('#center', el);
    const mode = state.phase === 'playing' ? 'playing' : 'subs';
    if (mode !== centerMode) {
      centerMode = mode;
      center.innerHTML = mode === 'playing'
        ? '<div class="pile" id="pile"></div><div class="waiting-list" id="waiting"></div><div id="force"></div>'
        : `<div class="submissions ${state.black.pick > 1 ? 'multi' : ''}" id="subs"></div>`;
    }
    if (mode === 'playing') {
      const pile = $('#pile', center);
      const count = state.submissionCount;
      keyed(pile, Array.from({ length: count }, (_, i) => i), (i) => i, (i) => {
        const c = h(backHTML());
        c.style.transform = `rotate(${((i * 37) % 21) - 10}deg) translate(${((i * 13) % 17) - 8}px, ${i * 2}px)`;
        return c;
      });
      const others = state.players.filter((p) => p.id !== state.czarId);
      const waiting = $('#waiting', center);
      keyed(waiting, others, (p) => `${p.id}:${p.submitted}:${p.connected}`, (p) => h(`<div class="player-chip ${p.submitted ? 'done' : ''} ${p.connected ? '' : 'off'}">${avatar(p.name)}<span>${esc(p.name)}</span></div>`));
      const force = $('#force', center);
      const showForce = isHost() && count >= 2 && state.players.some((p) => p.pending);
      if (force.dataset.k !== String(showForce)) {
        force.dataset.k = String(showForce);
        force.innerHTML = showForce ? `<button class="btn small">${esc(t('forceJudge'))}</button>` : '';
        if (showForce) force.firstElementChild.onclick = () => act('game:force');
      }
    } else {
      const subs = $('#subs', center);
      const ready = revealReady();
      subs.classList.toggle('suspense', !!state.winner && !ready);
      const opts = {
        judging: state.phase === 'judging', focusId: focusId(), winnerId: ready ? state.winner?.submissionId : null,
        onFlip: () => audio.sfx('flip'),
      };
      keyed(subs, state.submissions, (s) => s.id, (s) => createSub(s, state.black.pick, onSubTap), (n, s, i) => updateSub(n, s, i, opts));
    }
  }

  function handCardEl(c, i) {
    const text = c.blank ? (ui.blanks[c.id] || t('blankCard')) : c.text;
    const node = h(cardHTML({ type: 'white', text, cls: `deal ${c.blank ? 'blank' : ''} ${c.blank && ui.blanks[c.id] ? 'written' : ''}` }));
    node.style.animationDelay = `${(i % 12) * 0.05}s`;
    node.addEventListener('animationend', () => node.classList.remove('deal'), { once: true });
    node.onclick = () => onCardTap(c);
    return node;
  }

  // The server keeps your picks (and blank texts) so that if time runs out it plays those, not random cards.
  let draftTimer = null;
  function sendDraft(ids = ui.selected, blanks = ui.blanks) {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      socket.emit('game:draft', { cardIds: ids, blanks: Object.fromEntries(ids.filter((id) => blanks[id]).map((id) => [id, blanks[id]])) });
    }, 150);
  }
  // Your picks after choosing card id: with your picks full, the last one is swapped out.
  const withPick = (sel, id, pick) => (pick === 1 ? [id] : sel.length < pick ? [...sel, id] : [...sel.slice(0, -1), id]);

  async function onCardTap(c) {
    if (state.phase !== 'playing' || isCzar() || me().submitted) return;
    const pick = state.black.pick;
    const idx = ui.selected.indexOf(c.id);
    if (idx >= 0) { ui.selected.splice(idx, 1); vibrate(8); audio.sfx('tap'); handActivity('select'); sendDraft(); update(); return; }
    if (c.blank) {
      handActivity('write');
      const round = state.round;
      // While you write, the text so far counts as played if time runs out.
      const text = await promptSheet(t('blankTitle'), ui.blanks[c.id] || '', (typed) => {
        if (state.round === round) sendDraft(withPick(ui.selected, c.id, pick), { ...ui.blanks, [c.id]: typed.trim() });
      });
      // Time ran out (or the round changed) while writing: the card is gone or already played.
      if (state.phase !== 'playing' || state.round !== round || me().submitted || !me().hand.some((h) => h.id === c.id)) return;
      if (!text) { handActivity('select'); sendDraft(); return; }
      ui.blanks[c.id] = text;
      const node = $(`#hand [data-key="${c.id}"]`, el);
      if (node) { $('.card-text', node).textContent = text; node.classList.add('written'); }
    }
    // Tapping a new card while your picks are full swaps one out: the TV shows that as a change of mind.
    const swapped = ui.selected.length > 0 && (pick === 1 || ui.selected.length >= pick);
    ui.selected = withPick(ui.selected, c.id, pick);
    sendDraft();
    vibrate(12);
    audio.sfx('select');
    handActivity(swapped ? 'swap' : 'select');
    update();
  }

  async function submit() {
    const ids = [...ui.selected];
    ids.forEach((id) => $(`#hand [data-key="${id}"]`, el)?.classList.add('fly'));
    vibrate([20, 30, 20]);
    audio.sfx('play');
    fx.sparkle($('[data-play]', el), 16);
    setTimeout(() => audio.sfx('sparkle'), 180);
    const blanks = Object.fromEntries(ids.filter((id) => ui.blanks[id]).map((id) => [id, ui.blanks[id]]));
    const res = await act('game:submit', { cardIds: ids, blanks });
    if (res.ok) { ui.selected = []; } else ids.forEach((id) => $(`#hand [data-key="${id}"]`, el)?.classList.remove('fly'));
    update();
  }

  function updateHand() {
    const area = $('#handArea', el);
    const hand = $('#hand', el);
    const hint = $('#hint', el);
    const actions = $('#actions', el);
    const playing = state.phase === 'playing';
    hand.classList.toggle('hidden', !playing || isCzar());
    if (playing) {
      const handIds = new Set(me().hand.map((c) => c.id));
      ui.selected = ui.selected.filter((id) => handIds.has(id));
      keyed(hand, me().hand, (c) => c.id, handCardEl, (node, c) => {
        const order = ui.selected.indexOf(c.id);
        node.classList.toggle('selected', order >= 0);
        const badge = $('.order', node);
        if (order >= 0 && state.black.pick > 1) {
          if (!badge) node.insertAdjacentHTML('beforeend', `<span class="order">${order + 1}</span>`);
          else badge.textContent = order + 1;
        } else badge?.remove();
      });
      hand.classList.toggle('dim', isCzar() || !!me().submitted);
    }

    let hintText = '';
    let aHtml = '';
    let aKey = '';
    const canPlay = playing && !isCzar() && !me().submitted;
    if (canPlay) {
      const n = ui.selected.length;
      const pick = state.black.pick;
      const myScore = state.players.find((p) => p.id === me().id)?.score || 0;
      aKey = `play:${n}:${pick}:${state.settings.redraw && myScore > 0}`;
      aHtml = `${state.settings.redraw && myScore > 0 ? `<button class="btn small ghost" data-redraw style="flex:none">${esc(t('redrawBtn'))}</button>` : ''}
        <button class="btn ${n === pick ? 'accent' : 'primary'}" data-play ${n === pick ? '' : 'disabled'}>${esc(t('play'))} ${pick > 1 ? `${n}/${pick}` : ''}</button>`;
    } else if (playing) {
      const pending = state.players.filter((p) => p.pending).length;
      const total = state.players.filter((p) => p.id !== state.czarId && p.connected).length;
      hintText = isCzar() ? t('czarWait') : `${t('submissionsIn', state.submissionCount, total)}${pending ? '' : ` · ${t('everyoneIn')}`}`;
      aKey = 'none';
    } else if (state.phase === 'judging' && isCzar()) {
      const all = state.submissions.every((s) => s.revealed);
      aKey = `judge:${all}:${!!ui.focusSub}`;
      aHtml = `<button class="btn ${all && ui.focusSub ? 'accent pulse' : 'primary'}" data-pick ${all && ui.focusSub ? '' : 'disabled'}>${esc(t('pickWinner'))}</button>`;
    } else if (state.phase === 'roundEnd') {
      const canNext = isCzar() || isHost();
      const secs = Math.max(0, state.roundEndsIn || 0) / 1000;
      // "Next round" sits where "Pick winner" was: it stays disabled until everyone has seen the
      // winner (the server refuses it before then too), so a double tap can't skip the reveal.
      if (ui.nextRound !== state.round) {
        ui.nextRound = state.round;
        ui.nextAt = Date.now() + (state.nextIn || 0);
        clearTimeout(ui.nextTimer);
        if (canNext && state.nextIn) ui.nextTimer = setTimeout(render, state.nextIn + 50);
      }
      const nextOk = Date.now() >= ui.nextAt && revealReady();
      aKey = `next:${state.round}:${canNext}:${nextOk}`;
      aHtml = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px;flex:1">
        <div class="timer-bar"><i style="animation-duration:${secs}s"></i></div>
        ${canNext ? `<button class="btn primary" data-next style="min-width:200px" ${nextOk ? '' : 'disabled'}>${esc(t('nextRound'))}</button>` : ''}</div>`;
    }
    if (hint.textContent !== hintText) hint.textContent = hintText;
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = aHtml;
      $('[data-play]', actions)?.addEventListener('click', submit);
      $('[data-redraw]', actions)?.addEventListener('click', async () => { if (await confirmSheet(t('redrawConfirm'))) act('game:redraw'); });
      $('[data-pick]', actions)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; act('game:pick', { submissionId: ui.focusSub }); });
      $('[data-next]', actions)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; act('game:next'); });
    }
    area.classList.toggle('hidden', !playing && !aHtml);
  }

  function updateTop() {
    $('#round', el).innerHTML = `${esc(t('round'))} ${state.round}<small>${esc(t('czar'))}: ${esc(nameOf(state.czarId))}</small>`;
    const mine = state.players.find((p) => p.id === me().id);
    const pill = $('#scores', el);
    pill.innerHTML = `${avatar(mine?.name || '?')}${mine?.score ?? 0} / ${state.settings.scoreToWin}`;
    if (lastScore !== null && mine && mine.score > lastScore) { pill.classList.remove('bump'); void pill.offsetWidth; pill.classList.add('bump'); }
    pill.classList.toggle('fx-hot', revealReady() && fx.streakOf(me().id) >= 2);
    lastScore = mine?.score ?? 0;
    // Dump & Trade: counts down, then shows the votes (lit up once you voted).
    const d = state.dump;
    const btn = $('#dump', el);
    btn.classList.toggle('hidden', !d);
    if (d) {
      const voted = d.votes.includes(me().id);
      const html = d.readyIn > 0
        ? `<span class="ic">♻</span><b>${d.readyIn}</b>`
        : `<span class="ic">♻</span><span class="lbl">${esc(t('dumpBtn'))}</span><b>${d.votes.length}/${d.needed}</b>`;
      if (btn.innerHTML !== html) btn.innerHTML = html;
      btn.classList.toggle('wait', d.readyIn > 0);
      btn.classList.toggle('on', voted);
      btn.title = d.readyIn > 0 ? t('dumpIn', d.readyIn) : t('dumpBtn');
    }
  }

  function update() {
    if (!state?.black || !state.me) return;
    if (ui.round !== state.round) { ui.round = state.round; ui.selected = []; ui.focusSub = null; ui.peek = null; }
    if (ui.peek && state.focusSub !== ui.peekBase) ui.peek = null;
    const handIds = new Set(me().hand.map((c) => c.id));
    for (const id of Object.keys(ui.blanks)) if (!handIds.has(+id)) delete ui.blanks[id];
    if (ui.focusSub && !state.submissions.some((s) => s.id === ui.focusSub && s.revealed)) ui.focusSub = null;
    updateTop();
    updateBlack();
    updateStatus();
    updateCenter();
    updateHand();
  }
  return { el, update, destroy: () => clearInterval(nudgeTimer) };
}

function showScores() {
  const isHost = state.hostId === state.me?.id;
  const rows = [...state.players].sort((a, b) => b.score - a.score).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
      ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === state.me.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
      ${p.id === state.czarId ? `<span class="badge">${esc(t('czar'))}</span>` : ''}
      ${isHost && p.id !== state.me.id && !p.isBot ? `<button class="btn small ghost danger" data-kick="${p.id}">${esc(t('kick'))}</button>` : ''}
      <span class="pts">${p.score}</span></div>`).join('');
  sheet(`<h3>${esc(t('scores'))}</h3>${rows}
    <div class="row" style="margin-top:14px;flex-wrap:wrap"><button class="btn grow" data-share>${esc(t('shareInvite'))}</button>
      ${isHost ? `<button class="btn grow" data-refresh>↻ ${esc(t('refreshPacks'))}</button>` : ''}</div>
    ${isHost ? `<p class="muted" style="font-size:12.5px;margin:8px 0 0">${esc(t('refreshPacksDesc'))}</p>` : ''}`, (el, close) => {
    $('[data-refresh]', el)?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      const r = await act('deck:refresh');
      if (r.ok) { toast(t('packsRefreshed', r.black, r.white)); close(); } else e.currentTarget.disabled = false;
    });
    bindKicks(el);
    el.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => close()));
    $('[data-share]', el).onclick = share;
  });
}

// ---------- Game over ----------
// The podium: 2nd, 1st, 3rd from left to right, the winner with a trophy; scores count up as the steps rise.
function podiumHTML(sorted) {
  return [sorted[1], sorted[0], sorted[2]].map((p, i) => (p ? `<div class="step p${[2, 1, 3][i]}">
      ${[2, 1, 3][i] === 1 ? '<span class="trophy">🏆</span>' : ''}${avatar(p.name)}<span class="name">${esc(p.name)}</span><div class="block" data-score="${p.score}">${p.score}</div></div>` : '')).join('');
}
let podiumShown = '';
function animatePodium(root, winner) {
  const delays = { p3: 200, p2: 450, p1: 750 };
  root.querySelectorAll('.podium .step').forEach((s) => {
    const cls = ['p1', 'p2', 'p3'].find((c) => s.classList.contains(c));
    const b = $('.block', s);
    fx.countUp(b, +b.dataset.score, 900, delays[cls] + 300);
  });
  // Fireworks once per finished game, for a human champion.
  const key = `${state.code}|${state.round}|${state.gameWinnerId}`;
  if (winner && !winner.isBot && podiumShown !== key) {
    podiumShown = key;
    setTimeout(() => fireworks(WATCH ? 9 : 6, 3200, () => audio.sfx('firework')), 900);
  }
}

function GameOver() {
  const el = h(`<div class="screen"></div>`);
  function update() {
    if (!state) return;
    const tg = tableGame(state);
    const sorted = tg?.sortPlayers ? tg.sortPlayers(state) : [...state.players].sort((a, b) => b.score - a.score);
    const winner = state.players.find((p) => p.id === state.gameWinnerId);
    const isHost = state.hostId === state.me?.id;
    const isFish = !!tg?.overHTML; // games with their own results panel (Go Fish, Hearts)
    const title = (tg?.overTitle && tg.overTitle(state)) || (!winner ? t('gameAborted') : winner.isBot && gameOf(state) === 'cah' ? t('randoWon') : t('champion', winner.name));
    const podium = podiumHTML(sorted);
    const history = state.history || [];
    const k = JSON.stringify([state.gameWinnerId, sorted.map((p) => [p.id, p.score]), isHost, history.length, getLang()]);
    if (el.dataset.k === k) return;
    el.dataset.k = k;
    el.innerHTML = `
      <div class="topbar"><button class="icon-btn" id="leave">${ICONS.leave}</button><h2>${esc(t('gameOver'))}</h2>${soundButton()}</div>
      <div class="podium">${podium}</div>
      <p class="champion">${esc(title)}</p>
      ${isFish ? tg.overHTML(state) : ''}
      ${history.length ? `<div class="panel" style="margin-top:18px"><h3>${esc(t('bestMoments'))}</h3><div class="history">
        ${history.map((hh) => cardHTML({ type: 'black', text: hh.black.text, answers: hh.cards, inner: `${blackHTML(hh.black.text, hh.cards)}<small>— ${esc(hh.name)}</small>` })).join('')}
      </div><a class="btn small ghost block" href="/hall.html" target="_blank" rel="noopener" style="margin-top:6px;text-decoration:none">🏆 ${esc(t('hallGameOverLink'))} ↗</a></div>` : ''}
      <div class="lobby-actions">
        ${isHost ? `<button class="btn accent block" id="again">${esc(t('playAgain'))}</button><button class="btn block" id="lobby">${esc(t('backToLobby'))}</button>`
    : `<div class="status center"><span class="waiting-dots">${esc(t('waitingHost'))}</span></div>`}
      </div>`;
    $('#leave', el).onclick = leaveGame;
    bindSound(el);
    animatePodium(el, winner);
    $('#again', el)?.addEventListener('click', () => act('game:start'));
    $('#lobby', el)?.addEventListener('click', () => act('game:lobby'));
  }
  return { el, update };
}

// ---------- Card Workshop: community cards and custom packs ----------
// Outside the LAN, writing needs the 4-letter Workshop code (kept in this browser once entered).
const WS_CODE = 'cae.workshopCode';
const WS_DEST = 'cae.ws.dest';
async function wsApi(url, opts = {}) {
  const code = localStorage.getItem(WS_CODE);
  let res;
  try {
    res = await fetch(url, {
      ...opts,
      headers: { 'content-type': 'application/json', 'x-device-id': store.device, ...(code ? { 'x-workshop-code': code } : {}), ...opts.headers },
    });
  } catch { throw new Error('network'); }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'network');
  return data;
}

// A one-line name prompt (pack names).
const nameSheet = (title, value = '', ok = t('save')) => sheet(
  `<h3>${esc(title)}</h3>
   <form class="stack"><input class="input" maxlength="40" required value="${esc(value)}" placeholder="${esc(t('packName'))}">
     <div class="row"><button type="button" class="btn grow" data-no>${esc(t('cancel'))}</button><button class="btn primary grow">${esc(ok)}</button></div></form>`,
  (el, close) => {
    const input = $('input', el);
    setTimeout(() => { input.focus(); input.select(); }, 60);
    $('[data-no]', el).onclick = () => close(null);
    $('form', el).onsubmit = (e) => { e.preventDefault(); close(input.value.trim() || null); };
  },
);

function Workshop() {
  const ws = { type: 'black', lang: getLang(), filterType: '', sort: 'new', cards: [], packs: [], dest: localStorage.getItem(WS_DEST) || 'community' };
  const plus = ICONS.plus.replace('<svg', '<svg width="14" height="14"');
  const el = h(`<div class="screen">
    <div class="topbar"><button class="icon-btn" id="back">${ICONS.back}</button><h2>${esc(t('workshop'))}</h2></div>
    <form class="panel ws-gate hidden" id="gate">
      <b>${esc(t('wsLockTitle'))}</b><small class="muted">${esc(t('wsLockDesc'))}</small>
      <div class="row"><input class="input code grow" id="gateCode" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="ABCD" required>
        <button class="btn accent">${esc(t('unlock'))}</button></div>
    </form>
    <div class="hidden" id="body">
      <div class="stack">
        <div class="segmented inv" id="type">
          <button data-type="black" class="black">${esc(t('blackCard'))}</button><button data-type="white">${esc(t('whiteCard'))}</button>
        </div>
        <div class="ws-preview" id="preview"></div>
        <div>
          <textarea class="input" id="text" rows="2" maxlength="160" placeholder="${esc(t('cardText'))}"></textarea>
          <div class="row"><p class="hint grow" id="hint"></p><span class="charcount" id="count">0/160</span></div>
        </div>
        <div class="row">
          <button class="btn small" id="blank">${esc(t('insertBlank'))} _</button>
          <div class="spacer"></div>
          <div class="lang-toggle" id="lang"><button data-lang="en">EN</button><button data-lang="fr">FR</button></div>
        </div>
        <div><label class="lbl">${esc(t('author'))}</label><input class="input" id="author" maxlength="24" value="${esc(store.name)}"></div>
        <div class="ws-dest"><label class="lbl">${esc(t('saveTo'))}</label><select class="select" id="dest"></select></div>
        <button class="btn primary block" id="submit">${esc(t('submitCard'))}</button>
      </div>
      <div class="panel ws-packs">
        <div class="row"><h3 class="grow">${esc(t('myPacks'))}</h3>
          <button class="btn small" id="newPack">${plus} ${esc(t('newPack'))}</button>
          <button class="btn small" id="importPack">${esc(t('importPack'))}</button></div>
        <div class="ws-pack-list" id="myPacks"></div>
        <button class="btn small ghost block" id="browse">${esc(t('browsePacks'))}</button>
        <a class="btn small ghost block" href="/cards.html" target="_blank" rel="noopener">${esc(t('mgrOpen'))} ↗</a>
        <input type="file" id="file" accept=".json,application/json" hidden>
      </div>
      <div class="filters" id="filters"></div>
      <div class="ws-list" id="list"></div>
    </div>
  </div>`);
  const text = $('#text', el);
  const authorName = () => $('#author', el).value.trim() || store.name;
  $('#back', el).onclick = () => { history.replaceState(null, '', location.pathname + location.search); render(); };

  // ---- access ----
  function setLocked(locked) {
    $('#gate', el).classList.toggle('hidden', !locked);
    $('#body', el).classList.toggle('hidden', locked);
    if (locked) setTimeout(() => $('#gateCode', el).focus(), 300);
    else { loadPacksList(); loadList(); }
  }
  function fail(e) {
    if (e.message === 'workshop_locked') { localStorage.removeItem(WS_CODE); setLocked(true); }
    toast(tErr(e.message), 'err');
    vibrate(80);
  }
  $('#gate', el).onsubmit = async (e) => {
    e.preventDefault();
    const code = $('#gateCode', el).value.trim().toUpperCase();
    try {
      await wsApi('/api/workshop/unlock', { method: 'POST', body: JSON.stringify({ code }) });
      localStorage.setItem(WS_CODE, code);
      setLocked(false);
    } catch (err) { toast(tErr(err.message), 'err'); vibrate(80); }
  };

  // ---- writing a card ----
  function preview(animate) {
    const value = text.value.trim();
    const blanks = (value.match(/_+/g) || []).length;
    const pick = Math.min(3, Math.max(1, blanks));
    $('#preview', el).innerHTML = cardHTML({ type: ws.type, text: value || t('cardText'), pick, author: authorName() || undefined, cls: animate ? 'swap' : '' });
    $('#count', el).textContent = `${text.value.length}/160`;
  }
  function syncControls() {
    el.querySelectorAll('[data-type]').forEach((b) => b.classList.toggle('on', b.dataset.type === ws.type));
    el.querySelectorAll('#lang [data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === ws.lang));
    $('#blank', el).classList.toggle('hidden', ws.type !== 'black');
    $('#hint', el).textContent = ws.type === 'black' ? t('blackHint') : t('whiteHint');
  }
  el.querySelectorAll('[data-type]').forEach((b) => { b.onclick = () => { ws.type = b.dataset.type; syncControls(); preview(true); }; });
  el.querySelectorAll('#lang [data-lang]').forEach((b) => { b.onclick = () => { ws.lang = b.dataset.lang; syncControls(); loadList(); }; });
  text.addEventListener('input', () => preview(false));
  $('#author', el).addEventListener('input', () => preview(false));
  $('#blank', el).onclick = () => insertBlankAt(text);

  $('#submit', el).onclick = async (e) => {
    const value = text.value.trim();
    if (!value) { text.focus(); return; }
    if (ws.type === 'black' && !value.includes('_')) { toast(tErr('needs_blank'), 'err'); vibrate(80); text.focus(); return; }
    const author = $('#author', el).value.trim();
    if (author) store.name = author;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const pack = ws.packs.find((p) => p.id === ws.dest);
      if (pack) {
        await wsApi(`/api/custom-packs/${pack.id}/cards`, { method: 'POST', body: JSON.stringify({ type: ws.type, text: value, author }) });
        toast(t('addedToPack', pack.name));
        loadPacksList();
      } else {
        await wsApi('/api/community', { method: 'POST', body: JSON.stringify({ type: ws.type, text: value, lang: ws.lang, author }) });
        toast(t('cardAdded'));
        loadList();
      }
      $('#preview .card', el).classList.add('sent');
      vibrate([20, 40, 20]);
      setTimeout(() => { text.value = ''; preview(true); }, 650);
      ui.packs = null;
    } catch (err) { fail(err); } finally { btn.disabled = false; }
  };

  // ---- packs ----
  const myPacks = () => ws.packs.filter((p) => p.mine || p.canEdit); // made here, or shared with me
  function renderDest() {
    if (ws.dest !== 'community' && !myPacks().some((p) => p.id === ws.dest)) ws.dest = 'community';
    const sel = $('#dest', el);
    sel.innerHTML = `<option value="community">${esc(t('destCommunity'))}</option>
      ${myPacks().map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.lang.toUpperCase())}</option>`).join('')}
      <option value="__new">${esc(t('newPackOption'))}</option>`;
    sel.value = ws.dest;
  }
  function setDest(id) { ws.dest = id; localStorage.setItem(WS_DEST, id); renderDest(); }
  $('#dest', el).onchange = async (e) => {
    if (e.target.value !== '__new') { setDest(e.target.value); return; }
    const p = await createPack();
    setDest(p ? p.id : ws.dest);
  };
  function renderMyPacks() {
    const box = $('#myPacks', el);
    const mine = myPacks();
    box.innerHTML = mine.length
      ? mine.map((p) => `<button class="ws-pack" data-id="${esc(p.id)}"><b>${esc(p.name)}</b>
          <small>${esc(t('cardsCount', p.black, p.white))} · ${esc(p.lang.toUpperCase())}</small></button>`).join('')
      : `<p class="muted ws-empty">${esc(t('myPacksEmpty'))}</p>`;
    box.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => packSheet(b.dataset.id); });
  }
  async function loadPacksList() {
    try { ws.packs = await wsApi('/api/packs'); } catch { ws.packs = []; }
    renderMyPacks();
    renderDest();
  }
  async function createPack() {
    const name = await nameSheet(t('newPack'), '', t('create'));
    if (!name) return null;
    try {
      const p = await wsApi('/api/custom-packs', { method: 'POST', body: JSON.stringify({ name, lang: ws.lang, author: authorName() }) });
      ui.packs = null;
      await loadPacksList();
      return p;
    } catch (e) { fail(e); return null; }
  }
  async function importData(data) {
    try {
      const r = await wsApi('/api/custom-packs/import', { method: 'POST', body: JSON.stringify({ pack: data, author: authorName() }) });
      toast(t('imported', r.added, r.skipped));
      ui.packs = null;
      await loadPacksList();
      setDest(r.pack.id);
      return r.pack;
    } catch (e) { fail(e); return null; }
  }
  $('#newPack', el).onclick = async () => { const p = await createPack(); if (p) setDest(p.id); };
  $('#importPack', el).onclick = () => $('#file', el).click();
  $('#file', el).onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { toast(tErr('invalid_pack'), 'err'); return; }
    importData(data);
  };
  $('#browse', el).onclick = () => {
    const groups = [
      [t('customPacks'), ws.packs.filter((p) => p.custom)],
      [t('communityPacks'), ws.packs.filter((p) => p.community)],
      ['English', ws.packs.filter((p) => !p.custom && !p.community && p.lang === 'en')],
      ['Français', ws.packs.filter((p) => !p.custom && !p.community && p.lang === 'fr')],
    ].filter(([, list]) => list.length);
    sheet(`<h3>${esc(t('browsePacks'))}</h3><div class="ps-browse">
      ${groups.map(([name, list]) => `<div class="pack-group"><small>${esc(name)}</small><div class="pack-list">
        ${list.map((p) => `<button class="pack" data-id="${esc(p.id)}"><b>${esc(p.name)}${p.custom || p.community ? ` · ${esc(p.lang.toUpperCase())}` : ''}</b>
          <small>${esc(t('cardsCount', p.black, p.white))}</small></button>`).join('')}
      </div></div>`).join('')}</div>`, (s, close) => {
      s.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => { close(); packSheet(b.dataset.id); }; });
    });
  };

  // Picks one of my packs as a destination (or makes a new one). Returns the pack, or null.
  async function pickTarget(title, exceptId) {
    const mine = myPacks().filter((p) => p.id !== exceptId);
    if (!mine.length) return createPack();
    const picked = await sheet(`<h3>${esc(title)}</h3><div class="ws-pack-list">
        ${mine.map((p) => `<button class="ws-pack" data-id="${esc(p.id)}"><b>${esc(p.name)}</b><small>${esc(t('cardsCount', p.black, p.white))} · ${esc(p.lang.toUpperCase())}</small></button>`).join('')}
        <button class="btn small block" data-new>${plus} ${esc(t('newPack'))}</button></div>`, (s, close) => {
      s.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => close(b.dataset.id); });
      $('[data-new]', s).onclick = () => close('__new');
    });
    if (picked === '__new') return createPack();
    return mine.find((p) => p.id === picked) || null;
  }

  // New text for one of my cards.
  const editSheet = (card) => sheet(
    `<h3>${esc(t('editCardTitle'))}</h3>
     <form class="stack"><textarea class="input" rows="3" maxlength="160" required>${esc(card.text)}</textarea>
       ${card.type === 'black' ? `<button type="button" class="btn small" data-blank>${esc(t('insertBlank'))} _</button>` : ''}
       <div class="row"><button type="button" class="btn grow" data-no>${esc(t('cancel'))}</button><button class="btn primary grow">${esc(t('save'))}</button></div></form>`,
    (s, close) => {
      const ta = $('textarea', s);
      setTimeout(() => ta.focus(), 60);
      $('[data-blank]', s)?.addEventListener('click', () => insertBlankAt(ta));
      $('[data-no]', s).onclick = () => close(null);
      $('form', s).onsubmit = (e) => { e.preventDefault(); close(ta.value.trim() || null); };
    },
  );

  // One pack: its cards, and what you can do with them (the card manager). "Select" picks cards
  // to copy into one of my packs, or, from my own pack, to move to another or remove. In my own
  // pack, tapping a card edits it.
  async function packSheet(id) {
    let p;
    try { p = await wsApi(`/api/packs/${encodeURIComponent(id)}`); } catch (e) { fail(e); return; }
    const view = { q: '', type: '', limit: 200, selecting: false, sel: new Set() };
    sheet(`<div class="pack-sheet">
        <h3 id="psName"></h3>
        <small class="muted" id="psMeta"></small>
        <div class="row ps-actions">
          <a class="btn small" href="/api/packs/${encodeURIComponent(id)}/export" download>${esc(t('exportPack'))}</a>
          ${p.mine ? `<button class="btn small" data-rename>${esc(t('renamePack'))}</button><button class="btn small danger" data-delete>${esc(t('deletePack'))}</button>`
    : `<button class="btn small" data-copy>${esc(t('copyToMine'))}</button>`}
          <span class="grow"></span>
          <button class="btn small accent" data-select>${esc(t('selectCards'))}</button>
        </div>
        <div class="row ps-filter">
          <input class="input grow" type="search" id="psQ" autocomplete="off" placeholder="${esc(t('searchCards'))}">
          <div class="segmented" id="psType"><button data-t="" class="on">${esc(t('all'))}</button><button data-t="black">${esc(t('prompt'))}</button><button data-t="white">${esc(t('answer'))}</button></div>
        </div>
        <div class="ps-bar hidden" id="psBar">
          <b id="psCount"></b><span class="grow"></span>
          <button class="btn small ghost" data-all>${esc(t('selectAll'))}</button>
          <button class="btn small" data-copyto>${esc(t('copyTo'))}</button>
          ${p.canEdit ? `<button class="btn small" data-moveto>${esc(t('moveTo'))}</button><button class="btn small danger" data-remove>${esc(t('removeCards'))}</button>` : ''}
        </div>
        <div class="ps-cards" id="psCards"></div>
      </div>`, (s, close) => {
      const shown = () => p.cards.filter((c) => (!view.type || c.type === view.type) && (!view.q || c.text.toLowerCase().includes(view.q)));
      const changed = () => { loadPacksList(); ui.packs = null; };
      function draw() {
        const black = p.cards.filter((c) => c.type === 'black').length;
        $('#psName', s).textContent = p.name;
        $('#psMeta', s).textContent = `${t('cardsCount', black, p.cards.length - black)} · ${p.lang.toUpperCase()}${p.author ? ` · ${t('by')} ${p.author}` : ''}`;
        $('[data-select]', s).textContent = view.selecting ? t('doneSelecting') : t('selectCards');
        $('#psBar', s).classList.toggle('hidden', !view.selecting);
        $('#psCount', s).textContent = t('nSelected', view.sel.size);
        s.querySelectorAll('#psBar [data-copyto], #psBar [data-moveto], #psBar [data-remove]').forEach((b) => { b.disabled = !view.sel.size; });
        const list = $('#psCards', s);
        const cards = shown();
        if (!p.cards.length) { list.innerHTML = `<p class="muted ws-empty">${esc(t('packEmpty'))}</p>`; return; }
        if (!cards.length) { list.innerHTML = `<p class="muted ws-empty">${esc(t('noCards'))}</p>`; return; }
        list.innerHTML = cards.slice(0, view.limit).map((c) => `<div class="ps-card ${c.type} ${view.selecting ? 'selecting' : ''} ${view.sel.has(c.id) ? 'sel' : ''} ${p.canEdit && !view.selecting ? 'editable' : ''}" data-id="${esc(c.id)}">
            ${view.selecting ? '<i class="ps-check"></i>' : ''}<span>${esc(c.text)}</span>
            ${p.canEdit && !view.selecting ? `<button data-rm="${esc(c.id)}" aria-label="${esc(t('delete'))}">×</button>` : ''}</div>`).join('')
          + (cards.length > view.limit ? `<button class="btn small block" data-more>${esc(t('showAllCards', cards.length))}</button>` : '');
        $('[data-more]', list)?.addEventListener('click', () => { view.limit = Infinity; draw(); });
      }
      // One listener for the whole list: select, edit or remove a card.
      $('#psCards', s).addEventListener('click', async (e) => {
        const rm = e.target.closest('[data-rm]');
        const row = e.target.closest('.ps-card');
        if (!row) return;
        const card = p.cards.find((c) => c.id === row.dataset.id);
        if (!card) return;
        if (rm) {
          try {
            await wsApi(`/api/custom-packs/${encodeURIComponent(id)}/cards/${encodeURIComponent(card.id)}`, { method: 'DELETE' });
            p.cards = p.cards.filter((c) => c !== card);
            draw(); changed();
          } catch (err) { fail(err); }
        } else if (view.selecting) {
          if (view.sel.has(card.id)) view.sel.delete(card.id); else view.sel.add(card.id);
          draw();
        } else if (p.canEdit) {
          const text = await editSheet(card);
          if (!text || text === card.text) return;
          try {
            Object.assign(card, await wsApi(`/api/custom-packs/${encodeURIComponent(id)}/cards/${encodeURIComponent(card.id)}`, { method: 'PATCH', body: JSON.stringify({ text }) }));
            draw(); changed();
          } catch (err) { fail(err); }
        }
      });
      $('#psQ', s).addEventListener('input', (e) => { view.q = e.target.value.trim().toLowerCase(); draw(); });
      s.querySelectorAll('#psType [data-t]').forEach((b) => {
        b.onclick = () => { view.type = b.dataset.t; s.querySelectorAll('#psType [data-t]').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
      });
      $('[data-select]', s).onclick = () => { view.selecting = !view.selecting; view.sel.clear(); draw(); };
      $('[data-all]', s).onclick = () => {
        const ids = shown().map((c) => c.id);
        const all = ids.every((x) => view.sel.has(x));
        ids.forEach((x) => (all ? view.sel.delete(x) : view.sel.add(x)));
        draw();
      };
      async function transfer(move) {
        const target = await pickTarget(move ? t('moveTo') : t('copyTo'), id);
        if (!target) return;
        try {
          const r = await wsApi('/api/custom-packs/transfer', { method: 'POST', body: JSON.stringify({ from: id, to: target.id, cardIds: [...view.sel], move }) });
          const n = move ? r.moved : r.added;
          toast(`${t(move ? 'movedCards' : 'copiedCards', n, target.name)}${r.skipped ? t('alreadyThere', r.skipped) : ''}`);
          if (move) p.cards = p.cards.filter((c) => !view.sel.has(c.id));
          view.sel.clear();
          draw(); changed();
        } catch (err) { fail(err); }
      }
      $('[data-copyto]', s).onclick = () => transfer(false);
      $('[data-moveto]', s)?.addEventListener('click', () => transfer(true));
      $('[data-remove]', s)?.addEventListener('click', async () => {
        if (!(await confirmSheet(t('removeConfirm', view.sel.size)))) return;
        try {
          await wsApi(`/api/custom-packs/${encodeURIComponent(id)}/cards/remove`, { method: 'POST', body: JSON.stringify({ cardIds: [...view.sel] }) });
          p.cards = p.cards.filter((c) => !view.sel.has(c.id));
          view.sel.clear();
          draw(); changed();
        } catch (err) { fail(err); }
      });
      $('[data-rename]', s)?.addEventListener('click', async () => {
        const name = await nameSheet(t('renamePack'), p.name);
        if (!name) return;
        try { p = { ...p, ...(await wsApi(`/api/custom-packs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) })) }; draw(); changed(); } catch (e) { fail(e); }
      });
      $('[data-delete]', s)?.addEventListener('click', async () => {
        if (!(await confirmSheet(t('deletePackConfirm', p.name)))) return;
        try { await wsApi(`/api/custom-packs/${encodeURIComponent(id)}`, { method: 'DELETE' }); close(); changed(); } catch (e) { fail(e); }
      });
      $('[data-copy]', s)?.addEventListener('click', async () => {
        try { if (await importData(await wsApi(`/api/packs/${encodeURIComponent(id)}/export`))) close(); } catch (e) { fail(e); }
      });
      draw();
    });
  }

  // A community card into one of my packs.
  async function addToPack(card) {
    const pack = await pickTarget(t('pickPack'));
    if (!pack) return;
    try {
      await wsApi(`/api/custom-packs/${pack.id}/cards`, { method: 'POST', body: JSON.stringify({ type: card.type, text: card.text, author: card.author }) });
      toast(t('addedToPack', pack.name));
      loadPacksList();
      ui.packs = null;
    } catch (e) { fail(e); }
  }

  // ---- community cards ----
  function renderFilters() {
    const f = $('#filters', el);
    const b = ws.cards.filter((c) => c.type === 'black').length;
    const w = ws.cards.length - b;
    f.innerHTML = `
      <button class="chip ${ws.filterType === '' ? 'on' : ''}" data-f="">${esc(t('all'))}</button>
      <button class="chip ${ws.filterType === 'black' ? 'on' : ''}" data-f="black">${esc(t('prompt'))} · ${b}</button>
      <button class="chip ${ws.filterType === 'white' ? 'on' : ''}" data-f="white">${esc(t('answer'))} · ${w}</button>
      <div class="spacer"></div>
      <button class="chip" data-s>${ws.sort === 'new' ? `↓ ${esc(t('newest'))}` : `♥ ${esc(t('top'))}`}</button>`;
    f.querySelectorAll('[data-f]').forEach((x) => { x.onclick = () => { ws.filterType = x.dataset.f; renderFilters(); renderList(); }; });
    $('[data-s]', f).onclick = () => { ws.sort = ws.sort === 'new' ? 'top' : 'new'; renderFilters(); renderList(); };
  }

  function renderList() {
    const list = $('#list', el);
    let cards = ws.cards.filter((c) => !ws.filterType || c.type === ws.filterType);
    if (ws.sort === 'top') cards = [...cards].sort((a, b) => b.likes - a.likes || b.createdAt - a.createdAt);
    if (!cards.length) { list.innerHTML = `<div class="empty" style="grid-column:1/-1">${esc(t('noCards'))}</div>`; return; }
    list.querySelector('.empty')?.remove();
    keyed(list, cards, (c) => c.id, (c) => {
      const item = h(`<div class="item">${cardHTML({ type: c.type, text: c.text, pick: c.pick, author: c.author })}
        <div class="actions"><button data-like>♥ <span></span></button><button data-pack>${esc(t('addToPack'))}</button>
          ${c.mine ? `<button data-del>${esc(t('delete'))}</button>` : ''}</div></div>`);
      $('[data-like]', item).onclick = async (e) => {
        const btn = e.currentTarget;
        try {
          Object.assign(ws.cards.find((x) => x.id === c.id), await wsApi(`/api/community/${c.id}/like`, { method: 'POST' }));
          btn.classList.add('pop');
          renderList();
        } catch (err) { fail(err); }
      };
      $('[data-pack]', item).onclick = () => addToPack(c);
      $('[data-del]', item)?.addEventListener('click', async () => {
        if (!(await confirmSheet(t('deleteConfirm')))) return;
        try {
          await wsApi(`/api/community/${c.id}`, { method: 'DELETE' });
          ws.cards = ws.cards.filter((x) => x.id !== c.id);
          ui.packs = null;
          renderFilters();
          renderList();
        } catch (err) { fail(err); }
      });
      return item;
    }, (item, c) => {
      const like = $('[data-like]', item);
      like.classList.toggle('liked', c.liked);
      $('span', like).textContent = c.likes;
    });
  }

  async function loadList() {
    try { ws.cards = await wsApi(`/api/community?lang=${ws.lang}`); } catch { ws.cards = []; }
    $('#list', el).innerHTML = '';
    renderFilters();
    renderList();
  }

  syncControls();
  preview(false);
  wsApi('/api/access').then((a) => setLocked(!a.workshop)).catch(() => setLocked(true));
  return { el };
}

// ---------- Card library (live, shared by everyone in the room) ----------
const LIB_PAGE = 60;
const LIB_FILTERS = [['', 'all'], ['black', 'libBlack'], ['white', 'libWhite'], ['changed', 'libChanged'], ['removed', 'libRemoved']];
const MODE_LABEL = { browse: 'modeBrowse', view: 'modeView', edit: 'modeEdit', create: 'modeCreate' };
const hueStyle = (name) => `--hue:${nameHue(name)}`;
const pickOf = (type, text) => (type === 'black' ? Math.min(3, Math.max(1, (text.match(/_+/g) || []).length)) : 1);
const othersHere = () => lib.presence.filter((p) => p.playerId !== state?.me?.id);

function insertBlankAt(ta) {
  const pos = ta.selectionStart ?? ta.value.length;
  const v = ta.value;
  const ins = `${v[pos - 1] && v[pos - 1] !== ' ' ? ' ' : ''}_${v[pos] && v[pos] !== ' ' ? ' ' : ''}`;
  ta.value = v.slice(0, pos) + ins + v.slice(pos);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = pos + ins.length;
  ta.dispatchEvent(new Event('input'));
}

function Library() {
  const f = { q: '', type: '', limit: LIB_PAGE };
  const el = h(`<div class="screen library">
    <div class="topbar">
      <button class="icon-btn" id="back" aria-label="${esc(t('back'))}">${ICONS.back}</button>
      <h2>${esc(t('library'))}</h2>
      <button class="btn small accent" id="new">${ICONS.plus.replace('<svg', '<svg width="16" height="16"')} ${esc(t('newCard'))}</button>
    </div>
    <div class="lib-here" id="here"></div>
    <div class="lib-livebar hidden" id="livebar">
      <div class="lib-livebar-title"><span class="dot"></span>${esc(t('liveNow'))}</div>
      <div class="lib-live-row" id="liverow"></div>
    </div>
    <input class="input" id="q" type="search" autocomplete="off" placeholder="${esc(t('searchCards'))}">
    <div class="filters" id="filters">${LIB_FILTERS.map(([k, s]) => `<button class="chip ${k ? '' : 'on'}" data-f="${k}">${esc(t(s))}</button>`).join('')}</div>
    <p class="lib-count muted" id="count"></p>
    <div class="lib-grid" id="grid"></div>
    <button class="btn block hidden" id="more">${esc(t('showMore'))}</button>
    <p class="fineprint">${esc(t('libraryNote'))}</p>
  </div>`);

  $('#back', el).onclick = () => { history.replaceState(null, '', location.pathname + location.search); render(); };
  $('#new', el).onclick = openCreate;
  $('#q', el).addEventListener('input', (e) => { f.q = e.target.value.trim().toLowerCase(); f.limit = LIB_PAGE; update(); });
  el.querySelectorAll('[data-f]').forEach((b) => {
    b.onclick = () => {
      f.type = b.dataset.f; f.limit = LIB_PAGE;
      el.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b));
      update();
    };
  });
  $('#more', el).onclick = () => { f.limit += LIB_PAGE; update(); };

  const onReconnect = () => sendPresence({ mode: 'browse' }, true);
  socket.on('connect', onReconnect);
  sendPresence({ mode: 'browse' }, true);
  loadLibrary(true);

  function matches(c) {
    if (f.q && !c.text.toLowerCase().includes(f.q)) return false;
    if (f.type === 'changed') return !!(c.original || c.custom);
    if (f.type === 'removed') return !!c.removed;
    return !f.type || c.type === f.type;
  }

  function createItem(item) {
    const node = h('<button class="lib-item"><div class="lib-card"></div><div class="lib-who"></div><div class="lib-tag"></div></button>');
    if (!item.ghost) node.onclick = () => openCard(item.card.key);
    return node;
  }

  function updateItem(node, item) {
    let type; let text; let tag = ''; let who = [];
    if (item.ghost) {
      const p = item.ghost;
      type = p.type; text = p.draft || '…';
      tag = t('isCreating', p.name);
      who = [p];
      node.className = 'lib-item ghost';
      node.setAttribute('style', hueStyle(p.name));
    } else {
      const c = item.card;
      const editor = item.watchers.find((p) => p.mode === 'edit');
      type = c.type; text = editor ? editor.draft || '…' : c.text;
      tag = editor ? t('isEditing', editor.name) : c.removed ? t('removedTag') : c.custom ? t('madeBy', c.author) : c.editedBy ? t('editedBy', c.editedBy) : '';
      who = item.watchers;
      node.className = `lib-item ${c.removed ? 'removed' : ''} ${who.length ? 'live' : ''} ${editor ? 'editing' : ''}`;
      if (who.length) node.setAttribute('style', hueStyle((editor || who[0]).name)); else node.removeAttribute('style');
    }
    const cKey = `${type}|${text}`;
    if (node.dataset.c !== cKey) {
      node.dataset.c = cKey;
      $('.lib-card', node).innerHTML = cardHTML({ type, text, pick: pickOf(type, text) });
    }
    const wKey = who.map((p) => `${p.name}:${p.mode}`).join(',');
    if (node.dataset.w !== wKey) {
      node.dataset.w = wKey;
      $('.lib-who', node).innerHTML = who.map((p) => `<span class="lib-badge" style="${hueStyle(p.name)}" title="${esc(p.name)}">${avatar(p.name)}${p.mode === 'edit' || p.mode === 'create' ? ICONS.pen : ICONS.eye}</span>`).join('');
    }
    $('.lib-tag', node).textContent = tag;
  }

  function update() {
    if (!state) return;
    if (lib.packsKey && lib.packsKey !== JSON.stringify(state.settings.packs)) loadLibrary(true);
    // Who is here
    const here = $('#here', el);
    keyed(here, lib.presence, (p) => `${p.playerId}:${p.mode}`, (p) => h(`<div class="player-chip lib-chip" style="${hueStyle(p.name)}">${avatar(p.name)}<span>${esc(p.name)}${p.playerId === state.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span><small>${esc(t(MODE_LABEL[p.mode] || 'modeBrowse'))}</small></div>`));

    const grid = $('#grid', el);
    if (!lib.cards) { $('#count', el).textContent = '…'; return; }
    const others = othersHere();
    const byKey = new Map();
    for (const p of others) if (p.key) byKey.set(p.key, [...(byKey.get(p.key) || []), p]);
    // "Live now": every card someone else is writing, editing or looking at, pinned on screen
    // whatever the search or filter, so activity is visible without scrolling.
    const rank = (ws) => (ws.some((p) => p.mode === 'edit') ? 0 : 1);
    const liveItems = [
      ...others.filter((p) => p.mode === 'create').map((p) => ({ id: `ghost:${p.playerId}`, ghost: p })),
      ...lib.cards.filter((c) => byKey.has(c.key))
        .map((c) => ({ id: c.key, card: c, watchers: byKey.get(c.key) }))
        .sort((a, b) => rank(a.watchers) - rank(b.watchers)),
    ];
    keyed($('#liverow', el), liveItems, (i) => i.id, createItem, updateItem);
    $('#livebar', el).classList.toggle('hidden', !liveItems.length);

    // The grid keeps its order so cards never jump around under your finger.
    const filtered = lib.cards.filter(matches);
    const items = filtered.slice(0, f.limit).map((c) => ({ id: c.key, card: c, watchers: byKey.get(c.key) || [] }));
    keyed(grid, items, (i) => i.id, createItem, updateItem);
    const shown = Math.min(filtered.length, f.limit);
    $('#count', el).textContent = filtered.length ? t('cardsShown', shown, filtered.length) : t('noCardsFound');
    $('#more', el).classList.toggle('hidden', filtered.length <= f.limit);
  }

  return {
    el,
    update,
    destroy() { socket.off('connect', onReconnect); libSheet?.close(); sendPresence({}, true); },
  };
}

// The sheet for one card: live preview, who is looking at it, and editing with a lock.
function openCard(key) {
  let mode = 'view';
  let draft = '';
  sendPresence({ mode: 'view', key }, true);
  sheet('<div class="lib-sheet" id="ls"></div>', (root, close) => {
    const box = $('#ls', root);
    const cardNow = () => lib.cards?.find((c) => c.key === key);
    libSheet = { refresh, close: () => close(null) };

    function build() {
      const c = cardNow();
      if (!c) return;
      if (mode === 'view') {
        box.innerHTML = `<div class="lib-preview" data-p></div>
          <p class="lib-meta" data-meta></p>
          <div class="lib-watchers" data-w></div>
          <div class="row">
            <button class="btn grow" data-edit>${ICONS.pen.replace('<svg', '<svg width="16" height="16"')} ${esc(t('editCard'))}</button>
            <button class="btn grow danger" data-remove></button>
          </div>`;
        $('[data-edit]', box).onclick = async () => {
          const res = await act('lib:edit', { key });
          if (!res.ok) return;
          mode = 'edit'; draft = cardNow()?.text || ''; build();
        };
        $('[data-remove]', box).onclick = async () => {
          const now = cardNow();
          if (!now) return;
          if (now.custom) {
            if (!await confirmSheet(t('deleteConfirm'))) return;
            act('lib:remove', { key });
          } else act(now.removed ? 'lib:restore' : 'lib:remove', { key });
        };
      } else {
        box.innerHTML = `<div class="lib-preview" data-p></div>
          <textarea class="input" rows="3" maxlength="160" data-ta></textarea>
          <div class="row">${c.type === 'black' ? `<button class="btn small" data-blank>${esc(t('insertBlank'))} _</button>` : ''}<div class="spacer"></div><span class="charcount" data-count></span></div>
          <div class="lib-watchers" data-w></div>
          <div class="row"><button class="btn grow" data-cancel>${esc(t('cancel'))}</button><button class="btn primary grow" data-save>${esc(t('save'))}</button></div>`;
        const ta = $('[data-ta]', box);
        ta.value = draft;
        ta.addEventListener('input', () => { draft = ta.value; sendPresence({ mode: 'edit', key, draft }); refresh(); });
        $('[data-blank]', box)?.addEventListener('click', () => insertBlankAt(ta));
        $('[data-cancel]', box).onclick = () => { mode = 'view'; sendPresence({ mode: 'view', key }, true); build(); };
        $('[data-save]', box).onclick = async () => {
          const res = await act('lib:save', { key, text: draft });
          if (!res.ok) return;
          toast(t('cardSaved'));
          mode = 'view'; build();
        };
        setTimeout(() => ta.focus(), 200);
      }
      refresh();
    }

    function refresh() {
      const c = cardNow();
      if (!c) { if (lib.cards) { toast(t('cardGone')); close(null); } return; }
      const watchers = othersHere().filter((p) => p.key === key);
      const editor = watchers.find((p) => p.mode === 'edit');
      const text = mode === 'edit' ? draft : editor ? editor.draft || '' : c.text;
      const prev = $('[data-p]', box);
      const pKey = `${c.type}|${text}|${editor?.name || ''}`;
      if (prev.dataset.k !== pKey) {
        prev.dataset.k = pKey;
        prev.innerHTML = cardHTML({ type: c.type, text: text || t('cardText'), pick: pickOf(c.type, text), author: c.custom ? c.author : undefined });
        prev.classList.toggle('live', !!editor);
        if (editor) prev.setAttribute('style', hueStyle(editor.name)); else prev.removeAttribute('style');
      }
      const meta = $('[data-meta]', box);
      if (meta) {
        const bits = [c.custom ? t('madeBy', c.author) : c.pack, c.editedBy ? t('editedBy', c.editedBy) : '', c.removed ? t('removedTag') : ''].filter(Boolean);
        meta.innerHTML = esc(bits.join(' · ')) + (c.original ? `<span class="lib-original"><b>${esc(t('originalText'))}:</b> ${esc(c.original)}</span>` : '');
      }
      const count = $('[data-count]', box);
      if (count) count.textContent = `${draft.length}/160`;
      const w = $('[data-w]', box);
      w.innerHTML = editor
        ? `<div class="lib-live" style="${hueStyle(editor.name)}">${avatar(editor.name)}<span>${esc(t('isEditing', editor.name))}</span></div>`
        : watchers.length ? `<small>${esc(t('lookingAtIt'))}</small><div class="lib-avatars">${watchers.map((p) => `<span class="lib-badge" style="${hueStyle(p.name)}">${avatar(p.name)}<b>${esc(p.name)}</b></span>`).join('')}</div>` : '';
      const editBtn = $('[data-edit]', box);
      if (editBtn) editBtn.disabled = !!editor;
      const rm = $('[data-remove]', box);
      if (rm) {
        rm.textContent = c.custom ? t('delete') : c.removed ? t('putBack') : t('removeFromDeck');
        rm.classList.toggle('danger', !c.removed);
        rm.disabled = !!editor;
      }
    }

    build();
  }).then(() => {
    libSheet = null;
    if (current?.key === 'library') sendPresence({ mode: 'browse' }, true);
  });
}

// The sheet for writing a new card; others watch it appear as a "ghost" card in their library.
function openCreate() {
  let type = 'white';
  let draft = '';
  sendPresence({ mode: 'create', type, draft }, true);
  sheet(`<h3>${esc(t('newCard'))}</h3>
    <div class="stack">
      <div class="segmented inv" id="ctype"><button data-t="black" class="black">${esc(t('blackCard'))}</button><button data-t="white" class="on">${esc(t('whiteCard'))}</button></div>
      <div class="lib-preview" data-p></div>
      <div>
        <textarea class="input" rows="2" maxlength="160" data-ta placeholder="${esc(t('cardText'))}"></textarea>
        <div class="row"><p class="hint grow" data-hint></p><span class="charcount" data-count>0/160</span></div>
      </div>
      <div class="row"><button class="btn small hidden" data-blank>${esc(t('insertBlank'))} _</button></div>
      <div class="row"><button class="btn grow" data-cancel>${esc(t('cancel'))}</button><button class="btn primary grow" data-create>${esc(t('create'))}</button></div>
    </div>`, (root, close) => {
    const ta = $('[data-ta]', root);
    libSheet = { refresh() {}, close: () => close(null) };
    const draw = () => {
      $('[data-p]', root).innerHTML = cardHTML({ type, text: draft || t('cardText'), pick: pickOf(type, draft), author: store.name || state?.me?.name });
      $('[data-count]', root).textContent = `${draft.length}/160`;
      $('[data-hint]', root).textContent = type === 'black' ? t('blackHint') : t('whiteHint');
      $('[data-blank]', root).classList.toggle('hidden', type !== 'black');
      root.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === type));
    };
    root.querySelectorAll('[data-t]').forEach((b) => {
      b.onclick = () => { type = b.dataset.t; sendPresence({ mode: 'create', type, draft }, true); draw(); };
    });
    ta.addEventListener('input', () => { draft = ta.value; sendPresence({ mode: 'create', type, draft }); draw(); });
    $('[data-blank]', root).onclick = () => insertBlankAt(ta);
    $('[data-cancel]', root).onclick = () => close(null);
    $('[data-create]', root).onclick = async () => {
      if (!draft.trim()) { ta.focus(); return; }
      const res = await act('lib:create', { type, text: draft });
      if (!res.ok) return;
      vibrate([20, 40, 20]);
      toast(t('cardCreated'));
      close(null);
    };
    draw();
    setTimeout(() => ta.focus(), 250);
  }).then(() => {
    libSheet = null;
    if (current?.key === 'library') sendPresence({ mode: 'browse' }, true);
  });
}

// ---------- Stream screen (TV / Discord screen share) ----------
function Stream() {
  const el = h(`<div class="stream">
    <div class="stream-start" id="start">
      <div class="stream-start-inner">
        <div data-game-logo>${logoHTML(gameOf(state))}</div>
        <button class="btn accent">${esc(t('startShow'))}</button>
        <p class="muted">${esc(t('startShowDesc'))}</p>
      </div>
    </div>
    <header class="st-head">
      <div class="st-brand"><span class="st-logo"><i></i><i></i></span><span data-game-title>${esc(gameTitle(gameOf(state)))}</span></div>
      <div class="st-music" id="np"></div>
      <div class="st-round" id="round"></div>
      <div class="st-clock hidden" data-turn-clock></div>
      <div class="st-join" id="join"></div>
    </header>
    <main class="st-main" id="main"></main>
    <aside class="st-side"><h3>${esc(t('scores'))}</h3><div class="st-box st-board-box"><div id="board" class="st-board st-fit"></div></div></aside>
    <footer class="st-foot">${esc(t('musicCredit'))} ${esc(t('license'))}</footer>
    <div class="st-splash" id="splash"></div>
  </div>`);
  const startEl = $('#start', el);
  startEl.onclick = () => { audio.unlock(); startEl.classList.add('gone'); setTimeout(() => startEl.remove(), 600); };
  // A Chromecast has no way to click, and is allowed to play sound without one.
  if (CAST) { startEl.remove(); el.classList.add('cast'); audio.unlock(); }

  // "Now playing": the room's style, plus the song once sound is on.
  function nowPlaying() {
    const np = $('#np', el);
    if (!state) { np.textContent = ''; return; }
    const playing = audio.nowPlaying();
    const text = `♪ ${styleName(playing?.style || audio.getRoomStyle())}${playing ? ` · ${playing.title}` : ''}`;
    if (np.textContent !== text) { np.textContent = text; np.classList.remove('pop'); void np.offsetWidth; np.classList.add('pop'); }
    np.classList.toggle('muted', !playing);
  }
  audio.onTrack(nowPlaying);
  audio.onChange(nowPlaying);
  addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'f') return;
    if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
  });
  let mode = '';
  let blackKey = '';
  const prevScores = new Map();
  const nameOf = (id) => state.players.find((p) => p.id === id)?.name || '?';

  // ---- live hand activity from the phones ----
  const activity = new Map(); // playerId -> { kind, selected, at }
  let activityRound = 0;
  socket.on('hand:activity', (a) => {
    if (!state || state.phase !== 'playing') return;
    activity.set(a.playerId, { ...a, at: Date.now() });
    seats();
  });
  setInterval(() => { if (state?.phase === 'playing') seats(); }, 500); // lets "busy" shuffles wind down

  // A seat per player: avatar, name, and a little fan of face-down cards that reacts to what they do.
  function seats() {
    const row = $('#seats', el);
    if (!row || !state) return;
    if (activityRound !== state.round) { activity.clear(); activityRound = state.round; }
    const now = Date.now();
    keyed(row, state.players, (p) => p.id, (p) => h(`<div class="seat">
        <div class="seat-fan">${[0, 1, 2, 3, 4].map((i) => `<i style="--i:${i}"></i>`).join('')}</div>
        <span class="seat-badge"></span>
        <div class="seat-who">${avatar(p.name)}<b></b></div>
        <small class="seat-state"></small>
      </div>`), (node, p) => {
      const a = activity.get(p.id);
      let k;
      let label;
      if (p.id === state.czarId) { k = 'czar'; label = t('seatJudge'); }
      else if (p.submitted) { k = 'played'; label = t('seatPlayed'); }
      else if (!p.connected) { k = 'off'; label = t('disconnected'); }
      else if (a?.kind === 'write' && now - a.at < 20000) { k = 'writing'; label = t('seatWriting'); }
      else if (a?.kind === 'swap' && now - a.at < 1800) { k = 'picked swap'; label = t('seatSwapped'); }
      else if (a?.selected > 0) { k = 'picked'; label = t('seatPicked', a.selected); }
      else if (a && now - a.at < 2200) { k = 'busy'; label = t('seatBrowsing'); }
      else { k = 'thinking'; label = t('seatThinking'); }
      const busy = a?.kind === 'scroll' && now - a.at < 2000 && !['played', 'czar', 'off'].includes(k);
      // Each new swap replays the flip, even if the last one is still on screen.
      const swapAt = a?.kind === 'swap' ? a.at : 0;
      if (swapAt && node.dataset.swapAt !== String(swapAt)) { node.dataset.swapAt = swapAt; node.classList.remove('swap'); void node.offsetWidth; }
      node.className = `seat ${k} ${busy ? 'busy' : ''}`;
      node.style.setProperty('--hue', nameHue(p.name));
      // Raise the middle cards of the fan for each picked card (1 → centre, 2 → either side, 3 → all three).
      const n = k === 'played' || k === 'czar' ? 0 : a?.selected || 0;
      const up = n === 1 ? [2] : n === 2 ? [1, 3] : n >= 3 ? [1, 2, 3] : [];
      node.querySelectorAll('.seat-fan i').forEach((card, i) => card.classList.toggle('up', up.includes(i)));
      $('.seat-who b', node).textContent = p.name;
      const st = $('.seat-state', node);
      if (st.textContent !== label) st.textContent = label;
      const badge = $('.seat-badge', node);
      const bk = k === 'czar' ? 'czar' : k === 'played' ? 'played' : k === 'writing' ? 'writing' : k === 'picked swap' ? 'swap' : '';
      if (badge.dataset.k !== bk || (bk === 'swap' && badge.dataset.at !== String(swapAt))) {
        badge.dataset.k = bk;
        badge.dataset.at = swapAt;
        badge.innerHTML = bk === 'czar' ? ICONS.crown : bk === 'played' ? '✓' : bk === 'writing' ? ICONS.pen : bk === 'swap' ? '⇄' : '';
      }
    });
  }

  // The Card Czar, front and center.
  function czarSpot() {
    const box = $('#czar', el);
    if (!box || !state.czarId) return;
    const name = nameOf(state.czarId);
    if (box.dataset.k === name) return;
    box.dataset.k = name;
    box.style.setProperty('--hue', nameHue(name));
    box.innerHTML = `<span class="st-czar-av">${avatar(name)}<span class="crown">${ICONS.crown}</span></span>
      <span><small>${esc(t('tvCzar'))}</small><b>${esc(name)}</b></span>`;
  }

  // Big moments: the round intro (who's the czar) and "all cards are in".
  let lastPhase = '';
  let introRound = 0;
  let splashTimer = null;
  function splash(html, ms) {
    const s = $('#splash', el);
    s.innerHTML = `<div class="st-splash-inner">${html}</div>`;
    s.classList.remove('show'); void s.offsetWidth; s.classList.add('show');
    clearTimeout(splashTimer);
    splashTimer = setTimeout(() => s.classList.remove('show'), ms);
  }
  function moments() {
    const ph = state.phase;
    if (ph === 'playing' && state.round !== introRound) {
      introRound = state.round;
      const name = nameOf(state.czarId);
      splash(`<small>${esc(t('roundOf', state.round))}</small>
        <span class="st-czar-av big" style="--hue:${nameHue(name)}">${avatar(name)}<span class="crown">${ICONS.crown}</span></span>
        <b>${esc(t('czarRound', name))}</b>`, 2600);
    } else if (ph === 'judging' && lastPhase === 'playing') {
      splash(`<b class="allin">${esc(t('allIn'))}</b>`, 1500);
    }
    lastPhase = ph;
  }

  function setMain(m, html) {
    if (m === mode) return false;
    mode = m;
    blackKey = '';
    $('#main', el).innerHTML = html;
    return true;
  }

  function black(slot, answers) {
    const key = `${state.round}|${state.black.text}`;
    if (key !== blackKey) {
      blackKey = key;
      slot.innerHTML = cardHTML({ type: 'black', text: state.black.text, pick: state.black.pick, author: state.black.author, cls: 'enter' });
    }
    setBlackAnswers(slot, state.black, answers);
  }

  function status(text, cls = '', quip = '') {
    const s = $('#ss', el);
    const k = `${text}|${cls}|${quip}`;
    if (!s || s.dataset.k === k) return;
    s.dataset.k = k;
    s.innerHTML = `<div class="status ${cls}">${esc(text)}</div>${quip ? `<div class="quip">${esc(quip)}</div>` : ''}`;
  }

  function board() {
    const list = [...state.players].sort((a, b) => b.score - a.score);
    keyed($('#board', el), list, (p) => p.id, (p) => h(`<div class="st-row">${avatar(p.name)}<span class="n"></span><span class="st-state"></span><b class="pts"></b></div>`), (row, p) => {
      $('.n', row).textContent = p.name;
      const pts = $('.pts', row);
      pts.textContent = p.score;
      const before = prevScores.get(p.id);
      if (before !== undefined && p.score > before) { row.classList.remove('bump'); void row.offsetWidth; row.classList.add('bump'); }
      prevScores.set(p.id, p.score);
      const st = $('.st-state', row);
      const k = p.id === state.czarId && state.phase !== 'lobby' ? 'czar' : state.phase === 'playing' ? (p.submitted ? 'done' : p.pending ? 'think' : '') : '';
      if (st.dataset.k !== k) {
        st.dataset.k = k;
        st.className = `st-state ${k}`;
        st.innerHTML = k === 'czar' ? ICONS.crown : k === 'done' ? '✓' : k === 'think' ? '<i></i><i></i><i></i>' : '';
      }
      row.classList.toggle('off', !p.connected);
      row.classList.toggle('fx-hot', revealReady() && fx.streakOf(p.id) >= 2);
    });
    fitSoon();
  }

  function update() {
    if (!state) {
      setMain(`err:${watchError}`, `<div class="st-center"><p class="st-kicker">${esc(watchError ? tErr(watchError) : t('reconnecting'))}</p></div>`);
      return;
    }
    $('#join', el).innerHTML = `<small>${esc(t('joinOnPhone'))}</small><b>${esc(location.host)}</b><span class="st-code">${esc(state.code)}</span>`;
    nowPlaying();
    $('#round', el).textContent = state.round && state.phase !== 'lobby' ? `${t('roundOf', state.round)} · ${t('czar')}: ${nameOf(state.czarId)}` : '';
    // The scores wait for the drumroll, so the scoreboard doesn't give the winner away.
    if (!(state.winner && !revealReady())) board();
    const ph = state.phase;

    if (ph === 'lobby') {
      setMain('lobby', `<div class="st-box"><div class="st-center st-fit">
        <p class="st-kicker">${esc(t('joinOnPhone'))}</p>
        <div class="st-url">${esc(location.host)}</div>
        <div class="room-code st-bigcode">${state.code.split('').map((c) => `<span>${esc(c)}</span>`).join('')}</div>
        <div class="player-list st-players" id="lp"></div>
        <p class="st-kicker waiting-dots" style="margin-top:calc(var(--u) * 2)">${esc(t('waitingHost'))}</p>
      </div></div>`);
      keyed($('#lp', el), state.players, (p) => p.id, (p) => h(`<div class="player-chip">${avatar(p.name)}<span>${esc(p.name)}</span></div>`));
      fitSoon();
      return;
    }

    if (ph === 'gameOver' && !holdingFinal()) {
      const sorted = [...state.players].sort((a, b) => b.score - a.score);
      const winner = state.players.find((p) => p.id === state.gameWinnerId);
      const title = !winner ? t('gameAborted') : winner.isBot && gameOf(state) === 'cah' ? t('randoWon') : t('champion', winner.name);
      setMain(`over:${state.round}`, `<div class="st-box"><div class="st-over st-fit">
        <div class="podium">${podiumHTML(sorted)}</div>
        <p class="champion">${esc(title)}</p>
        <div class="history st-history">${state.history.map((hh) => cardHTML({ type: 'black', text: hh.black.text, answers: hh.cards, inner: `${blackHTML(hh.black.text, hh.cards)}<small>— ${esc(hh.name)}</small>` })).join('')}</div>
      </div></div>`) && animatePodium(el, winner);
      fitSoon();
      return;
    }

    moments();
    if (ph === 'playing') {
      setMain(`play:${state.round}`, `<div class="st-play">
        <div class="st-box st-play-top-box"><div class="st-play-top st-fit">
          <div class="st-black" id="sb"></div>
          <div class="st-play-side"><div class="st-czar" id="czar"></div><div id="ss"></div><div class="pile st-pile" id="pile"></div></div>
        </div></div>
        <div class="st-box st-seats-box"><div class="st-seats st-fit" id="seats"></div></div>
      </div>`);
      black($('#sb', el), null);
      czarSpot();
      seats();
      const total = state.players.filter((p) => p.id !== state.czarId && p.connected).length;
      const waiting = state.players.filter((p) => p.pending);
      // Once most people have played, call out who everyone is waiting on.
      if (state.submissionCount > 0 && waiting.length && waiting.length <= 2) status(t('waitingOn', waiting.map((p) => p.name).join(' & ')), 'wait');
      else status(t('playersChoosing', state.submissionCount, total));
      keyed($('#pile', el), Array.from({ length: state.submissionCount }, (_, i) => i), (i) => i, (i) => {
        const c = h(backHTML());
        c.style.transform = `rotate(${((i * 37) % 25) - 12}deg) translate(${((i * 29) % 41) - 20}px, ${((i * 17) % 21) - 10}px)`;
        return c;
      });
      fitSoon();
      return;
    }

    // judging, roundEnd, and the final round's reveal before the game-over screen
    setMain(`judge:${state.round}`, `<div class="st-judge">
      <div class="st-box st-judge-side"><div class="st-fit"><div class="st-black small" id="sb"></div><div class="st-czar" id="czar"></div></div></div>
      <div class="st-judge-main">
        <div class="st-judge-status" id="ss"></div>
        <div class="submissions st-subs ${state.black.pick > 1 ? 'multi' : ''}" id="subs"></div>
      </div>
    </div>`);
    czarSpot();
    const ready = revealReady();
    const focus = ph === 'judging' ? state.focusSub : ready ? state.winner?.submissionId : null;
    const sub = state.submissions.find((s) => s.id === focus);
    black($('#sb', el), sub?.cards ? sub.cards.map((c) => c.text) : null);
    if (ph === 'judging') status(state.czarAwayEndsIn != null ? t('czarAway', nameOf(state.czarId)) : t('czarIsJudging', nameOf(state.czarId)), '', state.lastWinner ? t('lastRoundWon', state.lastWinner.name) : '');
    else if (!ready) status(t('andTheWinnerIs'), 'suspense');
    else status(t('wins', state.winner?.name || '?'), 'czar', quipFor(state));
    const subs = $('#subs', el);
    subs.classList.toggle('suspense', !!state.winner && !ready);
    const opts = { judging: ph === 'judging', focusId: state.focusSub, winnerId: ready ? state.winner?.submissionId : null, onFlip: () => audio.sfx('flip') };
    keyed(subs, state.submissions, (s) => s.id, (s) => createSub(s, state.black.pick), (n, s, i) => updateSub(n, s, i, opts));
    fitSoon();
  }

  // ---- autoscaling ----
  // Shrinks an area's content (.st-fit) until it fits its box, by setting --fs (the unit inside
  // is var(--u0) * --fs). A few passes, since shrinking can rewrap rows (seats, chips).
  function fitBox(box) {
    const inner = box?.querySelector(':scope > .st-fit');
    if (!inner || !box.clientWidth || !box.clientHeight) return;
    let fs = 1;
    inner.style.setProperty('--fs', fs);
    for (let i = 0; i < 4; i++) {
      const k = Math.min(box.clientWidth / inner.offsetWidth, box.clientHeight / inner.offsetHeight);
      if (k >= 0.995) break;
      fs = Math.max(0.3, fs * k * (i ? 0.98 : 1));
      inner.style.setProperty('--fs', fs.toFixed(3));
    }
  }
  // The played cards: the card width (and columns) that is largest while every submission fits.
  function fitSubs() {
    const subs = $('#subs', el);
    if (!subs || !state?.black) return;
    const n = Math.max(1, subs.children.length);
    const k = state.black.pick || 1;
    const u = parseFloat(getComputedStyle(el).getPropertyValue('--u0')) || innerWidth / 100;
    const cs = getComputedStyle(subs);
    const W = subs.clientWidth;
    const H = subs.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const g = u * 1.6; // gap between submissions
    const label = u * 1.4; // room for the name tag under a winning card
    let best = { w: 0, cols: 1 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const byW = (W - (cols - 1) * g) / (cols * (k + (k - 1) * 0.05));
      const byH = (H - (rows - 1) * g - rows * label) / (rows * 1.4);
      const w = Math.min(byW, byH);
      if (w > best.w + 0.5) best = { w, cols };
    }
    const w = Math.max(u * 5, Math.min(best.w, u * (k > 1 ? 17 : 22)));
    subs.style.setProperty('--sw', `${Math.floor(w)}px`);
    subs.style.setProperty('--cols', best.cols);
  }
  function fit() {
    el.querySelectorAll('.st-box').forEach(fitBox);
    fitSubs();
  }
  let fitQueued = false;
  function fitSoon() {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fit(); });
  }
  new ResizeObserver(fitSoon).observe(el);
  document.fonts?.ready.then(fitSoon);
  return { el, update };
}

render();
