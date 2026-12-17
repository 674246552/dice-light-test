/* 预览播放器：3D 骰子 + 展开图 + 分层时间轴
 * 单个灯效：循环播放；整体光效：按 拿起 → 摇晃 → 抛出 → 落地 → 展示结果 连贯演示 */
import { prepare, evaluate, timing, N, TYPES, rateBound } from './engine.mjs';
import { drawDie, drawNet } from './render.mjs';
import { fitCanvas, onFrame } from './ui.mjs';
import { GL_OK, Die3D, renderThumb } from './die3d.mjs';

// 预览窗口：持续循环的灯效按周期显示；很长的“常亮”层（≥20 秒）只显示开头
export function viewWindow(e) {
  const tm = timing(e);
  let w = 0;
  for (const l of e.layers) {
    const reps = tm.infinite ? 2 : Math.min(tm.loops, 4);
    const len = l.dur >= 20000 ? 1200 : l.dur * reps;
    w = Math.max(w, (l.delay || 0) + len);
  }
  return Math.max(800, Math.min(12000, w));
}
export function previewLen(e) {
  const tm = timing(e);
  if (tm.infinite) return Infinity;
  return Math.min(tm.end, viewWindow(e) + 900);
}
const GAP = 700; // 单次灯效播完后黑一下再重播
const isBound = (e) => e.layers.some((l) => rateBound(l) || l.hue || (l.idle != null && l.idle !== ''));

// 连贯演示里每个状态占的时间（毫秒）
export const SEQ_MS = { pickup: 1800, shake: 2600, toss: 800, land: 1500, result: 3400 };

