const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
if (!require('./boot').ready(process.env.DATA_DIR || path.join(__dirname, '..', 'data'))) process.exit(0);
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const cards = require('./cards');
const stats = require('./stats');
const history = require('./history');
const results = require('./results');
const access = require('./access');
const visitors = require('./visitors');
const monitorMod = require('./monitor');
const { RoomManager, GameError } = require('./game');
const games = require('./games');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });

app.set('trust proxy', true);
// Counts every request per visitor, for the control panel's connection list (see visitors.js).
app.use(visitors.http((req) => who(req), (req) => local(req)));
// Small bodies everywhere, except a pack being imported from a file.
const smallJson = express.json({ limit: '10kb' });
const packJson = express.json({ limit: '2mb' });
// (Moving or removing many cards at once sends many ids, so those get the larger limit too.)
const BIG_BODY = /^\/api\/(custom-packs\/(import|transfer|[^/]+\/cards\/(remove|bulk))|community\/remove)$/;
app.use((req, res, next) => (BIG_BODY.test(req.path) ? packJson : smallJson)(req, res, next));
// With the site password on, outside visitors reach only the pages and the password check
// until they log in (the game itself refuses their socket too, see io.use below).
const OPEN_API = new Set(['/api/access', '/api/access/login', '/api/showcase', '/api/dev']);
app.use('/api', (req, res, next) => {
  // The admin API checks for itself (LAN or the admin key).
  if (OPEN_API.has(req.baseUrl + req.path) || req.path.startsWith('/admin/')) return next();
  if (access.siteAllowed(req.headers, req.socket.remoteAddress)) return next();
  res.status(401).json({ error: 'password_required' });
});

// ---------- versioned app page ----------
// The page asks for its code as /js/app.js?v=<version> (and maps every module import the same way),
// where the version changes whenever a JS/CSS file changes. A phone that cached an older copy then
// has to download the new code instead of quietly running the old one.
const PUBLIC = path.join(__dirname, '..', 'public');
const MODULES = ['app', 'ui', 'i18n', 'audio', 'confetti', 'cast', 'president', 'lastcard', 'dominoes', 'gofish', 'cheat', 'hearts'];
function buildVersion() {
  const files = [...MODULES.map((m) => `js/${m}.js`), 'css/style.css', 'css/president.css', 'css/lastcard.css', 'css/dominoes.css', 'css/gofish.css', 'css/cheat.css', 'css/hearts.css'];
  const sig = files.map((f) => { const s = fs.statSync(path.join(PUBLIC, f)); return `${f}:${s.size}:${s.mtimeMs}`; }).join('|');
  return crypto.createHash('sha1').update(sig).digest('hex').slice(0, 10);
}
// Google Cast: the Custom Receiver app id (registered to point at /cast.html) turns on "Cast to TV".
const CAST_APP_ID = /^[A-F0-9]{8}$/i.test(process.env.CAST_APP_ID || '') ? process.env.CAST_APP_ID.toUpperCase() : '';
if (process.env.CAST_APP_ID && !CAST_APP_ID) console.warn('CAST_APP_ID ignored: expected an 8-character id like 1A2B3C4D');
function appPage(req, res) {
  const v = buildVersion();
  const importMap = JSON.stringify({ imports: Object.fromEntries(MODULES.map((m) => [`/js/${m}.js`, `/js/${m}.js?v=${v}`])) });
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
    .replace('/css/style.css', `/css/style.css?v=${v}`)
    .replace('/css/president.css', `/css/president.css?v=${v}`)
    .replace('/css/dominoes.css', `/css/dominoes.css?v=${v}`)
    .replace('/css/gofish.css', `/css/gofish.css?v=${v}`)
    .replace('/css/cheat.css', `/css/cheat.css?v=${v}`)
    .replace('/css/hearts.css', `/css/hearts.css?v=${v}`)
    .replace('/css/lastcard.css', `/css/lastcard.css?v=${v}`)
    .replace('</title>', CAST_APP_ID ? `</title>\n  <meta name="cast-app-id" content="${CAST_APP_ID}">` : '</title>')
    .replace('<script type="module" src="/js/app.js">', `<script type="importmap">${importMap}</script>\n  <script type="module" src="/js/app.js?v=${v}">`);
  res.set('Cache-Control', 'no-cache').type('html').send(html);
}
app.get(['/', '/index.html'], appPage);

// Other files are revalidated on every load (a cheap 304 when unchanged). Only music is cached long.
app.use(express.static(PUBLIC, {
  extensions: ['html'],
  setHeaders(res, file) {
    res.setHeader('Cache-Control', file.endsWith('.mp3') ? 'public, max-age=604800' : 'no-cache');
  },
}));

// ---------- community cards REST API ----------
const deviceOf = (req) => { const d = String(req.get('x-device-id') || ''); return d === cards.ADMIN_OWNER ? '' : d; };
// Who is asking. The card manager sends x-card-manager: 1; for an admin it then acts on every pack.
const viewerOf = (req) => (req.get('x-card-manager') === '1' && adminAllowed(req) ? cards.ADMIN_OWNER : deviceOf(req));
const sendError = (res, e) => {
  const status = { not_found: 404, forbidden: 403, bad_invite: 403, rate_limited: 429, workshop_locked: 401, too_many_attempts: 429, wrong_password: 403, password_required: 401, wrong_setup_pass: 403, setup_closed: 409 }[e.message] || 400;
  res.status(status).json({ error: e.message });
};

