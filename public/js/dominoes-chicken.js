// Chicken Foot's board (settings.variant 'chicken'): the starting double in the middle, six spokes
// around it, and every later double ("a chicken") with its three toes fanning out. Tiles are placed
// at absolute spots and turned to follow their branch; dominoes.js puts the result on its zoomable
// board. The board itself comes from the server as cf (see server/games/dominoes-modes/chicken.js).
//
// Tiles are laid in the order they were played, so a tile never moves once it is down. A branch
// runs straight until its next tile would land on another one; then it turns a corner (the
// smallest turn that is clear), the way real players bend a line around the table.

// Spoke directions (degrees, 0 = right, 90 = down), in the order the spokes are filled.
const SPOKE_DEG = [0, 180, -60, 120, 60, -120];
const TOE_DEG = [-52, 0, 52];
const TURNS = [0, 20, -20, 40, -40, 60, -60, 80, -80, 100, -100, 120, -120, 140, -140];
const rad = (d) => (d * Math.PI) / 180;

// Distance from the middle of a (w x h) box turned by `turn` degrees to its edge, along `deg`.
function edge(w, h, turn, deg) {
  const r = rad(deg - turn);
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  return Math.min(c ? w / 2 / c : Infinity, s ? h / 2 / s : Infinity);
}

// Works out where every tile and open end goes. Returns { html, W, H }.
// placed(entry, face, cls) draws a placed tile; endBtn(side, v, cls) an open-end target.
export function chickenBoard(cf, size, { placed, endBtn }) {
  const g = size * 0.1;
  const items = []; // { x, y, w, h, deg, html, end, dots }
  const tips = new Map(); // branch id -> { x, y, deg, parent }: where its next tile starts
  const branchOf = new Map(cf.branches.map((b) => [b.id, b]));
  const owed = new Set(cf.branches.filter((b) => !b.tiles.length).map((b) => b.id));

  // Each tile is two squares: their middles stand in for it when checking for overlaps.
  const dotsOf = (x, y, deg, dbl) => {
    const r = rad(dbl ? deg + 90 : deg);
    const dx = (Math.cos(r) * size) / 2;
    const dy = (Math.sin(r) * size) / 2;
    return [[x - dx, y - dy], [x + dx, y + dy]];
  };
  // How close the nearest other tile comes (Infinity: nothing near).
  const room = (dots, skip) => {
    let best = Infinity;
    items.forEach((it, i) => {
      if (it.end || i === skip) return;
      for (const [a, b] of it.dots) for (const [c, d] of dots) best = Math.min(best, Math.hypot(a - c, b - d));
    });
    return best;
  };
  // The spot for a tile (or an open end) at a branch's tip, turning as little as it takes; when
  // every way is crowded, the roomiest one.
  function spot(tip, dbl) {
    let best = null;
    for (const turn of TURNS) {
      const deg = tip.deg + turn;
      const half = dbl ? size / 2 : size;
      const x = tip.x + Math.cos(rad(deg)) * half;
      const y = tip.y + Math.sin(rad(deg)) * half;
      const out = { x, y, deg, dots: dotsOf(x, y, deg, dbl), room: 0 };
      out.room = room(out.dots, tip.parent);
      if (out.room >= size * 0.96) return out;
      if (!best || out.room > best.room + 0.5) best = out;
    }
    return best;
  }
  const startAt = (ox, oy, deg, dist, parent) => ({ x: ox + Math.cos(rad(deg)) * dist, y: oy + Math.sin(rad(deg)) * dist, deg, parent });

  const c = cf.center;
  items.push({ x: 0, y: 0, w: size, h: 2 * size, deg: 0, dots: dotsOf(0, 0, 0, true), html: placed(c, `${c.a}-${c.b}`, 'd-v cf-center') });
  const spokes = cf.branches.filter((b) => b.from === 'c');
  for (const b of spokes) {
    const deg = SPOKE_DEG[b.slot];
    tips.set(b.id, startAt(0, 0, deg, Math.max(edge(size, 2 * size, 0, deg), size * 1.15) + g, 0));
  }
  // Every placed tile, in the order it was played.
  const laid = cf.branches.flatMap((b) => b.tiles.map((e) => ({ e, b }))).sort((x, y) => x.e.n - y.e.n);
  const toesOf = new Map();
  for (const b of cf.branches) if (b.from !== 'c') { if (!toesOf.has(b.from)) toesOf.set(b.from, []); toesOf.get(b.from).push(b); }
  for (const { e, b } of laid) {
    const tip = tips.get(b.id);
    if (!tip) continue;
    const dbl = e.a === e.b;
    const at = spot(tip, dbl);
    // A non-double lies along its branch with its first number toward the root; a double lies across.
    items.push({ x: at.x, y: at.y, w: dbl ? size : 2 * size, h: dbl ? 2 * size : size, deg: at.deg, dots: at.dots, html: placed(e, `${e.a}-${e.b}`, dbl ? 'd-v' : 'd-h') });
    const idx = items.length - 1;
    const half = dbl ? size / 2 : size;
    tips.set(b.id, startAt(at.x, at.y, at.deg, half + g, idx));
    if (dbl) {
      for (const toe of toesOf.get(e.n) || []) {
        const td = at.deg + TOE_DEG[toe.slot];
        tips.set(toe.id, startAt(at.x, at.y, td, Math.max(edge(size, 2 * size, at.deg, td), toe.slot === 1 ? 0 : size * 0.95) + g, idx));
      }
    }
  }
  // The open ends: a tile-sized target at each tip still open (or owed).
  for (const b of cf.branches) {
    const last = b.tiles[b.tiles.length - 1];
    if (last && last.a === last.b) continue; // its toes carry on
    const tip = tips.get(b.id);
    if (!tip) continue;
    const at = spot(tip, false);
    items.push({ x: at.x, y: at.y, w: 2 * size, h: size, deg: at.deg, end: true, html: endBtn(b.id, branchOf.get(b.id).v, `cf-end ${owed.has(b.id) ? 'owed' : ''}`) });
  }

  // Bounds of the turned boxes, then everything moves so the top left is at (pad, pad).
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const it of items) {
    const r = rad(it.deg);
    const ex = (Math.abs(Math.cos(r)) * it.w + Math.abs(Math.sin(r)) * it.h) / 2;
    const ey = (Math.abs(Math.sin(r)) * it.w + Math.abs(Math.cos(r)) * it.h) / 2;
    minX = Math.min(minX, it.x - ex); maxX = Math.max(maxX, it.x + ex);
    minY = Math.min(minY, it.y - ey); maxY = Math.max(maxY, it.y + ey);
  }
  const pad = size * 0.4;
  const W = maxX - minX + 2 * pad;
  const H = maxY - minY + 2 * pad;
  const html = items.map((it) => {
    const left = it.x - minX + pad - it.w / 2;
    const top = it.y - minY + pad - it.h / 2;
    return `<div class="cf-at ${it.end ? 'cf-tip' : ''}" style="left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${it.w}px;height:${it.h}px;transform:rotate(${it.deg}deg)">${it.html}</div>`;
  }).join('');
  return { html: `<div class="d-board cf-board" style="--s:${size}px;width:${W.toFixed(1)}px;height:${H.toFixed(1)}px">${html}</div>`, W, H };
}