export class Player {
  get playing() { return this._playing; }
  set playing(value) {
    if (this._playing === value) return;
    this._playing = value;
    this.onPlaying?.(value);
  }
  constructor({ die, net, timeline, size = 300 }) {
    this.cDie = die; this.cNet = net; this.cTl = timeline; this.size = size;
    this.top = 6; this.yaw = -0.62; this.pitch = 0.5; this.autoRotate = true;
    this.shake = 4; this.autoShake = true; this.playing = true; this.loop = true;
    this.t = 0; this.cols = new Float32Array(N * 3);
    this.mode = 'none'; this.onSeg = null;
    if (die) this.bindDrag(die);
    if (die && GL_OK) { try { this.gl = new Die3D(die); } catch (e) { console.warn('WebGL 不可用，改用平面骰子', e); this.gl = null; } }
    this.off = onFrame((now, dt) => this.frame(now, Math.min(100, dt || 16)));
  }
  destroy() { this.off(); this.gl?.dispose(); this.gl = null; }
  setEffect(e) {
    this.mode = e ? 'single' : 'none'; this.e = e; this.prep = e ? prepare(e) : null;
    this.len = e ? previewLen(e) : 0; this.win = e ? viewWindow(e) : 1000;
    this.bound = e && isBound(e);
    this.t = 0; this.playing = true;
  }
  setPortable(clip) {
    this.mode = 'portable'; this.clip = clip; this.len = clip.duration;
    this.restart();
  }
  // parts: {pickup: effect, ...}；只播有内容的状态
  setSequence(parts, { trim = false } = {}) {
    this.mode = 'seq';
    this.seq = ['pickup', 'shake', 'toss', 'land', 'result'].filter(k => parts[k]).map(key => {
      const e = parts[key], time = timing(e);
      const ms = trim && !time.infinite ? Math.min(time.end, SEQ_MS[key]) : SEQ_MS[key];
      return { key, e, prep: prepare(e), ms };
    });
    this.len = this.seq.reduce((n, s) => n + s.ms, 0);
    this.bound = false;
    this.t = 0; this.playing = true; this.segIdx = -1;
  }
  restart() { this.t = 0; this.segIdx = -1; this.playing = true; }
  bindDrag(c) {
    let drag = null;
    c.addEventListener('pointerdown', (ev) => { drag = { x: ev.clientX, y: ev.clientY, yaw: this.yaw, pitch: this.pitch }; c.setPointerCapture(ev.pointerId); this.autoRotateWas = this.autoRotate; this.autoRotate = false; });
    c.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      this.yaw = drag.yaw + (ev.clientX - drag.x) * 0.012;
      this.pitch = Math.max(-0.2, Math.min(1.35, drag.pitch + (ev.clientY - drag.y) * 0.01));
    });
    const up = () => { if (drag) { drag = null; this.autoRotate = this.autoRotateWas; } };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  }
  frame(now, dt) {
    if (!this.cDie || !this.cDie.isConnected) return;
    if (this.autoRotate) this.yaw += dt * 0.00025;
    if (this.playing && this.mode !== 'none') this.t += dt;
    let shake = this.shake;
    if (this.mode === 'single') {
      if (this.len !== Infinity && this.t > this.len + GAP) { if (this.loop) this.t = 0; else { this.t = this.len + GAP; this.playing = false; } }
      if (this.bound && this.autoShake) shake = 4.5 + 4.5 * Math.sin(now / 900);
      const tt = this.t > this.len ? -1 : this.t;
      if (tt < 0) this.cols.fill(0); else evaluate(this.prep, tt, { top: this.top, shake }, this.cols);
    } else if (this.mode === 'portable') {
      this.t %= this.len;
      this.clip.draw(this.t, { top: this.top, shake }, this.cols);
    } else if (this.mode === 'seq' && this.seq.length) {
      if (this.t >= this.len) { if (this.loop) this.t = 0; else { this.t = this.len - 1; this.playing = false; } }
      let acc = 0, i = 0;
      for (; i < this.seq.length; i++) { if (this.t < acc + this.seq[i].ms) break; acc += this.seq[i].ms; }
      const s = this.seq[Math.min(i, this.seq.length - 1)];
      const lt = this.t - acc;
      if (s.key === 'shake') shake = Math.min(9, lt / s.ms * 14); // 越摇越猛
      evaluate(s.prep, lt, { top: this.top, shake }, this.cols);
      if (i !== this.segIdx) { this.segIdx = i; this.onSeg?.(s.key, i); }
      this.segProgress = lt / s.ms;
      this.onProgress?.(i, this.segProgress);
    } else this.cols.fill(0);
    this.curShake = shake;
    // 收起详情时保留播放进度和联动事件，跳过零尺寸画布的绘制。
    if (this.cDie.clientWidth && this.cDie.clientHeight) this.draw();
  }
  draw() {
    const c = this.cDie, W = c.clientWidth || this.size, H = c.clientHeight || this.size;
    const wide = this.cNet && W > H * 1.2; // 详情区：右下角有展开图，骰子稍微靠左
    if (this.gl) this.gl.render(this.cols, { yaw: this.yaw, pitch: this.pitch, top: this.top, fill: wide ? 0.74 : 0.8, shiftX: wide ? -0.06 : 0 });
    else this.draw2d(c, W, H, wide);
    this.drawSide();
  }
  draw2d(c, W, H, wide) {
    const dpr = fitCanvas(c, W, H), ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    drawDie(ctx, this.cols, { cx: wide ? W * 0.45 : W / 2, cy: H / 2 - H * 0.04, size: Math.min(W, H) * (wide ? 0.8 : 0.9), yaw: this.yaw, pitch: this.pitch, top: this.top, dpr, faceLabels: true });
  }
  drawSide() {
    if (this.cNet && this.cNet.isConnected) {
      const n = this.cNet, nw = n.clientWidth, nh = n.clientHeight, nd = fitCanvas(n, nw, nh), x = n.getContext('2d');
      x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, n.width, n.height);
      const cell = Math.min(nw / 4, nh / 3);
      drawNet(x, this.cols, { x0: (nw - cell * 4) / 2, y0: (nh - cell * 3) / 2, cell, top: this.top, dpr: nd });
    }
    if (this.cTl && this.cTl.isConnected) this.drawTimeline();
  }
  drawTimeline() {
    const c = this.cTl, W = c.clientWidth, H = c.clientHeight, dpr = fitCanvas(c, W, H), x = c.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    if (this.mode !== 'single') return;
    const e = this.e, tm = timing(e), win = this.win;
    const L = 64, R = W - 10, rows = e.layers.length, rh = Math.min(22, (H - 22) / Math.max(1, rows));
    const X = (ms) => L + (R - L) * Math.min(1, ms / win);
    // 刻度
    const light = document.documentElement.dataset.theme === 'light', ink = light ? '30,36,50' : '255,255,255';
    x.fillStyle = `rgba(${ink},.4)`; x.font = '10px system-ui'; x.textAlign = 'center'; x.textBaseline = 'top';
    const step = win > 6000 ? 2000 : win > 3000 ? 1000 : win > 1200 ? 500 : 200;
    for (let ms = 0; ms <= win; ms += step) {
      x.fillRect(X(ms), H - 16, 1, 4);
      x.fillText(ms >= 1000 ? (ms / 1000) + 's' : ms + '', X(ms), H - 11);
    }
    e.layers.forEach((l, i) => {
      const y = 4 + i * rh;
      x.fillStyle = `rgba(${ink},.62)`; x.textAlign = 'left'; x.textBaseline = 'middle'; x.font = '11px system-ui';
      x.fillText(`${i + 1} ${TYPES[l.type]?.short ?? ''}`, 4, y + rh / 2 - 1);
      const loops = tm.loops >= 255 ? Math.ceil((win - (l.delay || 0)) / l.dur) + 1 : tm.loops;
      const grad = x.createLinearGradient(X(l.delay || 0), 0, X((l.delay || 0) + l.dur), 0);
      const keys = l.type === 'rainbow' ? [[0, '#ff3c3c'], [64, '#ffd23c'], [128, '#3cff8a'], [192, '#3c8cff'], [255, '#c03cff']] : (l.keys?.length ? l.keys : [[0, '#ffffff']]);
      for (const [t, col] of [...keys].sort((a, b) => a[0] - b[0])) grad.addColorStop(t / 255, col);
      for (let k = 0; k < Math.min(loops, 400); k++) {
        const a = (l.delay || 0) + k * l.dur, b = a + l.dur;
        if (a > win) break;
        x.globalAlpha = 0.85;
        x.fillStyle = l.type === 'fill' && (l.scroll || l.spread) ? grad : (keys.find((q) => q[1] !== '#000000')?.[1] ?? '#fff');
        if (l.type === 'fill' && (l.scroll || l.spread)) {
          x.save(); x.translate(X(a) - X(l.delay || 0), 0); x.fillRect(X(l.delay || 0), y + 3, Math.max(1.5, X(b) - X(a) - 1.5), rh - 7); x.restore();
        } else x.fillRect(X(a), y + 3, Math.max(1.5, X(b) - X(a) - 1.5), rh - 7);
        if (l.dur >= 20000) { x.globalAlpha = 0.55; x.fillStyle = `rgb(${ink})`; x.fillText('常亮 →', Math.min(R - 34, X(a) + 6), y + rh / 2); }
      }
      x.globalAlpha = 1;
    });
    // 播放头
    const t = this.len === Infinity ? this.t % win : Math.min(this.t, win);
    x.fillStyle = light ? '#c98a00' : '#ffd66e'; x.fillRect(X(t) - 0.75, 0, 1.5, H - 18);
  }
}

