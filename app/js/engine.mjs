/* 骰子灯光规范库 · 核心引擎
 * 1. 灯效规范（JSON）的数据模型与默认值
 * 2. 规范 → V9 单段原生动画字节（与 dice-web-bluetooth/docs/原生动画层参考.md 一致，可直接 die.setLights({名字: bytes})）
 * 3. 模拟器：在电脑上按同一份规范算出 28 颗灯每一帧的颜色（近似效果，以实体骰子为准）
 * 4. 分析：颜色色系、效果类型、时长等，供筛选使用
 * 本文件不依赖浏览器，Node 里也能 import（导出给游戏时同样适用）。 */

import { PARAMS, FLAGS, encodeParams, hasTrack, binaryReader } from './native.mjs';
import { axialPosition, colorPosition, layerGeometry, spatialIntensity } from './spatial.mjs';

// ---------------- 骰子状态 ----------------
// 侧栏、组合和连贯预览共用投掷顺序。
export const STATES = [
  { key: 'pickup', name: '拿起', en: 'PICKUP', hint: '玩家把骰子拿在手里' },
  { key: 'shake', name: '摇晃', en: 'SHAKE', hint: '握在手里摇动，可随摇晃强度变化' },
  { key: 'toss', name: '抛出', en: 'TOSS', hint: '骰子离手飞在空中' },
  { key: 'land', name: '落地', en: 'LAND', hint: '第一次触桌到停稳之前' },
  { key: 'result', name: '展示效果', en: 'RESULT', hint: '停稳后展示点数' },
];
export const SHOW = { key: 'show', name: '演出', en: 'SHOW', hint: '纯观赏的整体演出灯效' };
export const PLAY_ORDER = STATES.map((s) => s.key);
export const PART_KEYS = [...PLAY_ORDER, 'show'];
export const stateName = (k) => (k === 'show' ? SHOW : STATES.find((s) => s.key === k))?.name ?? k;

// ---------------- 效果、合成、灯位 ----------------
export const TYPES = {
  fill: { id: 3, name: '流光 / 常亮', short: '流光' },
  rainbow: { id: 0, name: '彩虹', short: '彩虹' },
  breath: { id: 2, name: '呼吸', short: '呼吸' },
  blink: { id: 1, name: '闪烁', short: '闪烁' },
  noise: { id: 4, name: '随机闪点', short: '闪点' },
  axial: { id: 5, name: '轴向渐变', short: '轴向' },
  faceColor: { id: 6, name: '按面着色', short: '面色' },
  point: { id: 10, name: '球面点光源', short: '点光' },
  shockwave: { id: 11, name: '球面扩散环', short: '扩散环' },
  axialBand: { id: 12, name: '轴向光带', short: '轴带' },
  plane: { id: 13, name: '平面光带', short: '平面' },
  orbit: { id: 14, name: '环绕光带', short: '环绕' },
  shimmer: { id: 15, name: '亮度扰动', short: '扰动' },
  spatialMask: { id: 16, name: '空间遮罩', short: '遮罩' },
  colorField: { id: 17, name: '空间着色', short: '色场' },
  impact: { id: 18, name: '定向冲击波', short: '冲击波' },
  gravity: { id: 19, name: '重力液面', short: '液面' },
  face: { id: 20, name: '指定面', short: '选面' },
  trail: { id: 21, name: '余辉拖尾', short: '拖尾' },
};
export const BLENDS = {
  override: { id: 0, name: '覆盖' },
  max: { id: 1, name: '取亮' },
  add: { id: 2, name: '叠加' },
  multiply: { id: 3, name: '相乘' },
  intensity: { id: 4, name: '只改亮度' },
  color: { id: 5, name: '只改颜色' },
};
export const MASKS = [
  { key: 'all', name: '全部 28 灯', code: 0 },
  { key: 'pips', name: '全部点位（21）', code: 0x0effdd63 },
  { key: 'top', name: '顶面全部灯', code: 0x800000ff },
  { key: 'topPips', name: '顶面点位', code: 0x810000ff },
  { key: 'topCenter', name: '顶面中心灯', code: 0x820000ff },
  { key: 'centers', name: '六面中心灯', code: 0x820000fe },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ key: 'face:' + n, name: `${n} 点面全部灯`, code: 0x80000000 + n - 1 })),
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ key: 'facePips:' + n, name: `${n} 点面点位`, code: 0x81000000 + n - 1 })),
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ key: 'faceCenter:' + n, name: `${n} 点面中心灯`, code: 0x82000000 + n - 1 })),
];
export function maskOf(key) {
  if (/^led:[\da-f]{8}$/i.test(key)) {
    const code = parseInt(key.slice(4), 16);
    return { key, name: '灯位 0x' + key.slice(4).toUpperCase(), code };
  }
  return MASKS.find((m) => m.key === key) ?? MASKS[0];
}
export const maskKey = (code) => MASKS.find((m) => m.code === code)?.key ?? 'led:' + code.toString(16).padStart(8, '0');

