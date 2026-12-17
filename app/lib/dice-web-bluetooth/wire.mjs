// FF01/FF02 共用帧格式, 但不能共用重组器. 所有编号见 protocol/dice.proto.
export const CMD = {info: 1, indicate: 4, frameCtrl: 27, frameData: 28, frameStatus: 29,
  list: 30, activate: 31, upload: 33, data: 34, play: 36, stop: 37, hello: 40, usbCompat: 100};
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

// repeated 指定需要收集多次的嵌套消息字段。负 int32 可占十字节。
export function fields(data, repeated = 0) {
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
    if (type === 2) {
      const value = data.subarray(i, i + length);
      if (key === repeated) {
        if (!result.has(key)) result.set(key, []);
        result.get(key).push(value);
      } else result.set(key, value);
    }
    if (type === 5) result.set(key, new DataView(data.buffer, data.byteOffset + i, length).getUint32(0, true));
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

// 三种帧动画命令都在应答字段 27 返回当前会话快照。
export function frameStatus(message) {
  const data = nested(message, CMD.frameCtrl);
  const get = key => number(data, key);
  return {sessionId: get(1), state: get(3), reason: get(4), nextRxSeq: get(6),
    bufferedFrames: get(8), freeFrames: get(9), pixelCount: get(17), frameBytes: get(18),
    maxFps: get(19), streamCapacity: get(20), clipCapacity: get(21), maxInflight: get(22),
    framesPresented: get(24)};
}

export function frameControl(action, sessionId, options = {}) {
  const {mode, fps, pixelCount, format, prebufferMs, totalFrames, repeatCount, crc, finalSeq} = options;
  // 此处 CRC 字段为 uint32 变长编码。
  return [action, sessionId, mode, fps, pixelCount, format, prebufferMs, totalFrames, repeatCount, crc, finalSeq]
    .flatMap((value, i) => uint(i + 1, value ?? 0));
}

// 大厅的 PHONE HELLO 携带一次电量快照。FF02 后续同时支持 POWER 和 DOCK 通知。
const percent = (n) => n >= 0 && n <= 100 ? n : null;
function dockBattery(state, now) {
  const battery = state.has(5) && nested(state, 5);
  const charge = state.has(4) && nested(state, 4);
  return {
    percent: battery ? percent(number(battery, 1)) : null,
    charging: charge ? number(charge, 1) === 1 : null,
    sampledAt: now - (battery ? number(battery, 2) : 0),
    chargeSampledAt: now - (charge ? number(charge, 3) : 0),
  };
}
export function helloInfo(message, now = Date.now()) {
  const hello = nested(message, 40);
  if (number(hello, 1) !== 1 || number(hello, 2) !== 2) throw new Error('骰子未确认 PHONE v1 握手');
  return {configVersion: number(hello, 4), battery: hello.has(3) ? dockBattery(nested(hello, 3), now) : null};
}
export function batteryNotification(message, now = Date.now()) {
  const cmd = number(message, 2);
  if (cmd === 4 && message.has(7)) return dockBattery(nested(message, 7), now);
  if (cmd !== 1 || !message.has(4)) return null;
  const power = nested(message, 4);
  return {percent: number(power, 1) > 0 ? percent(number(power, 5)) : null,
    charging: !!number(power, 6), sampledAt: now, chargeSampledAt: now};
}

// Web Bluetooth 不提供原生扫描时的厂家广播，型号以 DEVICE_INFO 为准。
const text = new TextDecoder();
export function deviceInfo(message) {
  const info = nested(message, 4);
  const revision = number(info, 3), ledCount = number(info, 5);
  let model = text.decode(info.get(2)).trim().toUpperCase();
  if (model === 'D6' && revision === 3) model = 'D6V3';
  if (!['D6V3', 'D6V4'].includes(model) || ledCount !== 28)
    throw new Error('仅支持 28 灯 D6V3 或 D6V4，当前设备为 ' + (model || '未知型号') + '（' + ledCount + ' 灯）');
  let firmwareVersion = '', compatible = false;
  if (info.has(6)) {
    const version = nested(info, 6);
    const [major, minor, patch, build] = [1, 2, 3, 4].map(k => number(version, k));
    firmwareVersion = `${major}.${minor}.${patch}+${build}`;
    compatible = major > 0 || minor > 3 || (minor === 3 && (patch > 22 || (patch === 22 && build >= 1)));
  }
  return {name: text.decode(info.get(1)).trim(), model, revision, ledCount, firmwareVersion, compatible};
}

export function ramStatus(message) {
  const payload = message.get(CMD.list);
  if (!(payload instanceof Uint8Array)) throw new Error('缺少配置列表');
  const list = fields(payload, 3);
  const configs = list.get(3);
  if (!Array.isArray(configs)) throw new Error('无效配置列表');
  const ram = configs.map(data => fields(data)).find(slot => number(slot, 1) === 0xfd);
  if (!ram) throw new Error('设备未报告 RAM 配置槽');
  return {active: number(list, 1), kind: number(ram, 2), present: number(ram, 3) === 2,
    name: text.decode(ram.get(4)), size: number(ram, 5), crc: number(ram, 6)};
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
  if (number(message, 2) !== 0 || !message.has(3)) return null;
  const report = nested(message, 3), state = states[number(report, 1)];
  if (!state) return null;
  const face = number(report, 2);
  return {state, value: state === 'result' && face < 6 ? face + 1 : null,
    rolled: !!number(report, 4), durationMs: number(report, 5)};
}
