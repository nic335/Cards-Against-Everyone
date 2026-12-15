import { t } from './i18n.js';

export const $ = (sel, el = document) => el.querySelector(sel);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escText = (s) => esc(s).replace(/\n/g, '<br>');
export const h = (html) => { const tpl = document.createElement('template'); tpl.innerHTML = html.trim(); return tpl.content.firstElementChild; };
export const vibrate = (p) => {
  // Browsers block (and log an error for) vibration before the first tap on the page.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try { navigator.vibrate?.(p); } catch { /* unsupported */ }
};
export const randomId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const ICONS = {
  library: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="11" height="15" rx="2" transform="rotate(-8 8.5 11.5)"/><rect x="10" y="5" width="11" height="15" rx="2" transform="rotate(8 15.5 12.5)"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  leave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>',
  crown: '<svg viewBox="0 0 24 24" width="30" height="30"><path fill="#ffd23f" stroke="#111" stroke-width="1.2" d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  sound: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>',
  mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4z"/><path d="M22 9l-6 6M16 9l6 6"/></svg>',
  cast: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M2 12a9 9 0 0 1 8 8"/><path d="M2 16a5 5 0 0 1 4 4"/><path d="M2 20h.01"/></svg>',
  tv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="13" rx="2"/><path d="M8 22h8M12 18v4"/></svg>',
};

// Each player's color, used for avatars and for their live cursor in the card library.
// FNV-1a, so names that differ by one letter ("Player 1", "Player 2") still get clearly different colors.
export function nameHue(name) {
  let hash = 2166136261;
  for (const ch of name) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return (hash >>> 0) % 360;
}

export function avatar(name, cls = 'avatar') {
  return `<span class="${cls}" style="background:hsl(${nameHue(name)} 85% 68%)">${esc(name.slice(0, 1).toUpperCase())}</span>`;
}

export function hashStr(s) {
  let x = 0;
  for (const ch of String(s)) x = (x * 33 + ch.charCodeAt(0)) | 0;
  return Math.abs(x);
}

// Smaller text for longer cards. The last steps are for a long black card filled with long answers.
const SIZES = ['long', 'xlong', 'xxlong', 'x3long', 'x4long'];
export function sizeClass(len) {
  return len > 280 ? 'x4long' : len > 200 ? 'x3long' : len > 150 ? 'xxlong' : len > 110 ? 'xlong' : len > 70 ? 'long' : '';
}

export function blackHTML(text, answers) {
  const parts = text.split(/_+/);
  if (!answers) return parts.map(escText).join('<span class="blank-line"></span>');
  const clean = answers.map((a) => a.replace(/\.$/, ''));
  if (parts.length === 1) return `${escText(text)} <span class="fill">${esc(answers.join(' + '))}</span>`;
  return parts.map((p, i) => (i === 0 ? escText(p) : `<span class="fill">${esc(clean[i - 1] ?? '')}</span>${escText(p)}`)).join('');
}

// On a card that also shows "Pick 2" the name would be cut off, so it keeps just the logo there.
function brandHTML(short) { return `<span class="brand"><i></i>${short ? '' : esc(t('appName'))}</span>`; }

export function cardHTML({ type, text = '', pick = 1, author, answers, cls = '', inner }) {
  const len = text.length + (answers ? answers.join('').length : 0);
  const body = inner ?? (type === 'black' ? blackHTML(text, answers) : escText(text));
  const pickBadge = type === 'black' && pick > 1
    ? `<span class="pick">${pick >= 3 ? `${esc(t('drawN', 2))} <b>2</b> ` : ''}${esc(t('pickN', pick).replace(/\d+/, ''))} <b>${pick}</b></span>` : '';
  return `<div class="card ${type} ${sizeClass(len)} ${cls}">
    <div class="card-text">${body}</div>
    <div class="card-foot">${author ? `<span class="author brand">${esc(t('by'))} ${esc(author)}</span>` : brandHTML(!!pickBadge)}${pickBadge}</div>
  </div>`;
}

export const backHTML = () => `<div class="card back"><div class="back-logo">${t('appName').split(' ').map(esc).join('<br>')}</div></div>`;

