// Hall of Fame (/hall.html): pick a pack and rediscover its funniest moments. Totals per card and per
// combination come from the card stats (GET /api/hall, see server/stats.js); names, dates and the
// rounds themselves come from the round history (server/history.js), recorded since that was added.
// ?pack=<id>&tab=<winners|rounds|cards> keep the choice in the address, so a view can be shared.
import { t, getLang, setLang } from './i18n.js';
import { $, esc, h, ICONS, avatar, cardHTML, blackHTML, sheet } from './ui.js';

const params = new URLSearchParams(location.search);
const ui = {
  pack: params.get('pack') || null,
  tab: ['winners', 'rounds', 'cards'].includes(params.get('tab')) ? params.get('tab') : 'winners',
  q: '',
  who: params.get('who') || null, // only this player's rounds and wins (?who= comes from a player profile)
  otherLangs: false,
  losers: false,
  sort: 'played',
  type: 'all',
  shown: 60, // items listed before "Show more"
  pick: null, // the moment shown in "Rediscover"
};
let packs = null;
let data = null;
let view = null; // everything worked out from data (see derive())
let loading = 0;

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
const comboKey = (b, ws) => [norm(b), ...ws.map(norm)].join('␟');
const locale = () => (getLang() === 'fr' ? 'fr-CA' : 'en-CA');
const fmtDate = (ms, opts = { dateStyle: 'medium' }) => new Intl.DateTimeFormat(locale(), opts).format(new Date(ms));
const fmtDay = (ms) => fmtDate(ms, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fmtTime = (ms) => fmtDate(ms, { hour: 'numeric', minute: '2-digit' });
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pct = (w, p) => (p ? Math.round((w / p) * 100) : 0);
const RANDO = 'Rando Cardrissian';
// A prompt filled with its answers, as one line of text with the answers highlighted.
const filled = (b, ws) => blackHTML(b, ws).replace(/<span class="blank-line"><\/span>/g, '____');

function setUrl() {
  const u = new URL(location.href);
  if (ui.pack) u.searchParams.set('pack', ui.pack); else u.searchParams.delete('pack');
  if (ui.tab !== 'winners') u.searchParams.set('tab', ui.tab); else u.searchParams.delete('tab');
  history.replaceState(null, '', u);
}

async function loadPacks() {
  try { packs = await (await fetch('/api/hall/packs')).json(); } catch { packs = { packs: [] }; }
  if (!ui.pack) {
    // Start on the most played pack (this language's first when there is a tie).
    const top = [...packs.packs].sort((a, b) => b.rounds - a.rounds || (b.lang === getLang()) - (a.lang === getLang()))[0];
    ui.pack = top?.rounds ? top.id : 'all';
  }
  render();
  loadPack();
}
async function loadPack() {
  const n = ++loading;
  data = null;
  render();
  try {
    const res = await fetch(`/api/hall?pack=${encodeURIComponent(ui.pack)}`);
    const d = await res.json();
    if (n !== loading) return;
    if (!res.ok) { ui.pack = 'all'; setUrl(); return loadPack(); }
    data = d;
  } catch { if (n === loading) data = { cards: [], combos: [], rounds: [], pack: { id: ui.pack } }; }
  view = derive(data);
  ui.pick = null;
  render();
}

// ---------- working out the numbers ----------
function derive(d) {
  const players = new Map(); // name -> { wins, played, best: Map(comboKey -> wins) }
  const czars = new Map(); // czar -> Map(winner -> n)
  const comboPeople = new Map(); // comboKey -> Map(name -> { n, wins, last })
  const cardPeople = new Map(); // "type:text" -> Map(name -> { n, wins }): who played an answer, who won with a prompt
  const bump = (k, name, won) => {
    if (!cardPeople.has(k)) cardPeople.set(k, new Map());
    const e = cardPeople.get(k).get(name) || { n: 0, wins: 0 };
    e.n += 1; if (won) e.wins += 1;
    cardPeople.get(k).set(name, e);
  };
  const days = new Map();
  for (const r of d.rounds) {
    days.set(dayKey(r.at), (days.get(dayKey(r.at)) || 0) + 1);
    const winner = r.subs.find((s) => s.won);
    if (r.czar && winner) {
      if (!czars.has(r.czar)) czars.set(r.czar, new Map());
      const m = czars.get(r.czar);
      m.set(winner.name, (m.get(winner.name) || 0) + 1);
    }
    for (const s of r.subs) {
      const name = s.rando ? RANDO : s.name;
      const p = players.get(name) || { name, wins: 0, played: 0, rando: !!s.rando };
      p.played += 1;
      if (s.won) p.wins += 1;
      players.set(name, p);
      for (const w of new Set(s.w.map(norm))) bump(`white:${w}`, name, s.won);
      if (s.won) bump(`black:${norm(r.b)}`, name, true);
      const ck = comboKey(r.b, s.w);
      if (!comboPeople.has(ck)) comboPeople.set(ck, new Map());
      const cp = comboPeople.get(ck);
      const e = cp.get(name) || { n: 0, wins: 0, last: 0 };
      e.n += 1; if (s.won) e.wins += 1; e.last = Math.max(e.last, r.at);
      cp.set(name, e);
    }
  }
  const combos = d.combos.map((c) => ({ ...c, key: comboKey(c.black, c.whites), people: comboPeople.get(comboKey(c.black, c.whites)) }));
  const winners = combos.filter((c) => c.wins > 0).sort((a, b) => b.wins - a.wins || b.n - a.n || b.last - a.last);
  const cards = d.cards.map((c) => ({ ...c, played: c.played || 0, wins: c.wins || 0, shown: c.shown || 0, rounds: c.rounds || 0 }));
  const whites = cards.filter((c) => c.type === 'white');
  const blacks = cards.filter((c) => c.type === 'black');
  const roundsJudged = d.pack.id === 'all' ? d.totalRounds || 0 : blacks.reduce((n, c) => n + c.rounds, 0);
  return {
    cardPeople,
    players: [...players.values()].sort((a, b) => b.wins - a.wins || a.played - b.played),
    czars, days, combos, winners, cards, whites, blacks, roundsJudged,
  };
}

// The pool for "Rediscover": winning combinations (or every one, with "Losers too"), with a name if known.
function moments() {
  const list = ui.losers ? view.combos : view.winners;
  return list.filter((c) => !ui.who || c.people?.has(ui.who));
}
function nextPick() {
  const pool = moments();
  if (!pool.length) { ui.pick = null; return; }
  let c;
  for (let i = 0; i < 6; i++) { c = pool[Math.floor(Math.random() * pool.length)]; if (c !== ui.pick || pool.length === 1) break; }
  ui.pick = c;
}
const peopleOf = (c, wonOnly) => (c.people ? [...c.people.entries()].filter(([, e]) => !wonOnly || e.wins).sort((a, b) => b[1].wins - a[1].wins || b[1].n - a[1].n).map(([n]) => n) : []);

// Who played a card (answers) or won with it (prompts), the most first: the personal touch shown
// under cards wherever they appear. Empty for cards only played before names were recorded.
function namesOf(type, text) {
  const m = view?.cardPeople.get(`${type}:${norm(text)}`);
  return m ? [...m.entries()].sort((a, b) => b[1].wins - a[1].wins || b[1].n - a[1].n).map(([n]) => n) : [];
}
const namesText = (list, max = 3) => (list.length > max ? `${list.slice(0, max).join(', ')} +${list.length - max}` : list.join(', '));
// Small avatars + names, each one clickable to see only that player.
const byline = (list, max = 3) => (list.length ? `<span class="hall-by">${list.slice(0, max).map((n) => `${avatar(n)}<span class="hall-name" data-who="${esc(n)}">${esc(n)}</span>`).join('')}${list.length > max ? `<em>+${list.length - max}</em>` : ''}</span>` : '');

// ---------- rendering ----------
let tipEl;
function tips(root) {
  tipEl ||= $('#tip');
  root.addEventListener('pointermove', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tipEl.classList.remove('on'); return; }
    tipEl.textContent = el.dataset.tip;
    tipEl.classList.add('on');
    const x = Math.min(e.clientX + 14, innerWidth - tipEl.offsetWidth - 8);
    tipEl.style.left = `${x}px`;
    tipEl.style.top = `${e.clientY + 16}px`;
  });
  root.addEventListener('pointerleave', () => tipEl.classList.remove('on'));
}

