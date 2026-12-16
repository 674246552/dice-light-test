/* 骰子灯光规范库 · 主界面 */
import { STATES, SHOW, PLAY_ORDER, PART_KEYS, stateName, TYPES, FAMILIES, analyze, mainColor, describeLayer, effectBytes, libraryBytes, MAX_CLIP, MAX_LIB, clone, uid, normalizeEffect, newEffect, exportModule, timing } from './engine.mjs';
import { builtinEffects } from './seed.mjs';
import { THEMES, ENERGY, generateSuite, randomTheme } from './generator.mjs';
import { Player, thumb, SEQ_MS } from './player.mjs';
import { openEditor } from './editor.mjs';
import { h, $, $$, toast, modal, confirmBox, promptBox, ICON, STATE_ICON, fmtMs, onFrame } from './ui.mjs';
import * as Dev from './device.mjs';

// ---------------- 数据 ----------------
let DB = { version: 1, effects: [], suites: [], prefs: {} };
const UI = {
  view: 'state:pickup', sel: null, q: '',
  f: { fam: new Set(), type: new Set(), play: 'all', bound: false, origin: 'all', sort: 'default' },
  sf: { fam: new Set(), theme: 'all', energy: 'all', sort: 'new' },
  combo: {}, draft: null, realSync: null, linkOn: false,
  filtersOpen: false, trayOpen: localStorage.getItem('dice-tray') !== '0', savedAt: '',
};
const DEF_TIP = '默认预览：打开这个库时先预览它；自由组合里没选的状态也用它补上';
const byId = (id) => DB.effects.find((e) => e.id === id);
const suiteById = (id) => DB.suites.find((s) => s.id === id);

async function load() {
  try {
    const r = await fetch('/api/db');
    const d = await r.json();
    if (d.empty) { seed(); await saveNow(); toast('已建立灯光规范库：每个状态一个默认灯效 + 一套默认整体光效'); }
    else {
      adopt(d);
      const n = trimV2();
      if (n) { await saveNow(true); toast(`已精简：每个状态和生成库只保留一个默认预览（移除 ${n} 项，备份在 data/backups）`); }
    }
  } catch (err) {
    // 没有经由服务打开（例如直接双击 HTML）：用浏览器本地存储兜底
    UI.offline = true;
    const raw = localStorage.getItem('dice-light-lib');
    if (raw) DB = JSON.parse(raw); else seed();
    toast('没有连上本地服务，数据暂存在浏览器里。请用「启动灯光规范库.bat」打开', 'err');
  }
  ensureDefaults();
  UI.combo = DB.prefs.combo || {};
}
function adopt(d) {
  DB = { version: 1, prefs: {}, ...d };
  DB.effects = DB.effects.map(normalizeEffect);
  DB.suites.forEach((s) => { for (const k of Object.keys(s.parts || {})) s.parts[k] = normalizeEffect(s.parts[k]); s.moved ??= {}; });
  UI.savedAt = d.savedAt || '';
}
// 新库：每个状态只放一个内置灯效 + 一套整体光效，都标为「默认预览」；其余内置灯效可在 设置 → 内置灯效包 里载入
function seed() {
  const all = builtinEffects();
  DB.version = 2;
  DB.effects = STATES.map((s) => all.find((e) => e.state === s.key)).filter(Boolean);
  DB.suites = [generateSuite(THEMES.find((t) => t.key === 'dance'), 1, 20261216)];
  DB.suites[0].favorite = true;
  DB.prefs = { combo: {}, defaults: {} };
  ensureDefaults();
}
// 每个状态库、生成库各有一个「默认预览」；被删掉时自动换成库里的第一个
function ensureDefaults() {
  const D = (DB.prefs.defaults ||= {});
  for (const s of STATES) {
    const list = DB.effects.filter((e) => e.state === s.key);
    if (!list.some((e) => e.id === D[s.key])) D[s.key] = (list.find((e) => e.source === 'builtin') || list[0])?.id ?? null;
  }
  const gens = DB.suites.filter((s) => s.kind === 'generated');
  if (!gens.some((s) => s.id === D.suite)) D.suite = (gens.find((s) => s.favorite) || gens[0])?.id ?? null;
}
// 2026-12-16 精简：内置灯效每个状态只留默认那一个，生成库只留默认那一套（自建、移入、自由组合的都不动）
function trimV2() {
  if ((DB.version || 1) >= 2) return 0;
  ensureDefaults();
  const D = DB.prefs.defaults, before = DB.effects.length + DB.suites.length;
  DB.effects = DB.effects.filter((e) => e.source !== 'builtin' || e.id === D[e.state]);
  DB.suites = DB.suites.filter((s) => s.kind !== 'generated' || s.id === D.suite);
  DB.version = 2;
  return before - DB.effects.length - DB.suites.length;
}
const isDefault = (x) => { const D = DB.prefs.defaults || {}; return x.parts ? D.suite === x.id : D[x.state] === x.id; };
const defaultEffect = (k) => byId(DB.prefs.defaults?.[k]);
const defaultSuite = () => suiteById(DB.prefs.defaults?.suite);
function setDefault(x) {
  const D = (DB.prefs.defaults ||= {});
  if (x.parts) D.suite = x.id; else D[x.state] = x.id;
  commit(); renderGrid(); renderDetail(); renderTray();
  toast(`「${x.name}」已设为${x.parts ? '生成库' : stateName(x.state) + '库'}的默认预览`);
}
function defaultSel(view) {
  const [kind, st] = view.split(':');
  if (kind === 'state') { const e = defaultEffect(st) || DB.effects.find((x) => x.state === st); return e ? { type: 'effect', id: e.id } : null; }
  if (kind === 'suites') { const s = defaultSuite() || DB.suites.find((x) => x.kind === 'generated'); return s ? { type: 'suite', id: s.id } : null; }
  const f = DB.suites.find((x) => x.favorite);
  return f ? { type: 'suite', id: f.id } : null;
}

let saveT = 0;
function commit() {
  DB.prefs.combo = UI.combo;
  setSave('dirty');
  clearTimeout(saveT);
  saveT = setTimeout(saveNow, 450);
  renderNav();
}
async function saveNow(forceBackup = false) {
  saveT = 0;
  DB.prefs.combo = UI.combo;
  if (UI.offline) { localStorage.setItem('dice-light-lib', JSON.stringify(DB)); setSave('ok'); return; }
  setSave('saving');
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (UI.savedAt) headers['X-Base-Saved'] = UI.savedAt;
    const r = await fetch('/api/db' + (forceBackup ? '?backup=1' : ''), { method: 'POST', headers, body: JSON.stringify(DB) });
    const d = await r.json();
    if (r.status === 409) { await reloadFromServer(); toast('另一个窗口刚改过灯光规范库，已载入最新内容；刚才这一步请再做一次', 'err'); return; }
    if (!r.ok || d.error) throw new Error(d.error || r.status);
    UI.savedAt = d.savedAt || UI.savedAt;
    chan?.postMessage({ savedAt: UI.savedAt });
    setSave('ok');
  } catch (err) { setSave('err'); toast('保存失败：' + err.message + '（请重新打开「Dice Light」）', 'err'); }
}
// 同时开着几个窗口时，一个窗口保存后其他窗口自动刷新
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('dice-light-lib') : null;
if (chan) chan.onmessage = (ev) => { if (ev.data?.savedAt && ev.data.savedAt !== UI.savedAt && !saveT) reloadFromServer(); };
async function reloadFromServer() {
  try {
    const d = await (await fetch('/api/db')).json();
    if (d.empty) return;
    adopt(d); ensureDefaults(); UI.combo = DB.prefs.combo || {};
    if (UI.sel?.type === 'effect' && !byId(UI.sel.id)) UI.sel = null;
    if (UI.sel?.type === 'suite' && !suiteById(UI.sel.id)) UI.sel = null;
    renderNav(); renderMain(); renderDetail(); renderTray(); setSave('ok');
  } catch (err) { /* 服务不在：下次保存时会提示 */ }
}
function setSave(s) {
  const el = $('#save-state');
  if (!el) return;
  el.dataset.s = s;
  el.textContent = { dirty: '有修改…', saving: '保存中…', ok: '已保存到 data/library.json', err: '保存失败' }[s];
}
window.addEventListener('pagehide', () => { if (saveT) { clearTimeout(saveT); saveT = 0; navigator.sendBeacon?.('/api/db', new Blob([JSON.stringify(DB)], { type: 'application/json' })); } });