// New cards and packs per address per minute (CARD_POSTS_PER_MINUTE, default 30).
const POSTS_PER_MINUTE = Number(process.env.CARD_POSTS_PER_MINUTE) || 30;
const recentPosts = new Map();
function rateLimit(req) {
  if (viewerOf(req) === cards.ADMIN_OWNER) return; // the admin's card manager (pasting many cards at once)
  const key = req.ip;
  const now = Date.now();
  const list = (recentPosts.get(key) || []).filter((t) => now - t < 60000);
  if (list.length >= POSTS_PER_MINUTE) throw new Error('rate_limited');
  list.push(now);
  recentPosts.set(key, list);
}

// ---------- access: site password and Workshop code (see access.js) ----------
const who = (req) => access.clientAddress(req.headers, req.socket.remoteAddress);
const local = (req) => access.isLocal(req.headers, req.socket.remoteAddress);
function workshopAllowed(req) {
  return adminAllowed(req) || access.workshopAllowed(req.headers, req.socket.remoteAddress, req.get('x-workshop-code'), who(req));
}
function requireWorkshop(req, res, next) {
  try {
    if (!workshopAllowed(req)) throw new Error('workshop_locked');
    next();
  } catch (e) { sendError(res, e); }
}
app.get('/api/access', (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json({ local: local(req), passwordRequired: !access.siteAllowed(req.headers, req.socket.remoteAddress), workshop: workshopAllowed(req) });
  } catch (e) { sendError(res, e); }
});
app.post('/api/access/login', (req, res) => {
  try {
    const cookie = access.login(req.body?.password, who(req));
    if (cookie) res.set('Set-Cookie', cookie);
    res.json({ ok: true });
  } catch (e) { sendError(res, e); }
});
// A watch-only pass for one room, handed to a Chromecast by the phone that casts.
app.get('/api/access/screen-token', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const code = String(req.query.code || '').toUpperCase();
  res.json({ token: access.passwordOn() && /^[A-Z]{4}$/.test(code) ? access.screenToken(code) : null });
});
app.post('/api/workshop/unlock', (req, res) => {
  try {
    if (access.workshopAllowed(req.headers, req.socket.remoteAddress, req.body?.code, who(req))) res.json({ ok: true });
    else res.status(403).json({ error: 'wrong_code' });
  } catch (e) { sendError(res, e); }
});

// ---------- card packs ----------
app.get('/api/packs', (req, res) => res.json(cards.listPacks(viewerOf(req))));
stats.init(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
// Card usage (see stats.js): one card's numbers and the combinations it was played in, or the summary of all.
app.get('/api/card-stats', (req, res) => {
  const type = req.query.type === 'black' ? 'black' : 'white';
  const text = String(req.query.text || '').slice(0, 400);
  if (!text.trim()) return res.status(400).json({ error: 'invalid' });
  const u = stats.usage(type, text, Math.min(500, Number(req.query.limit) || 200));
  // Who played each combination, from the round history (empty for rounds before it was recorded).
  const names = history.namesFor(u.combos);
  for (const c of u.combos) c.people = names(c);
  res.json(u);
});
app.get('/api/card-stats/summary', (req, res) => res.json(stats.summary()));
// Hall of Fame (/hall.html): every pack with how much it was played, and one pack's cards, the
// combinations they were played in and the rounds they were part of (see history.js). pack=all: everything.
history.init(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
results.init(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const packKeys = (id) => {
  const c = cards.getPackCards(id);
  return {
    black: c.black, white: c.white,
    keys: new Set([...c.black.map((b) => stats.keyOf('black', b.text)), ...c.white.map((w) => stats.keyOf('white', w.text))]),
  };
};
app.get('/api/hall/packs', (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const all = stats.forKeys(null);
    const out = cards.listPacks().map((p) => {
      const { black, white } = packKeys(p.id);
      let rounds = 0;
      let wins = 0;
      for (const b of black) rounds += all.cards[stats.keyOf('black', b.text)]?.rounds || 0;
      for (const w of white) wins += all.cards[stats.keyOf('white', w.text)]?.wins || 0;
      return { id: p.id, name: p.name, lang: p.lang, black: p.black, white: p.white, rounds, wins };
    });
    res.json({ packs: out, rounds: all.rounds, games: all.games, since: all.since });
  } catch (e) { sendError(res, e); }
});
app.get('/api/hall', (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const id = String(req.query.pack || 'all');
    let pack = { id: 'all', name: null, lang: null };
    let list = { black: [], white: [], keys: null };
    if (id !== 'all') {
      if (!cards.hasPack(id)) return res.status(404).json({ error: 'not_found' });
      const p = cards.listPacks().find((x) => x.id === id);
      pack = { id, name: p?.name || cards.packName(id), lang: p?.lang || null };
      list = packKeys(id);
    }
    const s = stats.forKeys(list.keys);
    const withStats = (type) => (c) => ({ ...(s.cards[stats.keyOf(type, c.text)] || {}), type, text: c.text, pick: type === 'black' ? c.pick || 1 : undefined, author: c.author });
    const cardList = list.keys
      ? [...list.black.map(withStats('black')), ...list.white.map(withStats('white'))]
      : Object.values(s.cards);
    const rounds = history.roundsFor(list.keys).slice(-1500).reverse();
    res.json({ pack, since: s.since, historySince: history.since(), games: s.games, totalRounds: s.rounds, cards: cardList, combos: s.combos, rounds });
  } catch (e) { sendError(res, e); }
});
// Player profiles (/players.html): every recorded round; ratings, levels, badges and rivals are worked out in the page.
app.get('/api/players', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ since: history.since(), rounds: history.all(), games: results.all() });
});
app.get('/api/packs/:id', (req, res) => {
  try { res.json(cards.getPack(req.params.id, viewerOf(req))); } catch (e) { sendError(res, e); }
});
app.get('/api/packs/:id/export', (req, res) => {
  try {
    const pack = cards.exportPack(req.params.id);
    const file = pack.name.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'pack';
    res.set('Content-Disposition', `attachment; filename="${file}.json"`).type('json').send(JSON.stringify(pack, null, 1));
  } catch (e) { sendError(res, e); }
});
// ---------- card manager: live changes ----------
// Every open card manager hears which packs changed (from the manager, the Workshop or anywhere else),
// and reloads just those. x-mgr-sid names the manager that made the change, so it can skip its own.
function changedPacks(req) {
  const url = req.originalUrl.split('?')[0];
  if (url.startsWith('/api/community')) return /\/like$/.test(url) ? [] : ['community-en', 'community-fr'];
  if (url === '/api/custom-packs/transfer') return [req.body?.from, req.body?.to].map(String);
  if (url === '/api/custom-packs' || url === '/api/custom-packs/import') return null; // a new pack: reload the list
  const m = /^\/api\/(?:custom-packs|packs)\/([^/]+)/.exec(url);
  return m ? [decodeURIComponent(m[1])] : null;
}
// Blank cards played in a game land in the Improvisation pack (see saveImprovised in cards.js).
cards.setOnImprovised((id) => io.to('mgr').emit('mgr:changed', { packs: [id], by: '', name: '' }));
app.use(['/api/custom-packs', '/api/community', '/api/packs'], (req, res, next) => {
  if (req.method === 'GET') return next();
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const packs = changedPacks(req);
    if (packs && !packs.length) return;
    const by = String(req.get('x-mgr-sid') || '').slice(0, 40);
    io.to('mgr').emit('mgr:changed', { packs, by, name: managers.get(by)?.name || '' });
  });
  next();
});