// Fills the big black card in place, showing `answers` in the blanks (or empty blank lines).
export function setBlackAnswers(slot, black, answers) {
  const html = blackHTML(black.text, answers).replace(/<span class="fill"><\/span>/g, '<span class="blank-line"></span>');
  const textEl = $('.card-text', slot);
  if (!textEl || textEl.dataset.html === html) return;
  textEl.innerHTML = html;
  textEl.dataset.html = html;
  const card = $('.card', slot);
  card.classList.remove(...SIZES);
  const sc = sizeClass(black.text.length + (answers ? answers.join('').length : 0));
  if (sc) card.classList.add(sc);
}

export function keyed(container, items, keyFn, create, update) {
  const existing = new Map();
  for (const el of container.children) if (el.dataset.key && !el.dataset.leaving) existing.set(el.dataset.key, el);
  const keep = new Set();
  let prev = null;
  items.forEach((item, i) => {
    const k = String(keyFn(item));
    keep.add(k);
    let el = existing.get(k);
    if (!el) { el = create(item, i); el.dataset.key = k; }
    update?.(el, item, i);
    const expected = prev ? prev.nextElementSibling : container.firstElementChild;
    if (el !== expected) container.insertBefore(el, expected);
    prev = el;
  });
  for (const [k, el] of existing) {
    if (keep.has(k)) continue;
    if (el.classList.contains('fly')) { el.dataset.leaving = '1'; setTimeout(() => el.remove(), 600); } else el.remove();
  }
}

// ---------- sideways-scrolling rows (hand, filters, ...) on a computer ----------
// Phones swipe these rows; a mouse can't. This adds click-and-drag, scroll-wheel and
// edge arrow buttons so every card can be reached on a computer too.
const HSCROLL = '.hand, .history, .filters, .lib-live-row';
const canScroll = (el) => el.scrollWidth > el.clientWidth + 1;
let snapTimer = null;
// Scroll snapping fights small programmatic moves, so it is paused while dragging/wheeling.
function pauseSnap(el) {
  el.classList.add('hs-drag');
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => el.classList.remove('hs-drag'), 160);
}

addEventListener('wheel', (e) => {
  const el = e.target.closest?.(HSCROLL);
  if (!el || !canScroll(el) || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  const max = el.scrollWidth - el.clientWidth;
  const dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
  if ((dy > 0 && el.scrollLeft >= max - 1) || (dy < 0 && el.scrollLeft <= 0)) return; // at the end: let the page scroll
  e.preventDefault();
  pauseSnap(el);
  el.scrollLeft += dy;
}, { passive: false });

addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 0) return;
  const el = e.target.closest?.(HSCROLL);
  if (!el || !canScroll(el) || e.target.closest('.hs-btn, input, textarea, select')) return;
  const startX = e.clientX;
  const startLeft = el.scrollLeft;
  let dragged = false;
  const move = (m) => {
    const dx = m.clientX - startX;
    if (!dragged && Math.abs(dx) < 6) return;
    if (!dragged) { dragged = true; el.classList.add('hs-drag'); clearTimeout(snapTimer); }
    el.scrollLeft = startLeft - dx;
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    if (!dragged) return;
    el.classList.remove('hs-drag'); // snapping resumes and settles on the nearest card
    // A drag is not a click: swallow the click that follows the mouse release.
    const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
    addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', eat, { capture: true }), 0);
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
});

const CHEVRON = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
// Wraps each sideways row in `root` with left/right arrow buttons (shown only with a mouse, and
// only when there is more to see that way). Safe to call repeatedly.
export function enhanceScrollers(root) {
  for (const el of root.querySelectorAll(HSCROLL)) {
    if (el.dataset.hs) continue;
    el.dataset.hs = '1';
    const wrap = document.createElement('div');
    wrap.className = `hs-wrap ${el.classList.contains('filters') ? 'small' : ''}`;
    el.replaceWith(wrap);
    const left = h(`<button class="hs-btn l" type="button" tabindex="-1" aria-label="${esc(t('scrollLeft'))}">${CHEVRON('M15 5l-7 7 7 7')}</button>`);
    const right = h(`<button class="hs-btn r" type="button" tabindex="-1" aria-label="${esc(t('scrollRight'))}">${CHEVRON('M9 5l7 7-7 7')}</button>`);
    wrap.append(el, left, right);
    const step = () => Math.max(120, el.clientWidth * 0.8);
    left.onclick = () => el.scrollBy({ left: -step(), behavior: 'smooth' });
    right.onclick = () => el.scrollBy({ left: step(), behavior: 'smooth' });
    const sync = () => {
      const max = el.scrollWidth - el.clientWidth;
      wrap.classList.toggle('can-l', el.scrollLeft > 2);
      wrap.classList.toggle('can-r', el.scrollLeft < max - 2);
    };
    el.addEventListener('scroll', sync, { passive: true });
    new ResizeObserver(sync).observe(el);
    new MutationObserver(sync).observe(el, { childList: true });
    sync();
  }
}

