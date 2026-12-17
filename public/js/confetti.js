const canvas = document.getElementById('confetti');
const ctx = canvas.getContext('2d');
const COLORS = ['#ffd23f', '#ff5d73', '#3ddc97', '#5cc8ff', '#ffffff', '#b387ff'];
let parts = [];
let running = false;

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
resize();

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || localStorage.getItem('cae.fx') === 'off';

export function burst(count = 150) {
  if (calm()) return;
  const w = innerWidth;
  for (let i = 0; i < count; i++) {
    const fromLeft = i % 2 === 0;
    parts.push({
      x: fromLeft ? -10 : w + 10,
      y: innerHeight * (0.55 + Math.random() * 0.3),
      vx: (fromLeft ? 1 : -1) * (4 + Math.random() * 9),
      vy: -(9 + Math.random() * 11),
      w: 6 + Math.random() * 6,
      h: 9 + Math.random() * 9,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.35,
      color: COLORS[(Math.random() * COLORS.length) | 0],
      life: 0,
      card: Math.random() < 0.12,
    });
  }
  if (!running) { running = true; requestAnimationFrame(tick); }
}

// Fireworks: shells burst at random spots in the top half, one after another, over `spread` ms.
// onBoom (optional) hears each burst, for a sound.
export function fireworks(shells = 6, spread = 2600, onBoom) {
  if (calm()) return;
  for (let s = 0; s < shells; s++) {
    setTimeout(() => {
      const x = innerWidth * (0.15 + Math.random() * 0.7);
      const y = innerHeight * (0.12 + Math.random() * 0.35);
      const hue = Math.random() * 360;
      const n = 46 + ((Math.random() * 30) | 0);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const v = 2.5 + Math.random() * 3.5;
        parts.push({ spark: true, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 60 + Math.random() * 30,
          color: `hsl(${hue + Math.random() * 40} 100% ${60 + Math.random() * 20}%)`, size: 2 + Math.random() * 2 });
      }
      onBoom?.();
      if (!running) { running = true; requestAnimationFrame(tick); }
    }, (s / Math.max(1, shells - 1)) * spread + Math.random() * 200);
  }
}

function tick() {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter((p) => p.y < innerHeight + 40 && (p.spark ? p.life < p.max : p.life < 400));
  for (const p of parts) {
    if (p.spark) {
      p.life++;
      p.vy += 0.06;
      p.vx *= 0.97;
      p.vy *= 0.97;
      p.x += p.vx;
      p.y += p.vy;
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      continue;
    }
    p.life++;
    p.vy += 0.32;
    p.vx *= 0.985;
    p.vy *= 0.985;
    p.x += p.vx;
    p.y += p.vy;
    p.r += p.vr;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.r);
    ctx.scale(1, Math.cos(p.life * 0.12 + p.r));
    if (p.card) {
      ctx.fillStyle = p.color === '#ffffff' ? '#fff' : '#111';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.fillRect(-9, -12, 18, 24);
      ctx.strokeRect(-9, -12, 18, 24);
    } else {
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    }
    ctx.restore();
  }
  if (parts.length) requestAnimationFrame(tick);
  else { running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
}