// Built-in packs: the admin's changes are kept in $DATA_DIR/pack-edits.json; this puts one back as shipped.
app.post('/api/packs/:id/reset', requireWorkshop, (req, res) => {
  try { cards.resetBuiltin(req.params.id, viewerOf(req)); res.json(cards.listPacks(viewerOf(req)).find((p) => p.id === req.params.id)); } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs', requireWorkshop, (req, res) => {
  try {
    rateLimit(req);
    const { name, lang, author } = req.body || {};
    res.status(201).json(cards.createPack({ name, lang, author, ownerId: deviceOf(req) }));
  } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs/import', requireWorkshop, (req, res) => {
  try {
    rateLimit(req);
    res.status(201).json(cards.importPack(req.body?.pack, { author: req.body?.author, ownerId: deviceOf(req) }));
  } catch (e) { sendError(res, e); }
});
app.patch('/api/custom-packs/:id', requireWorkshop, (req, res) => {
  try { res.json(cards.updatePack(req.params.id, { name: req.body?.name, lang: req.body?.lang, editAll: req.body?.editAll }, viewerOf(req))); } catch (e) { sendError(res, e); }
});
// Sharing a pack: a new invite link (maker), opening it (anyone with Workshop access), stopping (maker).
app.post('/api/custom-packs/:id/invite', requireWorkshop, (req, res) => {
  try { res.json(cards.makeInvite(req.params.id, viewerOf(req))); } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs/:id/join', requireWorkshop, (req, res) => {
  try { res.json(cards.joinInvite(req.params.id, req.body?.token, deviceOf(req))); } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs/:id/unshare', requireWorkshop, (req, res) => {
  try { res.json(cards.stopSharing(req.params.id, viewerOf(req))); } catch (e) { sendError(res, e); }
});
app.delete('/api/custom-packs/:id', requireWorkshop, (req, res) => {
  try { cards.deletePack(req.params.id, viewerOf(req)); res.status(204).end(); } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs/:id/cards', requireWorkshop, (req, res) => {
  try {
    rateLimit(req);
    const { type, text, author } = req.body || {};
    res.status(201).json(cards.addPackCard(req.params.id, { type, text, author }, viewerOf(req)));
  } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs/:id/cards/bulk', requireWorkshop, (req, res) => {
  try {
    rateLimit(req);
    const { type, lines, author } = req.body || {};
    res.status(201).json(cards.addPackCards(req.params.id, { type, lines, author }, viewerOf(req)));
  } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs/transfer', requireWorkshop, (req, res) => {
  try {
    rateLimit(req);
    const { from, to, cardIds, move } = req.body || {};
    res.json(cards.transferCards({ from, to, cardIds, move: !!move }, viewerOf(req)));
  } catch (e) { sendError(res, e); }
});
app.post('/api/custom-packs/:id/cards/remove', requireWorkshop, (req, res) => {
  try { res.json(cards.removePackCards(req.params.id, req.body?.cardIds, viewerOf(req))); } catch (e) { sendError(res, e); }
});
app.patch('/api/custom-packs/:id/cards/:cardId', requireWorkshop, (req, res) => {
  try { res.json(cards.editPackCard(req.params.id, req.params.cardId, req.body?.text, viewerOf(req), req.body?.type)); } catch (e) { sendError(res, e); }
});
app.delete('/api/custom-packs/:id/cards/:cardId', requireWorkshop, (req, res) => {
  try { cards.removePackCard(req.params.id, req.params.cardId, viewerOf(req)); res.status(204).end(); } catch (e) { sendError(res, e); }
});

