/* 骰子灯光规范库 · 核心引擎
 * 1. 灯效规范（JSON）的数据模型与默认值
 * 2. 规范 → V9 单段原生动画字节（与 dice-web-bluetooth/docs/原生动画层参考.md 一致，可直接 die.setLights({名字: bytes})）
 * 3. 模拟器：在电脑上按同一份规范算出 28 颗灯每一帧的颜色（近似效果，以实体骰子为准）
 * 4. 分析：颜色色系、效果类型、时长等，供筛选使用
 * 本文件不依赖浏览器，Node 里也能 import（导出给游戏时同样适用）。 */

// ---------------- 骰子状态 ----------------
// 列表顺序 = 规范库侧栏顺序（按需求给出的顺序）；PLAY_ORDER = 一次真实投掷里发生的先后
export const STATES = [
  { key: 'pickup', name: '拿起', en: 'PICKUP', hint: '玩家把骰子拿在手里' },
  { key: 'toss', name: '抛出', en: 'TOSS', hint: '骰子离手飞在空中' },
  { key: 'shake', name: '摇晃', en: 'SHAKE', hint: '握在手里摇动，可随摇晃强度变化' },
  { key: 'land', name: '落地', en: 'LAND', hint: '第一次触桌到停稳之前' },
  { key: 'result', name: '展示结果', en: 'RESULT', hint: '停稳后展示点数' },
];
export const SHOW = { key: 'show', name: '演出', en: 'SHOW', hint: '纯观赏的整体演出灯效' };
export const PLAY_ORDER = ['pickup', 'shake', 'toss', 'land', 'result'];
export const PART_KEYS = [...PLAY_ORDER, 'show'];
export const stateName = (k) => (k === 'show' ? SHOW : STATES.find((s) => s.key === k))?.name ?? k;

// ---------------- 效果、合成、灯位 ----------------
export const TYPES = {
  fill: { id: 3, name: '流光 / 常亮', short: '流光' },
  rainbow: { id: 0, name: '彩虹', short: '彩虹' },
  breath: { id: 2, name: '呼吸', short: '呼吸' },
  blink: { id: 1, name: '闪烁', short: '闪烁' },
  noise: { id: 4, name: '随机闪点', short: '闪点' },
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
];
const maskOf = (key) => MASKS.find((m) => m.key === key) ?? MASKS[0];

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
const i8 = (n) => clampI(n, -128, 127) & 255;

export const rateCapable = (l) => ['fill', 'rainbow', 'noise'].includes(l.type);
export const idleCapable = (l) => l.blend !== 'color';

export function compileLayer(l) {
  const T = TYPES[l.type];
  if (!T) throw new Error('未知效果类型 ' + l.type);
  let flags = 0;
  const params = [];
  if (l.type === 'fill') { if (l.byFace) flags |= 1; params.push(i8(l.scroll), clampI(l.spread, 0, 255)); }
  if (l.type === 'rainbow') {
    if (l.sameColor) flags |= 1;
    if (l.byFace) flags |= 2;
    if (l.hue) flags |= 0x20;
    params.push(i8(l.scroll), clampI(l.spread, 0, 255));
  }
  if (l.type === 'blink') params.push(...u16(clampI(l.onMs, 1, 65535)));
  if (l.type === 'noise') {
    if (l.keepBg) flags |= 1;
    const z = l.noise;
    params.push(clampI(z.freq, 1, 255), clampI(z.freqVar, 0, 255), clampI(z.on / 5, 1, 255), clampI(z.onVar / 5, 0, 255));
  }
  const bind = [];
  if (rateCapable(l) && l.rate > 10) { flags |= 0x80; bind.push(clampI(l.rate, 1, 255)); }
  if (idleCapable(l) && l.idle != null && l.idle !== '') { flags |= 0x40; bind.push(clampI(l.idle, 0, 255)); }
  const keys = l.type === 'rainbow' ? [] : [...(l.keys || [])].sort((a, b) => a[0] - b[0]).slice(0, 15);
  if (l.type !== 'rainbow' && !keys.length) keys.push([0, '#ffffff']);
  return [
    T.id, BLENDS[l.blend]?.id ?? 0, flags, clampI(l.intensity, 0, 255),
    ...u32(maskOf(l.mask).code), ...u16(clampI(l.dur, 1, 65535)), ...u16(clampI(l.delay, 0, 65535)), ...u16(clampI(l.fade, 0, 65535)),
    keys.length, ...keys.flatMap(([t, c]) => u32(clampI(t, 0, 255) * 0x1000000 + hexToInt(c))),
    ...params, ...bind,
  ];
}
export function compileEffect(e) {
  const layers = e.layers.slice(0, 8).map(compileLayer);
  return Uint8Array.from([clampI(e.loops, 1, 255), layers.length, ...u16(clampI(e.trans, 0, 65535)), ...layers.flat()]);
}
export const MAX_CLIP = 240, MAX_LIB = 2048;
export function effectBytes(e) { try { return compileEffect(e).length; } catch (err) { return 9999; } }
// 整库（多个条目一起装进骰子）的字节数：36 B 头尾 + 各段
export const libraryBytes = (effects) => 36 + effects.reduce((n, e) => n + effectBytes(e), 0);

