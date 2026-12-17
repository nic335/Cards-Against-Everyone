// Last Card: the table screen, its lobby settings, its sounds and banners. The rules live on the
// server (server/games/lastcard.js); this only shows the view it sends and asks for moves.
import { t } from './i18n.js';
import * as audio from './audio.js';
import * as fx from './fx.js';
import { $, esc, h, vibrate, avatar, toast, sheet, ICONS } from './ui.js';

export const id = 'lastcard';
export const minPlayers = 2;
export const botEvents = { add: 'lc:addBot', remove: 'lc:removeBot' };
export const TURN_TIMES = [0, 10, 15, 20, 30, 45, 60];
const TARGETS = [0, 100, 200, 300, 500];
const COLORS = ['R', 'Y', 'G', 'B'];
const isWild = (c) => c === 'WC' || c === 'W4';
const colorOf = (c) => (isWild(c) ? null : c[0]);
const faceOf = (c) => (isWild(c) ? c : c.slice(1));
const colorName = (k) => t(`l_color_${k}`);

// Same rule as canPlay() on the server.
export function canPlay(card, { top, color, pending = null, stacking = false }) {
  if (pending) {
    if (!stacking) return false;
    if (pending.kind === 'four') return card === 'W4';
    return card === 'W4' || faceOf(card) === 'D';
  }
  if (isWild(card)) return true;
  return colorOf(card) === color || (!isWild(top) && faceOf(card) === faceOf(top));
}

// ---------- the cards (our own design: a colored face, a rounded tile in the middle) ----------
const SVG = {
  S: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5l6 7-6 7M11 5l6 7-6 7M20 5v14" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  R: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h14M14 4.5l4 4-4 4M20 15.5H6M10 11.5l-4 4 4 4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.7 6.1 6.6.6-5 4.4 1.5 6.5L12 16.8 6.2 20.1l1.5-6.5-5-4.4 6.6-.6z" fill="currentColor"/></svg>',
};
function faceHTML(c) {
  const f = faceOf(c);
  if (f === 'S' || f === 'R') return SVG[f];
  if (f === 'D') return '<b>+2</b>';
  if (c === 'W4') return '<b>+4</b>';
  if (c === 'WC') return SVG.star;
  return `<b>${f}</b>`;
}
const cardLabel = (c) => {
  const f = faceOf(c);
  const what = c === 'WC' ? t('l_wild') : c === 'W4' ? t('l_wild4') : f === 'S' ? t('l_skip') : f === 'R' ? t('l_reverse') : f === 'D' ? t('l_draw2') : f;
  return isWild(c) ? what : `${what} ${colorName(c[0])}`;
};
// One card. chosen: the color picked for a wild on the pile.
export function lcCard(c, cls = '', chosen = null) {
  const col = colorOf(c) || 'W';
  const f = faceOf(c);
  const six = f === '6' || f === '9' ? ' u' : '';
  return `<div class="lc c-${col} ${isWild(c) ? 'wild' : ''} ${chosen ? `pick-${chosen}` : ''} ${cls}" data-card="${c}" role="img" aria-label="${esc(cardLabel(c))}">
    <span class="lc-i${six}">${faceHTML(c)}</span>
    <span class="lc-tile"><span class="lc-face">${faceHTML(c)}</span></span>
    <span class="lc-i lc-i2${six}">${faceHTML(c)}</span></div>`;
}
const cardBack = (cls = '') => `<div class="lc back ${cls}"><span class="lc-back-mark">${esc(t('l_backMark'))}</span></div>`;

export function homeFan() {
  return `<div class="fan p-fan lc-fan">${lcCard('R7')}${lcCard('W4')}${lcCard('BR')}</div>`;
}

