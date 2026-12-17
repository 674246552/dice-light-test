/* D6V3 V9 主题。header 存放文件头、规则表和池表，clips 按固件索引指向灯效库。 */
import { MAX_LIB, PLAY_ORDER, stateName, readEffect, decodeEffect, compileEffect } from './engine.mjs';

const HEADER = 32, CRC = 4, DEFAULT = 255, PIPS = 22;
const events = {
  1: '蓝牙连接', 2: '蓝牙断开', 3: '低电量', 4: '充电中', 5: '充电完成',
  6: '过热警告', 7: '过热保护', 8: '休眠', 9: '唤醒', 16: '触动',
  22: '点数', 23: '退出',
};
const states = { 17: 'pickup', 18: 'shake', 19: 'toss', 20: 'land', 21: 'result' };
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
const tableEnd = (bytes) => HEADER + 4 * bytes[3] + 2 * bytes[4];

function setAlias(header, alias) {
  const name = new TextEncoder().encode(alias?.trim() || '');
  if (!name.length || name.length > 15 || name.includes(0))
    throw new Error('主题别名需要 1 到 15 个 UTF-8 字节，不能含空字符');
  header.fill(0, 16, HEADER);
  header.set(name, 16);
}

// 自由组合各阶段各用一个默认条件。系统提示及点数外观使用固件素材。
export function themeFromParts(parts, alias) {
  const entries = Object.entries(states).filter(([, k]) => parts[k]);
  if (!entries.length) throw new Error('需要至少一段投掷灯效');
  const header = new Uint8Array(HEADER + 4 * entries.length);
  header.set([0xce, 0xd1, 9, entries.length, 0, entries.length]);
  view(header).setUint32(8, 1 << 16, true);
  view(header).setUint32(12, 0xfe | (1 << PIPS), true);
  setAlias(header, alias);
  const clips = entries.map(([event, k], i) => {
    header.set([Number(event), DEFAULT, 7, i], HEADER + i * 4);
    return compileEffect(parts[k]);
  });
  return encodeTheme({ alias, header: btoa(String.fromCharCode(...header)), clips });
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function checkHeader(header) {
  if (header.length < HEADER || view(header).getUint16(0, true) !== 0xd1ce || header[2] !== 9)
    throw new Error('需要 D6V3 V9 主题');
  if (header.length !== tableEnd(header) || header[3] > 30 || header[4] > 32 || header[5] > 40)
    throw new Error('主题表长度或数量无效');
  if (header[6] > 1 || header[7] || ((view(header).getUint32(8, true) | view(header).getUint32(12, true)) & ~0xff03fe))
    throw new Error('主题功能标志无效');
  const name = header.subarray(16, HEADER);
  if (name.indexOf(0) < 1) throw new Error('主题别名无效');
  return new TextDecoder('utf-8', { fatal: true }).decode(name.subarray(0, name.indexOf(0)));
}

// 点数保持时间由设备控制。只允许静态顶面点位，两个渐变端各占 150 ms。
function checkPips(bytes) {
  const flags = bytes[6], keys = bytes[18];
  if (bytes[1] !== 1 || bytes[4] !== 3 || bytes[5] !== 0 || (flags !== 0 && flags !== 4) ||
      !keys || (keys > 1 && flags !== 4) || bytes[19 + keys * 4] !== 0 ||
      view(bytes).getUint32(8, true) !== 0x810000ff || view(bytes).getUint16(14, true) !== 0 ||
      view(bytes).getUint16(16, true) !== 150)
    throw new Error('点数需要单层静态填色，覆盖顶面点位，延迟 0 ms，淡入 150 ms，多色时按顶面取色');
}

export function parseTheme(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < HEADER + CRC || bytes.length > MAX_LIB)
    throw new Error('主题文件长度无效');
  const data = bytes.subarray(0, -CRC);
  if (crc32(data) !== view(bytes).getUint32(data.length, true)) throw new Error('主题 CRC32 校验失败');
  const header = data.subarray(0, tableEnd(data));
  const alias = checkHeader(header);
  const clips = [];
  let at = header.length;
  for (let i = 0; i < header[5]; i++) {
    const { offset } = readEffect(data, at);
    clips.push(new Uint8Array(data.subarray(at, offset)));
    at = offset;
  }
  if (at !== data.length) throw new Error('主题包含多余的动画数据');
  for (const slot of readSlots(header, clips)) {
    if (slot.bindings.some((b) => b.event === PIPS)) checkPips(slot.id);
  }
  return { alias, header: btoa(String.fromCharCode(...header)), clips };
}

// .dicecfg.meta.json 的签名忽略别名，避免重命名影响说明文字的匹配。
export function themeSignature(bytes) {
  const data = new Uint8Array(bytes.subarray(0, -CRC));
  data.fill(0, 16, HEADER);
  return `${bytes.length}:${crc32(data).toString(16)}`;
}

function headerOf(theme) {
  const header = Uint8Array.from(atob(theme.header), (c) => c.charCodeAt(0));
  const alias = checkHeader(header);
  if (alias !== theme.alias) setAlias(header, theme.alias);
  return header;
}

export function themeSlots(theme) {
  return readSlots(headerOf(theme), theme.clips);
}