// 28 颗灯的逻辑编号：1 点面 0 / 2 点面 1..5 / 3 点面 6..10 / 4 点面 11..15 / 5 点面 16..20 / 6 点面 21..27
// 点位掩码 0x0EFFDD63；面内位置是示意排布（3×3 网格），用于画图
const P = { TL: [-1, -1], TR: [1, -1], ML: [-1, 0], C: [0, 0], MR: [1, 0], BL: [-1, 1], BR: [1, 1] };
const FACE_LEDS = {
  1: ['C'],
  2: ['TL', 'TR', 'C', 'BL', 'BR'],
  3: ['TL', 'TR', 'C', 'BL', 'BR'],
  4: ['TL', 'TR', 'C', 'BL', 'BR'],
  5: ['TL', 'TR', 'C', 'BL', 'BR'],
  6: ['TL', 'ML', 'BL', 'C', 'TR', 'MR', 'BR'],
};
const PIP_MASK = 0x0effdd63;
export const LEDS = [];
for (let f = 1, i = 0; f <= 6; f++) {
  for (const p of FACE_LEDS[f]) {
    LEDS.push({ i, face: f, pos: P[p], pip: !!((PIP_MASK >>> i) & 1), center: p === 'C' });
    i++;
  }
}
export const N = LEDS.length; // 28

export function maskLeds(key, top = 6) {
  const out = new Uint8Array(N);
  const [kind, n] = key.split(':');
  const bits = kind === 'led' ? parseInt(n, 16) : 0;
  for (const L of LEDS) {
    let on = false;
    if (kind === 'all') on = true;
    else if (kind === 'pips') on = L.pip;
    else if (kind === 'top') on = L.face === top;
    else if (kind === 'topPips') on = L.face === top && L.pip;
    else if (kind === 'topCenter') on = L.face === top && L.center;
    else if (kind === 'centers') on = L.center;
    else if (kind === 'face') on = L.face === +n;
    else if (kind === 'facePips') on = L.face === +n && L.pip;
    else if (kind === 'faceCenter') on = L.face === +n && L.center;
    else if (kind === 'led') on = bits === 0 || (bits >>> L.i) & 1;
    out[L.i] = on ? 1 : 0;
  }
  return out;
}

// ---------------- 颜色 ----------------
export const hexToInt = (h) => parseInt(String(h).replace('#', '').slice(0, 6), 16) || 0;
export const intToHex = (n) => '#' + (n >>> 0 & 0xffffff).toString(16).padStart(6, '0');
export const rgbOf = (h) => { const n = hexToInt(h); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export function hsv2rgb(h, s, v) {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
}
export function rgb2hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h / 6) + 1) % 1, max ? d / max : 0, max];
}
export const hsvHex = (h, s, v) => intToHex(hsv2rgb(h, s, v).reduce((a, c) => a * 256 + Math.round(c * 255), 0));

// 色系（用于筛选）
export const FAMILIES = ['红', '橙', '黄', '绿', '青', '蓝', '紫', '粉', '白', '彩虹'];
export function familyOf(hex) {
  const [r, g, b] = rgbOf(hex);
  const [h, s, v] = rgb2hsv(r, g, b);
  if (v < 0.12) return null; // 黑色只是“熄灭”
  if (s < 0.22) return '白';
  const d = h * 360;
  if (d < 12 || d >= 345) return '红';
  if (d < 40) return '橙';
  if (d < 68) return '黄';
  if (d < 160) return '绿';
  if (d < 200) return '青';
  if (d < 255) return '蓝';
  if (d < 300) return '紫';
  return '粉';
}

