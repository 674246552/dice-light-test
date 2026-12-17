/* 大厅的多骰管理。每颗骰子独立持有连接代次、灯库、命令队列和投掷状态。
 * 浏览器只在用户点击添加时打开选择器，自动重试仅针对本页意外掉线的设备。 */
import { DiceRoom } from '../lib/dice-web-bluetooth/dice.mjs';
import { compileEffect, PLAY_ORDER } from './engine.mjs';

const records = new Map(), listeners = new Set();
const all = () => [...records.values()];
const online = (r) => !r.closing && r.die.state === 'ready';
const canLight = (r) => online(r) && r.die.lightsSupported !== false;
const busy = (r) => !!(r.opening || r.closing || (r.pending && !r.program?.started));
const label = (r) => r.nickname || r.die.name;
const selected = () => all().filter((r) => r.selected);
const primary = () => selected().find(canLight) || selected()[0] || all()[0];
const STORE = 'dice-light-devices';
const RETRY = [1000, 3000, 10000];
let recovery = Promise.resolve();

export const Dev = {
  supported: !!(globalThis.navigator?.bluetooth && globalThis.isSecureContext),
  room: null, choosing: false,
  get die() { return primary()?.die ?? null; },
  get busy() { return this.choosing || all().some(busy); },
  get state() {
    if (selected().some(canLight)) return 'ready';
    return this.choosing || selected().some((r) => r.opening) ? 'connecting' : 'disconnected';
  },
  get name() { const p = primary(); return p ? label(p) : ''; },
  get link() { return all().find((r) => r.link)?.link ?? null; },
  get key() { return primary()?.key || ''; },
  get error() { return all().find((r) => r.error)?.error || ''; },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
const emit = (r, type = 'change') => listeners.forEach((fn) => fn(Dev, r?.id, type));
const room = () => Dev.room ??= new DiceRoom();

export function list() {
  return all().map((r) => {
    const { id, name, state, model, ledCount, firmwareVersion, configVersion, battery, lightsSupported } = r.die;
    return { id, name, state, model, ledCount, firmwareVersion, configVersion, battery, lightsSupported,
      label: label(r), nickname: r.nickname, selected: r.selected, busy: busy(r), error: r.error,
      motion: r.motion, linked: !!r.link, attempt: r.attempt, previewingTheme: r.previewingTheme,
      playing: r.program?.started ? r.program.name : '', transferring: !!r.program };
  });
}

function targets(ids) {
  if (ids == null) return selected();
  return [...new Set(Array.isArray(ids) ? ids : [ids])].map((id) => {
    if (!records.has(id)) throw new Error('没有找到这颗骰子');
    return records.get(id);
  });
}
const available = (r) => canLight(r) && !busy(r);
export const ready = (id) => id == null ? selected().some(available) : records.has(id) && available(records.get(id));

// 浏览器授权与本机记忆取交集。断开保留记录，移除只删除本应用的偏好。
function remembered() {
  try {
    const items = JSON.parse(localStorage.getItem(STORE) || '[]');
    return new Map(items.filter((r) => typeof r?.id === 'string').map((r) => [r.id, r]));
  } catch { return new Map(); }
}
function persist(r, remove = false) {
  const saved = remembered();
  if (remove) saved.delete(r.id);
  else saved.set(r.id, { id: r.id, nickname: r.nickname, selected: r.selected });
  try { localStorage.setItem(STORE, JSON.stringify([...saved.values()])); }
  catch { /* 禁用本地存储时仅使用本页的设备列表。 */ }
}
export async function loadRemembered() {
  const saved = remembered();
  if (!Dev.supported || !saved.size) return;
  const devices = new Map((await room().authorized()).map((d) => [d.id, d]));
  for (const id of saved.keys()) if (devices.has(id)) register(devices.get(id));
  emit();
}
export function rename(id, name) {
  const [r] = targets(id);
  r.nickname = name.trim().slice(0, 32);
  persist(r); emit(r);
}
export function select(ids, value) {
  const rows = targets(ids);
  for (const r of rows) {
    if (r.selected === !!value) continue;
    r.selected = !!value;
    persist(r);
  }
  emit(rows.length === 1 ? rows[0] : null);
}
export function selectAll(value) {
  select([...records.keys()], value);
}

function report(r, error) {
  r.error = error?.message || String(error);
  emit(r, 'error');
}
function cancelRetry(r) {
  clearTimeout(r.timer);
  r.timer = null;
  r.attempt = 0;
}
function retry(r) {
  if (r.closing || r.timer || records.get(r.id) !== r) return;
  if (r.attempt >= RETRY.length) { cancelRetry(r); emit(r); return; }
  const generation = r.generation;
  const delay = RETRY[r.attempt++];
  r.timer = setTimeout(() => {
    // 大厅在活动连接期间逐颗修复掉线设备，避免同时发起多个 GATT 连接。
    recovery = recovery.then(async () => {
      if (records.get(r.id) !== r || generation !== r.generation || !r.timer || online(r)) return;
      r.timer = null;
      try { await open(r); } catch { if (generation === r.generation) retry(r); }
    });
  }, delay);
  emit(r);
}
function register(die) {
  if (records.has(die.id)) return records.get(die.id);
  const saved = remembered().get(die.id);
  const r = { die, id: die.id, nickname: typeof saved?.nickname === 'string' ? saved.nickname : '',
    selected: saved?.selected !== false, key: '', motion: null, error: '', link: null, generation: 0, previewingTheme: false,
    pending: 0, attempt: 0, tail: Promise.resolve(), events: new AbortController() };
  records.set(r.id, r);
  const on = (type, fn) => die.addEventListener(type, ({ detail }) => fn(detail), { signal: r.events.signal });
  on('state', (state) => {
    if (state === 'ready') {
      cancelRetry(r); r.error = ''; persist(r);
    } else if (state === 'disconnected' && !r.opening && !r.closing) {
      reset(r);
      r.error = '连接中断';
      retry(r);
    }
    emit(r, 'state');
  });
  on('error', (err) => report(r, err));
  on('battery', () => emit(r, 'battery'));
  on('motion', (m) => {
    if (!online(r)) return;
    r.motion = m;
    if (r.link?.active) onMotion(r, m);
    emit(r, 'motion');
  });
  return r;
}
function reset(r) {
  cancelProgram(r);
  r.generation++;
  r.key = ''; r.motion = null; r.link = null; r.previewingTheme = false;
  r.tail = Promise.resolve(); r.pending = 0;
}
function open(r) {
  if (r.closing) throw new Error('正在断开，请稍后重试');
  if (r.opening) return r.opening;
  if (online(r)) return r.die;
  r.error = '';
  const generation = r.generation;
  r.opening = Promise.resolve().then(() => {
    if (generation !== r.generation) throw new Error('已取消连接');
    return r.die.reconnect();
  }).catch((err) => {
    if (generation === r.generation) report(r, err);
    throw err;
  }).finally(() => { r.opening = null; emit(r, 'state'); });
  emit(r, 'state');
  return r.opening;
}
export async function connect() {
  if (!Dev.supported) throw new Error('当前窗口不支持蓝牙，请用 Chrome / Edge 在本机打开');
  if (Dev.choosing) throw new Error('请先完成当前的设备选择');
  Dev.choosing = true; emit();
  try {
    const r = register(await room().request());
    cancelRetry(r); r.selected = true;
    if (online(r)) persist(r);
    return open(r);
  } finally { Dev.choosing = false; emit(); }
}
export async function reconnect(ids) {
  const rows = targets(ids);
  for (const r of rows) cancelRetry(r);
  if (typeof ids === 'string') return open(rows[0]);
  return batch(rows.filter((r) => !online(r)), open, true);
}
function close(r) {
  if (r.closing) return r.closing;
  cancelRetry(r); reset(r); r.error = '';
  r.closing = Promise.resolve().then(async () => {
    if (r.die.state === 'ready') await r.die.restore();
  }).catch((err) => report(r, err)).finally(() => {
    r.die.disconnect(); r.closing = null; emit(r, 'state');
  });
  emit(r);
  return r.closing;
}
export async function disconnect(ids) { return batch(targets(ids), close, true); }
export async function forget(id) {
  const [r] = targets(id);
  await close(r);
  r.events.abort(); records.delete(id);
  room().forget(id); persist(r, true); emit(r, 'state');
}

// 单骰的上传与播放为一个连续操作。不同骰子的队列并行，失败只影响本颗。
async function batch(rows, task, quiet = false) {
  const results = await Promise.allSettled(rows.map(async (r) => task(r)));
  const ok = [], failed = [];
  results.forEach((result, i) => {
    const r = rows[i];
    if (result.status === 'fulfilled') ok.push(r.id);
    else failed.push({ id: r.id, message: label(r) + ' · ' + result.reason.message });
  });
  if (!quiet && !ok.length) throw new Error(failed.map((x) => x.message).join('，') || '请选择已连接的骰子');
  return { ok, failed };
}
function queue(r, task) {
  const generation = r.generation;
  const check = () => {
    if (generation !== r.generation || !online(r)) throw new Error('骰子已断开');
  };
  r.pending++;
  const job = r.tail.then(async () => {
    check(); r.error = '';
    const result = await task(r, check);
    check(); return result;
  }).catch((err) => {
    if (generation === r.generation && err.name !== 'AbortError') report(r, err);
    throw err;
  }).finally(() => {
    if (generation === r.generation) { r.pending--; emit(r); }
  });
  r.tail = job.catch(() => {});
  emit(r);
  return job;
}
function run(ids, task, { quiet = false, reason } = {}) {
  const rows = ids == null ? selected().filter(online) : targets(ids);
  return batch(rows, (r) => {
    cancelProgram(r, reason);
    return queue(r, task);
  }, quiet);
}
function query(ids, task) {
  return batch(targets(ids).filter(online), r => {
    if (r.program) throw new Error('请先停止当前试灯');
    return queue(r, task);
  });
}
export const identify = (ids) => query(ids, (r) => r.die.identify());
export const locate = (ids) => query(ids, (r) => r.die.locate());
export const refresh = (ids) => query(ids, (r) => r.die.refreshInfo());
export function restore(ids) {
  for (const r of targets(ids)) r.link = null;
  return run(ids, async (r, check) => {
    r.key = '';
    await r.die.restore();
    check();
    r.previewingTheme = false;
  });
}
export function stop(ids) {
  for (const r of targets(ids)) r.link = null;
  return run(ids, async (r, check) => {
    await r.die.stop();
    check();
    r.previewingTheme = false;
  }, { quiet: true, reason: 'stop' });
}
export async function previewTheme(bytes, ids, sample) {
  for (const r of targets(ids)) r.link = null;
  return run(ids, async (r, check) => {
    if (!canLight(r)) throw new Error('此骰子的固件不支持 V9 灯效');
    r.key = '';
    await r.die.previewTheme(bytes);
    check();
    r.previewingTheme = true;
    if (sample) {
      try { await r.die.playThemeSample(sample.index, sample.top); }
      catch (err) { throw new Error('已启用主题，示例播放失败 · ' + err.message); }
    }
  });
}
function scene(entries) {
  const lights = Object.fromEntries(Object.entries(entries).map(([k, e]) => [k, compileEffect(e)]));
  const key = Object.entries(lights).map(([k, bytes]) => k + ':' + bytes.join('.')).join('|');
  if (!key) throw new Error('没有可用的灯效');
  return async (r, check) => {
    if (!canLight(r)) throw new Error('此骰子的固件不支持 V9 灯效');
    if (r.key === key) return;
    r.key = '';
    await r.die.setLights(lights);
    check();
    r.key = key; r.previewingTheme = false;
  };
}
export async function install(entries, ids) {
  const send = scene(entries);
  for (const r of targets(ids)) r.link = null;
  return run(ids, send);
}
export async function previewEffect(effect, ids) {
  const send = scene({ preview: effect });
  for (const r of targets(ids)) r.link = null;
  return run(ids, async (r, check) => { await send(r, check); await r.die.play('preview'); });
}

// 帧流和序列共用单骰队列。首帧确认后允许切换，旧任务清理完才会发下一条命令。
function cancelProgram(r, reason) {
  r.program?.controller.abort(reason);
  r.program = null;
}
function waitStep(ms, signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}
function startProgram(r, name, play) {
  r.link = null;
  cancelProgram(r);
  const current = r.program = { controller: new AbortController(), started: false, name };
  const { signal } = current.controller;
  return new Promise((resolve, reject) => {
    const started = () => {
      if (signal.aborted || current.started) return;
      current.started = true;
      emit(r); resolve();
    };
    queue(r, async (_, check) => {
      try {
        if (!canLight(r)) throw new Error('此骰子的固件不支持 V9 灯效');
        if (!signal.aborted) await play(r, check, signal, started);
        if (!current.started) throw new DOMException('已取消试灯', 'AbortError');
      } finally {
        if (current === r.program) r.program = null;
      }
    }).catch(err => {
      if (!current.started) reject(err);
      else if (!signal.aborted) emit(r, 'playback-error');
    });
  });
}
export function previewPortable(asset, ids) {
  const rows = ids == null ? selected().filter(online) : targets(ids);
  if (asset.kind === 'frames') {
    return batch(rows, r => startProgram(r, asset.name, async (r, check, signal, started) => {
      if (r.key || r.previewingTheme) {
        await r.die.restore(); check();
        r.key = ''; r.previewingTheme = false;
      }
      if (!signal.aborted) await r.die.playFrames(asset, signal, started);
    }));
  }
  // 相同片段只装载一次。每步只发索引，时间从第一段开始累计，避免蓝牙延迟逐段叠加。
  const send = scene(Object.fromEntries(asset.steps.map(s => [s.id, s.effect])));
  return batch(rows, r => startProgram(r, asset.name, async (r, check, signal, started) => {
    await send(r, check);
    let deadline;
    try {
      for (const step of asset.steps) {
        if (signal.aborted) return;
        await r.die.play(step.id);
        check();
        if (signal.aborted) return;
        deadline ??= performance.now();
        started();
        deadline += step.holdMs;
        await waitStep(Math.max(0, deadline - performance.now()), signal);
      }
    } finally {
      check();
      // 显式停止已在同一队列中排入 STOP，不重复发送。
      if (deadline != null && signal.reason !== 'stop') await r.die.stop();
    }
  }));
}
export async function play(name, ids) {
  return run(ids, (r) => {
    if (!r.key) throw new Error('请先在此骰子上安装灯效');
    return r.die.play(name);
  });
}

export async function startLink(parts, onStep, ids) {
  const entries = Object.fromEntries(PLAY_ORDER.filter((k) => parts[k]).map((k) => [k, parts[k]]));
  const send = scene(entries);
  return batch(targets(ids).filter(online), (r) => {
    cancelProgram(r);
    const link = r.link = { parts: entries, onStep, cur: '', impact: false, active: false };
    return queue(r, async (_, check) => {
      await send(r, check);
      link.active = true;
    }).catch((err) => {
      if (r.link === link) { r.link = null; emit(r); }
      throw err;
    });
  });
}
export function stopLink(ids) {
  const rows = ids == null ? all() : targets(ids);
  return stop(rows.filter((r) => r.link).map((r) => r.id));
}
function onMotion(r, m) {
  const link = r.link;
  let name;
  if (m.state === 'result') {
    link.impact = false;
    name = m.rolled && m.value ? 'result' : '';
  } else if (m.state === 'idle') {
    link.impact = false; link.cur = ''; return;
  } else {
    if (link.impact) return;
    if (m.state === 'impact') link.impact = true;
    name = { hold: 'pickup', roll: 'shake', flight: 'toss', impact: 'land' }[m.state];
  }
  if (link.cur === name || (name !== '' && !link.parts[name])) return;
  link.cur = name;
  queue(r, () => {
    if (r.link !== link) return;
    return name ? r.die.play(name) : r.die.stop();
  }).catch(() => {});
  link.onStep?.(name, r.id);
}
