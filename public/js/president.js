// Asshole / President: the table screen, its lobby settings and its sounds and banners.
// The rules live on the server (server/games/president.js); this only shows the view it sends.
import { t } from './i18n.js';
import * as audio from './audio.js';
import * as fx from './fx.js';
import { $, esc, h, vibrate, avatar, toast, sheet, ICONS } from './ui.js';

const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
const SUIT = { C: '♣', D: '♦', H: '♥', S: '♠' };
const rankOf = (c) => c.slice(0, -1);
const valueOf = (c) => RANKS.indexOf(rankOf(c));
const TOP = RANKS.length - 1; // the 2
const cutCount = (n) => Math.ceil(n / 2); // 2s needed to cut a set (server/games/president.js)
const TITLE_ICON = { president: '👑', vicePresident: '🎩', citizen: '🙂', viceAsshole: '🥴', asshole: '💩' };
export const TURN_TIMES = [0, 15, 20, 30, 45, 60];

// One playing card. small: the corner index only (cards in other players' plays and the log).
export function playingCard(c, cls = '') {
  const suit = c.slice(-1);
  const red = suit === 'H' || suit === 'D';
  const r = rankOf(c);
  return `<div class="pc ${red ? 'red' : ''} ${cls}" data-card="${c}">
    <span class="pc-i"><b>${r}</b><i>${SUIT[suit]}</i></span>
    <span class="pc-mid">${SUIT[suit]}</span>
    <span class="pc-i pc-i2"><b>${r}</b><i>${SUIT[suit]}</i></span></div>`;
}
const cardBack = (cls = '') => `<div class="pc back ${cls}"></div>`;
export const titleName = (k) => (k ? t(`p_title_${k}`) : '');
const titleTag = (k) => (k ? `<span class="p-title t-${k}">${TITLE_ICON[k]} ${esc(titleName(k))}</span>` : '');
const cardsText = (cards) => cards.map((c) => `${rankOf(c)}${SUIT[c.slice(-1)]}`).join(' ');
// "a pair of 9s", "three Kings"...
export function setName(count, rank) {
  return t('p_set', count, rank);
}

// ---------- lobby settings ----------
export function settingsHTML(s, dis, { stepper, cycle, sw, fmtTurnTime }) {
  return `<div class="setting"><div class="s-label"><b>${esc(t('p_rounds'))}</b><small>${esc(t('p_roundsDesc'))}</small></div>${stepper('rounds', 1, 20)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('maxPlayers'))}</b></div>${stepper('maxPlayers', 3, 8)}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('p_swaps'))}</b><small>${esc(t('p_swapsDesc'))}</small></div>${sw('swaps')}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('p_equalSkip'))}</b><small>${esc(t('p_equalSkipDesc'))}</small></div>${sw('equalSkip')}</div>
    <div class="setting"><div class="s-label"><b>${esc(t('p_turnTime'))}</b><small>${esc(t('p_turnTimeDesc'))}</small></div>${cycle('turnTime', TURN_TIMES, fmtTurnTime)}</div>`;
}

