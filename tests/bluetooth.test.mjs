import test from 'node:test';
import assert from 'node:assert/strict';
import { DiceRoom } from '../app/lib/dice-web-bluetooth/dice.mjs';
import { newEffect, compileEffect } from '../app/js/engine.mjs';
import { themeFromParts } from '../app/js/theme.mjs';
import { CMD, fields, number, nested, bytes, uint, fixed, split, receiver, batteryNotification } from '../app/lib/dice-web-bluetooth/wire.mjs';

const string = (key, value) => bytes(key, new TextEncoder().encode(value));
const dock = (pct, age) => [
  ...bytes(4, [...uint(1, 1), ...uint(3, age + 1)]),
  ...bytes(5, [...uint(1, pct), ...uint(2, age)]),
];

class Channel extends EventTarget {
  async startNotifications() {}
  notify(payload) {
    for (const frame of split(Uint8Array.from(payload))) {
      this.value = new DataView(frame.buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }
}

// 每颗模拟骰子各持有两条独立特征，写回调可以在写操作结束前发出 FF01 应答。
function device(id, model = 'D6V3') {
  const tx = new Channel(), rx = new Channel(), read = receiver();
  const die = Object.assign(new EventTarget(), {
    id, model, name: '同名骰子', tx, rx, requests: [], version: [0, 3, 22, 1], count: 28, connections: 0,
    gatt: {
      async connect() { die.connections++; return this; },
      disconnect() { die.dispatchEvent(new Event('gattserverdisconnected')); },
      async getPrimaryService(uuid) { assert.equal(uuid, 0xff00); return this; },
      async getCharacteristic(uuid) { return uuid === 0xff01 ? tx : rx; },
    },
  });
  tx.writeValueWithoutResponse = async (frame) => {
    const data = read(frame);
    if (!data) return;
    const msg = fields(data), cmd = number(msg, 2);
    die.requests.push(msg);
    if (die.block === cmd) return;
    const status = cmd === CMD.hello ? die.helloStatus || 0 : 0;
    const reply = [...uint(1, number(msg, 1)), ...uint(2, cmd), ...uint(3, status)];
    if (cmd === CMD.hello) {
      assert.deepEqual([...data], [8, 1, 16, 40, 194, 2, 4, 8, 1, 16, 2]);
      reply.push(...bytes(40, [...uint(1, 1), ...uint(2, die.role ?? 2), ...bytes(3, dock(90, 100)), ...uint(4, 9)]));
    } else if (cmd === CMD.info) {
      reply.push(...bytes(4, [...string(1, die.name), ...string(2, die.model), ...uint(3, 3), ...uint(5, die.count),
        ...bytes(6, die.version.flatMap((n, i) => uint(i + 1, n)))]));
    } else if (cmd === CMD.list) {
      assert.ok(msg.has(CMD.list));
      const ram = die.image ? [...uint(2, die.image.kind), ...uint(3, 2), ...bytes(4, die.image.name),
        ...uint(5, die.image.size), ...fixed(6, die.image.crc)] : [];
      reply.push(...bytes(cmd, [...uint(1, die.active || 0), ...[0, 1, 2, 3, 4].flatMap(i => bytes(3, uint(1, i))),
        ...bytes(3, [...uint(1, 0xfd), ...ram])]));
    } else if (cmd === CMD.upload) {
      const upload = nested(msg, cmd);
      die.image = {kind: number(upload, 1), name: upload.get(2), size: number(upload, 3), crc: number(upload, 4)};
      if (die.badCrc) die.image.crc ^= 1;
      die.active = 0;
      reply.push(...bytes(cmd, uint(1, 7)));
    } else if (cmd === CMD.activate) {
      const target = nested(msg, cmd);
      if (number(target, 1) === 0xfc) die.active = 0;
      else {
        assert.equal(number(target, 1), 0xfd);
        assert.equal(number(target, 2), die.image.crc);
        assert.equal(number(target, 3), die.image.kind === 2 ? 1 : 0);
        die.active = 0xfd;
      }
    } else if (cmd === CMD.data) {
      const part = nested(msg, cmd);
      reply.push(...bytes(cmd, uint(1, number(part, 2) + part.get(3).length)));
    }
    tx.notify(reply);
  };
  return die;
}

function roomFor(t, ...devices) {
  const bluetooth = {
    async getDevices() { return devices; },
    async requestDevice(options) {
      assert.ok(options.filters.some(f => f.namePrefix === 'D6V4'));
      return devices[0];
    },
  };
  for (const [name, value] of Object.entries({ navigator: { bluetooth }, isSecureContext: true })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  return new DiceRoom();
}

test('已授权同名设备按 ID 区分，握手、电量、动作、灯库及断线互相隔离', async t => {
  const a = device('a'), b = device('b', 'D6V4');
  b.version = [0, 4, 0, 13];
  b.tx.properties = { writeWithoutResponse: false };
  b.tx.writeValueWithResponse = b.tx.writeValueWithoutResponse;
  delete b.tx.writeValueWithoutResponse;
  const room = roomFor(t, a, b);
  const [first, second] = await room.authorized();
  assert.equal(first.state, 'disconnected');
  assert.equal(await room.request(), first);
  const [die] = await Promise.all([room.choose(), second.reconnect(), first.reconnect()]);
  assert.equal(die, first);
  assert.equal(a.connections, 1);
  assert.equal(room.dice.length, 2);
  assert.equal(first.model, 'D6V3');
  assert.equal(second.model, 'D6V4');
  assert.equal(second.firmwareVersion, '0.4.0+13');
  assert.equal(second.configVersion, 9);
  assert.equal(second.lightsSupported, true);
  assert.equal(first.battery.percent, 90);
  const events = [];
  first.addEventListener('battery', ev => events.push(ev.detail.percent));
  second.addEventListener('motion', ev => events.push(ev.detail.value));
  a.rx.notify([...uint(2, 1), ...bytes(4, [...uint(1, 3700), ...uint(5, 30)])]);
  b.rx.notify(bytes(3, [...uint(1, 3), ...uint(4, 1)]));
  assert.deepEqual(events, [30, 1]);
  assert.equal(second.battery.percent, 90);
  assert.equal(first.battery.charging, false);
  await Promise.all([first.setLights({ a: new Uint8Array(240) }), second.setLights()]);
  await Promise.all([first.play('a'), second.play('rolling')]);
  await assert.rejects(first.play('rolling'), /setLights/);
  await first.restore();
  await assert.rejects(first.play('a'), /setLights/);
  room.forget('a');
  a.rx.notify([...uint(2, 4), ...bytes(7, dock(65, 0))]);
  assert.deepEqual(events, [30, 1]);
  assert.equal(first.battery, null);
  assert.deepEqual(room.dice, [second]);
  await second.play('result');
  await second.locate();
  assert.equal(number(nested(b.requests.at(-1), 39), 1), 1);
  await second.stop();
  second.disconnect();
});

test('明确不支持 HELLO 或固件过旧时可查看信息，握手失败或型号不符时断开', async t => {
  const a = device('a', 'D6');
  const room = roomFor(t, a);
  a.helloStatus = 6;
  const die = await room.choose();
  assert.equal(die.model, 'D6V3');
  assert.equal(die.lightsSupported, false);
  await assert.rejects(die.setLights(), /V9/);
  die.disconnect();
  a.helloStatus = 4;
  await assert.rejects(die.reconnect(), /设备忙/);
  a.helloStatus = 0;
  a.role = 1;
  await assert.rejects(die.reconnect(), /PHONE/);
  a.role = 2;
  a.count = 21;
  await assert.rejects(die.reconnect(), /28 灯/);
  a.count = 28;
  a.version = [0, 3, 22, 0];
  await die.reconnect();
  assert.equal(die.lightsSupported, false);
  a.version = [0, 3, 22, 1];
  await die.refreshInfo();
  assert.equal(die.lightsSupported, true);
  die.disconnect();
});

test('取消正在建立的 GATT 和在途请求，旧连接迟到不会打断新连接', async t => {
  const a = device('a');
  const die = await roomFor(t, a).request();
  const connect = a.gatt.connect;
  let resume;
  a.gatt.connect = () => new Promise(resolve => { resume = resolve; });
  const old = die.reconnect();
  die.disconnect();
  await assert.rejects(old, /断开/);
  a.gatt.connect = connect;
  await die.reconnect();
  resume(a.gatt);
  await die.identify();
  assert.equal(number(nested(a.requests.at(-1), 39), 1), 2);
  a.block = CMD.indicate;
  const pending = die.identify(), next = die.identify();
  await new Promise(resolve => setImmediate(resolve));
  die.disconnect();
  await Promise.all([assert.rejects(pending, /断开/), assert.rejects(next, /断开/)]);
  assert.equal(die.state, 'disconnected');
});

test('DOCK 和 POWER 按采样时间解码，不把无效值显示为真实电量', () => {
  const data = fields(Uint8Array.of(...uint(2, 4), ...bytes(7, dock(0, 100))));
  assert.deepEqual(batteryNotification(data, 500), { percent: 0, sampledAt: 400, charging: true, chargeSampledAt: 399 });
  const power = fields(Uint8Array.of(...uint(2, 1), ...bytes(4, [...uint(1, 3500), ...uint(5, 101)])));
  assert.equal(batteryNotification(power).percent, null);
});

test('批量重连最多五颗同时发起 GATT，取消排队和连接时不会阻塞其他设备', async t => {
  const devices = Array.from({ length: 7 }, (_, i) => device(String(i)));
  const room = roomFor(t, ...devices);
  const dice = await room.authorized();
  const started = [];
  for (const d of devices) {
    d.gatt.connect = () => new Promise(resolve => {
      started.push(d.id);
      d.finish = () => resolve(d.gatt);
    });
  }
  const jobs = Promise.allSettled(dice.map(d => d.reconnect()));
  assert.deepEqual(started, ['0', '1', '2', '3', '4']);
  dice[5].disconnect();
  dice[0].disconnect();
  assert.deepEqual(started, ['0', '1', '2', '3', '4', '6']);
  devices.forEach(d => d.finish?.());
  const results = await jobs;
  assert.deepEqual(results.map(r => r.status),
    ['rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'fulfilled']);
  dice.forEach(d => d.disconnect());
});

test('主题在 RAM 临时启用并响应动作，灯库屏蔽动作，恢复操作不写入持久槽', async t => {
  const a = device('a'), die = await roomFor(t, a).choose();
  const data = Buffer.from('ztEJAAAAAAAAAAEA/gBAADMuMTQAAAAAAAAAAAAAAAD22kmF', 'base64');
  const invalid = Buffer.from(data);
  invalid[16] ^= 1;
  await assert.rejects(die.previewTheme(invalid), /CRC/);
  assert.equal(a.image, undefined);
  await die.setLights();
  await die.previewTheme(data);
  assert.equal(a.image.kind, 1);
  assert.equal(a.image.crc, data.readUInt32LE(data.length - 4));
  assert.equal(a.active, 0xfd);
  await assert.rejects(die.play('rolling'), /setLights/);
  await die.stop();
  assert.equal(a.active, 0);
  const calls = () => a.requests.map(request => number(request, 2));
  const uploads = () => calls().filter(cmd => cmd === CMD.upload).length;
  assert.equal(uploads(), 2);
  await die.previewTheme(data);
  assert.equal(uploads(), 2);
  await die.restore();
  assert.equal(a.active, 0);
  assert.ok(!calls().includes(35));
  a.active = 0xfd;
  await assert.rejects(die.previewTheme(data), /其他应用/);
  a.active = 0;
  a.image = null;
  a.badCrc = true;
  await assert.rejects(die.previewTheme(data), /上传校验/);
  assert.equal(a.active, 0);
  die.disconnect();
});

test('一颗骰子的应答超时不会影响其他连接', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const a = device('a'), b = device('b');
  const [first, second] = await roomFor(t, a, b).authorized();
  await Promise.all([first.reconnect(), second.reconnect()]);
  a.block = CMD.indicate;
  const failed = assert.rejects(first.identify(), /超时/);
  await second.identify();
  t.mock.timers.tick(5000);
  await failed;
  assert.equal(first.state, 'disconnected');
  await second.identify();
  assert.equal(second.state, 'ready');
  second.disconnect();
});

test('主题在指定顶面立即示范一次，定时停止只结束示例，切换灯效后旧定时器失效', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = device('sample'), die = await roomFor(t, a).choose();
  const effect = newEffect('pickup', { loops: 0 });
  const data = themeFromParts({ pickup: effect }, 'test');
  const lastCmd = () => number(a.requests.at(-1), 2);
  await die.previewTheme(data);
  await assert.rejects(die.playThemeSample(1, 4), /槽位/);
  await die.playThemeSample(0, 4);
  assert.equal(lastCmd(), CMD.play);
  const payload = nested(a.requests.at(-1), CMD.play);
  assert.deepEqual([1, 2, 3, 4].map(key => number(payload, key)), [0, 1, 0, 3]);
  t.mock.timers.tick(1500);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lastCmd(), CMD.stop);
  assert.equal(a.image.kind, 1);
  assert.equal(a.active, 0xfd);

  await die.playThemeSample(0, 6);
  const clip = compileEffect(effect);
  await die.setLights({ preview: clip });
  await die.play('preview');
  assert.equal(number(nested(a.requests.at(-1), CMD.play), 2), 255);
  assert.equal(clip[0], 0);
  t.mock.timers.tick(1600);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lastCmd(), CMD.play);
  assert.equal(a.requests.some(msg => number(msg, 2) === 35), false);
  die.disconnect();
});
