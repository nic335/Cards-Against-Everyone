// Admin control panel: every game on this server and its status, refreshed every 2 seconds.
// Open from the LAN (see server/access.js), or anywhere else with the admin key (ADMIN_KEY or the
// password chosen here). First run: /admin.html?pass=12341234 opens it once, to choose that password.
// The Access section (site password, Workshop code) sits outside the 2-second refresh, so typing isn't lost.
import { $, esc, avatar, toast } from './ui.js';

const REFRESH_MS = 2000;
const KEY_STORE = 'cae.adminKey';
const PHASES = { lobby: 'Lobby', playing: 'Playing', judging: 'Judging', roundEnd: 'Round over', gameOver: 'Game over' };
const STYLE_NAMES = { classic: 'Classic', lounge: 'Lounge Jazz', arcade: '8-bit Arcade', chill: 'Chill', silly: 'Silly Chase', edm: 'EDM', vibes: 'Good Vibes' };
const IDLE_MS = 10 * 60 * 1000;

const app = $('#app');
// The setup password is read once and taken out of the address bar (and the history).
const params = new URLSearchParams(location.search);
const setupPass = params.get('pass') || '';
if (params.has('pass')) {
  params.delete('pass');
  history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : '') + location.hash);
}
const ui = { addrForm: localStorage.getItem('cae.admin.addr') || 'auto', onlineOnly: localStorage.getItem('cae.admin.online') !== '0', openConn: '', showIdle: localStorage.getItem('cae.admin.idle') === '1', lastOk: 0, data: null, key: sessionStorage.getItem(KEY_STORE) || '' };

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
const bytes = (n) => {
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n < 10 ? 2 : 1)} ${units[i]}`;
};
// "Chrome · Windows" from a user agent (enough to tell devices apart, not a full parser).
function deviceOf(ua) {
  if (!ua) return 'Unknown';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung' : /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /CrKey/.test(ua) ? 'Chromecast' : /curl|node|axios|python|Go-http/i.test(ua) ? ua.split(/[ /]/)[0] : 'Other';
  const os = /CrKey/.test(ua) ? 'TV' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

// ---------- System: CPU, memory, responsiveness, traffic, network, disk (from server/monitor.js) ----------
const pct = (n) => (n == null ? '—' : `${n < 10 ? n.toFixed(1) : Math.round(n)}%`);
const rate = (n) => (n == null ? '—' : `${bytes(Math.max(0, n))}/s`);
// A small graph of the last 5 minutes (values over time, scaled to the largest or to max).
function spark(values, max, cls = '') {
  const v = values.map((x) => (Number.isFinite(x) ? x : 0));
  if (v.length < 2) return '<svg class="adm-spark" viewBox="0 0 120 32"></svg>';
  const top = Math.max(max || 0, ...v) || 1;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * 120).toFixed(1)},${(31 - (x / top) * 29).toFixed(1)}`).join(' ');
  return `<svg class="adm-spark ${cls}" viewBox="0 0 120 32" preserveAspectRatio="none"><polygon points="0,32 ${pts} 120,32"/><polyline points="${pts}"/></svg>`;
}
const bar = (used, total, cls = '') => (used != null && total ? `<div class="adm-bar ${cls}"><i style="width:${Math.min(100, (used / total) * 100).toFixed(1)}%"></i></div>` : '');
const level = (v, warn, bad) => (v == null ? '' : v >= bad ? 'bad' : v >= warn ? 'warn' : 'good');
function system(m) {
  if (!m?.now) return '<h3>System</h3><p class="adm-note muted">Collecting the first numbers…</p>';
  const { info, now, history } = m;
  const h = (k) => history.map((s) => s[k]);
  const cores = now.cpuLimit || info.cores;
  const cpuShare = now.cpu / cores; // % of what the server may use
  const tile = (cls, title, big, lines, graph) => `<div class="adm-sys ${cls}"><small>${title}</small><b>${big}</b>${lines.filter(Boolean).map((l) => `<span>${l}</span>`).join('')}${graph || ''}</div>`;
  return `<div class="adm-conn-head"><h3>System</h3>
      <span class="muted">${esc(info.docker ? 'Docker container' : 'Not in a container')} · ${esc(info.hostname)} · ${esc(info.platform)} · Node ${esc(info.node)} · last 5 minutes</span></div>
    <div class="adm-sys-grid">
      ${tile(level(cpuShare, 60, 85), 'CPU · game server', pct(cpuShare), [
    `${pct(now.cpu)} of one core · ${now.cpuLimit ? `limit ${+now.cpuLimit.toFixed(2)} cores` : `${info.cores} cores`}`,
    now.cpuCtr != null ? `Container ${pct(now.cpuCtr / cores)}` : '',
    now.cpuHost != null ? `Whole machine ${pct(now.cpuHost)}` : '',
  ], spark(h('cpu'), 100))}
      ${tile(level(now.memCtrLimit ? now.memCtr / now.memCtrLimit * 100 : 0, 75, 90), 'Memory · game server', bytes(now.rss), [
    `JavaScript ${bytes(now.heapUsed)} of ${bytes(now.heapTotal)}`,
    now.memCtr != null ? `Container ${bytes(now.memCtr)}${now.memCtrLimit ? ` of ${bytes(now.memCtrLimit)}` : ' (no limit)'}${bar(now.memCtr, now.memCtrLimit)}` : '',
    `Machine ${bytes(info.totalMem - now.freeMem)} of ${bytes(info.totalMem)} used${bar(info.totalMem - now.freeMem, info.totalMem)}`,
  ], spark(h('rss')))}
      ${tile(level(now.lagMax, 50, 200), 'Responsiveness', `${now.lagMax} ms`, [
    `Slowest delay (avg ${now.lag} ms) before the server could answer. Under 50 ms feels instant.`,
  ], spark(h('lagMax'), 50))}
      ${tile('', 'Traffic · game', `${now.rps} req/s`, [
    `↓ ${rate(now.appIn)} · ↑ ${rate(now.appOut)}`,
    `${now.sockets} live connection${now.sockets === 1 ? '' : 's'}`,
  ], spark(h('rps')))}
      ${tile('', info.docker ? 'Network · container' : 'Network · machine', now.netIn != null ? `↓ ${rate(now.netIn)}` : '—', [
    now.netIn != null ? `↑ ${rate(now.netOut)}` : 'Not available on this system (needs Linux).',
  ], now.netIn != null ? spark(history.map((s) => (s.netIn || 0) + (s.netOut || 0))) : '')}
      ${tile(info.disk ? level((1 - info.disk.free / info.disk.total) * 100, 85, 95) : '', 'Disk · saved data', info.disk ? `${bytes(info.disk.free)} free` : '—', [
    info.disk ? `of ${bytes(info.disk.total)}${bar(info.disk.total - info.disk.free, info.disk.total)}` : 'Not available.',
    'Cards, packs and settings are saved here.',
  ])}
      ${tile('', 'Machine', `${info.cores} cores`, [
    esc(info.cpuModel),
    `${bytes(info.totalMem)} memory · ${esc(info.arch)}`,
    info.platform.startsWith('Windows') ? '' : `Load ${now.load.toFixed(2)} (1 min)`,
    info.cgroup ? `Container limits read from cgroup ${info.cgroup}` : '',
  ])}
    </div>`;
}