// ---------- lobby settings ----------
export function settingsHTML(s, dis, { stepper, cycle, sw, fmtTurnTime }) {
  return `<div class="setting"><div class="s-label"><b>${esc(t('l_target'))}</b><small>${esc(t('l_targetDesc'))}</small></div>${cycle('target', TARGETS, (v) => (v ? t('l_points', v) : t('l_oneHand')))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('handSize'))}</b></div>${stepper('handSize', 5, 10)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 2, 10)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('l_stacking'))}</b><small>${esc(t('l_stackingDesc'))}</small></div>${sw('stacking')}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('l_challenge'))}</b><small>${esc(t('l_challengeDesc'))}</small></div>${sw('challenge')}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('l_drawUntil'))}</b><small>${esc(t('l_drawUntilDesc'))}</small></div>${sw('drawUntil')}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('p_turnTime'))}</b><small>${esc(t('p_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
}

export function rulesHTML() {
  return `<div class="panel p-rules"><h3>${esc(t('p_rulesTitle'))}</h3><ul>${t('l_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
}

// Whether the turn clock is waiting on this screen.
export function onTheClock(state) {
  return state.phase === 'playing' && state.turn === state.me?.id;
}

// ---------- sounds and banners when something happens ----------
export function effects(state, p, { WATCH }) {
  const meId = state.me?.id;
  const name = (pid) => (pid === meId ? t('you') : state.players.find((x) => x.id === pid)?.name || '?');
  if (state.phase !== p.phase || state.round !== p.round) {
    if (state.phase === 'playing' && state.round !== p.round) {
      audio.sfx('shuffle'); audio.sfx('deal');
      fx.banner(`<small>${esc(t('l_handNo', state.round))}</small><b>${esc(t('p_dealt'))}</b>`, { kind: 'round', ms: 1500 });
    }
    if ((state.phase === 'roundEnd' || state.phase === 'gameOver') && state.handWinnerId) {
      const mine = state.handWinnerId === meId;
      if (mine) { audio.sfx('fanfare'); fx.rain(['🎉', '⭐', '🌈', '🃏'], 30); fx.glow('gold', true, 2400); } else { audio.sfx(WATCH ? 'fanfare' : 'submitDone'); if (WATCH) fx.rain(['🎉', '🌈'], 24); }
      fx.banner(`<b>${esc(mine ? t('l_youWonHand') : t('l_wonHand', name(state.handWinnerId)))}</b>`, { kind: 'win', ms: 2000 });
    }
  }
  if (state.phase !== 'playing' && state.phase !== 'roundEnd' && state.phase !== 'gameOver') return;
  const fresh = state.round === p.round && p.moveNo != null ? (state.log || []).filter((e) => e.n > p.moveNo) : [];
  for (const e of fresh) {
    if (e.kind === 'play') {
      const f = faceOf(e.card);
      audio.sfx(isWild(e.card) || f === 'D' || f === 'S' || f === 'R' ? 'flip' : 'play');
      if (isWild(e.card)) toast(t('l_colorNow', name(e.playerId), colorName(e.color)));
    }
    if (e.kind === 'draw') {
      audio.sfx('deal');
      if (e.forced && e.playerId === meId) { vibrate([30, 30, 30]); toast(t('l_youDrew', e.count)); }
    }
    if (e.kind === 'skip' && e.playerId === meId) { toast(t('l_skippedYou')); fx.shake($('#app')); }
    if (e.kind === 'reverse') audio.sfx('tap');
    if (e.kind === 'call') {
      audio.sfx('czar');
      fx.banner(`<small>${esc(name(e.playerId))}</small><b>${esc(t('l_lastCard'))}</b>`, { kind: 'allin', ms: 1400 });
    }
    if (e.kind === 'caught') {
      audio.sfx('sad');
      const you = e.playerId === meId;
      toast(you ? t('l_youCaught', name(e.by), e.count) : t('l_caught', name(e.by), name(e.playerId), e.count), you ? 'error' : '');
      if (e.by === meId) { fx.rain(['🫵', '😂'], 16); vibrate(40); }
      if (you) fx.shake($('#app'));
    }
    if (e.kind === 'challenge') {
      toast(e.guilty ? t('l_challengeWon', name(e.playerId), name(e.against)) : t('l_challengeLost', name(e.playerId), name(e.against)));
      audio.sfx(e.guilty ? 'fanfare' : 'sad');
    }
    if (e.kind === 'reshuffle') audio.sfx('shuffle');
  }
  if (state.turn === meId && p.turn !== meId && state.phase === 'playing') { audio.sfx('czar'); vibrate([30, 60, 30]); }
}

// ---------- the table ----------
export function Table(api) {
  const { getState, act, leaveGame, soundButton, bindSound, WATCH } = api;
  const el = h(`<div class="screen game wide p-screen lc-screen ${WATCH ? 'p-tv lc-tv' : ''}">
    <div class="game-top">
      ${WATCH ? '' : `<button class="icon-btn" id="leave" aria-label="${esc(t('leave'))}">${ICONS.leave}</button>`}
      <div class="round" id="round"></div>
      <div class="spacer"></div>
      <span class="turn-clock hidden" data-turn-clock></span>
      ${WATCH ? '' : soundButton()}
      <button class="score-pill" id="scores"></button>
    </div>
    <div class="p-seats" id="seats"></div>
    <div class="p-table lc-table" id="table">
      <div class="lc-dir" id="dir" aria-hidden="true"></div>
      <div class="lc-piles">
        <button class="lc-deck" id="deck" aria-label="${esc(t('l_draw'))}"></button>
        <div class="lc-pile" id="pile"></div>
      </div>
      <div class="p-msg" id="msg"></div>
    </div>
    <div class="p-panel" id="panel"></div>
    <div class="hand-area p-hand-area" id="handArea">
      <div class="hand-hint" id="hint"></div>
      <div class="p-hand lc-hand" id="hand"></div>
      <div class="hand-actions" id="actions"></div>
    </div>
  </div>`);
  const ui = { sel: null, phaseKey: '', busy: false };
  const state = () => getState();
  const me = () => state().me;
  const nameOf = (pid) => (pid === me()?.id ? t('you') : state().players.find((p) => p.id === pid)?.name || '?');
  const myTurn = () => state().phase === 'playing' && state().turn === me()?.id;
  const ctx = () => ({ top: state().top, color: state().color, pending: state().pending, stacking: state().settings.stacking });
  const playable = (c) => myTurn() && (!me().drawn || c === me().drawn) && canPlay(c, ctx());

  $('#leave', el)?.addEventListener('click', leaveGame);
  $('#scores', el).onclick = standings;
  $('#deck', el).onclick = () => { if (myTurn() && !state().pending && !me().drawn) draw(); };
  if (!WATCH) bindSound(el);

  function standings() {
    const s = state();
    const rows = [...s.players].sort((a, b) => b.score - a.score).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
      ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
      <span class="pts">${p.score}</span></div>`).join('');
    sheet(`<h3>${esc(t('scores'))}</h3>${rows}<p class="muted" style="font-size:12.5px">${esc(t('l_pointsHow'))}</p>${rulesHTML()}`);
  }

  function seatsOrder() {
    const s = state();
    const ids = s.seats?.length ? s.seats.filter((pid) => s.players.some((p) => p.id === pid)) : s.players.map((p) => p.id);
    for (const p of s.players) if (!ids.includes(p.id)) ids.push(p.id);
    if (!s.me) return ids;
    const i = ids.indexOf(s.me.id);
    return i < 0 ? ids : [...ids.slice(i + 1), ...ids.slice(0, i)];
  }

  function updateSeats() {
    const s = state();
    const box = $('#seats', el);
    const html = seatsOrder().map((pid) => {
      const p = s.players.find((x) => x.id === pid);
      const turn = s.phase === 'playing' && s.turn === pid;
      const exposed = s.exposed === pid;
      const st = !p.inRound && s.phase !== 'lobby' ? t('p_waitingNext') : '';
      const fan = `<div class="p-mini lc-mini">${Array.from({ length: Math.min(p.cards, 7) }, () => '<i></i>').join('')}<b>${p.cards}</b></div>`;
      const badge = p.called ? `<span class="lc-badge called">${esc(t('l_lastCard'))}</span>` : exposed ? `<span class="lc-badge exposed">${esc(t('l_oneCard'))}</span>` : '';
      const catchBtn = exposed && s.me && pid !== s.me.id && !WATCH ? `<button class="lc-catch" data-catch="${pid}">${esc(t('l_catch'))}</button>` : '';
      return `<div class="p-seat ${turn ? 'turn' : ''} ${p.connected ? '' : 'off'} ${exposed ? 'lc-exposed' : ''}" data-id="${pid}">
        ${avatar(p.name)}<div class="p-seat-txt"><b>${esc(p.name)}</b>${badge}${st ? `<small>${esc(st)}</small>` : ''}</div>${fan}${catchBtn}</div>`;
    }).join('');
    if (box.dataset.h !== html) {
      box.dataset.h = html;
      box.innerHTML = html;
      box.querySelectorAll('[data-catch]').forEach((b) => { b.onclick = () => catchOut(b.dataset.catch); });
    }
  }

  async function catchOut(pid) {
    const res = await act('lc:catch', { playerId: pid });
    if (!res.ok) toast(t('l_tooLate'));
  }

  function updatePile() {
    const s = state();
    const pile = $('#pile', el);
    const deck = $('#deck', el);
    const table = $('#table', el);
    table.dataset.color = s.color || '';
    const playing = s.phase === 'playing';
    const k = playing && s.top ? `${s.top}:${s.color}:${s.moveNo}` : s.phase;
    if (pile.dataset.k !== k) {
      const changed = pile.dataset.top !== s.top;
      pile.dataset.k = k;
      pile.dataset.top = s.top || '';
      if (playing && s.top) {
        const last = [...(s.log || [])].reverse().find((e) => e.kind === 'play');
        const by = last && last.card === s.top ? nameOf(last.playerId) : '';
        pile.innerHTML = `<div class="lc-under">${cardBack()}</div>${lcCard(s.top, changed ? 'lc-in' : '', isWild(s.top) ? s.color : null)}
          <span class="lc-swatch c-${s.color}" title="${esc(colorName(s.color))}">${esc(colorName(s.color))}</span>${by ? `<small class="lc-by">${esc(by)}</small>` : ''}`;
      } else if (s.phase === 'lobby') pile.innerHTML = `<div class="p-wait"><small>${esc(t('roomCode'))}</small><b>${esc(s.code)}</b></div>`;
      else pile.innerHTML = '';
    }
    const canDraw = myTurn() && !s.pending && !s.me?.drawn;
    const dk = `${playing}:${s.deckCount}:${canDraw}`;
    if (deck.dataset.k !== dk) {
      deck.dataset.k = dk;
      deck.classList.toggle('hidden', !playing);
      deck.classList.toggle('can', canDraw);
      deck.innerHTML = `${cardBack()}${cardBack('d2')}<small>${s.deckCount ?? ''}</small>`;
    }
    const dir = $('#dir', el);
    dir.className = `lc-dir ${playing ? '' : 'hidden'} ${s.dir < 0 ? 'ccw' : 'cw'}`;
  }

  function message() {
    const s = state();
    const mine = s.me?.id;
    if (s.phase === 'lobby') return [t('waitingHost'), ''];
    if (s.phase !== 'playing') return ['', ''];
    if (s.awayEndsIn != null) return [t('p_away', nameOf(s.turn)), ''];
    if (s.pending) {
      const by = nameOf(s.pending.from);
      if (s.turn === mine) return [t(s.pending.challengeable ? 'l_youFaceFour' : 'l_youFace', s.pending.count, by), 'czar'];
      return [t('l_faces', nameOf(s.turn), s.pending.count), ''];
    }
    if (s.turn === mine) return [s.me.drawn ? t('l_drewFits') : t('l_yourTurn', colorName(s.color)), 'czar'];
    return [t('l_turnOf', nameOf(s.turn)), ''];
  }

  function updateMsg() {
    const [text, cls] = message();
    const box = $('#msg', el);
    const k = `${text}|${cls}`;
    if (box.dataset.k !== k) { box.dataset.k = k; box.innerHTML = text ? `<div class="status ${cls}">${esc(text)}</div>` : ''; }
  }

  function updatePanel() {
    const s = state();
    const panel = $('#panel', el);
    let html = '';
    let k = '';
    if ((s.phase === 'roundEnd' || s.phase === 'gameOver') && s.results) {
      k = `r:${s.round}:${s.phase}`;
      const [w, ...rest] = s.results;
      html = `<div class="panel p-results lc-results"><h3>${esc(t('l_handOver', s.round))}</h3>
        <div class="p-res lc-win">${avatar(w.name)}<span class="n">${esc(w.name)}${w.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''} 🏁</span><span class="pts">+${w.gained}</span></div>
        ${rest.map((r, i) => `<div class="p-res" style="animation-delay:${(i + 1) * 0.12}s">${avatar(r.name)}
          <span class="n">${esc(r.name)}</span><span class="lc-left">${r.hand.slice(0, 10).map((c) => lcCard(c, 'mini')).join('')}${r.hand.length > 10 ? `<i>+${r.hand.length - 10}</i>` : ''}</span><span class="pts muted">${r.points}</span></div>`).join('')}
        <p class="muted" style="font-size:12.5px;margin:10px 0 0">${esc(s.settings.target ? t('l_targetLine', s.settings.target) : t('l_pointsHow'))}</p></div>`;
    }
    if (panel.dataset.k !== k) { panel.dataset.k = k; panel.innerHTML = html; }
  }

  function tapCard(c, node) {
    const s = state();
    if (!s.me || s.phase !== 'playing') return;
    if (!myTurn()) { fx.shake(node); audio.sfx('error'); return; }
    if (!playable(c)) { fx.shake(node); audio.sfx('error'); toast(s.pending ? t('l_mustTake') : t('l_cantPlay')); return; }
    if (ui.sel === c) { play(c); return; }
    ui.sel = c;
    vibrate(8);
    audio.sfx('select');
    update();
  }

  // A wild asks for its color first.
  function pickColor() {
    return sheet(`<h3>${esc(t('l_pickColor'))}</h3><div class="lc-colors">${COLORS.map((k) => `<button class="lc-col c-${k}" data-col="${k}">${esc(colorName(k))}</button>`).join('')}</div>`,
      (box, close) => box.querySelectorAll('[data-col]').forEach((b) => { b.onclick = () => close(b.dataset.col); }));
  }

  async function play(c) {
    if (ui.busy) return;
    let color;
    if (isWild(c)) { color = await pickColor(); if (!color) return; }
    ui.busy = true;
    const node = $(`#hand [data-card="${c}"].selected`, el) || $(`#hand [data-card="${c}"]`, el);
    node?.classList.add('fly');
    vibrate([20, 30, 20]);
    const res = await act('lc:play', { card: c, color });
    ui.busy = false;
    if (res.ok) ui.sel = null;
    else node?.classList.remove('fly');
    update();
  }

  async function draw() {
    if (ui.busy) return;
    ui.busy = true;
    const res = await act('lc:draw');
    ui.busy = false;
    if (res.ok) { audio.sfx('deal'); ui.sel = me()?.drawn || null; }
    update();
  }

  function layoutHand() {
    const hand = $('#hand', el);
    const cards = hand.children.length;
    if (!cards) return;
    const w = hand.firstElementChild.offsetWidth || 80;
    const avail = hand.clientWidth - 24;
    const step = cards > 1 ? Math.min(w * 0.78, (avail - w) / (cards - 1)) : 0;
    hand.style.setProperty('--ov', `${Math.min(0, step - w).toFixed(1)}px`);
  }
  addEventListener('resize', layoutHand);

  function updateHand() {
    const s = state();
    const hand = $('#hand', el);
    const area = $('#handArea', el);
    if (!s.me || WATCH) { area.classList.add('hidden'); return; }
    const showHand = s.phase === 'playing' && s.me.hand.length > 0;
    hand.classList.toggle('hidden', !showHand);
    if (ui.sel && !s.me.hand.includes(ui.sel)) ui.sel = null;
    if (ui.sel && !playable(ui.sel)) ui.sel = null;
    const k = s.me.hand.join(',');
    if (hand.dataset.k !== k) {
      const before = (hand.dataset.k || '').split(',').filter(Boolean);
      hand.dataset.k = k;
      // Cards that just arrived (drawn) slide in and get a ring for a moment.
      const left = [...before];
      const fresh = s.me.hand.map((c) => { const i = left.indexOf(c); if (i >= 0) { left.splice(i, 1); return false; } return before.length > 0; });
      hand.innerHTML = s.me.hand.map((c, i) => lcCard(c, `deal ${fresh[i] ? 'new' : ''}`).replace('class="lc', `style="--d:${before.length ? 0 : i}" class="lc`)).join('');
      hand.querySelectorAll('.lc').forEach((n) => { n.onclick = () => tapCard(n.dataset.card, n); });
      requestAnimationFrame(layoutHand);
    }
    let selDone = false;
    hand.querySelectorAll('.lc').forEach((n) => {
      const c = n.dataset.card;
      const sel = !selDone && ui.sel === c;
      if (sel) selDone = true;
      n.classList.toggle('selected', sel);
      n.classList.toggle('ok', myTurn() && playable(c));
      n.classList.toggle('dim', myTurn() && !playable(c));
    });

    const actions = $('#actions', el);
    const hint = $('#hint', el);
    let aHtml = '';
    let aKey = 'none';
    let hintText = '';
    const callBtn = s.me.canCall ? `<button class="btn lc-call" data-call>📣 ${esc(t('l_lastCard'))}</button>` : '';
    const catchBtn = s.exposed && s.exposed !== s.me.id ? `<button class="btn lc-catch-big" data-catch="${s.exposed}">🫵 ${esc(t('l_catchName', nameOf(s.exposed)))}</button>` : '';
    if (s.phase === 'playing' && s.me.hand.length) {
      if (myTurn() && s.pending) {
        aKey = `pend:${s.pending.count}:${s.pending.challengeable}:${callBtn}:${catchBtn}`;
        aHtml = `${catchBtn}${callBtn}${s.pending.challengeable ? `<button class="btn" data-challenge>⚖️ ${esc(t('l_challengeBtn'))}</button>` : ''}
          <button class="btn primary" data-take>${esc(t('l_take', s.pending.count))}</button>`;
        hintText = s.settings.stacking ? t('l_hintStack') : s.pending.challengeable ? t('l_hintChallenge') : '';
      } else if (myTurn() && s.me.drawn) {
        aKey = `drawn:${s.me.drawn}:${callBtn}:${catchBtn}`;
        aHtml = `${catchBtn}${callBtn}<button class="btn" data-keep style="flex:.7">${esc(t('l_keep'))}</button>
          <button class="btn accent" data-playsel>${esc(t('l_playIt'))}</button>`;
        hintText = t('l_drewHint');
      } else if (myTurn()) {
        const ok = !!ui.sel && playable(ui.sel);
        aKey = `turn:${ok}:${callBtn}:${catchBtn}`;
        aHtml = `${catchBtn}${callBtn}<button class="btn" data-draw style="flex:.7">${esc(t('l_draw'))}</button>
          <button class="btn ${ok ? 'accent' : 'primary'}" data-playsel ${ok ? '' : 'disabled'}>${esc(t('play'))}</button>`;
        hintText = s.me.hand.some(playable) ? t('l_hintPlay') : t('l_hintNone');
      } else {
        aKey = `wait:${callBtn}:${catchBtn}`;
        aHtml = `${catchBtn}${callBtn}`;
        hintText = t('p_cardsLeft', s.me.hand.length);
      }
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
        ${isHost ? `<button class="btn primary" data-next style="min-width:200px" ${nextOk ? '' : 'disabled'}>${esc(t('l_nextHand'))}</button>` : `<small class="muted">${esc(t('l_nextSoon'))}</small>`}</div>`;
    }
    if (hint.textContent !== hintText) hint.textContent = hintText;
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = aHtml;
      $('[data-playsel]', actions)?.addEventListener('click', () => { const c = me().drawn || ui.sel; if (c) play(c); });
      $('[data-draw]', actions)?.addEventListener('click', draw);
      $('[data-keep]', actions)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; ui.sel = null; await act('lc:keep'); });
      $('[data-take]', actions)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; await act('lc:take'); });
      $('[data-challenge]', actions)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; await act('lc:challenge'); });
      $('[data-call]', actions)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; vibrate([40, 30, 40]); await act('lc:call'); });
      $('[data-catch]', actions)?.addEventListener('click', (e) => catchOut(e.currentTarget.dataset.catch));
      $('[data-next]', actions)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; act('game:next'); });
    }
    area.classList.toggle('hidden', !showHand && !aHtml && !hintText);
  }

  function updateTop() {
    const s = state();
    $('#round', el).innerHTML = `${esc(t('l_hand'))} ${s.round}${s.settings.target ? ` · ${esc(t('l_to', s.settings.target))}` : ''}<small>${esc(t('l_gameName'))}</small>`;
    const mine = s.players.find((p) => p.id === s.me?.id);
    const pill = $('#scores', el);
    const html = mine ? `${avatar(mine.name)}${mine.score} ${esc(t('p_pts'))}` : `🏆 ${esc(t('scores'))}`;
    if (pill.innerHTML !== html) pill.innerHTML = html;
  }

  function update() {
    const s = state();
    if (!s) return;
    const pk = `${s.phase}:${s.round}`;
    if (pk !== ui.phaseKey) { ui.phaseKey = pk; ui.sel = null; }
    updateTop();
    updateSeats();
    $('#table', el).classList.toggle('hidden', s.phase === 'roundEnd' || s.phase === 'gameOver');
    updatePile();
    updateMsg();
    updatePanel();
    updateHand();
  }
  return { el, update, destroy: () => removeEventListener('resize', layoutHand) };
}
