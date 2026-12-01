// Slideshow ("attract mode") for a TV: fake players play quick rounds with real cards, with music.
// Opens on a setup screen; "Start the show" runs it. A TV link (?go=1&lang=…&packs=…&style=…&speed=…
// &rounds=…&mute=1) skips the setup and starts straight away (one click to allow sound).
import { t, getLang, setLang } from './i18n.js';
import * as audio from './audio.js';
import { burst } from './confetti.js';
import { $, esc, h, avatar, nameHue, ICONS, cardHTML, backHTML, setBlackAnswers, keyed, createSub, updateSub, toast } from './ui.js';

const params = new URLSearchParams(location.search);
const SETUP_KEY = 'cae.slideshow.setup';
const SPEEDS = { fast: 0.55, normal: 0.8, slow: 1.2 };
const saved = (() => { try { return JSON.parse(localStorage.getItem(SETUP_KEY)) || {}; } catch { return {}; } })();
// Settings: the link's options win, then this browser's last setup, then defaults.
const cfg = {
  lang: ['en', 'fr'].includes(params.get('lang')) ? params.get('lang') : saved.lang || getLang(),
  packs: params.get('packs') ? params.get('packs').split(',').filter(Boolean) : saved.packs || null,
  style: params.get('style') || saved.style || 'shuffle',
  speed: SPEEDS[params.get('speed')] ? params.get('speed') : saved.speed || 'normal',
  rounds: Math.min(10, Math.max(2, Number(params.get('rounds') || saved.rounds || 4))),
  mute: params.has('mute') ? params.get('mute') === '1' : !!saved.mute,
};
setLang(cfg.lang, false); // this page only; never changes the game's language

let SPEED = SPEEDS[cfg.speed];
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.round(ms * SPEED)));
const rand = (n) => Math.floor(Math.random() * n);
const pickOne = (arr) => arr[rand(arr.length)];
const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const STYLE_KEYS = Object.keys(audio.STYLES);
let styleIdx = rand(STYLE_KEYS.length);
const nextStyle = () => (audio.STYLES[cfg.style] ? cfg.style : STYLE_KEYS[styleIdx++ % STYLE_KEYS.length]);
const styleName = (k) => t(`style_${k}`);
const NAMES = {
  fr: ['Maxime', 'Catherine', 'Ti-Guy', 'Julie', 'Mononc\' Serge', 'Sophie', 'Gab', 'Marie-Ève', 'Jacynthe', 'Steve'],
  en: ['Maya', 'Sam', 'Jordan', 'Alex', 'Riley', 'Chris', 'Taylor', 'Morgan', 'Jamie', 'Casey'],
};
const DEFAULT_PACKS = { fr: ['fr-base', 'fr-quebec'], en: ['en-base'] };

addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'f' || e.target.closest?.('input, textarea')) return;
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
});

// ---------- setup screen ----------
function tvLink() {
  const q = new URLSearchParams({ go: '1', lang: cfg.lang, packs: cfg.packs.join(','), style: cfg.style, speed: cfg.speed, rounds: cfg.rounds });
  if (cfg.mute) q.set('mute', '1');
  return `${location.origin}${location.pathname}?${q}`;
}

