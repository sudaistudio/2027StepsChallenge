// Motion for the employee page: the spark-built logo, the stream ring, flying picks and the group celebration.
import { STREAMS } from './days.js';
const CORAL = '#F5C3B0', SAGE = '#C5DCC9', CREAM = '#F5D04C'; // brand peach, mint and highlight yellow
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const TAU = Math.PI * 2;
const DAYS = STREAMS.map(([, n]) => n); // each arc is as long as its stream
const SIZE = 0.64, LIFT = -0.36; // the flower sits in the upper half of the ring, with the words below it
const clamp = (x) => Math.max(0, Math.min(1, x));
const out = (x) => 1 - (1 - clamp(x)) ** 3;
const mix = (a, b, k) => a + (b - a) * k;
const rnd = (a, b) => a + Math.random() * (b - a);

const glow = (color) => {
  const c = document.createElement('canvas'); c.width = c.height = 48;
  const g = c.getContext('2d'); const r = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  r.addColorStop(0, '#fff'); r.addColorStop(0.16, color); r.addColorStop(0.42, `${color}44`); r.addColorStop(1, `${color}00`);
  g.fillStyle = r; g.fillRect(0, 0, 48, 48); return c;
};
const SPARK = [CORAL, SAGE, CREAM].map(glow);

const MARK = 'M88 66C66 66 60 130 60 180A190 190 0 0 0 440 180C440 130 434 66 412 66C378 66 300 150 250 247C200 150 122 66 88 66Z';
const markShape = new Path2D(MARK); markShape.arc(250, 111, 47, 0, TAU);
function markPoints(n) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', MARK);
  const len = path.getTotalLength();
  return Array.from({ length: n }, (_, i) => {
    if (i % 5 === 0) { const a = Math.random() * TAU; return [Math.cos(a) * 47, 111 + Math.sin(a) * 47 - 218].map((v) => v / 345); }
    const p = path.getPointAtLength((i / n) * len); return [(p.x - 250) / 345, (p.y - 218) / 345];
  });
}

const ARCS = (() => { let a = -TAU / 4; const all = DAYS.reduce((x, y) => x + y); return DAYS.map((d) => { const s = a; a += (d / all) * TAU; return [s + 0.045, a - 0.045]; }); })();

function fit(canvas) {
  const k = Math.min(devicePixelRatio || 1, 2); const w = canvas.clientWidth; const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); }
  const g = canvas.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h];
}

// ---- the opening: three people walk in from three sides and meet ----
const WALK = 1.9;   // seconds of footsteps before they meet
const GLIDE = 5;  // when the finished ring starts moving to its place on the page
const swing = (x) => { const k = clamp(x); return k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2; };
function footprints(g, t, cx, cy, W, H) {
  const steps = 7; const u = Math.min(1.5, Math.max(1, Math.min(W, H) / 520));
  for (let who = 0; who < 3; who++) {
    const a = -TAU / 4 + (who / 3) * TAU; const dx = Math.cos(a); const dy = Math.sin(a);
    const far = Math.min((W / 2) / Math.max(0.01, Math.abs(dx)), (dy < 0 ? cy : H - cy) / Math.max(0.01, Math.abs(dy))) * 0.94;
    for (let i = 0; i < steps; i++) {
      const age = t - 0.1 - i * 0.235 - who * 0.05; if (age < 0) continue;
      const d = mix(far, 34, i / (steps - 1)); const side = (i % 2 ? 1 : -1) * 13 * u;
      const pop = 0.6 + 0.4 * out(age / 0.18); const fade = clamp(age / 0.08) * (1 - clamp((age - 0.45) / 0.75));
      if (fade <= 0) continue;
      g.save(); g.translate(cx + dx * d - dy * side, cy + dy * d + dx * side); g.rotate(a - TAU / 4); g.scale(u * pop, u * pop);
      g.globalAlpha = fade * 0.55; g.drawImage(SPARK[who], -46, -46, 92, 92);
      g.globalAlpha = fade; g.fillStyle = [CORAL, SAGE, CREAM][who];
      g.beginPath(); g.ellipse(0, -9, 8.5, 13, 0, 0, TAU); g.ellipse(0, 16, 6.2, 7.5, 0, 0, TAU); g.fill(); g.restore();
    }
  }
}