// The address as chosen with the IPv4 / IPv6 switch (each address keeps its own form when the other
// one does not exist, e.g. a real IPv6 address has no IPv4 form).
function addressHTML(c) {
  const shown = ui.addrForm === '4' ? c.v4 || c.address : ui.addrForm === '6' ? c.v6 || c.address : c.address;
  const fam = shown.includes(':') ? 'IPv6' : shown.includes('.') ? 'IPv4' : '';
  return `<code>${esc(shown)}</code>${fam ? ` <span class="adm-tag">${fam}</span>` : ''}<small>${esc(c.scope || '')}</small>`;
}

// Every visitor (address + browser): name(s), where they are now, requests and data, open connections.
function connections(list, now) {
  const shown = ui.onlineOnly ? list.filter((c) => c.online) : list;
  const online = list.filter((c) => c.online).length;
  const sum = (k) => list.reduce((n, c) => n + c[k], 0);
  const rows = shown.map((c) => {
    const open = ui.openConn === c.id;
    const names = c.names.length ? c.names.map((n) => `<b>${esc(n)}</b>`).join(', ') : '<span class="muted">no name</span>';
    return `<tr class="${c.online ? '' : 'off'} ${open ? 'open' : ''}" data-conn="${esc(c.id)}">
        <td><i class="adm-dot"></i></td>
        <td class="who">${names}${c.you ? ' <span class="adm-tag you">you</span>' : ''}${c.local ? ' <span class="adm-tag">LAN</span>' : ''}</td>
        <td class="addr">${addressHTML(c)}</td>
        <td>${esc(deviceOf(c.ua))}</td>
        <td>${c.where.length ? c.where.map((w) => `<span class="adm-tag where">${esc(w)}</span>`).join(' ') : '<span class="muted">—</span>'}</td>
        <td class="num"><b>${c.requests}</b><small>${c.api} API · ${c.pages} pages${c.errors ? ` · <span class="bad">${c.errors} errors</span>` : ''}</small></td>
        <td class="num"><b>${c.messages}</b><small>${c.sockets} open</small></td>
        <td class="num"><b>↓ ${bytes(c.bytesIn)}</b><small>↑ ${bytes(c.bytesOut)}</small></td>
        <td class="num"><b>${c.online ? 'now' : ago(now - c.lastSeen)}</b><small>since ${ago(now - c.firstSeen).replace(' ago', '')}</small></td>
      </tr>
      ${open ? `<tr class="adm-conn-more"><td></td><td colspan="8">
        <div><b>Browser</b> <code>${esc(c.ua || 'none')}</code></div>
        <div><b>Devices</b> ${c.devices} · <b>Most used</b> ${c.topPaths.map((p) => `<code>${esc(p.path)}</code> ×${p.count}`).join(' · ') || '—'}</div>
      </td></tr>` : ''}`;
  }).join('');
  return `<div class="adm-conn-head"><h3>Connections</h3>
      <span class="muted">${online} online · ${list.length} in the last 24 h · ${sum('requests')} requests · ↓ ${bytes(sum('bytesIn'))} ↑ ${bytes(sum('bytesOut'))}</span>
      <span class="grow"></span>
      <div class="adm-seg" id="addrForm" title="How to show addresses">${[['auto', 'As seen'], ['4', 'IPv4'], ['6', 'IPv6']].map(([v, l]) => `<button data-af="${v}" class="${ui.addrForm === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <label><input type="checkbox" id="onlineOnly" ${ui.onlineOnly ? 'checked' : ''}> Online only</label></div>
    <p class="adm-note muted">One line per address and browser. Requests count pages, files and API calls; messages are live game and card-manager updates. Click a line for details.</p>
    <div class="adm-conn-wrap"><table class="adm-conns">
      <thead><tr><th></th><th>Name</th><th>Address</th><th>Device</th><th>Now in</th><th class="num">Requests</th><th class="num">Messages</th><th class="num">Data (in / out)</th><th class="num">Last seen</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="9" class="muted">Nobody right now.</td></tr>'}</tbody>
    </table></div>`;
}

const blackText = (text) => esc(text).replace(/_/g, '<u>______</u>');

// The server's answer tells whether a password exists (configured) and whether the setup link works
// (setup). An answer without them comes from an older server, or from something in front of it.
const UPDATE_HINT = 'Update it on the machine that runs it (<code>git pull</code>, then <code>docker compose up -d --build</code>), then open <code>/admin.html?pass=12341234</code> again.';
function keyForm(configured, setup, problem) {
  let text;
  if (problem === 'old') text = `This server is running an older version, without the first-run setup link. ${UPDATE_HINT}`;
  else if (configured) text = 'Enter the admin password.';
  else if (setup) text = 'No admin password yet. Open this page on the computer running the server, or once with <code>/admin.html?pass=</code> and the setup password, to choose one.';
  else if (setup === undefined) text = `The server did not say whether it can be set up: it is running an older version, or a proxy or tunnel in front of it answered instead. If it is an older version: ${UPDATE_HINT.charAt(0).toLowerCase()}${UPDATE_HINT.slice(1)}`;
  else text = 'Open this page on the computer running the server, or start the server with an <code>ADMIN_KEY</code> to use it from elsewhere.';
  app.innerHTML = `<div class="adm"><div class="panel adm-key">
    <h3>Control panel</h3>
    <p class="muted" style="margin-top:-4px">${text}</p>
    ${configured ? `<form class="stack" id="kf"><input class="input" id="k" type="password" autocomplete="current-password" placeholder="Admin password" required>
      <button class="btn primary block">Unlock</button></form>` : ''}
  </div></div>`;
  $('#kf')?.addEventListener('submit', (e) => {
    e.preventDefault();
    ui.key = $('#k').value;
    sessionStorage.setItem(KEY_STORE, ui.key);
    refresh();
  });
}

// First run: the setup password from the link lets this browser choose the real admin password.
const SETUP_ERRORS = {
  wrong_setup_pass: 'That setup password is wrong.',
  setup_closed: 'An admin password is already set.',
  too_many_attempts: 'Too many tries. Wait 15 minutes.',
  invalid_admin_key: 'Use 8 to 128 characters.',
};
const setupCall = (body) => fetch('/api/admin/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async (r) => ({ ok: r.ok, status: r.status, ...(await r.json().catch(() => ({}))) }))
  .catch(() => ({ ok: false, error: 'network' }));
async function setupForm() {
  const check = await setupCall({ pass: setupPass });
  // No setup endpoint at all: the server predates the setup link.
  if (check.status === 404) return keyForm(false, false, 'old');
  if (!check.ok) {
    toast(SETUP_ERRORS[check.error] || 'Could not open the setup', 'err');
    return refresh(false);
  }
  app.innerHTML = `<div class="adm"><div class="panel adm-key">
    <h3>Choose the admin password</h3>
    <p class="muted" style="margin-top:-4px">The setup link works only this once. From now on, this password opens the control panel from outside your LAN.</p>
    <form class="stack" id="sf">
      <input class="input" id="nk" type="password" autocomplete="new-password" minlength="8" maxlength="128" placeholder="New admin password (8+ characters)" required>
      <input class="input" id="nk2" type="password" autocomplete="new-password" placeholder="Type it again" required>
      <button class="btn primary block">Save and open</button>
    </form>
  </div></div>`;
  $('#sf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('#nk').value;
    if (key !== $('#nk2').value) return toast('The two passwords differ.', 'err');
    const res = await setupCall({ pass: setupPass, newKey: key });
    if (!res.ok) return toast(SETUP_ERRORS[res.error] || 'Could not save', 'err');
    ui.key = key;
    sessionStorage.setItem(KEY_STORE, key);
    toast('Admin password saved');
    refresh(false);
  });
}

function room(r, now) {
  const humans = r.players.filter((p) => !p.bot);
  const players = r.players.map((p) => `<li class="${p.connected ? '' : 'off'}">
      <span class="dot" title="${p.connected ? 'online' : 'offline'}"></span>${avatar(p.name)}<span class="n">${esc(p.name)}</span>
      ${p.host ? '<span class="t host">host</span>' : ''}${p.czar ? '<span class="t czar">czar</span>' : ''}${p.played ? '<span class="t played">played</span>' : ''}
      ${p.bot ? '<span class="t">bot</span>' : ''}<b class="pts">${p.score}</b></li>`).join('');
  const s = r.settings;
  const pres = r.game === 'president';
  const lc = r.game === 'lastcard';
  const dom = r.game === 'dominoes';
  const pills = dom ? [
    '<span class="on">Dominoes</span>', `<span>to ${s.target} pts</span>`, `<span>max ${s.maxPlayers} players</span>`,
    `<span class="on">${s.mode === 'block' ? 'Block game' : 'Draw game'}</span>`,
    `<span>${s.turnTime ? `${s.turnTime} s per turn` : 'no time limit'}</span>`, `<span class="${s.public ? 'on' : ''}">${s.public ? 'Public' : 'Private'}</span>`,
    `<span class="on">♪ ${esc(STYLE_NAMES[s.musicStyle] || s.musicStyle)}</span>`,
  ].join('') : lc ? [
    '<span class="on">Last Card</span>', `<span>${s.target ? `to ${s.target} pts` : 'one hand'}</span>`, `<span>${s.handSize} cards</span>`, `<span>max ${s.maxPlayers} players</span>`,
    `<span class="${s.stacking ? 'on' : ''}">Stacking ${s.stacking ? 'on' : 'off'}</span>`, `<span class="${s.challenge ? 'on' : ''}">+4 challenge ${s.challenge ? 'on' : 'off'}</span>`,
    `<span class="${s.drawUntil ? 'on' : ''}">Draw until playable ${s.drawUntil ? 'on' : 'off'}</span>`,
    `<span>${s.turnTime ? `${s.turnTime} s per turn` : 'no time limit'}</span>`, `<span class="${s.public ? 'on' : ''}">${s.public ? 'Public' : 'Private'}</span>`,
    `<span class="on">♪ ${esc(STYLE_NAMES[s.musicStyle] || s.musicStyle)}</span>`,
  ].join('') : pres ? [
    '<span class="on">Asshole / President</span>', `<span>${s.rounds} rounds</span>`, `<span>max ${s.maxPlayers} players</span>`,
    `<span class="${s.swaps ? 'on' : ''}">Swaps ${s.swaps ? 'on' : 'off'}</span>`, `<span class="${s.equalSkip ? 'on' : ''}">Same rank skips ${s.equalSkip ? 'on' : 'off'}</span>`,
    `<span>${s.turnTime ? `${s.turnTime} s per turn` : 'no time limit'}</span>`, `<span class="${s.public ? 'on' : ''}">${s.public ? 'Public' : 'Private'}</span>`,
    `<span class="on">♪ ${esc(STYLE_NAMES[s.musicStyle] || s.musicStyle)}</span>`,
  ].join('') : [
    ...s.packs.map((name) => `<span class="on">${esc(name)}</span>`),
    `<span>to ${s.scoreToWin} pts</span>`, `<span>max ${s.maxPlayers} players</span>`, `<span>${s.handSize} cards</span>`, `<span>${s.blanks} blanks</span>`,
    `<span class="${s.rando ? 'on' : ''}">Rando ${s.rando ? 'on' : 'off'}</span>`, `<span class="${s.redraw ? 'on' : ''}">Reboot ${s.redraw ? 'on' : 'off'}</span>`, `<span class="${s.dumpTrade ? 'on' : ''}">Dump & Trade ${s.dumpTrade ? `every ${s.dumpTrade}` : 'off'}</span>`,
    `<span class="${s.public ? 'on' : ''}">${s.public ? 'Public' : 'Private'}</span>`,
    `<span class="${s.cardEditing ? 'on' : ''}">Card editing ${s.cardEditing ? 'on' : 'off'}</span>`,
    `<span class="on">♪ ${esc(STYLE_NAMES[s.musicStyle] || s.musicStyle)}</span>`,
  ].join('');
  const nonCzar = r.players.filter((p) => !p.czar).length;
  let line = '';
  if (lc && r.phase === 'playing') line = `<b>${esc(r.turn || '?')}</b>'s turn`;
  else if (lc && r.phase === 'roundEnd') line = 'Between hands';
  else if (dom && r.phase === 'playing') line = `<b>${esc(r.turn || '?')}</b>'s turn${r.boneyard != null ? ` · ${r.boneyard} in the boneyard` : ''}`;
  else if (dom && r.phase === 'roundEnd') line = 'Between hands';
  else if (pres && (r.phase === 'playing' || r.phase === 'swapping')) line = r.phase === 'swapping' ? 'Swapping cards' : `<b>${esc(r.turn || '?')}</b>'s turn`;
  else if (pres && r.phase === 'roundEnd') line = 'Between rounds';
  else if (dom && r.phase === 'playing') line = `<b>${esc(r.turn || '?')}</b>'s turn${r.boneyard != null ? ` · ${r.boneyard} in the boneyard` : ''}`;
  else if (dom && r.phase === 'roundEnd') line = 'Between hands';
  else if (r.phase === 'playing') line = `Czar <b>${esc(r.czar || '?')}</b> · played <b>${r.submissions}/${nonCzar}</b>${r.waitingFor.length ? ` · waiting on <b>${esc(r.waitingFor.join(', '))}</b>` : ''}`;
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
  shell();
  $('#liveTop').innerHTML = `
    <div class="adm-top">
      <h1>Control panel</h1>
      <a class="btn small" href="/cards.html" target="_blank" rel="noopener">Card manager ↗</a>
      <a class="btn small" href="/hub.html">All pages &amp; settings</a>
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
    </div>`;
  $('#liveRooms').innerHTML = rooms.length ? `<div class="adm-grid">${rooms.map((r) => room(r, now)).join('')}</div>`
    : `<div class="adm-empty">No games right now.${hidden ? ` ${hidden} empty lobb${hidden === 1 ? 'y is' : 'ies are'} hidden.` : ''}</div>`;
  $('#liveConns').innerHTML = connections(d.connections || [], now);
  $('#liveSys').innerHTML = system(d.monitor);
  $('#liveConns').querySelectorAll('[data-af]').forEach((b) => {
    b.onclick = () => { ui.addrForm = b.dataset.af; localStorage.setItem('cae.admin.addr', ui.addrForm); render(); };
  });
  window.scrollTo(0, scrollY);
  $('#onlineOnly').onchange = (e) => { ui.onlineOnly = e.target.checked; localStorage.setItem('cae.admin.online', ui.onlineOnly ? '1' : '0'); render(); };
  $('#liveConns').querySelectorAll('[data-conn]').forEach((tr) => {
    tr.onclick = () => { ui.openConn = ui.openConn === tr.dataset.conn ? '' : tr.dataset.conn; render(); };
  });
  $('#idle').onchange = (e) => { ui.showIdle = e.target.checked; localStorage.setItem('cae.admin.idle', ui.showIdle ? '1' : '0'); render(); };
  app.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = async () => {
      const url = `${location.origin}/?room=${b.dataset.copy}`;
      try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast(url); }
    };
  });
}