function render() {
  document.title = `${t('hallTitle')} · ${t('appName')}`;
  const el = h(`<div class="hall">
    <header class="hall-top">
      <a class="back" href="/hub.html">${ICONS.back}${esc(t('hubTitle'))}</a>
      <h1>🏆 ${esc(t('hallTitle'))}</h1>
      <span class="grow"></span>
      <a class="btn small" href="/players.html" style="text-decoration:none">🎖️ ${esc(t('plTitle'))}</a>
      <div class="lang-toggle" id="lang"><button data-lang="en">EN</button><button data-lang="fr">FR</button></div>
      <p>${esc(t('hallIntro'))}</p>
    </header>
    <section>${packsHTML()}</section>
    ${data && view ? bodyHTML() : `<p class="hall-empty">…</p>`}
  </div>`);

  el.querySelectorAll('[data-lang]').forEach((b) => {
    b.classList.toggle('on', b.dataset.lang === getLang());
    b.onclick = () => { setLang(b.dataset.lang); render(); };
  });
  el.querySelectorAll('[data-pack]').forEach((b) => {
    b.onclick = () => { if (ui.pack === b.dataset.pack) return; ui.pack = b.dataset.pack; ui.who = null; ui.shown = 60; setUrl(); loadPack(); };
  });
  $('#otherLangs', el)?.addEventListener('change', (e) => { ui.otherLangs = e.target.checked; render(); });
  if (data && view) bind(el);
  tips(el);
  $('#app').replaceChildren(el);
}

