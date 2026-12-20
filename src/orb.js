// The animated orb, same drawing as the Claude artifact version.
const $ = id => document.getElementById(id);
const cv = $('orb'), ctx = cv.getContext('2d');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Orb ----------
// mode: idle | listening | thinking | speaking. level 0..1 is how much it moves.
// A dark sphere with a gold/blue rim light and two tilted rings orbiting it.
const orb = { mode: 'idle', level: 0, phase: 0, speed: 0.18, warm: 0.5 };
const MODE = {
  idle:      { speed: 0.18, warm: 0.5 },   // slow orbit, balanced light
  listening: { speed: 0.45, warm: 0.1 },   // you talking: cool blue-white
  thinking:  { speed: 2.4,  warm: 0.45 },  // rings spin fast
  speaking:  { speed: 0.7,  warm: 0.9 }    // assistant talking: warm gold flare
};
const GOLD = [255, 178, 84], BLUE = [160, 190, 255];
let bump = 0, last = 0; // bump: extra energy from words arriving

function setMode(m) { orb.mode = m; }
function kick(n) { bump = Math.min(1, bump + n); }

function size() {
  const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
  cv.width = r.width * d; cv.height = r.height * d;
}
const ro = new ResizeObserver(size); ro.observe(cv);

function frame(t) {
  const s = t / 1000, dt = Math.min(0.05, s - last); last = s;
  let target = 0.06 + 0.04 * Math.sin(s * 1.2);
  if (orb.mode === 'listening') target = 0.2 + bump * 0.7;
  if (orb.mode === 'thinking') target = 0.3;
  if (orb.mode === 'speaking') target = 0.3 + 0.5 * Math.abs(Math.sin(s * 9.5) * Math.sin(s * 3.1 + 1));
  bump *= 0.94;
  orb.level += (target - orb.level) * 0.12;
  const m = MODE[orb.mode];
  orb.speed += (m.speed - orb.speed) * 0.04;
  orb.warm += (m.warm - orb.warm) * 0.05;
  orb.phase += orb.speed * dt * (reduced ? 0.2 : 1);
  draw(s);
  requestAnimationFrame(frame);
}

const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a))})`;

const RINGS = [
  { rx: 2.05, ry: 0.4,  tilt: -0.2,  alpha: 0.95, off: 0 },
  { rx: 1.8,  ry: 0.52, tilt: -0.08, alpha: 0.4,  off: 2.4 }
];

function draw(s) {
  const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2;
  const L = reduced ? orb.level * 0.4 : orb.level;
  const R = Math.min(w, h) * 0.2 * (1 + L * 0.05);
  const glowCol = mix(BLUE, GOLD, orb.warm);
  ctx.clearRect(0, 0, w, h);

  // ambient halo
  const halo = ctx.createRadialGradient(cx, cy, R * 0.8, cx, cy, R * 2.6);
  halo.addColorStop(0, rgba(glowCol, 0.18 + L * 0.35));
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo; ctx.fillRect(0, 0, w, h);

  for (const rg of RINGS) ring(rg, cx, cy, R, L, true);
  sphere(cx, cy, R, L);
  for (const rg of RINGS) ring(rg, cx, cy, R, L, false);
}

function ring(rg, cx, cy, R, L, back) {
  const N = 360, ct = Math.cos(rg.tilt), st = Math.sin(rg.tilt);
  const head = orb.phase + rg.off;
  const pt = a => {
    const x = Math.cos(a) * rg.rx * R, y = Math.sin(a) * rg.ry * R;
    return [cx + x * ct - y * st, cy + x * st + y * ct];
  };
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'butt';
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, a2 = ((i + 1) / N) * Math.PI * 2;
    if ((Math.sin(a) < 0) !== back) continue; // upper half passes behind the sphere
    // colour: gold on the right, blue on the left, shifted by mood
    const k = Math.min(1, Math.max(0, (1 + Math.cos(a)) / 2 * 0.8 + orb.warm * 0.4 - 0.1));
    const col = mix(BLUE, GOLD, k);
    // a bright streak travelling around the ring
    let d = Math.abs(((a - head) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
    const streak = Math.exp(-d * d / 0.35) + 0.4 * Math.exp(-((Math.PI - d) ** 2) / 0.5);
    const base = (back ? 0.35 : 0.6) * rg.alpha * (0.35 + 0.65 * Math.abs(Math.cos(a)));
    const lum = base * (0.5 + streak * (1 + L * 1.5)) * (0.8 + L * 0.6);
    const [x1, y1] = pt(a), [x2, y2] = pt(a2);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.strokeStyle = rgba(col, lum * 0.25); ctx.lineWidth = R * (0.07 + L * 0.06); ctx.stroke();
    ctx.strokeStyle = rgba(col, lum); ctx.lineWidth = R * (0.012 + L * 0.01); ctx.stroke();
  }
  ctx.restore();
}

function sphere(cx, cy, R, L) {
  // dark glassy body
  const body = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.3, R * 0.1, cx, cy, R);
  body.addColorStop(0, '#0e111b'); body.addColorStop(0.7, '#05060b'); body.addColorStop(1, '#020306');
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = body; ctx.fill();

  // faint inner reflection
  ctx.beginPath(); ctx.arc(cx + R * 0.05, cy + R * 0.02, R * 0.82, Math.PI * 0.95, Math.PI * 1.6);
  ctx.strokeStyle = rgba(BLUE, 0.12 + L * 0.1); ctx.lineWidth = R * 0.02; ctx.stroke();

  // rim light: gold top-right, blue-white bottom-left
  const lit = 0.75 + Math.min(0.25, L * 0.6);
  const gold = rgba(GOLD, lit * (0.6 + orb.warm * 0.6)), blue = rgba([215, 225, 255], lit * (1.1 - orb.warm * 0.5));
  let rim;
  if (ctx.createConicGradient) {
    rim = ctx.createConicGradient(-Math.PI / 4 + Math.sin(orb.phase * 0.5) * 0.25, cx, cy);
    rim.addColorStop(0, gold); rim.addColorStop(0.27, 'rgba(0,0,0,0)');
    rim.addColorStop(0.33, 'rgba(0,0,0,0)'); rim.addColorStop(0.5, blue);
    rim.addColorStop(0.67, 'rgba(0,0,0,0)'); rim.addColorStop(0.75, 'rgba(0,0,0,0)'); rim.addColorStop(1, gold);
  } else {
    rim = ctx.createLinearGradient(cx + R, cy - R, cx - R, cy + R);
    rim.addColorStop(0, gold); rim.addColorStop(1, blue);
  }
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.strokeStyle = rim;
  ctx.shadowColor = rgba(mix(BLUE, GOLD, orb.warm), 0.9); ctx.shadowBlur = R * (0.25 + L * 0.35);
  ctx.globalAlpha = 0.35; ctx.lineWidth = R * (0.1 + L * 0.1); ctx.stroke();
  ctx.globalAlpha = 1; ctx.lineWidth = R * (0.02 + L * 0.02); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.restore();
}
requestAnimationFrame(frame);
export { setMode, kick };
