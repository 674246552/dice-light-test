// FF01/FF02 共用帧格式, 但不能共用重组器. 所有编号见 protocol/dice.proto.
export const CMD = {info: 1, indicate: 4, upload: 33, data: 34, activate: 31, play: 36, stop: 37, hello: 40};
function varint(value) {
  const out = [];
  while (value >= 128) { out.push((value & 127) | 128); value = Math.floor(value / 128); }
  return [...out, value];
}
export const uint = (field, n) => [...varint(field * 8), ...varint(n)];
export const bytes = (field, data) => [...varint(field * 8 + 2), ...varint(data.length), ...data];
export const fixed = (field, n) => [...varint(field * 8 + 5), n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];

export function request(id, cmd, body) {
  const payload = body === undefined ? [] : bytes(cmd === CMD.indicate ? 39 : cmd, body);
  return Uint8Array.of(...uint(1, id), ...uint(2, cmd), ...payload);
}

// 原型只消费非重复字段; 长度和 wire type 从设备通知读取. 负 int32 可占十字节.
export function fields(data) {
  let i = 0;
  const result = new Map();
  const bad = () => { throw new Error('无效的骰子协议数据'); };
  function read() {
    let n = 0;
    for (let k = 0; k < 10 && i < data.length; k++) {
      const b = data[i++];
      if (k === 9 && b > 1) bad();
      n += (b & 127) * 2 ** (7 * k);
      if (!(b & 128)) return n;
    }
    bad();
  }
  while (i < data.length) {
    const tag = read(), key = Math.floor(tag / 8), type = tag % 8;
    if (!key || tag > 0xffffffff) bad();
    if (type === 0) { result.set(key, read()); continue; }
    const length = type === 2 ? read() : type === 5 ? 4 : type === 1 ? 8 : bad();
    if (length > data.length - i) bad();
    if (type === 2) result.set(key, data.subarray(i, i + length));
    i += length;
  }
  return result;
}
export function number(map, field) {
  const n = map.get(field);
  if (n === undefined) return 0; // proto3 标量零值通常省略, 包括 RESULT 的一号面.
  if (typeof n !== 'number') throw new Error('骰子数值字段格式错误');
  return n;
}
export function nested(map, field) {
  const data = map.get(field);
  if (!(data instanceof Uint8Array)) throw new Error('骰子消息缺少载荷: ' + field);
  return fields(data);
}
export function split(data) {
  if (!data.length || data.length > 255) throw new Error('消息必须为 1..255 字节');
  const first = Uint8Array.of(data.length <= 133 ? 0xc0 : 0x80, data.length, ...data.subarray(0, 133));
  return data.length <= 133 ? [first] : [first, Uint8Array.of(0x41, ...data.subarray(133))];
}
export function receiver() {
  let buffer, used, next, deadline;
  function invalid() { buffer = null; throw new Error('骰子分片无效或超时'); }
  return (frame, now = performance.now()) => {
    const flags = frame[0], first = flags & 128, last = flags & 64, seq = flags & 31, header = first ? 2 : 1;
    if (frame.length <= header || frame.length > 135 || (flags & 32)) invalid();
    if (first) {
      if (seq || !frame[1]) invalid();
      buffer = new Uint8Array(frame[1]); used = 0; next = 0; deadline = now + 3000;
    }
    if (!buffer || now >= deadline || seq !== next++ || used + frame.length - header > buffer.length) invalid();
    buffer.set(frame.subarray(header), used); used += frame.length - header;
    if (!!last !== (used === buffer.length)) invalid();
    if (!last) return null;
    const complete = buffer; buffer = null; return complete;
  };
}
const states = ['idle', 'hold', 'roll', 'result', 'flight', 'impact'];
export function motion(message) {
  if (number(message, 2) !== 0) return null;
  const report = nested(message, 3), state = states[number(report, 1)];
  if (!state) return null;
  const face = number(report, 2);
  return {state, value: state === 'result' && face < 6 ? face + 1 : null,
    rolled: !!number(report, 4), durationMs: number(report, 5)};
}
