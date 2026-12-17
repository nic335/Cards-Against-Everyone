// Go Fish (Pêche): the table screen, its lobby settings, and its sounds and big moments.
// The rules live on the server (server/games/gofish.js, whose header is the contract); this only
// shows the view it sends. Playing cards and their look come from president.js / president.css.
import { t } from './i18n.js';
import * as audio from './audio.js';
import * as fx from './fx.js';
import { playingCard } from './president.js';
import { $, esc, h, vibrate, avatar, toast, sheet, ICONS } from './ui.js';

const SUIT = { C: '♣', D: '♦', H: '♥', S: '♠' };
const rankOf = (c) => c.slice(0, -1);
const cardName = (c) => `${rankOf(c)}${SUIT[c.slice(-1)]}`;
export const id = 'gofish';
export const minPlayers = 2;
export const tagline = 'f_tagline';
export const botEvents = { add: 'fish:addBot', remove: 'fish:removeBot' };
export const TURN_TIMES = [0, 15, 20, 30, 45, 60];
export const homeFan = () => `<div class="fan p-fan f-fan">${playingCard('7H')}${playingCard('7S')}${playingCard('7D')}<span class="f-fan-fish">🐟</span></div>`;
// "Kings", "7s" (n = 1: "King").
const ranks = (r, n = 2) => t('f_rank', r, n);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// A card whose rank everyone knows but whose suit nobody saw (cards handed over).
const rankCard = (r, cls = '') => `<div class="pc f-rc ${cls}"><span class="pc-i"><b>${r}</b></span><span class="pc-mid">${r}</span><span class="pc-i pc-i2"><b>${r}</b></span></div>`;
const cardBack = (cls = '') => `<div class="pc back ${cls}"></div>`;
// A laid-down book: a little stack of four with its rank.
const bookChip = (r, cls = '') => `<span class="f-book ${cls}"><b>${r}</b></span>`;