// ---------------- 数据模型 ----------------
export const uid = (p = 'e') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function newLayer(type = 'fill', o = {}) {
  const base = {
    type, blend: 'override', intensity: 230, mask: 'all', dur: 1000, delay: 0, fade: 0,
    keys: [[0, '#ffc21a']], scroll: 0, spread: 0, byFace: false, sameColor: false,
    onMs: 120, noise: { freq: 14, freqVar: 4, on: 40, onVar: 20 }, keepBg: true,
    rate: 0, idle: null, hue: false,
  };
  if (type === 'rainbow') Object.assign(base, { keys: [], scroll: 10, spread: 10, byFace: true });
  if (type === 'fill') Object.assign(base, { scroll: 10, spread: 0 });
  if (type === 'noise') Object.assign(base, { blend: 'add', keys: [[0, '#ffffff']], intensity: 200 });
  if (type === 'blink') Object.assign(base, { dur: 400, onMs: 120 });
  if (TYPES[type]?.id >= 5) {
    for (const [key, , initial] of PARAMS[type]) base[key] = initial;
    if (!hasTrack(type)) base.keys = [];
    if (['axial', 'faceColor', 'colorField'].includes(type)) base.keys = [[0, '#ffc21a'], [255, '#6e3aff']];
    if (['shimmer', 'spatialMask'].includes(type)) base.blend = 'intensity';
    if (type === 'colorField') base.blend = 'color';
  }
  return Object.assign(base, o);
}
export function newEffect(state = 'pickup', o = {}) {
  const now = Date.now();
  return {
    id: uid(), name: '新灯效', state, tags: [], desc: '', loops: 255, trans: 0,
    layers: [newLayer('breath', { keys: [[0, '#ffc21a']], dur: 1200 })],
    source: 'manual', origin: '', createdAt: now, updatedAt: now, ...o,
  };
}
export const clone = (o) => JSON.parse(JSON.stringify(o));

// 规范化：补全缺省字段，防止旧数据 / 手改 JSON 出错
export function normalizeEffect(e) {
  const d = newEffect(e.state || 'pickup');
  const out = { ...d, ...e };
  out.layers = (e.layers || []).map((l) => {
    const n = newLayer(l.type || 'fill');
    return { ...n, ...l, noise: { ...n.noise, ...(l.noise || {}) } };
  });
  if (!out.layers.length) out.layers = d.layers;
  out.tags = Array.isArray(out.tags) ? out.tags : [];
  return out;
}

// ---------------- 编译：规范 → V9 单段原生动画 ----------------
const u16 = (n) => [n & 255, (n >> 8) & 255];
const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const clampI = (n, a, b) => Math.max(a, Math.min(b, Math.round(+n || 0)));
export const rateCapable = (l) => ['fill', 'rainbow', 'noise', 'axial'].includes(l.type);
export const rateBound = (l) => rateCapable(l) && (l.rate > 10 || !!l.bindRate);
export const idleCapable = (l) => l.blend !== 'color' && !['shimmer', 'spatialMask', 'colorField', 'trail'].includes(l.type);

const byId = (table) => new Map(Object.entries(table).map(([key, value]) => [value.id, key]));
const typeById = byId(TYPES), blendById = byId(BLENDS);

