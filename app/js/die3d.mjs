/* 3D 骰子（three.js r149，lib/three/three.min.js 以普通 <script> 载入，全局 THREE）
 * 黑色亮面圆角骰子：清漆反射出柔光箱的高光，体积感来自圆角和环境反射；
 * 21 个点位是凹下去的圆孔（带金属倒角圈），亮起时孔里发光、中心更白，并在骰面上铺一圈光晕；
 * 7 颗辅助灯（非点位）在表面下发光，只有光晕没有孔；骰子下方有接触阴影和随灯色变化的地面光。
 * Die3D：一个画布一个 WebGL（详情、编辑器用）；renderThumb：所有卡片缩略图共用一个离屏渲染器，再贴到各自的 2D 画布。 */
import { LEDS, N } from './engine.mjs';

const T = globalThis.THREE;
export const GL_OK = (() => {
  if (!T) return false;
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; }
})();

// 面的朝向：1 上 6 下 2 前 5 后 3 右 4 左；u 面内向右、v 面内向下（从外面看）
const FACES = {
  1: { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  6: { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  2: { n: [0, 0, 1], u: [1, 0, 0], v: [0, -1, 0] },
  5: { n: [0, 0, -1], u: [-1, 0, 0], v: [0, -1, 0] },
  3: { n: [1, 0, 0], u: [0, 0, -1], v: [0, -1, 0] },
  4: { n: [-1, 0, 0], u: [0, 0, 1], v: [0, -1, 0] },
};
const TOP_ROT = { 1: [0, 0], 6: [Math.PI, 0], 2: [-Math.PI / 2, 0], 5: [Math.PI / 2, 0], 3: [0, Math.PI / 2], 4: [0, -Math.PI / 2] }; // [绕 x, 绕 z]
const PIP_R = 0.082, AUX_R = 0.05, OFFSET = 0.27, RADIUS = 0.13;

let texCache = null;
function textures() {
  if (texCache) return texCache;
  const mk = (size, draw) => { const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size); const t = new T.CanvasTexture(c); return t; };
  texCache = {
    // 点位光晕：中心实、边缘快速衰减（不糊）
    glow: mk(128, (x, s) => { const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,.55)'); g.addColorStop(0.45, 'rgba(255,255,255,.14)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, s, s); }),
    // 孔：边缘暗、中间略亮（凹陷感）；亮灯时乘上灯色
    hole: mk(64, (x, s) => { const g = x.createRadialGradient(s * 0.46, s * 0.42, 0, s / 2, s / 2, s / 2); g.addColorStop(0, '#ffffff'); g.addColorStop(0.62, '#d8d8d8'); g.addColorStop(0.86, '#7a7a7a'); g.addColorStop(1, '#3a3a3a'); x.fillStyle = g; x.fillRect(0, 0, s, s); }),
    // 接触阴影
    shadow: mk(128, (x, s) => { const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); g.addColorStop(0, 'rgba(0,0,0,.85)'); g.addColorStop(0.45, 'rgba(0,0,0,.45)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, s, s); }),
  };
  return texCache;
}

// 圆角立方体：细分立方体的顶点推到“内盒 + 圆角半径”的表面上
function roundedBox(r = RADIUS, seg = 12) {
  const g = new T.BoxGeometry(1, 1, 1, seg, seg, seg);
  const p = g.attributes.position, nrm = g.attributes.normal, h = 0.5 - r;
  const v = new T.Vector3(), inner = new T.Vector3(), d = new T.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    inner.set(Math.max(-h, Math.min(h, v.x)), Math.max(-h, Math.min(h, v.y)), Math.max(-h, Math.min(h, v.z)));
    d.subVectors(v, inner).normalize();
    v.copy(inner).addScaledVector(d, r);
    p.setXYZ(i, v.x, v.y, v.z); nrm.setXYZ(i, d.x, d.y, d.z);
  }
  return g;
}

