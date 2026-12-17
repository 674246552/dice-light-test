// 游戏用临时 V9 动画库. 在 RAM 安装一次; 游戏过程中的 play 只传索引.
const NAME = 'web-prototype';
export const sceneName = new TextEncoder().encode(NAME);
export const defaultLights = {
  rolling: {effect: 'breath', color: '#548CFF', durationMs: 600},
  result: {effect: 'pulse', color: '#27CF99', durationMs: 650},
  jackpot: {effect: 'pulse', color: '#FFC45B', durationMs: 420, loops: 3}
};
function range(n, min, max, label) {
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(label + ': ' + min + '..' + max);
  return n;
}
// 动画使用逻辑灯序. 0 表示全灯, 点数掩码只包含 21 个实际点位.
function animation({effect = 'pulse', color, durationMs = 700, loops = 1, brightness = 0.6, target = 'all'}) {
  if (!['solid', 'pulse', 'breath'].includes(effect) || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('灯效需要 solid/pulse/breath 与 #RRGGBB 颜色');
  if (!['all','pips'].includes(target) || !(Number.isFinite(brightness) && brightness >= 0 && brightness <= 1)) throw new Error('灯光范围或亮度无效');
  const rgb = parseInt(color.slice(1), 16);
  const keys = effect === 'pulse' ? [[0, 0], [128, rgb], [255, 0]] : [[0, rgb]];
  const breath = effect === 'breath';
  const blob = new Uint8Array(19 + keys.length * 4 + (breath ? 0 : 2)), v = new DataView(blob.buffer);
  blob[0] = range(loops, 1, 255, 'loops'); blob[1] = 1;
  blob[4] = breath ? 2 : 3; blob[7] = Math.round(brightness * 255);
  v.setUint32(8, target === 'pips' ? 0xeffdd63 : 0, true);
  v.setUint16(12, range(durationMs, 1, 65535, 'durationMs'), true);
  blob[18] = keys.length;
  keys.forEach(([t, c], i) => v.setUint32(19 + i * 4, t * 0x1000000 + c, true));
  if (effect === 'pulse') blob[blob.length - 2] = 10;
  return blob;
}
export function buildScene(lights) {
  const entries = Object.entries(lights);
  range(entries.length, 1, 40, '灯效数量');
  const clips = entries.map(([, spec]) => spec instanceof Uint8Array ? spec : animation(spec));
  // 走 V9 配置分块上传，按整库限长。240 B 只限制单包调试指令。
  for (const clip of clips) range(clip.length, 1, 2048 - 36, '动画字节数');
  const size = range(36 + clips.reduce((n, clip) => n + clip.length, 0), 36, 2048, '灯库字节数');
  const data = new Uint8Array(size), v = new DataView(data.buffer);
  v.setUint16(0, 0xd1ce, true); data[2] = 9; data[5] = clips.length;
  v.setUint32(12, 0xfe, true); // 系统提示允许使用内置素材, 不安装自动运动规则.
  data.set(sceneName, 16);
  let offset = 32;
  for (const clip of clips) { data.set(clip, offset); offset += clip.length; }
  // 配置协议要求 CRC32-IEEE 与 blob 尾部和 UPLOAD/ACTIVATE 的值一致.
  let crc = 0xffffffff;
  for (const b of data.subarray(0, offset)) {
    crc ^= b;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  crc = ~crc >>> 0; v.setUint32(offset, crc, true);
  const continuous = new Set(entries.filter((_, i) => clips[i][0] === 0).map(([name]) => name));
  return {data, crc, continuous, indices: new Map(entries.map(([name], i) => [name, i]))};
}
