// Visual flourishes layered over the game: big-moment banners, floating emoji reactions, emoji rain,
// the last-seconds countdown, screen-edge glows, sparkles and "+1"s. Everything is drawn in one
// fixed layer that never takes clicks, and nothing here changes the game itself.
// "Calm" (the system's reduced-motion setting, or the Animations switch in the sound sheet) skips
// the moving extras and keeps only what carries information.
import { esc } from './ui.js';

const KEY = 'cae.fx';
const media = matchMedia('(prefers-reduced-motion: reduce)');
export const enabled = () => localStorage.getItem(KEY) !== 'off';
export const calm = () => media.matches || !enabled();
export function setEnabled(on) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  syncBody();
}
function syncBody() { document.body.classList.toggle('fx-calm', calm()); }
media.addEventListener?.('change', syncBody);
syncBody();

let layer = null;
function getLayer() {
  if (!layer || !layer.isConnected) {
    layer = document.createElement('div');
    layer.id = 'fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[(Math.random() * list.length) | 0];
function add(html, ms) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  const node = tpl.content.firstElementChild;
  getLayer().appendChild(node);
  setTimeout(() => node.remove(), ms);
  return node;
}
// The middle of an element, in viewport pixels (or the middle of the screen).
function centerOf(el) {
  const r = el?.getBoundingClientRect?.();
  if (!r || (!r.width && !r.height)) return { x: innerWidth / 2, y: innerHeight / 2 };
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// A big title across the middle of the screen. kind picks the look: czar, round, allin, win, streak, rando.
let bannerNode = null;
export function banner(html, { kind = 'round', ms = 1600 } = {}) {
  bannerNode?.remove();
  bannerNode = add(`<div class="fx-banner fx-${kind}" style="--ms:${ms}ms"><div class="fx-banner-inner">${html}</div></div>`, ms);
}

// An emoji reaction drifting up from the bottom, with who sent it.
const live = [];
export function floatEmoji(emoji, name = '') {
  // A flood of reactions would hide the game: keep at most 24 on screen.
  const now = Date.now();
  while (live.length && now - live[0] > 3200) live.shift();
  if (live.length >= 24) return;
  live.push(now);
  const x = rand(8, 92);
  const drift = rand(-12, 12);
  const dur = calm() ? 1800 : rand(2600, 3400);
  add(`<div class="fx-float${calm() ? ' still' : ''}" style="left:${x}%;--drift:${drift}vw;--dur:${dur}ms;--rot:${rand(-25, 25)}deg">
    <span class="e">${esc(emoji)}</span>${name ? `<small>${esc(name)}</small>` : ''}</div>`, dur);
}

// Emoji falling from the top of the screen.
export function rain(emojis, count = 28, spread = 1400) {
  if (calm()) return;
  for (let i = 0; i < count; i++) {
    const dur = rand(1800, 2900);
    const delay = rand(0, spread);
    add(`<div class="fx-rain" style="left:${rand(0, 100)}%;--dur:${dur}ms;animation-delay:${delay}ms;font-size:${rand(22, 44)}px;--spin:${rand(-360, 360)}deg">${esc(pick(emojis))}</div>`, dur + delay + 50);
  }
}

// The last seconds of a time limit: a big number in the middle.
export function countdown(n) {
  add(`<div class="fx-count${n <= 1 ? ' last' : ''}">${n}</div>`, 900);
}

// A glow around the edges of the screen: danger (time running out), gold (you won), czar (you judge).
const glowTimers = {};
export function glow(kind, on, ms = 0) {
  document.body.classList.toggle(`fx-glow-${kind}`, !!on);
  clearTimeout(glowTimers[kind]);
  if (on && ms) glowTimers[kind] = setTimeout(() => glow(kind, false), ms);
}

// Darkens everything but the middle for a moment (the winner's reveal).
export function spotlight(ms = 2400) {
  if (calm()) return;
  add('<div class="fx-spot"></div>', ms).style.setProperty('--ms', `${ms}ms`);
}

// Little stars bursting out of an element.
export function sparkle(el, count = 14, chars = ['✦', '✧', '★', '•']) {
  if (calm()) return;
  const { x, y } = centerOf(el);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand(-0.3, 0.3);
    const d = rand(40, 110);
    add(`<span class="fx-spark" style="left:${x}px;top:${y}px;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;color:hsl(${rand(35, 55)} 100% ${rand(60, 80)}%)">${pick(chars)}</span>`, 800);
  }
}

// "+1" (or any short text) rising out of an element.
export function floatText(el, text, cls = '') {
  const { x, y } = centerOf(el);
  add(`<span class="fx-plus ${cls}" style="left:${x}px;top:${y}px">${esc(text)}</span>`, 1400);
}

// Shakes an element once (time up, a wrong move).
export function shake(el) {
  if (!el || calm()) return;
  el.classList.remove('fx-shake'); void el.offsetWidth; el.classList.add('fx-shake');
  setTimeout(() => el.classList.remove('fx-shake'), 600);
}

// A shine that follows the pointer over cards (computers only: phones have no hover).
export function shine(container) {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  container.addEventListener('pointermove', (e) => {
    const card = e.target.closest?.('.card');
    if (!card || !container.contains(card)) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    card.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
    card.classList.add('fx-lit');
  });
  container.addEventListener('pointerout', (e) => {
    const card = e.target.closest?.('.card');
    if (card && !card.contains(e.relatedTarget)) card.classList.remove('fx-lit');
  });
}

// Counts a number up inside an element (scores on the podium).
export function countUp(el, to, ms = 1200, delay = 0) {
  if (!el) return;
  if (calm() || to <= 0) { el.textContent = to; return; }
  el.textContent = '0';
  setTimeout(() => {
    const t0 = performance.now();
    const step = (now) => {
      const u = Math.min(1, (now - t0) / ms);
      el.textContent = Math.round(to * (1 - (1 - u) ** 3));
      if (u < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, delay);
}

// Win streaks, worked out on this screen from who won each round.
const streak = { id: null, n: 0, round: 0 };
export function noteWin(playerId, round) {
  if (!playerId || round === streak.round) return streak.id === playerId ? streak.n : 0;
  streak.n = streak.id === playerId && round === streak.round + 1 ? streak.n + 1 : 1;
  streak.id = playerId;
  streak.round = round;
  return streak.n;
}
export const streakOf = (playerId) => (streak.id === playerId ? streak.n : 0);
export function resetStreak() { Object.assign(streak, { id: null, n: 0, round: 0 }); }

export const REACTIONS = ['😂', '🔥', '💀', '👏', '😱', '🤢', '❤️', '🙈'];

// Cards drifting slowly behind the home screen and the lobby (shown by CSS on those screens only).
(function ambient() {
  const bg = document.createElement('div');
  bg.id = 'fx-bg';
  bg.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 9; i++) {
    const s = document.createElement('i');
    s.className = i % 3 === 0 ? 'w' : 'b';
    s.style.cssText = `left:${(i * 11.3 + 4) % 100}%;--dur:${22 + (i * 7) % 15}s;--delay:${-(i * 4.1)}s;--rot:${(i * 47) % 60 - 30}deg;--sz:${50 + (i * 13) % 40}px`;
    bg.appendChild(s);
  }
  document.body.prepend(bg);
}());