// ---------------- 侧栏 ----------------
function renderNav() {
  const nav = $('#nav');
  nav.innerHTML = '';
  nav.append(h('div.nav-h', '骰子状态灯效库'));
  for (const s of STATES) {
    nav.append(navBtn('state:' + s.key, STATE_ICON[s.key], s.name, DB.effects.filter((e) => e.state === s.key).length));
  }
  nav.append(h('div.nav-h', '生成光效库'));
  nav.append(navBtn('suites', ICON.wand, '生成的整体光效', DB.suites.filter((s) => s.kind === 'generated').length));
  nav.append(h('div.nav-h', '收藏'));
  nav.append(navBtn('favs', ICON.starFill, '收藏的整体光效', DB.suites.filter((s) => s.favorite).length));
}
function navBtn(view, icon, label, n) {
  return h('button.nav-btn' + (UI.view === view ? '.on' : ''), { onclick: () => go(view) }, h('span.i', { html: icon }), h('span.t', label), h('span.cnt', n));
}
function go(view, sel = null) {
  UI.view = view; UI.q = ''; UI.sel = sel || defaultSel(view);
  stopReal();
  renderNav(); renderMain(); renderDetail();
}

// ---------------- 主区 ----------------
function renderMain() {
  const main = $('#main-inner');
  main.innerHTML = '';
  const [kind, st] = UI.view.split(':');
  let title, sub, tools = [];
  const search = h('div.search', h('span.i', { html: ICON.search }), h('input#q', { placeholder: '搜索名称、标签、说明…（快捷键 /）', value: UI.q, oninput: (e) => { UI.q = e.target.value; renderGrid(); } }));
  if (kind === 'state') {
    const S = STATES.find((s) => s.key === st);
    title = S.name + '灯效库'; sub = S.hint + '时骰子亮的灯。带「默认预览」的那个会先打开。';
    tools = [h('button.btn.primary', { onclick: () => createEffect(st) }, h('span.i', { html: ICON.plus }), '新建灯效')];
  } else if (kind === 'suites') {
    title = '生成光效库'; sub = '一键生成的整体光效：五个状态 + 一段演出。可以拆开，把喜欢的状态灯效移入状态库。';
    tools = [h('button.btn.primary', { onclick: openGenerate }, h('span.i', { html: ICON.wand }), '生成光效')];
  } else {
    title = '收藏'; sub = '觉得不错的整体光效，以及用「自由组合」保存的整体光效。';
    tools = [h('button.btn', { onclick: openGenerate }, h('span.i', { html: ICON.wand }), '生成光效')];
  }
  const sorts = kind === 'state'
    ? [['default', '默认顺序'], ['recent', '最近修改'], ['name', '按名称'], ['short', '时长从短到长'], ['long', '时长从长到短']]
    : [['new', '最新在前'], ['old', '最早在前'], ['name', '按名称']];
  const F = kind === 'state' ? UI.f : UI.sf;
  main.append(
    h('header.bar', h('div.title', h('h1', title), h('p', sub)), h('div.tools', tools)),
    h('div.toolbar',
      search,
      h('button.btn.sm.fbtn#fbtn', { title: '展开 / 收起筛选条件', onclick: () => { UI.filtersOpen = !UI.filtersOpen; renderFilters(); } }),
      h('label.sortsel', h('span.lbl', '排序'), h('select.inp.sm', { onchange: (e) => { F.sort = e.target.value; renderGrid(); } }, sorts.map(([v, t]) => h('option', { value: v, selected: F.sort === v }, t)))),
      h('span#count.count')),
    h('div#filters'),
    h('div#grid'),
  );
  renderFilters();
  renderGrid();
}
function filterCount() {
  const [kind] = UI.view.split(':');
  if (kind === 'state') { const F = UI.f; return F.fam.size + F.type.size + (F.play !== 'all') + F.bound + (F.origin !== 'all'); }
  const F = UI.sf; return F.fam.size + (F.theme !== 'all') + (F.energy !== 'all');
}
function clearFilters() {
  UI.f = { fam: new Set(), type: new Set(), play: 'all', bound: false, origin: 'all', sort: UI.f.sort };
  UI.sf = { fam: new Set(), theme: 'all', energy: 'all', sort: UI.sf.sort };
  renderFilters(); renderGrid();
}

function chip(label, on, onclick, extra = {}) { return h('button.chip' + (on ? '.on' : ''), { onclick, ...extra }, label); }
const FAM_COLOR = { 红: '#ff3b3b', 橙: '#ff8a1f', 黄: '#ffd21f', 绿: '#3ddc6a', 青: '#22d3d3', 蓝: '#3b7bff', 紫: '#9a5cff', 粉: '#ff5cb4', 白: '#f1f1f1', 彩虹: 'conic-gradient(#f33,#fd3,#3f8,#3cf,#93f,#f33)' };
function famChips(set) {
  return FAMILIES.map((f) => chip([h('i.dot', { style: { background: FAM_COLOR[f] } }), f], set.has(f), () => { set.has(f) ? set.delete(f) : set.add(f); renderFilters(); renderGrid(); }, { title: '色系：' + f }));
}
function renderFilters() {
  const box = $('#filters');
  if (!box) return;
  box.innerHTML = '';
  const n = filterCount(), fb = $('#fbtn');
  if (fb) {
    fb.className = 'btn sm fbtn' + (UI.filtersOpen ? ' open' : '') + (n ? ' on' : '');
    fb.replaceChildren(...[h('span.i', { html: ICON.filter }), '筛选', n ? h('b.n', n) : null, h('span.i.chev', { html: ICON.chev })].filter(Boolean));
  }
  box.hidden = !UI.filtersOpen;
  if (!UI.filtersOpen) return;
  box.append(h('button.link.fclear', { disabled: !n, onclick: clearFilters }, '清除筛选'));
  const [kind] = UI.view.split(':');
  if (kind === 'state') {
    const F = UI.f;
    const origins = [...new Set(DB.effects.map((e) => e.origin || (e.source === 'manual' ? '自建' : '')).filter(Boolean))];
    box.append(
      h('div.frow', h('span.flbl', '色系'), famChips(F.fam)),
      h('div.frow',
        h('span.flbl', '效果'),
        Object.entries(TYPES).map(([k, v]) => chip(v.short, F.type.has(k), () => { F.type.has(k) ? F.type.delete(k) : F.type.add(k); renderFilters(); renderGrid(); }))),
      h('div.frow',
        h('span.flbl', '播放'),
        h('div.seg', [['all', '全部'], ['loop', '持续循环'], ['once', '单次']].map(([v, t]) => h('button' + (F.play === v ? '.on' : ''), { onclick: () => { F.play = v; renderFilters(); renderGrid(); } }, t))),
        chip([h('span.i', { html: ICON.shake }), '摇晃联动'], F.bound, () => { F.bound = !F.bound; renderFilters(); renderGrid(); }),
        h('span.fsep'),
        h('select.inp.sm', { onchange: (e) => { F.origin = e.target.value; renderFilters(); renderGrid(); } },
          h('option', { value: 'all' }, '全部出处'),
          h('option', { value: 'builtin', selected: F.origin === 'builtin' }, '内置'),
          h('option', { value: 'manual', selected: F.origin === 'manual' }, '自建'),
          h('option', { value: 'split', selected: F.origin === 'split' }, '从生成库移入'),
          origins.filter((o) => o !== '自建').map((o) => h('option', { value: 'o:' + o, selected: F.origin === 'o:' + o }, '出处：' + o))),
      ),
    );
  } else {
    const F = UI.sf;
    const themes = [...new Set(DB.suites.filter((s) => kind === 'suites' ? s.kind === 'generated' : s.favorite).map((s) => s.kind === 'combo' ? '自由组合' : (THEMES.find((t) => t.key === s.theme)?.name ?? '随机灵感')))];
    box.append(
      h('div.frow', h('span.flbl', '色系'), famChips(F.fam)),
      h('div.frow',
        h('span.flbl', '主题'),
        h('select.inp.sm', { onchange: (e) => { F.theme = e.target.value; renderFilters(); renderGrid(); } }, h('option', { value: 'all' }, '全部主题'), themes.map((t) => h('option', { value: t, selected: F.theme === t }, t))),
        h('div.seg', [['all', '全部强度'], ...ENERGY.map((e) => [String(e.key), e.name])].map(([v, t]) => h('button' + (F.energy === v ? '.on' : ''), { onclick: () => { F.energy = v; renderFilters(); renderGrid(); } }, t))),
      ),
    );
  }
}

