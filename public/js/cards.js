// Card manager (/cards.html): every pack and card on one full-window page.
// Packs on the left, the cards of the chosen pack (or of every pack) in the middle, details and actions on
// the right. An admin (on the LAN, or with the admin password) can change every custom pack and community
// card, and the built-in packs too (those changes are saved apart from the pack files, see server/cards.js);
// anyone else with the Workshop code can change the packs made on this device.
import { t, tErr, getLang } from './i18n.js';
import { $, esc, h, ICONS, cardHTML, toast, sheet, confirmSheet, nameHue, avatar } from './ui.js';

const WS_CODE = 'cae.workshopCode';
const device = (() => {
  let d = localStorage.getItem('cae.device');
  if (!d) { d = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('cae.device', d); }
  return d;
})();
const authorName = () => localStorage.getItem('cae.name') || '';
const CHUNK = 300;

const st = {
  access: { admin: false, workshop: false },
  packs: [], // summaries from /api/packs
  cache: new Map(), // pack id -> pack with cards
  loading: true,
  view: 'all', // 'all' or a pack id
  packQ: '', packLang: '',
  q: '', type: '', sort: 'pack', repeats: false,
  addType: 'auto',
  rows: [], shown: 0,
  sel: new Set(), anchor: -1, focus: -1,
  editing: null,
};

async function api(url, opts = {}) {
  const code = localStorage.getItem(WS_CODE);
  const key = sessionStorage.getItem('cae.adminKey');
  let res;
  try {
    res = await fetch(url, {
      ...opts,
      headers: {
        'content-type': 'application/json', 'x-device-id': device, 'x-card-manager': '1',
        ...(code ? { 'x-workshop-code': code } : {}), ...(key ? { 'x-admin-key': key } : {}),
        ...(sock?.connected ? { 'x-mgr-sid': sock.id } : {}), ...opts.headers,
      },
    });
  } catch { throw new Error('network'); }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'network');
  return data;
}
const post = (url, body, method = 'POST') => api(url, { method, body: JSON.stringify(body) });
function fail(e) {
  if (e.message === 'workshop_locked') { localStorage.removeItem(WS_CODE); st.access.workshop = false; renderTop(); }
  toast(tErr(e.message), 'err');
}

// ---------- helpers ----------
const fold = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => s.split(/\s+/).filter(Boolean).length;
const keyOf = (packId, cardId) => `${packId}|${cardId}`;
const packOf = (id) => st.cache.get(id) || st.packs.find((p) => p.id === id);
const writable = () => st.access.workshop;
// Custom packs: their maker or the admin. Built-in packs: the admin ("mine" comes from the server).
// (custom packs also when their maker shared them: canEdit).
const ownedPack = (p) => (p.custom && (p.mine || p.canEdit)) || (p.builtin && p.mine);
const sharedPack = (p) => p.custom && (p.editAll || p.editors > 0);
const packEditable = (p) => !!p && writable() && (ownedPack(p) || p.community);
const cardEditable = (p, c) => !!p && writable() && (ownedPack(p) || (p.community && c.mine));
const movable = (p) => !!p && writable() && (ownedPack(p) || (p.community && st.access.admin));
const targets = () => st.packs.filter(ownedPack);
const group = (p) => (p.community ? 'community' : p.custom ? 'custom' : 'builtin');

// Which packs hold each text (for "Repeats only" and "Also in").
let repeats = new Map();
function indexRepeats() {
  repeats = new Map();
  for (const p of st.cache.values()) {
    for (const c of p.cards) {
      const k = `${c.type}:${norm(c.text)}`;
      const list = repeats.get(k) || [];
      if (!list.includes(p.id)) list.push(p.id);
      repeats.set(k, list);
    }
  }
}
const packsWith = (c) => repeats.get(`${c.type}:${norm(c.text)}`) || [];

// ---------- data ----------
async function loadPacks() {
  st.packs = await api('/api/packs').catch(() => st.packs);
}
async function loadPack(id) {
  const p = await api(`/api/packs/${encodeURIComponent(id)}`);
  st.cache.set(id, p);
  return p;
}
// After a change: fresh counts, fresh cards for the packs touched.
async function refresh(ids) {
  await loadPacks();
  for (const id of new Set(ids)) {
    if (st.packs.some((p) => p.id === id)) await loadPack(id).catch(() => {});
    else st.cache.delete(id);
  }
  indexRepeats();
  renderSide();
  computeRows();
  renderMain();
}
async function loadEverything() {
  try { st.access = await api('/api/manager'); } catch { /* read only */ }
  await loadPacks();
  renderAll();
  await Promise.all(st.packs.map((p) => loadPack(p.id).catch(() => {})));
  st.loading = false;
  indexRepeats();
  computeRows();
  renderAll();
}

// ---------- layout ----------
const el = h(`<div class="mg">
  <header class="mg-top">
    <button class="btn small mg-menu" id="menu">${esc(t('mgrMenu'))}</button>
    <a class="back" href="/">${ICONS.back}${esc(t('mgrBackToGame'))}</a>
    <a class="back" href="/hub.html">☰ ${esc(t('hubLink'))}</a>
    <h1>${esc(t('mgrTitle'))}</h1>
    <span class="mg-badge" id="badge"></span>
    <span class="grow"></span>
    <div class="mg-people" id="people"></div>
    <form id="unlock" class="hidden"><small class="muted">${esc(t('mgrUnlockHint'))}</small>
      <input class="mg-in" id="code" maxlength="4" placeholder="ABCD" autocomplete="off"><button class="btn small accent">${esc(t('unlock'))}</button></form>
  </header>
  <section class="mg-chat" id="chat" aria-label="Chat"></section>
  <div class="mg-body">
    <aside class="mg-col mg-side">
      <div class="mg-side-head">
        <input class="mg-in" id="packQ" type="search" placeholder="${esc(t('mgrFindPack'))}" autocomplete="off">
        <div class="row"><div class="mg-chips" id="packLang"></div><span class="grow"></span>
          <button class="btn small" id="newPack" title="${esc(t('newPack'))}">${ICONS.plus.replace('<svg', '<svg width="14" height="14"')}</button>
          <button class="btn small" id="import">${esc(t('importPack'))}</button></div>
        <input type="file" id="file" accept=".json,application/json" hidden>
      </div>
      <div class="mg-scroll" id="packs"></div>
    </aside>
    <main class="mg-col mg-main">
      <div class="mg-head" id="head"></div>
      <div class="mg-scroll mg-list" id="list" tabindex="0"></div>
    </main>
    <aside class="mg-col mg-insp" id="insp"></aside>
  </div>
</div>`);
$('#app').appendChild(el);
document.title = `${t('mgrTitle')} · ${t('appName')}`;

function renderAll() { renderTop(); renderSide(); renderHead(); computeRows(); renderMain(); }
function renderMain() { renderHead(); renderList(); renderInsp(); }

function renderTop() {
  const b = $('#badge', el);
  b.textContent = st.access.admin ? t('mgrAdmin') : st.access.workshop ? t('mgrOwnOnly') : t('mgrUnlockHint');
  b.classList.toggle('admin', st.access.admin);
  $('#unlock', el).classList.toggle('hidden', st.access.workshop);
  b.classList.toggle('hidden', !st.access.workshop);
  $('#newPack', el).disabled = !writable();
  $('#import', el).disabled = !writable();
}

