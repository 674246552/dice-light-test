/* 骰子灯光规范库 · 画骰子
 * drawDie：3D 骰子（正交投影，可转动），每面按示意位置画出点位灯与角灯，亮灯带光晕并把面染上颜色
 * drawNet：六面展开图，一眼看全 28 颗灯 */
import { LEDS, N } from './engine.mjs';

// 骰子标准朝向：1 上 6 下 2 前 5 后 3 右 4 左。u = 面内向右，v = 面内向下（从外面看这一面时）
const FACES = {
  1: { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  6: { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  2: { n: [0, 0, 1], u: [1, 0, 0], v: [0, -1, 0] },
  5: { n: [0, 0, -1], u: [-1, 0, 0], v: [0, -1, 0] },
  3: { n: [1, 0, 0], u: [0, 0, -1], v: [0, -1, 0] },
  4: { n: [-1, 0, 0], u: [0, 0, 1], v: [0, -1, 0] },
};
const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return (p) => [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; };
const rotZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return (p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]; };
const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return (p) => [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; };
const D = Math.PI / 180;
// 把指定点数的面转到顶上
const TO_TOP = { 1: (p) => p, 6: rotX(180 * D), 2: rotX(-90 * D), 5: rotX(90 * D), 3: rotZ(90 * D), 4: rotZ(-90 * D) };

const LIGHT = norm([-0.45, 0.8, 0.6]);
function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// 线性亮度 → 屏幕颜色（低亮度提一点，像实体 LED 一样看得见）
const g = (v) => Math.round(255 * Math.pow(Math.max(0, Math.min(1, v)), 0.55));
const byFace = new Array(7);
for (let f = 1; f <= 6; f++) byFace[f] = LEDS.filter((l) => l.face === f);

export function drawDie(ctx, cols, o) {
  const { cx, cy, size, yaw = -0.6, pitch = 0.55, top = 6, dpr = 1, glow = 1, body = '#262a33', faceLabels = false } = o;
  const s = size / 2 * 0.62; // 半边长（像素）
  const R = (p) => rotX(pitch)(rotY(yaw)(TO_TOP[top](p)));
  const faces = [];
  for (let f = 1; f <= 6; f++) {
    const F = FACES[f];
    const n = R(F.n);
    if (n[2] <= 0.02) continue;
    faces.push({ f, n, u: R(F.u), v: R(F.v), z: n[2] });
  }
  faces.sort((a, b) => a.z - b.z);
  ctx.save();
  // 地面阴影
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const sh = ctx.createRadialGradient(cx, cy + s * 1.55, 0, cx, cy + s * 1.55, s * 1.7);
  sh.addColorStop(0, 'rgba(0,0,0,.45)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sh;
  ctx.beginPath(); ctx.ellipse(cx, cy + s * 1.55, s * 1.7, s * 0.42, 0, 0, Math.PI * 2); ctx.fill();
  for (const F of faces) {
    const c = F.n, u = F.u, v = F.v;
    // 面内坐标 (-1..1) → 屏幕
    ctx.setTransform(dpr * s * u[0], -dpr * s * u[1], dpr * s * v[0], -dpr * s * v[1], dpr * (cx + s * c[0]), dpr * (cy - s * c[1]));
    const shade = 0.42 + 0.58 * Math.max(0, dot(F.n, LIGHT));
    // 面板
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = shadeHex(body, shade);
    roundRect(ctx, -0.96, -0.96, 1.92, 1.92, 0.3); ctx.fill();
    // 灯把面染色：平均颜色铺一层
    const leds = byFace[F.f];
    let ar = 0, ag = 0, ab = 0;
    for (const L of leds) { ar += cols[L.i * 3]; ag += cols[L.i * 3 + 1]; ab += cols[L.i * 3 + 2]; }
    const k = 1 / leds.length * (L_FACE_BLEED[F.f] || 1);
    ar *= k; ag *= k; ab *= k;
    if (ar + ag + ab > 0.01) {
      ctx.globalCompositeOperation = 'lighter';
      const fg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.4);
      fg.addColorStop(0, `rgba(${g(ar)},${g(ag)},${g(ab)},${0.55 * glow})`);
      fg.addColorStop(1, `rgba(${g(ar)},${g(ag)},${g(ab)},${0.12 * glow})`);
      ctx.fillStyle = fg;
      roundRect(ctx, -0.96, -0.96, 1.92, 1.92, 0.3); ctx.fill();
    }
    // 灯
    for (const L of leds) {
      const x = L.pos[0] * 0.5, y = L.pos[1] * 0.5;
      const r = cols[L.i * 3], gg = cols[L.i * 3 + 1], b = cols[L.i * 3 + 2];
      const lit = Math.max(r, gg, b);
      const rad = L.pip ? 0.17 : 0.07;
      ctx.globalCompositeOperation = 'source-over';
      if (lit < 0.02) {
        ctx.fillStyle = L.pip ? shadeHex(body, shade * 0.45) : shadeHex(body, shade * 0.8);
        ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
        continue;
      }
      if (glow) {
        ctx.globalCompositeOperation = 'lighter';
        const gr = ctx.createRadialGradient(x, y, 0, x, y, rad * 3.4);
        gr.addColorStop(0, `rgba(${g(r)},${g(gg)},${g(b)},${0.7 * glow})`);
        gr.addColorStop(1, `rgba(${g(r)},${g(gg)},${g(b)},0)`);
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(x, y, rad * 3.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      const core = Math.min(1, lit * 1.15);
      ctx.fillStyle = `rgb(${g(r + (1 - r) * core * 0.45 * lit)},${g(gg + (1 - gg) * core * 0.45 * lit)},${g(b + (1 - b) * core * 0.45 * lit)})`;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
    }
    if (faceLabels) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(255,255,255,.22)';
      ctx.font = '600 0.28px system-ui';
      ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
      ctx.fillText(String(F.f), 0.86, 0.9);
    }
  }
  ctx.restore();
}
const L_FACE_BLEED = { 1: 0.55, 6: 1 }; // 1 点面只有一颗灯，染色弱一些

export function drawNet(ctx, cols, o) {
  const { x0, y0, cell, top = 6, dpr = 1, body = '#1d2027' } = o;
  // 展开图：   1
  //          4 2 3 5
  //            6
  const at = { 1: [1, 0], 4: [0, 1], 2: [1, 1], 3: [2, 1], 5: [3, 1], 6: [1, 2] };
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (let f = 1; f <= 6; f++) {
    const [gx, gy] = at[f];
    const x = x0 + gx * cell, y = y0 + gy * cell, c = cell - 4, h = c / 2;
    ctx.globalCompositeOperation = 'source-over';
    // 黑色亮面方块：上亮下暗的渐变 + 一圈细高光边
    const bg = ctx.createLinearGradient(x, y, x, y + c);
    bg.addColorStop(0, '#22252c'); bg.addColorStop(0.5, '#0b0c10'); bg.addColorStop(1, '#050608');
    ctx.fillStyle = bg;
    roundRect(ctx, x + 2, y + 2, c, c, c * 0.16); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.lineWidth = 1; ctx.stroke();
    if (f === top) { ctx.strokeStyle = 'rgba(255,214,120,.75)'; ctx.lineWidth = 1.5; ctx.stroke(); }
    ctx.fillStyle = 'rgba(255,255,255,.28)';
    ctx.font = `600 ${Math.max(9, c * 0.16)}px system-ui`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(String(f), x + 5, y + 4);
    for (const L of byFace[f]) {
      const px = x + 2 + h + L.pos[0] * h * 0.5, py = y + 2 + h + L.pos[1] * h * 0.5;
      const r = cols[L.i * 3], gg = cols[L.i * 3 + 1], b = cols[L.i * 3 + 2];
      const lit = Math.max(r, gg, b), rad = (L.pip ? 0.15 : 0.065) * c;
      ctx.globalCompositeOperation = 'source-over';
      if (lit < 0.02) {
        if (!L.pip) continue; // 辅助灯不亮时看不见
        ctx.fillStyle = '#020203';
        ctx.beginPath(); ctx.arc(px, py, rad, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.13)'; ctx.lineWidth = 0.8; ctx.stroke();
        continue;
      }
      ctx.globalCompositeOperation = 'lighter';
      const R = rad * 2.1, a = Math.min(1, lit * 1.2);
      const gr = ctx.createRadialGradient(px, py, rad * 0.6, px, py, R);
      gr.addColorStop(0, `rgba(${g(r)},${g(gg)},${g(b)},${(0.45 * a).toFixed(3)})`);
      gr.addColorStop(1, `rgba(${g(r)},${g(gg)},${g(b)},0)`);
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(px, py, R, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgb(${g(r)},${g(gg)},${g(b)})`;
      ctx.beginPath(); ctx.arc(px, py, rad, 0, Math.PI * 2); ctx.fill();
      if (L.pip && lit > 0.3) { // 亮的点位中心偏白，像灯珠
        const hc = ctx.createRadialGradient(px, py, 0, px, py, rad * 0.7);
        hc.addColorStop(0, `rgba(255,255,255,${(0.75 * (lit - 0.3) / 0.7).toFixed(3)})`);
        hc.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = hc;
        ctx.beginPath(); ctx.arc(px, py, rad * 0.7, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
const shadeCache = new Map();
function shadeHex(hex, k) {
  const key = hex + ((k * 64) | 0);
  let v = shadeCache.get(key);
  if (!v) {
    const n = parseInt(hex.slice(1), 16), kk = ((k * 64) | 0) / 64;
    v = `rgb(${Math.round(((n >> 16) & 255) * kk)},${Math.round(((n >> 8) & 255) * kk)},${Math.round((n & 255) * kk)})`;
    shadeCache.set(key, v);
  }
  return v;
}
export const LED_COUNT = N;