// A random sample of cards for the slideshow (attract mode). ?lang=fr|en, ?packs=id,id
const sample = (arr, n) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
};
app.get('/api/showcase', (req, res) => {
  const asked = String(req.query.packs || '').split(',').map((s) => s.trim()).filter((id) => cards.hasPack(id));
  const packs = asked.length ? asked : req.query.lang === 'fr' ? ['fr-base', 'fr-quebec'] : ['en-base'];
  const black = [];
  const white = [];
  for (const id of packs) {
    const c = cards.getPackCards(id);
    black.push(...c.black.filter((b) => (b.pick || 1) <= 2).map((b) => ({ text: b.text, pick: b.pick || 1 })));
    white.push(...c.white.map((w) => w.text));
  }
  res.set('Cache-Control', 'no-store').json({ packs, black: sample(black, 60), white: sample([...new Set(white)], 300) });
});

app.get('/api/community', (req, res) => {
  res.json(cards.listCommunity({ lang: req.query.lang, type: req.query.type, viewerId: viewerOf(req) }));
});

app.post('/api/community', requireWorkshop, (req, res) => {
  try {
    rateLimit(req);
    const card = cards.addCommunityCard({ ...req.body, authorId: deviceOf(req) });
    res.status(201).json(card);
  } catch (e) { sendError(res, e); }
});

app.delete('/api/community/:id', requireWorkshop, (req, res) => {
  try { cards.deleteCommunityCard(req.params.id, viewerOf(req)); res.status(204).end(); } catch (e) { sendError(res, e); }
});

app.patch('/api/community/:id', requireWorkshop, (req, res) => {
  try { res.json(cards.editCommunityCard(req.params.id, req.body?.text, viewerOf(req), req.body?.type)); } catch (e) { sendError(res, e); }
});
app.post('/api/community/remove', requireWorkshop, (req, res) => {
  try { res.json(cards.deleteCommunityCards(req.body?.cardIds, viewerOf(req))); } catch (e) { sendError(res, e); }
});
// What the card manager may do from here: admin = every pack and community card, workshop = write at all.
app.get('/api/manager', (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json({ admin: adminAllowed(req), workshop: workshopAllowed(req) }); } catch (e) { sendError(res, e); }
});
// The "all pages" page (/hub.html): what is there, what this visitor may do, and a few live numbers.
// Settings that only the admin should see (the Workshop code) are left out for everyone else.
app.get('/api/hub', (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const admin = adminAllowed(req);
    const list = cards.listPacks();
    const all = [...rooms.rooms.values()];
    res.json({
      local: local(req), admin, workshop: workshopAllowed(req),
      setupOpen: admin && access.setupOpen(), adminFromEnv: !!process.env.ADMIN_KEY,
      passwordOn: access.passwordOn(), workshopOn: access.workshopOn(), workshopCode: admin ? access.workshopCode() : undefined,
      dev: DEV_OPEN || !!DEV_KEY, devKeyRequired: !!DEV_KEY,
      packs: list.length, cards: list.reduce((n, p) => n + p.black + p.white, 0),
      managers: managers.size, chat: chat.length,
      publicGames: rooms.listPublic().length,
      activeGames: all.filter((r) => r.phase !== 'lobby' && r.phase !== 'gameOver').length,
      ...(admin ? { rooms: all.length, uptime: Date.now() - startedAt } : {}),
    });
  } catch (e) { sendError(res, e); }
});
app.post('/api/community/:id/like', requireWorkshop, (req, res) => {
  try { res.json(cards.toggleLike(req.params.id, deviceOf(req))); } catch (e) { sendError(res, e); }
});

app.get('/healthz', (req, res) => res.send('ok'));

// Dev mode lets one person add simulated players. Open locally; in production only with DEV_KEY.
const DEV_KEY = process.env.DEV_KEY || '';
const DEV_OPEN = !DEV_KEY && process.env.NODE_ENV !== 'production';
const devAllowed = (key) => DEV_OPEN || (!!DEV_KEY && key === DEV_KEY);
app.get('/api/dev', (req, res) => res.json({ available: DEV_OPEN || !!DEV_KEY, keyRequired: !!DEV_KEY }));

// ---------- realtime game ----------
const rooms = new RoomManager((room) => broadcast(room));

