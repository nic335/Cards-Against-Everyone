// Dominoes: the table screen, its lobby settings and its sounds and banners.
// The rules live on the server (server/games/dominoes.js); this only shows the view it sends.
import { t } from './i18n.js';
import * as audio from './audio.js';
import * as fx from './fx.js';
import { fireworks } from './confetti.js';
import { $, esc, h, vibrate, avatar, toast, sheet, ICONS } from './ui.js';
import { isTrain, trainName, hubHTML, layoutHub } from './dominoes-train.js';
import { chickenBoard } from './dominoes-chicken.js';

export const TURN_TIMES = [0, 15, 20, 30, 45, 60];
const TARGETS = [50, 100, 150, 200, 250];
const nums = (tile) => String(tile).split('-').map(Number);
const isDouble = (tile) => { const [a, b] = nums(tile); return a === b; };
const pipsOf = (tile) => nums(tile).reduce((x, y) => x + y, 0);
const tileText = (tile) => nums(tile).join('|');

// Pip spots in a 3x3 grid (0 = top left, 8 = bottom right). A 6 runs along the long side of the tile.
// 7 to 9 (Mexican Train's double-twelve set) fill the same grid; 10 to 12 use 3 x 4 spots (class d-q).
const PIPS = { 0: [], 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8], 7: [0, 2, 3, 4, 5, 6, 8], 8: [0, 1, 2, 3, 5, 6, 7, 8], 9: [0, 1, 2, 3, 4, 5, 6, 7, 8] };
const SIX_ROWS = [0, 1, 2, 6, 7, 8];
const QUAD = { 10: [0, 1, 2, 3, 5, 6, 8, 9, 10, 11], 11: [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11], 12: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
function half(n, horiz) {
  const quad = n >= 10;
  const on = quad ? QUAD[n] || [] : n === 6 && horiz ? SIX_ROWS : PIPS[n] || [];
  let cells = '';
  for (let i = 0; i < (quad ? 12 : 9); i++) cells += on.includes(i) ? '<i></i>' : '<b></b>';
  return `<span class="d-half ${quad ? 'd-q' : ''}" data-v="${n}">${cells}</span>`;
}

// One domino, face up. The first number is drawn first (top, or left with cls "d-h"): pass "5-3" to show the 5 first.
// data-tile is always the sorted tile ("3-5"). Size: --s (the short side) on the tile or a parent.
export function tileHTML(tile, cls = '') {
  const [a, b] = nums(tile);
  const horiz = /(^|\s)d-h(\s|$)/.test(cls);
  return `<div class="d-tile ${horiz ? '' : 'd-v'} ${cls}" data-tile="${Math.min(a, b)}-${Math.max(a, b)}">${half(a, horiz)}${half(b, horiz)}</div>`;
}
const backHTML = (cls = '') => `<i class="d-back ${cls}"></i>`;

export function homeFan() {
  return `<div class="fan d-fan">${tileHTML('6-6')}${tileHTML('3-5')}${tileHTML('1-4')}</div>`;
}

export const META = {
  minPlayers: 2,
  tagline: 'd_tagline',
  needPlayers: 'd_needPlayers',
  addBot: 'dom:addBot',
  removeBot: 'dom:removeBot',
  onTheClock(state, { WATCH } = {}) {
    if (!state) return false;
    if (WATCH) return true;
    return state.phase === 'playing' && !!state.me && state.turn === state.me.id;
  },
};
// What app.js's TABLE_GAMES reads (the same names as lastcard.js).
export const { minPlayers, tagline, needPlayers } = META;
export const botEvents = { add: META.addBot, remove: META.removeBot };
export const onTheClock = (state) => META.onTheClock(state);

// ---------- lobby settings ----------
export function settingsHTML(s, dis, { stepper, cycle, sw, fmtTurnTime }) { // eslint-disable-line no-unused-vars
  const variant = `<div class="setting"><div class="s-label"><b>${esc(t('d_variant'))}</b><small>${esc(t('d_variantDesc'))}</small></div>${cycle('variant', ['classic', 'train', 'chicken'], (v) => t(`d_variant_${v || 'classic'}`))}</div>`;
  if (s.variant === 'chicken') {
    return `${variant}
    <div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 2, 8)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('c_set'))}</b><small>${esc(t('c_setDesc'))}</small></div>${cycle('cfSet', [9, 12], (v) => t('c_setN', v || 9))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('c_rounds'))}</b><small>${esc(t('c_roundsDesc'))}</small></div>${cycle('cfRounds', [0, 3, 5], (v) => (v ? t('c_roundsN', v) : t('c_roundsAll', (s.cfSet || 9) + 1)))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('d_turnTime'))}</b><small>${esc(t('d_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
  }
  if (s.variant === 'train') {
    return `${variant}<div class="setting"><div class="s-label"><b>${esc(t('t_rounds'))}</b><small>${esc(t('t_roundsDesc'))}</small></div>${cycle('rounds', [13, 7, 4, 1], (v) => t('t_roundsN', v || 13))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 2, 8)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('d_turnTime'))}</b><small>${esc(t('d_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
  }
  return `${variant}<div class="setting"><div class="s-label"><b>${esc(t('d_target'))}</b><small>${esc(t('d_targetDesc'))}</small></div>${cycle('target', TARGETS, (v) => `${v || 100} ${t('d_pts')}`)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 2, 4)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('d_mode'))}</b><small>${esc(t('d_modeDesc'))}</small></div>${cycle('mode', ['draw', 'block'], (v) => t(`d_mode_${v || 'draw'}`))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('d_spinners'))}</b><small>${esc(t('d_spinnersDesc'))}</small></div>${cycle('spinners', ['off', 'first', 'all'], (v) => t(`d_spinners_${v || 'off'}`))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('d_turnTime'))}</b><small>${esc(t('d_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
}

export function rulesHTML(settings) {
  if (settings?.variant === 'chicken') return `<div class="panel d-rules"><h3>${esc(t('c_rulesTitle'))}</h3><ul>${t('c_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
  if (settings?.variant === 'train') return `<div class="panel d-rules"><h3>${esc(t('t_rulesTitle'))}</h3><ul>${t('t_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
  return `<div class="panel d-rules"><h3>${esc(t('d_rulesTitle'))}</h3><ul>${t('d_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
}

// ---------- sounds and banners when something happens ----------
export function effects(state, p, { WATCH }) {
  p = p || {};
  const meId = state.me?.id;
  const name = (id) => state.players.find((x) => x.id === id)?.name || '?';
  if (state.phase !== p.phase || state.round !== p.round) {
    if (state.phase === 'playing' && (p.phase !== 'playing' || state.round !== p.round)) {
      audio.sfx('shuffle'); audio.sfx('deal');
      if (isTrain(state)) fx.banner(`<small>${esc(t('t_roundN', state.round, state.settings.rounds || 13))}</small><b>${esc(t('t_engine', state.train?.engine ?? 12))}</b>`, { kind: 'round', ms: 1700 });
      else if (!WATCH) fx.banner(`<small>${esc(t('d_handN', state.round))}</small><b>${esc(t('d_shuffled'))}</b>`, { kind: 'round', ms: 1500 });
    }
    if ((state.phase === 'roundEnd' || state.phase === 'gameOver') && state.results && p.phase === 'playing') {
      const r = state.results;
      const won = !!meId && r.winnerId === meId;
      const inHand = r.hands.some((x) => x.playerId === meId);
      if (r.low) {
        fx.banner(`<small>${esc(r.reason === 'domino' ? t('t_wentOut', name(r.winnerId)) : t('t_blocked'))}</small><b>${esc(r.reason === 'domino' ? t('d_domino') : t('d_blockedTitle'))}</b>`, { kind: r.reason === 'domino' ? 'win' : 'round', ms: 1900 });
      } else if (r.reason === 'domino') {
        fx.banner(`<small>${esc(name(r.winnerId))}</small><b>${esc(t('d_domino'))}</b>`, { kind: 'win', ms: 1900 });
      } else {
        fx.banner(`<small>${esc(r.winnerId ? t('d_fewestPips', name(r.winnerId)) : t('d_noPoints'))}</small><b>${esc(t('d_blockedTitle'))}</b>`, { kind: 'round', ms: 1900 });
      }
      if (won || (WATCH && r.winnerId)) {
        audio.sfx('fanfare');
        fx.rain(['🎉', '⭐', '🏆'], 26);
        if (r.reason === 'domino' || WATCH) fireworks(WATCH ? 8 : 5, 2400, () => audio.sfx('firework'));
        if (won) vibrate([40, 40, 80]);
      } else if (inHand) audio.sfx(r.reason === 'blocked' ? 'sad' : 'submitDone');
    }
  }
  if (state.phase !== 'playing') return;
  const fresh = state.round === p.round && p.moveNo != null ? (state.log || []).filter((e) => e.n > p.moveNo) : [];
  for (const e of fresh) {
    if (e.kind === 'play') audio.sfx(isDouble(e.tile) ? 'flip' : 'play');
    if (e.kind === 'draw') audio.sfx(e.playerId === meId ? 'deal' : 'select');
    if (e.kind === 'pass') {
      audio.sfx('tap');
      if (e.playerId === meId && !WATCH) toast(t('d_youPassed'));
    }
  }
  if (!WATCH && meId && state.turn === meId && p.turn !== meId) {
    audio.sfx('czar'); vibrate([30, 60, 30]);
  }
}

// ---------- the line of play: one straight row on a board you can zoom and drag ----------
// The row keeps its real size (--s); a camera (translate + scale) shows it. It fits the whole line
// on its own until the player pinches, drags or scrolls; then it stays put, except that a new tile
// that would land out of sight is brought into view. The fit button (or a double tap) goes back.
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2.5;
const AUTO_MIN = 0.34; // below this the automatic view follows the newest tile instead of showing everything
const CF_MIN = 0.22; // Chicken Foot's board: the smallest zoom that still shows all of it

// ---------- the table ----------
export function Table(api) {
  const { getState, act, leaveGame, soundButton, bindSound, WATCH } = api;
  const el = h(`<div class="screen game wide d-screen ${WATCH ? 'd-tv' : ''}">
    <div class="game-top">
      ${WATCH ? '' : `<button class="icon-btn" id="leave" aria-label="${esc(t('leave'))}">${ICONS.leave}</button>`}
      <div class="round" id="round"></div>
      <div class="spacer"></div>
      <span class="turn-clock hidden" data-turn-clock></span>
      ${WATCH ? '' : soundButton()}
      <button class="score-pill" id="scores"></button>
    </div>
    <div class="d-seats" id="seats"></div>
    <div class="d-table" id="table">
      <div class="d-bone hidden" id="bone"></div>
      <div class="d-view" id="view">
        <div class="d-world" id="line"></div>
        <div class="d-zoom" id="zoom">
          <button data-z="out" aria-label="${esc(t('d_zoomOut'))}">−</button>
          <button data-z="fit" aria-label="${esc(t('d_fit'))}">⤢</button>
          <button data-z="in" aria-label="${esc(t('d_zoomIn'))}">+</button>
        </div>
        <small class="d-zoom-hint" id="zoomHint">${esc(t('d_zoomHint'))}</small>
      </div>
      <button class="d-map hidden" id="map"></button>
      <div class="d-msg" id="msg"></div>
    </div>
    <div class="d-panel" id="panel"></div>
    <div class="hand-area d-hand-area" id="handArea">
      <div class="hand-hint" id="hint"></div>
      <div class="d-hand" id="hand"></div>
      <div class="hand-actions" id="actions"></div>
    </div>
  </div>`);
  const ui = { sel: null, phaseKey: '', shownN: -1, lineKey: '', prevHand: null, handRound: null, fresh: [] };
  const state = () => getState();
  const me = () => state().me;
  const nameOf = (id) => state().players.find((p) => p.id === id)?.name || '?';
  const myTurn = () => state().phase === 'playing' && !!me() && state().turn === me().id;
  const sidesOf = (tile) => (myTurn() ? me().plays?.find((x) => x.tile === tile)?.sides || [] : []);
  // The open number at an end ('left', 'right' or a branch tip like '12u').
  const train = () => isTrain(state());
  // Classic: the line is empty until someone leads. Mexican Train always has its station.
  const noLine = () => !train() && !state().cf?.center && !state().line?.length; // Chicken Foot starts with its double down
  const endVal = (side) => { const s = state(); if (s.cf) return s.cf.branches.find((b) => b.id === side)?.v; if (isTrain(s)) return s.train?.trains.find((x) => x.id === side)?.v; return side === 'left' ? s.ends?.left : side === 'right' ? s.ends?.right : (s.arms || []).find((m) => m.id === side)?.v; };
  // One end per open number: playing on two ends that show the same number is the same move for the hand.
  const choicesOf = (tile) => { if (train()) return sidesOf(tile); const seen = new Set(); return sidesOf(tile).filter((x) => { const v = endVal(x); if (seen.has(v)) return false; seen.add(v); return true; }); };

  $('#leave', el)?.addEventListener('click', leaveGame);
  $('#scores', el).onclick = standings;
  if (!WATCH) bindSound(el);

  function standings() {
    const s = state();
    const target = s.settings.target || 100;
    if (s.variant === 'chicken') {
      const rows = [...s.players].sort((a, b) => a.score - b.score).map((p, i) => `<div class="score-row ${p.connected ? '' : 'muted'}">
        ${avatar(p.name)}<span class="n">${i === 0 && p.score < Math.max(...s.players.map((x) => x.score)) ? '👑 ' : ''}${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
        <span class="pts">${p.score}</span></div>`).join('');
      sheet(`<h3>${esc(t('scores'))}</h3><p class="muted" style="font-size:13px;margin:0 0 4px">${esc(t('c_handOf', s.round || 1, s.rounds || 10))} · ${esc(t('c_setN', s.settings.cfSet || 9))}</p>
        ${rows}<p class="muted" style="font-size:12.5px">${esc(t('c_pointsHow'))}</p>${rulesHTML(s.settings)}`);
      return;
    }
    if (isTrain(s)) {
      const rows = [...s.players].sort((a, b) => a.score - b.score).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
        ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span><span class="pts">${p.score}</span></div>`).join('');
      sheet(`<h3>${esc(t('scores'))}</h3><p class="muted" style="font-size:13px;margin:0 0 4px">${esc(t('t_roundN', s.round || 1, s.settings.rounds || 13))} · ${esc(t('t_lowWins'))}</p>
        ${rows}<p class="muted" style="font-size:12.5px">${esc(t('t_pointsHow'))}</p>${rulesHTML(s.settings)}`);
      return;
    }
    const rows = [...s.players].sort((a, b) => b.score - a.score).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
      ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}
        <span class="d-prog"><i style="width:${Math.min(100, (p.score / target) * 100).toFixed(1)}%"></i></span></span>
      <span class="pts">${p.score}</span></div>`).join('');
    sheet(`<h3>${esc(t('scores'))}</h3><p class="muted" style="font-size:13px;margin:0 0 4px">${esc(t('d_targetLine', target))} · ${esc(t(`d_mode_${s.settings.mode || 'draw'}`))}</p>
      ${rows}<p class="muted" style="font-size:12.5px">${esc(t('d_pointsHow'))}</p>${rulesHTML(s.settings)}`);
  }

  // Seats: everyone else, in turn order starting after me (the TV shows everyone).
  function seatsOrder() {
    const s = state();
    const ids = s.seats?.length ? s.seats.filter((id) => s.players.some((p) => p.id === id)) : s.players.map((p) => p.id);
    for (const p of s.players) if (!ids.includes(p.id)) ids.push(p.id);
    if (!s.me) return ids;
    const i = ids.indexOf(s.me.id);
    return i < 0 ? ids : [...ids.slice(i + 1), ...ids.slice(0, i)];
  }

  function updateSeats() {
    const s = state();
    const box = $('#seats', el);
    const html = seatsOrder().map((id) => {
      const p = s.players.find((x) => x.id === id);
      const turn = s.phase === 'playing' && s.turn === id;
      const st = !p.inRound && s.phase !== 'lobby' ? t('d_waitingNext') : !p.connected ? t('d_offline') : p.passed && s.phase === 'playing' ? t('d_passed') : '';
      const n = p.tiles || 0;
      const mini = s.phase === 'lobby' || !p.inRound ? '' : `<div class="d-mini">${Array.from({ length: Math.min(n, 7) }, () => backHTML()).join('')}<b>${n}</b></div>`;
      return `<div class="d-seat ${turn ? 'turn' : ''} ${p.passed && s.phase === 'playing' ? 'passed' : ''} ${p.connected ? '' : 'off'}" data-id="${id}">
        ${avatar(p.name)}<div class="d-seat-txt"><b>${p.isBot || p.sim ? '🤖 ' : ''}${esc(p.name)}</b>${st ? `<small>${esc(st)}</small>` : `<small>${p.score} ${esc(t('d_pts'))}</small>`}</div>${mini}</div>`;
    }).join('');
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
  }

  function updateBone() {
    const s = state();
    const box = $('#bone', el);
    const show = (s.phase === 'playing' || s.phase === 'roundEnd') && ((s.settings.mode || 'draw') === 'draw' || isTrain(s) || s.variant === 'chicken');
    box.classList.toggle('hidden', !show);
    $('#table', el).classList.toggle('has-bone', show);
    const html = show ? `<div class="d-stack">${Array.from({ length: Math.min(3, s.boneyard) }, () => backHTML('d-h')).join('')}</div>
      <b>${s.boneyard}</b><small>${esc(t('d_boneyard'))}</small>` : '';
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
  }

  // ---------- the camera over the line ----------
  const cam = { z: 1, x: 0, y: 0, auto: true, W: 0, H: 0 };
  const view = () => $('#view', el);
  const world = () => $('#line', el);
  function applyCam(smooth) {
    const w = world();
    w.classList.toggle('smooth', !!smooth);
    w.style.transform = `translate(${cam.x.toFixed(1)}px, ${cam.y.toFixed(1)}px) scale(${cam.z.toFixed(4)})`;
    view().classList.toggle('manual', !cam.auto);
  }
  // Keeps some of the line on screen whatever the drag.
  function clampCam() {
    const v = view();
    const vw = v.clientWidth;
    const vh = v.clientHeight;
    const w = cam.W * cam.z;
    const hh = cam.H * cam.z;
    const keep = 60;
    cam.x = w <= vw ? Math.min(Math.max(cam.x, -w + keep), vw - keep) : Math.min(Math.max(cam.x, vw - w - vw / 2), vw / 2);
    cam.y = Math.min(Math.max(cam.y, -hh + keep), vh - keep);
  }
  // Where a tile sits in world coordinates (its centre).
  function tileSpot(n) {
    const node = n == null ? null : world().querySelector(`[data-n="${n}"]`);
    if (!node) return null;
    let x = node.offsetWidth / 2;
    let y = node.offsetHeight / 2;
    for (let n = node; n && n !== world(); n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    return { x, y };
  }
  function fitCam(focusN) {
    const v = view();
    const vw = v.clientWidth;
    const vh = v.clientHeight;
    if (!cam.W || !vw) return;
    const pad = 24;
    const fit = Math.min(1.25, (vw - pad) / cam.W, (vh - pad) / cam.H);
    if (state()?.cf?.center) {
      // Chicken Foot grows every way: show it all down to a small size, then follow the newest tile.
      cam.z = Math.max(CF_MIN, fit);
      const spot = fit >= CF_MIN ? { x: cam.W / 2, y: cam.H / 2 } : tileSpot(focusN) || { x: cam.W / 2, y: cam.H / 2 };
      cam.x = vw / 2 - spot.x * cam.z;
      cam.y = vh / 2 - spot.y * cam.z;
      return;
    }
    cam.z = Math.max(AUTO_MIN, fit);
    cam.y = (vh - cam.H * cam.z) / 2;
    if (fit >= AUTO_MIN) cam.x = (vw - cam.W * cam.z) / 2;
    else {
      // Too long to show whole: follow the end where the last tile went.
      const spot = tileSpot(focusN) || { x: cam.W };
      cam.x = Math.min(0, Math.max(vw - cam.W * cam.z, vw / 2 - spot.x * cam.z)); // no empty felt at the ends
    }
  }
  function zoomAt(z, px, py) {
    const nz = Math.min(ZOOM_MAX, Math.max(Math.min(ZOOM_MIN, cam.z), z));
    cam.x = px - (px - cam.x) * (nz / cam.z);
    cam.y = py - (py - cam.y) * (nz / cam.z);
    cam.z = nz;
    cam.auto = false;
    clampCam();
  }
  // A new tile out of sight in a view the player moved: slide it into view (same zoom).
  function reveal(n) {
    const spot = tileSpot(n);
    if (!spot) return;
    const v = view();
    const sx = cam.x + spot.x * cam.z;
    const sy = cam.y + spot.y * cam.z;
    const m = 50;
    if (sx < m || sx > v.clientWidth - m) cam.x = v.clientWidth / 2 - spot.x * cam.z;
    if (sy < m || sy > v.clientHeight - m) cam.y = v.clientHeight / 2 - spot.y * cam.z;
    clampCam();
  }
  function refit(smooth) {
    if (!cam.W) return;
    if (cam.auto) fitCam(ui.focusN); else clampCam();
    applyCam(smooth);
  }

  // Touch: one finger drags, two pinch (and drag). Mouse: drag; wheel or trackpad pinch zooms.
  (function bindGestures() {
    const v = view();
    const pts = new Map();
    let last = null; // { x, y, d } of the previous move: midpoint and finger distance
    let moved = 0;
    let vel = { x: 0, y: 0, t: 0 }; // drag speed (px per ms), for the fling when the finger lifts
    let fling = 0;
    let lastTap = { t: 0, x: 0, y: 0 };
    const stopFling = () => { cancelAnimationFrame(fling); fling = 0; };
    // iOS Safari: keep its own page zoom out of the board.
    for (const g of ['gesturestart', 'gesturechange']) v.addEventListener(g, (e) => e.preventDefault());
    // iOS Safari: touch-action alone doesn't stop the page from taking over a drag (it scrolls the
    // page a few pixels in, then cancels our pointers and the board stops). Blocking touchmove does.
    // (Not touchstart: that would also swallow taps on the open ends.)
    v.addEventListener('touchmove', (e) => { if (cam.W) e.preventDefault(); }, { passive: false });
    const mid = () => {
      const p = [...pts.values()];
      if (p.length === 1) return { x: p[0].x, y: p[0].y, d: 0 };
      return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) };
    };
    const local = (e) => { const r = v.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    v.addEventListener('pointerdown', (e) => {
      if (!pts.size) moved = 0;
      if (e.target.closest('.d-zoom, .d-map') || !cam.W) return;
      stopFling();
      pts.set(e.pointerId, local(e));
      last = mid();
      vel = { x: 0, y: 0, t: performance.now() };
      ui.dragging = true;
    });
    v.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, local(e));
      const m = mid();
      const dx = m.x - last.x;
      const dy = m.y - last.y;
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved < 6 && pts.size === 1) return; // still a tap (an open end can be tapped)
      if (!v.hasPointerCapture(e.pointerId)) { try { v.setPointerCapture(e.pointerId); } catch { /* gone */ } }
      v.classList.add('dragging');
      cam.auto = false;
      cam.x += dx;
      cam.y += dy;
      const now = performance.now();
      const dt = Math.max(1, now - vel.t);
      // A smoothed speed: the last few moves count most.
      vel = { x: vel.x * 0.6 + (dx / dt) * 0.4, y: vel.y * 0.6 + (dy / dt) * 0.4, t: now };
      if (pts.size >= 2 && last.d > 0 && m.d > 0) zoomAt(cam.z * (m.d / last.d), m.x, m.y);
      else clampCam();
      applyCam(false);
      last = m;
      $('#zoomHint', el).classList.add('gone');
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId);
      const wasPinch = pts.size > 1;
      pts.delete(e.pointerId);
      last = pts.size ? mid() : null;
      if (pts.size) { vel = { x: 0, y: 0, t: performance.now() }; return; }
      v.classList.remove('dragging');
      ui.dragging = false;
      if (ui.lineLater) { ui.lineLater = false; updateLine(); }
      if (e.type !== 'pointerup') return;
      // Double tap: zoom in there, or back to the whole line when already close.
      if (moved < 6 && !wasPinch && !e.target.closest('.d-end')) {
        const now = performance.now();
        if (now - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) {
          lastTap.t = 0;
          if (!cam.auto && cam.z >= 1.2) { cam.auto = true; refit(true); } else { zoomAt(Math.max(1.6, cam.z * 2), p.x, p.y); applyCam(true); }
          return;
        }
        lastTap = { t: now, x: p.x, y: p.y };
        return;
      }
      // Fling: keep sliding after a quick drag, slowing down.
      if (wasPinch || performance.now() - vel.t > 80 || Math.hypot(vel.x, vel.y) < 0.25) return;
      let { x: vx, y: vy } = vel;
      let tPrev = performance.now();
      const step = (now) => {
        const dt = Math.min(40, now - tPrev);
        tPrev = now;
        cam.x += vx * dt;
        cam.y += vy * dt;
        const keepX = cam.x;
        const keepY = cam.y;
        clampCam();
        if (cam.x !== keepX) vx = 0; // hit the edge
        if (cam.y !== keepY) vy = 0;
        applyCam(false);
        const decay = Math.pow(0.994, dt);
        vx *= decay;
        vy *= decay;
        fling = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0;
      };
      fling = requestAnimationFrame(step);
    };
    v.addEventListener('pointerup', up);
    // A finger lifted outside the board (before it was captured) still ends the drag.
    for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (el.isConnected) up(e); });
    v.addEventListener('pointercancel', up);
    v.addEventListener('lostpointercapture', up);
    // A drag that ended on an open end isn't a tap on it.
    v.addEventListener('click', (e) => { if (moved >= 6 && !e.target.closest('.d-zoom, .d-map')) { e.stopPropagation(); e.preventDefault(); } }, true);
    v.addEventListener('wheel', (e) => {
      if (!cam.W) return;
      e.preventDefault();
      const p = local(e);
      if (e.ctrlKey || !e.deltaX) zoomAt(cam.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
      else { cam.auto = false; cam.x -= e.deltaX; cam.y -= e.deltaY; clampCam(); }
      applyCam(false);
      $('#zoomHint', el).classList.add('gone');
    }, { passive: false });
    // (mouse double clicks: the same as a double tap)
    v.addEventListener('dblclick', (e) => {
      if (e.target.closest('.d-zoom, .d-end, .d-map') || lastTap.t === 0) return;
      const p = local(e);
      if (!cam.auto && cam.z >= 1.2) { cam.auto = true; refit(true); } else { zoomAt(Math.max(1.6, cam.z * 2), p.x, p.y); applyCam(true); }
    });
    $('#map', el).addEventListener('click', () => {
      ui.expanded = !ui.expanded;
      cam.auto = true;
      ui.lineKey = '';
      audio.sfx('select');
      updateLine();
    });
    $('#zoom', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-z]');
      if (!b) return;
      const c = { x: v.clientWidth / 2, y: v.clientHeight / 2 };
      if (b.dataset.z === 'fit') { cam.auto = true; refit(true); return; }
      zoomAt(cam.z * (b.dataset.z === 'in' ? 1.35 : 1 / 1.35), c.x, c.y);
      applyCam(true);
    });
  }());

  // ---------- folding a long line into a U ----------
  // When the straight line can't be shown at a readable size, it is folded like a sideways U: the
  // left end's tiles on top (running right to left), the right end's below, both open ends on the
  // right, the bend on the left. Tiles that don't fit in the middle are tucked into the bend
  // ("⋯ 12"); the small map shows the whole line and opens it straight (and folds it back).
  const FOLD_ZOOM = 0.6;
  function foldOf(line, size) {
    const g = size * 0.08;
    const tw = (e) => (e.a === e.b ? size : 2 * size) + g;
    const vw = view().clientWidth || 360;
    const full = 2 * (size + g) + line.reduce((w, e) => w + tw(e), 0);
    if (full * FOLD_ZOOM <= vw || line.length < 6) return { fold: false, k: 0 };
    const cap = vw / FOLD_ZOOM - (size + g) - size * 1.4;
    const take = (list) => { let w = 0; let k = 0; for (const e of list) { w += tw(e); if (w > cap) break; k++; } return Math.max(2, k); };
    let kTop = take(line);
    let kBot = take([...line].reverse());
    if (kTop + kBot >= line.length) { kTop = Math.ceil(line.length / 2); kBot = line.length - kTop; }
    return { fold: true, kTop, kBot, hidden: line.length - kTop - kBot, k: `${kTop}/${kBot}` };
  }
  const placedHTML = (e, face, cls, drop) => tileHTML(face, `${cls} ${e.n === drop ? 'd-drop' : ''}`).replace('class="d-tile', `data-n="${e.n}" class="d-tile`);
  const endBtn = (side, v, cls = '') => `<button class="d-end ${cls}" data-side="${side}" aria-label="${esc(t('d_playOn', v))}"></button>`;
  function boardHTML(s, line, size, drop) {
    const f = ui.expanded ? { fold: false } : foldOf(line, size);
    ui.fold = f;
    const flat = (e) => placedHTML(e, `${e.a}-${e.b}`, e.a === e.b ? '' : 'd-h', drop);
    let rows;
    if (!f.fold) rows = `<div class="d-row" data-row="main" style="--s:${size}px">${endBtn('left', s.ends?.left)}${line.map(flat).join('')}${endBtn('right', s.ends?.right)}</div>`;
    else {
      // Top row, drawn right to left: halves swapped so matching numbers still touch.
      const top = line.slice(0, f.kTop).reverse().map((e) => placedHTML(e, `${e.b}-${e.a}`, e.a === e.b ? '' : 'd-h', drop)).join('');
      const bottom = line.slice(line.length - f.kBot).map(flat).join('');
      rows = `<div class="d-row d-fold" data-row="top" style="--s:${size}px">${top}${endBtn('left', s.ends?.left)}</div>
        <div class="d-row d-fold" data-row="bottom" style="--s:${size}px">${bottom}${endBtn('right', s.ends?.right)}</div>
        <div class="d-bend" style="--s:${size}px">${f.hidden ? `<b>⋯ ${f.hidden}</b>` : ''}</div>`;
    }
    const shown = new Set(line.map((e) => e.n));
    if (f.fold) line.slice(f.kTop, line.length - f.kBot).forEach((e) => shown.delete(e.n));
    const cols = (s.arms || []).filter((m) => shown.has(m.at)).map((m) => {
      const up = m.dir === 'up';
      const cells = (up ? [...m.tiles].reverse() : m.tiles).map((e) => placedHTML(e, up ? `${e.b}-${e.a}` : `${e.a}-${e.b}`, e.a === e.b ? 'd-h' : '', drop)).join('');
      const end = endBtn(m.id, m.v, 'd-end-v');
      return `<div class="d-arm ${up ? 'up' : 'down'}" data-at="${m.at}" style="--s:${size}px">${up ? `${end}${cells}` : `${cells}${end}`}</div>`;
    }).join('');
    updateMap(line, f);
    return `<div class="d-board" style="--s:${size}px">${rows}${cols}</div>`;
  }
  // Rows, the bend and the branches get their places once the tiles have their sizes.
  function layoutBoard(box, size) {
    const board = box.firstElementChild;
    const g = size * 0.08;
    const rowH = size * 2.2;
    const arms = [...board.querySelectorAll('.d-arm')];
    const rowOf = (col) => board.querySelector(`.d-row [data-n="${col.dataset.at}"]`)?.closest('.d-row');
    const reach = (row, dir) => Math.max(0, ...arms.filter((c) => c.classList.contains(dir) && rowOf(c) === row).map((c) => c.offsetHeight + g));
    const rows = [...board.querySelectorAll('.d-row')];
    let y = 0;
    const bendW = rows.length > 1 ? size * 1.2 : 0;
    const widest = Math.max(...rows.map((r) => r.offsetWidth));
    rows.forEach((row, i) => {
      y += reach(row, 'up') + (i ? size * 0.5 : 0);
      row.style.top = `${y}px`;
      row.style.left = `${bendW + widest - row.offsetWidth}px`; // open ends line up on the right
      y += rowH + reach(row, 'down');
    });
    board.style.width = `${bendW + widest}px`;
    board.style.height = `${y}px`;
    const bend = board.querySelector('.d-bend');
    if (bend) {
      const [a, b] = rows;
      bend.style.top = `${a.offsetTop + rowH / 2}px`;
      bend.style.height = `${b.offsetTop - a.offsetTop}px`;
      bend.style.width = `${Math.max(a.offsetLeft, b.offsetLeft) + size * 0.3}px`; // under the first tile of each row
    }
    // Each branch sits on its double.
    for (const col of arms) {
      const dbl = board.querySelector(`.d-row [data-n="${col.dataset.at}"]`);
      if (!dbl) continue;
      const row = dbl.closest('.d-row');
      col.style.left = `${row.offsetLeft + dbl.offsetLeft + dbl.offsetWidth / 2}px`;
      const top = row.offsetTop + dbl.offsetTop;
      if (col.classList.contains('up')) col.style.top = `${top - g - col.offsetHeight}px`;
      else col.style.top = `${top + dbl.offsetHeight + g}px`;
    }
  }
  // The small map: every tile of the line as a dash, the shown ones bright. Tap: straight / folded.
  function updateMap(line, f) {
    const map = $('#map', el);
    const long = f.fold || ui.expanded;
    map.classList.toggle('hidden', !long || WATCH);
    if (!long) return;
    const hideFrom = f.fold ? f.kTop : Infinity;
    const hideTo = f.fold ? line.length - f.kBot : -1;
    const dashes = line.map((e, i) => `<i class="${e.a === e.b ? 'dbl' : ''} ${i >= hideFrom && i < hideTo ? 'off' : ''}"></i>`).join('');
    const label = f.fold ? (f.hidden ? t('d_mapHidden', f.hidden) : t('d_mapFolded')) : t('d_mapFold');
    map.innerHTML = `<span class="d-map-line">${dashes}</span><small>${esc(t('d_mapCount', line.length))}${f.hidden ? ` · ${esc(t('d_mapHiddenShort', f.hidden))}` : ''} <b>${f.fold ? '⤢' : '⤡'}</b></small>`;
    map.setAttribute('aria-label', label);
    map.title = label;
    $('#zoomHint', el).classList.add('gone');
  }

  // The line: rebuilt only when it changes; the open-end targets just toggle.
  function updateLine() {
    // Never rebuild the board under a finger: the touched tile would vanish and iOS cancels the drag.
    if (ui.dragging) { ui.lineLater = true; return; }
    const s = state();
    const box = world();
    const v = view();
    if (s.phase !== 'lobby' && isTrain(s) && s.train) { updateHub(); return; }
    if (s.phase !== 'lobby' && s.cf?.center) { v.classList.remove('empty'); chickenLine(s); return; }
    const empty = s.phase === 'lobby' || !(s.line || []).length;
    v.classList.toggle('empty', empty);
    if (s.phase === 'lobby') {
      const k = `lobby:${s.code}`;
      if (ui.lineKey !== k) { ui.lineKey = k; cam.W = 0; box.style.transform = ''; box.innerHTML = `<div class="d-wait"><small>${esc(t('roomCode'))}</small><b>${esc(s.code)}</b></div>`; }
      return;
    }
    const line = s.line || [];
    if (!line.length) {
      ui.shownN = -1; // a new hand: its first tile drops in, and the view fits again
      const k = `empty:${s.round}`;
      if (ui.lineKey !== k) {
        ui.lineKey = k;
        cam.W = 0;
        cam.auto = true;
        box.style.transform = '';
        box.innerHTML = `<div class="d-empty">${backHTML('d-h')}${backHTML('d-h')}${backHTML('d-h')}<small>${esc(t('d_lineEmpty'))}</small></div>`;
      }
      return;
    }
    const size = WATCH ? Math.round(Math.min(innerWidth, innerHeight) * 0.075) : innerWidth >= 900 ? 44 : 38;
    ui.size = size;
    const placed = [...line, ...(s.arms || []).flatMap((m) => m.tiles)];
    const k = `${s.round}|${line.map((e) => `${e.t}:${e.n}`).join(',')}|${(s.arms || []).map((m) => `${m.id}:${m.tiles.length}`).join(',')}|${size}|${ui.expanded ? 'x' : foldOf(line, size).k}`;
    if (ui.lineKey !== k) {
      const first = !cam.W;
      ui.lineKey = k;
      const newest = placed.reduce((m, e) => Math.max(m, e.n), -1);
      const drop = newest > ui.shownN ? newest : null;
      ui.shownN = newest;
      ui.focusN = newest;
      // Keep the view on the same tiles when one is added on the left (the row grows that way).
      const anchor = placed.find((e) => e.n !== newest);
      const before = anchor ? tileSpot(anchor.n) : null;
      box.innerHTML = boardHTML(s, line, size, drop);
      layoutBoard(box, size);
      box.querySelectorAll('.d-end').forEach((b) => { b.onclick = () => { if (ui.sel && b.classList.contains('on')) play(ui.sel, b.dataset.side); }; });
      cam.W = box.firstElementChild.offsetWidth;
      cam.H = box.firstElementChild.offsetHeight;
      if (cam.auto || first) { cam.auto = true; fitCam(newest); applyCam(!first); } else {
        const after = anchor ? tileSpot(anchor.n) : null;
        if (before && after) { cam.x -= (after.x - before.x) * cam.z; cam.y -= (after.y - before.y) * cam.z; }
        if (!ui.dragging) reveal(newest); // (never pull the board from under a finger)
        applyCam(!ui.dragging);
      }
    }
    const sides = ui.sel ? sidesOf(ui.sel) : [];
    box.querySelectorAll('.d-end').forEach((b) => b.classList.toggle('on', sides.includes(b.dataset.side)));
  }

  // Mexican Train: the station and its trains on the same zoomable board.
  function updateHub() {
    const s = state();
    const box = world();
    view().classList.remove('empty');
    $('#map', el).classList.add('hidden');
    const size = WATCH ? Math.round(Math.min(innerWidth, innerHeight) * 0.06) : innerWidth >= 900 ? 38 : 32;
    ui.size = size;
    const trains = s.train.trains;
    const placed = trains.flatMap((tr) => tr.tiles);
    const k = `hub|${s.round}|${trains.map((tr) => `${tr.id}:${tr.tiles.length}:${tr.open ? 1 : 0}`).join(',')}|${s.train.doubleOpen}|${s.turn}|${size}`;
    if (ui.lineKey !== k) {
      const first = !cam.W || !ui.lineKey.startsWith(`hub|${s.round}|`);
      ui.lineKey = k;
      const newest = placed.reduce((m, e) => Math.max(m, e.n), -1);
      const drop = newest > ui.shownN && !first ? newest : null;
      ui.shownN = newest;
      ui.focusN = newest;
      const anchor = placed.find((e) => e.n !== newest);
      const before = anchor ? tileSpot(anchor.n) : null;
      box.innerHTML = hubHTML(s, size, drop, tileHTML);
      layoutHub(box.firstElementChild, size);
      box.querySelectorAll('.d-end').forEach((b) => { b.onclick = () => { if (ui.sel && b.classList.contains('on')) play(ui.sel, b.dataset.side); }; });
      cam.W = box.firstElementChild.offsetWidth;
      cam.H = box.firstElementChild.offsetHeight;
      if (first) cam.auto = true;
      if (cam.auto) { fitCam(newest); applyCam(!first); } else {
        const after = anchor ? tileSpot(anchor.n) : null;
        if (before && after) { cam.x -= (after.x - before.x) * cam.z; cam.y -= (after.y - before.y) * cam.z; }
        if (newest >= 0 && !ui.dragging) reveal(newest);
        applyCam(!ui.dragging);
      }
    }
    const sides = ui.sel ? sidesOf(ui.sel) : [];
    box.querySelectorAll('.d-end').forEach((b) => b.classList.toggle('on', sides.includes(b.dataset.side)));
  }

  // Chicken Foot: the center double, its spokes and every chicken's toes (dominoes-chicken.js).
  function chickenLine(s) {
    const box = world();
    const size = WATCH ? Math.round(Math.min(innerWidth, innerHeight) * 0.05) : innerWidth >= 900 ? 40 : 34;
    ui.size = size;
    const cf = s.cf;
    const placed = [cf.center, ...cf.branches.flatMap((b) => b.tiles)];
    const k = `cf|${s.round}|${cf.branches.map((b) => `${b.id}:${b.tiles.length}`).join(',')}|${size}`;
    if (ui.lineKey !== k) {
      const first = !cam.W;
      ui.lineKey = k;
      const newest = placed.reduce((m, e) => Math.max(m, e.n), -1);
      const drop = newest > ui.shownN ? newest : null;
      ui.shownN = newest;
      ui.focusN = newest;
      const anchor = placed.find((e) => e.n !== newest);
      const before = anchor ? tileSpot(anchor.n) : null;
      $('#map', el).classList.add('hidden');
      const out = chickenBoard(cf, size, { placed: (e, face, cls) => placedHTML(e, face, cls, drop), endBtn });
      box.innerHTML = out.html;
      box.querySelectorAll('.d-end').forEach((b) => { b.onclick = () => { if (ui.sel && b.classList.contains('on')) play(ui.sel, b.dataset.side); }; });
      cam.W = out.W;
      cam.H = out.H;
      if (cam.auto || first) { cam.auto = true; fitCam(newest); applyCam(!first); } else {
        const after = anchor ? tileSpot(anchor.n) : null;
        if (before && after) { cam.x -= (after.x - before.x) * cam.z; cam.y -= (after.y - before.y) * cam.z; }
        if (!ui.dragging) reveal(newest); // (never pull the board from under a finger)
        applyCam(!ui.dragging);
      }
    }
    const sides = ui.sel ? sidesOf(ui.sel) : [];
    box.querySelectorAll('.d-end').forEach((b) => b.classList.toggle('on', sides.includes(b.dataset.side)));
  }

  function lastAction() {
    const s = state();
    const log = s.log || [];
    const e = log[log.length - 1];
    if (!e || s.phase !== 'playing') return '';
    const you = e.playerId === s.me?.id;
    if (e.kind === 'draw') {
      let k = 0;
      for (let i = log.length - 1; i >= 0 && log[i].kind === 'draw' && log[i].playerId === e.playerId; i--) k++;
      return you ? t('d_youDrew', k) : t('d_drew', nameOf(e.playerId), k);
    }
    if (e.kind === 'pass') return you ? t('d_youPassed') : t('d_passedMsg', nameOf(e.playerId));
    if (e.kind === 'start') return t('c_started', nameOf(e.playerId), tileText(e.tile));
    if (e.kind === 'play' && e.chicken) return you ? t('c_youChicken', tileText(e.tile)) : t('c_chicken', nameOf(e.playerId), tileText(e.tile));
    if (e.kind === 'play') return you ? t('d_youPlayed', tileText(e.tile)) : t('d_played', nameOf(e.playerId), tileText(e.tile));
    return '';
  }

  function message() {
    const s = state();
    if (s.phase === 'lobby') return [t('waitingHost'), ''];
    if (s.phase !== 'playing') return ['', ''];
    if (s.awayEndsIn != null) return [t('d_away', nameOf(s.turn)), ''];
    if (train() && s.train) {
      const dbl = s.train.doubleOpen;
      if (myTurn()) {
        const m = me();
        const lastMine = (s.log || []).slice(-1)[0];
        if (dbl && lastMine?.playerId === m.id && lastMine.kind === 'play') return [t('t_coverYours'), 'czar'];
        if (dbl) return [t('t_coverDouble', trainName(s, dbl)), 'czar'];
        if (m.plays?.length) return [t('t_yourTurn'), 'czar'];
        if (m.canDraw) return [t('d_mustDraw'), 'czar'];
        if (m.canPass) return [t('t_mustPass'), 'czar'];
        return [t('t_yourTurn'), 'czar'];
      }
      if (dbl) return [t('t_coverWait', nameOf(s.turn), trainName(s, dbl)), ''];
      return [t('d_turnOf', nameOf(s.turn)), ''];
    }
    if (myTurn()) {
      const m = me();
      if (noLine()) return [t('d_youLead'), 'czar'];
      if (s.cf?.need && m.plays?.length) return [t(s.cf.need.from === 'c' ? 'c_yourSpoke' : 'c_yourToe', s.cf.need.v, s.cf.need.left), 'czar'];
      if (m.plays?.length) return [t('d_yourTurn'), 'czar'];
      if (m.canDraw) return [t('d_mustDraw'), 'czar'];
      if (m.canPass) return [t('d_mustPass'), 'czar'];
      return [t('d_yourTurn'), 'czar'];
    }
    if (noLine()) return [t('d_leads', nameOf(s.turn)), ''];
    if (s.cf?.need) return [t(s.cf.need.from === 'c' ? 'c_spokesLeft' : 'c_toesLeft', nameOf(s.turn), s.cf.need.v, s.cf.need.left), ''];
    return [t('d_turnOf', nameOf(s.turn)), ''];
  }

  function updateMsg() {
    const [text, cls] = message();
    const sub = lastAction();
    const box = $('#msg', el);
    const k = `${text}|${cls}|${sub}`;
    if (box.dataset.k !== k) {
      box.dataset.k = k;
      box.innerHTML = `${text ? `<div class="status ${cls}">${esc(text)}</div>` : ''}${sub ? `<small class="d-last">${esc(sub)}</small>` : ''}`;
    }
  }

  // The hand's results: who won, how, and every hand's leftover tiles.
  function updatePanel() {
    const s = state();
    const panel = $('#panel', el);
    let html = '';
    let k = '';
    if ((s.phase === 'roundEnd' || s.phase === 'gameOver') && s.results?.penalty) {
      // Chicken Foot: every hand's leftover pips are added to its total (0|0 counts 50).
      const r = s.results;
      k = `r:${s.round}:${s.phase}:${s.gameWinnerId || ''}`;
      const title = r.reason === 'domino' ? t('d_domino') : t('d_blockedTitle');
      const meWon = !!s.me && r.winnerId === s.me.id;
      const sum = r.reason === 'domino' ? (meWon ? t('d_youDomino') : t('d_dominoBy', nameOf(r.winnerId)))
        : r.winnerId ? (meWon ? t('d_youBlockedWin') : t('d_blockedWin', nameOf(r.winnerId))) : t('d_blockedTie');
      const hands = [...r.hands].sort((a, b) => a.pips - b.pips);
      html = `<div class="panel d-results ${r.reason}"><h3>${esc(t('c_handOf', s.round, s.rounds || 10))} · ${esc(title)}</h3>
        <p class="d-res-sum">${esc(sum)}</p>
        ${s.phase === 'gameOver' && s.gameWinnerId ? `<p class="d-res-sum d-champ">🏆 ${esc((s.gameWinnerId === s.me?.id ? t('d_youWonGame') : t('d_gameWon', nameOf(s.gameWinnerId))))}</p>` : ''}
        ${hands.map((x, i) => `<div class="d-res ${x.playerId === r.winnerId ? 'win' : ''}" style="animation-delay:${i * 0.12}s">${avatar(x.name)}
          <span class="n">${esc(x.name)}${x.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
          <span class="d-res-tiles">${x.tiles.length ? x.tiles.map((tl) => tileHTML(tl, 'd-h')).join('') : '<span class="muted">—</span>'}</span>
          <span class="d-res-pips">${esc(t('d_pips', x.pips))}</span>${x.pips ? `<span class="pts cf-pen">+${x.pips}</span>` : ''}</div>`).join('')}
        <p class="muted cf-pen-how">${esc(t('c_penaltyHow'))}</p></div>`;
    } else if ((s.phase === 'roundEnd' || s.phase === 'gameOver') && s.results?.low) {
      const r = s.results;
      k = `r:${s.round}:${s.phase}:${s.gameWinnerId || ''}`;
      const meWon = !!s.me && r.winnerId === s.me.id;
      const sum = r.reason === 'domino' ? (meWon ? t('t_youWentOut') : t('t_wentOut', nameOf(r.winnerId))) : t('t_blocked');
      const total = (id) => s.players.find((p) => p.id === id)?.score ?? 0;
      const hands = [...r.hands].sort((a, b) => a.pips - b.pips);
      html = `<div class="panel d-results ${r.reason}"><h3>${esc(t('t_roundN', s.round, s.settings.rounds || 13))} · ${esc(r.reason === 'domino' ? t('d_domino') : t('d_blockedTitle'))}</h3>
        <p class="d-res-sum">${esc(sum)}</p>
        ${s.phase === 'gameOver' && s.gameWinnerId ? `<p class="d-res-sum d-champ">🏆 ${esc(s.gameWinnerId === s.me?.id ? t('t_youGameLow') : t('t_gameLow', nameOf(s.gameWinnerId)))}</p>` : ''}
        ${hands.map((x, i) => `<div class="d-res ${x.playerId === r.winnerId ? 'win' : ''}" style="animation-delay:${i * 0.12}s">${avatar(x.name)}
          <span class="n">${esc(x.name)}${x.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
          <span class="d-res-tiles">${x.tiles.length ? x.tiles.map((tl) => tileHTML(tl, 'd-h')).join('') : '<span class="muted">—</span>'}</span>
          <span class="d-res-pips">${esc(t('t_added', x.pips))}</span><span class="pts">${total(x.playerId)}</span></div>`).join('')}</div>`;
    } else if ((s.phase === 'roundEnd' || s.phase === 'gameOver') && s.results) {
      const r = s.results;
      k = `r:${s.round}:${s.phase}:${s.gameWinnerId || ''}`;
      const title = r.reason === 'domino' ? t('d_domino') : t('d_blockedTitle');
      const meWon = !!s.me && r.winnerId === s.me.id;
      const sum = r.reason === 'domino' ? (meWon ? t('d_youDomino') : t('d_dominoBy', nameOf(r.winnerId)))
        : r.winnerId ? (meWon ? t('d_youBlockedWin') : t('d_blockedWin', nameOf(r.winnerId))) : t('d_blockedTie');
      const hands = [...r.hands].sort((a, b) => (a.playerId === r.winnerId ? -1 : b.playerId === r.winnerId ? 1 : a.pips - b.pips));
      html = `<div class="panel d-results ${r.reason}"><h3>${esc(t('d_handOver', s.round))} · ${esc(title)}</h3>
        <p class="d-res-sum">${esc(sum)}${r.winnerId && r.gained ? ` <b class="d-gain">+${r.gained}</b>` : ''}</p>
        ${s.phase === 'gameOver' && s.gameWinnerId ? `<p class="d-res-sum d-champ">🏆 ${esc((s.gameWinnerId === s.me?.id ? t('d_youWonGame') : t('d_gameWon', nameOf(s.gameWinnerId))))}</p>` : ''}
        ${hands.map((x, i) => `<div class="d-res ${x.playerId === r.winnerId ? 'win' : ''}" style="animation-delay:${i * 0.12}s">${avatar(x.name)}
          <span class="n">${esc(x.name)}${x.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
          <span class="d-res-tiles">${x.tiles.length ? x.tiles.map((tl) => tileHTML(tl, 'd-h')).join('') : '<span class="muted">—</span>'}</span>
          <span class="d-res-pips">${esc(t('d_pips', x.pips))}</span>
          ${x.playerId === r.winnerId ? `<span class="pts">+${r.gained}</span>` : ''}</div>`).join('')}</div>`;
    }
    if (panel.dataset.k !== k) { panel.dataset.k = k; panel.innerHTML = html; }
  }

  function tapTile(tile) {
    const s = state();
    if (!s.me || s.phase !== 'playing') return;
    if (ui.sel === tile) {
      // A second tap plays it when there's only one way to.
      const sides = choicesOf(tile);
      if (sides.length && (noLine() || sides.length === 1)) { play(tile, sides[0] || 'left'); return; }
      ui.sel = null;
    } else ui.sel = tile;
    vibrate(8);
    audio.sfx('select');
    update();
  }

  function updateHand() {
    const s = state();
    const hand = $('#hand', el);
    const area = $('#handArea', el);
    if (!s.me || WATCH) { area.classList.add('hidden'); return; }
    const showHand = s.phase === 'playing' && s.me.hand.length > 0;
    hand.classList.toggle('hidden', !showHand);
    if (ui.sel && !s.me.hand.includes(ui.sel)) ui.sel = null;
    const k = s.me.hand.join(',');
    if (hand.dataset.k !== k) {
      // Tiles drawn this hand get a green outline; a new hand deals them all in.
      const sameHand = ui.handRound === s.round && ui.prevHand;
      const fresh = sameHand ? s.me.hand.filter((x) => !ui.prevHand.includes(x)) : [];
      ui.prevHand = [...s.me.hand];
      ui.handRound = s.round;
      hand.dataset.k = k;
      hand.innerHTML = s.me.hand.map((tl, i) => tileHTML(tl, `${sameHand && !fresh.includes(tl) ? '' : 'deal'} ${fresh.includes(tl) ? 'new' : ''}`)
        .replace('class="d-tile', `style="--d:${sameHand ? 0 : i}" class="d-tile`)).join('');
      hand.querySelectorAll('.d-tile').forEach((n) => { n.onclick = () => tapTile(n.dataset.tile); });
    }
    const mine = myTurn();
    hand.classList.toggle('myturn', mine);
    hand.classList.toggle('big', s.me.hand.length > 10); // Chicken Foot deals up to 21
    hand.querySelectorAll('.d-tile').forEach((n) => {
      const ok = mine && sidesOf(n.dataset.tile).length > 0;
      n.classList.toggle('selected', ui.sel === n.dataset.tile);
      n.classList.toggle('ok', ok);
      n.classList.toggle('dim', mine && !ok);
    });

    const actions = $('#actions', el);
    const hint = $('#hint', el);
    let aHtml = '';
    let aKey = 'none';
    let hintText = '';
    if (s.phase === 'playing' && s.me.hand.length) {
      const m = s.me;
      if (mine) {
        const sides = ui.sel ? choicesOf(ui.sel) : [];
        aKey = `play:${ui.sel}:${sides.map((x) => `${x}=${endVal(x)}`).join(',')}:${m.canDraw}:${m.canPass}:${s.line?.length || 0}:${s.boneyard}:${m.hand.length}:${s.moveNo}`;
        if (m.canDraw) aHtml = `<button class="btn accent" data-draw>${esc(t('d_draw'))} · ${s.boneyard}</button>`;
        else if (m.canPass) aHtml = `<button class="btn accent" data-pass>${esc(t('d_pass'))}</button>`;
        else if (noLine()) aHtml = `<button class="btn ${sides.length ? 'accent' : 'primary'}" data-play="left" ${sides.length ? '' : 'disabled'}>${esc(t('d_play'))}</button>`;
        else if (sides.length >= 2 && train()) aHtml = sides.map((x) => `<button class="btn accent" data-play="${esc(x)}">${esc(trainName(s, x))}</button>`).join('');
        else if (sides.length >= 2) {
          const arrow = { left: '← ', right: '' };
          aHtml = sides.map((x) => `<button class="btn accent" data-play="${x}">${arrow[x] ?? (s.cf ? '' : x.endsWith('u') ? '↑ ' : '↓ ')}${esc(t('d_playOn', endVal(x)))}${x === 'right' ? ' →' : ''}</button>`).join('');
        } else if (sides.length === 1) aHtml = `<button class="btn accent" data-play="${sides[0]}">${esc(t('d_play'))}</button>`;
        else aHtml = `<button class="btn primary" disabled>${esc(t('d_play'))}</button>`;
        hintText = noLine() ? t('d_hintLead') : m.plays?.length ? (sides.length >= 2 ? t(train() ? 't_hintSide' : 'd_hintSide') : t('d_hintPick')) : m.canDraw ? t('d_hintDraw') : t(train() ? 't_hintPass' : s.cf && s.boneyard ? 'c_hintPass' : 'd_hintPass');
      } else hintText = t('d_tilesLeft', m.hand.length);
    } else if (s.phase === 'roundEnd') {
      const isHost = s.hostId === s.me.id;
      if (ui.nextRound !== s.round) {
        ui.nextRound = s.round;
        ui.nextAt = Date.now() + (s.nextIn || 0);
        if (isHost && s.nextIn) setTimeout(update, s.nextIn + 50);
      }
      const nextOk = Date.now() >= ui.nextAt;
      const secs = Math.max(0, s.roundEndsIn || 0) / 1000;
      aKey = `next:${s.round}:${isHost}:${nextOk}`;
      aHtml = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px;flex:1">
        <div class="timer-bar"><i style="animation-duration:${secs}s"></i></div>
        ${isHost ? `<button class="btn primary" data-next style="min-width:200px" ${nextOk ? '' : 'disabled'}>${esc(t(train() ? 't_nextRound' : 'd_nextHand'))}</button>` : `<small class="muted">${esc(t(train() ? 't_nextSoon' : 'd_nextSoon'))}</small>`}</div>`;
    }
    if (hint.textContent !== hintText) hint.textContent = hintText;
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = aHtml;
      actions.querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => { if (ui.sel) play(ui.sel, b.dataset.play); }));
      $('[data-draw]', actions)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; vibrate(10); await act('dom:draw'); });
      $('[data-pass]', actions)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; ui.sel = null; await act('dom:pass'); });
      $('[data-next]', actions)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; act('game:next'); });
    }
    area.classList.toggle('hidden', !showHand && !aHtml && !hintText);
  }

  async function play(tile, side) {
    const node = $(`#hand [data-tile="${tile}"]`, el);
    node?.classList.add('fly');
    vibrate([20, 30, 20]);
    const res = await act('dom:play', { tile, side: side || 'left' });
    if (res?.ok) ui.sel = null;
    else node?.classList.remove('fly');
    update();
  }

  function updateTop() {
    const s = state();
    $('#round', el).innerHTML = s.variant === 'chicken'
      ? `${esc(t('c_handOf', s.round || 1, s.rounds || 10))}<small>${esc(t('c_name'))}${s.cf ? ` · ${esc(t('c_startDouble', s.cf.start))}` : ''}</small>`
      : isTrain(s)
      ? `${esc(t('t_roundN', s.round || 1, s.settings.rounds || 13))}<small>${esc(t('d_variant_train'))}${s.train ? ` · ${esc(t('t_engine', s.train.engine))}` : ''}</small>`
      : `${esc(t('d_handN', s.round || 1))}<small>${esc(t('d_gameName'))} · ${esc(t('d_targetShort', s.settings.target || 100))}</small>`;
    const mine = s.players.find((p) => p.id === s.me?.id);
    const pill = $('#scores', el);
    const html = mine ? `${avatar(mine.name)}${mine.score} ${esc(t('d_pts'))}` : `🏆 ${esc(t('scores'))}`;
    if (pill.innerHTML !== html) pill.innerHTML = html;
  }

  function update() {
    const s = state();
    if (!s) return;
    const pk = `${s.phase}:${s.round}`;
    if (pk !== ui.phaseKey) { ui.phaseKey = pk; ui.sel = null; }
    el.classList.toggle('d-colors', isTrain(s) || (s.variant === 'chicken' && s.settings.cfSet === 12)); // coloured pips for double-twelve sets
    updateTop();
    updateSeats();
    $('#table', el).classList.toggle('ended', s.phase === 'roundEnd' || s.phase === 'gameOver');
    updateBone();
    updateMsg();
    updatePanel();
    updateHand();
    updateLine();
  }

  // The board changed size (rotation, window): fit again, or keep the player's view on the board.
  const relayout = () => { if (!state()) return; const line = state().line || []; if (line.length && !ui.expanded && ui.fold && foldOf(line, ui.size || 40).k !== ui.fold.k) { ui.lineKey = ''; updateLine(); } else refit(false); };
  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    let last = '';
    ro = new ResizeObserver(() => { const v = view(); const k = `${v.clientWidth}x${v.clientHeight}`; if (k !== last) { last = k; relayout(); } });
    ro.observe(view());
  } else addEventListener('resize', relayout);
  return { el, update, destroy: () => { ro?.disconnect(); removeEventListener('resize', relayout); } };
}