// 环境：暗房间 + 几块柔光箱，给黑色清漆表面反射出高光轮廓
function environment(renderer) {
  const s = new T.Scene();
  const room = new T.Mesh(new T.SphereGeometry(20, 24, 16), new T.MeshBasicMaterial({ color: 0x0b0c10, side: T.BackSide }));
  s.add(room);
  const panel = (w, h, pos, look, col, k) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(col).multiplyScalar(k), side: T.DoubleSide }));
    m.position.set(...pos); m.lookAt(...look); s.add(m);
  };
  panel(9, 6, [0, 9, 3], [0, 0, 0], 0xffffff, 2.2);       // 顶上大柔光箱
  panel(2.2, 10, [-8, 2, 4], [0, 0, 0], 0xcfe0ff, 1.6);   // 左侧冷色条灯
  panel(2.2, 10, [8, 1, -2], [0, 0, 0], 0xffe3c4, 1.1);   // 右后暖色条灯
  panel(12, 1.2, [0, 1.5, -9], [0, 0, 0], 0xffffff, 0.8); // 后方轮廓光
  const pm = new T.PMREMGenerator(renderer);
  const tex = pm.fromScene(s, 0.03).texture;
  pm.dispose();
  return tex;
}

function buildScene(renderer) {
  const tx = textures();
  const scene = new T.Scene();
  scene.environment = environment(renderer);
  const camera = new T.PerspectiveCamera(24, 1, 0.1, 50);

  const spin = new T.Group(); // 绕竖直轴转（视角）
  const die = new T.Group();  // 把指定的面转到顶上
  spin.add(die); scene.add(spin);

  const bodyMat = new T.MeshPhysicalMaterial({ color: new T.Color(0.006, 0.0065, 0.008), roughness: 0.32, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.07, envMapIntensity: 1.25 });
  die.add(new T.Mesh(roundedBox(), bodyMat));
  const key = new T.DirectionalLight(0xffffff, 0.6); key.position.set(-2, 4, 3); scene.add(key);

  // 地面：接触阴影 + 灯色光池
  const floorY = -0.5 - 0.002;
  const shadow = new T.Mesh(new T.PlaneGeometry(1.9, 1.9), new T.MeshBasicMaterial({ map: tx.shadow, transparent: true, depthWrite: false, toneMapped: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = floorY; scene.add(shadow);
  const pool = new T.Mesh(new T.PlaneGeometry(2.6, 2.6), new T.MeshBasicMaterial({ map: tx.glow, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, opacity: 0 }));
  pool.rotation.x = -Math.PI / 2; pool.position.y = floorY + 0.001; scene.add(pool);

  const discGeo = new T.CircleGeometry(1, 36), ringGeo = new T.RingGeometry(1, 1.24, 40), planeGeo = new T.PlaneGeometry(1, 1);
  const ringMat = new T.MeshStandardMaterial({ color: new T.Color(0.05, 0.05, 0.055), roughness: 0.25, metalness: 0.85, envMapIntensity: 1.4 });
  const OFF = new T.Color(0.002, 0.002, 0.0025);
  const leds = LEDS.map((L) => {
    const F = FACES[L.face];
    const n = new T.Vector3(...F.n), u = new T.Vector3(...F.u), v = new T.Vector3(...F.v);
    const pos = n.clone().multiplyScalar(0.5).addScaledVector(u, L.pos[0] * OFFSET).addScaledVector(v, L.pos[1] * OFFSET);
    const place = (m, lift, scale) => { m.position.copy(pos).addScaledVector(n, lift); m.lookAt(m.position.clone().add(n)); m.scale.setScalar(scale); die.add(m); return m; };
    const o = { L };
    if (L.pip) {
      o.hole = place(new T.Mesh(discGeo, new T.MeshBasicMaterial({ map: tx.hole, color: OFF.clone(), toneMapped: false })), 0.0008, PIP_R);
      place(new T.Mesh(ringGeo, ringMat), 0.0006, PIP_R);
      o.core = place(new T.Mesh(discGeo, new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false })), 0.0014, PIP_R * 0.5);
    }
    o.glow = place(new T.Mesh(planeGeo, new T.MeshBasicMaterial({ map: tx.glow, color: 0x000000, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false })), 0.002, (L.pip ? PIP_R : AUX_R) * 5.2);
    return o;
  });
  return { scene, camera, spin, die, leds, pool, shadow, OFF };
}

function applyState(S, cols, o) {
  const { yaw = -0.62, top = 6 } = o;
  S.spin.rotation.y = yaw;
  const [rx, rz] = TOP_ROT[top] || TOP_ROT[6];
  S.die.rotation.set(rx, 0, rz);
  let ar = 0, ag = 0, ab = 0;
  for (let i = 0; i < N; i++) {
    const o = S.leds[i], r = cols[i * 3], g = cols[i * 3 + 1], b = cols[i * 3 + 2];
    const lum = Math.max(r, g, b);
    ar += r; ag += g; ab += b;
    if (o.hole) {
      if (lum < 0.004) o.hole.material.color.copy(S.OFF);
      else o.hole.material.color.setRGB(r * 1.6 + 0.002, g * 1.6 + 0.002, b * 1.6 + 0.0025);
      o.core.material.opacity = Math.min(1, lum * lum * 0.85);
    }
    const k = o.L.pip ? 0.95 : 0.75;
    o.glow.material.color.setRGB(r * k, g * k, b * k);
    o.glow.visible = lum > 0.004;
  }
  const m = 1 / N * 1.4;
  S.pool.material.color.setRGB(ar * m, ag * m, ab * m);
  S.pool.material.opacity = 1;
  S.shadow.visible = o.floor !== false; // 图标等场合不要地面
  S.pool.visible = o.floor !== false && document.documentElement.dataset.theme !== 'light'; // 灯色光池只在深色背景上好看
}

// fill：骰子占画面短边的比例；shiftX：画面里骰子左右偏移（-0.5..0.5 画面宽）
function frame(S, w, h, { pitch = 0.5, fill = 0.72, shiftX = 0 }) {
  const cam = S.camera, aspect = w / h;
  cam.aspect = aspect;
  const need = 1.75 / fill; // 需要看到的世界高度（骰子对角 + 阴影）
  const vh = aspect >= 1 ? need : need / aspect;
  const dist = vh / 2 / Math.tan(cam.fov * Math.PI / 360);
  const el = 0.32 + pitch * 0.55; // 视角仰角
  cam.position.set(0, Math.sin(el) * dist, Math.cos(el) * dist);
  cam.lookAt(0, -0.08, 0);
  if (shiftX) cam.setViewOffset(w, h, -shiftX * w, 0, w, h); else cam.clearViewOffset();
  cam.updateProjectionMatrix();
}

function makeRenderer(canvas) {
  const r = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  r.setClearColor(0x000000, 0);
  r.outputEncoding = T.sRGBEncoding;
  r.toneMapping = T.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.05;
  return r;
}

export class Die3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.r = makeRenderer(canvas);
    this.S = buildScene(this.r);
    this.lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.r = makeRenderer(canvas); this.S = buildScene(this.r); this.lost = false; });
  }
  render(cols, o) {
    if (this.lost) return;
    const c = this.canvas, w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this._w !== w || this._h !== h || this._d !== dpr) { this.r.setPixelRatio(dpr); this.r.setSize(w, h, false); this._w = w; this._h = h; this._d = dpr; }
    applyState(this.S, cols, o);
    frame(this.S, w, h, o);
    this.r.render(this.S.scene, this.S.camera);
  }
  dispose() {
    try { this.r.dispose(); this.r.forceContextLoss(); } catch (e) { /* ignore */ }
  }
}

// ---- 缩略图：共用一个离屏渲染器 ----
let TH = null;
const TS = 300; // 离屏画布边长（设备像素）
export function renderThumb(ctx, cols, x, y, w, h, o = {}) {
  if (!TH) {
    const c = document.createElement('canvas');
    const r = makeRenderer(c);
    r.setPixelRatio(1); r.setSize(TS, TS, false);
    TH = { c, r, S: buildScene(r) };
  }
  const s = Math.min(w, h);
  const px = Math.min(TS, Math.round(s));
  applyState(TH.S, cols, o);
  frame(TH.S, 1, 1, { fill: 0.8, ...o });
  TH.r.setViewport(0, TS - px, px, px); // 只用左上角 px×px，小图不浪费
  TH.r.setScissorTest(false);
  TH.r.clear();
  TH.r.render(TH.S.scene, TH.S.camera);
  ctx.drawImage(TH.c, 0, 0, px, px, x + (w - s) / 2, y + (h - s) / 2, s, s);
}
