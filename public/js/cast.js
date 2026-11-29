// Google Cast sender: puts the room's TV screen on a Chromecast while this phone keeps playing.
// Only active when the server was started with CAST_APP_ID (it adds <meta name="cast-app-id">),
// and only in browsers that ship the Cast API (Chrome on Android and desktop).
// The Chromecast loads /cast.html, which shows /?watch=<code> once this phone sends it the code.
export const CAST_NS = 'urn:x-cast:cards-against-everyone';
const APP_ID = document.querySelector('meta[name="cast-app-id"]')?.content || '';

let ctx = null;
let castState = 'NO_DEVICES_AVAILABLE';
let room = null; // { code, lang } this phone wants on the TV
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

// 'unavailable' (no Cast support or no Chromecast nearby), 'idle', 'connecting' or 'connected'.
export function castStatus() {
  if (!ctx) return 'unavailable';
  return { NO_DEVICES_AVAILABLE: 'unavailable', NOT_CONNECTED: 'idle', CONNECTING: 'connecting', CONNECTED: 'connected' }[castState] || 'unavailable';
}
export const castDevice = () => ctx?.getCurrentSession()?.getCastDevice()?.friendlyName || '';
export function onCastChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

let started = false;
export function initCast() {
  if (started || !APP_ID) return;
  started = true;
  window.__onGCastApiAvailable = (ok) => {
    if (!ok || !window.cast?.framework) return;
    const f = cast.framework;
    ctx = f.CastContext.getInstance();
    ctx.setOptions({ receiverApplicationId: APP_ID, autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
    ctx.addEventListener(f.CastContextEventType.CAST_STATE_CHANGED, (e) => { castState = e.castState; notify(); });
    ctx.addEventListener(f.CastContextEventType.SESSION_STATE_CHANGED, (e) => {
      const live = e.sessionState === f.SessionState.SESSION_STARTED || e.sessionState === f.SessionState.SESSION_RESUMED;
      if (live && room) send(); // a phone reloading mid-game re-sends its room once it knows it
      notify();
    });
    castState = ctx.getCastState();
    notify();
  };
  const s = document.createElement('script');
  s.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
  s.async = true;
  document.head.appendChild(s);
}

// With the site password on, the Chromecast (outside the LAN, and unable to type) gets a
// watch-only pass for this room from the server, through this phone.
async function screenPass(code) {
  try { return (await (await fetch(`/api/access/screen-token?code=${encodeURIComponent(code)}`)).json()).token || null; } catch { return null; }
}
async function send() {
  const session = ctx?.getCurrentSession();
  if (!session) return;
  const r = room;
  const token = r ? await screenPass(r.code) : null;
  if (r !== room) return; // the room changed while asking; that change sends its own message
  session.sendMessage(CAST_NS, { type: 'watch', code: r?.code || null, lang: r?.lang || 'en', token }).catch(() => {});
}

// Tells the TV which room to show (null to go back to its waiting screen). Cheap to call on every render.
export function castRoom(code, lang) {
  const next = code ? { code, lang } : null;
  if (next?.code === room?.code && next?.lang === room?.lang) return;
  const left = !!room && !next;
  room = next;
  if (room || left) send(); // only send "no room" when this phone actually left one
}

export async function toggleCast() {
  if (!ctx) return;
  if (castStatus() === 'connected') { ctx.endCurrentSession(true); return; }
  try { await ctx.requestSession(); } catch { /* the user closed the device picker */ }
}