async function setup() {
  let packs = [];
  try { packs = await (await fetch('/api/packs')).json(); } catch { /* shown as "no packs" below */ }
  const draw = () => {
    setLang(cfg.lang, false);
    document.title = `${t('ssTitle')} · ${t('appName')}`;
    const mine = packs.filter((p) => p.lang === cfg.lang && (p.white > 0 || p.black > 0));
    if (!cfg.packs || !cfg.packs.some((id) => mine.some((p) => p.id === id))) cfg.packs = DEFAULT_PACKS[cfg.lang].filter((id) => mine.some((p) => p.id === id));
    const seg = (name, opts, cur) => `<div class="segmented" data-seg="${name}">${opts.map(([v, label]) => `<button type="button" data-v="${v}" class="${v === String(cur) ? 'on' : ''}">${esc(label)}</button>`).join('')}</div>`;
    $('#app').innerHTML = `<div class="screen ss-setup">
      <div class="ss-head">
        <h1 class="logo">${esc(t('ssTitle'))}</h1>
        <p class="muted">${esc(t('ssDesc'))}</p>
      </div>
      <div class="panel stack">
        <div class="setting" style="display:block"><div class="s-label"><b>${esc(t('ssLanguage'))}</b></div>
          ${seg('lang', [['en', 'English'], ['fr', 'Français']], cfg.lang)}</div>
        <div class="setting" style="display:block"><div class="s-label"><b>${esc(t('packs'))}</b><small>${esc(t('ssPacksDesc'))}</small></div>
          <div class="pack-list">${mine.map((p) => `<button type="button" class="pack ${cfg.packs.includes(p.id) ? 'on' : ''}" data-pack="${p.id}">
            <b>${esc(p.name)}</b><small>${esc(t('cardsCount', p.black, p.white))}</small></button>`).join('') || `<p class="muted">${esc(t('ssNoPacks'))}</p>`}</div></div>
        <div class="setting"><div class="s-label"><b>${esc(t('music'))}</b></div>
          <select class="select" id="style"><option value="shuffle">${esc(t('ssShuffle'))}</option>${STYLE_KEYS.map((k) => `<option value="${k}">${esc(styleName(k))}</option>`).join('')}</select></div>
        <div class="setting"><div class="s-label"><b>${esc(t('ssSound'))}</b></div>
          <label class="switch"><input type="checkbox" id="sound" ${cfg.mute ? '' : 'checked'}><span></span></label></div>
        <div class="setting" style="display:block"><div class="s-label"><b>${esc(t('ssSpeed'))}</b></div>
          ${seg('speed', [['fast', t('fast')], ['normal', t('normal')], ['slow', t('slow')]], cfg.speed)}</div>
        <div class="setting"><div class="s-label"><b>${esc(t('ssRounds'))}</b><small>${esc(t('ssRoundsDesc'))}</small></div>
          <div class="stepper"><button type="button" data-step="-1">−</button><span id="rounds">${cfg.rounds}</span><button type="button" data-step="1">+</button></div></div>
      </div>
      <button class="btn accent block ss-go" id="go" ${cfg.packs.length ? '' : 'disabled'}>${esc(t('ssStart'))}</button>
      <button class="btn block" id="copy" ${cfg.packs.length ? '' : 'disabled'}>${esc(t('ssCopy'))}</button>
      <p class="fineprint">${esc(t('ssCopyDesc'))}</p>
    </div>`;
    const app = $('#app');
    $('#style', app).value = audio.STYLES[cfg.style] ? cfg.style : 'shuffle';
    app.querySelectorAll('[data-seg]').forEach((s) => s.querySelectorAll('[data-v]').forEach((b) => {
      b.onclick = () => {
        cfg[s.dataset.seg] = b.dataset.v;
        if (s.dataset.seg === 'lang') { cfg.packs = null; draw(); return; }
        s.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x === b));
      };
    }));
    app.querySelectorAll('[data-pack]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.pack;
        cfg.packs = cfg.packs.includes(id) ? cfg.packs.filter((x) => x !== id) : [...cfg.packs, id];
        b.classList.toggle('on', cfg.packs.includes(id));
        $('#go', app).disabled = $('#copy', app).disabled = !cfg.packs.length;
      };
    });
    $('#style', app).onchange = (e) => { cfg.style = e.target.value; };
    $('#sound', app).onchange = (e) => { cfg.mute = !e.target.checked; };
    app.querySelectorAll('[data-step]').forEach((b) => {
      b.onclick = () => { cfg.rounds = Math.min(10, Math.max(2, cfg.rounds + Number(b.dataset.step))); $('#rounds', app).textContent = cfg.rounds; };
    });
    $('#copy', app).onclick = async () => {
      const url = tvLink();
      try { await navigator.clipboard.writeText(url); toast(t('ssCopied')); } catch { prompt(t('ssCopy'), url); }
    };
    $('#go', app).onclick = () => {
      try { localStorage.setItem(SETUP_KEY, JSON.stringify(cfg)); } catch { /* private mode */ }
      start(true); // this click counts as the user gesture that allows sound
    };
  };
  draw();
}