// ---------- lobby settings ----------
export function settingsHTML(s, dis, { stepper, cycle, fmtTurnTime }) {
  return `<div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 2, 6)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('f_turnTime'))}</b><small>${esc(t('f_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
}

export function rulesHTML() {
  return `<div class="panel p-rules f-rules"><h3>🐟 ${esc(t('f_rulesTitle'))}</h3><ul>${t('f_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
}

// ---------- game over (the shared podium screen adds these) ----------
export function overTitle(s) {
  const w = s.winners || [];
  if (w.length < 2) return null;
  return t('f_tie', w.map((id) => s.players.find((p) => p.id === id)?.name || '?').join(' & '));
}
export function overHTML(s) {
  if (!s.results?.length) return '';
  const w = s.winners || [];
  return `<div class="panel f-results"><h3>📚 ${esc(t('f_results'))}</h3>
    ${s.results.map((r, i) => `<div class="f-res ${w.includes(r.playerId) ? 'win' : ''}" style="animation-delay:${i * 0.12}s">${avatar(r.name)}
      <span class="n">${esc(r.name)}${r.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>
      <span class="f-res-books">${(r.ranks || []).map((rk) => bookChip(rk)).join('')}</span><span class="pts">${r.books}</span></div>`).join('')}</div>`;
}

// ---------- sounds and big moments when something happens ----------
const lastLogN = (s) => (s?.log?.length ? s.log[s.log.length - 1].n : -1);
export function effects(state, p, { WATCH }) {
  const meId = state.me?.id;
  const name = (id) => state.players.find((x) => x.id === id)?.name || '?';
  if (state.phase !== p.phase) {
    if (state.phase === 'playing') {
      audio.sfx('shuffle'); audio.sfx('deal');
      fx.banner(`<small>🐟 ${esc(t('f_gameName'))}</small><b>${esc(t('f_dealt'))}</b>`, { kind: 'round', ms: 1500 });
    }
    if (state.phase === 'gameOver') {
      if ((state.winners || []).includes(meId)) { audio.sfx('fanfare'); fx.rain(['🐟', '🏆', '🎉', '🐠'], 30); } else audio.sfx('submitDone');
    }
    return;
  }
  if (state.phase !== 'playing') return;
  // New log lines since the last view.
  const seen = lastLogN(p);
  const fresh = (state.log || []).filter((e) => e.n > seen && (seen >= 0 || p.moveNo == null || e.n > p.moveNo));
  const big = (id) => id === meId || WATCH; // the big banners: your own moves, and everything on the TV
  for (const e of fresh) {
    if (e.kind === 'ask' && e.got) {
      audio.sfx('play');
      if (e.targetId === meId) { toast(t('f_tookFromYou', name(e.playerId), e.got, ranks(e.rank, e.got))); vibrate([60, 40, 60]); }
      if (e.playerId === meId) vibrate([20, 30, 20]);
    } else if (e.kind === 'ask') {
      audio.sfx('flip');
      if (big(e.playerId)) {
        fx.banner(`<b>${esc(t('f_goFish'))} 🐟</b><small>${esc(t('f_hasNone', name(e.targetId), ranks(e.rank)))}</small>`, { kind: 'fish', ms: 1500 });
        fx.rain(['🐟', '💧', '🫧', '🐠'], 16, 500);
      }
    } else if (e.kind === 'fish' && e.match) {
      audio.sfx('sparkle');
      if (big(e.playerId)) fx.banner(`<b>🍀 ${esc(t('f_luckyCatch'))}</b><small>${esc(e.playerId === meId ? t('f_luckyYou') : t('f_luckyThem', name(e.playerId)))}</small>`, { kind: 'catch', ms: 1600 });
      if (e.playerId === meId) vibrate([30, 30, 30, 30, 80]);
    } else if (e.kind === 'fish') {
      audio.sfx('deal');
      if (e.playerId === meId && state.me?.drew) toast(t('f_youDrew', cardName(state.me.drew)));
    } else if (e.kind === 'book') {
      if (e.playerId === meId) {
        audio.sfx('fanfare'); vibrate([40, 40, 100]);
        fx.banner(`<b>📚 ${esc(t('f_book'))}</b><small>${esc(t('f_bookOf', ranks(e.rank)))}</small>`, { kind: 'book', ms: 1700 });
      } else {
        audio.sfx('submitDone');
        if (WATCH) fx.banner(`<b>📚 ${esc(t('f_book'))}</b><small>${esc(t('f_bookBy', name(e.playerId), ranks(e.rank)))}</small>`, { kind: 'book', ms: 1600 });
      }
    } else if (e.kind === 'draw') audio.sfx('deal');
    else if (e.kind === 'out') {
      if (e.playerId === meId) toast(t('f_youreOut'));
      else audio.sfx('tap');
    }
  }
  if (state.turn === meId && p.turn !== meId) { audio.sfx('czar'); vibrate([30, 60, 30]); }
}

// ---------- the table ----------
export function Table(api) {
  const { getState, act, leaveGame, soundButton, bindSound, WATCH, podiumHTML, animatePodium } = api;
  const el = h(`<div class="screen game wide f-screen ${WATCH ? 'f-tv' : ''}">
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
      <div class="f-table" id="table">
        <div class="f-pond" id="pond"></div>
        <div class="f-scene" id="scene"></div>
      </div>
      <div class="f-log" id="log"></div>
    </div>
    <div class="f-msg" id="msg"></div>
    <div class="f-over" id="over"></div>
    <div class="hand-area f-hand-area" id="handArea">
      <div class="f-mybooks" id="mybooks"></div>
      <div class="hand-hint" id="hint"></div>
      <div class="f-hand" id="hand"></div>
      <div class="hand-actions" id="actions"></div>
    </div>
  </div>`);
  const ui = { rank: null, target: null, phaseKey: '', lastAsk: null, hand: null, books: new Map(), seats: new Map() };
  const state = () => getState();
  const me = () => state().me;
  const player = (id) => state().players.find((p) => p.id === id);
  const nameOf = (id) => player(id)?.name || '?';
  const myTurn = () => state().phase === 'playing' && !!me() && state().turn === me().id;
  const askable = (p) => !!p && p.id !== me()?.id && p.cards > 0 && !p.out && (state().seats || []).includes(p.id);

  $('#leave', el)?.addEventListener('click', leaveGame);
  $('#scores', el).onclick = standings;
  if (!WATCH) bindSound(el);

  function standings() {
    const s = state();
    const rows = [...s.players].sort((a, b) => b.score - a.score).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
      ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}
      <span class="f-res-books">${(p.books || []).map((r) => bookChip(r)).join('')}</span></span>
      <span class="pts">${p.score}</span></div>`).join('');
    sheet(`<h3>${esc(t('scores'))}</h3>${rows}<p class="muted" style="font-size:12.5px">${esc(t('f_pointsHow'))}</p>${rulesHTML()}`);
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

  // Each seat keeps its node; its parts are redrawn only when they change, so their animations
  // (a new book landing, the "Any Kings?" bubble) play once.
  function setPart(node, html) { if (node.dataset.h !== html) { node.dataset.h = html; node.innerHTML = html; } }
  function updateSeats() {
    const s = state();
    const box = $('#seats', el);
    const order = seatsOrder();
    const pick = myTurn();
    for (const [id, node] of ui.seats) if (!order.includes(id)) { node.remove(); ui.seats.delete(id); }
    order.forEach((id, i) => {
      const p = player(id);
      let node = ui.seats.get(id);
      if (!node) {
        node = h(`<button class="f-seat" data-id="${id}"><div class="f-seat-head"></div><div class="f-seat-books"></div><div class="f-seat-bubble"></div></button>`);
        node.onclick = () => pickTarget(id);
        ui.seats.set(id, node);
      }
      if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null);
      const turn = s.phase === 'playing' && s.turn === id;
      node.classList.toggle('turn', turn);
      node.classList.toggle('out', !!p.out);
      node.classList.toggle('off', !p.connected);
      node.classList.toggle('pickable', pick && askable(p));
      node.classList.toggle('target', pick && ui.target === id);
      node.disabled = !(pick && askable(p));
      const n = p.cards || 0;
      const fan = s.phase === 'lobby' ? '' : `<div class="f-mini">${Array.from({ length: Math.min(n, 6) }, () => '<i></i>').join('')}<b>${n}</b></div>`;
      const status = p.out ? `<small class="f-tag out">${esc(t('f_out'))}</small>` : turn ? '<small class="f-tag turn">🎣</small>' : '';
      setPart(node.children[0], `${avatar(p.name)}<div class="f-seat-txt"><b>${esc(p.name)}</b>${status}</div>${fan}`);
      // Books: the ones that weren't there before land with a little drop.
      const before = ui.books.get(id) || [];
      const books = p.books || [];
      setPart(node.children[1], books.map((r) => bookChip(r, ui.books.has(id) && !before.includes(r) ? 'new' : '')).join(''));
      ui.books.set(id, [...books]);
      const a = s.phase === 'playing' ? s.lastAsk : null;
      setPart(node.children[2], a && a.askerId === id ? `<span class="f-bubble" data-n="${a.n}">${esc(t('f_any', ranks(a.rank)))}</span>` : '');
    });
  }

  function pickTarget(id) {
    if (!myTurn() || !askable(player(id))) return;
    ui.target = ui.target === id ? null : id;
    vibrate(8);
    audio.sfx('select');
    update();
  }
  function pickRank(r) {
    if (state().phase !== 'playing' || !me()) return;
    ui.rank = ui.rank === r ? null : r;
    vibrate(8);
    audio.sfx('select');
    update();
  }

  function updatePond() {
    const s = state();
    const box = $('#pond', el);
    const n = s.pond ?? 0;
    const html = s.phase === 'lobby' ? '' : `<div class="f-water"><i></i><i></i></div>
      <div class="f-pond-stack">${n ? Array.from({ length: Math.min(n, 5) }, (_, i) => cardBack(`f-pb" style="--i:${i}`)).join('') : '<span class="f-pond-none">🫧</span>'}</div>
      <div class="f-pond-label"><b>${n}</b><small>${esc(n ? t('f_pond') : t('f_pondEmpty'))}</small></div>`;
    setPart(box, html);
    box.classList.toggle('hidden', s.phase === 'lobby');
  }

  // The middle of the table: the last ask and how it went.
  function who(id) { return id === state().me?.id ? cap(t('you')) : nameOf(id); }
  function updateScene() {
    const s = state();
    const box = $('#scene', el);
    let html = '';
    if (s.phase === 'lobby') {
      html = `<div class="f-wait">${WATCH ? `<span class="f-host">${esc(location.host)}</span>` : ''}<small>${esc(t('roomCode'))}</small><b>${esc(s.code)}</b></div>`;
    } else if (s.phase === 'playing' && !s.lastAsk) {
      html = `<div class="f-start"><span class="f-bigfish">🐟</span><b>${esc(t('f_letsFish'))}</b></div>`;
    } else if (s.phase === 'playing') {
      const a = s.lastAsk;
      let result;
      if (a.got) {
        result = `<div class="f-got"><div class="f-cards">${Array.from({ length: a.got }, (_, i) => rankCard(a.rank).replace('class="pc', `style="--i:${i}" class="pc`)).join('')}</div>
          <b>${esc(t('f_handed', a.got, ranks(a.rank, a.got)))}</b></div>`;
      } else {
        result = `<div class="f-gofish"><span class="f-ripple"></span><span class="f-ripple r2"></span><b>${esc(t('f_goFish'))}</b><span class="f-fishy">🐟</span></div>
          ${a.drewMatch && a.card ? `<div class="f-lucky">${playingCard(a.card)}<b>🍀 ${esc(t('f_luckyCatch'))}</b></div>` : ''}`;
      }
      html = `<div class="f-ask" data-n="${a.n}">
        <div class="f-ask-line">${avatar(nameOf(a.askerId))}<b>${esc(who(a.askerId))}</b><span class="f-arrow">➜</span>${avatar(nameOf(a.targetId))}<b>${esc(who(a.targetId))}</b></div>
        <div class="f-ask-q">“${esc(t('f_any', ranks(a.rank)))}”</div>
        ${result}
        ${a.again && s.turn === a.askerId ? `<small class="f-again">${esc(t('f_again'))}</small>` : ''}</div>`;
    }
    setPart(box, html);
  }

  function logLine(e) {
    switch (e.kind) {
      case 'ask': return [e.got ? '🎣' : '🐟', t('f_logAsk', nameOf(e.playerId), nameOf(e.targetId), e.got, ranks(e.rank, e.got || 2))];
      case 'fish': return [e.match ? '🍀' : '🌊', t('f_logFish', nameOf(e.playerId), e.match && e.card ? cardName(e.card) : null)];
      case 'book': return ['📚', t('f_logBook', nameOf(e.playerId), ranks(e.rank))];
      case 'draw': return ['🃏', t('f_logDraw', nameOf(e.playerId))];
      case 'out': return ['🚪', t('f_logOut', nameOf(e.playerId))];
      default: return null;
    }
  }
  function updateLog() {
    const s = state();
    const box = $('#log', el);
    const lines = s.phase === 'playing' ? (s.log || []).slice(WATCH ? -7 : -5).reverse() : [];
    const meId = s.me?.id;
    const html = lines.length ? `<h4>${esc(t('f_log'))}</h4>${lines.map((e, i) => {
      const l = logLine(e);
      if (!l) return '';
      const mine = meId && (e.playerId === meId || e.targetId === meId);
      return `<div class="f-line ${i === 0 ? 'newest' : ''} ${mine ? 'mine' : ''} k-${e.kind}" data-n="${e.n}"><span class="ic">${l[0]}</span><span>${esc(l[1])}</span></div>`;
    }).join('')}` : '';
    setPart(box, html);
    box.classList.toggle('hidden', !html);
  }

  function message() {
    const s = state();
    if (s.phase === 'lobby') return [t('waitingHost'), ''];
    if (s.phase !== 'playing') return ['', ''];
    if (s.awayEndsIn != null) return [t('f_away', nameOf(s.turn)), ''];
    if (myTurn()) {
      if (!s.me.hand.length) return [t('f_noCards'), 'czar'];
      if (ui.rank && ui.target) return ['', ''];
      if (ui.rank) return [t('f_pickPlayer', ranks(ui.rank)), 'czar'];
      if (ui.target) return [t('f_pickRank', nameOf(ui.target)), 'czar'];
      return [t('f_yourTurn'), 'czar'];
    }
    return s.turn ? [t('f_turnOf', nameOf(s.turn)), ''] : ['', ''];
  }
  function updateMsg() {
    const [text, cls] = message();
    setPart($('#msg', el), text ? `<div class="status ${cls}">${esc(text)}</div>` : '');
  }

  function groupsOf(hand) {
    const out = [];
    for (const c of hand) {
      const r = rankOf(c);
      if (out.length && out[out.length - 1].r === r) out[out.length - 1].cards.push(c);
      else out.push({ r, cards: [c] });
    }
    return out;
  }
  function updateHand() {
    const s = state();
    const area = $('#handArea', el);
    if (!s.me || WATCH || s.phase !== 'playing') { area.classList.add('hidden'); return; }
    area.classList.remove('hidden');
    const hand = $('#hand', el);
    const mine = player(s.me.id);
    // Choices that no longer make sense are dropped; with a single player to ask, they're picked.
    if (ui.rank && !(s.me.canAsk || []).includes(ui.rank) && !s.me.hand.some((c) => rankOf(c) === ui.rank)) ui.rank = null;
    if (ui.target && !askable(player(ui.target))) ui.target = null;
    const targets = s.players.filter(askable);
    if (myTurn() && !ui.target && targets.length === 1) ui.target = targets[0].id;

    const k = s.me.hand.join(',');
    if (hand.dataset.k !== k) {
      const prev = ui.hand;
      hand.dataset.k = k;
      hand.innerHTML = groupsOf(s.me.hand).map((g, gi) => `<button class="f-group" data-rank="${g.r}" style="--d:${gi}">
        ${g.cards.map((c) => playingCard(c, `${prev === null ? 'deal' : ''} ${(prev && !prev.includes(c)) || c === s.me.drew ? 'new' : ''}`)).join('')}
        ${g.cards.length > 1 ? `<span class="f-n">×${g.cards.length}</span>` : ''}</button>`).join('');
      hand.querySelectorAll('.f-group').forEach((n) => { n.onclick = () => pickRank(n.dataset.rank); });
      ui.hand = [...s.me.hand];
    }
    hand.querySelectorAll('.f-group').forEach((n) => n.classList.toggle('selected', ui.rank === n.dataset.rank));
    hand.classList.toggle('waiting', !myTurn());

    const books = mine?.books || [];
    setPart($('#mybooks', el), books.length ? `<small>${esc(t('f_yourBooks'))}</small>${books.map((r) => bookChip(r)).join('')}` : '');

    const hint = myTurn() || s.me.hand.length ? (myTurn() ? '' : t('f_handHint', s.me.hand.length)) : mine?.out ? t('f_youreOut') : t('f_noCards');
    const hintBox = $('#hint', el);
    if (hintBox.textContent !== hint) hintBox.textContent = hint;

    const actions = $('#actions', el);
    const ready = myTurn() && ui.rank && ui.target;
    const aKey = myTurn() && s.me.hand.length ? `ask:${ui.rank}:${ui.target}:${s.moveNo}` : 'none';
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = aKey === 'none' ? '' : `<button class="btn ${ready ? 'accent pulse' : 'primary'}" data-ask ${ready ? '' : 'disabled'}>🎣 ${esc(ready ? t('f_askFor', nameOf(ui.target), ranks(ui.rank)) : t('f_ask'))}</button>`;
      $('[data-ask]', actions)?.addEventListener('click', ask);
    }
  }

  async function ask() {
    const btn = $('[data-ask]', el);
    if (btn) btn.disabled = true;
    vibrate([20, 30, 20]);
    const res = await act('fish:ask', { targetId: ui.target, rank: ui.rank });
    if (res.ok) ui.rank = null;
    $('#actions', el).dataset.k = '';
    update();
  }

  // Cards flying across the table: handed over from one seat to another, or drawn from the pond.
  function spot(id) {
    if (id && id === state().me?.id && !WATCH) return $('#hand', el);
    return ui.seats.get(id) || null;
  }
  function fly(from, to, html, n = 1) {
    if (fx.calm() || !from || !to) return;
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const x = a.left + a.width / 2;
    const y = a.top + a.height / 2;
    for (let i = 0; i < Math.min(n, 4); i++) {
      const node = h(`<div class="f-fly" style="left:${x}px;top:${y}px;--dx:${b.left + b.width / 2 - x}px;--dy:${b.top + b.height / 2 - y}px;animation-delay:${i * 90}ms">${html}</div>`);
      document.body.appendChild(node);
      setTimeout(() => node.remove(), 900 + i * 90);
    }
  }
  function animateAsk() {
    const a = state().phase === 'playing' ? state().lastAsk : null;
    const n = a?.n ?? null;
    if (n === ui.lastAsk) return;
    ui.lastAsk = n;
    if (!a || !ui.phaseSeen) return; // (the first view of a game or screen: nothing to replay)
    requestAnimationFrame(() => {
      if (a.got) fly(spot(a.targetId), spot(a.askerId), rankCard(a.rank), a.got);
      else if (a.fished) {
        const pond = $('#pond .f-pond-stack', el) || $('#pond', el);
        fly(pond, spot(a.askerId), a.drewMatch && a.card ? playingCard(a.card) : cardBack('f-pb'));
        fx.shake($('#pond', el));
      }
      if (a.drewMatch) fx.sparkle($('#scene .f-lucky', el) || $('#scene', el), 16, ['✦', '★', '🍀']);
    });
  }

  // The TV's game over: the podium and everyone's books.
  function updateOver() {
    const s = state();
    const box = $('#over', el);
    if (!(WATCH && s.phase === 'gameOver')) { setPart(box, ''); return; }
    const sorted = [...s.players].sort((a, b) => b.score - a.score);
    const winner = s.players.find((p) => p.id === s.gameWinnerId);
    const title = overTitle(s) || (winner ? t('champion', winner.name) : t('gameAborted'));
    const html = `<div class="f-over-l"><div class="podium">${podiumHTML(sorted)}</div><p class="champion">${esc(title)}</p></div>${overHTML(s)}`;
    if (box.dataset.h !== html) { setPart(box, html); animatePodium(box, winner); }
  }

  function updateTop() {
    const s = state();
    const down = s.players.reduce((n, p) => n + (p.books?.length || 0), 0);
    const round = `🐟 ${esc(t('f_gameName'))}<small>${s.phase === 'lobby' ? '' : esc(t('f_booksDown', down))}</small>`;
    setPart($('#round', el), round);
    const mine = s.players.find((p) => p.id === s.me?.id);
    setPart($('#scores', el), mine ? `${avatar(mine.name)}${mine.score} 📚` : `🏆 ${esc(t('scores'))}`);
  }

  function update() {
    const s = state();
    if (!s) return;
    const pk = `${s.phase}:${s.round}`;
    if (pk !== ui.phaseKey) {
      ui.phaseKey = pk; ui.rank = null; ui.target = null; ui.hand = null; ui.books.clear(); ui.lastAsk = null;
      ui.phaseSeen = false;
    }
    el.dataset.phase = s.phase;
    updateTop();
    updateSeats();
    const over = s.phase === 'gameOver';
    $('#mid', el).classList.toggle('hidden', over);
    $('#seats', el).classList.toggle('hidden', over);
    updatePond();
    updateScene();
    updateLog();
    updateMsg();
    updateOver();
    updateHand();
    animateAsk();
    ui.phaseSeen = true;
  }
  return { el, update };
}
