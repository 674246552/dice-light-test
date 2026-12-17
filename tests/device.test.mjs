import assert from 'node:assert/strict';
import test from 'node:test';
import { newEffect, PLAY_ORDER } from '../app/js/engine.mjs';

const turn = () => new Promise((resolve) => setImmediate(resolve));
const effect = newEffect();
class Die extends EventTarget {
  constructor(id) {
    super();
    Object.assign(this, { id, name: 'D6V3', state: 'disconnected', lightsSupported: true, log: [] });
  }
  send(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  stateTo(value) { this.state = value; this.send('state', value); }
  async reconnect() {
    this.log.push('connect'); this.stateTo('connecting');
    await turn();
    if (this.offline) { this.stateTo('disconnected'); throw new Error('离线'); }
    this.stateTo('ready'); return this;
  }
  disconnect() { this.stateTo('disconnected'); }
  async restore() { this.log.push('restore'); }
  async setLights() {
    this.log.push('install');
    await this.upload;
    if (this.fail) throw new Error('写入失败');
  }
  async play(name) { this.log.push(name); }
  async previewTheme(bytes) { this.theme = bytes; this.log.push('theme'); }
  async playThemeSample(index, top) { this.log.push([index, top]); }
  async stop() {
    if (this.theme) { this.theme = null; await this.restore(); }
    else this.log.push('stop');
  }
  async locate() { this.log.push('locate'); }
}
let instance = 0;
async function lobby(devices) {
  const d = await import('../app/js/device.mjs?test=' + ++instance);
  const selection = [...devices];
  d.Dev.supported = true;
  d.Dev.room = { request: async () => selection.shift(), authorized: async () => devices, forget() {} };
  for (const die of devices) assert.equal(await d.connect(), die);
  return d;
}

test('同名不同 ID 可同时连接，重复选择不重复监听，记忆记录不主动连接', async (t) => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k), setItem: (k, v) => store.set(k, v) };
  t.after(() => { delete globalThis.localStorage; });
  const a = new Die('a'), b = new Die('b');
  const d = await lobby([a, b, a]);
  assert.equal(d.list().length, 2);
  assert.deepEqual(a.log, ['connect']);
  const events = [];
  const off = d.Dev.on((_, id, type) => events.push([id, type]));
  a.send('motion', { state: 'hold' }); b.send('battery', { percent: 90 });
  assert.deepEqual(events, [['a', 'motion'], ['b', 'battery']]);
  off();
  d.rename('a', '红色'); d.select('b', false);
  await d.locate();
  assert.deepEqual(a.log, ['connect', 'locate']);
  assert.deepEqual(b.log, ['connect']);
  const next = await lobby([]);
  next.Dev.room.authorized = async () => [new Die('a'), new Die('unknown'), new Die('b')];
  await next.loadRemembered();
  assert.deepEqual(next.list().map((r) => [r.id, r.label, r.selected, r.state]), [
    ['a', '红色', true, 'disconnected'], ['b', 'D6V3', false, 'disconnected'],
  ]);
  await next.reconnect();
  assert.ok(next.ready('a')); assert.ok(!next.ready('b'));
  await next.forget('a'); await next.loadRemembered();
  assert.deepEqual(next.list().map((r) => r.id), ['b']);
});

test('每颗骰子独立排队和复用灯库，慢设备与写入失败不阻止其他设备播放', async () => {
  const a = new Die('a'), b = new Die('b');
  const d = await lobby([a, b]);
  let resume;
  a.upload = new Promise((resolve) => { resume = resolve; });
  a.fail = true;
  const pending = d.previewEffect(effect);
  await turn();
  assert.equal(d.ready('a'), false);
  assert.equal(d.ready('b'), true);
  assert.deepEqual(b.log, ['connect', 'install', 'preview']);
  resume();
  const result = await pending;
  assert.deepEqual(result.ok, ['b']);
  assert.equal(result.failed[0].id, 'a');
  assert.equal(d.list()[0].error, '写入失败');
  await assert.rejects(d.previewEffect(effect, 'a'), /写入失败/);
  a.fail = false;
  await Promise.all([d.previewEffect(effect), d.previewEffect(effect)]);
  assert.deepEqual(a.log.slice(-3), ['install', 'preview', 'preview']);
  assert.equal(b.log.filter((n) => n === 'install').length, 1);
  await d.restore('b');
  await d.previewEffect(effect, ['b', 'b']);
  assert.deepEqual(b.log.slice(-3), ['restore', 'install', 'preview']);
});