function packsHTML() {
  if (!packs) return '';
  const lang = getLang();
  const list = packs.packs
    // Packs that were played always show; unplayed ones only in this language (or with "Other languages").
    .filter((p) => ui.otherLangs || p.rounds > 0 || !p.lang || p.lang === lang || p.id === ui.pack)
    .sort((a, b) => b.rounds - a.rounds || a.name.localeCompare(b.name));
  const chip = (id, name, sub, dim) => `<button class="chip ${ui.pack === id ? 'on' : ''} ${dim ? 'dim' : ''}" data-pack="${esc(id)}">${esc(name)}<small>${esc(sub)}</small></button>`;
  return `<div class="hall-packrow">
    <div class="hall-packs">
      ${chip('all', `✨ ${t('hallAllPacks')}`, t('hallRoundsN', packs.rounds || 0), false)}
      ${list.map((p) => chip(p.id, p.name, p.rounds ? t('hallRoundsN', p.rounds) : t('hallNoPlays'), !p.rounds)).join('')}
    </div>
    <label><input type="checkbox" id="otherLangs" ${ui.otherLangs ? 'checked' : ''}> ${esc(t('hallOtherLangs'))}</label>
  </div>`;
}

function bodyHTML() {
  const v = view;
  const played = v.cards.filter((c) => c.played > 0 || (c.type === 'black' && c.rounds > 0)).length;
  const total = data.pack.id === 'all' ? null : v.cards.length;
  const nobody = !data.rounds.length;
  return `
    <section class="hall-tiles">
      <div class="hall-tile"><b>${v.roundsJudged}</b><span>${esc(t('hallStatRounds'))}</span></div>
      <div class="hall-tile"><b>${v.winners.length}</b><span>${esc(t('hallStatCombos'))}</span></div>
      <div class="hall-tile"><b>${played}</b><span>${esc(t('hallStatCards'))}${total ? ` ${esc(t('hallOfCards', played, total))}` : ''}</span></div>
      <div class="hall-tile"><b>${v.players.filter((p) => !p.rando).length || '–'}</b><span>${esc(t('hallStatPlayers'))}</span></div>
    </section>
    ${heroHTML()}
    ${highlightsHTML()}
    <section>
      <h2>${esc(t('hallCharts'))}${nobody ? `<small>${esc(t('hallNeedHistory'))}</small>` : ''}</h2>
      <div class="hall-charts">${chartsHTML()}</div>
    </section>
    <section>
      <div class="hall-tabs">
        ${['winners', 'rounds', 'cards'].map((k) => `<button class="chip ${ui.tab === k ? 'on' : ''}" data-tab="${k}">${esc(t(`hallTab${k[0].toUpperCase()}${k.slice(1)}`))}</button>`).join('')}
        ${ui.who ? `<span class="hall-filter">${esc(t('hallFilterPlayer', ui.who))}<a href="/players.html?p=${encodeURIComponent(ui.who)}" style="color:#111;font-weight:900">🎖️ ${esc(t('hallProfile'))}</a><button id="clearWho">✕</button></span>` : ''}
        <span class="grow"></span>
        <input class="input" id="q" type="search" placeholder="${esc(t('hallSearch'))}" value="${esc(ui.q)}">
      </div>
      <div id="tab">${tabHTML()}</div>
    </section>
    ${data.since ? `<p class="muted" style="font-size:12px;font-weight:600;margin:0">${esc(t('hallSince', fmtDate(data.since)))}</p>` : ''}`;
}