// The status and the rooms are rebuilt on every refresh; the Access section between them never is,
// so a password being typed (and the switches) stay put.
function shell() {
  if ($('#access')) return;
  app.innerHTML = '<div class="adm"><div class="adm-part" id="liveTop"></div><section class="panel" id="liveSys"></section><section class="panel adm-access" id="access"></section><div id="liveRooms"></div><section class="panel" id="liveConns"></section></div>';
  loadAccess();
}

const headers = () => ({ 'content-type': 'application/json', ...(ui.key ? { 'x-admin-key': ui.key } : {}) });
async function loadAccess() {
  const res = await fetch('/api/admin/access', { headers: headers(), cache: 'no-store' }).catch(() => null);
  if (res?.ok) renderAccess(await res.json());
}
async function saveAccess(patch, done) {
  const res = await fetch('/api/admin/access', { method: 'POST', headers: headers(), body: JSON.stringify(patch) }).catch(() => null);
  const body = res ? await res.json().catch(() => ({})) : {};
  if (!res?.ok) {
    toast({ password_not_set: 'Set a password first.', invalid_password: 'Use 4 to 128 characters.' }[body.error] || 'Could not save', 'err');
  } else toast(done);
  loadAccess();
}
function renderAccess(a) {
  const el = $('#access');
  const you = `${a.you.local ? 'LAN' : 'outside'} (${esc(a.you.address)})`;
  el.innerHTML = `<h3>Access from outside your LAN</h3>
    <p class="muted adm-note">People on your network (this computer, the Wi-Fi, <b>http://&lt;this PC's IP&gt;:${esc(location.port || '80')}</b>) never need these.
      Visitors through a tunnel or proxy (like Cloudflare) or straight from the internet do.
      This browser counts as <b class="${a.you.local ? 'good' : ''}">${you}</b>.
      ${a.trustLan ? '' : '<br><b>TRUST_LAN=off</b>: the LAN is treated as outside too.'}</p>
    <div class="adm-access-grid">
      <div class="adm-box">
        <div class="setting"><div class="s-label"><b>Site password</b><small>Ask outside visitors for a password before they can play at all.</small></div>
          <label class="switch"><input type="checkbox" id="pwOn" ${a.password.enabled ? 'checked' : ''}><span></span></label></div>
        <form class="row" id="pwForm"><input class="input grow" id="pw" type="password" autocomplete="new-password" minlength="4" maxlength="128"
          placeholder="${a.password.set ? 'New password' : 'Choose a password'}" required><button class="btn small">${a.password.set ? 'Change' : 'Set'}</button></form>
        <small class="muted">${a.password.set ? 'A password is set. Changing it signs every outside visitor out.' : 'No password set yet.'}</small>
      </div>
      <div class="adm-box">
        <div class="setting"><div class="s-label"><b>Card Workshop code</b><small>Outside visitors need it to write cards, like them and manage packs.</small></div>
          <label class="switch"><input type="checkbox" id="wsOn" ${a.workshop.enabled ? 'checked' : ''}><span></span></label></div>
        <div class="row"><span class="adm-wscode ${a.workshop.enabled ? '' : 'off'}">${esc(a.workshop.code)}</span><span class="grow"></span>
          <button class="btn small" id="wsCopy">Copy</button><button class="btn small" id="wsNew">New code</button></div>
        <small class="muted">A new code stops the old one from working.</small>
      </div>
      <div class="adm-box">
        <div class="setting"><div class="s-label"><b>Admin password</b><small>Opens this control panel from outside your LAN.</small></div></div>
        ${a.admin.fromEnv ? '<small class="muted">Set by <code>ADMIN_KEY</code> when the server starts; change it there.</small>'
          : `<form class="row" id="akForm"><input class="input grow" id="ak" type="password" autocomplete="new-password" minlength="8" maxlength="128"
          placeholder="${a.admin.set ? 'New admin password' : 'Choose an admin password'}" required><button class="btn small">${a.admin.set ? 'Change' : 'Set'}</button></form>
          <small class="muted">${a.admin.set ? 'A password is set.' : 'None yet: only the LAN (or the one-time setup link) can open this panel.'}</small>`}
      </div>
    </div>`;
  $('#akForm', el)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('#ak', el).value;
    const res = await fetch('/api/admin/key', { method: 'POST', headers: headers(), body: JSON.stringify({ newKey: key }) }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) return toast(SETUP_ERRORS[body.error] || 'Could not save', 'err');
    ui.key = key;
    sessionStorage.setItem(KEY_STORE, key);
    toast('Admin password saved');
    loadAccess();
  });
  $('#pwOn', el).onchange = (e) => saveAccess({ passwordEnabled: e.target.checked }, e.target.checked ? 'Password on' : 'Password off');
  $('#pwForm', el).onsubmit = (e) => { e.preventDefault(); saveAccess({ password: $('#pw', el).value }, 'Password saved'); };
  $('#wsOn', el).onchange = (e) => saveAccess({ workshopEnabled: e.target.checked }, e.target.checked ? 'Workshop code on' : 'Workshop open to everyone');
  $('#wsNew', el).onclick = () => saveAccess({ newWorkshopCode: true }, 'New Workshop code');
  $('#wsCopy', el).onclick = async () => { try { await navigator.clipboard.writeText(a.workshop.code); toast('Code copied'); } catch { toast(a.workshop.code); } };
}

async function refresh(allowSetup = true) {
  try {
    const res = await fetch('/api/admin/status', { headers: ui.key ? { 'x-admin-key': ui.key } : {}, cache: 'no-store' });
    if (res.status === 401) {
      const body = await res.json().catch(() => ({}));
      if (ui.key) { sessionStorage.removeItem(KEY_STORE); ui.key = ''; toast('Wrong admin key', 'err'); }
      ui.data = null;
      // With ?pass=, try the setup unless the server says it is closed (an older server doesn't say).
      if (allowSetup && setupPass && body.setup !== false) return setupForm();
      keyForm(body.keyConfigured, body.setup);
      return;
    }
    ui.data = await res.json();
    ui.lastOk = Date.now();
  } catch { /* keep the last data and show "connection lost" */ }
  render();
}

refresh();
setInterval(() => { if (ui.data || ui.key) refresh(); }, REFRESH_MS);
