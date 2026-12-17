// Player profiles (/players.html): everyone who played since the round history began (server/history.js,
// GET /api/players), with a points system worked out here from those rounds, oldest first:
//  - Rating: Elo-style. Everyone starts at 1000. In each judged round the winner "beats" every other player
//    in it: for each loser, K/(n-1) × (1 − expected) points move from the loser to the winner, so beating
//    higher-rated players pays more. Rounds won on a timeout (random pick) don't move ratings.
//  - XP and levels: points for playing, winning, writing blank cards, judging and winning games; XP never
//    goes down. Level L needs 50 × L × (L − 1) XP, with a title every few levels.
//  - Badges: milestones (first win, streaks, write-ins, night owl, underdog…), each with the date earned.
// Players are matched by name (case and spaces ignored); the spelling used most is shown.
// Other games (President, Last Card, Dominoes...) come from GET /api/players `games` (server/results.js):
// each finished game gives XP (table, +game for a win), counts toward games played/won and veteran,
// and has its own numbers per game (played, wins, places, scores, streaks). The rating stays CAH only.
// ?p=<name> opens a profile, ?tab=<board|race|timeline> picks the tab, ?game=<all|cah|kind> the board's game.
import { t, getLang, setLang } from './i18n.js';
import { $, esc, h, ICONS, avatar, cardHTML, blackHTML, sheet } from './ui.js';

const RANDO = 'Rando Cardrissian';
const START = 1000;
const K = 32;
const MIN_RANKED = 5; // rounds played before a player gets a rank
const GAME_GAP = 3 * 3600e3; // older rounds without a game number: a new game after this long, or when the round number restarts
const XP = { play: 10, win: 40, write: 15, writeWin: 25, judge: 5, game: 100, table: 30 }; // table = a finished game of anything but CAH
const TITLES = [[1, 'plT1'], [3, 'plT2'], [5, 'plT3'], [8, 'plT4'], [12, 'plT5'], [16, 'plT6'], [20, 'plT7'], [25, 'plT8']];
const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23']; // rating race, in this order
const BADGES = [
  ['firstWin', '🥇'], ['hatTrick', '🎩'], ['onFire', '🔥'], ['gameWin', '👑'], ['wins10', '🏅'], ['wins50', '🏆'], ['wins100', '💯'],
  ['poet', '✍️'], ['underdog', '🐶'], ['teacherPet', '🍎'], ['nightOwl', '🦉'], ['regular', '📅'], ['veteran', '🎖️'],
  ['marathon', '🏃'], ['judge', '⚖️'], ['humbled', '🤖'],
];
const BADGE_ICON = Object.fromEntries(BADGES);