test('交错投掷按设备分别判定首次撞击、点数和轻放，单独停止不影响另一颗', async () => {
  const a = new Die('a'), b = new Die('b');
  const d = await lobby([a, b]);
  const steps = [];
  await d.startLink(Object.fromEntries(PLAY_ORDER.map((k) => [k, effect])), (k, id) => steps.push(id + k));
  a.send('motion', { state: 'impact' }); b.send('motion', { state: 'hold' });
  a.send('motion', { state: 'roll' }); a.send('motion', { state: 'impact' });
  b.send('motion', { state: 'result', rolled: false, value: 2 });
  a.send('motion', { state: 'result', rolled: true, value: 5 });
  await turn();
  assert.deepEqual(steps, ['aland', 'bpickup', 'b', 'aresult']);
  assert.deepEqual(a.log.slice(2), ['land', 'result']);
  assert.deepEqual(b.log.slice(2), ['pickup', 'stop']);
  await d.stopLink('a');
  a.send('motion', { state: 'flight' }); b.send('motion', { state: 'roll' });
  await turn();
  assert.equal(a.log.at(-1), 'stop'); assert.equal(b.log.at(-1), 'shake');
  await d.stopLink();
  assert.equal(d.Dev.link, null);
});

test('异常断线后仅重连该设备，清空失效的灯库与投掷状态，主动断开取消重试', async (t) => {
  const a = new Die('a'), b = new Die('b');
  const d = await lobby([a, b]);
  const retries = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { retries.push({ fn, ms }); return retries.length; });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  await d.previewEffect(effect);
  a.send('motion', { state: 'hold' }); a.disconnect();
  assert.equal(d.list()[0].motion, null);
  assert.equal(retries[0].ms, 1000);
  assert.ok(d.ready('b'));
  retries[0].fn();
  await turn(); await turn();
  await d.previewEffect(effect);
  assert.deepEqual(a.log.slice(-3), ['connect', 'install', 'preview']);
  assert.deepEqual(b.log, ['connect', 'install', 'preview', 'preview']);
  a.disconnect();
  await d.disconnect('a');
  retries[1].fn();
  await turn();
  assert.equal(a.state, 'disconnected');
  assert.equal(retries.length, 2);
});

test('单颗临时主题只替换自身联动和灯库，批量停止可恢复日常主题', async () => {
  const a = new Die('a'), b = new Die('b');
  const d = await lobby([a, b]);
  await d.startLink({ pickup: effect });
  const theme = Uint8Array.of(0xce, 0xd1, 9);
  assert.deepEqual((await d.previewTheme(theme, 'a')).ok, ['a']);
  assert.equal(a.theme, theme);
  assert.deepEqual(d.list().map((r) => [r.linked, r.previewingTheme]), [[false, true], [true, false]]);
  await d.stop();
  assert.deepEqual([a.log.at(-1), b.log.at(-1)], ['restore', 'stop']);
  assert.ok(d.list().every((r) => !r.linked && !r.previewingTheme));
  await d.startLink({ pickup: effect });
  assert.equal(a.log.filter((s) => s === 'install').length, 2);
  assert.equal(b.log.filter((s) => s === 'install').length, 1);
  d.selectAll(false);
  assert.equal(d.ready(), false);
  assert.ok(d.list().every((r) => r.linked));
  await d.stopLink();
  assert.ok(d.list().every((r) => !r.linked));
});

test('掉线时未完成的上传不会在新连接上继续播放或污染缓存', async () => {
  const a = new Die('a');
  const d = await lobby([a]);
  let resume;
  a.upload = new Promise((resolve) => { resume = resolve; });
  const pending = d.previewEffect(effect);
  await turn();
  a.disconnect();
  await d.reconnect('a');
  resume();
  await assert.rejects(pending, /断开/);
  assert.equal(a.log.at(-1), 'connect');
  await d.previewEffect(effect);
  assert.deepEqual(a.log.slice(-2), ['install', 'preview']);
});