// ---------- packs column ----------
function renderSide() { renderSideInner(); paintPresence(); }
function renderSideInner() {
  $('#packLang', el).innerHTML = [['', t('mgrAny')], ['en', 'EN'], ['fr', 'FR']]
    .map(([v, l]) => `<button class="mg-chip ${st.packLang === v ? 'on' : ''}" data-l="${v}">${l}</button>`).join('');
  const q = fold(st.packQ);
  const list = st.packs.filter((p) => (!st.packLang || p.lang === st.packLang) && (!q || fold(p.name).includes(q)));
  const total = st.packs.filter((p) => !st.packLang || p.lang === st.packLang).reduce((n, p) => n + p.black + p.white, 0);
  const item = (p) => {
    const dropOk = ownedPack(p) && writable();
    const lock = !packEditable(p) ? '<span class="lock">🔒</span>' : sharedPack(p) ? `<span class="lock" title="${esc(t('mgrSharedTag'))}">👥</span>` : p.edited ? `<span class="lock" title="${esc(t('mgrEditedTag'))}">✎</span>` : '';
    return `<button class="mg-pack ${st.view === p.id ? 'on' : ''}" data-id="${esc(p.id)}" ${dropOk ? 'data-drop="1"' : ''}>
      <b>${esc(p.name)}</b><span class="lg">${esc(p.lang.toUpperCase())}</span>
      <small>${esc(t('cardsCount', p.black, p.white))} ${lock}</small></button>`;
  };
  const sec = (title, items) => (items.length ? `<div class="mg-group"><h4><span>${esc(title)}</span><span>${items.length}</span></h4>${items.map(item).join('')}</div>` : '');
  $('#packs', el).innerHTML = `<div class="mg-group"><button class="mg-pack ${st.view === 'all' ? 'on' : ''}" data-id="all">
      <b>${esc(t('mgrAllCards'))}</b><span></span><small>${esc(t('mgrTotal', st.packs.length, total))}</small></button></div>`
    + sec(t('customPacks'), list.filter((p) => group(p) === 'custom'))
    + sec(t('communityPacks'), list.filter((p) => group(p) === 'community'))
    + sec(t('mgrBuiltIn'), list.filter((p) => group(p) === 'builtin'));
}
$('#packs', el).addEventListener('click', (e) => {
  const b = e.target.closest('.mg-pack');
  if (b) openView(b.dataset.id);
});
$('#packLang', el).addEventListener('click', (e) => {
  const b = e.target.closest('[data-l]');
  if (!b) return;
  st.packLang = b.dataset.l;
  renderSide();
  if (st.view === 'all') { computeRows(); renderMain(); }
});
$('#packQ', el).addEventListener('input', (e) => { st.packQ = e.target.value; renderSide(); });
$('#menu', el).onclick = () => el.classList.toggle('side-open');

function openView(id, keepSel) {
  st.view = id;
  if (!keepSel) { st.sel.clear(); st.anchor = -1; st.focus = -1; }
  st.editing = null;
  history.replaceState(null, '', id === 'all' ? location.pathname : `#pack=${encodeURIComponent(id)}`);
  el.classList.remove('side-open');
  renderSide();
  computeRows();
  renderMain();
  $('#list', el).scrollTop = 0;
  sendLive();
}

// New pack, import, editable copy.
const nameSheet = (title, value = '') => (document.activeElement?.blur(), sheet)(
  `<h3>${esc(title)}</h3>
   <form class="stack"><input class="input" maxlength="40" required value="${esc(value)}" placeholder="${esc(t('packName'))}">
     <div class="lang-toggle" id="nl"><button type="button" data-lang="en">EN</button><button type="button" data-lang="fr">FR</button></div>
     <div class="row"><button type="button" class="btn grow" data-no>${esc(t('cancel'))}</button><button class="btn primary grow">${esc(t('save'))}</button></div></form>`,
  (s, close) => {
    let lang = st.packLang || getLang();
    const input = $('input', s);
    const sync = () => s.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
    s.querySelectorAll('[data-lang]').forEach((b) => { b.onclick = () => { lang = b.dataset.lang; sync(); }; });
    sync();
    setTimeout(() => { input.focus(); input.select(); }, 60);
    $('[data-no]', s).onclick = () => close(null);
    $('form', s).onsubmit = (e) => { e.preventDefault(); close(input.value.trim() ? { name: input.value.trim(), lang } : null); };
  },
);
async function newPack(cards) {
  const r = await nameSheet(t('newPack'));
  if (!r) return null;
  try {
    const p = await post('/api/custom-packs', { ...r, author: authorName() });
    if (cards?.length) await transfer(p, cards, false, true);
    await refresh([p.id]);
    openView(p.id);
    return p;
  } catch (e) { fail(e); return null; }
}
async function importData(data) {
  try {
    const r = await post('/api/custom-packs/import', { pack: data, author: authorName() });
    toast(t('imported', r.added, r.skipped));
    await refresh([r.pack.id]);
    openView(r.pack.id);
  } catch (e) { fail(e); }
}
$('#newPack', el).onclick = () => newPack();
$('#import', el).onclick = () => $('#file', el).click();
$('#file', el).onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast(tErr('invalid_pack'), 'err'); return; }
  importData(data);
};
$('#unlock', el).onsubmit = async (e) => {
  e.preventDefault();
  const code = $('#code', el).value.trim().toUpperCase();
  try {
    await post('/api/workshop/unlock', { code });
    localStorage.setItem(WS_CODE, code);
    st.access = await api('/api/manager');
    await refresh(st.packs.map((p) => p.id));
    renderAll();
    joinFromLink();
  } catch (err) { fail(err); }
};