// ---------- the show ----------
let el;
let NAME_POOL = NAMES.en;
let ROUNDS_PER_GAME = 4;

function buildStage(needsClick) {
  setLang(cfg.lang, false);
  document.title = `${t('ssTitle')} · ${t('appName')}`;
  NAME_POOL = NAMES[cfg.lang] || NAMES.en;
  ROUNDS_PER_GAME = cfg.rounds;
  SPEED = SPEEDS[cfg.speed] || SPEEDS.normal;
  const words = t('appName').split(' ');
  el = h(`<div class="stream slideshow">
    ${needsClick ? `<div class="stream-start" id="start">
      <div class="stream-start-inner">
        <h1 class="logo">${esc(words.slice(0, 2).join(' '))}<br>${esc(words.slice(2).join(' '))}</h1>
        <button class="btn accent">${esc(t('startShow'))}</button>
        <p class="muted">${esc(t('startShowDesc'))}</p>
      </div>
    </div>` : ''}
    <header class="st-head">
      <div class="st-brand"><span class="st-logo"><i></i><i></i></span>${esc(t('appName'))}</div>
      <div class="st-music" id="np"></div>
      <div class="st-round" id="round"></div>
      <div class="st-join"><small>${esc(t('joinOnPhone'))}</small><b>${esc(location.host)}</b></div>
    </header>
    <main class="st-main" id="main"></main>
    <aside class="st-side"><h3>${esc(t('scores'))}</h3><div class="st-box st-board-box"><div id="board" class="st-board st-fit"></div></div></aside>
    <footer class="st-foot">${esc(t('musicCredit'))} ${esc(t('license'))}</footer>
    <div class="st-splash" id="splash"></div>
  </div>`);
  $('#app').replaceChildren(el);
  // Same autoscaling as the TV screen: refit whenever the stage changes or the window resizes.
  new ResizeObserver(fitSoon).observe(el);
  new MutationObserver(fitSoon).observe($('#main', el), { childList: true, subtree: true });
  new MutationObserver(fitSoon).observe($('#board', el), { childList: true, subtree: true });
  document.fonts?.ready.then(fitSoon);
  const startEl = $('#start', el);
  if (startEl) startEl.onclick = () => { audio.unlock(); startEl.classList.add('gone'); setTimeout(() => startEl.remove(), 600); };
}

function nowPlaying() {
  const np = el && $('#np', el);
  if (!np) return;
  const playing = audio.nowPlaying();
  const text = cfg.mute ? '' : `♪ ${styleName(playing?.style || audio.getRoomStyle())}${playing ? ` · ${playing.title}` : ''}`;
  if (np.textContent !== text) { np.textContent = text; np.classList.remove('pop'); void np.offsetWidth; np.classList.add('pop'); }
  np.classList.toggle('muted', !playing);
}

let splashTimer = null;
function splash(html, ms) {
  const s = $('#splash', el);
  s.innerHTML = `<div class="st-splash-inner">${html}</div>`;
  s.classList.remove('show'); void s.offsetWidth; s.classList.add('show');
  clearTimeout(splashTimer);
  splashTimer = setTimeout(() => s.classList.remove('show'), ms * SPEED);
}
const czarAvatar = (name, big = false) => `<span class="st-czar-av ${big ? 'big' : ''}" style="--hue:${nameHue(name)}">${avatar(name)}<span class="crown">${ICONS.crown}</span></span>`;

// ---------- state ----------
let deck = { black: [], white: [] };
let bi = 0;
let wi = 0;
const nextBlack = () => deck.black[bi++ % deck.black.length];
const nextWhite = () => deck.white[wi++ % deck.white.length];
let players = [];
let round = 0;
const prevScores = new Map();

