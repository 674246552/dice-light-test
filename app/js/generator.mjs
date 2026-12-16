/* 骰子灯光规范库 · 光效生成器
 * 一次生成一套「整体光效」：拿起 / 摇晃 / 抛出 / 落地 / 展示结果 五个状态灯效 + 一段纯观赏的演出灯效。
 * 主题决定配色与气质（节奏、闪点颜色、演出的编排），随机种子决定每个状态从哪种模板变化而来，所以同一主题每次生成都不一样。
 * 生成的结果就是普通的灯效规范，可以拆分、编辑、移入状态库。 */
import { newLayer, uid, hsvHex, rgbOf, rgb2hsv, intToHex, hexToInt, effectBytes, MAX_CLIP } from './engine.mjs';

const BLACK = '#000000', WHITE = '#ffffff';

export const THEMES = [
  { key: 'dance', name: '炫彩舞动', desc: '彩虹随节拍舞动，白光踩点闪烁', pal: ['#ff3c6e', '#ffc21a', '#2bf0a0', '#3c8cff', '#c04dff'], impact: '#ffffff', spark: '#ffffff', base: '#2a0f3a', pip: '#ffe6b0', tempo: 0.85, rainbow: true },
  { key: 'aurora', name: '极光幻境', desc: '青绿与紫罗兰的光幕缓缓流动', pal: ['#19f5a0', '#22d3ee', '#7c5cff', '#d946ef'], impact: '#b8fff0', spark: '#e8fffb', base: '#052a2a', pip: '#9ffcf0', tempo: 1.3 },
  { key: 'lava', name: '熔岩烈焰', desc: '深红熔岩翻滚，火星四溅', pal: ['#ff2200', '#ff6a00', '#ffb000', '#ff3d00'], impact: '#ff2a00', spark: '#ffd23f', base: '#3a0800', pip: '#ffb347', tempo: 1.0 },
  { key: 'ocean', name: '深海潮汐', desc: '蓝色潮水起伏，气泡缓缓上浮', pal: ['#0a3dff', '#1aa7ff', '#00e0ff', '#2563eb'], impact: '#bfeaff', spark: '#d9f6ff', base: '#021038', pip: '#7fdcff', tempo: 1.2 },
  { key: 'neon', name: '霓虹都市', desc: '洋红与电青硬切交替，夜店感', pal: ['#ff2bd6', '#00f0ff', '#ff2bd6', '#7a3cff'], impact: '#ff2bd6', spark: '#00f0ff', base: '#16002a', pip: '#00f0ff', tempo: 0.8 },
  { key: 'sakura', name: '樱花飘落', desc: '粉白花瓣轻轻飘落，温柔', pal: ['#ff8fb8', '#ffd1e3', '#ff5c9a', '#fff0f6'], impact: '#ffd1e3', spark: '#fff0f6', base: '#3a0f22', pip: '#ffc2d9', tempo: 1.35 },
  { key: 'galaxy', name: '星河璀璨', desc: '深紫星云旋转，繁星闪烁', pal: ['#3b1c8c', '#7c3aed', '#1e3a8a', '#a855f7'], impact: '#e9d5ff', spark: '#ffffff', base: '#0c0424', pip: '#d8b4fe', tempo: 1.4 },
  { key: 'gold', name: '金色庆典', desc: '金光扫过，香槟色闪点', pal: ['#ffc21a', '#fff0b0', '#ff9f1c', '#ffe08a'], impact: '#fff6d0', spark: '#fff6d0', base: '#3a2600', pip: '#ffd34d', tempo: 0.95 },
  { key: 'ice', name: '冰晶寒光', desc: '冰蓝与纯白，清脆的晶光', pal: ['#bfeaff', '#ffffff', '#5cc8ff', '#e0f7ff'], impact: '#ffffff', spark: '#ffffff', base: '#06233a', pip: '#dff6ff', tempo: 1.05 },
  { key: 'firefly', name: '森林萤火', desc: '墨绿森林里飘着点点萤火', pal: ['#1f7a3a', '#9cff3c', '#2bd96b', '#ffe94d'], impact: '#d6ff7a', spark: '#e8ff5a', base: '#031a0a', pip: '#c8ff6a', tempo: 1.3 },
  { key: 'cyber', name: '赛博电竞', desc: '红蓝对撞，高速频闪', pal: ['#ff1f3d', '#1f6bff', '#ff1f3d', '#00e5ff'], impact: '#ffffff', spark: '#00e5ff', base: '#12001a', pip: '#00e5ff', tempo: 0.75 },
  { key: 'candy', name: '糖果派对', desc: '粉黄青紫的糖果色欢快转圈', pal: ['#ff4fa8', '#ffc21a', '#28d8ff', '#8a5cff'], impact: '#ff4fa8', spark: '#ffffff', base: '#2a0a2a', pip: '#ffe6b0', tempo: 0.9, rainbow: true },
];
export const ENERGY = [
  { key: 0, name: '柔和', k: 0.78, tempo: 1.25, spark: 0.6 },
  { key: 1, name: '标准', k: 0.92, tempo: 1.0, spark: 1.0 },
  { key: 2, name: '激烈', k: 1.0, tempo: 0.78, spark: 1.5 },
];