// 主题数据区逐段紧密排列，offset 指向下一段。独立灯效还需检查是否有多余字节。
export function readEffect(bytes, offset = 0) {
  if (!(bytes instanceof Uint8Array)) bytes = Uint8Array.from(bytes);
  const reader = binaryReader(bytes, offset);
  const u8 = () => reader.read('u8'), word = () => reader.read('u16');
  const loops = u8(), count = u8(), trans = word(), layers = [];
  if (!count || count > 8) throw new Error('动画层数必须在 1 到 8 之间');
  for (let i = 0; i < count; i++) {
    const type = typeById.get(u8()), blend = blendById.get(u8()), flags = u8();
    if (!type || !blend) throw new Error('不支持的动画层或合成方式');
    const intensity = u8(), mask = maskKey(reader.read('u32'));
    const dur = word(), delay = word(), fade = word(), length = u8(), keys = [];
    if (!dur || length > 15 || !!length !== hasTrack(type)) throw new Error('动画层时长或色键数量无效');
    for (let k = 0; k < length; k++) {
      const value = reader.read('u32');
      keys.push([value >>> 24, intToHex(value)]);
    }
    const layer = newLayer(type, { blend, intensity, mask, dur, delay, fade, keys });
    if ((flags & 128 && !rateCapable(layer)) || (flags & 64 && !idleCapable(layer))) throw new Error('动画层运动绑定无效');
    reader.readParams(layer, flags);
    layers.push(layer);
  }
  return { effect: newEffect('show', { loops, trans, layers }), offset: reader.offset };
}

export function decodeEffect(bytes) {
  const { effect, offset } = readEffect(bytes);
  if (offset !== bytes.length) throw new Error('动画末尾有多余数据');
  return effect;
}

export function compileLayer(l) {
  const T = TYPES[l.type];
  if (!T) throw new Error('未知效果类型 ' + l.type);
  let flags = l.extraFlags || 0;
  for (const [key, bit] of Object.entries(FLAGS[l.type] || {})) if (l[key]) flags |= bit;
  const params = encodeParams(l);
  const bind = [];
  if (rateBound(l)) { flags |= 0x80; bind.push(clampI(l.rate, 0, 255)); }
  if (idleCapable(l) && l.idle != null && l.idle !== '') { flags |= 0x40; bind.push(clampI(l.idle, 0, 255)); }
  const keys = hasTrack(l.type) ? [...(l.keys || [])].sort((a, b) => a[0] - b[0]).slice(0, 15) : [];
  if (hasTrack(l.type) && !keys.length) keys.push([0, '#ffffff']);
  return [
    T.id, BLENDS[l.blend]?.id ?? 0, flags, clampI(l.intensity, 0, 255),
    ...u32(maskOf(l.mask).code), ...u16(clampI(l.dur, 1, 65535)), ...u16(clampI(l.delay, 0, 65535)), ...u16(clampI(l.fade, 0, 65535)),
    keys.length, ...keys.flatMap(([t, c]) => u32(clampI(t, 0, 255) * 0x1000000 + hexToInt(c))),
    ...params, ...bind,
  ];
}
export function compileEffect(e) {
  const layers = e.layers.slice(0, 8).map(compileLayer);
  return Uint8Array.from([clampI(e.loops, 0, 255), layers.length, ...u16(clampI(e.trans, 0, 65535)), ...layers.flat()]);
}
export const MAX_CLIP = 240, MAX_LIB = 2048;
export function effectBytes(e) { try { return compileEffect(e).length; } catch (err) { return 9999; } }
// 整库（多个条目一起装进骰子）的字节数：36 B 头尾 + 各段
export const libraryBytes = (effects) => 36 + effects.reduce((n, e) => n + effectBytes(e), 0);

// D6V3 的 0 和规范库的 255 都按持续循环预览，编译时保留各自的原值。
export function timing(e) {
  const loops = e.loops === 0 ? 255 : clampI(e.loops, 1, 255);
  const ends = e.layers.map((l) => (l.delay || 0) + l.dur * loops);
  const cycle = Math.max(...e.layers.map((l) => (l.delay || 0) + l.dur));
  return { loops, infinite: loops >= 255, end: Math.max(...ends), cycle };
}

// ---------------- 模拟器 ----------------
function hash(a, b, c) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function sampleKeys(keys, pos) {
  if (!keys.length) return [1, 1, 1];
  const k = keys;
  const t = pos * 255;
  if (t <= k[0][0]) return k[0][2];
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i][0]) {
      const a = k[i - 1], b = k[i], f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [a[2][0] + (b[2][0] - a[2][0]) * f, a[2][1] + (b[2][1] - a[2][1]) * f, a[2][2] + (b[2][2] - a[2][2]) * f];
    }
  }
  return k[k.length - 1][2];
}
const frac = (x) => x - Math.floor(x);
const isSpectrum = (l) => l.type === 'rainbow' || (l.type === 'colorField' && l.mode === 1);