// ---------- card usage in games (server/stats.js) ----------
const usage = new Map(); // "type:lower text" -> { at, data, failed }
let usageSum = null; // { cards: { "type:lower text": [played, wins, shown] } }
const ukey = (c) => `${c.type}:${String(c.text).replace(/\s+/g, ' ').trim().toLowerCase()}`;
const usesOf = (c) => usageSum?.cards[ukey(c)] || [0, 0, 0];
async function loadSummary() {
  try { usageSum = await api('/api/card-stats/summary'); } catch { usageSum ||= { cards: {} }; }
}
async function loadUsage(c) {
  const k = ukey(c);
  const have = usage.get(k);
  if (have && (have.loading || Date.now() - have.at < 15000)) return;
  usage.set(k, { ...have, loading: true });
  try {
    const d = await api(`/api/card-stats?type=${c.type}&text=${encodeURIComponent(c.text)}`);
    usage.set(k, { at: Date.now(), data: d });
  } catch { usage.set(k, { at: 0, data: have?.data || null, failed: true }); }
  const items = selected();
  const box = $('#usage', el);
  if (box && items.length === 1 && ukey(items[0].c) === k) box.innerHTML = usageHTML(items[0].c);
}
const ago = (ts) => {
  if (!ts) return '';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return t('mgrUNow');
  if (m < 60) return t('mgrUMin', m);
  if (m < 60 * 24) return t('mgrUHour', Math.round(m / 60));
  return t('mgrUDay', Math.round(m / 60 / 24));
};
// The prompt with its answers filled in; the selected card stands out, and every card in it can be opened.
function comboHTML(x, self) {
  const same = (type, text) => self.type === type && text.toLowerCase() === self.text.replace(/\s+/g, ' ').trim().toLowerCase();
  const ans = x.whites.map((w) => `<b class="${same('white', w) ? 'me' : ''}" data-find="white" data-text="${esc(w)}">${esc(w.replace(/\.$/, ''))}</b>`);
  let i = 0;
  let html = esc(x.black).replace(/_+/g, () => ans[i++] ?? '____');
  if (i < ans.length) html += ` ${ans.slice(i).join(' / ')}`;
  return `<span class="mg-combo-b ${same('black', x.black) ? 'me' : ''}" data-find="black" data-text="${esc(x.black)}">${html}</span>`;
}
function usageHTML(c) {
  const u = usage.get(ukey(c));
  const d = u?.data;
  const head = `<span class="lbl">${esc(t('mgrUsage'))}</span>`;
  if (!d) return `${head}<p class="hint">${esc(t(u?.failed ? 'mgrUsageFail' : 'mgrUsageLoading'))}</p>`;
  const nums = c.type === 'black'
    ? [[t('mgrUShown'), d.shown], [t('mgrUJudged'), d.rounds], [t('mgrUAnswers'), d.played]]
    : [[t('mgrUDealt'), d.dealt], [t('mgrUPlayed'), d.played], [t('mgrUWins'), d.wins], [t('mgrUTraded'), d.traded]];
  const grid = `<div class="mg-ustats">${nums.map(([l, n]) => `<div><b>${n}</b><small>${esc(l)}</small></div>`).join('')}</div>`;
  const last = d.last ? `<p class="hint">${esc(t('mgrULast', ago(d.last)))}</p>` : '';
  if (!d.combos.length) return `${head}${grid}${last}<p class="hint">${esc(t('mgrUsageNone'))}</p>`;
  const rows = d.combos.map((x) => `<div class="mg-combo ${x.wins ? 'won' : ''}" title="${esc(t('mgrUFirstLast', ago(x.first), ago(x.last)))}">
      <div class="mg-combo-t">${comboHTML(x, c)}${x.written ? ` <span class="mg-ctag">✎ ${esc(t('mgrUWritten'))}</span>` : ''}${x.rando ? ' <span class="mg-ctag">🤖 Rando</span>' : ''}${x.people?.length ? `<div class="mg-cwho">${x.people.slice(0, 4).map((p) => `${avatar(p.name)}<span>${esc(p.name)}${p.wins ? ' 🏆' : ''}</span>`).join('')}${x.people.length > 4 ? `<span>+${x.people.length - 4}</span>` : ''}</div>` : ''}</div>
      <div class="mg-combo-n"><b>×${x.n}</b>${x.wins ? `<span>🏆 ${x.wins}</span>` : ''}</div></div>`).join('');
  return `${head}${grid}${last}<span class="lbl" style="margin-top:6px">${esc(t(c.type === 'black' ? 'mgrUsedWithB' : 'mgrUsedWithW', d.total))}</span>
    <div class="mg-combos">${rows}</div>${d.total > d.combos.length ? `<p class="hint">${esc(t('mgrUMore', d.total - d.combos.length))}</p>` : ''}`;
}
// Opens a card named in a combination (in every pack), if it is still in one.
function findCard(type, text) {
  const k = `${type}:${text.replace(/\s+/g, ' ').trim().toLowerCase()}`;
  if (st.view !== 'all') openView('all');
  if (st.q || st.type || st.repeats) { st.q = ''; st.type = ''; st.repeats = false; computeRows(); renderMain(); }
  const i = st.rows.findIndex((r) => ukey(r.c) === k);
  if (i < 0) { toast(t('mgrUGone'), 'err'); return; }
  if (i >= st.shown) { st.shown = i + CHUNK; renderList(); }
  selectIndex(i);
  $(`.mg-row[data-i="${i}"]`, el)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

// ---------- the card list ----------
function computeRows() {
  const packs = st.view === 'all'
    ? [...st.cache.values()].filter((p) => !st.packLang || p.lang === st.packLang)
    : [st.cache.get(st.view)].filter(Boolean);
  const q = fold(st.q.trim());
  let rows = [];
  for (const p of packs) {
    for (const c of p.cards) {
      if (st.type && c.type !== st.type) continue;
      if (q && !fold(c.text).includes(q) && !(c.author && fold(c.author).includes(q))) continue;
      if (st.repeats && packsWith(c).length < 2) continue;
      rows.push({ k: keyOf(p.id, c.id), p, c });
    }
  }
  if (st.repeats) rows.sort((a, b) => norm(a.c.text).localeCompare(norm(b.c.text)));
  else if (st.sort === 'az') rows.sort((a, b) => a.c.text.localeCompare(b.c.text, getLang()));
  else if (st.sort === 'short') rows.sort((a, b) => a.c.text.length - b.c.text.length);
  else if (st.sort === 'long') rows.sort((a, b) => b.c.text.length - a.c.text.length);
  else if (st.sort === 'played') rows.sort((a, b) => usesOf(b.c)[0] - usesOf(a.c)[0] || usesOf(b.c)[1] - usesOf(a.c)[1]);
  else if (st.sort === 'wins') rows.sort((a, b) => usesOf(b.c)[1] - usesOf(a.c)[1] || usesOf(b.c)[0] - usesOf(a.c)[0]);
  else if (st.sort === 'unplayed') rows.sort((a, b) => usesOf(a.c)[0] - usesOf(b.c)[0]);
  st.rows = rows;
  // Selection only keeps cards that still exist.
  const live = new Set(rows.map((r) => r.k));
  const all = new Set(packs.flatMap((p) => p.cards.map((c) => keyOf(p.id, c.id))));
  for (const k of st.sel) if (!all.has(k)) st.sel.delete(k);
  if (st.focus >= rows.length) st.focus = rows.length - 1;
  return live;
}

function renderHead() {
  const p = st.view === 'all' ? null : packOf(st.view);
  const total = st.view === 'all'
    ? [...st.cache.values()].filter((x) => !st.packLang || x.lang === st.packLang).reduce((n, x) => n + x.cards.length, 0)
    : p?.cards?.length ?? 0;
  const editable = packEditable(p);
  let note = '';
  if (p?.builtin && editable) note = `<div class="mg-note">${esc(t('mgrBuiltinEditable'))}${p.edited ? `<button class="btn small" data-reset>${esc(t('mgrReset'))}</button>` : ''}</div>`;
  else if (p?.builtin) note = `<div class="mg-note">${esc(t('mgrReadOnly'))}${writable() ? `<button class="btn small" data-copy>${esc(t('mgrMakeCopy'))}</button>` : ''}</div>`;
  else if (p?.custom && !p.mine && p.canEdit && writable()) note = `<div class="mg-note">👥 ${esc(t('mgrSharedWithYou', p.author || t('mgrSomeone')))}</div>`;
  else if (p?.custom && !p.mine) note = `<div class="mg-note">${esc(t('mgrNotYours'))}${writable() ? `<button class="btn small" data-copy>${esc(t('mgrMakeCopy'))}</button>` : ''}</div>`;
  const head = $('#head', el);
  const hadFocus = document.activeElement?.id;
  const draft = $('#compose', head)?.value || '';
  head.innerHTML = `
    <div class="mg-title"><h2>${esc(p ? p.name : t('mgrAllCards'))}</h2>
      <small>${st.loading ? esc(t('mgrLoading')) : esc(t('mgrShowing', st.rows.length, total))}${p ? ` · ${esc(p.lang.toUpperCase())}` : ''}</small></div>
    ${note}
    ${editable ? `<div class="mg-compose">
        <div class="mg-seg" id="addType">${[['auto', t('mgrAuto')], ['black', t('prompt')], ['white', t('answer')]]
    .map(([v, l]) => `<button data-v="${v}" class="${v} ${st.addType === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
        <textarea class="mg-in" id="compose" rows="1" maxlength="20000" placeholder="${esc(t('mgrComposer'))}">${esc(draft)}</textarea>
        <button class="btn small accent" id="add">${esc(t('mgrAdd'))}</button>
        <p class="hint" id="addHint">${esc(st.addType === 'auto' ? t('mgrAutoHint') : '')}</p>
      </div>` : ''}
    <div class="mg-writing" id="liveWriting"></div>
    <div class="mg-tools">
      <input class="mg-in" id="q" type="search" placeholder="${esc(t('mgrSearch'))}" value="${esc(st.q)}" autocomplete="off">
      <div class="mg-seg" id="type">${[['', t('all')], ['black', t('prompt')], ['white', t('answer')]]
    .map(([v, l]) => `<button data-v="${v}" class="${v || 'any'} ${st.type === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
      <select id="sort" ${st.repeats ? 'disabled' : ''}>${[['pack', t('mgrSortPack')], ['az', t('mgrSortAZ')], ['short', t('mgrSortShort')], ['long', t('mgrSortLong')], ['played', t('mgrSortPlayed')], ['wins', t('mgrSortWins')], ['unplayed', t('mgrSortUnplayed')]]
    .map(([v, l]) => `<option value="${v}" ${st.sort === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <label><input type="checkbox" id="repeats" ${st.repeats ? 'checked' : ''}> ${esc(t('mgrRepeats'))}</label>
    </div>`;
  if (hadFocus && $(`#${hadFocus}`, head)) { const f = $(`#${hadFocus}`, head); f.focus(); if (f.setSelectionRange && f.value) f.setSelectionRange(f.value.length, f.value.length); }
  syncCompose();
}
function syncCompose() {
  const ta = $('#compose', el);
  if (!ta) return;
  ta.style.height = 'auto';
  // Empty: the CSS height (a long placeholder would otherwise make it tall).
  ta.style.height = ta.value ? `${Math.min(160, ta.scrollHeight + 2)}px` : '';
  const n = ta.value.split('\n').map((s) => s.trim()).filter(Boolean).length;
  $('#add', el).textContent = n > 1 ? t('mgrAddN', n) : t('mgrAdd');
  sendLive();
}
const head = $('#head', el);
head.addEventListener('input', (e) => {
  if (e.target.id === 'q') { st.q = e.target.value; computeRows(); renderList(); renderInsp(); updateCount(); }
  if (e.target.id === 'compose') syncCompose();
});
head.addEventListener('change', (e) => {
  if (e.target.id === 'sort') {
    st.sort = e.target.value;
    const stats = ['played', 'wins', 'unplayed'].includes(st.sort);
    (stats ? loadSummary() : Promise.resolve()).then(() => { computeRows(); renderList(); });
  }
  if (e.target.id === 'repeats') { st.repeats = e.target.checked; computeRows(); renderMain(); }
});
head.addEventListener('click', (e) => {
  const tb = e.target.closest('#type [data-v]');
  if (tb) { st.type = tb.dataset.v; computeRows(); renderMain(); return; }
  const ab = e.target.closest('#addType [data-v]');
  if (ab) { st.addType = ab.dataset.v; head.querySelectorAll('#addType [data-v]').forEach((b) => b.classList.toggle('on', b === ab)); $('#addHint', el).textContent = st.addType === 'auto' ? t('mgrAutoHint') : ''; $('#compose', el)?.focus(); return; }
  if (e.target.closest('#add')) { addCards(); return; }
  if (e.target.closest('[data-copy]')) makeCopy(st.view);
  if (e.target.closest('[data-reset]')) resetPack(st.view);
});
head.addEventListener('keydown', (e) => {
  if (e.target.id === 'compose' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addCards(); }
  if (e.target.id === 'q' && e.key === 'ArrowDown') { e.preventDefault(); $('#list', el).focus(); moveFocus(1, false); }
});
function updateCount() {
  const small = $('.mg-title small', el);
  if (!small) return;
  const p = st.view === 'all' ? null : packOf(st.view);
  const total = p ? p.cards.length : [...st.cache.values()].filter((x) => !st.packLang || x.lang === st.packLang).reduce((n, x) => n + x.cards.length, 0);
  small.textContent = `${t('mgrShowing', st.rows.length, total)}${p ? ` · ${p.lang.toUpperCase()}` : ''}`;
}

const fmt = (s) => esc(s).replace(/_+/g, '<span class="bl"></span>');
function textHTML(text) {
  const q = st.q.trim();
  if (!q) return fmt(text);
  const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig');
  return text.split(re).map((part, i) => (i % 2 ? `<mark>${fmt(part)}</mark>` : fmt(part))).join('');
}
function rowHTML(r, i) {
  const { p, c } = r;
  const reps = packsWith(c).length;
  const meta = [
    c.type === 'black' && (c.pick || 1) > 1 ? `<span class="tag pick">${esc(t('pickN', c.pick))}</span>` : '',
    reps > 1 ? `<span class="tag rep" title="${esc(t('mgrAlsoIn'))}">×${reps}</span>` : '',
    st.view === 'all' || st.repeats ? `<span class="tag">${esc(p.name)}</span>` : '',
    ['played', 'wins', 'unplayed'].includes(st.sort) && usageSum
      ? `<span class="tag uses" title="${esc(t('mgrUsage'))}">▶ ${usesOf(c)[0]}${usesOf(c)[1] ? ` · 🏆 ${usesOf(c)[1]}` : ''}</span>` : '',
  ].join('');
  return `<div class="mg-row ${c.type} ${st.sel.has(r.k) ? 'sel' : ''} ${st.focus === i ? 'focus' : ''}" data-i="${i}" ${writable() ? 'draggable="true"' : ''}>
    <i class="mg-chk"></i><span class="mg-text"><span>${textHTML(c.text)}</span></span><span class="mg-meta">${meta}</span></div>`;
}
let more;
function renderList() { renderListInner(); paintPresence(); }
function renderListInner() {
  const list = $('#list', el);
  st.shown = Math.min(st.rows.length, Math.max(CHUNK, st.shown, st.focus + 1));
  if (!st.rows.length) {
    const p = st.view === 'all' ? null : packOf(st.view);
    list.innerHTML = `<p class="mg-empty">${esc(st.loading ? t('mgrLoading') : p && !p.cards?.length ? t('packEmpty') : t('noCards'))}</p>`;
    return;
  }
  list.innerHTML = st.rows.slice(0, st.shown).map(rowHTML).join('') + '<div class="mg-more"></div>';
  more?.disconnect();
  if (st.shown < st.rows.length) {
    more = new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting) return;
      const from = st.shown;
      st.shown = Math.min(st.rows.length, st.shown + CHUNK);
      $('.mg-more', list).insertAdjacentHTML('beforebegin', st.rows.slice(from, st.shown).map((r, j) => rowHTML(r, from + j)).join(''));
      if (st.shown >= st.rows.length) more.disconnect();
      paintPresence();
    }, { root: list, rootMargin: '600px' });
    more.observe($('.mg-more', list));
  }
}
// Selection changes only touch the classes, so the list never jumps.
function paintSel() {
  $('#list', el).querySelectorAll('.mg-row').forEach((row) => {
    const i = Number(row.dataset.i);
    row.classList.toggle('sel', st.sel.has(st.rows[i]?.k));
    row.classList.toggle('focus', i === st.focus);
  });
  renderInsp();
  sendLive();
}
function selectIndex(i, { add = false, range = false } = {}) {
  const r = st.rows[i];
  if (!r) return;
  if (range && st.anchor >= 0) {
    if (!add) st.sel.clear();
    const [a, b] = [Math.min(st.anchor, i), Math.max(st.anchor, i)];
    for (let j = a; j <= b; j++) st.sel.add(st.rows[j].k);
  } else if (add) {
    if (st.sel.has(r.k)) st.sel.delete(r.k); else st.sel.add(r.k);
    st.anchor = i;
  } else {
    st.sel.clear();
    st.sel.add(r.k);
    st.anchor = i;
  }
  st.focus = i;
  paintSel();
}
function moveFocus(d, extend) {
  if (!st.rows.length) return;
  const i = Math.max(0, Math.min(st.rows.length - 1, (st.focus < 0 ? -1 : st.focus) + d));
  if (i >= st.shown) { st.shown = i + CHUNK; renderList(); }
  selectIndex(i, { range: extend });
  $(`.mg-row[data-i="${i}"]`, el)?.scrollIntoView({ block: 'nearest' });
}
const list = $('#list', el);
list.addEventListener('click', (e) => {
  const row = e.target.closest('.mg-row');
  if (!row || st.editing) return;
  const i = Number(row.dataset.i);
  const add = e.ctrlKey || e.metaKey || e.target.closest('.mg-chk');
  selectIndex(i, { add, range: e.shiftKey });
});
list.addEventListener('dblclick', (e) => {
  const row = e.target.closest('.mg-row');
  if (row) startEdit(Number(row.dataset.i));
});

// Inline edit: Enter saves, Esc cancels.
function startEdit(i) {
  const r = st.rows[i];
  if (!r || !cardEditable(r.p, r.c)) return;
  const row = $(`.mg-row[data-i="${i}"]`, el);
  if (!row) return;
  st.editing = r.k;
  row.draggable = false;
  row.classList.remove('other', 'other-edit');
  row.querySelectorAll('.mg-who, .mg-live').forEach((x) => x.remove());
  const box = $('.mg-text', row);
  box.innerHTML = `<textarea rows="1" maxlength="160">${esc(r.c.text)}</textarea>`;
  const ta = $('textarea', box);
  const fit = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight + 2}px`; };
  fit();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    st.editing = null;
    sendLive();
    const text = ta.value.replace(/\s+/g, ' ').trim();
    if (save && text && text !== r.c.text) await saveText(r, text);
    else renderList();
    list.focus();
  };
  ta.addEventListener('input', () => { fit(); sendLive(); });
  sendLive();
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  ta.addEventListener('blur', () => finish(true));
}
async function saveText(r, text) {
  try {
    const url = r.p.community ? `/api/community/${encodeURIComponent(r.c.id)}` : `/api/custom-packs/${encodeURIComponent(r.p.id)}/cards/${encodeURIComponent(r.c.id)}`;
    const card = await post(url, { text }, 'PATCH');
    Object.assign(r.c, { text: card.text, pick: card.pick });
    indexRepeats();
    toast(t('mgrSaved'));
  } catch (e) { fail(e); }
  renderList();
  renderInsp();
}

// Turns a prompt into an answer or back (a shipped card of a built-in pack gets a new id).
async function changeType(r, text, type) {
  try {
    const url = r.p.community ? `/api/community/${encodeURIComponent(r.c.id)}` : `/api/custom-packs/${encodeURIComponent(r.p.id)}/cards/${encodeURIComponent(r.c.id)}`;
    const card = await post(url, { text, type }, 'PATCH');
    await refresh([r.p.id]);
    const k = keyOf(r.p.id, card.id);
    const i = st.rows.findIndex((x) => x.k === k);
    if (i >= 0) { selectIndex(i); $(`.mg-row[data-i="${i}"]`, el)?.scrollIntoView({ block: 'nearest' }); }
    toast(t(type === 'black' ? 'mgrNowPrompt' : 'mgrNowAnswer'));
  } catch (e) { fail(e); renderInsp(); }
}

// ---------- adding cards ----------
async function addCards() {
  const ta = $('#compose', el);
  const p = packOf(st.view);
  if (!ta || !packEditable(p)) return;
  const lines = ta.value.split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!lines.length) return;
  const typed = lines.map((text) => ({ text, type: st.addType === 'auto' ? (text.includes('_') ? 'black' : 'white') : st.addType }));
  let added = 0;
  let skipped = 0;
  try {
    if (p.community) {
      for (const c of typed) {
        try { await post('/api/community', { type: c.type, text: c.text, lang: p.lang, author: authorName() }); added++; } catch (e) { if (e.message === 'rate_limited' || e.message === 'workshop_locked') throw e; skipped++; }
      }
    } else {
      for (const type of ['black', 'white']) {
        const part = typed.filter((c) => c.type === type).map((c) => c.text);
        if (!part.length) continue;
        const r = await post(`/api/custom-packs/${encodeURIComponent(p.id)}/cards/bulk`, { type, lines: part, author: authorName() });
        added += r.added.length;
        skipped += r.skipped;
      }
    }
  } catch (e) { fail(e); }
  if (added || skipped) {
    toast(t('mgrAdded', added, skipped), added ? '' : 'err');
    if (added) ta.value = '';
    syncCompose();
    st.sort = 'pack';
    await refresh([p.id]);
    // Show the new cards (at the end of the pack).
    list.scrollTop = list.scrollHeight;
    $('#compose', el)?.focus();
  }
}

// ---------- copy, move, delete ----------
const selected = () => {
  const out = [];
  for (const k of st.sel) {
    const [pid, cid] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    const p = st.cache.get(pid);
    const c = p?.cards.find((x) => String(x.id) === cid);
    if (c) out.push({ k, p, c });
  }
  return out;
};
function byPack(items) {
  const m = new Map();
  for (const it of items) { if (!m.has(it.p.id)) m.set(it.p.id, []); m.get(it.p.id).push(it); }
  return m;
}
async function transfer(target, items, move, quiet) {
  let added = 0; let moved = 0; let skipped = 0;
  const touched = [target.id];
  for (const [from, list] of byPack(items)) {
    if (from === target.id) continue;
    const src = st.cache.get(from);
    const canMove = move && movable(src);
    try {
      const r = await post('/api/custom-packs/transfer', { from, to: target.id, cardIds: list.map((x) => x.c.id), move: canMove });
      added += r.added; moved += r.moved; skipped += r.skipped;
      if (canMove) touched.push(from);
    } catch (e) { fail(e); }
  }
  if (!quiet) {
    toast(`${t(move ? 'movedCards' : 'copiedCards', move ? moved || added : added, target.name)}${skipped ? t('alreadyThere', skipped) : ''}`);
    if (move) st.sel.clear();
    await refresh(touched);
  }
}
async function removeSelected() {
  const items = selected().filter((x) => cardEditable(x.p, x.c));
  if (!items.length) return;
  if (!(await confirmSheet(t('mgrDeleteN', items.length)))) return;
  let n = 0;
  for (const [pid, list] of byPack(items)) {
    const p = st.cache.get(pid);
    try {
      const r = p.community
        ? await post('/api/community/remove', { cardIds: list.map((x) => x.c.id) })
        : await post(`/api/custom-packs/${encodeURIComponent(pid)}/cards/remove`, { cardIds: list.map((x) => x.c.id) });
      n += r.removed;
    } catch (e) { fail(e); }
  }
  toast(t('mgrDeleted', n));
  st.sel.clear();
  await refresh([...byPack(items).keys()]);
}
// ---------- sharing a pack ----------
// The invite link opens this page on the pack; opening it makes that device an editor of the pack.
const inviteURL = (p) => `${location.origin}/cards.html#pack=${encodeURIComponent(p.id)}&invite=${encodeURIComponent(p.invite)}`;
async function shareLink(id, renew) {
  let p = st.cache.get(id);
  try {
    if (renew || !p.invite) { await post(`/api/custom-packs/${encodeURIComponent(id)}/invite`, {}); await refresh([id]); p = st.cache.get(id); }
  } catch (e) { fail(e); return; }
  const url = inviteURL(p);
  // The clipboard needs https or localhost; anywhere else the link is shown to copy by hand.
  try { await navigator.clipboard.writeText(url); toast(t('mgrInviteCopied')); return; } catch { /* shown below */ }
  sheet(`<h3>${esc(t('mgrInviteTitle'))}</h3><div class="stack"><input class="input" readonly value="${esc(url)}">
    <p class="hint">${esc(t('mgrInviteHint'))}</p><button class="btn primary" data-no>OK</button></div>`, (s, close) => {
    const input = $('input', s);
    setTimeout(() => { input.focus(); input.select(); }, 60);
    $('[data-no]', s).onclick = () => close(null);
  });
}
async function joinFromLink() {
  if (!st.invite) return;
  if (!writable()) { toast(t('mgrUnlockHint')); return; }
  const { pack, token } = st.invite;
  st.invite = null;
  try {
    const p = await post(`/api/custom-packs/${encodeURIComponent(pack)}/join`, { token });
    await refresh([pack]);
    openView(pack);
    toast(t('mgrJoined', p.name));
  } catch (e) { fail(e); }
}

async function resetPack(id) {
  const p = packOf(id);
  if (!p || !(await confirmSheet(t('mgrResetConfirm', p.name)))) return;
  try { await post(`/api/packs/${encodeURIComponent(id)}/reset`, {}); toast(t('mgrResetDone')); await refresh([id]); } catch (e) { fail(e); }
}
async function makeCopy(id) {
  try { await importData(await api(`/api/packs/${encodeURIComponent(id)}/export`)); } catch (e) { fail(e); }
}
async function chooseTarget(value, items, move) {
  if (value === '__new') { await newPack(items); return; }
  const target = st.packs.find((p) => p.id === value);
  if (target) await transfer(target, items, move);
}

// Drag cards onto a pack on the left: copy (Shift: move).
const ghost = h('<div class="mg-dragimg"></div>');
document.body.appendChild(ghost);
list.addEventListener('dragstart', (e) => {
  const row = e.target.closest('.mg-row');
  if (!row) return;
  const i = Number(row.dataset.i);
  if (!st.sel.has(st.rows[i]?.k)) selectIndex(i);
  ghost.textContent = t('nSelected', st.sel.size);
  e.dataTransfer.setData('text/plain', 'cae-cards');
  e.dataTransfer.effectAllowed = 'copyMove';
  e.dataTransfer.setDragImage(ghost, 10, 10);
});
const side = $('#packs', el);
side.addEventListener('dragover', (e) => {
  const b = e.target.closest('[data-drop]');
  side.querySelectorAll('.drop').forEach((x) => x !== b && x.classList.remove('drop', 'move'));
  if (!b || b.dataset.id === st.view) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = e.shiftKey ? 'move' : 'copy';
  b.classList.add('drop');
  b.classList.toggle('move', e.shiftKey);
  const p = packOf(b.dataset.id);
  b.title = t(e.shiftKey ? 'mgrDropMove' : 'mgrDropCopy', p?.name || '');
});
side.addEventListener('dragleave', (e) => { const b = e.target.closest('[data-drop]'); if (b && !b.contains(e.relatedTarget)) b.classList.remove('drop', 'move'); });
side.addEventListener('drop', (e) => {
  const b = e.target.closest('[data-drop]');
  side.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop', 'move'));
  if (!b || e.dataTransfer.getData('text/plain') !== 'cae-cards') return;
  e.preventDefault();
  const target = st.packs.find((p) => p.id === b.dataset.id);
  if (target) transfer(target, selected(), e.shiftKey);
});

// ---------- details column ----------
function targetPicker(items, allowMove) {
  const opts = targets().filter((p) => !(items.length && items.every((x) => x.p.id === p.id)));
  return `<div class="mg-target"><select id="tgt"><option value="" disabled selected>${esc(t('mgrPickTarget'))}</option>
      ${opts.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.lang.toUpperCase())}</option>`).join('')}
      <option value="__new">${esc(t('newPackOption'))}</option></select></div>
    <div class="mg-actions"><button class="btn small" data-act="copy" disabled>${esc(t('copyTo'))}</button>
      ${allowMove ? `<button class="btn small" data-act="move" disabled>${esc(t('moveTo'))}</button>` : ''}</div>`;
}
function packStats(p) {
  const black = p.cards.filter((c) => c.type === 'black');
  const white = p.cards.filter((c) => c.type === 'white');
  const picks = [1, 2, 3].map((n) => black.filter((c) => (c.pick || 1) === n).length);
  const max = Math.max(1, ...picks);
  const avg = white.length ? (white.reduce((n, c) => n + words(c.text), 0) / white.length).toFixed(1) : '0';
  const longest = white.reduce((a, c) => (c.text.length > (a?.text.length || 0) ? c : a), null);
  return `<div class="mg-stats"><div class="mg-stat"><b>${black.length}</b><small>${esc(t('prompt'))}</small></div>
      <div class="mg-stat"><b>${white.length}</b><small>${esc(t('answer'))}</small></div></div>
    ${black.length ? `<div><span class="lbl">${esc(t('mgrPicks'))}</span><div class="mg-bars">${picks.map((n, i) => `<div><span>${esc(t('pickN', i + 1))}</span><i style="width:${(n / max) * 100}%"></i><span>${n}</span></div>`).join('')}</div></div>` : ''}
    ${white.length ? `<p class="hint">${esc(t('mgrWords', avg))}</p>` : ''}
    ${longest ? `<div><span class="lbl">${esc(t('mgrLongest'))}</span><p class="hint">${esc(longest.text)}</p></div>` : ''}`;
}
const keysHTML = () => `<div class="mg-box"><span class="lbl">${esc(t('mgrShortcuts'))}</span><div class="mg-keys">${t('mgrKeys').map(([k, d]) => `<kbd>${esc(k)}</kbd><span>${esc(d)}</span>`).join('')}</div>
  ${writable() ? `<p class="hint">${esc(t('mgrDragHint'))}</p>` : ''}</div>`;

function renderInsp() { renderInspInner(); paintPresence(); }
function renderInspInner() {
  const insp = $('#insp', el);
  const items = selected();
  insp.classList.toggle('idle', !items.length);
  if (!items.length) {
    const p = st.view === 'all' ? null : st.cache.get(st.view);
    if (!p) {
      const packs = [...st.cache.values()].filter((x) => !st.packLang || x.lang === st.packLang);
      const all = { cards: packs.flatMap((x) => x.cards) };
      insp.innerHTML = `<h3>${esc(t('mgrAllCards'))}</h3><p class="hint">${esc(t('mgrPickHint'))}</p>
        <div class="mg-box">${packStats(all)}</div>${keysHTML()}`;
      return;
    }
    const mine = p.custom && p.mine && writable();
    const builtinMine = p.builtin && p.mine && writable();
    insp.innerHTML = `<h3>${esc(p.name)}</h3><p class="hint">${esc(t('mgrPickHint'))}</p>
      ${mine ? `<div class="mg-box"><div><span class="lbl">${esc(t('packName'))}</span><input class="mg-in" id="pName" maxlength="40" value="${esc(p.name)}"></div>
        <div><span class="lbl">${esc(t('mgrLang'))}</span><div class="lang-toggle" id="pLang"><button data-lang="en" class="${p.lang === 'en' ? 'on' : ''}">EN</button><button data-lang="fr" class="${p.lang === 'fr' ? 'on' : ''}">FR</button></div></div></div>
        <div class="mg-box"><span class="lbl">${esc(t('mgrSharing'))}</span>
          <label class="mg-check"><input type="checkbox" id="pAll" ${p.editAll ? 'checked' : ''}> <span><b>${esc(t('mgrEditAll'))}</b><small>${esc(t('mgrEditAllHint'))}</small></span></label>
          <div><b class="mg-sub">${esc(t('mgrInviteTitle'))}</b><p class="hint">${esc(t('mgrInviteHint'))}</p></div>
          <div class="mg-actions"><button class="btn small accent" data-act="invite">${esc(t('mgrCopyInvite'))}</button>
            ${p.invite ? `<button class="btn small" data-act="newinvite">${esc(t('mgrNewInvite'))}</button>` : ''}</div>
          ${p.editors ? `<p class="hint">👥 ${esc(t('mgrEditorsN', p.editors))}</p>` : ''}
          ${sharedPack(p) || p.invite ? `<button class="btn small danger" data-act="unshare">${esc(t('mgrStopSharing'))}</button>` : ''}
        </div>` : ''}
      <div class="mg-box">${p.author ? `<p class="hint">${esc(t('mgrMadeBy'))} <b>${esc(p.author)}</b></p>` : ''}${packStats(p)}</div>
      <div class="mg-actions"><a class="btn small" href="/api/packs/${encodeURIComponent(p.id)}/export" download>${esc(t('exportPack'))}</a>
        ${writable() && !mine ? `<button class="btn small" data-act="dup">${esc(t('mgrMakeCopy'))}</button>` : ''}
        ${builtinMine && p.edited ? `<button class="btn small danger" data-act="reset">${esc(t('mgrReset'))}</button>` : ''}
        ${mine ? `<button class="btn small danger" data-act="delpack">${esc(t('deletePack'))}</button>` : ''}</div>
      ${keysHTML()}`;
    return;
  }
  const canMove = items.some((x) => movable(x.p));
  const canDelete = items.some((x) => cardEditable(x.p, x.c));
  if (items.length === 1) {
    const { p, c } = items[0];
    const others = packsWith(c).filter((id) => id !== p.id);
    const editable = cardEditable(p, c);
    insp.innerHTML = `<div class="mg-preview">${cardHTML({ type: c.type, text: c.text, pick: c.pick || 1, author: c.author })}</div>
      <div class="mg-box"><div><span class="lbl">${esc(t('mgrInPack'))}</span><div class="mg-also"><button data-go="${esc(p.id)}">${esc(p.name)}</button></div></div>
        ${others.length ? `<div><span class="lbl">${esc(t('mgrAlsoIn'))}</span><div class="mg-also">${others.map((id) => `<button data-go="${esc(id)}">${esc(packOf(id)?.name || id)}</button>`).join('')}</div></div>` : ''}
        ${editable ? `<div><span class="lbl">${esc(t('editCardTitle'))}</span><textarea class="input" id="edit" maxlength="160" rows="3">${esc(c.text)}</textarea></div>
          <div class="mg-type"><span class="lbl">${esc(t('mgrCardType'))}</span>
            <div class="mg-seg" id="editType">${[['black', t('prompt')], ['white', t('answer')]].map(([v, l]) => `<button data-type="${v}" class="${c.type === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div></div>
          <p class="hint" id="typeHint" hidden></p>
          <div class="mg-actions"><button class="btn small accent" data-act="save">${esc(t('save'))}</button><button class="btn small danger" data-act="del">${esc(t('delete'))}</button></div>` : ''}
      </div>
      <div class="mg-box mg-usage" id="usage">${usageHTML(c)}</div>
      ${writable() ? `<div class="mg-box">${targetPicker(items, canMove)}</div>` : ''}`;
    loadUsage(c);
    return;
  }
  const black = items.filter((x) => x.c.type === 'black').length;
  insp.innerHTML = `<h3>${esc(t('nSelected', items.length))}</h3><p class="hint">${esc(t('cardsCount', black, items.length - black))}</p>
    ${writable() ? `<div class="mg-box">${targetPicker(items, canMove)}<button class="btn small" data-act="newsel">${esc(t('mgrNewFromSel'))}</button></div>` : ''}
    ${canDelete ? `<div class="mg-actions"><button class="btn small danger" data-act="del">${esc(t('mgrDeleteN', items.filter((x) => cardEditable(x.p, x.c)).length).replace(/\s*\?$/, ''))}</button></div>` : ''}
    <div class="mg-box">${items.slice(0, 8).map((x) => `<p class="hint">• ${esc(x.c.text)}</p>`).join('')}${items.length > 8 ? '<p class="hint">…</p>' : ''}</div>`;
}
const insp = $('#insp', el);
insp.addEventListener('change', async (e) => {
  if (e.target.id === 'tgt') {
    const name = e.target.value === '__new' ? t('newPack') : packOf(e.target.value)?.name || '';
    insp.querySelectorAll('[data-act="copy"], [data-act="move"]').forEach((b) => {
      b.disabled = !e.target.value;
      b.textContent = t(b.dataset.act === 'move' ? 'mgrDropMove' : 'mgrDropCopy', name);
    });
  }
  if (e.target.id === 'pAll') {
    const p = st.cache.get(st.view);
    try { await post(`/api/custom-packs/${encodeURIComponent(p.id)}`, { editAll: e.target.checked }, 'PATCH'); toast(t('mgrSaved')); await refresh([p.id]); } catch (err) { fail(err); }
  }
  if (e.target.id === 'pName') {
    const name = e.target.value.trim();
    const p = st.cache.get(st.view);
    if (!name || !p || name === p.name) return;
    try { await post(`/api/custom-packs/${encodeURIComponent(p.id)}`, { name }, 'PATCH'); toast(t('mgrSaved')); await refresh([p.id]); } catch (err) { fail(err); }
  }
});
insp.addEventListener('click', async (e) => {
  // Prompt / Answer: chosen here, saved with Save (a prompt needs a blank, _).
  const tb = e.target.closest('#editType [data-type]');
  if (tb) {
    insp.querySelectorAll('#editType [data-type]').forEach((b) => b.classList.toggle('on', b === tb));
    const items = selected();
    const ta = $('#edit', insp);
    const changed = items[0] && tb.dataset.type !== items[0].c.type;
    if (changed && tb.dataset.type === 'black' && !ta.value.includes('_')) ta.value = `${ta.value.replace(/\s+$/, '')} _`;
    if (changed && tb.dataset.type === 'white') ta.value = ta.value.replace(/\s*_+\s*/g, ' ').replace(/\s+([.,!?;:])/g, '$1').trim();
    const hint = $('#typeHint', insp);
    hint.hidden = !changed;
    hint.textContent = changed ? t(tb.dataset.type === 'black' ? 'mgrToPrompt' : 'mgrToAnswer') : '';
    return;
  }
  const go = e.target.closest('[data-go]');
  if (go) { openView(go.dataset.go); return; }
  const find = e.target.closest('[data-find]');
  if (find && !find.classList.contains('me')) { findCard(find.dataset.find, find.dataset.text); return; }
  const lb = e.target.closest('#pLang [data-lang]');
  if (lb) {
    const p = st.cache.get(st.view);
    try { await post(`/api/custom-packs/${encodeURIComponent(p.id)}`, { lang: lb.dataset.lang }, 'PATCH'); await refresh([p.id]); renderInsp(); } catch (err) { fail(err); }
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  const items = selected();
  if (act === 'copy' || act === 'move') await chooseTarget($('#tgt', insp).value, items, act === 'move');
  else if (act === 'newsel') await newPack(items);
  else if (act === 'del') await removeSelected();
  else if (act === 'save') {
    const text = $('#edit', insp).value.replace(/\s+/g, ' ').trim();
    const r = st.rows.find((x) => x.k === items[0].k) || items[0];
    const type = $('#editType .on', insp)?.dataset.type || r.c.type;
    if (type !== r.c.type) await changeType(r, text || r.c.text, type);
    else if (text && text !== r.c.text) await saveText(r, text);
  } else if (act === 'dup') await makeCopy(st.view);
  else if (act === 'reset') await resetPack(st.view);
  else if (act === 'invite' || act === 'newinvite') await shareLink(st.view, act === 'newinvite');
  else if (act === 'unshare') {
    const p = st.cache.get(st.view);
    if (!(await confirmSheet(t('mgrStopSharingConfirm', p.name)))) return;
    try { await post(`/api/custom-packs/${encodeURIComponent(p.id)}/unshare`, {}); toast(t('mgrSaved')); await refresh([p.id]); } catch (err) { fail(err); }
  }
  else if (act === 'delpack') {
    const p = st.cache.get(st.view);
    if (!(await confirmSheet(t('deletePackConfirm', p.name)))) return;
    try { await api(`/api/custom-packs/${encodeURIComponent(p.id)}`, { method: 'DELETE' }); await refresh([p.id]); openView('all'); } catch (err) { fail(err); }
  }
});
insp.addEventListener('keydown', (e) => {
  if (e.target.id === 'edit' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); insp.querySelector('[data-act="save"]')?.click(); }
  if (e.target.id === 'pName' && e.key === 'Enter') e.target.blur();
});

