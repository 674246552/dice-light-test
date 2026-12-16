import {CMD, uint, bytes, fixed, request, split, receiver, fields, number, nested, motion} from './wire.mjs';
import {buildScene, defaultLights, sceneName} from './lights.mjs';
export {defaultLights};

const text = new TextDecoder();
const disconnected = () => new Error('骰子已断开, 请重新连接');
const emit = (owner, name, detail) => owner.dispatchEvent(new CustomEvent(name, {detail}));
const statusNames = {1: '设备执行失败', 3: '参数不被接受', 4: '设备忙', 5: '设备超时', 6: '固件不支持', 7: '设备不可用'};

// 一条物理连接拥有自己的序号、应答槽、分片缓冲和业务队列. 重连会创建全新的 Session.
class Session {
  constructor(owner) {
    this.owner = owner;
    this.listeners = new AbortController();
    this.queue = Promise.resolve();
    this.seq = 0;
    this.indices = null;
  }
  check() { if (this.owner.session !== this) throw disconnected(); }
  run(fn) {
    const work = this.queue.then(() => { this.check(); return fn(); });
    this.queue = work.catch(() => {});
    return work;
  }
  async open() {
    const device = this.owner.device;
    device.addEventListener('gattserverdisconnected', () => this.owner.lost(this), {signal: this.listeners.signal});
    const server = await device.gatt.connect();
    this.check();
    const service = await server.getPrimaryService(0xff00);
    for (const uuid of [0xff01, 0xff02]) {
      this.check();
      const ch = await service.getCharacteristic(uuid);
      this.check();
      const receive = receiver();
      if (uuid === 0xff01) this.tx = ch;
      ch.addEventListener('characteristicvaluechanged', () => {
        try {
          const v = ch.value, data = receive(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
          if (!data) return;
          const msg = fields(data);
          if (uuid === 0xff01) {
            const p = this.pending;
            if (p && p.id === number(msg, 1) && p.cmd === number(msg, 2)) p.resolve(msg);
          } else if (this.owner.state === 'ready') {
            const event = motion(msg);
            if (event) emit(this.owner, 'motion', event);
          }
        } catch (error) { emit(this.owner, 'error', error); }
      }, {signal: this.listeners.signal});
      await ch.startNotifications();
    }
    const hello = nested(await this.send(CMD.hello, [...uint(1, 1), ...uint(2, 2)]), 40);
    if (number(hello, 1) !== 1 || number(hello, 2) !== 2) throw new Error('骰子未确认 PHONE v1 握手');
    this.configVersion = number(hello, 4);
    // Windows USB 接收器可能丢失特定长度的 Notify; 旧固件明确表示不支持时只跳过此优化.
    try { await this.send(100); } catch (error) { if (error.status !== 6) throw error; }
    const info = nested(await this.send(CMD.info), 4);
    this.model = text.decode(info.get(2));
    if (this.model !== 'D6V3' || number(info, 5) !== 28) throw new Error('此原型适用于 28 灯 D6V3, 当前型号: ' + this.model);
    this.name = text.decode(info.get(1)) || device.name || this.model;
  }
  async send(cmd, body) {
    this.check();
    const id = this.seq = this.seq % 127 + 1;
    const frames = split(request(id, cmd, body));
    let resolve, reject;
    const reply = new Promise(ok => { resolve = ok; });
    const cancelled = new Promise((_, fail) => { reject = fail; });
    this.pending = {id, cmd, resolve, reject};
    const timer = setTimeout(() => {
      reject(new Error('骰子应答超时, 命令 ' + cmd + '; 请唤醒并重新连接'));
      this.owner.disconnect();
    }, 5000);
    try {
      // 先登记 pending 再写; FF01 Notify 可以先于浏览器写 Promise 到达.
      const write = async () => {
        for (const frame of frames) { this.check(); await this.tx.writeValueWithoutResponse(frame); }
      };
      const [msg] = await Promise.race([Promise.all([reply, write()]), cancelled]);
      this.check();
      const status = number(msg, 3);
      if (status) throw Object.assign(new Error((statusNames[status] || '设备错误') + ' (cmd=' + cmd + ', status=' + status + ')'), {status});
      return msg;
    } finally { clearTimeout(timer); this.pending = null; }
  }
}

class Die extends EventTarget {
  constructor(device) {
    super(); this.device = device; this.id = device.id; this.name = device.name || 'D6';
    this.state = 'disconnected'; this.session = null; this.opening = null;
  }
  setState(state) { this.state = state; emit(this, 'state', state); }
  lost(s) {
    if (this.session !== s) return;
    this.session = null;
    s.listeners.abort(); s.pending?.reject(disconnected());
    this.setState('disconnected');
  }
  disconnect() {
    const s = this.session;
    if (s) { this.device.gatt.disconnect(); this.lost(s); }
  }
  // 在当前页面重连已选设备, 不再次弹出选择器. 断线期间的事件不回放.
  async reconnect() {
    if (this.opening) return this.opening;
    if (this.state === 'ready') return this;
    const s = this.session = new Session(this);
    this.setState('connecting');
    this.opening = (async () => {
      try {
        await s.open(); s.check(); this.name = s.name;
        this.setState('ready'); return this;
      } catch (error) {
        // 原生 connect 可能在手动取消后才完成; 本次 setup 收尾后才允许再次连接.
        this.device.gatt.disconnect(); this.lost(s); throw error;
      } finally { this.opening = null; }
    })();
    return this.opening;
  }
  withSession(fn) {
    const s = this.session;
    if (this.state !== 'ready') return Promise.reject(disconnected());
    return s.run(() => fn(s));
  }
  identify() { return this.withSession(s => s.send(CMD.indicate, uint(1, 2)).then(() => {})); }

