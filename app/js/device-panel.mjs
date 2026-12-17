/* 大厅的设备列表按 ID 保持连接身份。勾选只决定下一次试灯的目标。 */
import * as Dev from './device.mjs';
import { $, h, toast, modal, promptBox, confirmBox, ICON } from './ui.mjs';
import { dropZone } from './drag.mjs';

const labels = { idle: '静止', hold: '拿起', roll: '摇晃', flight: '抛出', impact: '落地', result: '停稳' };
const icon = (key) => h('span.i', { html: ICON[key] });
const btn = (text, run, disabled, cls = '') => h('button.btn.xs' + cls, { onclick: run, disabled }, text);
const connected = (row) => row.state === 'ready';
const statusText = (r) => r.busy ? '操作中…' : r.state === 'connecting' ? '连接中…' :
  r.attempt && !connected(r) ? '正在重连 · ' + r.attempt : !connected(r) ? '已断开' :
  r.lightsSupported === false ? '当前固件不支持试灯' : r.previewingTheme ? '临时主题' : r.playing ? '试灯中' : r.linked ? '联动中' : '已连接';
const motionText = (r) => connected(r) && r.motion ?
  (r.motion.value ? r.motion.value + ' 点' : labels[r.motion.state] || '') : '';
const batteryText = (r) => {
  const b = r.battery;
  if (!connected(r) || !b || b.percent == null || Date.now() - b.sampledAt > 120000) return '';
  return (b.charging && Date.now() - b.chargeSampledAt <= 120000 ? '充电中 ' : '') + b.percent + '%';
};

export function notifyBatch(report, label) {
  if (!report?.ok) return toast(label);
  const done = label + ' · ' + report.ok.length + ' 颗';
  if (!report.failed?.length) return toast(done);
  toast(done + '，' + report.failed.length + ' 颗失败 · ' + report.failed[0].message, 'err');
}