// ---------- keyboard ----------
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if ($('#modal-root').children.length) return;
  if (e.key === 'Escape') {
    if (typing) { document.activeElement.blur(); return; }
    el.classList.remove('side-open');
    st.sel.clear(); st.anchor = -1; paintSel();
    return;
  }
  if (typing) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === '/') { e.preventDefault(); $('#q', el)?.focus(); }
  else if (e.key.toLowerCase() === 'c' && !mod) { e.preventDefault(); $('#chatIn', el)?.focus(); }
  else if (e.key.toLowerCase() === 'n' && !mod) { const c = $('#compose', el); if (c) { e.preventDefault(); c.focus(); } }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveFocus(e.key === 'ArrowDown' ? 1 : -1, e.shiftKey); }
  else if (e.key === 'Enter' || e.key === 'F2') { if (st.focus >= 0) { e.preventDefault(); startEdit(st.focus); } }
  else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); st.rows.forEach((r) => st.sel.add(r.k)); paintSel(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { if (st.sel.size) { e.preventDefault(); removeSelected(); } }
});

// ---------- live: who else is here, and what they are working on ----------
// Every open card manager tells the server which pack it shows, the card it has selected and what it is
// typing; the server sends everyone the list. Changes made anywhere reload the packs they touched here,
// and the cards that changed flash.
const sock = typeof window.io === 'function' ? window.io({ transports: ['websocket', 'polling'] }) : null;
let people = []; // the others, from the server
const colorOf = (name) => `hsl(${nameHue(name)} 85% 66%)`;
function myName() {
  const saved = authorName();
  if (saved) return saved;
  let guest = localStorage.getItem('cae.mgrGuest');
  if (!guest) { guest = `${t('mgrGuest')} ${Math.floor(Math.random() * 90 + 10)}`; localStorage.setItem('cae.mgrGuest', guest); }
  return guest;
}
const viewName = (id) => (id === 'all' ? t('mgrAllCards') : packOf(id)?.name || id);