// Everything is worked out from the clock, so it looks the same on fast and slow phones.
// onMove places the words while the ring is travelling; onReady shows the rest of the page.
export function stage(canvas, holder, { onArc, onWords, onMove, onReady }) {
  const small = innerWidth < 700;
  const nMark = small ? 210 : 300; const nRing = small ? 170 : 260; const nStar = small ? 60 : 110;
  const pts = markPoints(nMark);
  const bits = [];
  const add = (role, i, extra) => bits.push({ role, a: rnd(0, TAU), r: rnd(0.82, 1.15), w: rnd(2.2, 4.2), late: rnd(0, 0.55), size: rnd(3, 8), ph: rnd(0, TAU), ...extra });
  pts.forEach((p, i) => add('mark', i, { p, c: i % 6 ? 0 : 2 }));
  for (let i = 0; i < nRing; i++) { const k = i % ARCS.length; add('ring', i, { t: rnd(...ARCS[k]), wob: rnd(-0.025, 0.025), c: k % 2 }); }
  for (let i = 0; i < nStar; i++) add('star', i, { sx: Math.random(), sy: Math.random(), size: rnd(2, 8), c: i % 3 });

  let t0 = calm.matches ? performance.now() - 20000 : null; // the clock starts at the first frame someone can see
  let words = false; let ready = false;
  const showWords = () => { if (!words) { words = true; onWords(); } };
  const finish = () => { showWords(); if (!ready) { ready = true; onReady(); } };
  const skip = () => { if (t0 !== null && !ready) t0 = Math.min(t0, performance.now() - GLIDE * 1000); };
  if (!calm.matches) { for (const e of ['pointerdown', 'keydown', 'wheel']) addEventListener(e, skip, { passive: true }); setTimeout(finish, 9000); }
  let arc = -1; let slow = 0; let last = 0; let share = 1;
  const mouse = { x: -999, y: -999 };
  addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });

  function draw(now) {
    t0 ??= now;
    const real = (now - t0) / 1000; // seconds since opening
    const T = (real - WALK) * 1.25; // seconds since the three met, run a little faster
    const [g, W, H] = fit(canvas);
    const box = holder.getBoundingClientRect();
    const shown = box.width > 0 && box.bottom > 0;
    const hx = box.left + box.width / 2; const hy = box.top + box.height / 2; const hr = Math.min(box.width, box.height) * 0.46;
    const go = ready && real > GLIDE + 1.2 ? 1 : swing((real - GLIDE) / 1.1);
    const cx = mix(W / 2, hx, go); const cy = mix(H * 0.48, hy, go); const R = mix(Math.min(W * 0.43, H * 0.36), hr, go);
    if (real > WALK + 1.95) showWords();
    if (shown) onMove(go === 1 ? '' : `translate(${cx - hx}px,${cy - hy}px) scale(${R / hr})`);
    if (real > GLIDE + 0.55) finish();
    if (T < 0) { g.globalCompositeOperation = 'lighter'; footprints(g, real, cx, cy, W, H); g.globalAlpha = 1; return; }
    const formed = out((T - 2.2) / 1);
    g.globalCompositeOperation = 'lighter';

    if (shown) {
      // halo, with a flash at the moment the logo forms
      const flash = Math.max(0, 1 - Math.abs(T - 2.75) / 0.6);
      const halo = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 2.1);
      const k = 0.2 * out(T) + 0.05 * Math.sin(T * 1.6) * formed + 0.45 * flash;
      halo.addColorStop(0, `rgba(245,195,176,${k})`); halo.addColorStop(0.45, `rgba(245,195,176,${k * 0.45})`); halo.addColorStop(1, 'rgba(245,195,176,0)');
      g.fillStyle = halo; g.fillRect(0, cy - R * 2.2, W, R * 4.4);
      // the meeting: a flash, then two waves of light
      if (T < 1.6) {
        const f = 1 - clamp(T / 0.7); const z = R * 2.4 * (0.4 + out(T / 0.5));
        g.globalAlpha = f; g.drawImage(SPARK[2], cx - z, cy - z, z * 2, z * 2);
        for (const late of [0, 0.22]) { const k = out((T - late) / 1.3); if (T > late) { g.globalAlpha = (1 - k) * 0.7; g.strokeStyle = late ? SAGE : CREAM; g.lineWidth = 7 * (1 - k) + 1; g.beginPath(); g.arc(cx, cy, k * Math.max(W, H) * 0.6, 0, TAU); g.stroke(); } }
        g.globalAlpha = 1;
      }

      if (formed > 0) {
        g.globalCompositeOperation = 'source-over';
        const s = (R * SIZE) / 345;
        g.save(); g.translate(cx, cy + LIFT * R); g.scale(s, s); g.translate(-250, -218); g.globalAlpha = formed * 0.92; g.fillStyle = '#FCAFA1'; g.fill(markShape); g.restore();
        g.lineWidth = 5; g.lineCap = 'round';
        ARCS.forEach(([a, b], i) => { g.globalAlpha = formed * 0.5; g.strokeStyle = i % 2 ? SAGE : CORAL; g.beginPath(); g.arc(cx, cy, R, a, mix(a, b, formed)); g.stroke(); });
        g.globalCompositeOperation = 'lighter';
        // the walking light: one lap passes every stream
        if (!calm.matches) {
          const lap = ((T - 3.2) / 12) % 1;
          if (T > 3.2) {
            for (let i = 0; i < 26; i++) {
              const a = -TAU / 4 + lap * TAU - i * 0.022; const z = 26 - i * 0.8;
              g.globalAlpha = (1 - i / 26) ** 2; g.drawImage(SPARK[2], cx + Math.cos(a) * R - z / 2, cy + Math.sin(a) * R - z / 2, z, z);
            }
            const at = ((lap * TAU) - TAU / 4); const n = ARCS.findIndex(([, b]) => at < b + 0.045);
            if (n !== arc) { arc = n; onArc?.(n); }
          }
        }
      }
    }

    for (let i = 0; i < bits.length; i++) {
      const b = bits[i];
      if (!shown && b.role !== 'star') continue;
      if (share < 1 && i % 2) continue;
      const open = out(T / 0.9); const spin = b.a + T * b.w * (1 - 0.6 * clamp(T / 2.4));
      const ox = cx + Math.cos(spin) * R * b.r * open; const oy = cy + Math.sin(spin) * R * b.r * open;
      let x; let y; let alpha = 0.95; let z = b.size;
      if (b.role === 'star') {
        const k = shown ? out((T - 0.15 - b.late) / 1.8) : 1;
        const sx = ((b.sx + T * 0.004 * (b.size / 8)) % 1) * W; const sy = (((b.sy - T * 0.009 * (b.size / 8)) % 1) + 1) % 1 * H;
        x = mix(ox, sx, k); y = mix(oy, sy, k); alpha = mix(0.9, 0.28 + 0.25 * Math.sin(T * 1.3 + b.ph), k);
      } else {
        const k = out((T - 1.9 - b.late) / 0.9);
        const q = b.role === 'mark' ? [b.p[0] * SIZE, b.p[1] * SIZE + LIFT] : [Math.cos(b.t) * (1 + b.wob), Math.sin(b.t) * (1 + b.wob)];
        x = mix(ox, cx + q[0] * R, k); y = mix(oy, cy + q[1] * R, k);
        alpha = mix(0.95, 0.5 + 0.4 * Math.sin(T * 2.2 + b.ph), k); z = mix(b.size * 1.5, b.size, k);
        if (k === 1) { const dx = x - mouse.x; const dy = y - mouse.y; const d = Math.hypot(dx, dy); if (d < 70 && d > 0) { const f = ((70 - d) / 70) * 22; x += (dx / d) * f; y += (dy / d) * f; } }
      }
      z *= 1.7; g.globalAlpha = clamp(alpha); g.drawImage(SPARK[b.c], x - z / 2, y - z / 2, z, z);
    }
    g.globalAlpha = 1;
  }

  function loop(now) {
    draw(now);
    if (last) { slow = now - last > 30 && now - last < 200 ? slow + 1 : Math.max(0, slow - 1); if (slow > 45) { share = 0.5; slow = 0; } } // lighter on older phones
    last = now; requestAnimationFrame(loop);
  }
  const still = () => draw(t0 + 20000);
  if (calm.matches) { finish(); still(); addEventListener('scroll', still, { passive: true }); addEventListener('resize', still); return { redraw: still }; }
  requestAnimationFrame(loop);
  return { redraw() {} };
}