const textOf = (e) => [e.name, e.desc, e.origin, ...(e.tags || [])].join(' ').toLowerCase();
function filteredEffects(st) {
  const F = UI.f, q = UI.q.trim().toLowerCase();
  let list = DB.effects.filter((e) => e.state === st).map((e, i) => ({ e, a: analyze(e), i }));
  list = list.filter(({ e, a }) => {
    if (q && !textOf(e).includes(q)) return false;
    if (F.fam.size && ![...F.fam].some((f) => a.families.has(f))) return false;
    if (F.type.size && ![...F.type].some((t) => a.types.has(t))) return false;
    if (F.play === 'loop' && !a.infinite) return false;
    if (F.play === 'once' && a.infinite) return false;
    if (F.bound && !a.bound) return false;
    if (F.origin === 'builtin' && e.source !== 'builtin') return false;
    if (F.origin === 'manual' && e.source !== 'manual') return false;
    if (F.origin === 'split' && e.source !== 'split') return false;
    if (F.origin.startsWith('o:') && (e.origin || '自建') !== F.origin.slice(2)) return false;
    return true;
  });
  const dur = (x) => (x.a.infinite ? x.a.cycle : x.a.end);
  if (F.sort === 'default') list.sort((a, b) => isDefault(b.e) - isDefault(a.e));
  if (F.sort === 'recent') list.sort((a, b) => (b.e.updatedAt || 0) - (a.e.updatedAt || 0));
  if (F.sort === 'name') list.sort((a, b) => a.e.name.localeCompare(b.e.name, 'zh'));
  if (F.sort === 'short') list.sort((a, b) => dur(a) - dur(b));
  if (F.sort === 'long') list.sort((a, b) => dur(b) - dur(a));
  return list;
}
function suiteFamilies(s) { const set = new Set(); for (const p of Object.values(s.parts)) analyze(p).families.forEach((f) => set.add(f)); return set; }
const suiteTheme = (s) => (s.kind === 'combo' ? '自由组合' : (THEMES.find((t) => t.key === s.theme)?.name ?? '随机灵感'));
function filteredSuites(favs) {
  const F = UI.sf, q = UI.q.trim().toLowerCase();
  let list = DB.suites.filter((s) => (favs ? s.favorite : s.kind === 'generated'));
  list = list.filter((s) => {
    if (q && ![s.name, s.desc, suiteTheme(s), ...Object.values(s.parts).map((p) => p.desc)].join(' ').toLowerCase().includes(q)) return false;
    if (F.fam.size) { const fs = suiteFamilies(s); if (![...F.fam].some((f) => fs.has(f))) return false; }
    if (F.theme !== 'all' && suiteTheme(s) !== F.theme) return false;
    if (F.energy !== 'all' && String(s.energy ?? '') !== F.energy) return false;
    return true;
  });
  if (F.sort === 'new') list.sort((a, b) => b.createdAt - a.createdAt);
  if (F.sort === 'old') list.sort((a, b) => a.createdAt - b.createdAt);
  if (F.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  if (!favs) list.sort((a, b) => isDefault(b) - isDefault(a));
  return list;
}

function renderGrid() {
  const grid = $('#grid');
  if (!grid) return;
  grid.innerHTML = '';
  const [kind, st] = UI.view.split(':');
  if (kind === 'state') {
    const list = filteredEffects(st);
    grid.className = 'grid-fx';
    if (!list.length) grid.append(empty(DB.effects.some((e) => e.state === st) ? '没有符合筛选条件的灯效' : '这个状态还没有灯效', DB.effects.some((e) => e.state === st) ? null : h('button.btn.primary', { onclick: () => createEffect(st) }, '新建灯效')));
    for (const { e, a } of list) grid.append(effectCard(e, a));
    setCount(list.length, DB.effects.filter((e) => e.state === st).length, '个灯效');
  } else {
    const list = filteredSuites(kind === 'favs');
    grid.className = 'grid-suite';
    if (!list.length) grid.append(empty(kind === 'favs' ? '还没有收藏。在整体光效上点 ☆ 收藏，或在下方「自由组合」里保存一套。' : '没有符合条件的整体光效', h('button.btn.primary', { onclick: openGenerate }, '生成光效')));
    for (const s of list) grid.append(suiteCard(s));
    setCount(list.length, DB.suites.filter((s) => (kind === 'favs' ? s.favorite : s.kind === 'generated')).length, '套');
  }
}
function setCount(n, all, unit) { const c = $('#count'); if (c) c.textContent = n === all ? `共 ${all} ${unit}` : `显示 ${n} / ${all} ${unit}`; }
function empty(text, btn) { return h('div.empty', h('div.empty-die', { html: ICON.die }), h('p', text), btn); }

function effectCard(e, a) {
  const c = h('canvas.thumb');
  const mc = mainColor(e);
  const card = h('div.card.fx' + (UI.sel?.type === 'effect' && UI.sel.id === e.id ? '.sel' : ''), {
    onclick: () => select({ type: 'effect', id: e.id }),
    ondblclick: () => editEffect(e),
    style: { '--mc': mc || '#b98cff' },
    title: '单击查看 · 双击编辑',
  },
  h('div.thumb-wrap', c,
    h('div.badges', isDefault(e) ? h('span.badge.def', { title: DEF_TIP }, '默认预览') : null, a.bound ? h('span.badge', { title: '摇晃联动', html: ICON.shake }) : null, a.layers > 1 ? h('span.badge.txt', `${a.layers}层`) : null)),
  h('div.c-body',
    h('div.c-name', e.name),
    h('div.c-meta', a.infinite ? '循环' : fmtMs(a.end), ' · ', e.origin || (e.source === 'manual' ? '自建' : ''), ' · ', `${a.bytes}B`),
    h('div.c-sw', a.families.has('彩虹') ? h('i.dot.rb') : null, [...new Set(a.colors)].slice(0, 6).map((col) => h('i.dot', { style: { background: col } })))),
  h('button.c-add', { title: `放入自由组合的「${stateName(e.state)}」`, html: ICON.plus, onclick: (ev) => { ev.stopPropagation(); putCombo(e.state, e); } }),
  );
  thumb(c, e);
  return card;
}
function suiteCard(s) {
  const c = h('canvas.strip');
  const keys = PART_KEYS.filter((k) => s.parts[k]);
  const card = h('div.card.suite' + (UI.sel?.type === 'suite' && UI.sel.id === s.id ? '.sel' : ''), { onclick: () => select({ type: 'suite', id: s.id }) },
    h('div.strip-wrap', c, h('div.strip-lbl', keys.map((k) => h('span' + (k === 'show' ? '.show' : ''), stateName(k))))),
    h('div.c-body',
      h('div.c-name', s.name, s.kind === 'combo' ? h('span.tag', '自由组合') : null, isDefault(s) ? h('span.tag.def', { title: DEF_TIP }, '默认预览') : null),
      h('div.c-meta', s.desc || ''),
      h('div.c-sw', (s.palette || []).map((col) => h('i.dot', { style: { background: col } }))),
    ),
    h('button.star' + (s.favorite ? '.on' : ''), { title: s.favorite ? '取消收藏' : '收藏', html: s.favorite ? ICON.starFill : ICON.star, onclick: (ev) => { ev.stopPropagation(); toggleFav(s); } }),
  );
  thumb(c, keys.map((k) => s.parts[k]));
  return card;
}

// ---------------- 选中与详情 ----------------
let player = null, segRaf = null;
function select(sel) {
  if (UI.sel && sel && UI.sel.type === sel.type && UI.sel.id === sel.id) return;
  stopReal();
  UI.sel = sel;
  $$('.card.sel').forEach((c) => c.classList.remove('sel'));
  renderGrid(); renderDetail();
}
function renderDetail() {
  const d = $('#detail');
  player?.destroy(); player = null; segRaf?.(); segRaf = null;
  d.innerHTML = '';
  const sel = UI.sel;
  if (sel?.type === 'effect') { const e = byId(sel.id); if (e) return effectDetail(d, e); }
  if (sel?.type === 'suite') { const s = suiteById(sel.id); if (s) return suiteDetail(d, s); }
  if (sel?.type === 'draft' && UI.draft) return suiteDetail(d, UI.draft, true);
  d.append(h('div.d-empty', h('div.empty-die.big', { html: ICON.die }), h('p', '选择一个灯效或整体光效'), h('p.muted', '单击卡片查看，双击灯效直接编辑。拖动大骰子可以转动视角。')));
}
function stage(d) {
  const cDie = h('canvas.d-die'), cNet = h('canvas.d-net');
  const top = h('div.seg.top-sel', { title: '模拟骰子停下时朝上的面（影响“顶面”类灯位）' }, [1, 2, 3, 4, 5, 6].map((n) => h('button' + (n === 6 ? '.on' : ''), { onclick: (ev) => { player.top = n; $$('button', top).forEach((b) => b.classList.toggle('on', b === ev.currentTarget)); } }, n)));
  const rot = h('button.icon-btn.sm.on', { title: '自动旋转', html: ICON.restart, onclick: () => { player.autoRotate = !player.autoRotate; rot.classList.toggle('on', player.autoRotate); } });
  const wrap = h('div.d-stage', cDie, h('div.d-stage-ui', h('span.lbl', '顶面'), top, rot), cNet);
  d.append(wrap);
  return { cDie, cNet };
}
function transport(extra = []) {
  const pp = h('button.icon-btn', { title: '播放 / 暂停（空格）', html: ICON.pause, onclick: () => { player.playing = !player.playing; pp.innerHTML = player.playing ? ICON.pause : ICON.play; } });
  const re = h('button.icon-btn', { title: '从头播放', html: ICON.restart, onclick: () => { player.restart(); pp.innerHTML = ICON.pause; } });
  return h('div.transport', pp, re, ...extra);
}

function effectDetail(d, e) {
  const a = analyze(e);
  d.append(h('div.d-head',
    h('div.d-kicker', h('span.i', { html: STATE_ICON[e.state] }), stateName(e.state) + '灯效', e.origin ? h('span.muted', ' · ' + e.origin) : null, e.source === 'split' ? h('span.tag', '来自生成库') : null),
    h('div.d-title-row', h('h2', e.name), defBtn(e))));
  const { cDie, cNet } = stage(d);
  const cTl = h('canvas.d-tl');
  player = new Player({ die: cDie, net: cNet, timeline: cTl });
  player.setEffect(e);
  const shakeR = h('input', { type: 'range', min: 0, max: 9, step: 0.1, value: 4, oninput: () => { player.shake = +shakeR.value; player.autoShake = false; autoC.checked = false; } });
  const autoC = h('input', { type: 'checkbox', checked: true, onchange: () => { player.autoShake = autoC.checked; } });
  d.append(transport([a.bound ? h('div.shake-ctl', h('span.lbl', '摇晃强度'), shakeR, h('label.chk', autoC, '自动')) : null]));
  d.append(h('div.tl-wrap.d', cTl));
  d.append(h('div.stats',
    stat('时长', a.infinite ? `持续循环（每轮 ${fmtMs(a.cycle)}）` : fmtMs(a.end)),
    stat('层数', a.layers + ' 层'),
    stat('字节', `${a.bytes} / ${MAX_CLIP}`),
    stat('效果', [...a.types].map((t) => TYPES[t].short).join('、')),
  ));
  if (e.desc) d.append(h('p.d-desc', e.desc));
  if (e.tags?.length) d.append(h('div.tags', e.tags.map((t) => h('span.tag', t))));
  d.append(h('div.d-sec', '灯光层'), h('ol.layer-list', e.layers.map((l) => h('li', h('i.lsw', { style: { background: l.type === 'rainbow' ? 'linear-gradient(90deg,#f33,#fd3,#3f8,#3cf,#93f)' : `linear-gradient(90deg,${(l.keys.length > 1 ? l.keys : [...l.keys, ...l.keys]).map(([t, c]) => `${c} ${t / 2.55}%`).join(',')})` } }), describeLayer(l)))));
  d.append(actionBar(
    [h('button.btn.primary', { onclick: () => editEffect(e) }, h('span.i', { html: ICON.edit }), '编辑'),
      h('button.btn', { title: `放进下方自由组合的「${stateName(e.state)}」位`, onclick: () => putCombo(e.state, e) }, h('span.i', { html: ICON.combo }), '放入组合'),
      h('button.btn.real-btn', { disabled: !Dev.ready(), title: Dev.ready() ? '在实体骰子上播放' : '先在左下角连接实体骰子', onclick: () => realPreview(e) }, h('span.i', { html: ICON.die }), '实体试灯')],
    [['复制一份', ICON.copy, () => duplicateEffect(e)],
      ['导出给游戏', ICON.export, () => exportEffects(e.name, [{ name: e.state, effect: e }])],
      ['删除', ICON.trash, () => deleteEffect(e), 'danger']],
  ));
}
// 「默认预览」：已是默认就显示标记，否则给一个设为默认的按钮
function defBtn(x) {
  if (isDefault(x)) return h('span.def-pill', { title: DEF_TIP }, h('span.i', { html: ICON.check }), '默认预览');
  return h('button.btn.xs.ghost.def-set', { title: DEF_TIP, onclick: () => setDefault(x) }, h('span.i', { html: ICON.pin }), '设为默认预览');
}
// 详情底部固定的操作条：主要操作直接摆出来，次要的收进「更多」
function actionBar(main, more) {
  const menu = h('div.menu', { hidden: true }, more.map(([label, icon, fn, cls]) => h('button.mi' + (cls ? '.' + cls : ''), { onclick: () => { menu.hidden = true; fn(); } }, h('span.i', { html: icon }), label)));
  const moreBtn = h('button.icon-btn.more', { title: '更多操作（复制、导出、删除…）', onclick: (ev) => { ev.stopPropagation(); menu.hidden = !menu.hidden; if (!menu.hidden) setTimeout(() => document.addEventListener('click', () => { menu.hidden = true; }, { once: true })); } }, h('span.i', { html: ICON.more }));
  return h('div.d-actions', main, h('div.more-wrap', moreBtn, menu));
}
const stat = (k, v) => h('div.stat', h('span', k), h('b', v));

function suiteDetail(d, s, draft = false) {
  const keys = PLAY_ORDER.filter((k) => s.parts[k]);
  d.append(h('div.d-head',
    h('div.d-kicker', h('span.i', { html: draft ? ICON.combo : ICON.wand }), draft ? '自由组合（未保存）' : s.kind === 'combo' ? '自由组合的整体光效' : '生成的整体光效', !draft ? h('span.muted', ' · ' + suiteTheme(s)) : null),
    h('div.d-title-row', h('h2', s.name), h('div.d-title-acts', s.kind === 'generated' ? defBtn(s) : null, !draft ? h('button.star.big' + (s.favorite ? '.on' : ''), { title: s.favorite ? '取消收藏' : '收藏', html: s.favorite ? ICON.starFill : ICON.star, onclick: () => toggleFav(s) }) : null)),
    s.desc ? h('p.d-desc', s.desc) : null));
  const { cDie, cNet } = stage(d);
  player = new Player({ die: cDie, net: cNet });
  // 分段条：连贯演示的进度 / 点某段单独看
  const total = keys.reduce((n, k) => n + SEQ_MS[k], 0);
  const segs = keys.map((k) => h('button.segm', { style: { flex: SEQ_MS[k] / total }, dataset: { k }, title: '单独预览' + stateName(k), onclick: () => playPart(k) }, h('i.fillp'), h('span', stateName(k))));
  const showBtn = s.parts.show ? h('button.segm.show', { dataset: { k: 'show' }, onclick: () => playPart('show') }, h('i.fillp'), h('span.i', { html: ICON.show }), '演出') : null;
  const seqBtn = h('button.btn.sm', { onclick: () => playSeq() }, h('span.i', { html: ICON.play }), '连贯演示');
  const segBar = h('div.segbar', h('div.segs', segs), showBtn);
  const mode = h('div.d-mode');
  d.append(segBar, transport([seqBtn, mode]));
  function mark(k) { [...segs, showBtn].forEach((b) => b && b.classList.toggle('on', b.dataset.k === k)); }
  function playSeq() {
    player.setSequence(s.parts); player.loop = true;
    mode.textContent = '连贯演示：拿起 → 摇晃 → 抛出 → 落地 → 展示结果';
    player.onSeg = (k) => { mark(k); if (UI.realSync === s.id) Dev.play(k).catch(() => {}); };
  }
  function playPart(k) {
    player.onSeg = null; player.setEffect(s.parts[k]); player.loop = true; mark(k);
    mode.textContent = '单独预览：' + stateName(k);
    $$('.fillp', segBar).forEach((f) => { f.style.width = '0'; });
    if (UI.realSync === s.id) Dev.play(k).catch(() => {});
  }
  playSeq();
  segRaf = onFrame(() => {
    if (!player) return;
    if (player.mode === 'seq') {
      let acc = 0;
      keys.forEach((k, i) => {
        const f = segs[i].querySelector('.fillp');
        const p = Math.max(0, Math.min(1, (player.t - acc) / SEQ_MS[k]));
        f.style.width = (p * 100) + '%'; acc += SEQ_MS[k];
      });
    }
  });

  // 实体骰子
  const libB = libraryBytes(PART_KEYS.filter((k) => s.parts[k]).map((k) => s.parts[k]));
  const realBox = h('div.real');
  const renderReal = () => {
    realBox.innerHTML = '';
    if (!Dev.ready()) { realBox.append(h('p.muted', h('span.i', { html: ICON.bt }), '连接实体骰子后，可以在骰子上连贯演示，或用真实的拿起 / 摇晃 / 抛出驱动这套灯光（联动测试）。')); return; }
    realBox.append(
      h('button.btn.sm' + (UI.realSync === s.id ? '.on' : ''), { onclick: async () => {
        if (UI.realSync === s.id) { stopReal(); renderReal(); return; }
        try {
          stopReal();
          const entries = {}; PART_KEYS.forEach((k) => { if (s.parts[k]) entries[k] = s.parts[k]; });
          if (libB > MAX_LIB) delete entries.show;
          await Dev.install(entries); UI.realSync = s.id; playSeq(); player.restart(); toast('实体骰子同步演示中'); renderReal();
        } catch (err) { toast(err.message, 'err'); }
      } }, h('span.i', { html: ICON.die }), UI.realSync === s.id ? '停止同步' : '实体同步演示'),
      h('button.btn.sm' + (UI.linkOn ? '.on' : ''), { onclick: async () => {
        if (UI.linkOn) { stopReal(); renderReal(); return; }
        try {
          stopReal();
          await Dev.startLink(s.parts, (k) => { if (k) playPart(k); });
          UI.linkOn = true; player.setEffect(null); mode.textContent = '联动测试：拿起、摇晃、抛出实体骰子试试'; mark(''); renderReal();
        } catch (err) { toast(err.message, 'err'); }
      } }, h('span.i', { html: ICON.link }), UI.linkOn ? '结束联动测试' : '联动测试'),
      h('span.muted.xs', `整套 ${libB} / ${MAX_LIB} 字节` + (libB > MAX_LIB ? '（超出，演出不装入）' : '')),
    );
  };
  renderReal();
  d.append(realBox);

  // 拆分：六个部分
  d.append(h('div.d-sec', h('span.i', { html: ICON.split }), '拆分', h('em', draft ? '组合里的各个部分' : '把喜欢的状态灯效移入对应的状态库')));
  const rows = h('div.parts');
  for (const k of PART_KEYS) {
    const p = s.parts[k];
    if (!p) { if (draft) rows.append(h('div.part.emptyp', h('span.i', { html: STATE_ICON[k] }), h('span', stateName(k) + '：未选择，库里也没有默认预览'))); continue; }
    const c = h('canvas.pthumb');
    const movedId = s.moved?.[k], moved = movedId && byId(movedId);
    const acts = [];
    acts.push(h('button.icon-btn.sm', { title: '预览这一段', html: ICON.eye, onclick: () => playPart(k) }));
    if (!draft) acts.push(h('button.icon-btn.sm', { title: '编辑这一段', html: ICON.edit, onclick: () => openEditor(p, { title: `编辑 ${s.name} · ${stateName(k)}`, lockState: true, allowShow: true, onSave: (ne) => { s.parts[k] = ne; commit(); renderDetail(); renderGrid(); } }) }));
    if (k === 'show') acts.push(h('span.muted.xs.note', '演出灯效只属于整体光效'));
    else if (s.kind === 'combo') acts.push(h('span.muted.xs.note', '来自状态库'));
    else if (draft && !UI.combo[k]) acts.push(h('span.muted.xs.note', '默认预览补位'));
    else if (draft) acts.push(h('button.icon-btn.sm', { title: '从组合移除（改用默认预览）', html: ICON.x, onclick: () => { delete UI.combo[k]; commit(); refreshDraft(); } }));
    else if (moved) acts.push(h('button.btn.xs.ghost', { title: '在状态库中查看', onclick: () => go('state:' + k, { type: 'effect', id: moved.id }) }, '已入库 →'));
    else acts.push(h('button.btn.xs', { title: '复制一份到' + stateName(k) + '灯效库', onclick: () => { moveToState(s, k); renderDetail(); } }, h('span.i', { html: ICON.move }), '移入库'));
    if (k === 'show' && !draft) acts.push(h('button.icon-btn.sm', { title: '放入自由组合的演出位', html: ICON.combo, onclick: () => putCombo('show', p) }));
    rows.append(h('div.part', c, h('div.p-body', h('div.p-name', h('span.i', { html: STATE_ICON[k] }), stateName(k), h('b', p.name.replace(s.name + '·', ''))), h('div.p-meta', (p.desc || '') + ` · ${effectBytes(p)}B`)), h('div.p-acts', acts)));
    thumb(c, p);
  }
  d.append(rows);

  // 操作
  const exportAll = () => exportEffects(s.name, PART_KEYS.filter((k) => s.parts[k]).map((k) => ({ name: k, effect: s.parts[k], label: stateName(k) + '：' + s.parts[k].name })));
  if (draft) {
    d.append(actionBar(
      [h('button.btn.primary', { onclick: saveCombo, disabled: !PART_KEYS.some((k) => UI.combo[k]) }, h('span.i', { html: ICON.starFill }), '保存到收藏'),
        h('button.btn', { onclick: exportAll }, h('span.i', { html: ICON.export }), '导出')],
      [['清空组合', ICON.trash, async () => { if (await confirmBox('清空组合', '把自由组合里已选的灯效全部清空？')) { UI.combo = {}; commit(); renderTray(); UI.sel = null; renderDetail(); } }, 'danger']],
    ));
  } else {
    const unmoved = s.kind === 'combo' ? [] : PLAY_ORDER.filter((k) => s.parts[k] && !(s.moved?.[k] && byId(s.moved[k])));
    d.append(actionBar(
      [s.kind === 'combo' ? h('button.btn.primary', { onclick: exportAll }, h('span.i', { html: ICON.export }), '导出给游戏') : h('button.btn.primary', { disabled: !unmoved.length, title: '把五个状态灯效各复制一份到对应的状态库', onclick: () => { unmoved.forEach((k) => moveToState(s, k, true)); toast(`已把 ${unmoved.length} 个状态灯效移入状态库`); renderDetail(); } }, h('span.i', { html: ICON.split }), unmoved.length ? `全部拆分入库（${unmoved.length}）` : '已全部拆分入库'),
        h('button.btn', { title: '放进下方自由组合，再替换其中的状态', onclick: () => { for (const k of PART_KEYS) if (s.parts[k]) UI.combo[k] = clone(s.parts[k]); commit(); renderTray(); toast('已把整套放入自由组合，可以替换其中的状态'); } }, h('span.i', { html: ICON.combo }), '整套放入组合')],
      [s.kind === 'generated' ? ['同主题再生成一套', ICON.wand, () => regenerate(s)] : null,
        ['重命名', ICON.edit, async () => { const n = await promptBox('重命名', '名称', s.name); if (n) { s.name = n; commit(); renderGrid(); renderDetail(); } }],
        s.kind === 'combo' ? null : ['导出给游戏', ICON.export, exportAll],
        ['删除', ICON.trash, () => deleteSuite(s), 'danger']].filter(Boolean),
    ));
  }
}

// ---------------- 操作 ----------------
function createEffect(st) {
  openEditor(newEffect(st, { name: '新的' + stateName(st) + '灯效' }), { title: '新建' + stateName(st) + '灯效', onSave: (e) => {
    e.id = uid(); e.source = 'manual'; e.origin = e.origin || ''; e.createdAt = Date.now();
    DB.effects.push(e); commit();
    if (UI.view !== 'state:' + e.state) go('state:' + e.state, { type: 'effect', id: e.id }); else { UI.sel = { type: 'effect', id: e.id }; renderGrid(); renderDetail(); }
    toast('已添加到' + stateName(e.state) + '灯效库');
  } });
}
function editEffect(e) {
  openEditor(e, { onSave: (ne) => {
    const i = DB.effects.findIndex((x) => x.id === e.id);
    if (i < 0) return;
    if (ne.source === 'builtin') ne.source = 'builtin';
    DB.effects[i] = ne; commit();
    if (ne.state !== e.state) { toast('已移到' + stateName(ne.state) + '灯效库'); go('state:' + ne.state, { type: 'effect', id: ne.id }); }
    else { renderGrid(); renderDetail(); toast('已保存'); }
  } });
}
function duplicateEffect(e) {
  const n = { ...clone(e), id: uid(), name: e.name + ' 副本', source: 'manual', createdAt: Date.now(), updatedAt: Date.now() };
  const i = DB.effects.findIndex((x) => x.id === e.id);
  DB.effects.splice(i + 1, 0, n); commit();
  UI.sel = { type: 'effect', id: n.id }; renderGrid(); renderDetail();
  toast('已复制');
}
async function deleteEffect(e) {
  if (!await confirmBox('删除灯效', `确定删除「${e.name}」？\n误删可以在 data/backups 里找回最近的版本。`, { ok: '删除', danger: true })) return;
  const wasDef = isDefault(e);
  DB.effects = DB.effects.filter((x) => x.id !== e.id);
  ensureDefaults();
  UI.sel = defaultSel(UI.view); commit(); renderGrid(); renderDetail(); renderTray();
  toast(wasDef && defaultEffect(e.state) ? `已删除；「${defaultEffect(e.state).name}」成为新的默认预览` : '已删除');
}
async function deleteSuite(s) {
  if (!await confirmBox('删除整体光效', `确定删除「${s.name}」？\n已经移入状态库的灯效不受影响。`, { ok: '删除', danger: true })) return;
  DB.suites = DB.suites.filter((x) => x.id !== s.id);
  ensureDefaults();
  UI.sel = defaultSel(UI.view); stopReal(); commit(); renderGrid(); renderDetail(); renderTray(); toast('已删除');
}
function moveToState(s, k, quiet = false) {
  const p = s.parts[k];
  const e = { ...clone(p), id: uid(), state: k, source: 'split', origin: s.name, tags: [...new Set([...(p.tags || []), s.name])], createdAt: Date.now(), updatedAt: Date.now() };
  DB.effects.push(e);
  s.moved = { ...(s.moved || {}), [k]: e.id };
  commit();
  if (!quiet) toast(`「${e.name}」已移入${stateName(k)}灯效库`);
}
function toggleFav(s) {
  if (s.kind === 'combo' && s.favorite) {
    confirmBox('取消收藏', `「${s.name}」是自由组合保存的整体光效，取消收藏会把它删除。确定吗？`, { ok: '删除', danger: true }).then((ok) => {
      if (!ok) return;
      DB.suites = DB.suites.filter((x) => x.id !== s.id); UI.sel = defaultSel(UI.view); commit(); renderGrid(); renderDetail();
    });
    return;
  }
  s.favorite = !s.favorite; commit();
  renderGrid(); if (UI.sel?.id === s.id) renderDetail();
  toast(s.favorite ? `已收藏「${s.name}」` : '已取消收藏');
}
function regenerate(s) {
  const T = s.theme === 'random' ? randomTheme((Math.random() * 2 ** 31) | 0) : THEMES.find((t) => t.key === s.theme) || THEMES[0];
  const n = generateSuite(T, s.energy ?? 1);
  n.name = uniqueName(n.name);
  DB.suites.push(n); commit();
  UI.sel = { type: 'suite', id: n.id }; renderGrid(); renderDetail();
  toast('已生成「' + n.name + '」');
}
function uniqueName(name) {
  const names = new Set(DB.suites.map((s) => s.name));
  if (!names.has(name)) return name;
  for (let i = 2; ; i++) if (!names.has(`${name} ${i}`)) return `${name} ${i}`;
}

// ---------------- 生成 ----------------
function openGenerate() {
  let theme = 'dance', energy = 1, count = 1;
  const grid = h('div.theme-grid');
  const draw = () => {
    grid.innerHTML = '';
    for (const t of [...THEMES, { key: 'random', name: '随机灵感', desc: '随机配色与编排，每次都不一样', pal: ['#ff5f6d', '#ffc371', '#47e5bc', '#5f8bff'] }]) {
      grid.append(h('button.theme' + (theme === t.key ? '.on' : ''), { onclick: () => { theme = t.key; draw(); } },
        h('div.pal', t.pal.map((c) => h('i', { style: { background: t.key === 'random' ? 'conic-gradient(#f55,#fd5,#5f9,#5bf,#a5f,#f55)' : c } }))),
        h('b', t.name), h('span', t.desc)));
    }
  };
  draw();
  const segE = h('div.seg', ENERGY.map((e) => h('button' + (e.key === energy ? '.on' : ''), { onclick: (ev) => { energy = e.key; $$('button', segE).forEach((b) => b.classList.toggle('on', b === ev.currentTarget)); } }, e.name)));
  const segN = h('div.seg', [1, 3, 6].map((n) => h('button' + (n === count ? '.on' : ''), { onclick: (ev) => { count = n; $$('button', segN).forEach((b) => b.classList.toggle('on', b === ev.currentTarget)); } }, n + ' 套')));
  modal({
    title: '生成整体光效', wide: true, cls: 'gen',
    body: h('div',
      h('p.muted', '每套包含 拿起 · 摇晃 · 抛出 · 落地 · 展示结果 五个状态灯效，外加一段纯观赏的「演出」灯效。同一主题每次生成的编排都不一样。'),
      grid,
      h('div.gen-opts', h('label.field', h('span', '强度'), segE), h('label.field', h('span', '数量'), segN)),
    ),
    actions: [{ label: '取消', value: null }, { label: '生成', primary: true, run: () => {
      const made = [];
      for (let i = 0; i < count; i++) {
        const T = theme === 'random' ? randomTheme((Math.random() * 2 ** 31) | 0) : THEMES.find((t) => t.key === theme);
        const s = generateSuite(T, energy);
        s.name = uniqueName(s.name); s.createdAt = Date.now() + i;
        DB.suites.push(s); made.push(s);
      }
      commit();
      UI.sf.sort = 'new';
      go('suites', { type: 'suite', id: made[0].id });
      toast(`已生成 ${made.length} 套整体光效`);
    } }],
  });
}

// ---------------- 自由组合 ----------------
function putCombo(k, e) {
  UI.combo[k] = clone(e);
  commit(); renderTray();
  toast(`已放入组合：${stateName(k)} · ${e.name}`);
  if (UI.sel?.type === 'draft') refreshDraft();
}
function draftSuite() {
  const parts = {};
  for (const k of PART_KEYS) {
    const fb = k === 'show' ? defaultSuite()?.parts.show : defaultEffect(k);
    if (UI.combo[k] || fb) parts[k] = UI.combo[k] || fb;
  }
  const pal = [...new Set(Object.values(parts).flatMap((p) => analyze(p).colors))].slice(0, 5);
  return { id: 'draft', name: '自由组合', kind: 'draft', desc: '从状态库挑选的灯效', parts, palette: pal, moved: {} };
}
function refreshDraft() { UI.draft = draftSuite(); renderTray(); if (UI.sel?.type === 'draft') renderDetail(); }
async function saveCombo() {
  const name = await promptBox('保存整体光效', '给这套组合起个名字', '我的组合 ' + (DB.suites.filter((s) => s.kind === 'combo').length + 1));
  if (!name) return;
  const d = draftSuite();
  const s = { ...clone(d), id: uid('s'), name: uniqueName(name), kind: 'combo', favorite: true, theme: 'combo', createdAt: Date.now(), desc: '自由组合：' + PLAY_ORDER.filter((k) => d.parts[k]).map((k) => d.parts[k].name).join(' / ') };
  DB.suites.push(s); commit();
  go('favs', { type: 'suite', id: s.id });
  toast('已保存到收藏');
}
function renderTray() {
  const t = $('#tray');
  t.innerHTML = '';
  t.classList.toggle('closed', !UI.trayOpen);
  const n = PART_KEYS.filter((k) => UI.combo[k]).length;
  const toggle = () => { UI.trayOpen = !UI.trayOpen; localStorage.setItem('dice-tray', UI.trayOpen ? '1' : '0'); renderTray(); };
  t.append(h('button.tray-h', { onclick: toggle, title: UI.trayOpen ? '收起自由组合' : '展开自由组合' }, h('span.i', { html: ICON.combo }), h('b', '自由组合'), h('em', n ? `已选 ${n} / 6 · 没选的状态用默认预览补上` : '在灯效上点「+」或「放入组合」；没选的状态用默认预览补上'), h('span.i.chev', { html: ICON.chev })));
  const slots = h('div.slots', { hidden: !UI.trayOpen }, PART_KEYS.map((k) => {
    const e = UI.combo[k];
    const fb = k === 'show' ? defaultSuite()?.parts.show : defaultEffect(k);
    if (!e) return h('button.slot.emptys', { title: (fb ? `现在用默认预览「${fb.name}」补位。` : '') + (k === 'show' ? '演出灯效来自整体光效' : '点这里去' + stateName(k) + '灯效库挑选'), onclick: () => go(k === 'show' ? 'suites' : 'state:' + k) }, h('span.i', { html: STATE_ICON[k] }), h('span.st', h('span', stateName(k)), h('b', fb ? '默认：' + fb.name : '未选择')));
    const mc = mainColor(e);
    return h('div.slot', { style: { '--mc': mc || '#b98cff' }, title: e.name },
      h('i.sdot', { style: { background: mc || 'conic-gradient(#f33,#fd3,#3f8,#3cf,#93f,#f33)' } }),
      h('div.st', h('span', stateName(k)), h('b', e.name)),
      h('button.icon-btn.xs', { title: '移除', html: ICON.x, onclick: () => { delete UI.combo[k]; commit(); refreshDraft(); } }));
  }));
  t.append(slots, h('div.tray-a',
    h('button.btn.sm', { disabled: !PART_KEYS.some((k) => UI.combo[k] || (k === 'show' ? defaultSuite()?.parts.show : defaultEffect(k))), onclick: () => { UI.draft = draftSuite(); stopReal(); UI.sel = { type: 'draft', id: 'draft' }; renderGrid(); renderDetail(); } }, h('span.i', { html: ICON.play }), '预览组合'),
    h('button.btn.sm.primary', { disabled: !n, onclick: saveCombo }, h('span.i', { html: ICON.starFill }), '保存到收藏'),
  ));
}

// ---------------- 实体骰子 ----------------
function stopReal() {
  if (UI.linkOn) { Dev.stopLink(); UI.linkOn = false; }
  if (UI.realSync) { UI.realSync = null; Dev.stop(); }
}
async function realPreview(e) {
  try { stopReal(); await Dev.previewEffect(e); player?.restart(); toast('已在实体骰子上播放「' + e.name + '」'); } catch (err) { toast(err.message, 'err'); }
}
function renderDev() {
  const box = $('#dev');
  box.innerHTML = '';
  const D = Dev.Dev;
  const st = !D.supported ? 'na' : D.state === 'ready' ? (D.busy ? 'busy' : 'on') : D.state === 'connecting' ? 'busy' : 'off';
  box.dataset.s = st;
  box.append(
    h('div.dev-row', h('i.led'), h('div.dev-t', h('b', '实体骰子'), h('span', {
      na: '当前窗口不支持蓝牙', on: (D.name || 'D6V3') + (D.link ? ' · 联动测试中' : ' · 已连接'), busy: D.state === 'connecting' ? '连接中…' : '正在写入灯库…', off: D.die ? '已断开' : '未连接',
    }[st]))),
    st === 'na' ? null : h('div.dev-btns',
      D.state === 'ready' ? h('button.btn.xs.ghost', { onclick: () => { stopReal(); Dev.disconnect(); } }, '断开') :
        h('button.btn.xs', { disabled: st === 'busy', onclick: async () => { try { await Dev.connect(); toast('骰子已连接'); } catch (err) { if (err.name !== 'NotFoundError') toast(err.message, 'err'); } } }, h('span.i', { html: ICON.bt }), D.die ? '重新连接' : '连接骰子')),
  );
  // 详情里的实体按钮跟随连接状态
  $$('#detail .real-btn').forEach((b) => { b.disabled = !Dev.ready(); b.title = Dev.ready() ? '在实体骰子上播放' : '先在左下角连接实体骰子'; });
}
let devState = '';
Dev.Dev.on(() => {
  renderDev();
  const k = Dev.Dev.state;
  if (k !== devState) { devState = k; if (UI.sel?.type === 'suite' || UI.sel?.type === 'draft') { if (Dev.Dev.state !== 'ready') { UI.realSync = null; UI.linkOn = false; } renderDetail(); } }
});

// ---------------- 导出 ----------------
async function exportEffects(title, entries) {
  const total = 36 + entries.reduce((n, x) => n + effectBytes(x.effect), 0);
  const code = exportModule(title, entries);
  let path = '';
  if (!UI.offline) {
    try {
      const r = await fetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: title, ext: '.mjs', content: code }) });
      const d = await r.json(); if (d.error) throw new Error(d.error); path = d.path;
    } catch (err) { toast('写文件失败：' + err.message, 'err'); }
  }
  modal({
    title: '导出给游戏：' + title, wide: true, cls: 'exp',
    body: h('div',
      path ? h('p', '已写入 ', h('code', path)) : null,
      total > MAX_LIB ? h('p.warn', `整套 ${total} 字节，超过骰子单次可装入的 ${MAX_LIB} 字节，请在游戏里分开装入。`) : h('p.muted', `共 ${entries.length} 段 · 整库 ${total} / ${MAX_LIB} 字节，可以一次装进骰子。`),
      h('p.muted', '游戏中：import { lights } from \'./导出的文件.mjs\'; await die.setLights(lights); 然后按状态名播放，例如 die.play(\'' + entries[0].name + '\')。'),
      h('pre.code', code.length > 6000 ? code.slice(0, 6000) + '\n…' : code)),
    actions: [
      { label: '打开导出文件夹', run: async () => { await fetch('/api/open', { method: 'POST', body: JSON.stringify({ which: 'export' }) }).catch(() => {}); return false; } },
      { label: '复制代码', run: async () => { try { await navigator.clipboard.writeText(code); toast('已复制到剪贴板'); } catch (e) { toast('复制失败', 'err'); } return false; } },
      { label: '完成', primary: true },
    ],
  });
}