// 时长：每层结束 = delay + dur × loops；loops=255 视为持续循环
export function timing(e) {
  const loops = clampI(e.loops, 1, 255);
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

// 预处理一份规范，供每帧快速计算
export function prepare(e) {
  return {
    e, t: timing(e),
    layers: e.layers.slice(0, 8).map((l, li) => ({
      l, li,
      keys: [...(l.keys || [])].sort((a, b) => a[0] - b[0]).map(([t, c]) => [t, c, rgbOf(c).map((v) => v / 255)]).map(([t, , rgb]) => [t, null, rgb]),
      masks: {}, // 按顶面缓存
    })),
  };
}

/* 计算 t 毫秒时 28 颗灯的颜色（0..1 线性 RGB），写入 out(Float32Array 84)
 * opt.top：顶面点数（顶面类灯位用）；opt.shake：摇晃强度 0..9（运动绑定用） */
export function evaluate(prep, t, opt = {}, out = new Float32Array(N * 3)) {
  out.fill(0);
  const top = opt.top || 6, shake = Math.max(0, Math.min(9, opt.shake || 0)) / 9;
  const loops = prep.t.loops;
  for (const L of prep.layers) {
    const l = L.l;
    const lt = t - (l.delay || 0);
    if (lt < 0) continue;
    const dur = Math.max(1, l.dur);
    if (loops < 255 && lt >= dur * loops) continue;
    // 运动绑定：速度倍率与亮度
    const rate = rateCapable(l) && l.rate > 10 ? 1 + (l.rate / 10 - 1) * shake : 1;
    let inten = l.intensity / 255;
    if (idleCapable(l) && l.idle != null && l.idle !== '') inten = (l.idle + (l.intensity - l.idle) * shake) / 255;
    // 淡入 / 末轮淡出
    if (l.fade > 0) {
      inten *= Math.min(1, lt / l.fade);
      const total = dur * loops;
      if (loops < 255 && l.fade < dur && lt > total - l.fade) inten *= Math.max(0, (total - lt) / l.fade);
    }
    const phase = lt / dur * rate; // 已走过的“圈数”（含绑定加速，近似）
    const ph = frac(phase);
    const m = L.masks[top] || (L.masks[top] = maskLeds(l.mask, top));
    const blend = l.blend;
    for (let i = 0; i < N; i++) {
      if (!m[i]) continue;
      const led = LEDS[i];
      const pos = l.byFace ? (led.face - 1) / 6 : i / N;
      let c, a = inten; // c = 颜色（0..1），a = 本灯亮度系数
      if (l.type === 'fill') {
        c = sampleKeys(L.keys, frac(phase * (l.scroll / 10) + pos * (l.spread / 10)));
        if (!l.scroll && !l.spread) c = sampleKeys(L.keys, 0);
      } else if (l.type === 'rainbow') {
        const hue = (l.sameColor ? 0 : pos * (l.spread / 10)) + phase * (l.scroll / 10) + (l.hue ? shake * 0.25 : 0);
        c = hsv2rgb(hue, 1, 1);
      } else if (l.type === 'breath') {
        c = L.keys[0]?.[2] || [1, 1, 1];
        a *= Math.pow((1 - Math.cos(ph * Math.PI * 2)) / 2, 1.3);
      } else if (l.type === 'blink') {
        c = L.keys[0]?.[2] || [1, 1, 1];
        if (ph * dur >= l.onMs) a = 0;
      } else if (l.type === 'noise') {
        // 近似：每颗灯每秒约 freq/8 次闪亮，每次亮 on 毫秒后衰减
        const z = l.noise, on = Math.max(5, z.on + (hash(i, 7, L.li) - 0.5) * z.onVar);
        const win = Math.floor((lt * rate + hash(i, 3, L.li) * on) / on);
        const p = Math.min(0.9, (z.freq / 8) * on / 1000);
        const lit = hash(i, win, L.li + 11) < p;
        c = L.keys[0]?.[2] || [1, 1, 1];
        if (!lit) { if (l.keepBg || blend !== 'override') continue; a = 0; }
        else a *= 1 - frac((lt * rate + hash(i, 3, L.li) * on) / on) * 0.6;
      }
      const j = i * 3;
      const sr = c[0] * a, sg = c[1] * a, sb = c[2] * a;
      if (blend === 'override') { out[j] = sr; out[j + 1] = sg; out[j + 2] = sb; }
      else if (blend === 'max') { out[j] = Math.max(out[j], sr); out[j + 1] = Math.max(out[j + 1], sg); out[j + 2] = Math.max(out[j + 2], sb); }
      else if (blend === 'add') { out[j] = Math.min(1, out[j] + sr); out[j + 1] = Math.min(1, out[j + 1] + sg); out[j + 2] = Math.min(1, out[j + 2] + sb); }
      else if (blend === 'multiply') { out[j] *= sr; out[j + 1] *= sg; out[j + 2] *= sb; }
      else if (blend === 'intensity') {
        const mx = Math.max(out[j], out[j + 1], out[j + 2]) || 1;
        const k = a * Math.max(c[0], c[1], c[2]) / mx;
        out[j] *= k; out[j + 1] *= k; out[j + 2] *= k;
      } else if (blend === 'color') {
        const v = Math.max(out[j], out[j + 1], out[j + 2]);
        const mc = Math.max(c[0], c[1], c[2]) || 1;
        out[j] = c[0] / mc * v; out[j + 1] = c[1] / mc * v; out[j + 2] = c[2] / mc * v;
      }
    }
  }
  return out;
}

// ---------------- 分析（筛选用） ----------------
export function analyze(e) {
  const fam = new Set(), colors = [];
  let rainbow = false, bound = false;
  for (const l of e.layers) {
    if (l.type === 'rainbow') rainbow = true;
    else for (const [, c] of l.keys || []) { const f = familyOf(c); if (f) { fam.add(f); colors.push(c); } }
    if ((rateCapable(l) && l.rate > 10) || (l.idle != null && l.idle !== '')) bound = true;
  }
  if (rainbow) fam.add('彩虹');
  const types = new Set(e.layers.map((l) => l.type));
  const tm = timing(e);
  return { families: fam, colors, types, bound, infinite: tm.infinite, end: tm.end, cycle: tm.cycle, bytes: effectBytes(e), layers: e.layers.length };
}
// 主色：用来给卡片描边等（第一层的亮色，彩虹返回 null）
export function mainColor(e) {
  for (const l of e.layers) {
    if (l.type === 'rainbow') return null;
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
  if (rateCapable(l) && l.rate > 10) parts.push(`摇晃加速 ×${(l.rate / 10).toFixed(1)}`);
  if (l.idle != null && l.idle !== '') parts.push('摇晃变亮');
  return parts.join(' · ');
}

// ---------------- 导出给游戏 ----------------
const hexBytes = (u8) => Array.from(u8, (b) => '0x' + b.toString(16).padStart(2, '0')).join(',');
/* entries: [{name: 条目名, effect}]；返回可直接 import 的 ES 模块源码 */
export function exportModule(title, entries, meta = {}) {
  const lines = [];
  const total = 36 + entries.reduce((n, x) => n + effectBytes(x.effect), 0);
  lines.push(`// 骰子灯光规范库导出 · ${title}`);
  lines.push(`// 生成时间 ${new Date().toLocaleString('zh-CN')} · ${entries.length} 段 · 整库 ${total} / ${MAX_LIB} 字节`);
  lines.push(`// 用法：import { lights } from './这个文件.mjs';  await die.setLights(lights);  await die.play('${entries[0]?.name ?? 'pickup'}');`);
  lines.push(`// 每段都是 V9 单段原生动画（dice-web-bluetooth 的 setLights 直接接受 Uint8Array）。spec 是规范原文，可放回规范库。`);
  lines.push('export const lights = {');
  for (const x of entries) {
    lines.push(`  // ${x.label ?? x.effect.name}`);
    lines.push(`  ${JSON.stringify(x.name)}: Uint8Array.of(${hexBytes(compileEffect(x.effect))}),`);
  }
  lines.push('};');
  lines.push(`export const meta = ${JSON.stringify({ title, bytes: total, ...meta })};`);
  lines.push(`export const spec = ${JSON.stringify(Object.fromEntries(entries.map((x) => [x.name, x.effect])), null, 1)};`);
  return lines.join('\n') + '\n';
}