function board(czarId) {
  const list = [...players].sort((a, b) => b.score - a.score);
  keyed($('#board', el), list, (p) => p.id, (p) => h(`<div class="st-row">${avatar(p.name)}<span class="n">${esc(p.name)}</span><span class="st-state"></span><b class="pts"></b></div>`), (row, p) => {
    $('.pts', row).textContent = p.score;
    const before = prevScores.get(p.id);
    if (before !== undefined && p.score > before) { row.classList.remove('bump'); void row.offsetWidth; row.classList.add('bump'); }
    prevScores.set(p.id, p.score);
    const st = $('.st-state', row);
    const k = !czarId ? '' : p.id === czarId ? 'czar' : p.played ? 'done' : 'think';
    if (st.dataset.k !== k) {
      st.dataset.k = k;
      st.className = `st-state ${k}`;
      st.innerHTML = k === 'czar' ? ICONS.crown : k === 'done' ? '✓' : k === 'think' ? '<i></i><i></i><i></i>' : '';
    }
  });
}

// Seats: same look as the live TV screen; the fake players' "activity" drives the fans.
function seats(czar) {
  const row = $('#seats', el);
  if (!row) return;
  keyed(row, players, (p) => p.id, (p) => h(`<div class="seat">
      <div class="seat-fan">${[0, 1, 2, 3, 4].map((i) => `<i style="--i:${i}"></i>`).join('')}</div>
      <span class="seat-badge"></span>
      <div class="seat-who">${avatar(p.name)}<b>${esc(p.name)}</b></div>
      <small class="seat-state"></small>
    </div>`), (node, p) => {
    let k; let label;
    if (p.id === czar.id) { k = 'czar'; label = t('seatJudge'); }
    else if (p.played) { k = 'played'; label = t('seatPlayed'); }
    else if (p.act === 'swap') { k = 'picked swap'; label = t('seatSwapped'); }
    else if (p.picked) { k = 'picked'; label = t('seatPicked', p.picked); }
    else if (p.act === 'browse') { k = 'busy'; label = t('seatBrowsing'); }
    else { k = 'thinking'; label = t('seatThinking'); }
    if (p.act === 'swap' && node.dataset.swap !== String(p.swapAt)) { node.dataset.swap = p.swapAt; node.classList.remove('swap'); void node.offsetWidth; }
    node.className = `seat ${k} ${p.act === 'browse' ? 'busy' : ''}`;
    node.style.setProperty('--hue', nameHue(p.name));
    const n = k === 'played' || k === 'czar' ? 0 : p.picked || 0;
    const up = n === 1 ? [2] : n === 2 ? [1, 3] : n >= 3 ? [1, 2, 3] : [];
    node.querySelectorAll('.seat-fan i').forEach((c, i) => c.classList.toggle('up', up.includes(i)));
    $('.seat-state', node).textContent = label;
    const badge = $('.seat-badge', node);
    const bk = k === 'czar' ? 'czar' : k === 'played' ? 'played' : k === 'picked swap' ? 'swap' : '';
    if (badge.dataset.k !== bk || bk === 'swap') {
      badge.dataset.k = bk;
      badge.innerHTML = bk === 'czar' ? ICONS.crown : bk === 'played' ? '✓' : bk === 'swap' ? '⇄' : '';
    }
  });
}

function status(text, cls = '', quip = '') {
  const s = $('#ss', el);
  if (!s) return;
  s.innerHTML = `<div class="status ${cls}">${esc(text)}</div>${quip ? `<div class="quip">${esc(quip)}</div>` : ''}`;
}