// ---------------- 设置 / 数据 ----------------
function openSettings() {
  const missing = builtinEffects().filter((b) => !DB.effects.some((e) => e.source === 'builtin' && e.name === b.name && e.state === b.state));
  const fileIn = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
    const f = fileIn.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      const effs = (d.effects || []).map(normalizeEffect), suites = d.suites || [];
      const ids = new Set(DB.effects.map((e) => e.id)), sids = new Set(DB.suites.map((s) => s.id));
      const ne = effs.filter((e) => !ids.has(e.id)), ns = suites.filter((s) => !sids.has(s.id));
      DB.effects.push(...ne); DB.suites.push(...ns); commit(); renderMain(); renderDetail();
      toast(`导入了 ${ne.length} 个灯效、${ns.length} 套整体光效（同 id 的跳过）`);
    } catch (err) { toast('导入失败：' + err.message, 'err'); }
  } });
  const openDir = (which) => fetch('/api/open', { method: 'POST', body: JSON.stringify({ which }) }).catch(() => {});
  modal({
    title: '设置与数据',
    body: h('div.settings',
      h('div.set-row', h('div', h('b', '数据文件'), h('p.muted', '灯光规范库保存在 灯光规范库/data/library.json，每次修改自动保存；旧版本在 data/backups（最多 60 份）。')), h('div.set-btns', h('button.btn.sm', { onclick: () => openDir('data') }, h('span.i', { html: ICON.folder }), '打开数据文件夹'), h('button.btn.sm', { onclick: () => openDir('backups') }, '打开备份'))),
      h('div.set-row', h('div', h('b', '导出文件'), h('p.muted', '「导出」生成的 .mjs 在 灯光规范库/导出/，游戏可以直接 import。')), h('div.set-btns', h('button.btn.sm', { onclick: () => openDir('export') }, h('span.i', { html: ICON.folder }), '打开导出文件夹'))),
      h('div.set-row', h('div', h('b', '备份 / 迁移'), h('p.muted', '把整个规范库存成一个 JSON，或从 JSON 合并进来（同 id 的条目跳过）。')), h('div.set-btns',
        h('button.btn.sm', { onclick: async () => { const r = await fetch('/api/export', { method: 'POST', body: JSON.stringify({ name: '灯光规范库-整库-' + new Date().toISOString().slice(0, 10), ext: '.json', content: JSON.stringify(DB, null, 1) }) }); const d = await r.json(); toast('已导出到 ' + (d.file || '')); } }, '导出整库 JSON'),
        h('button.btn.sm', { onclick: () => fileIn.click() }, '从 JSON 导入'), fileIn)),
      h('div.set-row', h('div', h('b', '外观'), h('p.muted', '白天模式适合明亮环境，夜晚模式看灯光更清楚。左下角也可以切换。')), h('div.set-btns', themeSwitch())),
      h('div.set-row', h('div', h('b', '内置灯效包'), h('p.muted', missing.length ? `从 幸运7、真心话大冒险、七上八下、画甲虫 收集的 ${builtinEffects().length} 个灯效，库里还没有的 ${missing.length} 个可以一次载入（不改动现有灯效和默认预览）。` : '内置灯效包已经全部在库里。')), h('div.set-btns', h('button.btn.sm', { disabled: !missing.length, onclick: () => { DB.effects.push(...missing); commit(); renderNav(); renderMain(); toast(`载入了 ${missing.length} 个内置灯效`); } }, '载入内置灯效包'))),
      h('div.set-row', h('div', h('b', '关于预览'), h('p.muted', '电脑上的骰子是按同一份规范计算的模拟效果：灯位按示意排布，随机闪点、摇晃联动为近似。导出的字节与骰子固件的 V9 原生动画格式一致，最终以实体骰子为准。'))),
    ),
    actions: [{ label: '关闭', primary: true }],
  });
}

