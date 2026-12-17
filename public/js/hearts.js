// Hearts (Dame de pique): the table screen, its lobby settings, and its sounds and big moments.
// The rules live on the server (server/games/hearts.js, whose header is the contract); this only
// shows the view it sends. Playing cards and their look come from president.js / president.css.
import { t } from './i18n.js';
import * as audio from './audio.js';
import * as fx from './fx.js';
import { playingCard } from './president.js';
import { $, esc, h, vibrate, avatar, toast, sheet, ICONS } from './ui.js';

const SUIT = { C: '♣', D: '♦', H: '♥', S: '♠' };
const cardName = (c) => `${c.slice(0, -1)}${SUIT[c.slice(-1)]}`;
const pointsOf = (c) => (c.slice(-1) === 'H' ? 1 : c === 'QS' ? 13 : 0);
export const id = 'hearts';
export const minPlayers = 3;
export const tagline = 'h_tagline';
export const needPlayers = 'h_needPlayers';
export const botEvents = { add: 'hearts:addBot', remove: 'hearts:removeBot' };
export const TURN_TIMES = [0, 15, 20, 30, 45, 60];
export const TARGETS = [50, 75, 100, 150];
export const homeFan = () => `<div class="fan p-fan h-fan">${playingCard('AH')}${playingCard('QS')}${playingCard('KH')}<span class="h-fan-heart">♥</span></div>`;
// Lowest score wins: the podium and standings go lowest first.
export const sortPlayers = (s) => [...s.players].sort((a, b) => a.score - b.score);
const DIR_ICON = { left: '⬅️', right: '➡️', across: '↕️', none: '✋' };

