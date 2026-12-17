// D6V3 原生动画。字段按固件打包顺序列出，数值使用协议整数，避免编辑时的浮点舍入。
// 共用这份定义进行解码、编译、编辑和初始化。
const axis = [['x', 'i8', 0, '方向 X'], ['y', 'i8', 127, '方向 Y'], ['z', 'i8', 0, '方向 Z']];
const beam = [...axis, ['width', 'u8', 32, '宽度']];
const motion = [
  ['curve', 'u8', 0, '变化方式', ['线性', '平滑', '正弦', '固定']],
  ['from', 'i16', -100, '起点'], ['to', 'i16', 100, '终点'],
  ['start', 'u8', 0, '平滑开始'], ['end', 'u8', 255, '平滑结束'],
  ['center', 'i16', 0, '振动中心'], ['amplitude', 'u8', 100, '振幅'],
  ['frequency', 'u8', 10, '频率 (0.1 Hz)'], ['cycles', 'u8', 10, '周期数 (0.1)'],
];
const scroll = ['scroll', 'i8', 10, '滚动 (0.1 圈)'];
const spread = ['spread', 'u8', 10, '铺开 (0.1 圈)'];
export const PARAMS = {
  fill: [scroll, spread], rainbow: [scroll, spread], blink: [['onMs', 'u16', 120]], breath: [],
  axial: [scroll, spread, ['offset', 'i16', 0, '偏移 (1/256 圈)']],
  faceColor: [['fixedColor', 'u32', 0xfe000000], scroll],
  point: beam,
  shockwave: [...beam, ...motion.map((field) => field[0] === 'from' ? ['from', 'i16', 0, '起始半径'] :
    field[0] === 'to' ? ['to', 'i16', 314, '结束半径'] : field)],
  axialBand: [...beam, ...motion],
  plane: [...beam, ...motion],
  orbit: [
    ...beam, ['speed', 'i16', 6283, '角速度 (mrad/s)'], ['phase', 'u16', 0, '初始角 (mrad)'],
    ['twist', 'i8', 0, '扭转 (mrad)'], ['axialCenter', 'i8', 0, '轴向中心'], ['axialWidth', 'u8', 255, '轴向宽度'],
    ['fixed', 'u8', 0, '旋转方式', ['匀速', '固定']], ['angle', 'u16', 0, '固定角 (mrad)'],
  ],
  shimmer: [['amount', 'u8', 100, '幅度'], ['interval', 'u16', 100, '间隔 (ms)'], ['seed', 'u16', 1, '随机种子']],
  spatialMask: [
    ['mode', 'u8', 1, '遮罩模式', ['调光', '空间', '熄灯']], ...axis,
    ['edge1', 'u8', 20, '内缘'], ['edge2', 'u8', 80, '外缘'], ...motion,
    ['blackStart', 'u16', 0, '熄灯开始 (ms)'], ['blackEnd', 'u16', 300, '熄灯结束 (ms)'],
    ['feather', 'u8', 100, '羽化 (ms)'],
  ],
  colorField: [
    ['mode', 'u8', 1, '取色方式', ['色带', '色轮', '正弦混合']], ['speed', 'i16', 256, '色相速度 (1/256 Hz)'],
    ['sat', 'u8', 255, '饱和度'], ['value', 'u8', 255, '明度'], ...axis,
    ['sinSpeed', 'u16', 32000, '波速 (1/65536 Hz)'], ['edge1', 'u8', 0, '混合起点'], ['edge2', 'u8', 255, '混合终点'],
    ['mixX', 'i8', 0, '混合轴 X'], ['mixY', 'i8', 127, '混合轴 Y'], ['mixZ', 'i8', 0, '混合轴 Z'],
  ],
  impact: [
    ['width', 'u8', 30, '宽度'], ['speed', 'u16', 32, '速度 (0.1 rad/s)'], ['decay', 'u16', 500, '衰减 (ms)'],
    ['invert', 'u8', 0, '传播方向', ['正向', '反向']],
  ],
  gravity: [...axis, ['surface', 'i8', 0, '液面高度'], ['softness', 'u8', 30, '柔和度'], ['ripple', 'u8', 30, '涟漪']],
  face: [['faces', 'u8', 63, '面掩码']],
  trail: [['tau', 'u16', 300, '衰减时间 (ms)'], ['reserved', 'u8', 0]],
};

export const FLAGS = {
  rainbow: { sameColor: 1, byFace: 2, hue: 32 },
  fill: { byFace: 1, randomFace: 2, byTopFace: 4 },
  noise: { keepBg: 1 },
  axial: { angular: 1, sensor: 2, wrap: 4 },
  faceColor: { perFace: 1, interpolate: 2 },
};
export const LIMITS = { u8: [0, 255], i8: [-128, 127], u16: [0, 65535], i16: [-32768, 32767], u32: [0, 0xffffffff] };
export const hasTrack = (type) => !['rainbow', 'shimmer', 'spatialMask', 'trail'].includes(type);

export function encodeParams(l) {
  const out = [];
  const put = (value, kind, minimum = LIMITS[kind][0]) => {
    const n = Math.max(minimum, Math.min(LIMITS[kind][1], Math.round(value) || 0));
    out.push(n & 255);
    if (kind !== 'i8' && kind !== 'u8') out.push((n >>> 8) & 255);
    if (kind === 'u32') out.push((n >>> 16) & 255, n >>> 24);
  };
  if (l.type === 'noise') {
    const n = l.noise;
    put(n.freq, 'u8', 1); put(n.freqVar, 'u8');
    put(n.on / 5, 'u8', 1); put(n.onVar / 5, 'u8');
  } else {
    for (const [key, kind, initial] of PARAMS[l.type]) {
      put(l[key] ?? initial, kind, key === 'onMs' || key === 'interval' ? 1 : undefined);
    }
  }
  return out;
}

export function binaryReader(bytes, offset) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  function read(kind) {
    const p = offset;
    offset += kind === 'u32' ? 4 : kind === 'i16' || kind === 'u16' ? 2 : 1;
    if (offset > view.byteLength) throw new Error('动画数据不完整');
    switch (kind) {
      case 'i8': return view.getInt8(p);
      case 'u8': return view.getUint8(p);
      case 'i16': return view.getInt16(p, true);
      case 'u16': return view.getUint16(p, true);
      case 'u32': return view.getUint32(p, true);
    }
  }
  function readParams(l, flags) {
    if (l.type === 'noise') {
      l.noise = { freq: read('u8'), freqVar: read('u8'), on: read('u8') * 5, onVar: read('u8') * 5 };
    } else {
      for (const [key, kind] of PARAMS[l.type]) l[key] = read(kind);
    }
    if (flags & 128) {
      l.rate = read('u8');
      if (l.rate <= 10) l.bindRate = true;
    }
    if (flags & 64) l.idle = read('u8');
    flags &= 63;
    for (const [key, bit] of Object.entries(FLAGS[l.type] || {})) {
      l[key] = !!(flags & bit);
      flags &= ~bit;
    }
    if (flags) l.extraFlags = flags;
  }
  return { read, readParams, get offset() { return offset; } };
}
