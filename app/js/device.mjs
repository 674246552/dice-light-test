/* 实体骰子：用 dice-web-bluetooth（lib/ 下是 骰子环境/dice-web-bluetooth-source 的原样副本）连接一颗 D6V3，
 * 把规范库里的灯效装进骰子的临时 RAM 灯库试灯；「联动测试」时让骰子的真实动作驱动整体光效的各个状态。
 * 骰子灯库一次只能装一份（≤ 2048 字节），同样内容不重复上传。 */
import { DiceRoom } from '../lib/dice-web-bluetooth/dice.mjs';
import { compileEffect } from './engine.mjs';

const listeners = new Set();
export const Dev = {
  supported: !!(globalThis.navigator?.bluetooth && globalThis.isSecureContext),
  room: null, die: null, state: 'disconnected', name: '', key: '', busy: false, error: '',
  link: null, // 联动测试：{ parts: {pickup:..}, onStep(name) }
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
const emit = () => listeners.forEach((fn) => fn(Dev));

export async function connect() {
  if (!Dev.supported) throw new Error('当前窗口不支持蓝牙，请用「启动灯光规范库.bat」在 Chrome / Edge 中打开');
  Dev.room ??= new DiceRoom();
  Dev.error = '';
  if (Dev.die && Dev.die.state !== 'ready') {
    Dev.state = 'connecting'; emit();
    try { await Dev.die.reconnect(); } catch (e) { Dev.state = 'disconnected'; emit(); throw e; }
  } else if (!Dev.die) {
    Dev.state = 'connecting'; emit();
    let die;
    try { die = await Dev.room.choose(); } catch (e) { Dev.state = 'disconnected'; emit(); throw e; }
    Dev.die = die;
    die.addEventListener('state', ({ detail }) => {
      Dev.state = detail; if (detail !== 'ready') Dev.key = '';
      emit();
    });
    die.addEventListener('motion', ({ detail }) => onMotion(detail));
    die.addEventListener('error', ({ detail }) => console.warn('[骰子]', detail));
  }
  Dev.state = Dev.die.state; Dev.name = Dev.die.name; Dev.key = '';
  emit();
  return Dev.die;
}
export function disconnect() {
  stopLink();
  if (Dev.die) { Dev.die.restore().catch(() => {}).finally(() => Dev.die?.disconnect()); }
}
export const ready = () => Dev.die?.state === 'ready';

// entries: {名字: effect}；同样的字节不重复上传
export async function install(entries) {
  if (!ready()) throw new Error('骰子没有连接');
  const lights = {};
  for (const [k, e] of Object.entries(entries)) lights[k] = compileEffect(e);
  const key = Object.entries(lights).map(([k, b]) => k + ':' + Array.from(b).join('.')).join('|');
  if (key === Dev.key) return;
  Dev.busy = true; emit();
  try { await Dev.die.setLights(lights); Dev.key = key; } finally { Dev.busy = false; emit(); }
}
export async function play(name) {
  if (!ready()) return;
  await Dev.die.play(name);
}
export async function stop() { if (ready()) await Dev.die.stop().catch(() => {}); }
export async function previewEffect(effect) {
  await install({ preview: effect });
  await play('preview');
}

/* ---------- 联动测试：真实动作 → 状态灯效 ----------
 * hold（拿起）→ pickup；roll（摇晃 / 滚动）→ shake；flight（脱手）→ toss；impact（第一次触桌）→ land（一次投掷只触发一次）；
 * 有效投掷的 result → result；轻放（rolled=false）→ 回到拿起前的熄灭 */
let air = false;
export async function startLink(parts, onStep) {
  const entries = {};
  for (const k of ['pickup', 'shake', 'toss', 'land', 'result']) if (parts[k]) entries[k] = parts[k];
  await install(entries);
  Dev.link = { parts: entries, onStep, cur: '' };
  air = false;
  emit();
}
export function stopLink() {
  if (!Dev.link) return;
  Dev.link = null; air = false;
  stop();
  emit();
}
function step(name) {
  const L = Dev.link;
  if (!L || L.cur === name || !L.parts[name]) return;
  L.cur = name;
  play(name).catch((e) => console.warn(e));
  L.onStep?.(name);
}
function onMotion(m) {
  if (!Dev.link) return;
  if (m.state === 'hold') { if (!air) step('pickup'); }
  else if (m.state === 'roll') { if (!air) step('shake'); }
  else if (m.state === 'flight') { if (!air) step('toss'); }
  else if (m.state === 'impact') { if (!air) { air = true; step('land'); } }
  else if (m.state === 'result') {
    if (m.rolled && m.value) { step('result'); }
    else if (!air) { Dev.link.cur = ''; stop(); Dev.link.onStep?.(''); }
    air = false;
  } else if (m.state === 'idle') { air = false; }
}