// Sparks fly from the tapped name into the slot.
export function fly(from, to) {
  if (calm.matches || !from || !to) return;
  const x0 = from.left + from.width / 2; const y0 = from.top + from.height / 2; const x1 = to.left + to.width / 2; const y1 = to.top + to.height / 2;
  for (let i = 0; i < 16; i++) {
    const s = document.createElement('i'); s.className = `spark ${i % 3 ? '' : 'sage'}`; document.body.append(s);
    const bx = mix(x0, x1, 0.4) + rnd(-110, 110); const by = Math.min(y0, y1) - rnd(-10, 90);
    s.animate([
      { transform: `translate(${x0 + rnd(-50, 50)}px,${y0 + rnd(-12, 12)}px) scale(1.2)`, opacity: 1 },
      { transform: `translate(${bx}px,${by}px) scale(1)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${x1}px,${y1}px) scale(.3)`, opacity: 0.2 },
    ], { duration: rnd(480, 760), delay: i * 9, easing: 'cubic-bezier(.4,0,.5,1)', fill: 'both' }).onfinish = () => s.remove();
  }
}

// Three lights spiral together, then burst into petals.
export function burst(canvas) {
  if (calm.matches) return;
  const t0 = performance.now(); let petals;
  const colors = ['#F5D04C', '#F5C3B0', '#C5DCC9', '#ffffff', '#FCAFA1'];
  requestAnimationFrame(function frame(now) {
    const T = (now - t0) / 1000; if (!canvas.isConnected || canvas.clientWidth === 0) return;
    const [g, W, H] = fit(canvas); const cx = W / 2; const cy = H * 0.34;
    if (T < 0.95) {
      g.globalCompositeOperation = 'lighter'; const k = clamp(T / 0.9) ** 2;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 16; j++) {
        const q = Math.max(0, k - j * 0.012); const a = (i / 3) * TAU - TAU / 4 + q * 5; const r = (1 - q) * Math.min(W, H) * 0.42; const z = 64 - j * 3;
        g.globalAlpha = (1 - j / 16) ** 2; g.drawImage(SPARK[i], cx + Math.cos(a) * r - z / 2, cy + Math.sin(a) * r - z / 2, z, z);
      }
    } else {
      petals ||= Array.from({ length: W < 700 ? 90 : 150 }, () => { const a = rnd(0, TAU); const v = rnd(120, 620); return { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 180, s: rnd(7, 17), c: colors[Math.floor(rnd(0, 5))], r: rnd(0, TAU), w: rnd(-5, 5), f: rnd(2, 5) }; });
      const t = T - 0.95; const ring = out(t / 0.8);
      g.globalAlpha = (1 - ring) * 0.8; g.strokeStyle = '#F5D04C'; g.lineWidth = 6 * (1 - ring) + 1; g.beginPath(); g.arc(cx, cy, ring * Math.min(W, H) * 0.6, 0, TAU); g.stroke();
      const drag = (1 - Math.exp(-1.7 * t)) / 1.7;
      for (const p of petals) {
        g.save(); g.globalAlpha = clamp((4.6 - t) / 1.4);
        g.translate(cx + p.vx * drag + Math.sin(t * 2 + p.r) * 12, cy + p.vy * drag + 62 * t * t * 0.75); g.rotate(p.r + p.w * t); g.scale(1, Math.cos(t * p.f) * 0.8 + 0.2);
        g.fillStyle = p.c; g.beginPath(); g.moveTo(0, -p.s); g.quadraticCurveTo(p.s, -p.s * 0.2, 0, p.s); g.quadraticCurveTo(-p.s, -p.s * 0.2, 0, -p.s); g.fill(); g.restore();
      }
      if (t > 4.7) { g.clearRect(0, 0, W, H); return; }
    }
    requestAnimationFrame(frame);
  });
}