// ---------- admin dashboard (/admin.html) ----------
// Open without a key on the LAN (see server/access.js), never through a proxy or tunnel. Anywhere
// else needs the admin key: ADMIN_KEY, or the password chosen in the panel (see access.js).
function adminAllowed(req) {
  const given = String(req.get('x-admin-key') || '');
  if (given && access.adminKeyValid(given, who(req))) return true;
  return local(req);
}
const adminDenied = (res) => res.status(401).json({ error: 'admin_key_required', keyConfigured: access.adminKeySet(), setup: access.setupOpen() });
// First run: /admin.html?pass=12341234 lets anyone choose the admin password, once.
app.post('/api/admin/setup', (req, res) => {
  try {
    const { pass, newKey } = req.body || {};
    access.adminSetup(pass, newKey, who(req));
    res.json({ ok: true, saved: newKey !== undefined });
  } catch (e) { sendError(res, e); }
});
// Change the panel's password from inside it.
app.post('/api/admin/key', (req, res) => {
  if (!adminAllowed(req)) return adminDenied(res);
  try {
    access.storeAdminKey((req.body || {}).newKey);
    res.json({ ok: true });
  } catch (e) { sendError(res, e); }
});
const startedAt = Date.now();
app.get('/api/admin/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!adminAllowed(req)) return adminDenied(res);
  const list = [...rooms.rooms.values()].map((r) => r.adminSummary()).sort((a, b) => b.lastActive - a.lastActive);
  const humans = list.flatMap((r) => r.players.filter((p) => !p.bot));
  const mem = process.memoryUsage();
  res.json({
    server: {
      startedAt,
      now: Date.now(),
      node: process.version,
      memoryMB: Math.round(mem.rss / 1048576),
      connections: io.engine.clientsCount,
      rooms: list.length,
      activeGames: list.filter((r) => r.phase !== 'lobby' && r.phase !== 'gameOver').length,
      playersOnline: humans.filter((p) => p.connected).length,
      players: humans.length,
      bots: list.reduce((n, r) => n + r.players.filter((p) => p.bot).length, 0),
      screens: list.reduce((n, r) => n + r.screens, 0),
      communityCards: cards.listCommunity({}).length,
      devMode: DEV_OPEN || !!DEV_KEY,
      production: process.env.NODE_ENV === 'production',
    },
    rooms: list,
    connections: visitors.list(socketInfo, visitors.keyOf(who(req), req.get('user-agent'))),
    monitor: monitor.snapshot(),
  });
});
// CPU, memory, traffic, network and disk for the control panel's System section (see monitor.js).
const monitor = monitorMod.start({
  dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
  counters: () => ({ ...visitors.totals(), sockets: io.engine.clientsCount }),
});
// Who is behind a live connection: their name (in a game, or in the card manager) and where they are.
function socketInfo(id) {
  const s = io.sockets.sockets.get(id);
  if (!s) return null;
  const room = rooms.get(s.data.code);
  const player = room?.players.get(s.data.playerId);
  const manager = managers.get(id);
  const where = player ? `game ${room.code}` : s.data.watch ? `TV ${s.data.watch}` : manager ? 'card manager' : 'home';
  return { name: player?.name || manager?.name || '', where };
}
app.get('/api/admin/access', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!adminAllowed(req)) return adminDenied(res);
  res.json({ ...access.adminView(), you: { local: local(req), address: who(req) } });
});
app.post('/api/admin/access', (req, res) => {
  if (!adminAllowed(req)) return adminDenied(res);
  try {
    const { passwordEnabled, password, workshopEnabled, newWorkshopCode } = req.body || {};
    res.json(access.update({ passwordEnabled, password, workshopEnabled, newWorkshopCode }));
  } catch (e) { sendError(res, e); }
});
const watchRoom = (code) => `watch:${code}`;

// What a player is doing with their hand (browsing, picking, writing), shown live on the TV.
// Only the kind of activity and how many cards are picked are sent, never the cards themselves.
const HAND_ACTIVITY = ['scroll', 'select', 'swap', 'write'];
// Keep in step with REACTIONS in public/js/fx.js.
const REACTIONS = ['😂', '🔥', '💀', '👏', '😱', '🤢', '❤️', '🙈'];
function relayHandActivity(room, playerId, kind, selected) {
  const p = room.players.get(playerId);
  if (games.gameOf(room) !== 'cah' || !room.screens || room.phase !== 'playing' || !p || p.submitted || playerId === room.czarId) return;
  if (!HAND_ACTIVITY.includes(kind)) return;
  const n = Math.max(0, Math.min(3, Number(selected) | 0));
  io.to(watchRoom(room.code)).emit('hand:activity', { playerId, kind, selected: n });
}

function broadcast(room) {
  room.emitActivity ??= (pid, kind, selected) => relayHandActivity(room, pid, kind, selected);
  room.screens = io.sockets.adapter.rooms.get(watchRoom(room.code))?.size || 0;
  room.syncTurnTimer(); // starts or drops the play/judge countdown when the phase changed
  for (const p of room.players.values()) {
    if (p.socketId) io.to(p.socketId).emit('state', room.viewFor(p.id));
  }
  if (room.screens) io.to(watchRoom(room.code)).emit('state', room.viewFor(null));
  games.drive(room, broadcast); // bots and simulated players
}

// Library events go only to the room's players (not the TV screen) and never resend the whole game state.
function emitPlayers(room, event, data) {
  for (const p of room.players.values()) if (p.socketId) io.to(p.socketId).emit(event, data);
}
const sendPresence = (room) => emitPlayers(room, 'lib:presence', room.library.presenceList());

function attach(socket, room, player) {
  const old = player.socketId && io.sockets.sockets.get(player.socketId);
  if (old && old.id !== socket.id) { old.data = {}; old.emit('kicked', { reason: 'other_device' }); old.disconnect(true); }
  socket.data = { dev: socket.data.dev, code: room.code, playerId: player.id };
  player.socketId = socket.id;
  room.setConnected(player.id, true);
  return { code: room.code, playerId: player.id, token: player.token };
}

// Outside visitors need the site password (its cookie) to connect, except a TV screen with a
// watch-only pass for its room (a Chromecast, which can't type the password).
io.use((socket, next) => {
  const { headers, address } = socket.handshake;
  const remote = socket.conn.remoteAddress || address;
  if (access.siteAllowed(headers, remote)) return next();
  const { watch, screenToken } = socket.handshake.auth || {};
  if (access.screenTokenValid(watch, screenToken)) { socket.data.watchOnly = String(watch).toUpperCase(); return next(); }
  next(new Error('password_required'));
});