// 卡片缩略图：每张卡一块小画布，可见时才画
const thumbs = new Set();
const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((es) => {
  for (const en of es) { const t = en.target.__thumb; if (t) t.visible = en.isIntersecting; }
}, { rootMargin: '80px' }) : null;

export function thumb(canvas, effects, opt = {}) {
  // effects：一个或多个（整体光效一排小骰子）
  const list = (Array.isArray(effects) ? effects : [effects]).map((e) => {
    if (!e) return null;
    if (e.draw) return { clip: e, len: e.duration, off: 0 };
    return { prep: prepare(e), len: previewLen(e), bound: isBound(e), off: Math.random() * 1000 };
  });
  const T = { canvas, list, visible: !io, top: opt.top || 6, cols: new Float32Array(N * 3), t0: performance.now() };
  canvas.__thumb = T; thumbs.add(T); io?.observe(canvas);
  return T;
}
let lastThumb = 0, cursor = 0;
const BUDGET = 9; // 每帧最多花 9 ms 画缩略图，画不完的下一帧接着画
function changed(a, b) { for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 0.012) return true; return false; }
onFrame((now) => {
  if (now - lastThumb < 33) return; // 约 30 帧
  lastThumb = now;
  const all = [...thumbs], start = performance.now();
  for (let k = 0; k < all.length; k++) {
    const idx = (cursor + k) % all.length, T = all[idx];
    if (!T.canvas.isConnected) { thumbs.delete(T); io?.unobserve(T.canvas); continue; }
    if (!T.visible) continue;
    if (performance.now() - start > BUDGET) { cursor = idx; return; }
    const c = T.canvas, W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) continue;
    const w0 = c.width, h0 = c.height;
    const dpr = fitCanvas(c, W, H), ctx = c.getContext('2d');
    const fresh = c.width !== w0 || c.height !== h0 || !T.drawn;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (fresh) ctx.clearRect(0, 0, c.width, c.height);
    const n = T.list.length, cw = W / n;
    T.list.forEach((it, i) => {
      if (!it) return;
      let t = now - T.t0 + it.off;
      if (it.len !== Infinity) t %= it.len + (it.clip ? 0 : Math.min(GAP, it.len / 3));
      if (it.clip) it.clip.draw(t, { top: T.top, shake: 4 }, T.cols);
      else if (t > it.len) T.cols.fill(0);
      else evaluate(it.prep, t, { top: T.top, shake: it.bound ? 4.5 + 4.5 * Math.sin(now / 900 + i) : 0 }, T.cols);
      if (!fresh && it.last && !changed(T.cols, it.last)) return; // 颜色没变就不重画
      (it.last ||= new Float32Array(T.cols.length)).set(T.cols);
      const x = Math.floor(cw * i * dpr), x2 = Math.floor(cw * (i + 1) * dpr);
      if (!fresh) ctx.clearRect(x, 0, x2 - x, c.height);
      if (GL_OK) renderThumb(ctx, T.cols, x, 0, x2 - x, H * dpr, { yaw: -0.62, pitch: 0.5, top: T.top, fill: n > 1 ? 0.86 : 0.8 });
      else drawDie(ctx, T.cols, { cx: cw * i + cw / 2, cy: H / 2 - H * 0.03, size: Math.min(cw, H) * 0.98, yaw: -0.62, pitch: 0.5, top: T.top, dpr, glow: 0.9 });
    });
    T.drawn = true;
  }
  cursor = 0;
});