function readSlots(header, clips) {
  if (header[5] !== clips.length) throw new Error('主题灯效数量与文件头不符');
  const disabledMask = view(header).getUint32(8, true);
  const slots = clips.map((id, index) => ({ index, id, bindings: [] }));
  const pools = { 17: 0, 18: 0 };
  let at = HEADER;
  for (let i = 0; i < header[3] + header[4]; i++) {
    const event = header[at++], pool = i >= header[3];
    const binding = { event, state: states[event] ?? null, disabled: !!(disabledMask & (1 << event)) };
    let label = binding.state ? stateName(binding.state) : events[event];
    if (!label) throw new Error('主题规则包含未知事件');
    if (pool) {
      if (event !== 17 && event !== 18) throw new Error('动画池只支持拿起和摇晃');
      binding.pool = pools[event]++;
      label += `池 ${binding.pool + 1}`;
      if (!header[6]) binding.disabled = true;
    } else {
      const condition = header[at++], priority = header[at++];
      if (priority > 7) throw new Error('规则优先级应为 0 到 7');
      Object.assign(binding, { condition, priority });
      if (condition !== DEFAULT) label += event >= 21 ? ` ${condition + 1} 点` : ` 条件 ${condition}`;
    }
    binding.label = label + (binding.disabled ? '（已禁用）' : '');
    const slot = slots[header[at++]];
    if (!slot) throw new Error('主题引用了不存在的灯效');
    slot.bindings.push(binding);
  }
  for (const slot of slots) {
    slot.label = slot.bindings.map((b) => b.label).join(' / ') || `灯效 ${slot.index + 1}`;
    slot.state = slot.bindings.find((b) => b.state && !b.disabled)?.state ?? null;
  }
  return slots;
}

// 拆入状态库时保留整个动画池和所有条件分支。共用槽位要分别归入每个绑定的状态。
export function themeStateClips(theme) {
  const groups = {};
  for (const { id, bindings } of themeSlots(theme)) {
    for (const { state, disabled, pool, condition } of bindings) {
      if (!state || disabled) continue;
      const group = groups[state] ??= { pool: [], rules: [] };
      if (pool != null) group.pool[pool] = id;
      else group.rules.push({ condition, id });
    }
  }
  const clips = {};
  for (const state of PLAY_ORDER) {
    if (!groups[state]) continue;
    const { pool, rules } = groups[state];
    rules.sort((a, b) => a.condition - b.condition);
    clips[state] = [...new Set([...pool, ...rules.map((r) => r.id)])];
  }
  return clips;
}

// 组合只能表示每个投掷阶段的一段灯效。选定池序号和顶面后，缺失的阶段交给组合托盘补全。
export function themePartIndices(theme, { top = 6, pool = 0 } = {}) {
  const parts = {}, defaults = {}, pools = {};
  for (const { index, bindings } of themeSlots(theme)) {
    for (const b of bindings) {
      const state = b.state;
      if (!state || b.disabled) continue;
      if (b.pool != null) (pools[state] ??= [])[b.pool] = index;
      else if (b.condition === DEFAULT) defaults[state] = index;
      else if (state === 'result' && b.condition === top - 1) parts[state] = index;
    }
  }
  for (const [state, list] of Object.entries(pools)) parts[state] = list[pool % list.length];
  return { ...defaults, ...parts };
}
export function themeParts(theme, options) {
  const slots = themePartIndices(theme, options);
  return Object.fromEntries(Object.entries(slots).map(([state, index]) => [state, theme.clips[index]]));
}

// resolve(id) 返回原生单段字节；直接编码 parseTheme 的结果时可以省略。
export function encodeTheme(theme, resolve = (bytes) => bytes) {
  const header = headerOf(theme);
  const slots = readSlots(header, theme.clips);
  const clips = slots.map(({ id, bindings }) => {
    const bytes = resolve(id);
    if (!(bytes instanceof Uint8Array)) throw new Error('主题槽位需要原生灯效');
    decodeEffect(bytes);
    if (bindings.some((b) => b.event === PIPS)) checkPips(bytes);
    return bytes;
  });
  // 主题内的动画共用 2048 字节配额。
  const size = header.length + clips.reduce((n, c) => n + c.length, 0) + CRC;
  if (size > MAX_LIB) throw new Error(`主题共 ${size} 字节，超过 ${MAX_LIB} 字节上限`);
  const bytes = new Uint8Array(size);
  bytes.set(header);
  let at = header.length;
  for (const clip of clips) {
    bytes.set(clip, at);
    at += clip.length;
  }
  view(bytes).setUint32(at, crc32(bytes.subarray(0, at)), true);
  return bytes;
}

// 多条规则可能共用同一槽位，替换时所有引用一起生效。验证通过才返回新主题。
export function replaceThemeSlot(theme, index, id, resolve) {
  if (!Number.isInteger(index) || index < 0 || index >= theme.clips.length)
    throw new Error('主题槽位不存在');
  const next = { ...theme, clips: [...theme.clips] };
  next.clips[index] = id;
  encodeTheme(next, resolve);
  if (theme.clips[index] !== id) {
    for (const field of ['clipNames', 'clipDescriptions']) {
      if (!theme[field]) continue;
      next[field] = [...theme[field]];
      next[field][index] = '';
    }
  }
  return next;
}