const params = new URLSearchParams(location.search);
const ui = {
  p: params.get('p') || null,
  tab: ['board', 'race', 'timeline'].includes(params.get('tab')) ? params.get('tab') : 'board',
  game: params.get('game') || 'all',
  sort: 'rating',
  q: '',
  shown: 30,
  bestShown: 12,
};
let data = null;
let world = null;

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
const locale = () => (getLang() === 'fr' ? 'fr-CA' : 'en-CA');
const fmtDate = (ms, opts = { dateStyle: 'medium' }) => new Intl.DateTimeFormat(locale(), opts).format(new Date(ms));
const fmtDay = (ms) => fmtDate(ms, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtTime = (ms) => fmtDate(ms, { hour: 'numeric', minute: '2-digit' });
const fmtShort = (ms) => fmtDate(ms, { day: 'numeric', month: 'short' });
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pct = (w, p) => (p ? Math.round((w / p) * 100) : 0);
const filled = (b, ws) => blackHTML(b, ws).replace(/<span class="blank-line"><\/span>/g, '____');
const subName = (s) => (s.rando ? RANDO : s.name);
const keyOf = (name) => (name === RANDO ? '~rando' : norm(name));
const xpFor = (level) => 50 * level * (level - 1);
const levelOf = (xp) => { let l = 1; while (xpFor(l + 1) <= xp) l += 1; return l; };
const titleOf = (level) => t(TITLES.filter(([l]) => l <= level).at(-1)[1]);
const daysAgo = (ms) => Math.floor((Date.now() - ms) / 86400e3);
// A finished game's kind: its game id, or dominoes:<variant> for a dominoes way to play other than classic.
const kindOf = (g) => (g.game === 'dominoes' && g.variant && g.variant !== 'classic' ? `dominoes:${g.variant}` : g.game);
const GAME_ICONS = { cah: '🃏', president: '👑', gofish: '🐟', lastcard: '🌈', dominoes: '🁫', hearts: '♥️', cheat: '🤥' };
const kindIcon = (k) => GAME_ICONS[k.split(':')[0]] || '🎲';
function kindName(k) {
  const [id, v] = k.split(':');
  const name = id === 'cah' ? t('appName') : t(`game_${id}`);
  return v ? `${name} · ${t(`d_variant_${v}`)}` : name;
}
const allGames = (p) => p.games.size + p.tableGames;
const allWins = (p) => p.gameWins + p.tableWins;

// ---------- working out everything, round by round ----------
function compute(rounds, tableGames = []) {
  rounds = [...rounds].sort((a, b) => a.at - b.at);
  const players = new Map();
  const events = []; // the timeline: { at, kind, key, ... }
  const get = (name) => {
    const k = keyOf(name);
    let p = players.get(k);
    if (!p) {
      p = {
        key: k, name, rando: name === RANDO, first: 0, last: 0, rounds: 0, wins: 0, czar: 0, written: 0, writtenWins: 0,
        rating: START, peak: START, hist: [], xp: 0, level: 1, games: new Set(), gameWins: 0, days: new Map(),
        streak: 0, bestStreak: 0, streakGame: null, vs: new Map(), fans: new Map(), picks: new Map(), cards: new Map(),
        winRounds: [], playRounds: [], badges: new Map(), tables: new Map(), tableGames: 0, tableWins: 0,
      };
      players.set(k, p);
    }
    // Shown under the spelling used most often.
    p.spell ||= new Map();
    p.spell.set(name, (p.spell.get(name) || 0) + 1);
    if (p.spell.get(name) >= (p.spell.get(p.name) || 0)) p.name = name;
    return p;
  };
  const seen = (p, at, i) => {
    if (!p.first) { p.first = at; if (!p.rando) events.push({ at, kind: 'join', key: p.key, r: i }); }
    p.last = at;
  };
  const badge = (p, id, at, r) => {
    if (p.rando || p.badges.has(id)) return;
    p.badges.set(id, at);
    events.push({ at, kind: 'badge', key: p.key, id, r });
  };
  const addXp = (p, n, at) => {
    p.xp += n;
    const l = levelOf(p.xp);
    if (l > p.level) {
      p.level = l;
      if (!p.rando && TITLES.some(([x]) => x === l)) events.push({ at, kind: 'title', key: p.key, level: l });
    }
  };

  // Games: the game number when recorded, otherwise guessed from the room and the round numbers.
  const lastInRoom = new Map();
  let guess = 0;
  for (const r of rounds) {
    if (r.g) { r.gid = `g${r.g}`; continue; }
    const prev = lastInRoom.get(r.room);
    r.gid = prev && r.round > prev.round && r.at - prev.at < GAME_GAP ? prev.gid : `x${++guess}`;
    lastInRoom.set(r.room, r);
  }
  const lastOfGame = new Map();
  rounds.forEach((r, i) => lastOfGame.set(r.gid, i));
  const gameWins = new Map(); // gid -> Map(key -> wins)
  const gameRounds = new Map();
  const games = [];

  rounds.forEach((r, i) => {
    r.i = i;
    const subs = r.subs.map((s) => ({ s, p: get(subName(s)) }));
    const win = subs.find((x) => x.s.won);
    const czar = r.czar ? get(r.czar) : null;
    const dk = dayKey(r.at);
    if (!gameWins.has(r.gid)) gameWins.set(r.gid, new Map());
    gameRounds.set(r.gid, (gameRounds.get(r.gid) || 0) + 1);

    for (const { s, p } of subs) {
      seen(p, r.at, i);
      p.rounds += 1;
      p.playRounds.push(i);
      p.games.add(r.gid);
      const d = p.days.get(dk) || { n: 0, wins: 0 };
      d.n += 1; if (s.won) d.wins += 1;
      p.days.set(dk, d);
      for (const w of s.w) {
        const c = p.cards.get(norm(w)) || { text: w, n: 0, wins: 0 };
        c.n += 1; if (s.won) c.wins += 1;
        p.cards.set(norm(w), c);
      }
      addXp(p, XP.play + (s.written ? XP.write : 0), r.at);
      if (s.written) p.written += 1;
      if (p.days.size >= 5) badge(p, 'regular', r.at, i);
      if (p.games.size >= 10) badge(p, 'veteran', r.at, i);
      if (d.n >= 50) badge(p, 'marathon', r.at, i);
      if (!s.won) {
        p.streak = 0;
        if (win?.s.rando) badge(p, 'humbled', r.at, i);
      }
      // Judges: how often each one picked this player.
      if (czar && czar !== p) {
        const f = p.fans.get(czar.key) || { seen: 0, picked: 0 };
        f.seen += 1; if (s.won) f.picked += 1;
        p.fans.set(czar.key, f);
        if (f.picked >= 5) badge(p, 'teacherPet', r.at, i);
      }
    }
    // Head to head: every pair of players in the round.
    for (const a of subs) {
      for (const b of subs) {
        if (a === b) continue;
        const v = a.p.vs.get(b.p.key) || { n: 0, mine: 0, theirs: 0 };
        v.n += 1;
        if (a.s.won) v.mine += 1;
        if (b.s.won) v.theirs += 1;
        a.p.vs.set(b.p.key, v);
      }
    }
    if (czar) {
      czar.czar += 1;
      seen(czar, r.at, i);
      addXp(czar, XP.judge, r.at);
      if (czar.czar >= 25) badge(czar, 'judge', r.at, i);
      if (win) czar.picks.set(win.p.key, (czar.picks.get(win.p.key) || 0) + 1);
    }

    if (win) {
      const p = win.p;
      // Underdog: the lowest rating among 4 or more players, and 50+ behind the best of them.
      const others = subs.filter((x) => x !== win);
      if (subs.length >= 4 && others.every((x) => x.p.rating > p.rating) && Math.max(...others.map((x) => x.p.rating)) - p.rating >= 50) badge(p, 'underdog', r.at, i);
      p.wins += 1;
      p.winRounds.push(i);
      if (p.streakGame !== r.gid) p.streak = 0;
      p.streak += 1;
      p.streakGame = r.gid;
      p.bestStreak = Math.max(p.bestStreak, p.streak);
      addXp(p, XP.win + (win.s.written ? XP.writeWin : 0), r.at);
      if (win.s.written) { p.writtenWins += 1; badge(p, 'poet', r.at, i); }
      if (p.wins === 1) { badge(p, 'firstWin', r.at, i); }
      if (p.wins >= 10) badge(p, 'wins10', r.at, i);
      if (p.wins >= 50) badge(p, 'wins50', r.at, i);
      if (p.wins >= 100) badge(p, 'wins100', r.at, i);
      if (p.streak >= 3) badge(p, 'hatTrick', r.at, i);
      if (p.streak >= 5) badge(p, 'onFire', r.at, i);
      if (new Date(r.at).getHours() < 5) badge(p, 'nightOwl', r.at, i);
      const gw = gameWins.get(r.gid);
      gw.set(p.key, (gw.get(p.key) || 0) + 1);

      // Rating: the winner beats everyone else in the round.
      if (!r.timedOut && subs.length >= 2) {
        let gain = 0;
        for (const l of others) {
          const exp = 1 / (1 + 10 ** ((l.p.rating - p.rating) / 400));
          const d = (K / others.length) * (1 - exp);
          l.p.rating -= d;
          gain += d;
        }
        p.rating += gain;
      }
    }
    for (const { p } of subs) {
      p.peak = Math.max(p.peak, p.rating);
      p.hist.push({ i, at: r.at, r: p.rating, won: !!(win && win.p === p) });
    }

    // The game's last round: its winner (the most round wins, 3 rounds or more).
    if (lastOfGame.get(r.gid) === i) {
      const gw = gameWins.get(r.gid);
      const n = gameRounds.get(r.gid);
      const best = Math.max(0, ...gw.values());
      const champs = [...gw.entries()].filter(([, w]) => w === best).map(([k]) => k);
      const g = { gid: r.gid, end: r.at, room: r.room, rounds: n, best, champs: n >= 3 && best > 0 ? champs : [], scores: gw };
      games.push(g);
      for (const k of g.champs) {
        const p = players.get(k);
        p.gameWins += 1;
        addXp(p, XP.game, r.at);
        badge(p, 'gameWin', r.at, i);
        if (!p.rando) events.push({ at: r.at, kind: 'game', key: k, score: best, rounds: n, room: r.room, r: i });
      }
    }
  });

  // ---------- the other games (server/results.js), one finished game at a time ----------
  const kinds = new Map(); // kind -> { kind, n, last, wins: Map(key -> n) }
  for (const g of [...tableGames].sort((a, b) => a.at - b.at)) {
    const kind = kindOf(g);
    const kd = kinds.get(kind) || { kind, n: 0, last: 0, wins: new Map() };
    kd.n += 1; kd.last = g.at;
    kinds.set(kind, kd);
    const field = g.players.length;
    for (const row of g.players) {
      if (row.bot) continue;
      const p = get(row.name);
      if (!p.first) events.push({ at: g.at, kind: 'join', key: p.key });
      p.first = p.first ? Math.min(p.first, g.at) : g.at;
      p.last = Math.max(p.last, g.at);
      const st = p.tables.get(kind) || { kind, played: 0, wins: 0, places: 0, field: 0, best: 0, scores: 0, top: null, streak: 0, bestStreak: 0, last: 0, low: !!g.low };
      st.played += 1; st.places += row.place; st.field += field; st.scores += row.score; st.last = g.at;
      st.best = st.best ? Math.min(st.best, row.place) : row.place;
      if (st.top == null || (g.low ? row.score < st.top : row.score > st.top)) st.top = row.score;
      st.streak = row.won ? st.streak + 1 : 0;
      st.bestStreak = Math.max(st.bestStreak, st.streak);
      p.tables.set(kind, st);
      p.tableGames += 1;
      const dk = dayKey(g.at);
      if (!p.days.has(dk)) p.days.set(dk, { n: 0, wins: 0 });
      addXp(p, XP.table + (row.won ? XP.game : 0), g.at);
      if (row.won) {
        p.tableWins += 1;
        kd.wins.set(p.key, (kd.wins.get(p.key) || 0) + 1);
        badge(p, 'gameWin', g.at);
        events.push({ at: g.at, kind: 'tgame', key: p.key, game: kind, field });
      }
      if (p.days.size >= 5) badge(p, 'regular', g.at);
      if (p.games.size + p.tableGames >= 10) badge(p, 'veteran', g.at);
    }
  }

  const list = [...players.values()].filter((p) => p.rounds > 0 || p.tableGames > 0);
  const ranked = list.filter((p) => !p.rando && p.rounds >= MIN_RANKED).sort((a, b) => b.rating - a.rating);
  ranked.forEach((p, i) => { p.rank = i + 1; });
  // Trend: rating change over the player's last 10 rounds.
  for (const p of list) {
    const back = p.hist[Math.max(0, p.hist.length - 11)];
    p.trend = p.hist.length > 1 ? p.rating - (p.hist.length > 10 ? back.r : START) : 0;
  }
  const days = new Set(rounds.map((r) => dayKey(r.at)));
  for (const g of tableGames) days.add(dayKey(g.at));
  return { rounds, players, list, ranked, events: events.sort((a, b) => b.at - a.at), games, days, kinds, tableCount: tableGames.length };
}

// ---------- loading and navigation ----------
async function load() {
  try { data = await (await fetch('/api/players')).json(); } catch { data = { rounds: [] }; }
  world = compute(data.rounds || [], data.games || []);
  render();
}
function pickGame(k) {
  ui.game = k; ui.tab = 'board'; ui.shown = 30;
  const u = new URL(location.href);
  if (k === 'all') u.searchParams.delete('game'); else u.searchParams.set('game', k);
  u.searchParams.delete('tab');
  history.replaceState(null, '', u);
  render();
}
function go(p, tab) {
  ui.p = p;
  if (tab) ui.tab = tab;
  ui.bestShown = 12;
  const u = new URL(location.href);
  if (ui.p) u.searchParams.set('p', ui.p); else u.searchParams.delete('p');
  if (ui.tab !== 'board') u.searchParams.set('tab', ui.tab); else u.searchParams.delete('tab');
  history.pushState(null, '', u);
  render();
  scrollTo({ top: 0 });
}
addEventListener('popstate', () => {
  const q = new URLSearchParams(location.search);
  ui.p = q.get('p');
  ui.tab = q.get('tab') || 'board';
  render();
});

// ---------- small pieces ----------
const nameLink = (p) => `<span class="pl-name" data-p="${esc(p.name)}">${esc(p.name)}</span>`;
const who = (k) => world.players.get(k);
const ratingTxt = (r) => Math.round(r);
const trendTxt = (d) => (Math.round(d) > 0 ? `<span class="up">▲ ${Math.round(d)}</span>` : Math.round(d) < 0 ? `<span class="down">▼ ${-Math.round(d)}</span>` : '<span class="flat">–</span>');
function xpBar(p) {
  const lo = xpFor(p.level);
  const hi = xpFor(p.level + 1);
  return `<div class="pl-xp" data-tip="${esc(t('plXpTip', p.xp - lo, hi - lo, p.level + 1))}"><i style="width:${Math.round(((p.xp - lo) / (hi - lo)) * 100)}%"></i></div>`;
}
const badgeIcons = (p, max = 5) => {
  const got = BADGES.filter(([id]) => p.badges.has(id));
  return `<span class="pl-badges">${got.slice(0, max).map(([id, ico]) => `<i data-tip="${esc(t(`plB_${id}`))} · ${esc(fmtDate(p.badges.get(id)))}">${ico}</i>`).join('')}${got.length > max ? `<em>+${got.length - max}</em>` : ''}</span>`;
};

let tipEl;
function tips(root) {
  tipEl ||= $('#tip');
  root.addEventListener('pointermove', (e) => {
    if (e.target.closest('[data-chart]')) return; // charts place their own tooltip
    const el = e.target.closest('[data-tip]');
    if (!el) { tipEl.classList.remove('on'); return; }
    showTip(el.dataset.tip, e.clientX, e.clientY);
  });
  root.addEventListener('pointerleave', () => tipEl.classList.remove('on'));
}
function showTip(text, x, y, html = false) {
  if (html) tipEl.innerHTML = text; else tipEl.textContent = text;
  tipEl.classList.add('on');
  tipEl.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - tipEl.offsetWidth - 8))}px`;
  tipEl.style.top = `${y + 16}px`;
}

// ---------- page ----------
function render() {
  const p = ui.p && world ? world.players.get(keyOf(ui.p)) : null;
  document.title = `${p ? p.name : t('plTitle')} · ${t('appName')}`;
  const el = h(`<div class="pl">
    <header class="pl-top">
      ${p ? `<a class="back" href="/players.html" data-home>${ICONS.back}${esc(t('plTitle'))}</a>` : `<a class="back" href="/hub.html">${ICONS.back}${esc(t('hubTitle'))}</a>`}
      <h1>${p ? '' : '🎖️ '}${esc(p ? '' : t('plTitle'))}</h1>
      <span class="grow"></span>
      <button class="btn small" id="how">❓ ${esc(t('plHow'))}</button>
      <a class="btn small" href="/hall.html">🏆 ${esc(t('hallTitle'))}</a>
      <div class="lang-toggle" id="lang"><button data-lang="en">EN</button><button data-lang="fr">FR</button></div>
      ${p ? '' : `<p>${esc(t('plIntro'))}</p>`}
    </header>
    ${!world ? '<p class="pl-empty">…</p>' : p ? profileHTML(p) : ui.p ? `<p class="pl-empty">${esc(t('plUnknown', ui.p))}</p>` : homeHTML()}
  </div>`);
  el.querySelectorAll('[data-lang]').forEach((b) => {
    b.classList.toggle('on', b.dataset.lang === getLang());
    b.onclick = () => { setLang(b.dataset.lang); render(); };
  });
  $('#how', el).onclick = howSheet;
  $('[data-home]', el)?.addEventListener('click', (e) => { e.preventDefault(); go(null); });
  if (world) bind(el, p);
  tips(el);
  $('#app').replaceChildren(el);
  if (world) mountCharts(el, p);
}

function bind(el, p) {
  el.addEventListener('click', (e) => {
    const n = e.target.closest('[data-p]');
    if (n) { e.preventDefault(); go(n.dataset.p); return; }
    const r = e.target.closest('[data-round]');
    if (r) { openRound(Number(r.dataset.round)); return; }
    const gb = e.target.closest('[data-game]');
    if (gb) { pickGame(ui.game === gb.dataset.game ? 'all' : gb.dataset.game); return; }
    const tb = e.target.closest('[data-tab]');
    if (tb) { ui.tab = tb.dataset.tab; ui.shown = 30; go(null, ui.tab); }
  });
  const q = $('#q', el);
  q?.addEventListener('input', () => { ui.q = q.value; ui.shown = 30; $('#tab', el).innerHTML = tabHTML(); mountCharts(el, p); });
  el.addEventListener('change', (e) => {
    if (e.target.id === 'sort') { ui.sort = e.target.value; $('#tab', el).innerHTML = tabHTML(); }
    if (e.target.id === 'gamesel') pickGame(e.target.value);
  });
  el.addEventListener('click', (e) => {
    if (e.target.closest('#more')) { ui.shown += 30; $('#tab', el).innerHTML = tabHTML(); mountCharts(el, p); }
    if (e.target.closest('#moreBest')) { ui.bestShown += 12; render(); }
  });
}

// ---------- home: leaderboard, rating race, timeline ----------
function homeHTML() {
  const w = world;
  if (!w.rounds.length && !w.tableCount) return `<p class="pl-empty">${esc(t('plNone'))}</p>`;
  const humans = w.list.filter((p) => !p.rando);
  const podium = w.ranked.slice(0, 3);
  return `
    <section class="pl-tiles">
      <div class="pl-tile"><b>${humans.length}</b><span>${esc(t('plStatPlayers'))}</span></div>
      <div class="pl-tile"><b>${w.rounds.length}</b><span>${esc(t('plStatRounds'))}</span></div>
      <div class="pl-tile"><b>${w.games.filter((g) => g.rounds >= 3).length + w.tableCount}</b><span>${esc(t('plStatGames'))}</span></div>
      <div class="pl-tile"><b>${w.days.size}</b><span>${esc(t('plStatDays'))}</span></div>
    </section>
    ${podium.length ? `<section class="pl-podium">${podium.map((p, i) => `<article class="pod pod${i + 1}" data-p="${esc(p.name)}">
      <span class="medal">${['🥇', '🥈', '🥉'][i]}</span>
      ${avatar(p.name, 'avatar big')}
      <b>${esc(p.name)}</b>
      <span class="lvl">${esc(t('plLevelN', p.level))} · ${esc(titleOf(p.level))}</span>
      <span class="rt">${ratingTxt(p.rating)} <small>${esc(t('plRating'))}</small></span>
      ${badgeIcons(p, 6)}
    </article>`).join('')}</section>` : ''}
    ${gamesHTML()}
    <section>
      <div class="pl-tabs">
        ${['board', 'race', 'timeline'].map((k) => `<button class="chip ${ui.tab === k ? 'on' : ''}" data-tab="${k}">${esc(t(`plTab_${k}`))}</button>`).join('')}
        <span class="grow"></span>
        <input class="input" id="q" type="search" placeholder="${esc(t('plSearch'))}" value="${esc(ui.q)}">
      </div>
      <div id="tab">${tabHTML()}</div>
    </section>
    ${data.since ? `<p class="muted pl-foot">${esc(t('plSince', fmtDate(data.since)))}</p>` : ''}`;
}

function tabHTML() {
  if (ui.tab === 'race') return raceHTML();
  if (ui.tab === 'timeline') return timelineHTML();
  return boardHTML();
}

// Every game played, with its champion (most wins); a tap filters the leaderboard to it.
function gamesHTML() {
  const w = world;
  const cahGames = w.games.filter((g) => g.rounds >= 3);
  const champ = (wins) => { const top = [...wins.entries()].sort((a, b) => b[1] - a[1])[0]; return top ? `${esc(who(top[0])?.name || '?')} · ${top[1]}` : '–'; };
  const cahWins = new Map(); for (const g of cahGames) for (const k of g.champs) if (k !== '~rando') cahWins.set(k, (cahWins.get(k) || 0) + 1);
  const rows = [...(w.rounds.length ? [{ kind: 'cah', n: cahGames.length, last: w.rounds.at(-1).at, wins: cahWins }] : []), ...[...w.kinds.values()].sort((a, b) => b.n - a.n)];
  if (rows.length < 2 && !w.tableCount) return '';
  return `<section><h2>${esc(t('plGames'))}</h2><div class="pl-games">${rows.map((k) => `<button class="pl-game ${ui.game === k.kind ? 'on' : ''}" data-game="${esc(k.kind)}">
    <i>${kindIcon(k.kind)}</i><b>${esc(kindName(k.kind))}</b>
    <small>${esc(t('plGamesN', k.n))} · ${esc(fmtShort(k.last))}</small>
    <small>👑 ${champ(k.wins)}</small></button>`).join('')}</div></section>`;
}

function gameFilterHTML() {
  const opts = ['all', ...(world.rounds.length ? ['cah'] : []), ...world.kinds.keys()];
  if (opts.length < 3) return '';
  return `<select class="select" id="gamesel" aria-label="${esc(t('plGames'))}">${opts.map((k) => `<option value="${esc(k)}" ${ui.game === k ? 'selected' : ''}>${k === 'all' ? esc(t('plAllGames')) : `${kindIcon(k)} ${esc(kindName(k))}`}</option>`).join('')}</select>`;
}

// The leaderboard for one of the other games: played, wins, places, scores.
function tableBoardHTML(kind) {
  const match = (p) => !ui.q || norm(p.name).includes(norm(ui.q));
  const list = world.list.filter((p) => p.tables.has(kind) && match(p)).map((p) => ({ p, s: p.tables.get(kind) }))
    .sort((a, b) => b.s.wins - a.s.wins || pct(b.s.wins, b.s.played) - pct(a.s.wins, a.s.played) || a.s.places / a.s.played - b.s.places / b.s.played);
  const bar = `<div class="pl-bar"><span class="muted">${esc(t('plPlayersN', list.length))}</span><span class="grow"></span>${gameFilterHTML()}</div>`;
  if (!list.length) return `${bar}<p class="pl-empty">${esc(t('plNoMatch'))}</p>`;
  return `${bar}<table class="pl-table">
    <thead><tr><th class="num">#</th><th>${esc(t('plColPlayer'))}</th><th class="num">👑</th><th class="num">${esc(t('plColPlayed'))}</th><th class="num">${esc(t('plColRate'))}</th>
      <th class="num">${esc(t('plColPlace'))}</th><th class="num hide-sm">${esc(t(list[0].s.low ? 'plColLow' : 'plColTop'))}</th><th class="num hide-sm">${esc(t('plBestStreak'))}</th></tr></thead>
    <tbody>${list.slice(0, ui.shown).map(({ p, s }, i) => `<tr data-p="${esc(p.name)}">
      <td class="num rank">${i + 1}</td>
      <td><div class="who">${avatar(p.name)}<div><b>${esc(p.name)}</b><small>${esc(t('plLastPlayed', fmtShort(s.last)))}</small></div></div></td>
      <td class="num"><b>${s.wins}</b></td><td class="num">${s.played}</td><td class="num">${pct(s.wins, s.played)}%</td>
      <td class="num" data-tip="${esc(t('plPlaceTip', (s.field / s.played).toFixed(1)))}">${(s.places / s.played).toFixed(1)}</td>
      <td class="num hide-sm">${s.top ?? '–'}</td><td class="num hide-sm">${s.bestStreak}</td>
    </tr>`).join('')}</tbody></table>
    ${list.length > ui.shown ? `<div class="pl-more"><button class="btn small" id="more">${esc(t('hallMore'))} (${list.length - ui.shown})</button></div>` : ''}`;
}

function boardHTML() {
  if (ui.game !== 'all' && ui.game !== 'cah') return tableBoardHTML(ui.game);
  const match = (p) => !ui.q || norm(p.name).includes(norm(ui.q));
  const rate = (p) => (p.rounds >= MIN_RANKED ? p.wins / p.rounds : -1);
  const sorts = {
    rating: (a, b) => (b.rounds >= MIN_RANKED) - (a.rounds >= MIN_RANKED) || b.rating - a.rating,
    xp: (a, b) => b.xp - a.xp,
    wins: (a, b) => b.wins - a.wins || a.rounds - b.rounds,
    rate: (a, b) => rate(b) - rate(a) || b.rounds - a.rounds,
    games: (a, b) => allWins(b) - allWins(a) || allGames(b) - allGames(a) || b.wins - a.wins,
    rounds: (a, b) => b.rounds - a.rounds,
    badges: (a, b) => b.badges.size - a.badges.size || b.xp - a.xp,
    first: (a, b) => a.first - b.first,
  };
  const list = world.list.filter((p) => match(p) && (ui.game === 'all' || p.rounds > 0)).sort(sorts[ui.sort]);
  const opt = (k) => `<option value="${k}" ${ui.sort === k ? 'selected' : ''}>${esc(t(`plSort_${k}`))}</option>`;
  if (!list.length) return `<p class="pl-empty">${esc(t('plNoMatch'))}</p>`;
  return `<div class="pl-bar">
      <span class="muted">${esc(t('plPlayersN', list.length))}</span>
      <span class="grow"></span>
      ${gameFilterHTML()}
      <select class="select" id="sort" aria-label="${esc(t('plSort'))}">${Object.keys(sorts).map(opt).join('')}</select>
    </div>
    <table class="pl-table">
      <thead><tr><th class="num">#</th><th>${esc(t('plColPlayer'))}</th><th class="num">${esc(t('plRating'))}</th><th class="hide-sm">${esc(t('plColLevel'))}</th>
        <th class="num">${esc(t('plColWins'))}</th><th class="num hide-sm">${esc(t('plColRounds'))}</th><th class="num hide-sm">${esc(t('plColRate'))}</th><th class="num hide-sm" data-tip="${esc(t(ui.game === 'cah' ? 'plGamesWon' : 'plAllWonTip'))}">👑</th><th class="hide-sm">${esc(t('plColBadges'))}</th></tr></thead>
      <tbody>${list.slice(0, ui.shown).map((p) => `<tr data-p="${esc(p.name)}">
        <td class="num rank">${p.rank || (p.rando ? '🤖' : '<span class="zero" data-tip="' + esc(t('plProvisional', MIN_RANKED)) + '">–</span>')}</td>
        <td><div class="who">${avatar(p.name)}<div><b>${esc(p.name)}</b><small>${esc(t('plSeenSince', fmtDate(p.first)))}</small></div></div></td>
        <td class="num"><b>${ratingTxt(p.rating)}</b> <small class="trend" data-tip="${esc(t('plTrendTip'))}">${trendTxt(p.trend)}</small></td>
        <td class="hide-sm"><div class="lvlcell"><span>${esc(t('plLevelN', p.level))} · ${esc(titleOf(p.level))}</span>${xpBar(p)}</div></td>
        <td class="num">${p.wins}</td>
        <td class="num hide-sm">${p.rounds}</td>
        <td class="num hide-sm">${pct(p.wins, p.rounds)}%</td>
        <td class="num hide-sm">${(ui.game === 'cah' ? p.gameWins : allWins(p)) || '<span class="zero">0</span>'}</td>
        <td class="hide-sm">${badgeIcons(p, 4)}</td>
      </tr>`).join('')}</tbody>
    </table>
    ${list.length > ui.shown ? `<div class="pl-more"><button class="btn small" id="more">${esc(t('hallMore'))} (${list.length - ui.shown})</button></div>` : ''}`;
}

// The rating race: the top players' ratings over every round (one step per round they played).
function raceSeries() {
  let top = world.ranked.slice(0, COLORS.length);
  if (ui.q) top = world.list.filter((p) => norm(p.name).includes(norm(ui.q))).slice(0, COLORS.length);
  return top.map((p, i) => ({ p, color: COLORS[i], pts: p.hist }));
}
function raceHTML() {
  const series = raceSeries();
  if (!series.length) return `<p class="pl-empty">${esc(t('plRaceEmpty', MIN_RANKED))}</p>`;
  return `<div class="pl-chart">
    <h3>${esc(t('plRaceTitle'))}</h3><p class="sub">${esc(t('plRaceSub'))}</p>
    <div class="legend">${series.map((s) => `<span data-p="${esc(s.p.name)}"><i style="background:${s.color}"></i>${esc(s.p.name)} <b>${ratingTxt(s.p.rating)}</b></span>`).join('')}</div>
    <div class="line-chart" data-chart="race"></div>
  </div>`;
}

function timelineHTML() {
  const match = (e) => !ui.q || norm(who(e.key)?.name).includes(norm(ui.q));
  const list = world.events.filter(match);
  if (!list.length) return `<p class="pl-empty">${esc(t('plNoMatch'))}</p>`;
  const groups = [];
  for (const e of list.slice(0, ui.shown * 3)) {
    const k = dayKey(e.at);
    if (groups.at(-1)?.k !== k) groups.push({ k, at: e.at, events: [] });
    groups.at(-1).events.push(e);
  }
  const line = (e) => {
    const p = who(e.key);
    const n = nameLink(p);
    let ico; let txt;
    if (e.kind === 'join') { ico = '👋'; txt = t('plEvJoin', n); }
    else if (e.kind === 'badge') { ico = BADGE_ICON[e.id]; txt = t('plEvBadge', n, esc(t(`plB_${e.id}`))); }
    else if (e.kind === 'title') { ico = '⬆️'; txt = t('plEvTitle', n, e.level, esc(titleOf(e.level))); }
    else if (e.kind === 'tgame') { ico = kindIcon(e.game); txt = t('plEvTable', n, esc(kindName(e.game)), e.field); }
    else { ico = '👑'; txt = t('plEvGame', n, e.score, e.rounds); }
    return `<div class="ev ${e.kind}" ${e.r != null ? `data-round="${e.r}"` : ''}><i>${ico}</i><span>${txt}</span><time>${esc(fmtTime(e.at))}</time></div>`;
  };
  return `<div class="pl-timeline">${groups.map((g) => {
    const n = world.rounds.filter((r) => dayKey(r.at) === g.k).length;
    return `<div class="day"><h4>${esc(fmtDay(g.at))} <small>${esc(t('hallRoundsN', n))}</small></h4>${g.events.map(line).join('')}</div>`;
  }).join('')}</div>
  ${list.length > ui.shown * 3 ? `<div class="pl-more"><button class="btn small" id="more">${esc(t('hallMore'))}</button></div>` : ''}`;
}

// ---------- a profile ----------
function profileHTML(p) {
  const w = world;
  const vs = [...p.vs.entries()].map(([k, v]) => ({ o: who(k), ...v }));
  const fans = [...p.fans.entries()].map(([k, f]) => ({ o: who(k), ...f }));
  const picks = [...p.picks.entries()].map(([k, n]) => ({ o: who(k), n }));
  const nemesis = vs.filter((v) => v.theirs).sort((a, b) => b.theirs - a.theirs || a.mine - b.mine)[0];
  const victim = vs.filter((v) => v.mine).sort((a, b) => b.mine - a.mine || a.theirs - b.theirs)[0];
  const rival = vs.filter((v) => v.n >= 3 && !v.o.rando).sort((a, b) => Math.abs(a.mine - a.theirs) - Math.abs(b.mine - b.theirs) || b.n - a.n)[0];
  const fan = fans.filter((f) => f.picked).sort((a, b) => b.picked / b.seen - a.picked / a.seen || b.picked - a.picked)[0];
  const fav = picks.sort((a, b) => b.n - a.n)[0];
  const card = (ico, title, sub, o, extra = '') => `<article><header><i>${ico}</i><div><b>${esc(title)}</b><small>${esc(sub)}</small></div></header>
    <div class="opp">${avatar(o.name)}${nameLink(o)}${extra}</div></article>`;
  const rivals = [
    nemesis && card('😈', t('plNemesis'), t('plNemesisSub', nemesis.theirs, nemesis.n), nemesis.o),
    victim && card('🎯', t('plVictim'), t('plVictimSub', victim.mine, victim.n), victim.o),
    rival && card('⚔️', t('plRival'), t('plRivalSub', rival.mine, rival.theirs, rival.n), rival.o),
    fan && card('💘', t('plFan'), t('plFanSub', fan.picked, fan.seen), fan.o),
    fav && card('🙏', t('plFav'), t('plFavSub', fav.n, p.czar), fav.o),
  ].filter(Boolean);

  const best = [...p.winRounds].reverse().map((i) => w.rounds[i]);
  const cards = [...p.cards.values()].sort((a, b) => b.n - a.n || b.wins - a.wins).slice(0, 8);
  const maxC = Math.max(1, ...cards.map((c) => c.n));
  const recent = [...p.playRounds].reverse().slice(0, 8).map((i) => w.rounds[i]);
  const h2h = vs.sort((a, b) => b.n - a.n).slice(0, 12);
  const rankTxt = p.rank ? t('plRankOf', p.rank, w.ranked.length) : p.rando ? '🤖' : t('plProvisional', MIN_RANKED);

  return `
    <section class="pl-hero">
      ${avatar(p.name, 'avatar huge')}
      <div class="id">
        <h1>${esc(p.name)}</h1>
        <div class="lvl">${esc(t('plLevelN', p.level))} · <b>${esc(titleOf(p.level))}</b> <small>${esc(t('plXpN', p.xp))}</small></div>
        ${xpBar(p)}
        ${badgeIcons(p, 16)}
      </div>
      <div class="rating">
        <b>${ratingTxt(p.rating)}</b>
        <span>${esc(t('plRating'))} · ${trendTxt(p.trend)}</span>
        <small>${esc(rankTxt)}${p.peak > START ? ` · ${esc(t('plPeak', ratingTxt(p.peak)))}` : ''}</small>
      </div>
    </section>
    <section class="pl-tiles">
      <div class="pl-tile"><b>${esc(fmtShort(p.first))}</b><span>${esc(t('plFirstSeen', daysAgo(p.first)))}</span></div>
      <div class="pl-tile"><b>${p.rounds}</b><span>${esc(t('plStatRoundsPlayed'))}</span></div>
      <div class="pl-tile"><b>${p.wins}</b><span>${esc(t('plWinsRate', pct(p.wins, p.rounds)))}</span></div>
      <div class="pl-tile"><b>${allWins(p)} <small>/ ${allGames(p)}</small></b><span>${esc(t('plGamesWon'))}</span></div>
      <div class="pl-tile"><b>${p.bestStreak}</b><span>${esc(t('plBestStreak'))}</span></div>
      <div class="pl-tile"><b>${p.czar}</b><span>${esc(t('plJudged'))}</span></div>
      <div class="pl-tile"><b>${p.writtenWins} <small>/ ${p.written}</small></b><span>${esc(t('plWriteIns'))}</span></div>
      <div class="pl-tile"><b>${p.days.size}</b><span>${esc(t('plDaysPlayed', fmtShort(p.last)))}</span></div>
    </section>
    ${perGameHTML(p)}
    <section class="pl-charts">
      <div class="pl-chart"><h3>${esc(t('plChRating'))}</h3><p class="sub">${esc(t('plChRatingSub'))}</p><div class="line-chart" data-chart="me"></div></div>
      <div class="pl-chart"><h3>${esc(t('plChDays'))}</h3><p class="sub">${esc(t('plChDaysSub'))}</p>${daysHTML(p)}</div>
    </section>
    ${rivals.length ? `<section><h2>${esc(t('plRivals'))}</h2><div class="pl-hl">${rivals.join('')}</div></section>` : ''}
    ${best.length ? `<section><h2>${esc(t('plBest'))} <small>${esc(t('plBestSub', best.length))}</small></h2>
      <div class="pl-grid">${best.slice(0, ui.bestShown).map((r) => {
    const s = r.subs.find((x) => x.won);
    return `<div class="pl-win" data-round="${r.i}">${cardHTML({ type: 'black', text: r.b, answers: s.w, pick: r.pick })}
          <div class="cap"><span>${esc(fmtDate(r.at))}</span>${r.czar ? `<span>${esc(t('hallCzar', r.czar))}</span>` : ''}<span>${esc(t('plBeat', r.subs.length - 1))}</span>${s.written ? `<span class="tag">✍️ ${esc(t('hallWrittenTag'))}</span>` : ''}</div></div>`;
  }).join('')}</div>
      ${best.length > ui.bestShown ? `<div class="pl-more"><button class="btn small" id="moreBest">${esc(t('hallMore'))} (${best.length - ui.bestShown})</button></div>` : ''}</section>` : ''}
    <section class="pl-charts">
      ${cards.length ? `<div class="pl-chart"><h3>${esc(t('plFavCards'))}</h3><p class="sub">${esc(t('plFavCardsSub'))}</p><div class="hbars">${cards.map((c) => `<div class="hbar" data-tip="${esc(`${c.text} · ${t('hallTipCard', c.wins, c.n)}`)}">
        <span class="lbl">${esc(c.text)}</span><span class="track ghost"><span class="base" style="width:${(c.n / maxC) * 100}%"></span><span class="fill" style="width:${(c.wins / maxC) * 100}%"></span></span><span class="val">${c.wins} <small>/ ${c.n}</small></span></div>`).join('')}</div></div>` : ''}
      ${h2h.length ? `<div class="pl-chart"><h3>${esc(t('plH2H'))}</h3><p class="sub">${esc(t('plH2HSub'))}</p>
        <div class="h2h">${h2h.map((v) => `<div class="row" data-tip="${esc(t('plH2HTip', p.name, v.mine, v.o.name, v.theirs, v.n))}">
          <span class="lbl">${avatar(v.o.name)}${nameLink(v.o)}</span>
          <span class="duel"><i class="me" style="flex:${v.mine || 0.0001}"></i><i class="them" style="flex:${v.theirs || 0.0001}"></i><i class="none" style="flex:${Math.max(0.0001, v.n - v.mine - v.theirs)}"></i></span>
          <span class="val"><b class="me">${v.mine}</b> – <b>${v.theirs}</b> <small>/ ${v.n}</small></span></div>`).join('')}</div>
        <div class="h2h-key"><span><i class="me"></i>${esc(p.name)}</span><span><i class="them"></i>${esc(t('plThem'))}</span><span><i class="none"></i>${esc(t('plSomeoneElse'))}</span></div></div>` : ''}
    </section>
    <section><h2>${esc(t('plBadges'))} <small>${p.badges.size} / ${BADGES.length}</small></h2>
      <div class="pl-badgegrid">${BADGES.map(([id, ico]) => {
    const at = p.badges.get(id);
    return `<div class="${at ? 'got' : 'locked'}" ${at && badgeRound(p, id) != null ? `data-round="${badgeRound(p, id)}"` : ''}><i>${ico}</i><b>${esc(t(`plB_${id}`))}</b><small>${esc(at ? fmtDate(at) : t(`plBd_${id}`))}</small></div>`;
  }).join('')}</div></section>
    ${recent.length ? `<section><h2>${esc(t('plRecent'))} <a class="pl-link" href="/hall.html?pack=all&tab=rounds&who=${encodeURIComponent(p.name)}">${esc(t('plAllInHall'))} →</a></h2>
      <div class="pl-recent">${recent.map((r) => {
    const mine = r.subs.find((s) => keyOf(subName(s)) === p.key);
    const win = r.subs.find((s) => s.won);
    return `<div class="rr ${mine?.won ? 'won' : ''}" data-round="${r.i}">
        <span class="when">${esc(fmtShort(r.at))} · ${esc(fmtTime(r.at))}</span>
        <span class="q">${mine ? filled(r.b, mine.w) : `⚖️ ${esc(t('plWasCzar'))} · ${blackHTML(r.b)}`}</span>
        <span class="res">${mine?.won ? '🏆' : win ? `${esc(t('plWonBy', subName(win)))}` : ''}</span></div>`;
  }).join('')}</div></section>` : ''}`;
}
// A profile's games, one row each: CAH from its rounds, the others from their finished games.
function perGameHTML(p) {
  const rows = [];
  if (p.rounds) rows.push({ kind: 'cah', played: p.games.size, wins: p.gameWins, extra: `${t('plRoundsWon', p.wins, p.rounds)} · ${ratingTxt(p.rating)} ${t('plRating')}`, last: p.last });
  for (const s of [...p.tables.values()].sort((a, b) => b.played - a.played)) {
    rows.push({ kind: s.kind, played: s.played, wins: s.wins, extra: `${t('plAvgPlace', (s.places / s.played).toFixed(1))} · ${t(s.low ? 'plLowScore' : 'plTopScore', s.top)}${s.bestStreak > 1 ? ` · ${t('plStreakN', s.bestStreak)}` : ''}`, last: s.last });
  }
  if (!rows.length) return '';
  const fav = [...rows].sort((a, b) => b.played - a.played)[0];
  const best = rows.filter((r) => r.played >= 3).sort((a, b) => b.wins / b.played - a.wins / a.played)[0];
  return `<section><h2>${esc(t('plPerGame'))} <small>${esc(t('plPerGameSub', fav ? kindName(fav.kind) : '', best ? kindName(best.kind) : '–'))}</small></h2>
    <table class="pl-table"><thead><tr><th>${esc(t('plColGame'))}</th><th class="num">👑</th><th class="num">${esc(t('plColPlayed'))}</th><th class="num">${esc(t('plColRate'))}</th><th class="hide-sm"></th><th class="num hide-sm">${esc(t('plColLast'))}</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td><b>${kindIcon(r.kind)} ${esc(kindName(r.kind))}</b></td><td class="num"><b>${r.wins}</b></td><td class="num">${r.played}</td><td class="num">${pct(r.wins, r.played)}%</td>
      <td class="hide-sm"><small class="muted">${esc(r.extra)}</small></td><td class="num hide-sm"><small>${esc(fmtShort(r.last))}</small></td></tr>`).join('')}</tbody></table></section>`;
}