test('离线设备连续重试三次后释放操作，允许手动重连', async (t) => {
  const a = new Die('a');
  const d = await lobby([a]);
  const retries = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { retries.push({ fn, ms }); return retries.length; });
  t.mock.method(globalThis, 'clearTimeout', () => {});
  a.offline = true;
  a.disconnect();
  for (let i = 0; i < 3; i++) { retries[i].fn(); await turn(); await turn(); }
  assert.deepEqual(retries.map((r) => r.ms), [1000, 3000, 10000]);
  assert.equal(d.list()[0].attempt, 0);
  a.offline = false;
  await d.reconnect('a');
  assert.ok(d.ready());
});

test('一次试用在全部目标启用主题并示范，单颗示例失败仍保留动作规则，内置点数无需发送播放', async () => {
  const a = new Die('a'), b = new Die('b'), c = new Die('c');
  const d = await lobby([a, b, c]);
  c.playThemeSample = async () => { throw new Error('拒绝播放'); };
  const theme = Uint8Array.of(0xce, 0xd1, 9);
  const report = await d.previewTheme(theme, undefined, { index: 0, top: 5 });
  assert.deepEqual(report.ok, ['a', 'b']);
  assert.match(report.failed[0].message, /已启用主题，示例播放失败/);
  assert.ok(d.list().every(r => r.previewingTheme && !r.busy));
  for (const die of [a, b]) assert.deepEqual(die.log.slice(-2), ['theme', [0, 5]]);
  await d.previewTheme(theme, 'a', null);
  assert.equal(a.log.at(-1), 'theme');
});

test('序列和帧动画独立播放，换灯与停止均先清理旧任务，随后可以再次试灯', async () => {
  const a = new Die('a'), b = new Die('b');
  const d = await lobby([a, b]);
  a.playFrames = async (_, signal, started) => {
    a.log.push('frames');
    started();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    a.log.push('frame-stop');
  };
  await d.previewEffect(effect, 'a');
  await d.previewPortable({ kind: 'frames', name: '帧动画' }, 'a');
  const steps = ['one', 'two'].map(id => ({ id, effect, holdMs: 60000 }));
  await d.previewPortable({ kind: 'sequence', name: '长序列', steps }, 'b');
  assert.deepEqual(d.list().map(r => [r.playing, r.busy]), [['帧动画', false], ['长序列', false]]);
  await d.previewEffect(effect, 'a');
  assert.deepEqual(a.log.slice(-5), ['restore', 'frames', 'frame-stop', 'install', 'preview']);
  assert.equal(b.log.at(-1), 'one');
  await d.stop('b');
  assert.equal(b.log.at(-1), 'stop');
  assert.equal(b.log.filter(item => item === 'stop').length, 1);
  assert.ok(!b.log.includes('two'));
  assert.ok(d.list().every(r => !r.transferring && !r.busy));
  await d.previewEffect(effect, 'b');
  assert.equal(b.log.at(-1), 'preview');
});

test('帧动画首帧前可以取消，掉线重连后旧任务不会再播放', async () => {
  const a = new Die('a');
  const d = await lobby([a]);
  a.playFrames = async (_, signal) => new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  const pending = assert.rejects(d.previewPortable({ kind: 'frames', name: '等待首帧' }, 'a'), /取消/);
  await turn();
  assert.equal(d.list()[0].busy, true);
  await d.stop('a');
  await pending;
  assert.equal(d.list()[0].error, '');
  const steps = ['one', 'two'].map(id => ({ id, effect, holdMs: 60000 }));
  await d.previewPortable({ kind: 'sequence', name: '长序列', steps }, 'a');
  a.disconnect();
  await d.reconnect('a');
  await d.previewEffect(effect, 'a');
  assert.deepEqual(a.log.slice(-4), ['one', 'connect', 'install', 'preview']);
  assert.equal(d.list()[0].playing, '');
});