// 预处理一份规范，供每帧快速计算
export function prepare(e) {
  return {
    e, t: timing(e),
    intensity: new Float32Array(N),
    layers: e.layers.slice(0, 8).map((l, li) => ({
      l, li,
      geometry: layerGeometry(l),
      fixed: l.type === 'faceColor' ? rgbOf(intToHex(l.fixedColor)).map((c) => c / 255) : null,
      history: l.type === 'trail' ? new Float32Array(N * 3) : null,
      keys: [...(l.keys || [])].sort((a, b) => a[0] - b[0]).map(([t, c]) => [t, c, rgbOf(c).map((v) => v / 255)]).map(([t, , rgb]) => [t, null, rgb]),
      masks: {}, // 按顶面缓存
    })),
  };
}

/* 计算 t 毫秒时 28 颗灯的颜色（0..1 线性 RGB），写入 out(Float32Array 84)
 * opt.top：顶面点数（顶面类灯位用）；opt.shake：摇晃强度 0..9（运动绑定用） */
export function evaluate(prep, t, opt = {}, out = new Float32Array(N * 3)) {
  out.fill(0);
  // INTENSITY 可先写亮度，后续 COLOR 再赋色。仅用预乘的 RGB 无法表示这种中间状态。
  const intensity = prep.intensity;
  intensity.fill(0);
  const top = opt.top || 6, shake = Math.max(0, Math.min(9, opt.shake || 0)) / 9;
  const loops = prep.t.loops;
  for (const L of prep.layers) {
    const l = L.l;
    const lt = t - (l.delay || 0);
    if (lt < 0) continue;
    const dur = Math.max(1, l.dur);
    if (loops < 255 && lt >= dur * loops) continue;
    // 运动绑定：速度倍率与亮度
    const rate = rateBound(l) ? 1 + (l.rate / 10 - 1) * shake : 1;
    let inten = l.intensity / 255;
    if (idleCapable(l) && l.idle != null && l.idle !== '') inten = (l.idle + (l.intensity - l.idle) * shake) / 255;
    // 淡入 / 末轮淡出
    if (l.fade > 0) {
      inten *= Math.min(1, lt / l.fade);
      const total = dur * loops;
      if (loops < 255 && l.fade < dur && lt > total - l.fade) inten *= Math.max(0, (total - lt) / l.fade);
    }
    const ms = lt % dur, ph = ms / dur;
    // 按运动速率累积滚动距离。重播、跳转和新一轮的相位从该轮起点计算。
    const dt = lt - L.lastTime;
    L.phase = dt >= 0 && dt <= ms && dt <= 150 ? L.phase + dt / dur * rate : ph * rate;
    L.lastTime = lt;
    const phase = L.phase;
    const m = L.masks[top] || (L.masks[top] = maskLeds(l.mask, top));
    const blend = l.blend;
    if (l.type === 'trail') {
      const decay = dt >= 0 && L.top === top && l.tau ? Math.exp(-dt / l.tau) : 0;
      for (let j = 0; j < out.length; j++) {
        if (m[Math.floor(j / 3)]) out[j] = L.history[j] = Math.max(out[j], L.history[j] * decay);
      }
      L.top = top;
      continue;
    }
    for (let i = 0; i < N; i++) {
      if (!m[i]) continue;
      const led = LEDS[i];
      const j = i * 3;
      const pos = l.byFace ? (led.face - 1) / 6 : i / N;
      let c, a = inten; // c = 颜色（0..1），a = 本灯亮度系数
      if (l.type === 'fill') {
        const at = l.byTopFace ? (top - 1) * .166 : l.randomFace ? hash(led.face, L.li, top) : pos;
        const u = frac(phase * (l.scroll / 10) + at * (l.spread / 10));
        c = sampleKeys(L.keys, l.byTopFace ? Math.floor(u * 255) / 255 : u);
      } else if (l.type === 'rainbow') {
        const hue = (l.sameColor ? 0 : pos * (l.spread / 10)) + phase * (l.scroll / 10) + (l.hue ? shake * .9 : 0);
        c = hsv2rgb(hue, 1, 1);
      } else if (l.type === 'breath') {
        c = L.keys[0]?.[2] || [1, 1, 1];
        a *= Math.pow((1 - Math.cos(ph * Math.PI * 2)) / 2, 1.3);
      } else if (l.type === 'blink') {
        c = L.keys[0]?.[2] || [1, 1, 1];
        if (ph * dur >= l.onMs) a = 0;
      } else if (l.type === 'noise') {
        // 近似：每颗灯每秒约 freq/8 次闪亮，每次亮 on 毫秒后衰减
        const z = l.noise, on = Math.max(5, z.on + (hash(i, 7, L.li) * 2 - 1) * z.onVar);
        const age = lt / on + hash(i, 3, L.li), win = Math.floor(age);
        const freq = z.freq * rate + (hash(i, win, L.li) * 2 - 1) * Math.min(z.freq * rate, z.freqVar / 10);
        const p = Math.min(0.9, (freq / 8) * on / 1000);
        const lit = hash(i, win, L.li + 11) < p;
        c = sampleKeys(L.keys, frac(age));
        if (!lit) { if (l.keepBg || !['override', 'intensity'].includes(blend)) continue; a = 0; }
        else if (L.keys.length === 1) a *= 1 - frac(age) * 0.6;
      } else if (l.type === 'axial') {
        c = sampleKeys(L.keys, axialPosition(l, top, i, phase));
      } else if (l.type === 'faceColor') {
        const fixed = l.fixedColor >>> 24;
        if (led.face === (fixed === 255 ? top : fixed + 1)) c = L.fixed;
        else {
          const u = frac((l.perFace ? hash(led.face, L.li, top) : (led.face - 1) / 6) + phase * l.scroll / 10);
          c = l.interpolate ? sampleKeys(L.keys, u) : L.keys[Math.floor(u * L.keys.length)][2];
        }
      } else if (l.type === 'colorField') {
        const u = colorPosition(l, L.geometry[i], ms);
        c = l.mode === 1 ? hsv2rgb(u, l.sat / 255, l.value / 255) : sampleKeys(L.keys, u);
      } else if (l.type === 'shimmer' || l.type === 'spatialMask') {
        const k = l.type === 'shimmer' ? 1 - hash(i, Math.floor(ms / Math.max(1, l.interval)), l.seed) * l.amount / 255
          : spatialIntensity(l, L.geometry[i], top, led, ms);
        intensity[i] *= k;
        out[j] *= k; out[j + 1] *= k; out[j + 2] *= k;
        continue;
      } else {
        a *= spatialIntensity(l, L.geometry?.[i], top, led, ms);
        c = sampleKeys(L.keys, ph);
      }
      const sr = c[0] * a, sg = c[1] * a, sb = c[2] * a;
      if (blend === 'override') { out[j] = sr; out[j + 1] = sg; out[j + 2] = sb; }
      else if (blend === 'max') { out[j] = Math.max(out[j], sr); out[j + 1] = Math.max(out[j + 1], sg); out[j + 2] = Math.max(out[j + 2], sb); }
      else if (blend === 'add') { out[j] = Math.min(1, out[j] + sr); out[j + 1] = Math.min(1, out[j + 1] + sg); out[j + 2] = Math.min(1, out[j + 2] + sb); }
      else if (blend === 'multiply') { out[j] *= sr; out[j + 1] *= sg; out[j + 2] *= sb; }
      else if (blend === 'intensity') {
        const mx = Math.max(out[j], out[j + 1], out[j + 2]) || 1;
        intensity[i] = a * Math.max(c[0], c[1], c[2]);
        const k = intensity[i] / mx;
        out[j] *= k; out[j + 1] *= k; out[j + 2] *= k;
      } else if (blend === 'color') {
        out[j] = c[0] * intensity[i]; out[j + 1] = c[1] * intensity[i]; out[j + 2] = c[2] * intensity[i];
      }
      if (blend !== 'color' && blend !== 'intensity') intensity[i] = Math.max(out[j], out[j + 1], out[j + 2]);
    }
  }
  return out;
}