function rngOf(seed) {
  let a = seed >>> 0 || 1;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// 随机灵感主题：随机色相 + 配色关系（邻近 / 互补 / 三角），名字随机组合
const ADJ = ['流光', '幻彩', '微醺', '迷离', '灼热', '静谧', '跃动', '清冽', '梦境', '午夜', '晨曦', '暮色'];
const NOUN = ['星云', '海潮', '花火', '晨雾', '落日', '电光', '萤火', '冰川', '琉璃', '霞光', '极夜', '彩虹糖'];
const SIGS = ['dance', 'aurora', 'lava', 'ocean', 'neon', 'sakura', 'galaxy', 'gold', 'ice', 'firefly', 'cyber', 'candy'];
export function randomTheme(seed) {
  const r = rngOf(seed ^ 0x5bd1e995);
  const h = r(), scheme = Math.floor(r() * 3);
  const hs = scheme === 0 ? [h, h + 0.06, h - 0.06, h + 0.12] : scheme === 1 ? [h, h + 0.5, h + 0.04, h + 0.54] : [h, h + 0.333, h + 0.667, h + 0.04];
  const pal = hs.map((x, i) => hsvHex(x, 0.75 + r() * 0.25, 0.85 + r() * 0.15 - (i === 3 ? 0.1 : 0)));
  return {
    key: 'random', sig: SIGS[Math.floor(r() * SIGS.length)],
    name: ADJ[Math.floor(r() * ADJ.length)] + NOUN[Math.floor(r() * NOUN.length)],
    desc: ['邻近色', '互补色', '三角配色'][scheme] + '随机灵感',
    pal, impact: hsvHex(h + 0.5, 0.25, 1), spark: hsvHex(h, 0.12, 1), base: hsvHex(h, 0.9, 0.22), pip: hsvHex(h, 0.35, 1),
    tempo: 0.8 + r() * 0.5, rainbow: r() < 0.25,
  };
}

const L = (type, o) => newLayer(type, o);
const band = (pal) => { const n = pal.length; return [...pal.map((c, i) => [Math.round(i * 255 / n), c]), [255, pal[0]]]; };
const dim = (hex, k) => { const [r, g, b] = rgbOf(hex); return intToHex((Math.round(r * k) << 16) | (Math.round(g * k) << 8) | Math.round(b * k)); };

/* 生成一套整体光效
 * theme：THEMES 里的一项或 randomTheme()；energy：0 柔和 / 1 标准 / 2 激烈；seed：随机种子 */
export function generateSuite(theme, energy = 1, seed = (Math.random() * 2 ** 31) | 0) {
  const r = rngOf(seed), E = ENERGY[energy] ?? ENERGY[1], T = theme;
  const pick = (n) => Math.floor(r() * n);
  const tm = (ms) => Math.max(40, Math.round(ms * T.tempo * E.tempo * (0.9 + r() * 0.2)));
  const I = (v) => Math.max(0, Math.min(255, Math.round(v * E.k)));
  const sp = (f) => Math.max(1, Math.round(f * E.spark));
  const dir = () => (r() < 0.5 ? 1 : -1);
  const p = T.pal, B = band(p);
  const fill = (keys, o = {}) => L('fill', { keys, scroll: 10, spread: 0, ...o });
  const solid = (c, o = {}) => L('fill', { keys: [[0, c]], scroll: 0, spread: 0, ...o });
  const breath = (c, o = {}) => L('breath', { keys: [[0, c]], ...o });
  const sparkle = (c, o = {}) => L('noise', { blend: 'add', keepBg: true, intensity: I(220), keys: [[0, c]], ...o, noise: { freq: sp(14), freqVar: 4, on: 40, onVar: 20, ...(o.noise || {}) } });
  const rainbow = (o = {}) => L('rainbow', { byFace: true, intensity: I(235), scroll: 10, spread: 10, ...o });
  const pips = (c, o = {}) => solid(c, { mask: 'topPips', intensity: 235, dur: 60000, ...o });
  const parts = {};

  // ---- 拿起 ----
  parts.pickup = [
    () => ({ loops: 255, layers: [breath(p[0], { dur: tm(1100), intensity: I(150) })], note: '主色柔和呼吸' }),
    () => ({ loops: 255, layers: [fill(B, { dur: tm(3200), spread: 10, scroll: 10 * dir(), intensity: I(110) })], note: '主题色带慢转' }),
    () => ({ loops: 255, layers: [breath(p[0], { dur: tm(1300), intensity: I(110) }), solid(p[1], { mask: 'topPips', dur: 60000, intensity: I(200), fade: 300 })], note: '呼吸底色 + 顶面点位' }),
    () => ({ loops: 255, layers: [fill([[0, BLACK], [30, p[0]], [70, BLACK], [110, p[0]], [150, BLACK], [255, BLACK]], { dur: tm(1150), intensity: I(200) })], note: '心跳双闪' }),
  ][pick(4)]();

  // ---- 摇晃（全部带摇晃联动：越摇越快、越亮）----
  const useRainbow = T.rainbow ? r() < 0.6 : r() < 0.15;
  parts.shake = (useRainbow ? [
    () => ({ loops: 255, layers: [rainbow({ byFace: false, dur: tm(1100), rate: 40, idle: 90, hue: true, intensity: I(250) })], note: '彩虹流转加速' }),
  ] : [
    () => ({ loops: 255, layers: [fill(B, { dur: tm(700), spread: 10, scroll: 10 * dir(), rate: 30, idle: 110, intensity: I(255) })], note: '主题色带绕圈加速' }),
    () => ({ loops: 255, layers: [solid(T.base, { dur: 1000, intensity: I(120) }), sparkle(T.spark, { dur: 1000, rate: 40, noise: { freq: sp(18), on: 35, onVar: 15 } })], note: '暗底闪点沸腾' }),
    () => ({ loops: 255, layers: [fill(B, { dur: tm(900), spread: 10, byFace: true, scroll: 10 * dir(), rate: 30, idle: 100, intensity: I(240) }), sparkle(T.spark, { dur: 900, rate: 30, intensity: I(170) })], note: '按面色块旋转 + 闪点' }),
  ])[pick(useRainbow ? 1 : 3)]();

  // ---- 抛出 ----
  parts.toss = [
    () => ({ loops: 255, layers: [fill([[0, WHITE], [36, p[0]], [96, p[1]], [150, BLACK], [255, BLACK]], { dur: tm(280), spread: 10, scroll: 10 * dir() }), sparkle(T.spark, { dur: 280, intensity: I(230) })], note: '彗星飞转' }),
    () => ({ loops: 255, layers: [solid(p[0], { dur: 400, intensity: I(70) }), L('blink', { blend: 'add', keys: [[0, T.impact]], dur: tm(120), onMs: 35, intensity: I(255) })], note: '底色上高速频闪' }),
    () => ({ loops: 255, layers: [rainbow({ dur: tm(300), scroll: 10 * dir() })], note: '彩虹飞旋' }),
    () => ({ loops: 255, layers: [fill([[0, WHITE], [30, p[0]], [70, BLACK], [128, WHITE], [158, p[2] || p[1]], [198, BLACK], [255, WHITE]], { dur: tm(320), spread: 10, scroll: 10 * dir() })], note: '双子光环追逐' }),
  ][pick(4)]();

  // ---- 落地 ----
  parts.land = [
    () => ({ loops: 1, layers: [fill([[0, T.impact], [70, T.impact], [255, BLACK]], { dur: 300 }), fill(B, { dur: tm(900), delay: 260, fade: 150, spread: 10, scroll: 10 * dir(), intensity: I(230) }), sparkle(T.spark, { dur: 6000, delay: 260 })], note: '冲击闪光 → 色带疾转 + 闪点', fixLoops: true }),
    () => ({ loops: 1, layers: [fill([[0, BLACK], [40, WHITE], [255, BLACK]], { dur: 260 }), solid(T.base, { intensity: I(140), dur: 6000, delay: 220, fade: 150 }), sparkle(T.spark, { dur: 6000, delay: 220, noise: { freq: sp(16) } })], note: '白闪 → 暗底闪点' }),
    () => ({ loops: 1, layers: [fill([[0, BLACK], [20, T.impact], [80, BLACK], [120, dim(T.impact, 0.6)], [170, BLACK], [200, dim(T.impact, 0.3)], [255, BLACK]], { dur: tm(1200), intensity: I(255) }), fill(B, { dur: 6000, delay: 1000, fade: 300, spread: 10, scroll: 4, intensity: I(150) })], note: '涟漪三圈 → 色带' }),
    () => ({ loops: 1, layers: [fill([[0, T.impact], [70, T.impact], [255, BLACK]], { dur: 300 }), rainbow({ dur: 6000, delay: 260, fade: 150, scroll: 120 }), sparkle(WHITE, { dur: 6000, delay: 260 })], note: '冲击闪光 → 彩虹律动' }),
  ][pick(4)]();
  // 方案 0 的色带需要持续到停稳：用长时长 + 单次的写法
  if (parts.land.fixLoops) parts.land.layers[1].dur = 6000, parts.land.layers[1].scroll = 60 * (parts.land.layers[1].scroll < 0 ? -1 : 1);

  // ---- 展示结果 ----
  parts.result = [
    () => ({ loops: 1, layers: [fill(B, { dur: 1000, spread: 10, scroll: 20, intensity: I(230) }), sparkle(T.spark, { dur: 1000 }), pips(T.pip, { delay: 1000, fade: 300 })], note: '色带收尾 → 顶面点数' }),
    () => ({ loops: 1, layers: [fill([[0, BLACK], [22, p[0]], [60, BLACK], [100, p[0]], [140, BLACK], [180, p[0]], [255, BLACK]], { dur: tm(1500) }), sparkle(T.spark, { dur: 1700, intensity: I(220) }), pips(T.pip, { delay: 1500, fade: 300 })], note: '三连闪 → 顶面点数' }),
    () => ({ loops: 1, layers: [fill([[0, p[0]], [90, BLACK], [128, BLACK], [218, p[1]], [255, p[0]]], { dur: tm(1500), scroll: 20, spread: 10, intensity: I(240) }), pips(T.pip, { delay: 1400, fade: 300 })], note: '光带扫两圈 → 顶面点数' }),
    () => ({ loops: 1, layers: [solid(T.base, { dur: 900, intensity: I(130) }), sparkle(T.spark, { dur: 900, intensity: I(255), noise: { freq: sp(26), on: 30, onVar: 10 } }), pips(T.pip, { delay: 700, fade: 300 })], note: '闪点爆发 → 顶面点数' }),
  ][pick(4)]();

  // ---- 演出（纯观赏，主题签名编排）----
  parts.show = showFor(T.sig || T.key, { T, r, tm, I, sp, dir, fill, solid, breath, sparkle, rainbow, B, p });

  const out = {};
  for (const [k, v] of Object.entries(parts)) {
    out[k] = { id: uid(), name: `${T.name}·${{ pickup: '拿起', shake: '摇晃', toss: '抛出', land: '落地', result: '展示结果', show: '演出' }[k]}`, state: k, tags: [T.name], desc: v.note, loops: v.loops, trans: 0, layers: v.layers, source: 'generated', origin: T.name, createdAt: Date.now(), updatedAt: Date.now() };
    // 超过单段 240 字节就去掉最后一层（理论上不会发生，保险）
    while (effectBytes(out[k]) > MAX_CLIP && out[k].layers.length > 1) out[k].layers.pop();
  }
  return {
    id: uid('s'), name: T.name, theme: T.key, sig: T.sig || T.key, kind: 'generated', favorite: false,
    desc: `${T.desc} · ${E.name}`, palette: [...p], energy: E.key, seed,
    createdAt: Date.now(), parts: out, moved: {},
  };
}

function showFor(sig, k) {
  const { T, r, tm, I, sp, dir, fill, solid, breath, sparkle, rainbow, B, p } = k;
  const beat = (n, c = WHITE) => { // 一个周期里 n 次踩点闪光
    const keys = [[0, BLACK]];
    for (let i = 0; i < n; i++) { const a = Math.round(i * 255 / n); keys.push([a + 2, c], [Math.min(255, a + Math.round(96 / n)), BLACK]); }
    return keys.slice(0, 15);
  };
  const steps = (cols) => { // 硬切色块
    const keys = []; const n = cols.length;
    cols.forEach((c, i) => { const a = Math.round(i * 255 / n), b = Math.round((i + 1) * 255 / n) - 1; keys.push([a, c], [b, c]); });
    return keys.slice(0, 15);
  };
  const S = {
    dance: () => ({ loops: 255, note: '彩虹踩着四拍舞动，白光点缀', layers: [
      rainbow({ byFace: false, dur: tm(2000), scroll: 20 * dir(), spread: 20, intensity: I(230) }),
      fill(beat(4), { blend: 'add', dur: tm(2000), intensity: I(150) }),
      sparkle(WHITE, { dur: 2000, noise: { freq: sp(20), on: 40, onVar: 20 } }),
    ] }),
    aurora: () => ({ loops: 255, note: '两层光幕反向流动，偶尔闪过星光', layers: [
      fill(B, { dur: tm(6000), spread: 15, scroll: 10, intensity: I(200) }),
      fill([...B].reverse().map(([t, c]) => [255 - t, c]), { blend: 'max', dur: tm(4500), spread: 10, scroll: -10, intensity: I(140) }),
      sparkle(WHITE, { dur: 3000, intensity: I(200), noise: { freq: sp(5), on: 120, onVar: 60 } }),
    ] }),
    lava: () => ({ loops: 255, note: '熔岩翻滚，火星飞溅，热浪起伏', layers: [
      fill(B, { dur: tm(5000), spread: 10, scroll: 10 * dir(), intensity: I(210) }),
      breath('#ff8800', { blend: 'add', dur: tm(2600), intensity: I(110) }),
      sparkle('#ffd23f', { dur: 2000, intensity: I(255), noise: { freq: sp(20), on: 80, onVar: 40 } }),
    ] }),
    ocean: () => ({ loops: 255, note: '潮水一涨一落，气泡慢慢升起', layers: [
      fill(B, { dur: tm(4200), spread: 10, scroll: 10 * dir(), intensity: I(190) }),
      breath('#00e0ff', { blend: 'add', dur: tm(3200), intensity: I(120) }),
      sparkle('#d9f6ff', { dur: 3000, intensity: I(220), noise: { freq: sp(6), on: 160, onVar: 80 } }),
    ] }),
    neon: () => ({ loops: 255, note: '霓虹色块硬切跳动，白光频闪', layers: [
      fill(steps([p[0], p[1], p[3] || p[0], p[1]]), { dur: tm(1600), byFace: true, spread: 10, scroll: 10 * dir(), intensity: I(240) }),
      L('blink', { blend: 'add', keys: [[0, WHITE]], dur: tm(800), onMs: 40, intensity: I(140) }),
      sparkle(p[1], { dur: 1600, noise: { freq: sp(14), on: 30, onVar: 10 } }),
    ] }),
    sakura: () => ({ loops: 255, note: '粉色微光里花瓣缓缓飘落', layers: [
      solid(T.base, { dur: 4000, intensity: I(110) }),
      breath(p[0], { blend: 'add', dur: tm(4200), intensity: I(110) }),
      sparkle(p[1], { dur: 4000, intensity: I(230), noise: { freq: sp(9), on: 180, onVar: 90 } }),
      sparkle(WHITE, { dur: 4000, intensity: I(180), noise: { freq: sp(5), on: 110, onVar: 50 } }),
    ] }),
    galaxy: () => ({ loops: 255, note: '星云缓慢旋转，大小星星交替闪烁', layers: [
      fill(B, { dur: tm(8000), spread: 10, scroll: 10 * dir(), intensity: I(150) }),
      sparkle(WHITE, { dur: 3000, intensity: I(240), noise: { freq: sp(18), on: 50, onVar: 30 } }),
      sparkle(p[3] || p[1], { dur: 3000, intensity: I(220), noise: { freq: sp(5), on: 260, onVar: 120 } }),
    ] }),
    gold: () => ({ loops: 255, note: '金色底光上一道道亮光扫过，香槟闪点', layers: [
      solid(p[0], { dur: 1500, intensity: I(100) }),
      fill([[0, BLACK], [40, '#fff6d0'], [80, BLACK], [255, BLACK]], { blend: 'add', dur: tm(1500), spread: 10, scroll: 10 * dir(), intensity: I(230) }),
      sparkle('#fff6d0', { dur: 1500, noise: { freq: sp(22), on: 35, onVar: 15 } }),
    ] }),
    ice: () => ({ loops: 255, note: '冰面流光，晶体般短促的白色闪光', layers: [
      fill(B, { dur: tm(5000), spread: 10, scroll: 10 * dir(), intensity: I(160) }),
      breath('#5cc8ff', { blend: 'add', dur: tm(3000), intensity: I(90) }),
      sparkle(WHITE, { dur: 2000, intensity: I(255), noise: { freq: sp(16), on: 20, onVar: 5 } }),
    ] }),
    firefly: () => ({ loops: 255, note: '墨绿夜色里萤火虫忽明忽暗', layers: [
      solid(T.base, { dur: 4000, intensity: I(150) }),
      sparkle(p[1], { dur: 4000, intensity: I(240), noise: { freq: sp(8), on: 300, onVar: 150 } }),
      sparkle(p[3] || p[1], { dur: 4000, intensity: I(200), noise: { freq: sp(5), on: 420, onVar: 180 } }),
    ] }),
    cyber: () => ({ loops: 255, note: '红蓝阵营按面对撞，高速频闪', layers: [
      fill(steps([p[0], p[1]]), { dur: tm(1200), byFace: true, spread: 10, scroll: 20 * dir(), intensity: I(240) }),
      L('blink', { blend: 'add', keys: [[0, WHITE]], dur: tm(260), onMs: 25, intensity: I(170) }),
      sparkle(p[3] || p[1], { dur: 1200, noise: { freq: sp(20), on: 20, onVar: 10 } }),
    ] }),
    candy: () => ({ loops: 255, note: '糖果色块欢快转圈，两拍一闪', layers: [
      fill(B, { dur: tm(2400), byFace: true, spread: 10, scroll: 10 * dir(), intensity: I(215) }),
      fill(beat(2), { blend: 'add', dur: tm(2400), intensity: I(120) }),
      sparkle(WHITE, { dur: 2400, noise: { freq: sp(14) } }),
    ] }),
  };
  return (S[sig] || S.dance)();
}
