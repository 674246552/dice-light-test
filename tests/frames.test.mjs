import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DiceRoom } from '../app/lib/dice-web-bluetooth/dice.mjs';
import { transferFrames } from '../app/lib/dice-web-bluetooth/frames.mjs';
import { bytes, fields, nested, number, receiver, split, uint } from '../app/lib/dice-web-bluetooth/wire.mjs';

const CTRL = 27, DATA = 28, STATUS = 29;
const asset = {pixelCount: 28, fps: 20, frameCount: 2, loop: false, frames: Uint8Array.from({length: 168}, (_, i) => i)};
const state = (id = 0, phase = 0, next = 0, shown = 0, free = 60, buffered = 0) => Uint8Array.from([
  ...uint(1, id), ...uint(3, phase), ...uint(6, next), ...uint(8, buffered), ...uint(9, free),
  ...uint(17, 28), ...uint(18, 84), ...uint(19, 30), ...uint(20, 60), ...uint(21, 195), ...uint(22, 1),
  ...uint(24, shown),
]);
const reply = (...args) => new Map([[27, state(...args)]]);
const decode = payload => fields(Uint8Array.from(payload));

test('每个帧动画均可按设备容量与文件选项传输一轮，帧序和 28 灯 RGB 字节一致', async () => {
  const {animations, stats} = JSON.parse(readFileSync(new URL('../app/catalog/index.json', import.meta.url)));
  const entries = animations.filter(a => a.kind === 'frames');
  assert.equal(entries.length, stats.frames.total);
  for (const a of entries) {
    const frames = Buffer.from(a.frames, 'base64');
    let id, started = 0, next = 0;
    const clip = a.playbackMode !== 'stream' && a.frameCount <= 195;
    const send = async (cmd, payload) => {
      const p = decode(payload);
      if (cmd === STATUS) { assert.equal(number(p, 1), 0); return reply(); }
      if (cmd === CTRL) {
        if (number(p, 1) === 1) {
          id = number(p, 2);
          assert.ok(id);
          assert.equal(number(p, 3), clip ? 2 : 1);
          assert.equal(number(p, 4), a.fps);
          assert.equal(number(p, 5), 28);
          assert.equal(number(p, 6), 1);
          assert.equal(number(p, 7), clip ? 0 : a.prebufferMs ?? 1000);
          assert.equal(number(p, 8), clip ? a.frameCount : 0);
          assert.equal(number(p, 9), clip ? 1 : 0);
          return reply(id, clip ? 2 : 1);
        }
        assert.equal(number(p, 1), 2);
        assert.ok(!clip);
        assert.equal(number(p, 11), a.frameCount);
        return reply(id, 7, next, next);
      }
      assert.equal(cmd, DATA);
      assert.equal(number(p, 1), id);
      assert.equal(number(p, 2), next);
      const packet = p.get(3);
      assert.ok([84, 168].includes(packet.length));
      assert.ok(frames.subarray(next * 84, next * 84 + packet.length).equals(packet));
      next += packet.length / 84;
      return reply(id, clip ? (next === a.frameCount ? 7 : 2) : 4, next, clip && next < a.frameCount ? 0 : next);
    };
    await transferFrames(send, {...a, frames, repeatCount: 1}, undefined, () => started++);
    assert.equal(next, a.frameCount);
    assert.equal(started, 1);
  }
});

test('流式播放尊重可写帧数、重复边界和设备时钟，END 后等待播放结束', async () => {
  let id, started = 0, ended = 0;
  const sent = [], first = [];
  const send = async (cmd, payload) => {
    const p = decode(payload);
    if (cmd === STATUS) {
      if (!id) return reply();
      assert.equal(number(p, 1), id);
      return ended ? reply(id, 7, 4, 4) : reply(id, 4, 1, 1, 2);
    }
    if (cmd === CTRL && number(p, 1) === 1) {
      id = number(p, 2);
      return reply(id, 1, 0, 0, 1);
    }
    if (cmd === CTRL) {
      assert.equal(number(p, 1), 2);
      assert.equal(number(p, 11), 4);
      ended++;
      return reply(id, 6, 4, 3);
    }
    first.push(number(p, 2));
    sent.push(...p.get(3));
    const next = sent.length / 84;
    return reply(id, 4, next, next - 1, 60, next === 1 ? 30 : 0);
  };
  await transferFrames(send, {...asset, playbackMode: 'stream', repeatCount: 2}, undefined, () => started++);
  assert.deepEqual(first, [0, 1, 3]);
  assert.deepEqual(sent, [...asset.frames, ...asset.frames]);
  assert.equal(started, 1);
  assert.equal(ended, 1);
});

