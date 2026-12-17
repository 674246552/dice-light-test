/* 小工具：建元素、弹窗、提示、确认框、动画循环 */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// h('div.card#x', {onclick, title, dataset:{}}, ...children)
export function h(tag, props, ...kids) {
  const [, name, rest] = tag.match(/^([a-z0-9]+)?(.*)$/i);
  const el = document.createElement(name || 'div');
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' || (k in el && k !== 'list' && typeof v !== 'string')) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids.flat(9)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

// ---------- 提示 ----------
let toastT = 0;
// 保存下一次修改或载入其他窗口的修改后，旧操作不能再覆盖当前数据。
export function dismissUndo() {
  const button = $('#toast .undo');
  if (button) { button.remove(); $('#toast').className = ''; }
}
export function toast(msg, kind = '', undo = null) {
  const t = $('#toast');
  t.textContent = msg;
  if (undo) t.append(h('button.link.undo', { onclick: undo }, '撤销'));
  t.className = 'show ' + kind;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.className = ''; dismissUndo(); }, undo ? 10000 : kind === 'err' ? 4200 : 2400);
}

// ---------- 弹窗 ----------
export function modal({ title, body, actions = [], wide = false, cls = '', onClose }) {
  const root = $('#modal-root');
  const box = h('div.modal' + (wide ? '.wide' : '') + (cls ? '.' + cls : ''));
  const close = (v) => { wrap.remove(); document.removeEventListener('keydown', esc); onClose?.(v); };
  const esc = (e) => { if (e.key === 'Escape' && !e.isComposing && root.lastChild === wrap) close(null); };
  const wrap = h('div.modal-wrap', { onmousedown: (e) => { if (e.target === wrap) close(null); } }, box);
  box.append(
    h('div.modal-head', h('h3', title), h('button.icon-btn.x', { title: '关闭 (Esc)', onclick: () => close(null), html: ICON.x })),
    h('div.modal-body', body),
  );
  if (actions.length) {
    box.append(h('div.modal-foot', actions.map((a) => h('button.btn' + (a.primary ? '.primary' : '') + (a.danger ? '.danger' : ''), {
      onclick: async () => {
        // 取消按钮的 null / false 原样返回。只有校验函数返回 false 时才保留弹窗。
        if (!a.run) return close(a.value === undefined ? true : a.value);
        const r = await a.run();
        if (r !== false) close(r ?? a.value ?? true);
      },
    }, a.label))));
  }
  root.append(wrap);
  document.addEventListener('keydown', esc);
  setTimeout(() => box.querySelector('input,textarea')?.focus(), 30);
  return { close, box };
}
export function confirmBox(title, text, { ok = '确定', danger = false, focusOk = false } = {}) {
  return new Promise((res) => {
    const { box } = modal({ title, body: h('p.confirm-text', text), actions: [{ label: '取消', value: false }, { label: ok, primary: !danger, danger, value: true }], onClose: (v) => res(!!v) });
    if (focusOk) $('.modal-foot button:last-child', box).focus();
  });
}
export function promptBox(title, label, value = '', ok = '确定') {
  return new Promise((res) => {
    const inp = h('input.inp', { value, onkeydown: (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('.primary', m.box).click(); }
    } });
    const m = modal({ title, body: h('label.field', h('span', label), inp), actions: [
      { label: '取消', value: null },
      { label: ok, primary: true, run: () => {
        const text = inp.value.trim();
        if (text) return text;
        inp.focus();
        toast('请输入内容', 'err');
        return false;
      } },
    ], onClose: (v) => res(v || null) });
    inp.select();
  });
}

// 卡片上的铅笔和详情标题共用同一入口，避免触发卡片的选中、试灯或替换操作。
export function renameButton(item, kind, save, showName = false) {
  const label = '重命名' + kind;
  const btn = h(showName ? 'button.rename' : 'button.icon-btn.xs.rename', {
    title: showName ? item.name + ' · ' + label + '（F2）' : label,
    'aria-label': label + '「' + item.name + '」',
    ondblclick: (ev) => ev.stopPropagation(),
    onclick: async (ev) => {
      ev.stopPropagation();
      const name = await promptBox(label, kind + '名称', item.name, '保存');
      if (!name || name === item.name) return;
      if (!btn.isConnected) return toast('资源库已刷新，请重新选择后改名', 'err');
      save(item, name);
    },
  }, showName ? h('span', item.name) : null, h('span.i', { html: ICON.edit }));
  return btn;
}

