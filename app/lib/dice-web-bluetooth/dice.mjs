import {CMD, uint, bytes, fixed, request, split, receiver, fields, number, nested, motion,
  helloInfo, deviceInfo, batteryNotification, ramStatus} from './wire.mjs';
import {buildScene, defaultLights, sceneName} from './lights.mjs';
export {defaultLights};

const disconnected = () => new Error('骰子已断开, 请重新连接');
// 浏览器的 GATT connect 不能传 AbortSignal。迟到的旧连接不得中断已经发起的新会话。
const active = new WeakMap();
const emit = (owner, name, detail) => owner.dispatchEvent(new CustomEvent(name, {detail}));
const statusNames = {1: '设备执行失败', 3: '参数不被接受', 4: '设备忙', 5: '设备超时', 6: '固件不支持', 7: '设备不可用'};
const THEME = 1, LIBRARY = 2, RAM = 0xfd, RESTORE = 0xfc;
const matches = (slot, image) => slot.present && slot.kind === image.kind && slot.crc === image.crc &&
  slot.size === image.data.length && slot.name === image.name;

// 大厅只限制原生连接的并发数。发现服务、握手、上传和播放走每颗骰子自己的队列。
const MAX_NATIVE_CONNECTS = 5;
const connecting = new Set(), waiting = new Map();
function pump() {
  while (connecting.size < MAX_NATIVE_CONNECTS && waiting.size) {
    const [session, { resolve, reject }] = waiting.entries().next().value;
    waiting.delete(session);
    connecting.add(session);
    session.connectGatt().then(resolve, reject).finally(() => release(session));
  }
}
function release(session) {
  waiting.get(session)?.reject(disconnected());
  waiting.delete(session);
  if (connecting.delete(session)) pump();
}