function liveState() {
  const focused = st.rows[st.focus];
  const focus = focused && st.sel.has(focused.k) ? focused.k : st.sel.size === 1 ? [...st.sel][0] : '';
  const draft = st.editing ? $('.mg-row textarea', el)?.value || '' : '';
  const writing = ($('#compose', el)?.value || '').trim().split('\n')[0];
  return { name: myName(), view: st.view, focus, sel: st.sel.size, editing: st.editing || '', draft, writing };
}
let sendTimer = null;
function sendLive() {
  if (!sock || sendTimer) return;
  sendTimer = setTimeout(() => { sendTimer = null; if (sock.connected) sock.emit('mgr:state', liveState()); }, 120);
}
sock?.on('connect', () => sock.emit('mgr:state', liveState()));
sock?.on('mgr:people', (list) => { people = (Array.isArray(list) ? list : []).filter((p) => p.id !== sock.id); paintPresence(); });

// Someone changed cards: reload what they touched (after my own inline edit, if I am in one).
let pendingChange = null;
let changeTimer = null;
sock?.on('mgr:changed', (c) => {
  if (!c || (c.by && c.by === sock.id)) return;
  if (!pendingChange) pendingChange = { packs: c.packs ? [...c.packs] : null, names: new Set() };
  else if (!c.packs) pendingChange.packs = null;
  else if (pendingChange.packs) pendingChange.packs.push(...c.packs);
  if (c.name) pendingChange.names.add(c.name);
  clearTimeout(changeTimer);
  changeTimer = setTimeout(applyChange, 250);
});
async function applyChange() {
  if (st.editing || $('#modal-root').children.length) { changeTimer = setTimeout(applyChange, 700); return; }
  const c = pendingChange;
  pendingChange = null;
  if (!c) return;
  const before = new Map(st.rows.map((r) => [r.k, r.c.text]));
  let ids = c.packs;
  if (!ids) {
    await loadPacks();
    for (const id of [...st.cache.keys()]) if (!st.packs.some((p) => p.id === id)) st.cache.delete(id);
    ids = st.packs.filter((p) => !st.cache.has(p.id)).map((p) => p.id);
  }
  const scroll = list.scrollTop;
  await refresh(ids);
  if (st.view !== 'all' && !st.packs.some((p) => p.id === st.view)) { openView('all'); return; }
  list.scrollTop = scroll;
  const fresh = new Set(st.rows.filter((r) => before.size && before.get(r.k) !== r.c.text).map((r) => r.k));
  list.querySelectorAll('.mg-row').forEach((row) => { if (fresh.has(st.rows[row.dataset.i]?.k)) row.classList.add('flash'); });
  const shown = (c.packs || []).filter((id) => st.view === 'all' || id === st.view);
  const who = c.names.size ? [...c.names].join(', ') : t('mgrSomeone'); // changes from the Workshop have no name
  if (shown.length) toast(t('mgrChangedBy', who, viewName(st.view === 'all' ? shown[0] : st.view)));
}