// ---------- submissions (face-down cards that flip) ----------
export function createSub(sub, pick, onTap) {
  const node = h('<div class="sub"></div>');
  for (let i = 0; i < pick; i++) {
    node.appendChild(h(`<div class="flip"><div class="flip-inner"><div class="face back">${backHTML()}</div><div class="face front"></div></div></div>`));
  }
  if (onTap) node.onclick = () => onTap(sub.id);
  return node;
}

// opts: { judging, focusId, winnerId (null while suspense), onFlip }
export function updateSub(node, sub, i, opts) {
  if (sub.revealed && sub.cards) {
    node.querySelectorAll('.flip').forEach((f, j) => {
      const front = $('.front', f);
      if (front.firstElementChild || !sub.cards[j]) return;
      const c = sub.cards[j];
      front.innerHTML = cardHTML({ type: 'white', text: c.text, cls: c.written ? 'blank written' : '' });
      const d = 30 + (opts.judging ? j * 120 : i * 90 + j * 120);
      setTimeout(() => { f.classList.add('flipped'); if (j === 0) opts.onFlip?.(); }, d);
    });
  }
  const { winnerId } = opts;
  node.classList.toggle('focus', !!opts.judging && opts.focusId === sub.id);
  node.classList.toggle('winner', !!winnerId && winnerId === sub.id);
  node.classList.toggle('loser', !!winnerId && winnerId !== sub.id);
  if (winnerId && sub.playerName && !$('.who', node)) {
    node.insertAdjacentHTML('beforeend', `<span class="who" style="animation-delay:${0.25 + i * 0.08}s">${esc(sub.playerName)}</span>`);
    if (sub.id === winnerId) node.insertAdjacentHTML('beforeend', `<span class="crown">${ICONS.crown}</span>`);
  }
}

// ---------- toasts & sheets ----------
export function toast(msg, type = '') {
  const el = h(`<div class="toast ${type}">${esc(msg)}</div>`);
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, 2600);
}

export function sheet(html, onMount) {
  return new Promise((resolve) => {
    const root = h(`<div class="modal-backdrop"><div class="sheet">${html}</div></div>`);
    const close = (val) => {
      root.classList.add('closing');
      setTimeout(() => root.remove(), 220);
      resolve(val);
    };
    root.addEventListener('click', (e) => { if (e.target === root) close(null); });
    $('#modal-root').appendChild(root);
    onMount?.(root.querySelector('.sheet'), close);
  });
}

export const confirmSheet = (text) => sheet(
  `<h3>${esc(text)}</h3><div class="row"><button class="btn grow" data-no>${esc(t('cancel'))}</button><button class="btn primary grow" data-yes>OK</button></div>`,
  (el, close) => { $('[data-no]', el).onclick = () => close(false); $('[data-yes]', el).onclick = () => close(true); },
).then(Boolean);

// onInput (optional) hears the text as it is typed.
export const promptSheet = (title, value = '', onInput) => sheet(
  `<h3>${esc(title)}</h3>
   <div class="stack">
     <textarea class="input" rows="3" maxlength="160" placeholder="${esc(t('blankPlaceholder'))}">${esc(value)}</textarea>
     <div class="row"><button class="btn grow" data-no>${esc(t('cancel'))}</button><button class="btn primary grow" data-yes>${esc(t('save'))}</button></div>
   </div>`,
  (el, close) => {
    const ta = $('textarea', el);
    setTimeout(() => ta.focus(), 250);
    if (onInput) ta.addEventListener('input', () => onInput(ta.value));
    $('[data-no]', el).onclick = () => close(null);
    $('[data-yes]', el).onclick = () => close(ta.value.trim() || null);
  },
);