// ---------- lobby settings ----------
export function settingsHTML(s, dis, { stepper, cycle, fmtTurnTime }) {
  return `<div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 3, 6)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('h_target'))}</b><small>${esc(t('h_targetDesc'))}</small></div>${cycle('target', TARGETS, (v) => t('h_points', v))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('h_turnTime'))}</b><small>${esc(t('h_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
}

export function rulesHTML() {
  return `<div class="panel p-rules h-rules"><h3>♥ ${esc(t('h_rulesTitle'))}</h3><ul>${t('h_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
}

// ---------- game over (the shared podium screen adds these) ----------
export function overTitle(s) {
  const w = s.winners || [];
  if (w.length < 2) return null;
  return t('h_tie', w.map((pid) => s.players.find((p) => p.id === pid)?.name || '?').join(' & '));
}
export function overHTML(s) {
  if (!s.results?.length) return '';
  const w = s.winners || [];
  return `<div class="panel h-results"><h3>♥ ${esc(t('h_results'))}</h3>
    ${s.results.map((r, i) => `<div class="h-res ${w.includes(r.playerId) ? 'win' : ''}" style="animation-delay:${i * 0.12}s">${avatar(r.name)}
      <span class="n">${esc(r.name)}${r.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
      <span class="pts">${r.score}</span></div>`).join('')}<p class="muted" style="font-size:12.5px">${esc(t('h_lowWins'))}</p></div>`;
}

export function onTheClock(s) {
  const me = s.me;
  if (!me) return false;
  if (s.phase === 'passing') return !me.passed;
  return s.phase === 'playing' && s.turn === me.id;
}

// ---------- sounds and big moments ----------
export function effects(state, p, { WATCH }) {
  const meId = state.me?.id;
  const name = (pid) => state.players.find((x) => x.id === pid)?.name || '?';
  if (state.phase !== p.phase || state.round !== p.round) {
    if (state.phase === 'passing' || (state.phase === 'playing' && p.phase !== 'passing')) {
      audio.sfx('shuffle'); audio.sfx('deal');
      fx.banner(`<small>♥ ${esc(t('h_hand', state.round))}</small><b>${esc(state.passDir === 'none' ? t('h_noPass') : t(`h_pass_${state.passDir}`))}</b>`, { kind: 'round', ms: 1600 });
    } else if (state.phase === 'playing' && p.phase === 'passing') {
      audio.sfx('deal');
      if (state.me?.received?.length) toast(t('h_youGot', state.me.received.map(cardName).join(' ')));
    }
    if (state.phase === 'handOver' || (state.phase === 'gameOver' && state.lastHand && state.lastHand.round !== p.lastHand?.round)) {
      const moon = state.lastHand?.moonBy;
      if (moon) {
        audio.sfx('fanfare');
        fx.banner(`<b>🌙 ${esc(t('h_moon'))}</b><small>${esc(moon === meId ? t('h_moonYou') : t('h_moonThem', name(moon)))}</small>`, { kind: 'streak', ms: 2600 });
        fx.rain(['🌙', '⭐', '✨', '♥'], 34);
      } else audio.sfx('submitDone');
    }
    if (state.phase === 'gameOver') {
      if ((state.winners || []).includes(meId)) { audio.sfx('fanfare'); fx.rain(['♥', '🏆', '🎉', '❤️'], 30); }
    }
    return;
  }
  if (state.phase !== 'playing') return;
  if (state.trick.length > (p.trick?.length || 0)) audio.sfx('play');
  // A trick just finished.
  const lt = state.lastTrick;
  if (lt && (!p.lastTrick || p.lastTrick.n !== lt.n || p.round !== state.round)) {
    const qs = lt.cards.some((c) => c.card === 'QS');
    if (qs) {
      audio.sfx('timeUp');
      if (lt.winnerId === meId) { vibrate([80, 40, 160]); fx.banner(`<b>♠ ${esc(t('h_queenYou'))}</b><small>+13</small>`, { kind: 'fish', ms: 1900 }); } else if (WATCH || lt.winnerId) fx.banner(`<b>♠ ${esc(t('h_queenThem', name(lt.winnerId)))}</b><small>+13</small>`, { kind: 'catch', ms: 1700 });
    } else if (lt.points) audio.sfx('flip');
    else audio.sfx('tap');
  }
  if (state.heartsBroken && !p.heartsBroken) {
    fx.banner(`<b>💔 ${esc(t('h_broken'))}</b>`, { kind: 'round', ms: 1300 });
  }
  if (state.turn === meId && p.turn !== meId) { audio.sfx('czar'); vibrate([30, 60, 30]); }
}

// ---------- the table ----------
export function Table(api) {
  const { getState, act, leaveGame, soundButton, bindSound, WATCH } = api;
  const el = h(`<div class="screen game wide h-screen ${WATCH ? 'h-tv' : ''}">
    <div class="game-top">
      ${WATCH ? '' : `<button class="icon-btn" id="leave" aria-label="${esc(t('leave'))}">${ICONS.leave}</button>`}
      <div class="round" id="round"></div>
      <div class="spacer"></div>
      <span class="turn-clock hidden" data-turn-clock></span>
      ${WATCH ? '' : soundButton()}
      <button class="score-pill" id="scores"></button>
    </div>
    <div class="h-seats" id="seats"></div>
    <div class="h-felt" id="felt">
      <div class="h-center" id="center"></div>
      <div class="h-trick" id="trick"></div>
      <div class="h-recap" id="recap"></div>
    </div>
    <div class="h-msg" id="msg"></div>
    <div class="hand-area h-hand-area" id="handArea">
      <div class="hand-hint" id="hint"></div>
      <div class="h-hand" id="hand"></div>
      <div class="hand-actions" id="actions"></div>
    </div>
  </div>`);
  const ui = { picked: [], sel: null, phaseKey: '', seats: new Map(), trickKey: '', hand: null };
  const state = () => getState();
  const me = () => state().me;
  const player = (pid) => state().players.find((p) => p.id === pid);
  const nameOf = (pid) => player(pid)?.name || '?';
  const myTurn = () => state().phase === 'playing' && !!me() && state().turn === me().id;

  $('#leave', el)?.addEventListener('click', leaveGame);
  $('#scores', el).onclick = standings;
  if (!WATCH) bindSound(el);

  function standings() {
    const s = state();
    const rows = sortPlayers(s).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
      ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}
      ${s.phase === 'playing' && p.handPoints ? `<small class="h-hp">+${p.handPoints}</small>` : ''}</span>
      <span class="pts">${p.score}</span></div>`).join('');
    sheet(`<h3>${esc(t('scores'))}</h3>${rows}<p class="muted" style="font-size:12.5px">${esc(t('h_pointsHow', s.settings.target))}</p>${rulesHTML()}`);
  }

  // Seats in play order starting after me; the seat's place around the felt (0 = me, at the bottom).
  function order() {
    const s = state();
    const ids = s.seats?.length ? [...s.seats] : s.players.map((p) => p.id);
    if (!s.me || WATCH) return ids;
    const i = ids.indexOf(s.me.id);
    return i < 0 ? ids : [...ids.slice(i), ...ids.slice(0, i)];
  }
  // Where a seat's card lands on the felt: around an ellipse, me at the bottom.
  function spotOf(pid) {
    const ids = order();
    const i = Math.max(0, ids.indexOf(pid));
    const a = Math.PI / 2 + (i / ids.length) * Math.PI * 2;
    return { x: Math.round(Math.cos(a) * 30), y: Math.round(Math.sin(a) * 28) };
  }

  function setPart(node, html) { if (node.dataset.h !== html) { node.dataset.h = html; node.innerHTML = html; } }

  function updateSeats() {
    const s = state();
    const box = $('#seats', el);
    const ids = order().filter((pid) => WATCH || pid !== s.me?.id);
    for (const [pid, node] of ui.seats) if (!ids.includes(pid)) { node.remove(); ui.seats.delete(pid); }
    ids.forEach((pid, i) => {
      const p = player(pid);
      if (!p) return;
      let node = ui.seats.get(pid);
      if (!node) { node = h(`<div class="h-seat" data-id="${pid}"></div>`); ui.seats.set(pid, node); }
      if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null);
      const turn = s.phase === 'playing' && s.turn === pid;
      node.classList.toggle('turn', turn);
      node.classList.toggle('off', !p.connected);
      const status = s.phase === 'passing' ? (p.passed ? '<small class="h-tag ok">✓</small>' : '<small class="h-tag">…</small>') : '';
      const hp = s.phase === 'lobby' ? '' : `<span class="h-hp ${p.handPoints ? 'bad' : ''}">♥ ${p.handPoints}</span>`;
      const fan = s.phase === 'lobby' ? '' : `<div class="h-mini">${Array.from({ length: Math.min(p.cards, 5) }, () => '<i></i>').join('')}<b>${p.cards}</b></div>`;
      setPart(node, `${avatar(p.name)}<div class="h-seat-txt"><b>${esc(p.name)}</b><span class="h-score">${p.score} ${esc(t('h_pts'))} ${hp}</span></div>${status}${fan}`);
    });
  }

  // The middle of the felt: what's happening (passing, hearts broken, the hand's results).
  function updateCenter() {
    const s = state();
    let html = '';
    if (s.phase === 'lobby') {
      html = `<div class="h-wait">${WATCH ? `<span class="h-host">${esc(location.host)}</span>` : ''}<small>${esc(t('roomCode'))}</small><b>${esc(s.code)}</b></div>`;
    } else if (s.phase === 'passing') {
      const done = s.players.filter((p) => p.passed).length;
      html = `<div class="h-passing"><span class="h-dir">${DIR_ICON[s.passDir]}</span><b>${esc(t(`h_pass_${s.passDir}`))}</b><small>${esc(t('h_passedN', done, s.seats.length))}</small></div>`;
    } else if (s.phase === 'handOver' || (s.phase === 'gameOver' && WATCH)) {
      html = handTable(s);
    } else if (s.phase === 'playing') {
      html = `<div class="h-status"><span class="h-heart ${s.heartsBroken ? 'broken' : ''}">${s.heartsBroken ? '💔' : '♥'}</span><small>${esc(t('h_trickN', s.trickNo))}</small></div>`;
    }
    setPart($('#center', el), html);
    el.dataset.phase = s.phase;
  }
  function handTable(s) {
    const lh = s.lastHand;
    if (!lh) return '';
    const rows = sortPlayers(s).map((p) => {
      const pts = lh.points[p.id] ?? 0;
      return `<div class="h-row ${lh.moonBy === p.id ? 'moon' : ''}">${avatar(p.name)}<span class="n">${esc(p.name)}</span><span class="h-plus ${pts ? 'bad' : ''}">${lh.moonBy === p.id ? '🌙 0' : `+${pts}`}</span><b>${p.score}</b></div>`;
    }).join('');
    const next = s.phase === 'handOver' ? `<small class="h-next">${esc(t('h_nextHand'))}</small>` : '';
    return `<div class="h-handover"><h4>${esc(t('h_handDone', lh.round))}</h4>${rows}${next}</div>`;
  }

  // The trick: each card in front of the player who played it; once it's done, the last trick
  // stays a moment with its winner lit up.
  function updateTrick() {
    const s = state();
    const box = $('#trick', el);
    let cards = [];
    let done = null;
    if (s.phase === 'playing' && s.trick.length) cards = s.trick;
    else if ((s.phase === 'playing' || s.phase === 'handOver') && s.lastTrick) { cards = s.lastTrick.cards; done = s.lastTrick; }
    const key = `${s.round}:${done ? `d${done.n}` : `p${s.trickNo}`}:${cards.map((c) => c.card).join(',')}`;
    if (key === ui.trickKey) return;
    const prevKey = ui.trickKey;
    ui.trickKey = key;
    const shown = new Set([...box.querySelectorAll('[data-card]')].map((n) => n.dataset.card));
    box.innerHTML = cards.map((c, i) => {
      const { x, y } = spotOf(c.by);
      const isNew = !shown.has(c.card) && prevKey;
      const win = done && done.winnerId === c.by;
      return `<div class="h-tc ${isNew ? 'in' : ''} ${win ? 'win' : ''}" style="--x:${x}%;--y:${y}%;--r:${((i * 37) % 17) - 8}deg;z-index:${i + 1}">
        ${playingCard(c.card)}<small>${esc(c.by === s.me?.id ? t('you') : nameOf(c.by))}</small></div>`;
    }).join('') + (done ? `<div class="h-took">${esc(t('h_took', done.winnerId === s.me?.id ? t('you') : nameOf(done.winnerId)))}${done.points ? ` <b>+${done.points}</b>` : ''}</div>` : '');
    if (done && done.winnerId) {
      const seat = ui.seats.get(done.winnerId);
      if (seat) { seat.classList.remove('took'); void seat.offsetWidth; seat.classList.add('took'); }
    }
  }

  function updateRecap() {
    const s = state();
    const lt = s.phase === 'playing' && s.trick.length && s.lastTrick ? s.lastTrick : null;
    setPart($('#recap', el), lt ? `<span>${esc(t('h_lastTrick'))}</span>${lt.cards.map((c) => `<i class="${'HD'.includes(c.card.slice(-1)) ? 'red' : ''} ${c.by === lt.winnerId ? 'w' : ''}">${cardName(c.card)}</i>`).join('')}` : '');
  }

  function message() {
    const s = state();
    if (s.phase === 'lobby') return [t('waitingHost'), ''];
    if (s.awayEndsIn != null) return [t('h_away'), ''];
    if (s.phase === 'passing') {
      if (!s.me || WATCH) return ['', ''];
      if (s.me.passed) return [t('h_waitPass'), ''];
      return [t('h_pickPass', nameOf(s.me.passTo), 3 - ui.picked.length), 'czar'];
    }
    if (s.phase === 'handOver') return [t('h_handDone', s.lastHand?.round || s.round), ''];
    if (s.phase !== 'playing') return ['', ''];
    if (myTurn()) {
      if (s.trickNo === 1 && !s.trick.length) return [t('h_lead2C'), 'czar'];
      if (!s.trick.length && !s.heartsBroken && s.me.plays.every((c) => c.slice(-1) !== 'H')) return [t('h_yourLead'), 'czar'];
      return [t('h_yourTurn'), 'czar'];
    }
    return s.turn ? [t('h_turnOf', nameOf(s.turn)), ''] : ['', ''];
  }
  function updateMsg() {
    const [text, cls] = message();
    setPart($('#msg', el), text ? `<div class="status ${cls}">${esc(text)}</div>` : '');
  }

  function tapCard(c) {
    const s = state();
    if (s.phase === 'passing' && !s.me.passed) {
      const i = ui.picked.indexOf(c);
      if (i >= 0) ui.picked.splice(i, 1);
      else if (ui.picked.length < 3) ui.picked.push(c);
      else { ui.picked.shift(); ui.picked.push(c); }
      vibrate(8); audio.sfx('select');
      update();
    } else if (myTurn() && s.me.plays.includes(c)) {
      if (ui.sel === c) { play(c); return; }
      ui.sel = c;
      vibrate(8); audio.sfx('select');
      update();
    } else if (myTurn()) {
      vibrate([20, 40, 20]);
      toast(t('h_cantPlay'));
    }
  }

  function updateHand() {
    const s = state();
    const area = $('#handArea', el);
    if (!s.me || WATCH || !['passing', 'playing', 'handOver'].includes(s.phase) || !s.seats.includes(s.me.id)) { area.classList.add('hidden'); return; }
    area.classList.remove('hidden');
    const hand = $('#hand', el);
    ui.picked = ui.picked.filter((c) => s.me.hand.includes(c));
    if (ui.sel && !s.me.plays.includes(ui.sel)) ui.sel = null;
    const k = s.me.hand.join(',');
    if (hand.dataset.k !== k) {
      const prev = ui.hand;
      hand.dataset.k = k;
      hand.style.setProperty('--n', s.me.hand.length);
      hand.innerHTML = s.me.hand.map((c, i) => `<button class="h-card" data-c="${c}" style="--i:${i}">${playingCard(c, `${prev === null ? 'deal' : ''} ${prev && !prev.includes(c) ? 'new' : ''}`)}${pointsOf(c) ? `<span class="h-pt">${pointsOf(c)}</span>` : ''}</button>`).join('');
      hand.querySelectorAll('.h-card').forEach((n) => { n.onclick = () => tapCard(n.dataset.c); });
      ui.hand = [...s.me.hand];
    }
    const playing = s.phase === 'playing';
    hand.querySelectorAll('.h-card').forEach((n) => {
      const c = n.dataset.c;
      n.classList.toggle('picked', s.phase === 'passing' && (ui.picked.includes(c) || s.me.passedCards.includes(c)));
      n.classList.toggle('sel', playing && ui.sel === c);
      n.classList.toggle('legal', playing && myTurn() && s.me.plays.includes(c));
      n.classList.toggle('dim', playing && myTurn() && !s.me.plays.includes(c));
      n.classList.toggle('got', s.trickNo === 1 && s.me.received.includes(c) && playing);
    });
    hand.classList.toggle('waiting', playing && !myTurn());

    const hintBox = $('#hint', el);
    const hint = s.phase === 'playing' && !myTurn() ? t('h_handHint', s.me.hand.length) : '';
    if (hintBox.textContent !== hint) hintBox.textContent = hint;

    const actions = $('#actions', el);
    let aKey = 'none';
    let html = '';
    if (s.phase === 'passing' && !s.me.passed) {
      const ready = ui.picked.length === 3;
      aKey = `pass:${ui.picked.join(',')}`;
      html = `<button class="btn ${ready ? 'accent pulse' : 'primary'}" data-pass ${ready ? '' : 'disabled'}>${DIR_ICON[s.passDir]} ${esc(t('h_passTo', nameOf(s.me.passTo), ui.picked.length))}</button>`;
    } else if (myTurn() && ui.sel) {
      aKey = `play:${ui.sel}:${s.moveNo}`;
      html = `<button class="btn accent pulse" data-play>${esc(t('h_play', cardName(ui.sel)))}</button>`;
    }
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = html;
      $('[data-pass]', actions)?.addEventListener('click', pass);
      $('[data-play]', actions)?.addEventListener('click', () => play(ui.sel));
    }
  }

  async function pass() {
    const cards = [...ui.picked];
    if (cards.length !== 3) return;
    $('#actions', el).innerHTML = '';
    vibrate([20, 30, 20]);
    audio.sfx('deal');
    const res = await act('hearts:pass', { cards });
    if (res.ok) ui.picked = [];
    $('#actions', el).dataset.k = '';
    update();
  }
  async function play(c) {
    if (!c) return;
    ui.sel = null;
    vibrate(15);
    const res = await act('hearts:play', { card: c });
    if (!res.ok) toast(t('h_cantPlay'));
    $('#actions', el).dataset.k = '';
    update();
  }

  function updateTop() {
    const s = state();
    setPart($('#round', el), `♥ ${esc(t('h_gameName'))}<small>${s.round ? esc(t('h_handOf', s.round, s.settings.target)) : ''}</small>`);
    const mine = s.players.find((p) => p.id === s.me?.id);
    setPart($('#scores', el), mine ? `${avatar(mine.name)}${mine.score} ${esc(t('h_pts'))}` : `🏆 ${esc(t('scores'))}`);
  }

  function update() {
    const s = state();
    if (!s) return;
    const pk = `${s.phase}:${s.round}`;
    if (pk !== ui.phaseKey) { ui.phaseKey = pk; ui.picked = []; ui.sel = null; if (s.phase === 'passing' || s.phase === 'lobby') ui.hand = null; }
    updateTop();
    updateSeats();
    updateCenter();
    updateTrick();
    updateRecap();
    updateMsg();
    updateHand();
  }
  return { el, update };
}
