// Who may use the site, and how strangers get in.
//
// "Local" means the LAN: a connection from a private address (this computer, Docker's network,
// phones on the Wi-Fi) that did not come through a proxy or tunnel. Cloudflare and other proxies
// always add a forwarding header, so everything arriving through cards.<domain> counts as outside.
//
// Outside visitors can be asked for:
// - a site password (optional, set and toggled in /admin.html), before they can play at all;
// - a 4-letter Workshop code (on by default), before they can write cards or manage packs.
// People on the LAN never need either. Settings live in $DATA_DIR/access.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'access.json');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'cf-connecting-ip', 'x-real-ip'];
const COOKIE = 'cae_access';
const MIN_PASSWORD = 4;
const MAX_PASSWORD = 128;

const newCode = () => Array.from({ length: 4 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');

let settings = {};
try { settings = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {
  if (e.code !== 'ENOENT') console.error('Could not read access settings:', e.message);
}
settings = {
  secret: typeof settings.secret === 'string' && settings.secret.length >= 32 ? settings.secret : crypto.randomBytes(32).toString('hex'),
  password: { enabled: false, salt: '', hash: '', version: 1, ...settings.password },
  workshop: { enabled: true, code: '', ...settings.workshop },
};
if (!/^[A-Z]{4}$/.test(settings.workshop.code)) settings.workshop.code = newCode();
function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(settings, null, 1));
  fs.renameSync(`${FILE}.tmp`, FILE);
}
save();

// ---------- where a connection comes from ----------
function isPrivateAddress(addr) {
  addr = String(addr || '').toLowerCase().replace(/^::ffff:/, '');
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(addr);
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return addr === '::1' || /^f[cd][0-9a-f]{2}:/.test(addr) || /^fe[89ab][0-9a-f]:/.test(addr);
}
// TRUST_LAN=off treats everyone as outside. Use it when outside visitors also arrive from a private
// address without a proxy header, e.g. router port forwarding into Docker Desktop, whose port relay
// makes every connection come from the Docker network.
const TRUST_LAN = String(process.env.TRUST_LAN || '').toLowerCase() !== 'off';
// headers: a plain object of lowercase header names (req.headers or socket.handshake.headers).
const isLocal = (headers, remoteAddress) => TRUST_LAN && isPrivateAddress(remoteAddress) && !PROXY_HEADERS.some((h) => headers[h]);
// The visitor's real address, for rate limits (Cloudflare's header can't be forged through the tunnel).
const clientAddress = (headers, remoteAddress) => String(headers['cf-connecting-ip'] || remoteAddress || '');

// ---------- wrong guesses: 10 per 15 minutes per address, per kind ----------
const failures = new Map();
function guard(kind, who, ok) {
  const key = `${kind}|${who}`;
  const now = Date.now();
  const list = (failures.get(key) || []).filter((t) => now - t < 15 * 60000);
  if (list.length >= 10) throw new Error('too_many_attempts');
  if (ok()) return true;
  list.push(now);
  failures.set(key, list);
  return false;
}

// ---------- site password ----------
const hashPassword = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const sign = (what) => crypto.createHmac('sha256', settings.secret).update(what).digest('base64url');
const passToken = () => `${settings.password.version}.${sign(`site:${settings.password.version}`)}`;
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
function readCookie(headers) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(headers.cookie || '');
  return m ? decodeURIComponent(m[1]) : '';
}
const passwordOn = () => settings.password.enabled && !!settings.password.hash;
const siteAllowed = (headers, remoteAddress) => !passwordOn() || isLocal(headers, remoteAddress) || safeEqual(readCookie(headers), passToken());

// Checks a password; on success returns the Set-Cookie value that lets this browser in for 60 days.
function login(password, who) {
  if (!passwordOn()) return null;
  const p = settings.password;
  const ok = guard('password', who, () => typeof password === 'string' && safeEqual(hashPassword(password, p.salt), p.hash));
  if (!ok) throw new Error('wrong_password');
  return `${COOKIE}=${encodeURIComponent(passToken())}; Path=/; Max-Age=${60 * 86400}; HttpOnly; SameSite=Lax; Secure`;
}

// A pass for one room's TV screen (a Chromecast can't type a password). Only works for watching.
const screenToken = (code) => sign(`screen:${settings.password.version}:${String(code).toUpperCase()}`);
const screenTokenValid = (code, token) => !!code && !!token && safeEqual(token, screenToken(code));

// ---------- Workshop code ----------
const workshopOn = () => settings.workshop.enabled;
function workshopAllowed(headers, remoteAddress, given, who) {
  if (!workshopOn() || isLocal(headers, remoteAddress)) return true;
  if (!given) return false;
  return guard('workshop', who, () => String(given).trim().toUpperCase() === settings.workshop.code);
}

// ---------- settings (from /admin.html) ----------
function adminView() {
  return {
    trustLan: TRUST_LAN,
    password: { enabled: passwordOn(), set: !!settings.password.hash },
    workshop: { enabled: settings.workshop.enabled, code: settings.workshop.code },
  };
}
function update({ passwordEnabled, password, workshopEnabled, newWorkshopCode } = {}) {
  if (password !== undefined) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) throw new Error('invalid_password');
    const salt = crypto.randomBytes(16).toString('hex');
    settings.password = { ...settings.password, salt, hash: hashPassword(password, salt), version: settings.password.version + 1 };
  }
  if (passwordEnabled !== undefined) {
    if (passwordEnabled && !settings.password.hash) throw new Error('password_not_set');
    settings.password.enabled = !!passwordEnabled;
  }
  if (workshopEnabled !== undefined) settings.workshop.enabled = !!workshopEnabled;
  if (newWorkshopCode) settings.workshop.code = newCode();
  save();
  return adminView();
}

module.exports = {
  isLocal, clientAddress, siteAllowed, passwordOn, login, screenToken, screenTokenValid,
  workshopOn, workshopAllowed, adminView, update, workshopCode: () => settings.workshop.code,
};