// ---------------- 启动 ----------------
// ---------------- 白天 / 夜晚 ----------------
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('dice-theme', t);
  $$('.theme-sw button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
}
function themeSwitch() {
  const cur = document.documentElement.dataset.theme || 'dark';
  return h('div.seg.theme-sw', [['light', ICON.sun, '白天'], ['dark', ICON.moon, '夜晚']].map(([t, icon, label]) => h('button' + (cur === t ? '.on' : ''), { dataset: { t }, title: label + '模式', onclick: () => setTheme(t) }, h('span.i', { html: icon }), label)));
}
window.addEventListener('storage', (e) => { if (e.key === 'dice-theme' && e.newValue) setTheme(e.newValue); });

document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input,textarea,select') || $('#modal-root').children.length) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { // 左右方向键：上一个 / 下一个
    const cards = $$('#grid .card'), i = cards.findIndex((c) => c.classList.contains('sel'));
    const nx = cards[Math.max(0, Math.min(cards.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))];
    if (nx && nx !== cards[i]) { e.preventDefault(); nx.click(); nx.scrollIntoView({ block: 'nearest' }); }
  }
  if (e.key === ' ' && player) { e.preventDefault(); player.playing = !player.playing; const b = $('#detail .transport .icon-btn'); if (b) b.innerHTML = player.playing ? ICON.pause : ICON.play; }
  if (e.key === '/') { e.preventDefault(); $('#q')?.focus(); }
});
$('#btn-settings').addEventListener('click', openSettings);
$('#theme-slot').append(themeSwitch());
$('#btn-settings').innerHTML = ICON.gear + '<span>设置</span>';

await load();
UI.sel = defaultSel(UI.view);
renderNav(); renderMain(); renderDetail(); renderTray(); renderDev();
// 和本地服务保持一条连接：所有窗口都关掉后，后台服务自动退出
if (!UI.offline && typeof EventSource !== 'undefined') new EventSource('/api/live');
setSave('ok');
window.__LIB = { DB, UI, Dev };
