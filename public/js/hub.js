// "All pages" (/hub.html): every page of the app and every setting, in one place, with what this
// visitor may do and a few live numbers. Settings for this device (language, name, codes) change here;
// server settings link to the control panel.
import { t, tErr, getLang, setLang } from './i18n.js';
import { $, esc, h, ICONS, toast } from './ui.js';

const WS_CODE = 'cae.workshopCode';
const ADMIN_KEY = 'cae.adminKey';
const get = (k, store = localStorage) => { try { return store.getItem(k) || ''; } catch { return ''; } };
const set = (k, v, store = localStorage) => { try { if (v) store.setItem(k, v); else store.removeItem(k); } catch { /* private mode */ } };

let info = null;
async function load() {
  const headers = {};
  if (get(WS_CODE)) headers['x-workshop-code'] = get(WS_CODE);
  if (get(ADMIN_KEY, sessionStorage)) headers['x-admin-key'] = get(ADMIN_KEY, sessionStorage);
  try { info = await (await fetch('/api/hub', { headers })).json(); } catch { info = info || {}; }
  render();
}

const tag = (text, cls = '') => `<span class="${cls}">${esc(text)}</span>`;
const tile = ({ ico, title, sub, text, status = '', actions = '', main = false, extra = '' }) => `
  <article class="hub-tile ${main ? 'main' : ''}">
    <div class="hub-head"><div class="hub-ico">${ico}</div><h3>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</h3></div>
    ${text ? `<p>${text}</p>` : ''}
    ${status ? `<div class="hub-status">${status}</div>` : ''}
    ${extra}
    ${actions ? `<div class="hub-actions">${actions}</div>` : ''}
  </article>`;
