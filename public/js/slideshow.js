// Slideshow ("attract mode") for a TV: fake players play quick rounds with real cards, with music.
// Options: ?lang=fr|en  ?packs=id,id  ?style=<music style>|shuffle  ?speed=fast|normal|slow  ?mute=1
import { t, getLang, setLang } from './i18n.js';
import * as audio from './audio.js';
import { burst } from './confetti.js';
import { $, esc, h, avatar, nameHue, ICONS, cardHTML, backHTML, setBlackAnswers, keyed, createSub, updateSub } from './ui.js';

const params = new URLSearchParams(location.search);
if (params.get('lang')) setLang(params.get('lang'), false); // this page only; don't change the game's language
const LANG = getLang();
const SPEED = { fast: 0.55, normal: 0.8, slow: 1.2 }[params.get('speed')] || 0.8;
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.round(ms * SPEED)));
const rand = (n) => Math.floor(Math.random() * n);
const pickOne = (arr) => arr[rand(arr.length)];
const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const STYLE_KEYS = Object.keys(audio.STYLES);
const styleParam = params.get('style');
let styleIdx = rand(STYLE_KEYS.length);
const nextStyle = () => (audio.STYLES[styleParam] ? styleParam : STYLE_KEYS[styleIdx++ % STYLE_KEYS.length]);
const styleName = (k) => t(`style_${k}`);

const NAMES = LANG === 'fr'
  ? ['Maxime', 'Catherine', 'Ti-Guy', 'Julie', 'Mononc\' Serge', 'Sophie', 'Gab', 'Marie-Ève', 'Jacynthe', 'Steve']
  : ['Maya', 'Sam', 'Jordan', 'Alex', 'Riley', 'Chris', 'Taylor', 'Morgan', 'Jamie', 'Casey'];
const ROUNDS_PER_GAME = 4;

audio.configure({ key: 'cae.slideshow.audio', screen: true, muted: params.get('mute') === '1' });

// ---------- page ----------
const words = t('appName').split(' ');
const el = h(`<div class="stream slideshow">
  <div class="stream-start" id="start">
    <div class="stream-start-inner">
      <h1 class="logo">${esc(words.slice(0, 2).join(' '))}<br>${esc(words.slice(2).join(' '))}</h1>
      <button class="btn accent">${esc(t('startShow'))}</button>
      <p class="muted">${esc(t('startShowDesc'))}</p>
    </div>
  </div>
  <header class="st-head">
    <div class="st-brand"><span class="st-logo"><i></i><i></i></span>${esc(t('appName'))}</div>
    <div class="st-music" id="np"></div>
    <div class="st-round" id="round"></div>
    <div class="st-join"><small>${esc(t('joinOnPhone'))}</small><b>${esc(location.host)}</b></div>
  </header>
  <main class="st-main" id="main"></main>
  <aside class="st-side"><h3>${esc(t('scores'))}</h3><div id="board" class="st-board"></div></aside>
  <footer class="st-foot">${esc(t('musicCredit'))} ${esc(t('license'))}</footer>
  <div class="st-splash" id="splash"></div>
</div>`);
$('#app').appendChild(el);
const startEl = $('#start', el);
startEl.onclick = () => { audio.unlock(); startEl.classList.add('gone'); setTimeout(() => startEl.remove(), 600); };
addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'f') return;
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
});

function nowPlaying() {
  const np = $('#np', el);
  const playing = audio.nowPlaying();
  const text = `♪ ${styleName(playing?.style || audio.getRoomStyle())}${playing ? ` · ${playing.title}` : ''}`;
  if (np.textContent !== text) { np.textContent = text; np.classList.remove('pop'); void np.offsetWidth; np.classList.add('pop'); }
  np.classList.toggle('muted', !playing);
}
audio.onTrack(nowPlaying);
audio.onChange(nowPlaying);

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
  $('#main', el).innerHTML = `<div class="st-play">
    <div class="st-play-top">
      <div class="st-black" id="sb">${cardHTML({ type: 'black', text: black.text, pick: black.pick, cls: 'enter' })}</div>
      <div class="st-play-side">
        <div class="st-czar">${czarAvatar(czar.name)}<span><small>${esc(t('tvCzar'))}</small><b>${esc(czar.name)}</b></span></div>
        <div id="ss"></div><div class="pile st-pile" id="pile"></div>
      </div>
    </div>
    <div class="st-seats" id="seats"></div>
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
    <div class="st-judge-top"><div class="st-black small" id="sb">${cardHTML({ type: 'black', text: black.text, pick: black.pick })}</div>
      <div class="st-judge-status"><div class="st-czar">${czarAvatar(czar.name)}<span><small>${esc(t('tvCzar'))}</small><b>${esc(czar.name)}</b></span></div><div id="ss"></div></div></div>
    <div class="submissions st-subs ${black.pick > 1 ? 'multi' : ''}" id="subs"></div>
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
  $('#main', el).innerHTML = `<div class="st-over">
    <div class="podium">${[sorted[1], sorted[0], sorted[2]].map((p, i) => (p ? `<div class="step p${[2, 1, 3][i]}">${avatar(p.name)}<span class="name">${esc(p.name)}</span><div class="block">${p.score}</div></div>` : '')).join('')}</div>
    <p class="champion">${esc(t('champion', sorted[0].name))}</p>
  </div>`;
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
  $('#main', el).innerHTML = `<div class="st-center">
    <h1 class="logo slideshow-logo">${esc(words.slice(0, 2).join(' '))}<br>${esc(words.slice(2).join(' '))}</h1>
    <p class="st-kicker" style="margin-top:3vh">${esc(t('joinOnPhone'))}</p>
    <div class="st-url">${esc(location.host)}</div>
  </div>`;
  await sleep(5000);
}

function newPlayers() {
  players = shuffle(NAMES).slice(0, 5).map((name, i) => ({ id: `p${i}`, name, score: 0 }));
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

(async () => {
  try {
    const qs = new URLSearchParams({ lang: LANG });
    if (params.get('packs')) qs.set('packs', params.get('packs'));
    deck = await (await fetch(`/api/showcase?${qs}`)).json();
  } catch { /* keep the empty deck; the loop below waits for cards */ }
  if (!deck.black?.length || !deck.white?.length) {
    $('#main', el).innerHTML = `<div class="st-center"><p class="st-kicker">${esc(t('reconnecting'))}</p></div>`;
    setTimeout(() => location.reload(), 5000);
    return;
  }
  nowPlaying();
  loop();
})();