// ---------------- 分析（筛选用） ----------------
export function analyze(e) {
  const fam = new Set(), colors = [];
  let rainbow = false, bound = false;
  function addColor(c) {
    const f = familyOf(c);
    if (f) { fam.add(f); colors.push(c); }
  }
  for (const l of e.layers) {
    if (isSpectrum(l)) rainbow = true;
    else for (const [, c] of l.keys || []) addColor(c);
    if (l.type === 'faceColor' && (l.fixedColor >>> 24) !== 254) addColor(intToHex(l.fixedColor));
    if (rateBound(l) || l.hue || (idleCapable(l) && l.idle != null && l.idle !== '')) bound = true;
  }
  if (rainbow) fam.add('彩虹');
  const types = new Set(e.layers.map((l) => l.type));
  const tm = timing(e);
  return { families: fam, colors, types, bound, loops: tm.loops, infinite: tm.infinite, end: tm.end, cycle: tm.cycle, bytes: effectBytes(e), layers: e.layers.length };
}
// 主色：用来给卡片描边等（第一层的亮色，彩虹返回 null）
export function mainColor(e) {
  for (const l of e.layers) {
    if (isSpectrum(l)) return null;
    const k = (l.keys || []).map(([, c]) => c).find((c) => rgb2hsv(...rgbOf(c))[2] > 0.25);
    if (k) return k;
  }
  return '#ffffff';
}