export function devicePanel({ playOne, playAsset, onTargetsChanged, removeSyncTargets }) {
  let panel;
  const drawMotion = (rows) => {
    for (const el of document.querySelectorAll('[data-die-motion]')) {
      const row = rows.find((r) => r.id === el.dataset.dieMotion);
      el.textContent = row ? motionText(row) : '';
    }
  };
  async function run(fn, msg) {
    try { notifyBatch(await fn(), msg); }
    catch (err) { if (err.name !== 'NotFoundError') toast(err.message, 'err'); }
  }
  const add = () => run(() => Dev.connect(), '骰子已连接');
  const rename = async (r) => {
    const name = await promptBox('设置本机昵称', '仅用于在本机区分骰子', r.label);
    if (name) Dev.rename(r.id, name);
  };
  async function forget(r) {
    if (await confirmBox('移除骰子', '从本机列表移除「' + r.label + '」？下次使用可重新添加。', { ok: '移除' }))
      await run(() => Dev.forget(r.id), '已移除骰子');
  }
  const check = (r) => h('input', { type: 'checkbox', title: '选择 ' + r.label, checked: r.selected,
    onchange: (ev) => Dev.select(r.id, ev.target.checked) });
  const status = (r) => h('i.led', { dataset: { state: r.state } });
  function deviceRow(r, index) {
    const online = connected(r), pending = r.state === 'connecting';
    return h('div.device-row' + (r.selected ? '.picked' : ''),
      h('div.device-body',
        h('label.die-select', check(r), status(r), h('b', r.label), h('small', '#' + (index + 1)),
          h('span.status', statusText(r)), h('span.charge', { dataset: { battery: r.id } }, batteryText(r)), h('span.motion', { dataset: { dieMotion: r.id } })),
        h('div.device-info', [r.name !== r.label && r.name, r.model, r.firmwareVersion && '固件 ' + r.firmwareVersion,
          r.configVersion && 'V' + r.configVersion, 'ID ' + r.id.slice(-8)].filter(Boolean).join(' · ')),
        r.error ? h('div.device-err', r.error) : null),
      h('div.device-ops',
        btn('昵称', () => rename(r)),
        online ? [
          btn('闪灯识别', () => run(() => Dev.locate(r.id), '已发送识别指令'), r.busy),
          btn('刷新', () => run(() => Dev.refresh(r.id), '已刷新设备信息'), r.busy),
          btn('断开', () => run(() => Dev.disconnect(r.id), '已断开'), r.busy),
        ] : [
          pending || r.attempt ? btn('取消重连', () => run(() => Dev.disconnect(r.id), '已取消')) :
            btn('重连', () => run(() => Dev.reconnect(r.id), '已连接'), r.busy || !Dev.Dev.supported),
          btn('移除', () => forget(r), pending || r.busy, '.danger'),
        ]));
  }
  function drawPanel(rows) {
    if (!panel) return;
    const selected = rows.filter((r) => r.selected), online = selected.filter(connected);
    const disable = !online.length || online.some((r) => r.busy && !r.transferring);
    panel.replaceChildren(
      h('div.device-toolbar', h('b', rows.filter(connected).length + ' 颗在线'),
        h('span.muted', '已选 ' + selected.length + ' 颗'),
        btn('全选', () => Dev.selectAll(true), !rows.length), btn('全不选', () => Dev.selectAll(false), !selected.length),
        btn([icon('plus'), '添加骰子'], add, !Dev.Dev.supported || Dev.Dev.choosing, '.primary')),
      h('p.muted', Dev.Dev.supported ? '每次添加一颗。试灯和联动使用启动时勾选的在线骰子，其他骰子保持连接。' :
        '此浏览器不支持蓝牙。请用本项目的启动脚本在 Chrome 或 Edge 中打开。'),
      h('div.device-list', rows.length ? rows.map(deviceRow) :
        h('div.no-devices', icon('bt'), h('b', '还没有连接骰子'), '唤醒骰子后，点击「添加骰子」并在浏览器中选择设备。')),
      h('div.device-batch', h('span.muted', '批量操作'),
        btn('重连所选', () => run(() => Dev.reconnect(), '重连成功'), !selected.some((r) => r.state === 'disconnected')),
        btn('停止播放', () => { removeSyncTargets(online.map((r) => r.id)); run(() => Dev.stop(), '已停止播放'); }, disable),
        btn('恢复日常主题', () => { removeSyncTargets(online.map((r) => r.id)); run(() => Dev.restore(), '已恢复日常主题'); }, disable),
        btn('断开所选', () => run(() => Dev.disconnect(), '已断开'), disable)));
  }
  function openPanel() {
    panel = h('div.devices');
    drawPanel(Dev.list());
    modal({ title: '管理骰子', cls: 'device-modal', body: panel, onClose: () => { panel = null; },
      actions: [{ label: '完成', primary: true }] });
  }
  function render(rows) {
    const box = $('#dev'), online = rows.filter(connected);
    const busy = Dev.Dev.choosing || rows.some((r) => r.state === 'connecting');
    const targets = online.filter((r) => r.selected && r.lightsSupported !== false);
    const state = !Dev.Dev.supported ? '请使用 Chrome 或 Edge' : online.length ?
      online.length + ' 颗在线 · 已选 ' + targets.length + ' 颗' : busy ? '连接中…' : rows.length ? '已记住 ' + rows.length + ' 颗' : '未连接';
    box.dataset.s = online.length ? 'on' : busy ? 'busy' : 'off';
    box.replaceChildren(h('button.dev-row', { onclick: openPanel }, h('i.led'), h('div.dev-t', h('b', '实体骰子'), h('span', state)), icon('chev')),
      h('div.dev-btns', btn([icon('bt'), h('span', '添加骰子')], add, !Dev.Dev.supported || Dev.Dev.choosing), btn(h('span', '管理'), openPanel)),
      ...online.map((r) => dropZone(h('label.quick-die', { title: r.label + ' · ' + statusText(r) + ' · 拖入灯效或主题可单独试灯' },
        check(r), h('b', r.label), h('span', { dataset: { dieMotion: r.id } }), h('small', { dataset: { battery: r.id } }, batteryText(r))),
        (p) => (!!p.effect || p.type === 'theme' || p.type === 'portable') && r.lightsSupported !== false && !r.busy,
        (p) => p.item ? playAsset(p.item, r.id) : playOne(p.effect, r.id))));
    drawPanel(rows); drawMotion(rows);
  }
  Dev.Dev.on((_, id, type) => {
    const rows = Dev.list();
    if (type === 'motion') { drawMotion(rows); return; }
    if (type === 'playback-error') {
      const row = rows.find(r => r.id === id);
      if (row) toast(row.label + ' · ' + row.error, 'err');
    }
    render(rows);
    if (type !== 'battery') onTargetsChanged(rows);
  });
  render(Dev.list());
  setInterval(() => {
    const rows = Dev.list();
    for (const el of document.querySelectorAll('[data-battery]')) {
      const row = rows.find((r) => r.id === el.dataset.battery);
      if (row) el.textContent = batteryText(row);
    }
  }, 15000);
  Dev.loadRemembered().catch((err) => toast('读取设备记录失败 · ' + err.message, 'err'));
  return openPanel;
}