function paintPresence() {
  if (!sock) return;
  // Header: the others (click one to go where they are), then me.
  const describe = (p) => [p.name, viewName(p.view), p.editing ? '✎' : p.sel > 1 ? t('mgrSelectedN', p.sel) : ''].filter(Boolean).join(' · ');
  const me = myName();
  $('#people', el).innerHTML = people.map((p) => `<button class="mg-av ${p.editing || p.writing ? 'editing' : ''}" data-person="${esc(p.id)}" style="--pc:${colorOf(p.name)}"
      title="${esc(`${describe(p)}\n${t('mgrGoTo')}`)}">${esc(p.name.slice(0, 1).toUpperCase())}</button>`).join('')
    + `<button class="mg-me" id="me" title="${esc(t('mgrYourName'))}"><span class="mg-av" style="--pc:${colorOf(me)}">${esc(me.slice(0, 1).toUpperCase())}</span><span class="n">${esc(me)} <small>(${esc(t('mgrYou'))})</small></span></button>`;

  // Packs column: a dot per person in that pack.
  el.querySelectorAll('.mg-pack .mg-dots').forEach((d) => d.remove());
  const byView = new Map();
  for (const p of people) { if (!byView.has(p.view)) byView.set(p.view, []); byView.get(p.view).push(p); }
  for (const [view, ps] of byView) {
    const b = el.querySelector(`.mg-pack[data-id="${CSS.escape(view)}"] small`);
    b?.insertAdjacentHTML('beforeend', `<span class="mg-dots">${ps.map((p) => `<i style="--pc:${colorOf(p.name)}" title="${esc(p.name)}"></i>`).join('')}</span>`);
  }

  // Cards: whoever has a card selected or open gets their color on it; an edit shows its text as they type.
  list.querySelectorAll('.mg-row.other').forEach((row) => {
    row.classList.remove('other', 'other-edit');
    row.style.removeProperty('--pc');
    row.querySelectorAll('.mg-who, .mg-live').forEach((x) => x.remove());
  });
  const byKey = new Map();
  for (const p of people) {
    const k = p.editing || p.focus;
    if (!k) continue;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(p);
  }
  if (byKey.size) {
    list.querySelectorAll('.mg-row').forEach((row) => {
      const r = st.rows[row.dataset.i];
      const ps = r && r.k !== st.editing && byKey.get(r.k);
      if (!ps) return;
      const editor = ps.find((p) => p.editing === r.k);
      row.classList.add('other');
      row.classList.toggle('other-edit', !!editor);
      row.style.setProperty('--pc', colorOf((editor || ps[0]).name));
      $('.mg-meta', row).insertAdjacentHTML('afterbegin', ps.map((p) => `<span class="mg-who" style="--pc:${colorOf(p.name)}">${p.editing === r.k ? '✎ ' : ''}${esc(p.name)}</span>`).join(''));
      if (editor && editor.draft && editor.draft !== r.c.text) $('.mg-text', row).insertAdjacentHTML('afterend', `<span class="mg-live" style="--pc:${colorOf(editor.name)}">${esc(editor.draft)}<i></i></span>`);
    });
  }

  // The "write a card" box: who else is writing in this pack.
  const writing = $('#liveWriting', el);
  if (writing) {
    writing.innerHTML = people.filter((p) => p.writing && p.view === st.view)
      .map((p) => `<div style="--pc:${colorOf(p.name)}"><b>✍ ${esc(t('mgrWritingNow', p.name))}</b><em>${esc(p.writing)}</em></div>`).join('');
  }

  // Details column: warn when the card I look at is being edited by someone else.
  const insp = $('#insp', el);
  insp.querySelector('.mg-busy')?.remove();
  if (st.sel.size === 1) {
    const k = [...st.sel][0];
    const editor = people.find((p) => p.editing === k);
    if (editor) insp.insertAdjacentHTML('afterbegin', `<div class="mg-busy" style="--pc:${colorOf(editor.name)}">✎ ${esc(t('mgrEditingNow', editor.name))}${editor.draft ? `<em>${esc(editor.draft)}</em>` : ''}</div>`);
  }
}