function badgeRound(p, id) {
  const e = world.events.find((x) => x.kind === 'badge' && x.key === p.key && x.id === id);
  return e?.r ?? null;
}

function daysHTML(p) {
  const days = [...p.days.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-30);
  if (!days.length) return `<p class="empty">–</p>`;
  const max = Math.max(1, ...days.map((d) => d[1].n));
  const label = (k) => fmtShort(new Date(`${k}T12:00:00`).getTime());
  return `<div class="cols">${days.map(([k, d]) => `<div class="col" data-tip="${esc(t('plDayTip', label(k), d.wins, d.n))}"><i class="base" style="height:${(d.n / max) * 100}%"></i><i class="w" style="height:${(d.wins / max) * 100}%"></i></div>`).join('')}</div>
    <div class="cols-x"><span>${esc(label(days[0][0]))}</span>${days.length > 1 ? `<span>${esc(label(days.at(-1)[0]))}</span>` : ''}</div>
    <div class="h2h-key"><span><i class="none"></i>${esc(t('plColRounds'))}</span><span><i class="me"></i>${esc(t('plColWins'))}</span></div>`;
}

// ---------- line charts (SVG) with a crosshair and tooltip ----------
function mountCharts(root, p) {
  root.querySelectorAll('[data-chart]').forEach((box) => {
    if (box.dataset.chart === 'race') {
      const series = raceSeries();
      lineChart(box, series.map((s) => ({ name: s.p.name, color: s.color, pts: s.pts.map((x) => ({ x: x.i, y: x.r, at: x.at })) })), { step: true, xs: world.rounds.map((r) => r.at) });
    } else if (p) {
      lineChart(box, [{ name: p.name, color: 'var(--accent)', pts: [{ x: 0, y: START, at: p.first }, ...p.hist.map((x, n) => ({ x: n + 1, y: x.r, at: x.at, won: x.won, i: x.i }))] }], { dots: true });
    }
  });
}
function lineChart(box, series, opts = {}) {
  const W = Math.max(280, box.clientWidth || 600);
  const H = 240;
  const pad = { l: 44, r: 12, t: 12, b: 26 };
  const all = series.flatMap((s) => s.pts);
  if (!all.length) { box.innerHTML = '<p class="empty">–</p>'; return; }
  let lo = Math.min(START, ...all.map((d) => d.y));
  let hi = Math.max(START, ...all.map((d) => d.y));
  const span = Math.max(40, hi - lo);
  lo -= span * 0.08; hi += span * 0.08;
  const x0 = Math.min(...all.map((d) => d.x));
  const x1 = Math.max(x0 + 1, ...all.map((d) => d.x));
  const X = (x) => pad.l + ((x - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = (y) => pad.t + (1 - (y - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const ticks = niceTicks(lo, hi, 4);
  const path = (pts) => pts.map((d, i) => {
    const prev = pts[i - 1];
    if (!prev) return `M${X(d.x).toFixed(1)},${Y(d.y).toFixed(1)}`;
    return opts.step ? `H${X(d.x).toFixed(1)}V${Y(d.y).toFixed(1)}` : `L${X(d.x).toFixed(1)},${Y(d.y).toFixed(1)}`;
  }).join('');
  const atX = (x) => (opts.xs ? opts.xs[x] : all.find((d) => d.x === x)?.at);
  const first = atX(x0); const last = atX(x1);
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img">
    ${ticks.map((v) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${pad.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    <line class="base1000" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(START)}" y2="${Y(START)}"/>
    ${first ? `<text class="ax" x="${pad.l}" y="${H - 6}">${esc(fmtShort(first))}</text>` : ''}
    ${last ? `<text class="ax" x="${W - pad.r}" y="${H - 6}" text-anchor="end">${esc(fmtShort(last))}</text>` : ''}
    ${series.map((s) => `<path d="${path(s.pts)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
    ${opts.dots && series[0].pts.length <= 120 ? series[0].pts.filter((d) => d.won).map((d) => `<circle cx="${X(d.x)}" cy="${Y(d.y)}" r="4" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"/>`).join('') : ''}
    <line class="cross" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" style="display:none"/>
    <g class="marks"></g>
    <rect x="${pad.l}" y="0" width="${W - pad.l - pad.r}" height="${H}" fill="transparent"/>
  </svg>`;
  const svg = box.firstElementChild;
  const cross = $('.cross', svg);
  const marks = $('.marks', svg);
  const valueAt = (s, x) => { let v = null; for (const d of s.pts) { if (d.x > x) break; v = d; } return v; };
  const hit = (e) => {
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    return Math.max(x0, Math.min(x1, Math.round(x0 + ((px - pad.l) / (W - pad.l - pad.r)) * (x1 - x0))));
  };
  svg.addEventListener('pointermove', (e) => {
    const x = hit(e);
    cross.setAttribute('x1', X(x)); cross.setAttribute('x2', X(x)); cross.style.display = '';
    const rows = series.map((s) => ({ s, d: valueAt(s, x) })).filter((r) => r.d).sort((a, b) => b.d.y - a.d.y);
    marks.innerHTML = rows.map((r) => `<circle cx="${X(x)}" cy="${Y(r.d.y)}" r="4.5" fill="${r.s.color}" stroke="var(--panel)" stroke-width="2"/>`).join('');
    const at = atX(x) || rows[0]?.d.at;
    const head = at ? `<div class="tt-h">${esc(fmtDate(at))} · ${esc(fmtTime(at))}${opts.dots ? ` · ${esc(t('plRoundN', x))}` : ''}</div>` : '';
    showTip(head + rows.map((r) => `<div class="tt-r"><i style="background:${r.s.color}"></i>${esc(r.s.name)}<b>${Math.round(r.d.y)}</b>${r.d.won && r.d.x === x ? ' 🏆' : ''}</div>`).join(''), e.clientX, e.clientY, true);
  });
  svg.addEventListener('pointerleave', () => { cross.style.display = 'none'; marks.innerHTML = ''; tipEl.classList.remove('on'); });
  if (opts.dots) {
    svg.style.cursor = 'pointer';
    svg.addEventListener('click', (e) => { const d = series[0].pts.find((q) => q.x === hit(e)); if (d?.i != null) openRound(d.i); });
  }
}
function niceTicks(lo, hi, n) {
  const step0 = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Math.round(v));
  return out;
}

// ---------- one round in detail ----------
function openRound(i) {
  const r = world.rounds[i];
  if (!r) return;
  const win = r.subs.find((s) => s.won);
  const subs = [...r.subs].sort((a, b) => (b.won ? 1 : 0) - (a.won ? 1 : 0));
  const html = `<div class="pl-round">
    <div class="head">${cardHTML({ type: 'black', text: r.b, answers: win?.w, pick: r.pick })}
      <div class="meta">
        ${win ? `<b class="winner">${avatar(subName(win))}<span class="pl-name" data-p="${esc(subName(win))}">${esc(t('hallWonBy', subName(win)))}</span></b>` : ''}
        <span>${esc(fmtDay(r.at))} · ${esc(fmtTime(r.at))}</span>
        ${r.czar ? `<span>${esc(t('hallCzar', r.czar))}</span>` : ''}
        ${r.room ? `<span>${esc(t('hallRoom', r.room))}${r.round ? ` · ${esc(t('plRoundN', r.round))}` : ''}</span>` : ''}
        ${r.timedOut ? `<span>⏱️ ${esc(t('hallTimedOut'))}</span>` : ''}
      </div>
    </div>
    <div class="subs">${subs.map((s) => `<div class="sub ${s.won ? 'won' : ''}"><span class="n pl-name" data-p="${esc(subName(s))}">${esc(subName(s))}</span><span class="w">${s.w.map(esc).join(' <b class="muted">+</b> ')}${s.written ? ' ✍️' : ''}</span>${s.won ? '<span>🏆</span>' : ''}</div>`).join('')}</div>
    <div class="actions"><button class="btn small" data-close>${esc(t('hallClose'))}</button></div>
  </div>`;
  sheet(html, (el, close) => {
    $('[data-close]', el).onclick = () => close();
    el.addEventListener('click', (e) => { const n = e.target.closest('[data-p]'); if (n) { close(); go(n.dataset.p); } });
  });
}

function howSheet() {
  const lvls = TITLES.map(([l, k]) => `<span>${esc(t('plLevelN', l))} · <b>${esc(t(k))}</b> <small>${xpFor(l)} XP</small></span>`).join('');
  sheet(`<div class="pl-how">
    <h3>${esc(t('plHow'))}</h3>
    <h4>📈 ${esc(t('plRatingH'))}</h4><p>${esc(t('plHowRating', START))}</p>
    <h4>⭐ XP</h4><p>${esc(t('plHowXp', XP))}</p>
    <div class="lvls">${lvls}</div>
    <h4>🎖️ ${esc(t('plBadges'))}</h4>
    <div class="pl-badgegrid small">${BADGES.map(([id, ico]) => `<div class="got"><i>${ico}</i><b>${esc(t(`plB_${id}`))}</b><small>${esc(t(`plBd_${id}`))}</small></div>`).join('')}</div>
    <p class="muted">${esc(t('plHowNames'))}</p>
    <div class="actions"><button class="btn small" data-close>${esc(t('hallClose'))}</button></div>
  </div>`, (el, close) => { $('[data-close]', el).onclick = () => close(); });
}

let resizeT;
addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => world && mountCharts($('#app'), ui.p ? world.players.get(keyOf(ui.p)) : null), 150); });

render();
load();