export function rulesHTML() {
  return `<div class="panel p-rules"><h3>${esc(t('p_rulesTitle'))}</h3><ul>${t('p_rules').map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
}

// ---------- sounds and banners when something happens ----------
export function effects(state, p, { WATCH }) {
  const meId = state.me?.id;
  const name = (id) => state.players.find((x) => x.id === id)?.name || '?';
  if (state.phase !== p.phase || state.round !== p.round) {
    if (state.phase === 'swapping' || (state.phase === 'playing' && p.phase !== 'swapping' && state.round !== p.round)) {
      audio.sfx('shuffle'); audio.sfx('deal');
      if (!WATCH) fx.banner(`<small>${esc(t('p_roundOf', state.round, state.settings.rounds))}</small><b>${esc(t('p_dealt'))}</b>`, { kind: 'round', ms: 1500 });
    }
    if (state.phase === 'swapping' && state.me?.swap) {
      const s = state.me.swap;
      if (s.role === 'low') toast(t('p_youGave', s.count, name(s.with), cardsText(s.taken)));
    }
    if (state.phase === 'roundEnd' || state.phase === 'gameOver') {
      const r = state.results || [];
      const mine = r.find((x) => x.playerId === meId);
      if (mine?.title === 'president') { audio.sfx('fanfare'); fx.rain(['👑', '🎉', '⭐'], 28); } else if (mine?.title === 'asshole') { audio.sfx('sad'); fx.rain(['💩'], 18); } else audio.sfx('submitDone');
    }
  }
  if (state.phase !== 'playing') return;
  // New moves since the last view: a sound per play, a toast when someone goes out.
  const fresh = state.round === p.round && p.moveNo != null ? (state.log || []).filter((e) => e.n > p.moveNo) : [];
  for (const e of fresh) {
    if (e.kind === 'play') { audio.sfx(valueOf(e.cards[0]) === 12 ? 'flip' : 'play'); }
    if (e.kind === 'pass' && e.playerId !== meId) audio.sfx('tap');
    if (e.kind === 'out') {
      const you = e.playerId === meId;
      toast(you ? t('p_youOut', e.place) : t('p_out', name(e.playerId), e.place));
      if (you) { audio.sfx('fanfare'); vibrate([40, 40, 80]); }
    }
    if (e.kind === 'trick' && !WATCH) audio.sfx('deal');
    if (e.kind === 'skip' && e.playerId === meId) toast(t('p_skippedYou'));
  }
  if (state.turn === meId && p.turn !== meId) {
    audio.sfx('czar'); vibrate([30, 60, 30]);
  }
}

// ---------- the table ----------
export function Table(api) {
  const { getState, act, leaveGame, soundButton, bindSound, WATCH } = api;
  const el = h(`<div class="screen game wide p-screen ${WATCH ? 'p-tv' : ''}">
    <div class="game-top">
      ${WATCH ? '' : `<button class="icon-btn" id="leave" aria-label="${esc(t('leave'))}">${ICONS.leave}</button>`}
      <div class="round" id="round"></div>
      <div class="spacer"></div>
      <span class="turn-clock hidden" data-turn-clock></span>
      ${WATCH ? '' : soundButton()}
      <button class="score-pill" id="scores"></button>
    </div>
    <div class="p-seats" id="seats"></div>
    <div class="p-table" id="table">
      <div class="p-pile" id="pile"></div>
      <div class="p-msg" id="msg"></div>
    </div>
    <div class="p-panel" id="panel"></div>
    <div class="hand-area p-hand-area" id="handArea">
      <div class="hand-hint" id="hint"></div>
      <div class="p-hand" id="hand"></div>
      <div class="hand-actions" id="actions"></div>
    </div>
  </div>`);
  const ui = { sel: [], phaseKey: '' };
  const state = () => getState();
  const me = () => state().me;
  const nameOf = (id) => state().players.find((p) => p.id === id)?.name || '?';
  const myTurn = () => state().phase === 'playing' && state().turn === me()?.id;
  const giving = () => state().phase === 'swapping' && me()?.swap?.role === 'high' && !me().swap.done;

  $('#leave', el)?.addEventListener('click', leaveGame);
  $('#scores', el).onclick = standings;
  if (!WATCH) bindSound(el);

  function standings() {
    const s = state();
    const rows = [...s.players].sort((a, b) => b.score - a.score).map((p) => `<div class="score-row ${p.connected ? '' : 'muted'}">
      ${avatar(p.name)}<span class="n">${esc(p.name)}${p.id === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''} ${titleTag(p.title)}</span>
      <span class="pts">${p.score}</span></div>`).join('');
    sheet(`<h3>${esc(t('scores'))}</h3>${rows}<p class="muted" style="font-size:12.5px">${esc(t('p_pointsHow'))}</p>${rulesHTML()}`);
  }

  // Seats: everyone else, in turn order starting after me (the TV shows everyone).
  function seatsOrder() {
    const s = state();
    const ids = s.seats?.length ? s.seats.filter((id) => s.players.some((p) => p.id === id)) : s.players.map((p) => p.id);
    for (const p of s.players) if (!ids.includes(p.id)) ids.push(p.id); // joined mid-round: they wait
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
      const out = p.place ? `<span class="p-place">#${p.place}</span>` : '';
      const st = !p.inRound && s.phase !== 'lobby' ? t('p_waitingNext') : p.passed ? t('p_passed') : '';
      const n = Math.min(p.cards, 13);
      const fan = p.place ? '' : `<div class="p-mini">${Array.from({ length: Math.min(n, 7) }, () => '<i></i>').join('')}<b>${p.cards}</b></div>`;
      return `<div class="p-seat ${turn ? 'turn' : ''} ${p.passed ? 'passed' : ''} ${p.place ? 'done' : ''} ${p.connected ? '' : 'off'}" data-id="${id}">
        ${avatar(p.name)}<div class="p-seat-txt"><b>${esc(p.name)}</b>${titleTag(p.title)}${st ? `<small>${esc(st)}</small>` : ''}</div>${fan}${out}</div>`;
    }).join('');
    if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; }
  }

  function updatePile() {
    const s = state();
    const pile = $('#pile', el);
    let html = '';
    let k = '';
    if (s.phase === 'playing' && s.pile) {
      const plays = s.pile.plays.slice(-3);
      k = `p:${s.moveNo}`;
      html = plays.map((pl, i) => {
        const top = i === plays.length - 1;
        return `<div class="p-play ${top ? 'top' : 'under'}" style="--i:${plays.length - 1 - i}">
          <div class="p-cards">${pl.cards.map((c) => playingCard(c)).join('')}</div>
          ${top ? `<small>${esc(pl.playerId === s.me?.id ? t('you') : nameOf(pl.playerId))}</small>` : ''}</div>`;
      }).join('');
    } else if (s.phase === 'playing' && s.lastTrick) {
      k = `l:${s.moveNo}`;
      html = `<div class="p-play cleared"><div class="p-cards">${s.lastTrick.cards.map((c) => playingCard(c)).join('')}</div>
        <small>${esc(t('p_tookTrick', s.lastTrick.playerId === s.me?.id ? t('you') : nameOf(s.lastTrick.playerId)))}</small></div>`;
    } else if (s.phase === 'playing') {
      k = 'empty';
      html = `<div class="p-empty">${cardBack()}${cardBack()}${cardBack()}</div>`;
    } else if (s.phase === 'swapping') {
      k = 'swap';
      html = `<div class="p-swaps">${s.swaps.map((x) => `<div class="p-swap ${x.done ? 'done' : ''}">${avatar(nameOf(x.low))}<span>⇄</span>${avatar(nameOf(x.high))}
        <small>${esc(t('p_swapLine', nameOf(x.low), nameOf(x.high), x.count))}</small></div>`).join('')}</div>`;
    } else if (s.phase === 'lobby') {
      k = 'lobby';
      html = `<div class="p-wait"><small>${esc(t('roomCode'))}</small><b>${esc(s.code)}</b></div>`;
    }
    if (pile.dataset.k !== k) { pile.dataset.k = k; pile.innerHTML = html; }
  }

  function message() {
    const s = state();
    const mine = s.me?.id;
    if (s.phase === 'lobby') return [t('waitingHost'), ''];
    if (s.phase === 'swapping') {
      const sw = s.me?.swap;
      if (!sw) return [t('p_swapWait'), ''];
      if (sw.role === 'high' && !sw.done) return [t('p_giveBack', sw.count, nameOf(sw.with)), 'czar'];
      if (sw.role === 'high') return [t('p_gaveBack', nameOf(sw.with)), 'good'];
      return [t('p_waitBack', nameOf(sw.with), sw.count), ''];
    }
    if (s.phase === 'roundEnd' || s.phase === 'gameOver') return ['', ''];
    if (s.awayEndsIn != null) return [t('p_away', nameOf(s.turn)), ''];
    const pile = s.pile;
    if (s.turn === mine) {
      if (!pile) return [t('p_youLead'), 'czar'];
      return [t('p_beat', setName(pile.count, pile.rank)), 'czar'];
    }
    if (!s.me || !s.me.hand.length) return [pile ? t('p_toBeat', nameOf(s.turn), setName(pile.count, pile.rank)) : t('p_leads', nameOf(s.turn)), s.me ? 'good' : ''];
    return [pile ? t('p_toBeat', nameOf(s.turn), setName(pile.count, pile.rank)) : t('p_leads', nameOf(s.turn)), ''];
  }

  function updateMsg() {
    const [text, cls] = message();
    const box = $('#msg', el);
    const k = `${text}|${cls}`;
    if (box.dataset.k !== k) { box.dataset.k = k; box.innerHTML = text ? `<div class="status ${cls}">${esc(text)}</div>` : ''; }
  }

  // Round results (between rounds) under the table.
  function updatePanel() {
    const s = state();
    const panel = $('#panel', el);
    let html = '';
    let k = '';
    if ((s.phase === 'roundEnd' || s.phase === 'gameOver') && s.results) {
      k = `r:${s.round}:${s.phase}`;
      html = `<div class="panel p-results"><h3>${esc(t('p_roundOver', s.round))}</h3>
        ${s.results.map((r, i) => `<div class="p-res t-${r.title}" style="animation-delay:${i * 0.12}s"><span class="p-res-place">${i + 1}</span>${avatar(r.name)}
          <span class="n">${esc(r.name)}${r.playerId === s.me?.id ? ` <span class="muted">(${esc(t('you'))})</span>` : ''}</span>${titleTag(r.title)}<span class="pts">+${r.gained}</span></div>`).join('')}
        ${s.phase === 'roundEnd' && s.settings.swaps ? `<p class="muted" style="font-size:12.5px;margin:10px 0 0">${esc(t('p_swapNext'))}</p>` : ''}</div>`;
    }
    if (panel.dataset.k !== k) { panel.dataset.k = k; panel.innerHTML = html; }
  }

  // Tapping a card: following a pair (or more), picks as many cards of that rank at once.
  function tapCard(c) {
    const s = state();
    if (!s.me) return;
    if (giving()) {
      const n = s.me.swap.count;
      ui.sel = ui.sel.includes(c) ? ui.sel.filter((x) => x !== c) : [...ui.sel, c].slice(-n);
    } else if (s.phase === 'playing') {
      if (ui.sel.includes(c)) ui.sel = ui.sel.filter((x) => x !== c);
      else {
        const same = s.me.hand.filter((x) => rankOf(x) === rankOf(c));
        const cuts = s.pile && valueOf(c) === TOP && s.pile.value !== TOP;
        const need = s.turn === s.me.id && s.pile ? (cuts ? cutCount(s.pile.count) : s.pile.count) : 0;
        if (ui.sel.length && rankOf(ui.sel[0]) !== rankOf(c)) ui.sel = [];
        if (need && ui.sel.length === 0) ui.sel = [c, ...same.filter((x) => x !== c)].slice(0, need);
        else if (need && ui.sel.length >= need) ui.sel = [...ui.sel.slice(1), c];
        else ui.sel = [...ui.sel, c];
      }
    } else return;
    vibrate(8);
    audio.sfx('select');
    update();
  }

  function legal(cards) {
    const s = state();
    if (!cards.length || cards.length > 4 || !cards.every((c) => rankOf(c) === rankOf(cards[0]))) return false;
    if (!s.pile) return true;
    const v = valueOf(cards[0]);
    if (v === TOP && s.pile.value !== TOP && cards.length === cutCount(s.pile.count)) return true;
    return cards.length === s.pile.count && (v > s.pile.value || (s.settings.equalSkip && v === s.pile.value));
  }
  // A card can be part of a legal play right now (when following).
  function playable(c) {
    const s = state();
    if (!myTurn() || !s.pile) return true;
    const v = valueOf(c);
    const n = s.me.hand.filter((x) => rankOf(x) === rankOf(c)).length;
    if (v === TOP && s.pile.value !== TOP && n >= cutCount(s.pile.count)) return true;
    return n >= s.pile.count && (v > s.pile.value || (s.settings.equalSkip && v === s.pile.value));
  }

  function layoutHand() {
    const hand = $('#hand', el);
    const cards = hand.children.length;
    if (!cards) return;
    const w = hand.firstElementChild.offsetWidth || 80; // (not the box: the deal animation scales it)
    const avail = hand.clientWidth - 24;
    const step = cards > 1 ? Math.min(w * 0.72, (avail - w) / (cards - 1)) : 0;
    hand.style.setProperty('--ov', `${Math.min(0, step - w).toFixed(1)}px`);
  }
  addEventListener('resize', layoutHand);

  function updateHand() {
    const s = state();
    const hand = $('#hand', el);
    const area = $('#handArea', el);
    if (!s.me || WATCH) { area.classList.add('hidden'); return; }
    const showHand = (s.phase === 'playing' || s.phase === 'swapping') && s.me.hand.length > 0;
    hand.classList.toggle('hidden', !showHand);
    ui.sel = ui.sel.filter((c) => s.me.hand.includes(c));
    const received = s.phase === 'swapping' && s.me.swap?.role === 'high' ? s.me.swap.taken : [];
    const gotBack = s.phase !== 'roundEnd' && s.me.swap?.role === 'low' && s.me.swap.given ? s.me.swap.given : [];
    const k = `${s.me.hand.join(',')}`;
    if (hand.dataset.k !== k) {
      hand.dataset.k = k;
      hand.innerHTML = s.me.hand.map((c, i) => playingCard(c, `deal ${received.includes(c) || gotBack.includes(c) ? 'new' : ''}`).replace('class="pc', `style="--d:${i}" class="pc`)).join('');
      hand.querySelectorAll('.pc').forEach((n) => { n.onclick = () => tapCard(n.dataset.card); });
      requestAnimationFrame(layoutHand);
    }
    hand.querySelectorAll('.pc').forEach((n) => {
      n.classList.toggle('selected', ui.sel.includes(n.dataset.card));
      n.classList.toggle('dim', s.phase === 'playing' && myTurn() && !playable(n.dataset.card));
    });

    const actions = $('#actions', el);
    const hint = $('#hint', el);
    let aHtml = '';
    let aKey = 'none';
    let hintText = '';
    if (s.phase === 'playing' && s.me.hand.length) {
      const ok = myTurn() && legal(ui.sel);
      aKey = `play:${myTurn()}:${ok}:${ui.sel.length}:${!!s.pile}`;
      aHtml = myTurn()
        ? `${s.pile ? `<button class="btn" data-pass style="flex:.6">${esc(t('p_pass'))}</button>` : ''}
           <button class="btn ${ok ? 'accent' : 'primary'}" data-play ${ok ? '' : 'disabled'}>${esc(t('play'))}${ui.sel.length ? ` · ${ui.sel.length}` : ''}</button>`
        : '';
      hintText = myTurn() ? (s.pile ? t('p_hintFollow', s.pile.count) : t('p_hintLead')) : t('p_cardsLeft', s.me.hand.length);
    } else if (s.phase === 'playing') {
      hintText = t('p_youreOut');
    } else if (giving()) {
      const n = s.me.swap.count;
      aKey = `give:${ui.sel.length}`;
      aHtml = `<button class="btn ${ui.sel.length === n ? 'accent' : 'primary'}" data-give ${ui.sel.length === n ? '' : 'disabled'}>${esc(t('p_give', ui.sel.length, n))}</button>`;
      hintText = t('p_giveHint', n);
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
        ${isHost ? `<button class="btn primary" data-next style="min-width:200px" ${nextOk ? '' : 'disabled'}>${esc(t('nextRound'))}</button>` : `<small class="muted">${esc(t('p_nextSoon'))}</small>`}</div>`;
    }
    if (hint.textContent !== hintText) hint.textContent = hintText;
    if (actions.dataset.k !== aKey) {
      actions.dataset.k = aKey;
      actions.innerHTML = aHtml;
      $('[data-play]', actions)?.addEventListener('click', play);
      $('[data-pass]', actions)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; ui.sel = []; await act('pres:pass'); });
      $('[data-give]', actions)?.addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        const res = await act('pres:give', { cards: ui.sel });
        if (res.ok) { ui.sel = []; audio.sfx('play'); }
      });
      $('[data-next]', actions)?.addEventListener('click', (e) => { e.currentTarget.disabled = true; act('game:next'); });
    }
    area.classList.toggle('hidden', !showHand && !aHtml && !hintText);
  }

  async function play() {
    const cards = [...ui.sel];
    cards.forEach((c) => $(`#hand [data-card="${c}"]`, el)?.classList.add('fly'));
    vibrate([20, 30, 20]);
    const res = await act('pres:play', { cards });
    if (res.ok) ui.sel = [];
    else cards.forEach((c) => $(`#hand [data-card="${c}"]`, el)?.classList.remove('fly'));
    update();
  }

  function updateTop() {
    const s = state();
    $('#round', el).innerHTML = `${esc(t('round'))} ${s.round} / ${s.settings.rounds}<small>${esc(t('p_gameName'))}</small>`;
    const mine = s.players.find((p) => p.id === s.me?.id);
    const pill = $('#scores', el);
    const html = mine ? `${avatar(mine.name)}${mine.score} ${esc(t('p_pts'))}` : `🏆 ${esc(t('scores'))}`;
    if (pill.innerHTML !== html) pill.innerHTML = html;
  }

  function update() {
    const s = state();
    if (!s) return;
    const pk = `${s.phase}:${s.round}`;
    if (pk !== ui.phaseKey) { ui.phaseKey = pk; ui.sel = []; }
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