// 一句话描述一层（详情面板用）
export function describeLayer(l) {
  const T = TYPES[l.type]?.short ?? l.type;
  const mask = maskOf(l.mask).name;
  const parts = [`${T}`, mask, `${l.dur} ms`];
  if (l.delay) parts.push(`延迟 ${l.delay}`);
  if (l.fade) parts.push(`淡入 ${l.fade}`);
  if (l.blend !== 'override') parts.push(BLENDS[l.blend].name);
  if (rateBound(l)) parts.push(`摇晃变速 ×${(l.rate / 10).toFixed(1)}`);
  if (l.idle != null && l.idle !== '') parts.push(l.idle <= l.intensity ? '摇晃变亮' : '摇晃变暗');
  if (l.hue) parts.push('摇晃变色');
  if (l.byTopFace) parts.push('按顶面取色');
  if (l.sensor) parts.push('传感器方向');
  return parts.join(' · ');
}

// ---------------- 导出给游戏 ----------------
const hexBytes = (u8) => Array.from(u8, (b) => '0x' + b.toString(16).padStart(2, '0')).join(',');
const commentText = (value) => String(value).replace(/[\r\n\u2028\u2029]+/g, ' ');
/* entries: [{name: 条目名, effect}]；返回可直接 import 的 ES 模块源码 */
export function exportModule(title, entries, meta = {}) {
  const lines = [];
  const total = 36 + entries.reduce((n, x) => n + effectBytes(x.effect), 0);
  lines.push(`// 骰子灯光规范库导出 · ${commentText(title)}`);
  lines.push(`// 生成时间 ${new Date().toLocaleString('zh-CN')} · ${entries.length} 段 · 整库 ${total} / ${MAX_LIB} 字节`);
  lines.push(`// 用法：import { lights } from './这个文件.mjs';  await die.setLights(lights);  await die.play('${commentText(entries[0]?.name ?? 'pickup')}');`);
  lines.push(`// 每段都是 V9 单段原生动画（dice-web-bluetooth 的 setLights 直接接受 Uint8Array）。spec 是规范原文，可放回规范库。`);
  lines.push('export const lights = {');
  for (const x of entries) {
    lines.push(`  // ${commentText(x.label ?? x.effect.name)}`);
    lines.push(`  ${JSON.stringify(x.name)}: Uint8Array.of(${hexBytes(compileEffect(x.effect))}),`);
  }
  lines.push('};');
  lines.push(`export const meta = ${JSON.stringify({ title, bytes: total, ...meta })};`);
  lines.push(`export const spec = ${JSON.stringify(Object.fromEntries(entries.map((x) => [x.name, x.effect])), null, 1)};`);
  return lines.join('\n') + '\n';
}
