// Admin control panel: every game on this server and its status, refreshed every 2 seconds.
// Open from the computer running the server, or anywhere else with the server's ADMIN_KEY.
import { $, esc, avatar, toast } from './ui.js';

const REFRESH_MS = 2000;
const KEY_STORE = 'cae.adminKey';
const PHASES = { lobby: 'Lobby', playing: 'Playing', judging: 'Judging', roundEnd: 'Round over', gameOver: 'Game over' };
const STYLE_NAMES = { classic: 'Classic', lounge: 'Lounge Jazz', arcade: '8-bit Arcade', chill: 'Chill', silly: 'Silly Chase', edm: 'EDM', vibes: 'Good Vibes' };
const IDLE_MS = 10 * 60 * 1000;

const app = $('#app');
const ui = { showIdle: localStorage.getItem('cae.admin.idle') === '1', lastOk: 0, data: null, key: sessionStorage.getItem(KEY_STORE) || '' };

const ago = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min ago`;
};
const duration = (ms) => {
  const m = Math.floor(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const blackText = (text) => esc(text).replace(/_/g, '<u>______</u>');

function keyForm(configured) {
  app.innerHTML = `<div class="adm"><div class="panel adm-key">
    <h3>Control panel</h3>
    <p class="muted" style="margin-top:-4px">${configured
      ? 'Enter the admin key this server was started with.'
      : 'Open this page on the computer running the server, or start the server with an <code>ADMIN_KEY</code> to use it from elsewhere.'}</p>
    ${configured ? `<form class="stack" id="kf"><input class="input" id="k" type="password" autocomplete="current-password" placeholder="Admin key" required>
      <button class="btn primary block">Unlock</button></form>` : ''}
  </div></div>`;
  $('#kf')?.addEventListener('submit', (e) => {
    e.preventDefault();
    ui.key = $('#k').value;
    sessionStorage.setItem(KEY_STORE, ui.key);
    refresh();
  });
}

function room(r, now) {
  const humans = r.players.filter((p) => !p.bot);
  const players = r.players.map((p) => `<li class="${p.connected ? '' : 'off'}">
      <span class="dot" title="${p.connected ? 'online' : 'offline'}"></span>${avatar(p.name)}<span class="n">${esc(p.name)}</span>
      ${p.host ? '<span class="t host">host</span>' : ''}${p.czar ? '<span class="t czar">czar</span>' : ''}${p.played ? '<span class="t played">played</span>' : ''}
      ${p.bot ? '<span class="t">bot</span>' : ''}<b class="pts">${p.score}</b></li>`).join('');
  const s = r.settings;
  const pills = [
    ...s.packs.map((name) => `<span class="on">${esc(name)}</span>`),
    `<span>to ${s.scoreToWin} pts</span>`, `<span>${s.handSize} cards</span>`, `<span>${s.blanks} blanks</span>`,
    `<span class="${s.rando ? 'on' : ''}">Rando ${s.rando ? 'on' : 'off'}</span>`, `<span class="${s.redraw ? 'on' : ''}">Reboot ${s.redraw ? 'on' : 'off'}</span>`,
    `<span class="${s.cardEditing ? 'on' : ''}">Card editing ${s.cardEditing ? 'on' : 'off'}</span>`,
    `<span class="on">♪ ${esc(STYLE_NAMES[s.musicStyle] || s.musicStyle)}</span>`,
  ].join('');
  const nonCzar = r.players.filter((p) => !p.czar).length;
  let line = '';
  if (r.phase === 'playing') line = `Czar <b>${esc(r.czar || '?')}</b> · played <b>${r.submissions}/${nonCzar}</b>${r.waitingFor.length ? ` · waiting on <b>${esc(r.waitingFor.join(', '))}</b>` : ''}`;
  else if (r.phase === 'judging') line = `<b>${esc(r.czar || '?')}</b> is judging ${r.submissions} cards`;
  else if (r.phase === 'roundEnd') line = `<b>${esc(r.winner || '?')}</b> won the round`;
  else if (r.phase === 'gameOver') line = r.gameWinner ? `<b>${esc(r.gameWinner)}</b> won the game` : 'Game ended';
  else line = `Waiting for <b>${esc(r.host || 'the host')}</b> to start · ${humans.length} player${humans.length === 1 ? '' : 's'}`;
  const lib = r.library ? ` · library: ${r.library.inLibrary} in, ${r.library.edited} edited, ${r.library.created} new, ${r.library.removed} removed` : '';
  const idle = now - r.lastActive > IDLE_MS;
  return `<article class="adm-room p-${r.phase} ${idle ? 'idle' : ''}">
    <div class="adm-head"><span class="adm-code">${esc(r.code)}</span>
      <span class="adm-badge">${PHASES[r.phase] || r.phase}${r.round && r.phase !== 'lobby' ? ` · round ${r.round}` : ''}</span>
      <span class="lang">${esc(r.lang.toUpperCase())}</span></div>
    ${r.black ? `<div class="adm-black">${blackText(r.black.text)}${r.black.pick > 1 ? `<small>Pick ${r.black.pick}</small>` : ''}</div>` : ''}
    <div class="adm-line">${line}${lib}</div>
    <ul class="adm-players">${players || '<li class="off">No players</li>'}</ul>
    <div class="adm-pills">${pills}</div>
    <div class="adm-foot">
      <span>active ${ago(now - r.lastActive)}</span><span>· created ${ago(now - r.createdAt)}</span>
      <span>· TV ${r.screens}</span>${r.decks ? `<span>· deck ${r.decks.black} black / ${r.decks.white} white left</span>` : ''}
      <span class="grow"></span>
      <a href="/?watch=${encodeURIComponent(r.code)}" target="_blank" rel="noopener">Watch</a>
      <button data-copy="${esc(r.code)}">Copy invite</button>
    </div>
  </article>`;
}

function render() {
  const d = ui.data;
  if (!d) return;
  const now = d.server.now + (Date.now() - ui.lastOk);
  const sv = d.server;
  // Games in progress first, then the rest by most recent activity.
  const inProgress = (r) => (r.phase === 'lobby' || r.phase === 'gameOver' ? 1 : 0);
  const rooms = d.rooms
    .filter((r) => ui.showIdle || r.players.some((p) => p.connected && !p.bot) || r.phase !== 'lobby')
    .sort((a, b) => inProgress(a) - inProgress(b) || b.lastActive - a.lastActive);
  const hidden = d.rooms.length - rooms.length;
  const stat = (n, label) => `<div class="adm-stat"><b>${n}</b><small>${label}</small></div>`;
  const scrollY = window.scrollY;
  app.innerHTML = `<div class="adm">
    <div class="adm-top">
      <h1>Control panel</h1>
      <span class="adm-live ${Date.now() - ui.lastOk > REFRESH_MS * 3 ? 'off' : ''}"><i></i>${Date.now() - ui.lastOk > REFRESH_MS * 3 ? 'connection lost' : 'live'}</span>
      <span class="grow"></span>
      <label><input type="checkbox" id="idle" ${ui.showIdle ? 'checked' : ''}> Show empty lobbies${hidden ? ` (${hidden})` : ''}</label>
    </div>
    <div class="adm-stats">
      ${stat(sv.activeGames, 'games in progress')}${stat(sv.rooms, 'rooms')}${stat(`${sv.playersOnline}/${sv.players}`, 'players online')}
      ${stat(sv.bots, 'bots')}${stat(sv.screens, 'TV screens')}${stat(sv.connections, 'connections')}
      ${stat(duration(sv.now - sv.startedAt), 'uptime')}${stat(`${sv.memoryMB} MB`, 'memory')}${stat(sv.communityCards, 'community cards')}
    </div>
    <div class="adm-flags adm-pills">
      <span class="on">Node ${esc(sv.node)}</span>
      <span class="${sv.production ? 'on' : ''}">${sv.production ? 'production' : 'development'}</span>
      <span class="${sv.devMode ? 'on' : ''}">dev tools ${sv.devMode ? 'available' : 'off'}</span>
    </div>
    ${rooms.length ? `<div class="adm-grid">${rooms.map((r) => room(r, now)).join('')}</div>`
      : `<div class="adm-empty">No games right now.${hidden ? ` ${hidden} empty lobb${hidden === 1 ? 'y is' : 'ies are'} hidden.` : ''}</div>`}
  </div>`;
  window.scrollTo(0, scrollY);
  $('#idle').onchange = (e) => { ui.showIdle = e.target.checked; localStorage.setItem('cae.admin.idle', ui.showIdle ? '1' : '0'); render(); };
  app.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = async () => {
      const url = `${location.origin}/?room=${b.dataset.copy}`;
      try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast(url); }
    };
  });
}

async function refresh() {
  try {
    const res = await fetch('/api/admin/status', { headers: ui.key ? { 'x-admin-key': ui.key } : {}, cache: 'no-store' });
    if (res.status === 401) {
      const body = await res.json().catch(() => ({}));
      if (ui.key) { sessionStorage.removeItem(KEY_STORE); ui.key = ''; toast('Wrong admin key', 'err'); }
      ui.data = null;
      keyForm(body.keyConfigured);
      return;
    }
    ui.data = await res.json();
    ui.lastOk = Date.now();
  } catch { /* keep the last data and show "connection lost" */ }
  render();
}

refresh();
setInterval(() => { if (ui.data || ui.key) refresh(); }, REFRESH_MS);