  // 只覆盖共享 RAM. 成功激活后接管运动灯效, 不改变运动上报或持久主题.
  async setLights(lights = defaultLights) {
    const {data, crc, indices} = buildScene(lights);
    await this.withSession(async s => {
      if (s.configVersion !== 9) throw new Error('灯效需要支持 V9 配置的固件');
      const ack = await s.send(CMD.upload, [...uint(1, 2), ...bytes(2, sceneName), ...uint(3, data.length), ...fixed(4, crc)]);
      s.indices = null; // 新 UPLOAD 成功才替换活动 RAM 库, 已确认拒绝则不影响此前库.
      const uploadId = number(nested(ack, 33), 1);
      if (!uploadId) throw new Error('骰子没有分配上传编号');
      for (let pos = 0; pos < data.length; pos += 224) {
        const block = data.subarray(pos, pos + 224);
        const reply = await s.send(CMD.data, [...uint(1, uploadId), ...uint(2, pos), ...bytes(3, block)]);
        if (number(nested(reply, 34), 1) !== pos + block.length) throw new Error('灯库接收位置不匹配, 请重新设置灯效');
      }
      await s.send(CMD.activate, [...uint(1, 0xfd), ...fixed(2, crc), ...uint(3, 1)]);
      s.indices = indices;
    });
  }
  play(name) {
    return this.withSession(async s => {
      if (!s.indices?.has(name)) throw new Error('请先用 setLights 安装灯效: ' + name);
      await s.send(CMD.play, uint(1, s.indices.get(name)));
    });
  }
  stop() { return this.withSession(async s => { if (s.indices) await s.send(CMD.stop); }); }
  restore() {
    return this.withSession(async s => {
      if (s.indices) { await s.send(CMD.activate, uint(1, 0xfc)); s.indices = null; }
    });
  }
}
/** 每个 HTML 原型共用一个大厅. 每次用户点击添加一颗, 同一设备返回同一对象. */
export class DiceRoom {
  #dice = new Map();
  get dice() { return [...this.#dice.values()]; }
  async choose() {
    if (!globalThis.isSecureContext || !navigator.bluetooth) throw new Error('请在桌面 Chrome 的 localhost 或 HTTPS 页面打开');
    const device = await navigator.bluetooth.requestDevice({filters: [{services: [0xff00]}, {namePrefix: 'D6V3'}], optionalServices: [0xff00]});
    let die = this.#dice.get(device.id);
    if (!die) { die = new Die(device); this.#dice.set(device.id, die); }
    return die.reconnect();
  }
}