// 一条物理连接拥有自己的序号、应答槽、分片缓冲和业务队列. 重连会创建全新的 Session.
class Session {
  constructor(owner) {
    this.owner = owner;
    this.listeners = new AbortController();
    this.queue = Promise.resolve();
    this.seq = 0;
    this.image = null;
  }
  check() { if (this.owner.session !== this) throw disconnected(); }
  run(fn) {
    const work = this.queue.then(() => { this.check(); return fn(); });
    this.queue = work.catch(() => {});
    return work;
  }
  async open() {
    const cancel = new Promise((_, reject) => { this.cancelOpen = reject; });
    const timer = setTimeout(() => this.cancelOpen(new Error('连接超时，请唤醒骰子后重试')), 20000);
    try {
      await Promise.race([this.setup(), cancel]);
    } finally {
      clearTimeout(timer);
      this.cancelOpen = null;
    }
  }
  async connectGatt() {
    const device = this.owner.device;
    const server = await device.gatt.connect();
    if (!active.has(device)) device.gatt.disconnect();
    this.check();
    return server;
  }
  async setup() {
    const device = this.owner.device;
    device.addEventListener('gattserverdisconnected', () => this.owner.lost(this), {signal: this.listeners.signal});
    const server = await new Promise((resolve, reject) => {
      waiting.set(this, { resolve, reject });
      pump();
    });
    this.check();
    const service = await server.getPrimaryService(0xff00);
    for (const uuid of [0xff01, 0xff02]) {
      this.check();
      const ch = await service.getCharacteristic(uuid);
      this.check();
      const receive = receiver();
      if (uuid === 0xff01) this.tx = ch;
      ch.addEventListener('characteristicvaluechanged', () => {
        if (this.owner.session !== this) return;
        try {
          const v = ch.value, data = receive(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
          if (!data) return;
          const msg = fields(data);
          if (uuid === 0xff01) {
            const p = this.pending;
            if (p && p.id === number(msg, 1) && p.cmd === number(msg, 2)) p.resolve(msg);
          } else {
            const sample = batteryNotification(msg);
            if (sample) this.updateBattery(sample);
            if (this.owner.state !== 'ready') return;
            const event = motion(msg);
            if (event) emit(this.owner, 'motion', event);
          }
        } catch (error) { emit(this.owner, 'error', error); }
      }, {signal: this.listeners.signal});
      await ch.startNotifications();
    }
    // 只有明确回复“不支持”的旧固件可跳过 HELLO，此时允许查看设备信息，禁止上传灯库。
    this.configVersion = 0;
    try {
      const hello = helloInfo(await this.send(CMD.hello, [...uint(1, 1), ...uint(2, 2)]));
      this.configVersion = hello.configVersion;
      if (hello.battery) this.updateBattery(hello.battery);
    } catch (error) { if (error.status !== 6) throw error; }
    // Windows USB 接收器可能丢失特定长度的 Notify，旧固件明确不支持时跳过此优化。
    try { await this.send(CMD.usbCompat); } catch (error) { if (error.status !== 6) throw error; }
    await this.refreshInfo();
  }
  async refreshInfo() {
    const info = deviceInfo(await this.send(CMD.info));
    this.check();
    this.info = {...info, name: info.name || this.owner.device.name || info.model};
    return this.info;
  }
  updateBattery(sample) {
    this.check();
    const previous = this.battery;
    if (previous && previous.sampledAt > sample.sampledAt)
      Object.assign(sample, {sampledAt: previous.sampledAt, percent: previous.percent});
    if (previous && previous.chargeSampledAt > sample.chargeSampledAt)
      Object.assign(sample, {chargeSampledAt: previous.chargeSampledAt, charging: previous.charging});
    this.battery = sample;
    if (this.owner.state === 'ready') emit(this.owner, 'battery', sample);
  }
  async status() { return ramStatus(await this.send(CMD.list, [])); }
  async upload({kind, name, data, crc}) {
    const ack = await this.send(CMD.upload, [...uint(1, kind), ...bytes(2, new TextEncoder().encode(name)),
      ...uint(3, data.length), ...fixed(4, crc)]);
    this.image = null; // 设备接受 UPLOAD 后释放此前激活的 RAM 配置。
    const uploadId = number(nested(ack, CMD.upload), 1);
    if (!uploadId) throw new Error('骰子没有分配上传编号');
    for (let pos = 0; pos < data.length; pos += 224) {
      const block = data.subarray(pos, pos + 224);
      const reply = await this.send(CMD.data, [...uint(1, uploadId), ...uint(2, pos), ...bytes(3, block)]);
      if (number(nested(reply, CMD.data), 1) !== pos + block.length) throw new Error('配置接收位置不匹配，请重新上传');
    }
  }
  async install(image) {
    this.check();
    if (!this.owner.lightsSupported) throw new Error('灯效需要支持 V9 配置且版本至少为 0.3.22+1 的固件');
    if (image.kind === THEME) {
      const before = await this.status();
      if ([RAM, 3, 4].includes(before.active) && !(before.active === RAM && this.image && matches(before, this.image)))
        throw new Error('其他应用的临时配置正在使用中，请先结束原预览');
      if (!matches(before, image)) {
        await this.upload(image);
        if (!matches(await this.status(), image)) throw new Error('临时主题上传校验失败');
      }
    } else await this.upload(image);
    // 临时主题交由骰子响应动作，游戏灯库由网页控制。两者都仅激活 RAM。
    const suppress = image.kind === LIBRARY ? uint(3, 1) : [];
    await this.send(CMD.activate, [...uint(1, RAM), ...fixed(2, image.crc), ...suppress]);
    this.image = image;
    if (image.kind === THEME) {
      const active = await this.status();
      if (active.active !== RAM || !matches(active, image)) {
        this.image = null;
        throw new Error('临时主题激活校验失败');
      }
    }
  }
  async restore() {
    if (!this.image) return;
    if (this.image.kind === THEME) {
      const active = await this.status();
      if (active.active !== RAM || !matches(active, this.image)) { this.image = null; return; }
    }
    await this.send(CMD.activate, uint(1, RESTORE));
    this.image = null;
  }
  async send(cmd, body) {
    this.check();
    const id = this.seq = this.seq % 127 + 1;
    const frames = split(request(id, cmd, body));
    let resolve, reject;
    const reply = new Promise(ok => { resolve = ok; });
    const cancelled = new Promise((_, fail) => { reject = fail; });
    this.pending = {id, cmd, resolve, reject};
    let timer = setTimeout(() => {
      reject(new Error('骰子应答超时, 命令 ' + cmd + '; 请唤醒并重新连接'));
      if (this.owner.session === this) this.owner.disconnect();
    }, 5000);
    try {
      // 先登记 pending 再写; FF01 Notify 可以先于浏览器写 Promise 到达.
      const write = async () => {
        for (const frame of frames) {
          this.check();
          if (this.tx.properties?.writeWithoutResponse !== false && this.tx.writeValueWithoutResponse)
            await this.tx.writeValueWithoutResponse(frame);
          else await this.tx.writeValueWithResponse(frame);
        }
        // 帧命令允许按会话和帧序号重试。写操作完成后才开启短应答计时，避免并发写 GATT。
        if (cmd >= CMD.frameCtrl && cmd <= CMD.frameStatus) {
          this.check();
          clearTimeout(timer);
          timer = setTimeout(() => reject(Object.assign(new Error('帧动画应答超时'), {frameTimeout: true})), 800);
        }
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
    this.model = ''; this.ledCount = 0; this.firmwareVersion = '';
  }
  get battery() { return this.session?.battery || null; }
  get configVersion() { return this.session?.configVersion || 0; }
  get lightsSupported() { return this.state === 'ready' && this.configVersion === 9 && this.session.info.compatible; }
  setState(state) { this.state = state; emit(this, 'state', state); }
  lost(s) {
    if (this.session !== s) return;
    clearTimeout(s.sampleTimer);
    this.session = null; this.opening = null;
    if (active.get(this.device) === s) active.delete(this.device);
    release(s);
    s.listeners.abort(); s.pending?.reject(disconnected()); s.cancelOpen?.(disconnected());
    this.setState('disconnected');
  }
  disconnect() {
    const s = this.session;
    if (s) {
      try { this.device.gatt.disconnect(); } finally { this.lost(s); }
    }
  }
  // 在当前页面重连已选设备, 不再次弹出选择器. 断线期间的事件不回放.
  async reconnect() {
    if (this.opening) return this.opening;
    if (this.state === 'ready') return this;
    if (active.has(this.device)) throw new Error('此骰子正在另一个连接中');
    const s = this.session = new Session(this);
    active.set(this.device, s);
    this.opening = (async () => {
      try {
        await s.open(); s.check(); Object.assign(this, s.info);
        this.opening = null;
        this.setState('ready'); return this;
      } catch (error) {
        if (this.session === s) this.disconnect();
        throw error;
      }
    })();
    const opening = this.opening;
    this.setState('connecting');
    return opening;
  }
  withSession(fn) {
    const s = this.session;
    if (this.state !== 'ready') return Promise.reject(disconnected());
    return s.run(() => fn(s));
  }
  identify() { return this.withSession(s => s.send(CMD.indicate, uint(1, 2)).then(() => {})); }
  locate() { return this.withSession(s => s.send(CMD.indicate, uint(1, 1)).then(() => {})); }
  refreshInfo() {
    return this.withSession(async s => {
      const info = await s.refreshInfo();
      s.check();
      Object.assign(this, info);
      emit(this, 'info', info);
      return info;
    });
  }

  // 只覆盖共享 RAM. 成功激活后接管运动灯效, 不改变运动上报或持久主题.
  async setLights(lights = defaultLights) {
    const scene = buildScene(lights);
    await this.withSession(s => s.install({...scene, kind: LIBRARY, name: new TextDecoder().decode(sceneName)}));
  }
  async previewTheme(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new Error('请选择 V9 主题文件');
    const data = new Uint8Array(bytes);
    await this.withSession(async s => {
      const {parseTheme} = await import('../../js/theme.mjs');
      const {alias} = parseTheme(data); // 校验 V9、CRC、规则、动画段和点数素材。
      const crc = new DataView(data.buffer).getUint32(data.length - 4, true);
      await s.install({kind: THEME, name: alias, data, crc});
    });
  }
  // 直接播放当前主题的一段，无需用另一份灯库覆盖刚刚激活的动作规则。
  playThemeSample(index, top) {
    return this.withSession(async s => {
      const image = s.image;
      if (image?.kind !== THEME || !Number.isInteger(index) || index < 0 || index >= image.data[5] ||
          !Number.isInteger(top) || top < 1 || top > 6) throw new Error('主题示例的槽位或顶面无效');
      clearTimeout(s.sampleTimer);
      await s.send(CMD.play, [...uint(1, index), ...uint(2, 1), ...uint(3, 0), ...uint(4, top - 1)]);
      // 业务通道优先级高于动作。长片段只示范 1.5 秒，不打断随后切换的配置。
      s.sampleTimer = setTimeout(() => s.run(() => {
        if (s.image === image) return s.send(CMD.stop);
      }).catch(err => { if (this.session === s) emit(this, 'error', err); }), 1500);
    });
  }
  playFrames(asset, signal, onStarted) {
    return this.withSession(async s => {
      const {transferFrames} = await import('./frames.mjs');
      return transferFrames((cmd, payload) => s.send(cmd, payload), asset, signal, onStarted);
    });
  }
  play(name) {
    return this.withSession(async s => {
      if (!s.image?.indices?.has(name)) throw new Error('请先用 setLights 安装灯效: ' + name);
      // 0 在素材内表示持续循环，ANIM_PLAY 要求有效次数为 1..255。
      const loops = s.image.continuous.has(name) ? uint(2, 255) : [];
      await s.send(CMD.play, [...uint(1, s.image.indices.get(name)), ...loops]);
    });
  }
  stop() {
    return this.withSession(async s => {
      if (s.image?.kind === THEME) await s.restore();
      else if (s.image) await s.send(CMD.stop);
    });
  }
  restore() { return this.withSession(s => s.restore()); }
}
/** 每个页面共用一个大厅，按浏览器分配的设备 ID 识别同名骰子。 */
export class DiceRoom {
  #dice = new Map();
  get dice() { return [...this.#dice.values()]; }
  #remember(device) {
    let die = this.#dice.get(device.id);
    if (!die) { die = new Die(device); this.#dice.set(device.id, die); }
    return die;
  }
  async request() {
    if (!globalThis.isSecureContext || !globalThis.navigator?.bluetooth) throw new Error('请在桌面 Chrome 或 Edge 的 localhost 或 HTTPS 页面打开');
    const device = await navigator.bluetooth.requestDevice({
      filters: [{services: [0xff00]}, {namePrefix: 'D6V3'}, {namePrefix: 'D6V4'}],
      optionalServices: [0xff00],
    });
    return this.#remember(device);
  }
  async choose() { return (await this.request()).reconnect(); }
  async authorized() {
    if (!globalThis.isSecureContext || !globalThis.navigator?.bluetooth?.getDevices) return [];
    const devices = await navigator.bluetooth.getDevices();
    return devices.filter(device => device.gatt).map(device => this.#remember(device));
  }
  // 只移出应用当前列表。撤销浏览器授权由用户在站点权限中操作。
  forget(id) {
    const die = this.#dice.get(id);
    if (die) { this.#dice.delete(id); die.disconnect(); }
  }
}