const section = (title, tiles) => `<section class="hub-sec"><h2>${esc(title)}</h2><div class="hub-grid">${tiles.join('')}</div></section>`;
const link = (href, label, cls = '', blank = false) => `<a class="btn small ${cls}" href="${esc(href)}"${blank ? ' target="_blank" rel="noopener"' : ''}>${esc(label)}</a>`;
const duration = (ms) => { const m = Math.floor(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

function render() {
  const i = info || {};
  const ready = !!info;
  document.title = `${t('hubTitle')} · ${t('appName')}`;
  const el = h(`<div class="hub">
    <header class="hub-top">
      <a class="back" href="/">${ICONS.back}${esc(t('mgrBackToGame'))}</a>
      <h1>${esc(t('hubTitle'))}</h1>
      <span class="grow"></span>
      <div class="lang-toggle" id="lang"><button data-lang="en">EN</button><button data-lang="fr">FR</button></div>
      <p>${esc(t('hubIntro'))}</p>
    </header>

    ${section(t('hubPlay'), [
    tile({
      main: true, ico: '🎲', title: t('hubGame'), text: esc(t('hubGameText')),
      status: ready ? tag(t('hubOpenGames', i.publicGames || 0), i.publicGames ? 'good' : '') + tag(t('hubActiveGames', i.activeGames || 0)) : '',
      actions: link('/', t('hubGameGo'), 'primary'),
    }),
    tile({
      ico: ICONS.tv, title: t('hubTv'), text: esc(t('hubTvText')),
      extra: `<form class="hub-row" id="tvForm"><input class="input code" id="tvCode" maxlength="4" placeholder="ABCD" autocomplete="off" autocapitalize="characters" required>
        <button class="btn small accent">${esc(t('hubTvGo'))}</button></form>`,
    }),
    tile({
      ico: '🖼️', title: t('hubSlides'), text: esc(t('hubSlidesText')),
      actions: link('/slideshow.html?lang=fr', `${t('hubSlidesGo')} · FR`, '', true) + link('/slideshow.html?lang=en', `${t('hubSlidesGo')} · EN`, '', true),
    }),
  ])}

    ${section(t('hubCards'), [
    tile({
      main: true, ico: ICONS.library, title: t('mgrTitle'), text: esc(t('hubManagerText')),
      status: ready ? tag(t('mgrTotal', i.packs || 0, i.cards || 0)) + (i.managers ? tag(t('hubPeopleHere', i.managers), 'good') : '')
        + (i.admin ? tag(t('mgrAdmin'), 'warn') : i.workshop ? tag(t('mgrOwnOnly')) : tag(t('hubReadOnly'), 'bad')) : '',
      actions: link('/cards.html', t('hubManagerGo'), 'primary'),
    }),
    tile({
      main: true, ico: '🏆', title: t('hallTitle'), text: esc(t('hubHallText')),
      actions: link('/hall.html', t('hubHallGo'), 'primary'),
    }),
    tile({
      main: true, ico: '🎖️', title: t('plTitle'), text: esc(t('hubPlayersText')),
      actions: link('/players.html', t('hubPlayersGo'), 'primary'),
    }),
    tile({
      ico: ICONS.pen, title: t('hubWorkshop'), sub: t('hubWorkshopSub'), text: esc(t('hubWorkshopText')),
      actions: link('/#/workshop', t('hubWorkshopGo')),
    }),
  ])}

    ${section(t('hubMine'), [
    tile({
      ico: '🌐', title: t('hubLanguage'), text: esc(t('hubLanguageText')),
      extra: `<div class="lang-toggle" id="lang2"><button data-lang="en">English</button><button data-lang="fr">Français</button></div>`,
    }),
    tile({
      ico: '🙂', title: t('hubName'), text: esc(t('hubNameText')),
      extra: `<form class="hub-row" id="nameForm"><input class="input" id="name" maxlength="20" value="${esc(get('cae.name'))}" placeholder="${esc(t('yourName'))}">
        <button class="btn small accent">${esc(t('save'))}</button></form>`,
    }),
    tile({
      ico: '🔑', title: t('wsLockTitle'), text: esc(t('hubCodeText')),
      status: ready ? (i.local || !i.workshopOn ? tag(t('hubCodeNotNeeded'), 'good') : i.workshop ? tag(t('hubCodeOk'), 'good') : tag(t('hubCodeMissing'), 'bad')) : '',
      extra: ready && !i.local && i.workshopOn ? `<form class="hub-row" id="codeForm"><input class="input code" id="code" maxlength="4" placeholder="ABCD" autocomplete="off" value="${esc(get(WS_CODE))}">
        <button class="btn small accent">${esc(t('unlock'))}</button>${get(WS_CODE) ? `<button type="button" class="btn small ghost" id="forgetCode">${esc(t('hubForget'))}</button>` : ''}</form>` : '',
    }),
  ])}

    ${section(t('hubServer'), [
    tile({
      main: true, ico: '🛠️', title: t('hubPanel'), text: esc(t('hubPanelText')),
      status: ready ? (i.admin ? tag(i.local ? t('hubAdminLan') : t('hubAdminKey'), 'good') : tag(t('hubAdminNeeded'), 'warn'))
        + (i.setupOpen ? tag(t('hubSetupOpen'), 'bad') : '') : '',
      actions: link('/admin.html', t('hubPanelGo'), 'primary')
        + (get(ADMIN_KEY, sessionStorage) ? `<button class="btn small ghost" id="forgetAdmin">${esc(t('hubForgetAdmin'))}</button>` : ''),
    }),
    tile({
      ico: '🛡️', title: t('hubAccess'), text: esc(t('hubAccessText')),
      extra: ready ? `<ul class="hub-list">
        <li><span>${esc(t('hubSitePassword'))}</span><b class="${i.passwordOn ? 'on' : 'off'}">${esc(i.passwordOn ? t('hubOn') : t('hubOff'))}</b></li>
        <li><span>${esc(t('wsLockTitle'))}</span><b class="${i.workshopOn ? 'on' : 'off'}">${esc(i.workshopOn ? (i.workshopCode || t('hubOn')) : t('hubOff'))}</b></li>
        <li><span>${esc(t('hubAdminPassword'))}</span><b class="${i.setupOpen ? 'off' : 'on'}">${esc(i.adminFromEnv ? 'ADMIN_KEY' : i.setupOpen ? t('hubNotSet') : t('hubSet'))}</b></li>
        <li><span>${esc(t('hubYouAre'))}</span><b>${esc(i.local ? t('hubOnLan') : t('hubOutside'))}</b></li>
        ${i.uptime ? `<li><span>${esc(t('hubUptime'))}</span><b>${esc(duration(i.uptime))}</b></li>` : ''}
      </ul>` : '',
      actions: link('/admin.html', t('hubChange')),
    }),
  ])}

    ${section(t('hubDev'), [
    tile({
      ico: '📱', title: t('hubSim'), text: esc(t('hubSimText')),
      status: ready ? (i.dev ? tag(i.devKeyRequired ? t('hubDevKey') : t('hubDevOn'), i.devKeyRequired ? 'warn' : 'good') : tag(t('hubDevOff'))) : '',
      actions: i.dev ? link('/dev.html', t('hubSimGo'), '', true) : '',
    }),
    tile({
      ico: '💓', title: t('hubHealth'), text: `${esc(t('hubHealthText'))} <code class="hub-code">/healthz</code>`,
      actions: link('/healthz', t('hubHealthGo'), '', true),
    }),
  ])}
  </div>`);

  // Language: both toggles.
  el.querySelectorAll('[data-lang]').forEach((b) => {
    b.classList.toggle('on', b.dataset.lang === getLang());
    b.onclick = () => { setLang(b.dataset.lang); render(); };
  });
  $('#tvForm', el).onsubmit = (e) => {
    e.preventDefault();
    const code = $('#tvCode', el).value.trim().toUpperCase();
    if (/^[A-Z]{4}$/.test(code)) window.open(`/?watch=${code}`, '_blank', 'noopener');
    else toast(tErr('room_not_found'), 'err');
  };
  $('#nameForm', el).onsubmit = (e) => {
    e.preventDefault();
    set('cae.name', $('#name', el).value.trim());
    toast(t('mgrSaved'));
  };
  $('#codeForm', el)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('#code', el).value.trim().toUpperCase();
    try {
      const res = await fetch('/api/workshop/unlock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'wrong_code');
      set(WS_CODE, code);
      toast(t('hubCodeOk'));
      load();
    } catch (err) { toast(tErr(err.message), 'err'); }
  });
  $('#forgetCode', el)?.addEventListener('click', () => { set(WS_CODE, ''); toast(t('mgrSaved')); load(); });
  $('#forgetAdmin', el)?.addEventListener('click', () => { set(ADMIN_KEY, '', sessionStorage); toast(t('mgrSaved')); load(); });

  const app = $('#app');
  app.replaceChildren(el);
}

render();
load();
setInterval(() => { if (!document.hidden && !document.activeElement?.matches('input')) load(); }, 10000);
