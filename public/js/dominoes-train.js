// Mexican Train's board (dominoes, settings.variant 'train'): the station in the middle with the
// round's engine double, and every train as a row coming out of it, half of them to the right and
// half to the left, joined to the station by spokes. dominoes.js puts it on its zoomable board.
// The server's rules: server/games/dominoes-modes/train.js.
import { t } from './i18n.js';
import { esc } from './ui.js';

export const isTrain = (s) => s?.settings?.variant === 'train';

export function trainName(s, id) {
  if (id === 'mex') return t('t_mexican');
  if (s.me && id === s.me.id) return t('t_yourTrain');
  const p = s.players.find((x) => x.id === id);
  return t('t_trainOf', p?.name || '?');
}

// The order of the trains around the station: mine first (right side, top), then the others in
// seat order, the Mexican train last.
function ordered(s) {
  const tr = s.train?.trains || [];
  const mine = tr.filter((x) => s.me && x.owner === s.me.id);
  return [...mine, ...tr.filter((x) => x.owner && !(s.me && x.owner === s.me.id)), ...tr.filter((x) => !x.owner)];
}

// The board's HTML. tileHTML draws a tile; drop = the newest tile's n (it drops in).
export function hubHTML(s, size, drop, tileHTML) {
  const st = s.train;
  const trains = ordered(s);
  const half = Math.ceil(trains.length / 2);
  const placed = (e, face, cls) => tileHTML(face, `${cls} ${e.n === drop ? 'd-drop' : ''}`).replace('class="d-tile', `data-n="${e.n}" class="d-tile`);
  const rows = trains.map((tr, i) => {
    const right = i < half;
    const dbl = (e) => e.a === e.b;
    // Left-side rows run right to left: the station end is on the right, halves swapped so numbers touch.
    const tiles = right ? tr.tiles.map((e) => placed(e, `${e.a}-${e.b}`, dbl(e) ? '' : 'd-h'))
      : [...tr.tiles].reverse().map((e) => placed(e, `${e.b}-${e.a}`, dbl(e) ? '' : 'd-h'));
    const p = s.players.find((x) => x.id === tr.owner);
    const label = `<span class="d-tag ${tr.owner ? '' : 'mex'}">${tr.owner ? esc(p?.name || '?') : `🚂 ${esc(t('t_mexican'))}`}${tr.owner && tr.open ? ' <i class="d-marker" title="' + esc(t('t_open')) + '">🚂</i>' : ''}</span>`;
    const end = `<button class="d-end" data-side="${esc(tr.id)}" aria-label="${esc(trainName(s, tr.id))} · ${esc(t('d_playOn', tr.v))}"></button>`;
    const cls = ['d-row', 'd-train', right ? 'right' : 'left', s.me && tr.owner === s.me.id ? 'mine' : '', tr.open ? 'open' : '', st.doubleOpen === tr.id ? 'must' : '', s.turn && tr.owner === s.turn ? 'turn' : ''].join(' ');
    return `<div class="${cls}" data-train="${esc(tr.id)}" style="--s:${size}px">${right ? `${label}${tiles.join('')}${end}` : `${end}${tiles.join('')}${label}`}</div>`;
  }).join('');
  const engine = `${st.engine}-${st.engine}`;
  return `<div class="d-board d-hub-board" style="--s:${size}px"><svg class="d-spokes"></svg>
    <div class="d-hub"><small>${esc(t('t_station'))}</small>${tileHTML(engine, 'd-engine')}</div>${rows}</div>`;
}

// Places the station, the rows and the spokes once the rows have their widths.
export function layoutHub(board, size) {
  const rows = [...board.querySelectorAll('.d-train')];
  const right = rows.filter((r) => r.classList.contains('right'));
  const left = rows.filter((r) => r.classList.contains('left'));
  const rowH = size * 2.2;
  const gap = size * 0.45;
  const spoke = size * 1.6;
  const hub = board.querySelector('.d-hub');
  const hubW = hub.offsetWidth;
  const hubH = hub.offsetHeight;
  const colH = (n) => n * rowH + Math.max(0, n - 1) * gap;
  const H = Math.max(colH(right.length), colH(left.length), hubH) + size;
  const leftW = Math.max(0, ...left.map((r) => r.offsetWidth));
  const rightW = Math.max(0, ...right.map((r) => r.offsetWidth));
  const cx = leftW + spoke + hubW / 2;
  const cy = H / 2;
  const W = cx + hubW / 2 + spoke + rightW;
  hub.style.left = `${cx - hubW / 2}px`;
  hub.style.top = `${cy - hubH / 2}px`;
  const lines = [];
  const place = (list, isRight) => {
    const top = cy - colH(list.length) / 2;
    list.forEach((row, i) => {
      const y = top + i * (rowH + gap);
      row.style.top = `${y}px`;
      row.style.left = isRight ? `${cx + hubW / 2 + spoke}px` : `${cx - hubW / 2 - spoke - row.offsetWidth}px`;
      const x1 = isRight ? cx + hubW / 2 - size * 0.2 : cx - hubW / 2 + size * 0.2;
      const x2 = isRight ? cx + hubW / 2 + spoke : cx - hubW / 2 - spoke;
      const cls = ['mine', 'must', 'open'].filter((c) => row.classList.contains(c)).join(' ');
      lines.push(`<path class="${cls}" d="M${x1.toFixed(1)} ${cy.toFixed(1)} C ${((x1 + x2) / 2).toFixed(1)} ${cy.toFixed(1)}, ${((x1 + x2) / 2).toFixed(1)} ${(y + rowH / 2).toFixed(1)}, ${x2.toFixed(1)} ${(y + rowH / 2).toFixed(1)}"/>`);
    });
  };
  place(right, true);
  place(left, false);
  const svg = board.querySelector('.d-spokes');
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = lines.join('');
  board.style.width = `${W}px`;
  board.style.height = `${H}px`;
}
