// Who uses the server, for the control panel: one entry per address + browser (a "visitor"), with its
// requests, the data both ways (pages, files, API calls and live socket messages), its live connections
// and the names it used (player name in a game, name in the card manager). Kept in memory: the last
// MAX visitors, each forgotten a day after it was last seen.
const crypto = require('crypto');
const net = require('net');

const MAX = 500;
const KEEP_MS = 24 * 60 * 60 * 1000;
const MAX_PATHS = 40;
const visitors = new Map(); // key -> visitor
// Since the server started, for the monitor's requests and data per second (never pruned).
const totals = { requests: 0, bytesIn: 0, bytesOut: 0 };

// An address in both forms where that exists (an IPv4 address also has an IPv6 form, ::ffff:a.b.c.d;
// an IPv6 address has an IPv4 form only when it is a mapped IPv4 address or the loopback ::1), and
// where it comes from: this computer, a private network (LAN, Docker, VPN), or the internet.
function addressInfo(raw) {
  let a = String(raw || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) a = mapped[1];
  let v4 = null;
  let v6 = null;
  if (net.isIPv4(a)) { v4 = a; v6 = `::ffff:${a}`; } else if (net.isIPv6(a)) { v6 = a; if (a === '::1') v4 = '127.0.0.1'; }
  const family = net.isIPv4(a) ? 4 : net.isIPv6(a) ? 6 : 0;
  let scope = 'internet';
  const p = v4 && v4.split('.').map(Number);
  if (a === '::1' || (p && p[0] === 127)) scope = 'this computer';
  else if (p && (p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127))) scope = 'private network';
  else if (family === 6 && /^(f[cd]|fe[89ab])/.test(a)) scope = 'private network';
  else if (!family) scope = 'unknown';
  return { address: a || '?', family, v4, v6, scope };
}

const keyOf = (address, ua) => `${address}|${ua || ''}`;
function prune(now) {
  for (const [k, v] of visitors) if (!v.sockets.size && now - v.lastSeen > KEEP_MS) visitors.delete(k);
  if (visitors.size <= MAX) return;
  const old = [...visitors.values()].filter((v) => !v.sockets.size).sort((a, b) => a.lastSeen - b.lastSeen);
  for (const v of old.slice(0, visitors.size - MAX)) visitors.delete(v.key);
}
function touch(address, ua, local) {
  const now = Date.now();
  const key = keyOf(address, ua);
  let v = visitors.get(key);
  if (!v) {
    v = {
      key, id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 10), address: address || '?', ua: String(ua || '').slice(0, 300), local: !!local,
      firstSeen: now, lastSeen: now, requests: 0, api: 0, pages: 0, errors: 0, messages: 0, bytesIn: 0, bytesOut: 0,
      sockets: new Set(), names: new Set(), devices: new Set(), paths: new Map(),
    };
    visitors.set(key, v);
    prune(now);
  }
  v.lastSeen = now;
  return v;
}
const addCapped = (set, value, max) => { if (value && (set.has(value) || set.size < max)) set.add(value); };
// /api/custom-packs/custom-3f9a…/cards/0b1c… → /api/custom-packs/:id/cards/:id (so paths group up).
const pathKey = (p) => p.replace(/\/(custom-[a-f0-9]+|[0-9a-f]{8}-[0-9a-f-]{27,}|o\d+|\d+)(?=\/|$)/gi, '/:id').slice(0, 80);
const sizeOf = (data) => (typeof data === 'string' ? Buffer.byteLength(data) : data?.length || data?.byteLength || 0);

// Express middleware: counts every request (pages, files, API) and what it sent back.
function http(who, isLocal) {
  return (req, res, next) => {
    let v;
    try { v = touch(who(req), req.get('user-agent'), isLocal(req)); } catch { return next(); }
    v.requests++;
    totals.requests++;
    const api = req.path.startsWith('/api/');
    if (api) v.api++;
    else if (req.path === '/' || req.path.endsWith('.html')) v.pages++;
    v.bytesIn += Number(req.get('content-length')) || 0;
    totals.bytesIn += Number(req.get('content-length')) || 0;
    const device = String(req.get('x-device-id') || '');
    if (device.length >= 8 && device.length <= 64) addCapped(v.devices, device, 10);
    if (api || v.paths.has(pathKey(req.path)) || v.paths.size < MAX_PATHS) {
      const k = `${req.method} ${pathKey(req.path)}`;
      if (v.paths.has(k) || v.paths.size < MAX_PATHS) v.paths.set(k, (v.paths.get(k) || 0) + 1);
    }
    res.on('finish', () => {
      const out = Number(res.getHeader('content-length')) || 0;
      v.bytesOut += out;
      totals.bytesOut += out;
      if (res.statusCode >= 400) v.errors++;
    });
    next();
  };
}

// A live connection (Socket.IO): its messages and their size, both ways.
function socket(s, address, ua, local) {
  const v = touch(address, ua, local);
  v.sockets.add(s.id);
  s.conn.on('packet', (p) => {
    const n = sizeOf(p.data);
    v.bytesIn += n;
    totals.bytesIn += n;
    if (p.type === 'message') { v.messages++; v.lastSeen = Date.now(); }
  });
  s.conn.on('packetCreate', (p) => { const n = sizeOf(p.data); v.bytesOut += n; totals.bytesOut += n; });
  s.on('disconnect', () => { v.sockets.delete(s.id); v.lastSeen = Date.now(); });
}

// For the control panel. socketInfo(id) tells who is behind a live connection ({ name, where }).
function list(socketInfo, viewerKey) {
  const now = Date.now();
  return [...visitors.values()].map((v) => {
    const live = [...v.sockets].map((id) => socketInfo(id)).filter(Boolean);
    for (const l of live) addCapped(v.names, l.name, 10);
    return {
      id: v.id, ...addressInfo(v.address), ua: v.ua, local: v.local, you: v.key === viewerKey,
      firstSeen: v.firstSeen, lastSeen: v.lastSeen, online: v.sockets.size > 0 || now - v.lastSeen < 15000,
      requests: v.requests, api: v.api, pages: v.pages, errors: v.errors, messages: v.messages, bytesIn: v.bytesIn, bytesOut: v.bytesOut,
      sockets: v.sockets.size, where: [...new Set(live.map((l) => l.where))], names: [...v.names], devices: v.devices.size,
      topPaths: [...v.paths.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([path, count]) => ({ path, count })),
    };
  }).sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen);
}

module.exports = { http, socket, list, keyOf, totals: () => ({ ...totals }), addressInfo };