function heroHTML() {
  if (!ui.pick) nextPick();
  const c = ui.pick;
  if (!c) return '';
  const names = peopleOf(c, !ui.losers || c.wins > 0);
  const who = names[0];
  const won = c.wins > 0;
  return `<section>
    <h2>${esc(t('hallRediscover'))}</h2>
    <div class="hall-hero">
      <div class="cards">${cardHTML({ type: 'black', text: c.black, answers: c.whites, pick: c.whites.length })}</div>
      <div class="meta">
        ${who ? `<div class="who">${avatar(who)}<span class="hall-name" data-who="${esc(who)}">${esc(won ? t('hallWonBy', who) : t('hallPlayedBy', who))}</span></div>` : ''}
        <div class="row">
          ${won ? `<span class="badge">🏆 ${esc(t('hallWinsN', c.wins))}</span>` : `<span class="badge lost">${esc(t('hallLost'))}</span>`}
          <span class="when">${esc(t('hallPlaysN', c.n))} · ${esc(fmtDate(c.last))}</span>
          ${c.written ? `<span class="badge lost">✍️ ${esc(t('hallWrittenTag'))}</span>` : ''}
        </div>
        ${names.length > 1 ? `<span class="when">${names.slice(1, 5).map(esc).join(', ')}</span>` : ''}
        <div class="row">
          <button class="btn accent" id="another"><span class="dice">🎲</span> ${esc(t('hallAnother'))}</button>
          <label class="when" title="${esc(t('hallLosersTooTip'))}" style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" id="losers" ${ui.losers ? 'checked' : ''}> ${esc(t('hallLosersToo'))}</label>
        </div>
      </div>
    </div>
  </section>`;
}

function highlightsHTML() {
  const v = view;
  const out = [];
  const quoteW = (text) => `<div class="quote white">${esc(text)}</div>`;
  const quoteC = (c) => `<div class="quote">${filled(c.black, c.whites)}</div>`;
  const byCard = (c) => byline(namesOf(c.type, c.text));
  const byCombo = (c) => byline(peopleOf(c, c.wins > 0));
  const add = (ico, title, sub, body, attrs = '', who = '') => out.push(`<article ${attrs}><header><i>${ico}</i><div><b>${esc(title)}</b><small>${esc(sub)}</small></div></header>${body}${who ? `<div class="who">${who}</div>` : ''}</article>`);
  const cardAttr = (c) => `data-card="${esc(c.type)}" data-text="${esc(c.text)}"`;

  const killer = [...v.whites].sort((a, b) => b.wins - a.wins || a.played - b.played)[0];
  if (killer?.wins) add('👑', t('hallHlKiller'), t('hallHlKillerSub', killer.wins), quoteW(killer.text), cardAttr(killer), byCard(killer));
  const sharp = v.whites.filter((c) => c.played >= 2 && c.wins > 0 && c !== killer).sort((a, b) => b.wins / b.played - a.wins / a.played || b.played - a.played)[0];
  if (sharp) add('🎯', t('hallHlSharp'), t('hallHlSharpSub', sharp.wins, sharp.played), quoteW(sharp.text), cardAttr(sharp), byCard(sharp));
  const prompt = [...v.blacks].sort((a, b) => b.rounds - a.rounds)[0];
  if (prompt?.rounds > 1) add('🔥', t('hallHlPrompt'), t('hallHlPromptSub', prompt.rounds), `<div class="quote">${blackHTML(prompt.text)}</div>`, cardAttr(prompt), byCard(prompt));
  const loser = v.whites.filter((c) => !c.wins && c.played >= 2).sort((a, b) => b.played - a.played)[0];
  if (loser) add('💀', t('hallHlLoser'), t('hallHlLoserSub', loser.played), quoteW(loser.text), cardAttr(loser), byCard(loser));
  const top = v.players.find((p) => !p.rando && p.wins);
  if (top) {
    const best = v.winners.find((c) => c.people?.get(top.name)?.wins);
    add('🏅', t('hallHlPlayer'), t('hallHlPlayerSub', top.wins, top.played), best ? quoteC(best) : '', `data-who-card="${esc(top.name)}"`, byline([top.name]));
  }
  const written = v.winners.filter((c) => c.written).sort((a, b) => b.last - a.last)[0];
  if (written) add('✍️', t('hallHlWritten'), t('hallHlWrittenSub'), quoteC(written), '', byCombo(written));
  const classic = [...v.combos].sort((a, b) => b.n - a.n)[0];
  if (classic?.n > 1) add('🔁', t('hallHlClassic'), t('hallHlClassicSub', classic.n), quoteC(classic), '', byCombo(classic));
  const randoWins = v.combos.reduce((n, c) => n + (c.rando && c.wins ? Math.min(c.rando, c.wins) : 0), 0);
  const rando = v.players.find((p) => p.rando);
  const randoCount = Math.max(randoWins, rando?.wins || 0);
  if (randoCount) {
    const ex = data.rounds.find((r) => r.subs.some((s) => s.rando && s.won));
    const s = ex?.subs.find((x) => x.rando && x.won);
    add('🤖', t('hallHlRando'), t('hallHlRandoSub', randoCount), ex ? `<div class="quote">${filled(ex.b, s.w)}</div>` : '');
  }
  const latest = data.rounds.find((r) => r.subs.some((s) => s.won));
  if (latest) {
    const s = latest.subs.find((x) => x.won);
    const name = s.rando ? RANDO : s.name;
    add('⏱️', t('hallHlLatest'), `${fmtDate(latest.at)} · ${fmtTime(latest.at)}`, `<div class="quote">${filled(latest.b, s.w)}</div>`, '', byline([name]));
  }
  if (!out.length) return '';
  return `<section><h2>${esc(t('hallHighlights'))}</h2><div class="hall-hl">${out.join('')}</div></section>`;
}