// ---------- autoscaling (as on the TV screen, see fitBox and fitSubs in app.js) ----------
let currentPick = 1;
// Shrinks an area's content (.st-fit) until it fits its box, by setting --fs.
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
// The played cards: the largest card width (and number of columns) at which every one fits.
function fitSubs() {
  const subs = el && $('#subs', el);
  if (!subs) return;
  const n = Math.max(1, subs.children.length);
  const k = currentPick;
  const u = parseFloat(getComputedStyle(el).getPropertyValue('--u0')) || innerWidth / 100;
  const cs = getComputedStyle(subs);
  const W = subs.clientWidth;
  const H = subs.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const g = u * 1.6;
  const label = u * 1.4;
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
let fitQueued = false;
function fitSoon() {
  if (fitQueued || !el) return;
  fitQueued = true;
  requestAnimationFrame(() => {
    fitQueued = false;
    el.querySelectorAll('.st-box').forEach(fitBox);
    fitSubs();
  });
}

// ---------- one round ----------
async function playRound() {
  round += 1;
  const czar = players[(round - 1) % players.length];
  const others = players.filter((p) => p !== czar);
  players.forEach((p) => { p.played = false; p.picked = 0; p.act = ''; });
  const black = nextBlack();
  $('#round', el).textContent = `${t('roundOf', round)} · ${t('czar')}: ${czar.name}`;

  audio.setScene('playing', 0);
  splash(`<small>${esc(t('roundOf', round))}</small>${czarAvatar(czar.name, true)}<b>${esc(t('czarRound', czar.name))}</b>`, 1900);
  currentPick = black.pick || 1;
  $('#main', el).innerHTML = `<div class="st-play">
    <div class="st-box st-play-top-box"><div class="st-play-top st-fit">
      <div class="st-black" id="sb">${cardHTML({ type: 'black', text: black.text, pick: black.pick, cls: 'enter' })}</div>
      <div class="st-play-side">
        <div class="st-czar">${czarAvatar(czar.name)}<span><small>${esc(t('tvCzar'))}</small><b>${esc(czar.name)}</b></span></div>
        <div id="ss"></div><div class="pile st-pile" id="pile"></div>
      </div>
    </div></div>
    <div class="st-box st-seats-box"><div class="st-seats st-fit" id="seats"></div></div>
  </div>`;
  board(czar.id);
  seats(czar);
  status(t('playersChoosing', 0, others.length));
  audio.sfx('deal');
  await sleep(1700);

  // Everyone plays at their own pace: browse, pick (sometimes change their mind), then play.
  const submissions = [];
  const refresh = () => {
    seats(czar);
    board(czar.id);
    const waiting = others.filter((p) => !p.played);
    if (submissions.length && waiting.length && waiting.length <= 2) status(t('waitingOn', waiting.map((p) => p.name).join(' & ')), 'wait');
    else status(t('playersChoosing', submissions.length, others.length));
  };
  await Promise.all(others.map(async (p, idx) => {
    await sleep(200 + rand(900) + idx * 250);
    p.act = 'browse'; refresh();
    await sleep(900 + rand(1300));
    p.act = ''; p.picked = black.pick; refresh();
    audio.sfx('tap');
    if (Math.random() < 0.35) { await sleep(700); p.act = 'swap'; p.swapAt = Date.now(); refresh(); await sleep(1100); p.act = ''; refresh(); }
    await sleep(500 + rand(700));
    p.played = true; p.picked = 0;
    submissions.push({ id: `s${round}-${p.id}`, player: p, revealed: false, cards: null, texts: Array.from({ length: black.pick }, nextWhite) });
    keyed($('#pile', el), submissions.map((_, i) => i), (i) => i, (i) => {
      const c = h(backHTML());
      c.style.transform = `rotate(${((i * 37) % 25) - 12}deg) translate(${((i * 29) % 41) - 20}px, ${((i * 17) % 21) - 10}px)`;
      return c;
    });
    audio.sfx('deal');
    refresh();
  }));

  splash(`<b class="allin">${esc(t('allIn'))}</b>`, 1300);
  audio.sfx('submitDone');
  await sleep(1400);

  // Judging: the czar flips the cards one by one; each answer fills the black card.
  audio.setScene('judging', 0);
  const subs = shuffle(submissions);
  $('#main', el).innerHTML = `<div class="st-judge">
    <div class="st-box st-judge-side"><div class="st-fit">
      <div class="st-black small" id="sb">${cardHTML({ type: 'black', text: black.text, pick: black.pick })}</div>
      <div class="st-czar">${czarAvatar(czar.name)}<span><small>${esc(t('tvCzar'))}</small><b>${esc(czar.name)}</b></span></div>
    </div></div>
    <div class="st-judge-main">
      <div class="st-judge-status" id="ss"></div>
      <div class="submissions st-subs ${black.pick > 1 ? 'multi' : ''}" id="subs"></div>
    </div>
  </div>`;
  status(t('czarIsJudging', czar.name));
  const view = (s) => ({ id: s.id, revealed: s.revealed, cards: s.revealed ? s.texts.map((text) => ({ text })) : null, playerName: s.shown ? s.player.name : undefined });
  const draw = (opts) => keyed($('#subs', el), subs, (s) => s.id, (s) => createSub(view(s), black.pick), (n, s, i) => updateSub(n, view(s), i, opts));
  draw({ judging: true, focusId: null, winnerId: null });
  await sleep(900);
  for (const s of subs) {
    s.revealed = true;
    draw({ judging: true, focusId: s.id, winnerId: null, onFlip: () => audio.sfx('flip') });
    setBlackAnswers($('#sb', el), black, s.texts);
    await sleep(1500);
  }

  // Drumroll, then the winner.
  const win = pickOne(subs);
  status(t('andTheWinnerIs'), 'suspense');
  $('#subs', el).classList.add('suspense');
  audio.duck(4, 0.2);
  audio.sfx('drumroll', 1.8);
  await sleep(1900);
  subs.forEach((s) => { s.shown = true; });
  $('#subs', el).classList.remove('suspense');
  win.player.score += 1;
  setBlackAnswers($('#sb', el), black, win.texts);
  draw({ judging: false, focusId: null, winnerId: win.id });
  status(t('wins', win.player.name), 'czar', pickOne(t('quips')));
  audio.sfx('fanfare');
  burst(200);
  board(null);
  await sleep(4200);
}

// ---------- between games ----------
async function gameOver() {
  audio.setScene('gameover', 0);
  const sorted = [...players].sort((a, b) => b.score - a.score);
  $('#main', el).innerHTML = `<div class="st-box"><div class="st-over st-fit">
    <div class="podium">${[sorted[1], sorted[0], sorted[2]].map((p, i) => (p ? `<div class="step p${[2, 1, 3][i]}">${avatar(p.name)}<span class="name">${esc(p.name)}</span><div class="block">${p.score}</div></div>` : '')).join('')}</div>
    <p class="champion">${esc(t('champion', sorted[0].name))}</p>
  </div></div>`;
  $('#round', el).textContent = '';
  board(null);
  burst(320);
  audio.sfx('fanfare');
  await sleep(6500);
}

async function titleCard() {
  audio.setRoomStyle(nextStyle());
  audio.setScene('lobby', 0);
  $('#round', el).textContent = '';
  $('#main', el).innerHTML = `<div class="st-box"><div class="st-center st-fit">
    <h1 class="logo slideshow-logo">${esc(t('appName').split(' ').slice(0, 2).join(' '))}<br>${esc(t('appName').split(' ').slice(2).join(' '))}</h1>
    <p class="st-kicker" style="margin-top:3vh">${esc(t('joinOnPhone'))}</p>
    <div class="st-url">${esc(location.host)}</div>
  </div></div>`;
  await sleep(5000);
}

function newPlayers() {
  players = shuffle(NAME_POOL).slice(0, 5).map((name, i) => ({ id: `p${i}`, name, score: 0 }));
  prevScores.clear();
  round = 0;
  board(null);
}

async function loop() {
  for (;;) {
    newPlayers();
    await titleCard();
    for (let r = 0; r < ROUNDS_PER_GAME; r++) await playRound();
    await gameOver();
  }
}

// unlocked: the click that started the show already allowed sound (no "click to start" overlay).
async function start(unlocked) {
  audio.configure({ key: 'cae.slideshow.audio', screen: true });
  audio.save({ music: cfg.mute ? 'off' : 'on', sfx: !cfg.mute });
  if (unlocked) audio.unlock();
  buildStage(!unlocked);
  audio.onTrack(nowPlaying);
  audio.onChange(nowPlaying);
  try {
    const qs = new URLSearchParams({ lang: cfg.lang });
    if (cfg.packs?.length) qs.set('packs', cfg.packs.join(','));
    deck = await (await fetch(`/api/showcase?${qs}`)).json();
  } catch { /* keep the empty deck; handled below */ }
  if (!deck.black?.length || !deck.white?.length) {
    $('#main', el).innerHTML = `<div class="st-center"><p class="st-kicker">${esc(t('reconnecting'))}</p></div>`;
    setTimeout(() => location.reload(), 5000);
    return;
  }
  nowPlaying();
  loop();
}

// A TV link (?go=1) starts straight away; otherwise show the setup screen first.
if (params.get('go') === '1') start(false); else setup();