// Who has the card manager open, and what each one is on: the pack they look at, the card they have
// selected, and the text they are typing (an inline edit or the "write a card" box).
const managers = new Map(); // socket id -> { id, name, view, focus, sel, editing, draft, writing }
const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const sendManagers = () => io.to('mgr').emit('mgr:people', [...managers.values()]);
// The card manager's chat: the last messages, kept in memory (a restart clears them).
const CHAT_KEEP = 200;
const chat = [];
const chatTimes = new Map(); // socket id -> times of its last messages (at most 5 per 5 seconds)

io.on('connection', (socket) => {
  const { headers: hsHeaders } = socket.handshake;
  const hsRemote = socket.conn.remoteAddress || socket.handshake.address;
  try { visitors.socket(socket, access.clientAddress(hsHeaders, hsRemote), hsHeaders['user-agent'], access.isLocal(hsHeaders, hsRemote)); } catch { /* not counted */ }
  const watchOnly = socket.data.watchOnly; // kept here: leaving a room resets socket.data
  if (watchOnly) {
    socket.use(([event, payload], next) => (event === 'room:watch' && String(payload?.code || '').toUpperCase() === watchOnly ? next() : next(new Error('forbidden'))));
    socket.on('error', () => {});
  }
  const handle = (event, fn) => {
    socket.on(event, (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const result = fn(payload || {});
        reply({ ok: true, ...result });
        const room = rooms.get(socket.data.code);
        if (room) broadcast(room);
      } catch (e) {
        if (!(e instanceof GameError) && !['invalid_text', 'invalid_lang'].includes(e.message)) console.error(e);
        reply({ ok: false, error: e.message });
      }
    });
  };

  // Like handle(), but for the card library: replies, then lets the handler push its own small events.
  const handleLib = (event, fn) => {
    socket.on(event, (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const { room, pid } = current();
        reply({ ok: true, ...fn(room, pid, payload || {}) });
        sendPresence(room);
      } catch (e) {
        if (!(e instanceof GameError) && !['invalid_text', 'too_many_blanks'].includes(e.message)) console.error(e);
        reply({ ok: false, error: e.message });
      }
    });
  };

  // game: the room must be playing that game (its events mean nothing to the others).
  const current = (game) => {
    const room = rooms.get(socket.data.code);
    if (!room || !room.players.has(socket.data.playerId)) throw new GameError('not_in_room');
    if (game && games.gameOf(room) !== game) throw new GameError('wrong_game');
    return { room, pid: socket.data.playerId };
  };

  const leaveCurrent = () => {
    const room = rooms.get(socket.data.code);
    if (room) { room.removePlayer(socket.data.playerId); broadcast(room); sendPresence(room); }
    if (socket.data.watch) {
      socket.leave(watchRoom(socket.data.watch));
      const watched = rooms.get(socket.data.watch);
      if (watched) broadcast(watched);
    }
    socket.data = { dev: socket.data.dev };
  };

  const devRoom = () => {
    if (!socket.data.dev) throw new GameError('dev_denied');
    return current().room;
  };

  handle('dev:auth', ({ key }) => {
    if (!devAllowed(key)) throw new GameError('dev_denied');
    socket.data.dev = true;
  });
  handle('dev:addBots', ({ count }) => {
    const room = devRoom();
    for (let i = 0; i < Math.min(8, Math.max(1, count | 0)); i++) room.addSimBot();
  });
  handle('dev:removeBots', () => devRoom().removeSimBots());
  handle('dev:speed', ({ speed }) => devRoom().setSimSpeed(speed));

  handle('room:watch', ({ code }) => {
    const room = rooms.get(code);
    if (!room) throw new GameError('room_not_found');
    leaveCurrent();
    socket.data.watch = room.code;
    socket.join(watchRoom(room.code));
    broadcast(room);
    return { code: room.code };
  });

  handle('room:create', ({ name, lang, game }) => {
    leaveCurrent();
    const room = rooms.create(lang, game);
    return attach(socket, room, room.addPlayer(name));
  });

  handle('room:join', ({ code, name }) => {
    const room = rooms.get(code);
    if (!room) throw new GameError('room_not_found');
    if (socket.data.code !== room.code) leaveCurrent();
    return attach(socket, room, room.findDisconnected(name) || room.addPlayer(name));
  });

  handle('room:resume', ({ code, token }) => {
    const room = rooms.get(code);
    const player = room && room.findByToken(token);
    if (!player) throw new GameError('session_expired');
    return attach(socket, room, player);
  });

  handle('room:leave', () => { current(); leaveCurrent(); });

  handle('settings:update', (s) => { const { room, pid } = current(); room.updateSettings(pid, s); sendPresence(room); });
  handle('room:public', ({ on }) => { const { room, pid } = current(); room.setPublic(pid, on); });
  handle('rooms:public', () => ({ rooms: rooms.listPublic() }));
  handle('music:style', ({ style }) => { const { room, pid } = current(); room.setMusicStyle(pid, style); });
  handle('game:start', () => { const { room, pid } = current(); room.start(pid); });
  handle('deck:refresh', () => { const { room, pid } = current('cah'); return room.refreshDecks(pid); });
  handle('game:submit', ({ cardIds, blanks }) => { const { room, pid } = current('cah'); room.submit(pid, cardIds, blanks); });
  // Picks not played yet, used if time runs out (no broadcast: nobody else sees them).
  socket.on('game:draft', (d) => {
    const room = rooms.get(socket.data.code);
    if (room && room.players.has(socket.data.playerId) && games.gameOf(room) === 'cah') room.setDraft(socket.data.playerId, d?.cardIds, d?.blanks);
  });
  // Emoji reactions: fire-and-forget, sent to the room's players and TV screens as
  // `game:reaction { playerId, name, emoji }`; at most 6 per 3 seconds per player.
  let reactTimes = [];
  socket.on('game:react', (r) => {
    const room = rooms.get(socket.data.code);
    const p = room?.players.get(socket.data.playerId);
    if (!p || !REACTIONS.includes(r?.emoji)) return;
    const now = Date.now();
    reactTimes = reactTimes.filter((x) => now - x < 3000);
    if (reactTimes.length >= 6) return;
    reactTimes.push(now);
    const msg = { playerId: p.id, name: p.name, emoji: r.emoji };
    emitPlayers(room, 'game:reaction', msg);
    io.to(watchRoom(room.code)).emit('game:reaction', msg);
  });
  handle('game:reveal', ({ submissionId }) => { const { room, pid } = current('cah'); room.reveal(pid, submissionId); });
  handle('game:pick', ({ submissionId }) => { const { room, pid } = current('cah'); room.pickWinner(pid, submissionId); });
  handle('game:focus', ({ submissionId }) => { const { room, pid } = current('cah'); room.setFocus(pid, submissionId); });
  handle('game:next', () => { const { room, pid } = current(); room.next(pid); });
  // The host switches the room to another game (lobby or game over only); everyone keeps their seat.
  handle('room:game', ({ game }) => {
    const { room, pid } = current();
    const next = rooms.switchGame(room, pid, String(game || ''));
    if (next !== room) sendPresence(next);
    return { game: games.gameOf(next) };
  });
  // ---------- Asshole / President (server/games/president.js) ----------
  handle('pres:play', ({ cards }) => { const { room, pid } = current('president'); room.play(pid, cards); });
  handle('pres:pass', () => { const { room, pid } = current('president'); room.pass(pid); });
  handle('pres:give', ({ cards }) => { const { room, pid } = current('president'); room.give(pid, cards); });
  handle('pres:addBot', () => { const { room, pid } = current('president'); room.addBot(pid); });
  handle('pres:removeBot', ({ playerId }) => { const { room, pid } = current('president'); room.removeBot(pid, playerId); });
  // ---------- Dominoes (server/games/dominoes.js) ----------
  handle('dom:play', ({ tile, side } = {}) => { const { room, pid } = current('dominoes'); room.play(pid, tile, side); });
  handle('dom:draw', () => { const { room, pid } = current('dominoes'); room.draw(pid); });
  handle('dom:pass', () => { const { room, pid } = current('dominoes'); room.pass(pid); });
  handle('dom:addBot', () => { const { room, pid } = current('dominoes'); room.addBot(pid); });
  handle('dom:removeBot', ({ playerId } = {}) => { const { room, pid } = current('dominoes'); room.removeBot(pid, playerId); });
  // ---------- Go Fish (server/games/gofish.js) ----------
  handle('fish:ask', ({ targetId, rank } = {}) => { const { room, pid } = current('gofish'); return room.ask(pid, targetId, rank); });
  handle('fish:addBot', () => { const { room, pid } = current('gofish'); room.addBot(pid); });
  handle('fish:removeBot', ({ playerId } = {}) => { const { room, pid } = current('gofish'); room.removeBot(pid, playerId); });
  // ---------- Cheat (server/games/cheat.js) ----------
  handle('cheat:play', ({ cards, rank } = {}) => { const { room, pid } = current('cheat'); return room.play(pid, cards, rank); });
  handle('cheat:call', () => { const { room, pid } = current('cheat'); return room.call(pid); });
  handle('cheat:pass', () => { const { room, pid } = current('cheat'); room.pass(pid); });
  handle('cheat:addBot', () => { const { room, pid } = current('cheat'); room.addBot(pid); });
  handle('cheat:removeBot', ({ playerId } = {}) => { const { room, pid } = current('cheat'); room.removeBot(pid, playerId); });
  // ---------- Hearts (server/games/hearts.js) ----------
  handle('hearts:pass', ({ cards } = {}) => { const { room, pid } = current('hearts'); room.pass(pid, cards); });
  handle('hearts:play', ({ card } = {}) => { const { room, pid } = current('hearts'); room.play(pid, card); });
  handle('hearts:addBot', () => { const { room, pid } = current('hearts'); room.addBot(pid); });
  handle('hearts:removeBot', ({ playerId } = {}) => { const { room, pid } = current('hearts'); room.removeBot(pid, playerId); });
  // ---------- Last Card (server/games/lastcard.js) ----------
  handle('lc:play', ({ card, color }) => { const { room, pid } = current('lastcard'); room.play(pid, card, color); });
  handle('lc:draw', () => { const { room, pid } = current('lastcard'); return room.draw(pid); });
  handle('lc:keep', () => { const { room, pid } = current('lastcard'); room.keep(pid); });
  handle('lc:take', () => { const { room, pid } = current('lastcard'); room.take(pid); });
  handle('lc:challenge', () => { const { room, pid } = current('lastcard'); room.challenge(pid); });
  handle('lc:call', () => { const { room, pid } = current('lastcard'); room.call(pid); });
  handle('lc:catch', ({ playerId }) => { const { room, pid } = current('lastcard'); room.catchOut(pid, playerId); });
  handle('lc:addBot', () => { const { room, pid } = current('lastcard'); room.addBot(pid); });
  handle('lc:removeBot', ({ playerId }) => { const { room, pid } = current('lastcard'); room.removeBot(pid, playerId); });
  handle('game:redraw', () => { const { room, pid } = current('cah'); room.redraw(pid); });
  handle('game:dump', ({ on } = {}) => { const { room, pid } = current('cah'); return { done: room.voteDump(pid, on !== false) }; });
  handle('game:force', () => { const { room, pid } = current('cah'); room.forceJudging(pid); });
  handle('game:lobby', () => { const { room, pid } = current(); room.backToLobby(pid); });
  // Fire-and-forget (no reply, no state broadcast); at most ~8 per second per player.
  let lastActivity = 0;
  socket.on('hand:activity', (a) => {
    const now = Date.now();
    if (now - lastActivity < 120) return;
    lastActivity = now;
    const room = rooms.get(socket.data.code);
    if (room && room.players.has(socket.data.playerId)) relayHandActivity(room, socket.data.playerId, a?.kind, a?.selected);
  });

  // ---------- card library (only when the host turned on card editing) ----------
  handleLib('lib:list', (room) => ({ cards: room.library.list() }));
  handleLib('lib:presence', (room, pid, p) => { room.library.setPresence(pid, p); });
  handleLib('lib:edit', (room, pid, { key }) => { room.library.startEdit(pid, key); });
  handleLib('lib:save', (room, pid, { key, text }) => {
    const card = room.library.save(pid, key, text);
    emitPlayers(room, 'lib:card', card);
    return { card };
  });
  handleLib('lib:create', (room, pid, p) => {
    const card = room.library.create(pid, p);
    emitPlayers(room, 'lib:card', card);
    return { card };
  });
  handleLib('lib:remove', (room, pid, { key }) => { emitPlayers(room, 'lib:card', room.library.remove(pid, key)); });
  handleLib('lib:restore', (room, pid, { key }) => { emitPlayers(room, 'lib:card', room.library.restore(pid, key)); });

  handle('player:kick', ({ playerId }) => {
    const { room, pid } = current();
    const target = room.players.get(playerId);
    const targetSocket = target?.socketId && io.sockets.sockets.get(target.socketId);
    room.kick(pid, playerId);
    sendPresence(room);
    if (targetSocket) { targetSocket.data = { dev: targetSocket.data.dev }; targetSocket.emit('kicked', { reason: 'kicked' }); }
  });

  socket.on('mgr:state', (p = {}) => {
    if (!p || typeof p !== 'object') return;
    const name = clip(p.name, 24).trim() || 'Someone';
    if (!managers.has(socket.id)) { socket.join('mgr'); socket.emit('mgr:chatlog', chat); }
    managers.set(socket.id, {
      id: socket.id, name, view: clip(p.view, 80), focus: clip(p.focus, 160), sel: Math.max(0, Math.min(9999, Number(p.sel) || 0)),
      editing: clip(p.editing, 160), draft: clip(p.draft, 160), writing: clip(p.writing, 160),
    });
    sendManagers();
  });
  socket.on('mgr:chat', (p = {}) => {
    const me = managers.get(socket.id);
    const text = clip(typeof p?.text === 'string' ? p.text.replace(/\s+/g, ' ').trim() : '', 300).trim();
    if (!me || !text) return;
    const now = Date.now();
    const times = (chatTimes.get(socket.id) || []).filter((x) => now - x < 5000);
    if (times.length >= 5) { socket.emit('mgr:chaterror', 'rate_limited'); return; }
    times.push(now);
    chatTimes.set(socket.id, times);
    const msg = { id: crypto.randomUUID(), name: me.name, text, at: now, view: me.view };
    chat.push(msg);
    if (chat.length > CHAT_KEEP) chat.splice(0, chat.length - CHAT_KEEP);
    io.to('mgr').emit('mgr:chat', msg);
  });
  socket.on('mgr:leave', () => {
    if (managers.delete(socket.id)) { socket.leave('mgr'); sendManagers(); }
  });

  socket.on('disconnect', () => {
    chatTimes.delete(socket.id);
    if (managers.delete(socket.id)) sendManagers();
    const watched = rooms.get(socket.data.watch);
    if (watched) broadcast(watched);
    const room = rooms.get(socket.data.code);
    const player = room?.players.get(socket.data.playerId);
    if (player && player.socketId === socket.id) {
      player.socketId = null;
      room.setConnected(player.id, false);
      if (room.library.presence.has(player.id)) { room.library.leave(player.id); sendPresence(room); }
      broadcast(room);
    }
  });
});

// Docker stops the server with SIGTERM: save what's pending and exit at once (as PID 1, Node
// would otherwise ignore it and Docker would kill it 10 seconds later).
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => { cards.flush(); stats.flush(); history.flush(); results.flush(); process.exit(0); });
}

server.listen(PORT, () => {
  console.log(`Cards Against Everyone running on http://localhost:${PORT}`);
  const a = access.adminView();
  console.log(`Visitors from outside the LAN: site password ${a.password.enabled ? 'on' : 'off'}, Card Workshop code ${a.workshop.enabled ? a.workshop.code : 'off'} (change these in /admin.html)`);
});