test('主动中止先等待在途命令，跳过超时重试，最后只停止自己的会话', async () => {
  const controller = new AbortController();
  const calls = [];
  let id;
  const send = async (cmd, payload) => {
    calls.push(cmd);
    const p = decode(payload);
    if (cmd === STATUS) return reply(27);
    if (cmd === CTRL && number(p, 1) === 1) {
      assert.equal(number(p, 9), 0);
      id = number(p, 2);
      assert.notEqual(id, 27);
      return reply(id, 2);
    }
    if (cmd === DATA) {
      controller.abort();
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(calls, [STATUS, CTRL, DATA]);
      throw Object.assign(new Error('超时'), {frameTimeout: true});
    }
    assert.equal(number(p, 1), 3);
    assert.equal(number(p, 2), id);
    throw Object.assign(new Error('设备已结束会话'), {status: 7});
  };
  await transferFrames(send, {...asset, loop: true}, controller.signal, () => assert.fail('未显示首帧'));
  await transferFrames(send, asset, controller.signal);
  assert.deepEqual(calls, [STATUS, CTRL, DATA, CTRL]);
});

test('校验参数与能力，帧数应答错误会发送 STOP 并报告故障', async () => {
  const send = async () => reply();
  await assert.rejects(transferFrames(send, {...asset, pixelCount: 21}), /28 灯/);
  await assert.rejects(transferFrames(send, {...asset, fps: 31}), /帧率/);
  await assert.rejects(transferFrames(send, {...asset, playbackMode: 'clip', frameCount: 196,
    frames: new Uint8Array(196 * 84)}), /容量/);
  await assert.rejects(transferFrames(async () => { throw Object.assign(new Error(), {status: 6}); }, asset), /固件/);
  let id, stopped;
  await assert.rejects(transferFrames(async (cmd, payload) => {
    const p = decode(payload);
    if (cmd === STATUS) return reply();
    if (cmd === DATA) return reply(id, 3, 1);
    if (number(p, 1) === 3) stopped = number(p, 2);
    else id = number(p, 2);
    return reply(id, 2);
  }, asset), /接收位置/);
  assert.equal(stopped, id);
});

// 只向内存中的 GATT 特征写入，真实设备无需参与。
test('Die.playFrames 通过 FF01 分片传输，超时重试复用数据，播放期间独占当前设备队列', async t => {
  class Channel extends EventTarget { async startNotifications() {} }
  const tx = new Channel(), rx = new Channel(), receive = receiver();
  const device = Object.assign(new EventTarget(), {id: 'mock', name: 'D6V3', gatt: {
    async connect() { return this; }, disconnect() {},
    async getPrimaryService() { return this; },
    async getCharacteristic(id) { return id === 0xff01 ? tx : rx; },
  }});
  const commands = [];
  let id, lost, ready;
  const lostReply = new Promise(resolve => { ready = resolve; });
  tx.writeValueWithoutResponse = async frame => {
    const packet = receive(frame);
    if (!packet) return;
    const msg = fields(packet), cmd = number(msg, 2);
    commands.push(cmd);
    const response = [...uint(1, number(msg, 1)), ...uint(2, cmd)];
    if (cmd === 40) response.push(...bytes(40, [...uint(1, 1), ...uint(2, 2), ...uint(4, 9)]));
    if (cmd === 1) response.push(...bytes(4, [...bytes(2, new TextEncoder().encode('D6V3')), ...uint(5, 28)]));
    if (cmd === STATUS) response.push(...bytes(27, state()));
    if (cmd === CTRL) {
      const p = nested(msg, cmd);
      id = number(p, 2);
      assert.equal(number(p, 10), 0x9f70757e);
      response.push(...bytes(27, state(id, 2)));
    }
    if (cmd === DATA) {
      if (!lost) { lost = msg.get(cmd); ready(); return; }
      assert.deepEqual(msg.get(cmd), lost);
      response.push(...bytes(27, state(id, 7, 2, 2)));
    }
    for (const fragment of split(Uint8Array.from(response))) {
      tx.value = new DataView(fragment.buffer);
      tx.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  };
  const bluetooth = {requestDevice: async () => device};
  for (const [key, value] of Object.entries({navigator: {bluetooth}, isSecureContext: true})) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {value, configurable: true});
    t.after(() => before ? Object.defineProperty(globalThis, key, before) : delete globalThis[key]);
  }
  const die = await new DiceRoom().choose();
  t.after(() => die.disconnect());
  commands.length = 0;
  t.mock.timers.enable({apis: ['setTimeout']});
  let started = 0;
  const playback = die.playFrames(asset, new AbortController().signal, () => started++);
  const later = die.identify();
  await lostReply;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started, 0);
  t.mock.timers.tick(800);
  await Promise.all([playback, later]);
  assert.deepEqual(commands, [STATUS, CTRL, DATA, DATA, 4]);
  assert.equal(started, 1);
});
