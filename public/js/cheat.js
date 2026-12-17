// Cheat (Menteur): the table screen, its lobby settings, and its sounds and big moments.
// The rules live on the server (server/games/cheat.js, whose header is the contract); this only
// shows the view it sends. Playing cards come from president.js / president.css, and the seats and
// log borrow Go Fish's look (gofish.css).
import { t } from './i18n.js';
import * as audio from './audio.js';
import * as fx from './fx.js';
import { playingCard } from './president.js';
import { $, esc, h, vibrate, avatar, toast, sheet, ICONS } from './ui.js';

const rankOf = (c) => c.slice(0, -1);
export const id = 'cheat';
export const minPlayers = 3;
export const tagline = 'ch_tagline';
export const needPlayers = 'ch_needPlayers';
export const botEvents = { add: 'cheat:addBot', remove: 'cheat:removeBot' };
export const TURN_TIMES = [0, 15, 20, 30, 45, 60];
export const CALL_TIMES = [2, 3, 5, 8];
export const homeFan = () => `<div class="fan p-fan ch-fan"><div class="pc back"></div><div class="pc back"></div>${playingCard('KS')}<span class="ch-fan-nose">🤥</span></div>`;
const ranks = (r, n = 2) => t('f_rank', r, n);
const cardBack = (cls = '', style = '') => `<div class="pc back ${cls}" style="${style}"></div>`;
// "3 × Kings", "1 × 7"
const claimText = (n, r) => `${n} × ${ranks(r, n)}`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- lobby settings ----------
export function settingsHTML(s, dis, { stepper, cycle, fmtTurnTime }) {
  return `<div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 3, 10)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('ch_claim'))}</b><small>${esc(t('ch_claimDesc'))}</small></div>${cycle('claim', ['next', 'near'], (v) => t(v === 'near' ? 'ch_claimNear' : 'ch_claimNext'))}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('ch_callTime'))}</b><small>${esc(t('ch_callTimeDesc'))}</small></div>${cycle('callTime', CALL_TIMES, (v) => `${v} s`)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('ch_turnTime'))}</b><small>${esc(t('ch_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
}

export function rulesHTML() {
  return `<div class="panel p-rules ch-rules"><h3>🤥 ${esc(t('ch_rulesTitle'))}</h3><ul>${t('ch_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
}

export function onTheClock(s) {
  return s.phase === 'playing' && !!s.me?.canPlay;
}

// ---------- game over (the shared podium screen adds this) ----------
export function overTitle() { return null; }
export function overHTML(s) {
  if (!s.results?.length) return '';
  return `<div class="panel f-results ch-results"><h3>🤥 ${esc(t('ch_results'))}</h3>
    ${s.results.map((r, i) => `<div class="f-res ${r.playerId === s.gameWinnerId ? 'win' : ''}" style="animation-delay:${i * 0.12}s">${avatar(r.name)}
      <span class="n">${esc(r.name)}${r.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}
        <small class="ch-res-stats">${esc(t('ch_statsLine', r.lies, r.caught, r.goodCalls, r.calls))}</small></span>
      <span class="pts">${r.cards ? `${r.cards} 🂠` : '🏆'}</span></div>`).join('')}</div>`;
}

// ---------- sounds and big moments when something happens ----------
const lastLogN = (s) => (s?.log?.length ? s.log[s.log.length - 1].n : -1);
export function effects(state, p, { WATCH }) {
  const meId = state.me?.id;
  const name = (pid) => (pid === meId ? cap(t('you')) : state.players.find((x) => x.id === pid)?.name || '?');
  if (state.phase !== p.phase) {
    if (state.phase === 'playing') {
      audio.sfx('shuffle'); audio.sfx('deal');
      fx.banner(`<small>🤥 ${esc(t('ch_gameName'))}</small><b>${esc(t('ch_dealt'))}</b>`, { kind: 'round', ms: 1500 });
    }
    if (state.phase === 'gameOver') {
      if (state.gameWinnerId === meId) { audio.sfx('fanfare'); fx.rain(['🤥', '🏆', '🎉', '🃏'], 30); } else audio.sfx('submitDone');
    }
    return;
  }
  if (state.phase !== 'playing') return;
  const seen = lastLogN(p);
  const fresh = (state.log || []).filter((e) => e.n > seen && seen >= 0);
  for (const e of fresh) {
    if (e.kind === 'play') {
      audio.sfx('play');
      const left = state.players.find((x) => x.id === e.playerId)?.cards;
      if (e.playerId !== meId && left != null && left <= 2) toast(t('ch_lastCards', name(e.playerId), left));
    } else if (e.kind === 'call') {
      audio.sfx('czarBig');
      vibrate([60, 40, 60]);
      fx.banner(`<b>🚨 ${esc(t('ch_call'))}</b><small>${esc(t('ch_calledBy', name(e.playerId)))}</small>`, { kind: 'fish', ms: 1300 });
      // The verdict lands when the cards have turned over.
      setTimeout(() => {
        audio.sfx(e.lie ? 'sad' : 'sparkle');
        if (e.takerId === meId) { vibrate([80, 40, 80]); toast(t('ch_youTake', e.count)); }
        if (WATCH || e.playerId === meId || e.targetId === meId) fx.rain(e.lie ? ['🤥', '😱', '🚨'] : ['😇', '✅', '👏'], 14, 500);
      }, 1100);
    }
  }
  if (state.me?.canPlay && !p.me?.canPlay) { audio.sfx('czar'); vibrate([30, 60, 30]); }
}

// ---------- the table ----------
export function Table(api) {
  const { getState, act, leaveGame, soundButton, bindSound, WATCH, podiumHTML, animatePodium } = api;
  const el = h(`<div class="screen game wide f-screen ch-screen ${WATCH ? 'f-tv ch-tv' : ''}">
    <div class="game-top">
      ${WATCH ? '' : `<button class="icon-btn" id="leave" aria-label="${esc(t('leave'))}">${ICONS.leave}</button>`}
      <div class="round" id="round"></div>
      <div class="spacer"></div>
      <span class="turn-clock hidden" data-turn-clock></span>
      ${WATCH ? '' : soundButton()}
      <button class="score-pill" id="scores"></button>
    </div>
    <div class="f-seats" id="seats"></div>
    <div class="f-mid" id="mid">
      <div class="ch-table" id="table">
        <div class="ch-pile" id="pile"></div>
        <div class="ch-scene" id="scene"></div>
      </div>
      <div class="ch-callbar" id="callbar"></div>
      <div class="f-log" id="log"></div>
    </div>
    <div class="f-msg" id="msg"></div>
    <div class="f-over" id="over"></div>
    <div class="hand-area f-hand-area ch-hand-area" id="handArea">
      <div class="ch-ranks" id="ranks"></div>
      <div class="hand-hint" id="hint"></div>
      <div class="ch-hand" id="hand"></div>
      <div class="hand-actions" id="actions"></div>
    </div>
  </div>`);
  const ui = { sel: [], rank: null, phaseKey: '', seats: new Map(), hand: null, playN: null };
  const state = () => getState();
  const me = () => state().me;
  const player = (pid) => state().players.find((p) => p.id === pid);
  const nameOf = (pid) => player(pid)?.name || '?';
  const who = (pid) => (pid === state().me?.id ? t('you') : nameOf(pid));

  $('#leave', el)?.addEventListener('click', leaveGame);
  $('#scores', el).onclick = standings;
  if (!WATCH) bindSound(el);

  function standings() {
    const s = state();
    const rows = [...s.players].sort((a, b) => a.cards - b.cards).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
      ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}
      <small class="ch-res-stats">${esc(t('ch_callsLine', p.goodCalls, p.calls, p.caught))}</small></span>
      <span class="pts">${p.cards} 🂠</span></div>`).join('');
    sheet(`<h3>${esc(t('scores'))}</h3>${rows}${rulesHTML()}`);
  }

  function seatsOrder() {
    const s = state();
    const ids = s.seats?.length ? s.seats.filter((pid) => s.players.some((p) => p.id === pid)) : s.players.map((p) => p.id);
    for (const p of s.players) if (!ids.includes(p.id)) ids.push(p.id);
    if (!s.me || WATCH) return ids;
    const i = ids.indexOf(s.me.id);
    return i < 0 ? ids : [...ids.slice(i + 1), ...ids.slice(0, i)];
  }
  function setPart(node, html) { if (node.dataset.h !== html) { node.dataset.h = html; node.innerHTML = html; } }

  function updateSeats() {
    const s = state();
    const box = $('#seats', el);
    const order = seatsOrder();
    for (const [pid, node] of ui.seats) if (!order.includes(pid)) { node.remove(); ui.seats.delete(pid); }
    order.forEach((pid, i) => {
      const p = player(pid);
      let node = ui.seats.get(pid);
      if (!node) {
        node = h(`<div class="f-seat ch-seat" data-id="${pid}"><div class="f-seat-head"></div><div class="f-seat-bubble"></div></div>`);
        ui.seats.set(pid, node);
      }
      if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null);
      const turn = s.phase === 'playing' && s.turn === pid && s.stage === 'play';
      node.classList.toggle('turn', turn);
      node.classList.toggle('off', !p.connected);
      node.classList.toggle('low', s.phase === 'playing' && p.cards <= 2);
      node.classList.toggle('believes', s.stage === 'call' && (s.passed || []).includes(pid));
      const n = p.cards || 0;
      const fan = s.phase === 'lobby' ? '' : `<div class="f-mini">${Array.from({ length: Math.min(n, 6) }, () => '<i></i>').join('')}<b>${n}</b></div>`;
      const tag = turn ? '<small class="f-tag turn">🃏</small>' : s.stage === 'call' && (s.passed || []).includes(pid) ? '<small class="f-tag">👍</small>' : '';
      setPart(node.children[0], `${avatar(p.name)}<div class="f-seat-txt"><b>${esc(p.name)}</b>${tag}</div>${fan}`);
      const lp = s.phase === 'playing' ? s.lastPlay : null;
      setPart(node.children[1], lp && lp.playerId === pid && !s.reveal ? `<span class="f-bubble ch-bubble" data-n="${lp.n}">${esc(claimText(lp.count, lp.rank))}</span>` : '');
    });
  }

  function updatePile() {
    const s = state();
    const n = s.pile || 0;
    const shown = Math.min(n, 14);
    // A messy stack: each card gets a fixed little tilt from its place.
    const cards = Array.from({ length: shown }, (_, i) => {
      const a = ((i * 47) % 30) - 15;
      const x = ((i * 29) % 14) - 7;
      return cardBack('ch-pc', `--a:${a}deg;--x:${x}px;--y:${-i * 0.8}px`);
    }).join('');
    setPart($('#pile', el), s.phase === 'lobby' ? '' : `<div class="ch-stack">${cards || '<span class="ch-empty">∅</span>'}</div><div class="ch-pile-n"><b>${n}</b><small>${esc(t('ch_pile'))}</small></div>`);
  }

  function updateScene() {
    const s = state();
    const box = $('#scene', el);
    let html = '';
    if (s.phase === 'lobby') {
      html = `<div class="f-wait">${WATCH ? `<span class="f-host">${esc(location.host)}</span>` : ''}<small>${esc(t('roomCode'))}</small><b>${esc(s.code)}</b></div>`;
    } else if (s.phase === 'playing' && s.reveal && s.stage === 'reveal') {
      const r = s.reveal;
      html = `<div class="ch-rev ${r.lie ? 'lie' : 'true'}" data-n="${r.n}">
        <div class="ch-rev-who">${avatar(nameOf(r.callerId))}<b>${esc(cap(who(r.callerId)))}</b><span>🚨</span><b>${esc(who(r.playerId))}</b>${avatar(nameOf(r.playerId))}</div>
        <div class="ch-rev-claim">“${esc(claimText(r.cards.length, r.rank))}”</div>
        <div class="ch-rev-cards">${r.cards.map((c, i) => `<div class="ch-flip" style="--i:${i}"><div class="ch-flip-in">${cardBack('ch-face back-face')}${playingCard(c, 'ch-face front-face')}</div><span class="ch-mark ${rankOf(c) === r.rank ? 'ok' : 'bad'}">${rankOf(c) === r.rank ? '✓' : '✗'}</span></div>`).join('')}</div>
        <div class="ch-stamp" style="--d:${0.45 + r.cards.length * 0.22}s">${esc(t(r.lie ? 'ch_liar' : 'ch_honest'))}</div>
        <div class="ch-rev-take" style="--d:${0.8 + r.cards.length * 0.22}s">${esc(t('ch_takes', cap(who(r.takerId)), r.count))}</div></div>`;
    } else if (s.phase === 'playing') {
      const lp = s.reveal ? null : s.lastPlay; // (after a call, the pile starts over)
      const need = s.need || [];
      const needTxt = need.length > 3 ? t('ch_needAny') : need.map((r) => ranks(r, 1)).join(' / ');
      html = `<div class="ch-claim">
        ${lp ? `<div class="ch-claim-who">${avatar(nameOf(lp.playerId))}<b>${esc(cap(who(lp.playerId)))}</b></div>
          <div class="ch-claim-big" data-n="${lp.n}"><span class="ch-claim-n">${lp.count}</span><span class="ch-x">×</span><span>${esc(ranks(lp.rank, lp.count))}</span></div>` : `<div class="ch-claim-big"><span>🤥</span></div>`}
        <div class="ch-need"><small>${esc(t('ch_next'))}</small><b>${esc(needTxt)}</b></div></div>`;
    }
    setPart(box, html);
  }

  // The big red button, with the call window's countdown when there is one.
  function updateCallbar() {
    const s = state();
    const box = $('#callbar', el);
    const can = !WATCH && s.me?.canCall;
    const lp = s.lastPlay;
    const k = `${can}:${s.stage}:${lp?.n}:${(s.passed || []).includes(s.me?.id)}`;
    if (box.dataset.k === k) return;
    box.dataset.k = k;
    const bar = s.stage === 'call' && s.callEndsIn != null ? `<div class="ch-timer"><i style="animation-duration:${s.callEndsIn}ms"></i></div>` : '';
    if (!can) { box.innerHTML = s.stage === 'call' ? `${bar}<div class="ch-wait">${esc(t('ch_waitCall'))}</div>` : ''; return; }
    box.innerHTML = `${bar}<div class="ch-btns"><button class="btn ch-call" data-call>🚨 ${esc(t('ch_call'))}</button>
      ${s.stage === 'call' ? `<button class="btn ghost ch-believe" data-pass>👍 ${esc(t('ch_believe'))}</button>` : ''}</div>`;
    $('[data-call]', box).onclick = async () => {
      vibrate([40, 30, 80]);
      box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      const res = await act('cheat:call');
      if (!res.ok) { box.dataset.k = ''; update(); }
    };
    $('[data-pass]', box)?.addEventListener('click', async () => { vibrate(8); await act('cheat:pass'); box.dataset.k = ''; update(); });
  }

  function logLine(e) {
    switch (e.kind) {
      case 'play': return ['🃏', t('ch_logPlay', cap(who(e.playerId)), claimText(e.count, e.rank))];
      case 'call': return [e.lie ? '🤥' : '😇', t('ch_logCall', cap(who(e.playerId)), who(e.targetId), e.lie, who(e.takerId), e.count)];
      case 'out': return ['🏁', t('ch_logOut', cap(who(e.playerId)))];
      default: return null;
    }
  }
  function updateLog() {
    const s = state();
    const box = $('#log', el);
    const lines = s.phase === 'playing' ? (s.log || []).slice(WATCH ? -7 : -4).reverse() : [];
    const meId = s.me?.id;
    const html = lines.length ? `<h4>${esc(t('ch_log'))}</h4>${lines.map((e, i) => {
      const l = logLine(e);
      if (!l) return '';
      const mine = meId && (e.playerId === meId || e.targetId === meId);
      return `<div class="f-line ${i === 0 ? 'newest' : ''} ${mine ? 'mine' : ''}" data-n="${e.n}"><span class="ic">${l[0]}</span><span>${esc(l[1])}</span></div>`;
    }).join('')}` : '';
    setPart(box, html);
    box.classList.toggle('hidden', !html);
  }

  function message() {
    const s = state();
    if (s.phase === 'lobby') return [t('waitingHost'), ''];
    if (s.phase !== 'playing') return ['', ''];
    if (s.awayEndsIn != null) return [t('ch_away', nameOf(s.turn)), ''];
    if (s.stage === 'reveal') return ['', ''];
    if (s.me?.canPlay) return [ui.sel.length ? '' : t('ch_yourTurn'), 'czar'];
    if (s.turn === s.me?.id && s.stage === 'call') return [t('ch_youreNext'), ''];
    return s.turn && s.stage === 'play' ? [t('ch_turnOf', nameOf(s.turn)), ''] : ['', ''];
  }
  function updateMsg() {
    const [text, cls] = message();
    setPart($('#msg', el), text ? `<div class="status ${cls}">${esc(text)}</div>` : '');
  }

  function toggleCard(c) {
    if (WATCH) return;
    const i = ui.sel.indexOf(c);
    if (i >= 0) ui.sel.splice(i, 1);
    else if (ui.sel.length < 4) ui.sel.push(c);
    else { audio.sfx('error'); vibrate([20, 20, 20]); return; }
    vibrate(8);
    audio.sfx('select');
    update();
  }

  function updateHand() {
    const s = state();
    const area = $('#handArea', el);
    if (!s.me || WATCH || s.phase !== 'playing') { area.classList.add('hidden'); return; }
    area.classList.remove('hidden');
    const hand = $('#hand', el);
    ui.sel = ui.sel.filter((c) => s.me.hand.includes(c));
    const need = s.need || [];
    if (!need.includes(ui.rank)) ui.rank = null;
    if (need.length === 1) ui.rank = need[0];
    const k = s.me.hand.join(',');
    if (hand.dataset.k !== k) {
      const prev = ui.hand;
      hand.dataset.k = k;
      hand.innerHTML = s.me.hand.map((c, i) => `<button class="ch-card" data-c="${c}" style="--d:${i}">${playingCard(c, `${prev === null ? 'deal' : ''} ${prev && !prev.includes(c) ? 'new' : ''}`)}</button>`).join('');
      hand.querySelectorAll('.ch-card').forEach((n) => { n.onclick = () => toggleCard(n.dataset.c); });
      hand.classList.toggle('many', s.me.hand.length > 13);
      ui.hand = [...s.me.hand];
    }
    hand.querySelectorAll('.ch-card').forEach((n) => n.classList.toggle('selected', ui.sel.includes(n.dataset.c)));
    hand.classList.toggle('waiting', !s.me.canPlay);

    // Which rank to say, when there's a choice ("near" claims, or the first play of such a game).
    const rk = $('#ranks', el);
    const rKey = s.me.canPlay && need.length > 1 ? `${need.join(',')}:${ui.rank}` : '';
    if (rk.dataset.k !== rKey) {
      rk.dataset.k = rKey;
      rk.innerHTML = rKey ? `<small>${esc(t('ch_sayRank'))}</small>${need.map((r) => `<button class="ch-rank ${ui.rank === r ? 'on' : ''}" data-r="${r}">${esc(r)}</button>`).join('')}` : '';
      rk.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { ui.rank = b.dataset.r; vibrate(8); audio.sfx('select'); update(); }; });
    }

    const hint = s.me.canPlay ? (ui.sel.length ? t('ch_selected', ui.sel.length) : '') : t('ch_handHint', s.me.hand.length);
    const hb = $('#hint', el);
    if (hb.textContent !== hint) hb.textContent = hint;

    const actions = $('#actions', el);
    const ready = s.me.canPlay && ui.sel.length && ui.rank;
    const aKey = s.me.canPlay ? `p:${ui.sel.length}:${ui.rank}:${s.moveNo}` : 'none';
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = aKey === 'none' ? '' : `<button class="btn ${ready ? 'accent pulse' : 'primary'}" data-play ${ready ? '' : 'disabled'}>🤫 ${esc(ready ? t('ch_play', claimText(ui.sel.length, ui.rank)) : ui.sel.length ? t('ch_pickRank') : t('ch_pickCards'))}</button>`;
      $('[data-play]', actions)?.addEventListener('click', play);
    }
  }

  async function play() {
    const btn = $('[data-play]', el);
    if (btn) btn.disabled = true;
    vibrate([20, 30, 20]);
    const cards = [...ui.sel];
    flyToPile(cards.length);
    const res = await act('cheat:play', { cards, rank: ui.rank });
    if (res.ok) ui.sel = [];
    $('#actions', el).dataset.k = '';
    update();
  }

  // Face-down cards sliding onto the pile from whoever played.
  function flyToPile(n, from = $('#hand .selected', el) || $('#hand', el)) {
    const to = $('#pile .ch-stack', el);
    if (fx.calm() || !from || !to) return;
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const x = a.left + a.width / 2;
    const y = a.top + a.height / 2;
    for (let i = 0; i < Math.min(n, 4); i++) {
      const node = h(`<div class="f-fly" style="left:${x}px;top:${y}px;--dx:${b.left + b.width / 2 - x}px;--dy:${b.top + b.height / 2 - y}px;animation-delay:${i * 80}ms">${cardBack()}</div>`);
      document.body.appendChild(node);
      setTimeout(() => node.remove(), 900 + i * 80);
    }
  }
  function animatePlay() {
    const s = state();
    const lp = s.phase === 'playing' ? s.lastPlay : null;
    const n = lp?.n ?? null;
    if (n === ui.playN) return;
    const first = ui.playN === null;
    ui.playN = n;
    if (!lp || first || lp.playerId === s.me?.id) return; // (my own cards already flew)
    requestAnimationFrame(() => flyToPile(lp.count, ui.seats.get(lp.playerId)));
  }

  function updateOver() {
    const s = state();
    const box = $('#over', el);
    if (!(WATCH && s.phase === 'gameOver')) { setPart(box, ''); return; }
    const sorted = [...s.players].sort((a, b) => b.score - a.score || a.cards - b.cards);
    const winner = s.players.find((p) => p.id === s.gameWinnerId);
    const html = `<div class="f-over-l"><div class="podium">${podiumHTML(sorted)}</div><p class="champion">${esc(winner ? t('champion', winner.name) : t('gameAborted'))}</p></div>${overHTML(s)}`;
    if (box.dataset.h !== html) { setPart(box, html); animatePodium(box, winner); }
  }

  function updateTop() {
    const s = state();
    setPart($('#round', el), `🤥 ${esc(t('ch_gameName'))}<small>${s.phase === 'playing' ? esc(t('ch_pileTop', s.pile || 0)) : ''}</small>`);
    const mine = s.players.find((p) => p.id === s.me?.id);
    setPart($('#scores', el), mine ? `${avatar(mine.name)}${mine.cards} 🂠` : `🏆 ${esc(t('scores'))}`);
  }

  function update() {
    const s = state();
    if (!s) return;
    const pk = `${s.phase}:${s.round}`;
    if (pk !== ui.phaseKey) { ui.phaseKey = pk; ui.sel = []; ui.rank = null; ui.hand = null; ui.playN = null; }
    el.dataset.phase = s.phase;
    el.dataset.stage = s.stage || '';
    updateTop();
    updateSeats();
    const over = s.phase === 'gameOver';
    $('#mid', el).classList.toggle('hidden', over);
    $('#seats', el).classList.toggle('hidden', over);
    updatePile();
    updateScene();
    updateCallbar();
    updateLog();
    updateMsg();
    updateOver();
    updateHand();
    animatePlay();
  }
  return { el, update };
}