// Go where someone is: their pack, and the card they are on.
function goTo(p) {
  if (st.view !== p.view) openView(p.view);
  const k = p.editing || p.focus;
  if (!k) return;
  let i = st.rows.findIndex((r) => r.k === k);
  if (i < 0 && (st.q || st.type || st.repeats)) { st.q = ''; st.type = ''; st.repeats = false; computeRows(); renderMain(); i = st.rows.findIndex((r) => r.k === k); }
  if (i < 0) return;
  if (i >= st.shown) { st.shown = i + CHUNK; renderList(); }
  selectIndex(i);
  $(`.mg-row[data-i="${i}"]`, el)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
$('#people', el).addEventListener('click', async (e) => {
  const who = e.target.closest('[data-person]');
  if (who) { const p = people.find((x) => x.id === who.dataset.person); if (p) goTo(p); return; }
  if (!e.target.closest('#me')) return;
  const name = await sheet(`<h3>${esc(t('mgrYourName'))}</h3>
    <form class="stack"><input class="input" maxlength="24" required value="${esc(myName())}">
      <div class="row"><button type="button" class="btn grow" data-no>${esc(t('cancel'))}</button><button class="btn primary grow">${esc(t('save'))}</button></div></form>`,
  (s, close) => {
    const input = $('input', s);
    setTimeout(() => { input.focus(); input.select(); }, 60);
    $('[data-no]', s).onclick = () => close(null);
    $('form', s).onsubmit = (ev) => { ev.preventDefault(); close(input.value.trim() || null); };
  });
  if (!name) return;
  localStorage.setItem('cae.name', name);
  paintPresence();
  sendLive();
});

// ---------- chat ----------
// A strip under the top bar: the last few messages, or every message once expanded. Messages come from
// everyone with the card manager open; the server keeps the last ones, so a new page sees them too.
const CHAT_SHOWN = 3;
const chat = { list: [], open: (() => { try { return localStorage.getItem('cae.mgrChatOpen') === '1'; } catch { return false; } })(), fresh: '' };
const chatEl = $('#chat', el);
chatEl.innerHTML = `<div class="mg-chat-log" id="chatLog"></div>
  <form class="mg-chat-bar" id="chatForm" autocomplete="off">
    <button type="button" class="mg-chat-toggle" id="chatToggle"></button>
    <input class="mg-in" id="chatIn" maxlength="300" placeholder="${esc(t('mgrChatPlaceholder'))}">
    <button class="btn small accent">${esc(t('mgrChatSend'))}</button>
  </form>`;
const chatLog = $('#chatLog', chatEl);
const timeOf = (at) => new Date(at).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });
function msgHTML(m) {
  const pack = m.view && m.view !== 'all' && packOf(m.view);
  return `<div class="mg-msg ${m.name === myName() ? 'me' : ''} ${m.id === chat.fresh ? 'new' : ''}" style="--pc:${colorOf(m.name)}">
    <b>${esc(m.name)}</b><span class="t">${esc(m.text)}</span>
    ${pack ? `<button class="mg-msg-pack" data-go="${esc(m.view)}" title="${esc(pack.name)}">${esc(pack.name)}</button>` : ''}
    <time>${esc(timeOf(m.at))}</time></div>`;
}
function renderChat() {
  const shown = chat.open ? chat.list : chat.list.slice(-CHAT_SHOWN);
  chatEl.classList.toggle('open', chat.open);
  chatLog.innerHTML = shown.length ? shown.map(msgHTML).join('') : `<p class="mg-chat-empty">${esc(t('mgrChatEmpty'))}</p>`;
  const toggle = $('#chatToggle', chatEl);
  toggle.textContent = chat.open ? `▴ ${t('mgrChatLess')}` : `▾ ${t('mgrChatAll', chat.list.length)}`;
  toggle.classList.toggle('hidden', !chat.open && chat.list.length <= CHAT_SHOWN);
  if (chat.open) chatLog.scrollTop = chatLog.scrollHeight;
}
function setChatOpen(open) {
  chat.open = open;
  try { localStorage.setItem('cae.mgrChatOpen', open ? '1' : '0'); } catch { /* private mode */ }
  renderChat();
}
$('#chatToggle', chatEl).onclick = () => setChatOpen(!chat.open);
chatLog.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { openView(go.dataset.go); return; }
  if (!chat.open && chat.list.length > CHAT_SHOWN) setChatOpen(true);
});
$('#chatForm', chatEl).onsubmit = (e) => {
  e.preventDefault();
  const input = $('#chatIn', chatEl);
  const text = input.value.trim();
  if (!text || !sock?.connected) return;
  sock.emit('mgr:chat', { text });
  input.value = '';
};
$('#chatIn', chatEl).addEventListener('keydown', (e) => { if (e.key === 'Escape') e.target.blur(); });
sock?.on('mgr:chatlog', (list) => { chat.list = Array.isArray(list) ? list : []; renderChat(); });
sock?.on('mgr:chat', (m) => {
  chat.list.push(m);
  if (chat.list.length > 200) chat.list.shift();
  chat.fresh = m.id;
  renderChat();
  chat.fresh = '';
});
sock?.on('mgr:chaterror', (code) => toast(tErr(code), 'err'));
renderChat();

// ---------- start ----------
// #pack=<id> opens a pack; &invite=<token> (a share link) also makes this device one of its editors.
const fromHash = new URLSearchParams(location.hash.slice(1));
if (fromHash.get('pack')) st.view = fromHash.get('pack');
if (fromHash.get('pack') && fromHash.get('invite')) st.invite = { pack: fromHash.get('pack'), token: fromHash.get('invite') };
renderAll();
loadEverything().then(async () => {
  await joinFromLink();
  if (st.view !== 'all' && !st.cache.has(st.view)) openView('all');
});