// Charts: one series each, in the accent color on the dark panel; hover shows the exact numbers.
function chartsHTML() {
  const v = view;
  const empty = `<p class="empty">${esc(t('hallNeedHistory'))}</p>`;
  const bars = (rows, max) => `<div class="hbars">${rows.map((r) => `<div class="hbar" data-tip="${esc(r.tip)}" ${r.attrs || ''}>
      <span class="lbl">${r.label}</span>
      <span class="track ${r.base != null ? 'ghost' : ''}">${r.base != null ? `<span class="base" style="width:${(r.base / max) * 100}%"></span>` : ''}<span class="fill" style="width:${(r.value / max) * 100}%"></span></span>
      <span class="val">${r.val}</span></div>`).join('')}</div>`;

  // 1. wins per player
  const ps = v.players.filter((p) => p.wins || p.played).slice(0, 10);
  const maxW = Math.max(1, ...ps.map((p) => p.wins));
  const c1 = `<div class="hall-chart"><h3>${esc(t('hallChWinsPlayer'))}</h3>
    ${ps.length ? bars(ps.map((p) => ({
    label: `${avatar(p.name)}<span class="hall-name" data-who="${esc(p.name)}">${esc(p.name)}</span>`, value: p.wins, val: `${p.wins} <small>/ ${p.played}</small>`,
    tip: t('hallTipWins', p.name, p.wins, p.played),
  })), maxW) : empty}</div>`;

  // 2. rounds per day (the last 30 days with games)
  const days = [...v.days.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-30);
  const maxD = Math.max(1, ...days.map((d) => d[1]));
  const peak = days.reduce((m, d) => (d[1] > (m?.[1] || 0) ? d : m), null);
  const dayLabel = (k) => fmtDate(new Date(`${k}T12:00:00`).getTime(), { day: 'numeric', month: 'short' });
  const c2 = `<div class="hall-chart"><h3>${esc(t('hallChTimeline'))}</h3>
    ${days.length ? `<div class="cols">${days.map((d) => `<div class="col" data-tip="${esc(t('hallTipDay', dayLabel(d[0]), d[1]))}">${d === peak ? `<em>${d[1]}</em>` : ''}<i style="height:${(d[1] / maxD) * 100}%"></i></div>`).join('')}</div>
      <div class="cols-x"><span>${esc(dayLabel(days[0][0]))}</span>${days.length > 1 ? `<span>${esc(dayLabel(days[days.length - 1][0]))}</span>` : ''}</div>` : empty}</div>`;

  // 3. answers with the most wins
  const topA = v.whites.filter((c) => c.wins).sort((a, b) => b.wins - a.wins || a.played - b.played).slice(0, 10);
  const maxA = Math.max(1, ...topA.map((c) => c.wins));
  const c3 = `<div class="hall-chart"><h3>${esc(t('hallChTopAnswers'))}</h3>
    ${topA.length ? bars(topA.map((c) => ({
    label: esc(c.text), value: c.wins, val: `${c.wins}`, tip: `${c.text} · ${t('hallTipCard', c.wins, c.played)}${namesOf('white', c.text).length ? ` · ${namesText(namesOf('white', c.text))}` : ''}`,
    attrs: `data-card="white" data-text="${esc(c.text)}" style="cursor:pointer"`,
  })), maxA) : `<p class="empty">${esc(t('hallEmpty'))}</p>`}</div>`;

  // 4. most played answers: plays as the gray bar, wins as the yellow part
  const most = v.whites.filter((c) => c.played).sort((a, b) => b.played - a.played || b.wins - a.wins).slice(0, 10);
  const maxP = Math.max(1, ...most.map((c) => c.played));
  const c4 = `<div class="hall-chart"><h3>${esc(t('hallChWinRate'))}</h3>
    ${most.length ? bars(most.map((c) => ({
    label: esc(c.text), base: c.played, value: c.wins, val: `${c.wins} <small>/ ${c.played}</small>`, tip: `${c.text} · ${t('hallTipCard', c.wins, c.played)} (${pct(c.wins, c.played)}%)${namesOf('white', c.text).length ? ` · ${namesText(namesOf('white', c.text))}` : ''}`,
    attrs: `data-card="white" data-text="${esc(c.text)}" style="cursor:pointer"`,
  })), maxP) : `<p class="empty">${esc(t('hallEmpty'))}</p>`}</div>`;

  // 5. who each czar picked the most
  const cz = [...v.czars.entries()].map(([czar, m]) => {
    const [name, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    return { czar, name, n, total };
  }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 8);
  const c5 = `<div class="hall-chart"><h3>${esc(t('hallChCzar'))}</h3><p class="sub">${esc(t('hallChCzarSub'))}</p>
    ${cz.length ? `<div class="czar-list">${cz.map((x) => `<div data-tip="${esc(t('hallCzarPicked', x.czar, x.name, x.n))}">${avatar(x.czar)}<span>${esc(x.czar)}</span><span class="arrow">→</span>${avatar(x.name)}<span class="hall-name" data-who="${esc(x.name)}">${esc(x.name)}</span><b>${x.n} / ${x.total}</b></div>`).join('')}</div>` : empty}</div>`;

  return c1 + c2 + c3 + c4 + c5;
}

// ---------- tabs ----------
const matches = (...texts) => !ui.q || texts.some((s) => norm(s).includes(norm(ui.q)));
const more = (n) => (n > ui.shown ? `<div class="hall-more"><button class="btn small" id="more">${esc(t('hallMore'))} (${n - ui.shown})</button></div>` : '');

function tabHTML() {
  if (ui.tab === 'rounds') return roundsHTML();
  if (ui.tab === 'cards') return cardsHTML();
  return winnersHTML();
}

function winnersHTML() {
  const list = view.winners.filter((c) => (!ui.who || c.people?.get(ui.who)?.wins) && matches(c.black, ...c.whites, ...peopleOf(c)));
  if (!view.winners.length) return `<p class="hall-empty">${esc(t('hallEmpty'))}</p>`;
  if (!list.length) return `<p class="hall-empty">${esc(t('hallNoMatch'))}</p>`;
  return `<div class="hall-grid">${list.slice(0, ui.shown).map((c, i) => {
    const names = peopleOf(c, true);
    return `<div class="hall-win">
      <div data-combo="${i}">${cardHTML({ type: 'black', text: c.black, answers: c.whites, pick: c.whites.length })}</div>
      <div class="cap"><span class="wins">🏆 ${c.wins}</span><span>${esc(t('hallPlaysN', c.n))}</span>
        ${c.written ? `<span class="tag">${esc(t('hallWrittenTag'))}</span>` : ''}
        ${byline(names, 3)}</div>
    </div>`;
  }).join('')}</div>${more(list.length)}`;
}

function roundsHTML() {
  const list = data.rounds.filter((r) => (!ui.who || r.subs.some((s) => (s.rando ? RANDO : s.name) === ui.who) || r.czar === ui.who)
    && matches(r.b, r.czar, ...r.subs.flatMap((s) => [...s.w, s.name])));
  if (!data.rounds.length) return `<p class="hall-empty">${esc(t('hallNeedHistory'))}</p>`;
  if (!list.length) return `<p class="hall-empty">${esc(t('hallNoMatch'))}</p>`;
  const groups = [];
  for (const r of list.slice(0, ui.shown)) {
    const k = dayKey(r.at);
    if (groups.at(-1)?.k !== k) groups.push({ k, at: r.at, rounds: [] });
    groups.at(-1).rounds.push(r);
  }
  return `<div class="hall-rounds">${groups.map((g) => `<div class="hall-day"><h4>${esc(fmtDay(g.at))}</h4>
    ${g.rounds.map((r) => {
    const win = r.subs.find((s) => s.won);
    const wname = win ? (win.rando ? RANDO : win.name) : null;
    const subs = [...r.subs].sort((a, b) => (b.won ? 1 : 0) - (a.won ? 1 : 0));
    return `<div class="hall-round">
        ${cardHTML({ type: 'black', text: r.b, answers: win ? win.w : undefined, pick: r.pick })}
        <div class="info">
          <div class="top">
            ${wname ? `<span class="winner">${avatar(wname)}<span class="hall-name" data-who="${esc(wname)}">${esc(t('hallWonBy', wname))}</span></span>` : ''}
            <span>${esc(fmtTime(r.at))}</span>
            ${r.czar ? `<span>${esc(t('hallCzar', r.czar))}</span>` : ''}
            ${r.room ? `<span>${esc(t('hallRoom', r.room))}${r.lang ? ` · ${esc(r.lang.toUpperCase())}` : ''}</span>` : ''}
            ${r.timedOut ? `<span>⏱️ ${esc(t('hallTimedOut'))}</span>` : ''}
          </div>
          <div class="subs">${subs.map((s) => {
      const name = s.rando ? RANDO : s.name;
      return `<div class="sub ${s.won ? 'won' : ''}">
              <span class="n hall-name" data-who="${esc(name)}">${esc(name)}</span>
              <span class="w">${s.w.map((w) => `<span class="wc" data-card="white" data-text="${esc(w)}">${esc(w)}</span>`).join(' <b style="color:var(--muted)">+</b> ')}${s.written ? ` <span style="color:var(--accent2);font-size:11px;text-transform:uppercase">✍️ ${esc(t('hallWrittenTag'))}</span>` : ''}</span>
              ${s.won ? '<span class="cup">🏆</span>' : ''}
            </div>`;
    }).join('')}</div>
        </div>
      </div>`;
  }).join('')}</div>`).join('')}</div>${more(list.length)}`;
}

function cardsHTML() {
  let list = view.cards.filter((c) => (ui.type === 'all' || c.type === ui.type) && matches(c.text, c.author));
  const uses = (c) => (c.type === 'black' ? c.rounds : c.played);
  const sorts = {
    played: (a, b) => uses(b) - uses(a) || b.wins - a.wins,
    wins: (a, b) => b.wins - a.wins || uses(a) - uses(b),
    rate: (a, b) => (uses(b) ? b.wins / uses(b) : -1) - (uses(a) ? a.wins / uses(a) : -1) || uses(b) - uses(a),
    az: (a, b) => a.text.localeCompare(b.text, locale()),
    unplayed: (a, b) => uses(a) - uses(b) || a.text.localeCompare(b.text, locale()),
  };
  list = [...list].sort(sorts[ui.sort]);
  const opt = (k, label) => `<option value="${k}" ${ui.sort === k ? 'selected' : ''}>${esc(label)}</option>`;
  const typeChip = (k, label) => `<button class="chip ${ui.type === k ? 'on' : ''}" data-type="${k}">${esc(label)}</button>`;
  return `<div class="hall-cards-bar">
      ${typeChip('all', t('hallTypeAll'))}${typeChip('black', t('hallTypeBlack'))}${typeChip('white', t('hallTypeWhite'))}
      <span class="grow" style="flex:1"></span>
      <span class="muted" style="font-size:13px;font-weight:700">${esc(t('hallCardsCount', list.length))}</span>
      <select class="select" id="sort" aria-label="${esc(t('hallSort'))}">${opt('played', t('hallSortPlayed'))}${opt('wins', t('hallSortWins'))}${opt('rate', t('hallSortRate'))}${opt('az', t('hallSortAz'))}${opt('unplayed', t('hallSortUnplayed'))}</select>
    </div>
    ${list.length ? `<table class="hall-table">
      <thead><tr><th>${esc(t('hallColCard'))}</th><th class="hide-sm">${esc(t('hallColWho'))}</th><th class="num hide-sm">${esc(t('hallShown'))}</th><th class="num">${esc(t('hallColPlayed'))}</th><th class="num">${esc(t('hallColWins'))}</th><th class="num hide-sm">${esc(t('hallColRate'))}</th></tr></thead>
      <tbody>${list.slice(0, ui.shown * 2).map((c) => {
    const u = uses(c);
    const r = pct(c.wins, u);
    const z = (n) => (n ? n : '<span class="zero">0</span>');
    return `<tr data-card="${c.type}" data-text="${esc(c.text)}">
          <td><div class="ct"><span class="dot ${c.type}"></span><span>${c.type === 'black' ? blackHTML(c.text) : esc(c.text)}</span></div></td>
          <td class="hide-sm">${byline(namesOf(c.type, c.text), 2)}</td>
          <td class="num hide-sm">${c.type === 'black' ? z(c.shown) : '–'}</td>
          <td class="num">${z(u)}</td>
          <td class="num">${z(c.wins)}</td>
          <td class="num hide-sm">${u ? `<span class="rate"><i><u style="width:${r}%"></u></i>${r}%</span>` : '<span class="zero">–</span>'}</td>
        </tr>`;
  }).join('')}</tbody></table>${list.length > ui.shown * 2 ? `<div class="hall-more"><button class="btn small" id="more">${esc(t('hallMore'))} (${list.length - ui.shown * 2})</button></div>` : ''}`
    : `<p class="hall-empty">${esc(t('hallNoMatch'))}</p>`}`;
}

// ---------- one card in detail ----------
async function openCard(type, text) {
  let u = null;
  try { u = await (await fetch(`/api/card-stats?type=${type}&text=${encodeURIComponent(text)}&limit=100`)).json(); } catch { /* shown as empty */ }
  const local = view.cards.find((c) => c.type === type && norm(c.text) === norm(text));
  // Who played it, from the round history.
  const people = new Map();
  for (const r of data.rounds) {
    for (const s of r.subs) {
      const hit = type === 'black' ? norm(r.b) === norm(text) : s.w.some((w) => norm(w) === norm(text));
      if (!hit) continue;
      const name = s.rando ? RANDO : s.name;
      const e = people.get(name) || { n: 0, wins: 0 };
      e.n += 1; if (s.won) e.wins += 1;
      people.set(name, e);
    }
  }
  const combos = u?.combos || [];
  const num = (n, label) => `<div><b>${n ?? 0}</b><span>${esc(label)}</span></div>`;
  const plays = type === 'black' ? u?.rounds : u?.played;
  const html = `<div class="hall-detail">
    <div class="head">
      ${cardHTML({ type, text, pick: local?.pick || 1, author: local?.author })}
      <div class="nums">
        ${type === 'black' ? num(u?.shown, t('hallShown')) : num(u?.dealt, t('hallDealt'))}
        ${num(plays, t('hallColPlayed'))}
        ${num(u?.wins, t('hallColWins'))}
        ${num(plays ? `${pct(u.wins, plays)}%` : '–', t('hallColRate'))}
        ${type === 'white' ? num(u?.traded, t('hallTraded')) : num(u?.played, t('hallTypeWhite'))}
        ${num(people.size || '–', t('hallStatPlayers'))}
      </div>
    </div>
    ${people.size ? `<h4>${esc(t('hallWhoPlayed'))}</h4><div class="people">${[...people.entries()].sort((a, b) => b[1].wins - a[1].wins || b[1].n - a[1].n)
    .map(([n, e]) => `<span>${avatar(n)}${esc(n)} · ${e.n}${e.wins ? ` · 🏆${e.wins}` : ''}</span>`).join('')}</div>` : ''}
    <h4>${esc(t('hallPlayedWith'))}</h4>
    ${combos.length ? combos.map((c) => `<div class="combo"><span class="txt">${filled(c.black, c.whites)}${byline((c.people || []).map((x) => x.name), 4)}</span><b class="${c.wins ? 'won' : ''}">${c.wins ? `🏆 ${c.wins} / ` : ''}${c.n}×</b></div>`).join('') : `<p class="muted">${esc(t('hallNeverPlayed'))}</p>`}
    <div class="sheet-actions"><button class="btn small" data-close>${esc(t('hallClose'))}</button></div>
  </div>`;
  sheet(html, (el, close) => { $('[data-close]', el).onclick = () => close(); });
}

function bind(el) {
  $('#another', el)?.addEventListener('click', () => { nextPick(); render(); });
  $('#losers', el)?.addEventListener('change', (e) => { ui.losers = e.target.checked; nextPick(); render(); });
  el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { ui.tab = b.dataset.tab; ui.shown = 60; setUrl(); render(); }; });
  $('#clearWho', el)?.addEventListener('click', () => { ui.who = null; ui.pick = null; render(); });
  const q = $('#q', el);
  q.addEventListener('input', () => { ui.q = q.value; ui.shown = 60; $('#tab').innerHTML = tabHTML(); bindTab($('#tab')); });
  bindTab(el);
  el.addEventListener('click', (e) => {
    const w = e.target.closest('[data-who]');
    if (w) {
      e.stopPropagation();
      ui.who = w.dataset.who; ui.pick = null;
      render();
      $('.hall-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const c = e.target.closest('[data-card]');
    if (c) { openCard(c.dataset.card, c.dataset.text); return; }
    const combo = e.target.closest('[data-combo]');
    if (combo) {
      const list = view.winners.filter((x) => (!ui.who || x.people?.get(ui.who)?.wins) && matches(x.black, ...x.whites, ...peopleOf(x)));
      const cmb = list[Number(combo.dataset.combo)];
      if (cmb) openCard('black', cmb.black);
    }
    const hl = e.target.closest('[data-who-card]');
    if (hl) { ui.who = hl.dataset.whoCard; ui.pick = null; render(); }
  });
}
function bindTab(root) {
  $('#more', root)?.addEventListener('click', () => { ui.shown += 60; $('#tab').innerHTML = tabHTML(); bindTab($('#tab')); });
  $('#sort', root)?.addEventListener('change', (e) => { ui.sort = e.target.value; $('#tab').innerHTML = tabHTML(); bindTab($('#tab')); });
  root.querySelectorAll('[data-type]').forEach((b) => { b.onclick = () => { ui.type = b.dataset.type; $('#tab').innerHTML = tabHTML(); bindTab($('#tab')); }; });
}

render();
loadPacks();