// ---------- 动画循环：所有画布共用一个 rAF ----------
const loops = new Set();
let last = 0;
export function onFrame(fn) { loops.add(fn); return () => loops.delete(fn); }
function tick(now) {
  requestAnimationFrame(tick);
  for (const fn of loops) { try { fn(now, now - last); } catch (e) { console.error(e); } }
  last = now;
}
requestAnimationFrame(tick);

// 画布按显示尺寸设置像素
export function fitCanvas(c, w, h) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } // 显示尺寸由 CSS 决定，这里只设像素
  return dpr;
}

export const fmtMs = (ms) => (ms >= 60000 ? Math.round(ms / 1000) + ' 秒' : ms >= 1000 ? (ms / 1000).toFixed(ms % 1000 ? 1 : 0) + ' 秒' : ms + ' 毫秒');

// ---------- 图标（线条 SVG） ----------
const sv = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
export const ICON = {
  x: sv('<path d="M6 6l12 12M18 6L6 18"/>'),
  plus: sv('<path d="M12 5v14M5 12h14"/>'),
  play: sv('<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>'),
  pause: sv('<path d="M8 5v14M16 5v14" stroke-width="3"/>'),
  restart: sv('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>'),
  loop: sv('<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>'),
  star: sv('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'),
  starFill: sv('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor"/>'),
  edit: sv('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  copy: sv('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  trash: sv('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  export: sv('<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>'),
  die: sv('<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>'),
  bt: sv('<path d="M7 7l10 10-5 4V3l5 4L7 17"/>'),
  split: sv('<path d="M4 6h6l4 6-4 6H4"/><path d="M14 12h6M17 9l3 3-3 3"/>'),
  move: sv('<path d="M5 12h12M13 6l6 6-6 6"/>'),
  combo: sv('<rect x="3" y="7" width="5" height="10" rx="1.5"/><rect x="9.5" y="7" width="5" height="10" rx="1.5"/><rect x="16" y="7" width="5" height="10" rx="1.5"/>'),
  spark: sv('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>'),
  search: sv('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>'),
  gear: sv('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4L5.3 5.3"/>'),
  folder: sv('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  up: sv('<path d="M6 15l6-6 6 6"/>'),
  down: sv('<path d="M6 9l6 6 6-6"/>'),
  hand: sv('<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10.5V4a1.5 1.5 0 0 1 3 0v7M14 10.5V5.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6 7-2.5 0-4-1.2-5.5-3.5L3.8 14a1.5 1.5 0 0 1 2.4-1.8L8 14"/>'),
  throw: sv('<path d="M4 19c4-1 8-5 10-11"/><rect x="14" y="3" width="7" height="7" rx="1.8" transform="rotate(15 17.5 6.5)"/>'),
  shake: sv('<rect x="8" y="8" width="8" height="8" rx="2"/><path d="M4 6c-1 2-1 4 0 6M20 12c1 2 1 4 0 6M6 3.5c-.8.6-1.4 1.2-2 2M18 20.5c.8-.6 1.4-1.2 2-2"/>'),
  land: sv('<rect x="8" y="5" width="8" height="8" rx="2"/><path d="M3 18h18M6 15.5l-2 1M18 15.5l2 1M12 15v1.5"/>'),
  result: sv('<rect x="5" y="5" width="14" height="14" rx="3.5"/><circle cx="9" cy="9" r="1.3" fill="currentColor"/><circle cx="15" cy="9" r="1.3" fill="currentColor"/><circle cx="9" cy="15" r="1.3" fill="currentColor"/><circle cx="15" cy="15" r="1.3" fill="currentColor"/>'),
  show: sv('<path d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8z"/><path d="M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>'),
  layers: sv('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>'),
  wand: sv('<path d="M4 20L15 9"/><path d="M15 3v3M18 6h3M19.5 2.5l-1.5 1.5M12 6l1.5 1.5"/>'),
  eye: sv('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  panel: sv('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/><path d="M17 8h1m-1 4h1"/>'),
  link: sv('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  filter: sv('<path d="M4 5h16l-6 7.5V18l-4 2v-7.5z"/>'),
  sun: sv('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  moon: sv('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  check: sv('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  pin: sv('<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  chev: sv('<path d="M6 9l6 6 6-6"/>'),
  more: sv('<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>'),
};
export const STATE_ICON = { pickup: ICON.hand, toss: ICON.throw, shake: ICON.shake, land: ICON.land, result: ICON.result, show: ICON.show };
