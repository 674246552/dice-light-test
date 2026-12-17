import { h, $, $$, ICON, fmtMs, toast, promptBox, modal, confirmBox, renameButton } from './ui.mjs';
import { thumb } from './player.mjs';
import { KIND_NAMES, colorTags, matches } from './catalog.mjs';
import { splitTags } from './resources.mjs';
import { themeSlots, themePartIndices, encodeTheme } from './theme.mjs';
import { STATES, PART_KEYS, PLAY_ORDER, stateName, analyze, describeLayer, MAX_CLIP, newEffect, newLayer } from './engine.mjs';
import { openEditor } from './editor.mjs';
import { draggable, dropZone } from './drag.mjs';
import { confirmDeletion, deleteTools } from './deletion.mjs';

const PAGE = 36;
export const FAMILY_COLOR = { 红: '#ff4545', 橙: '#ff8a1f', 黄: '#ffd21f', 绿: '#39d97b', 青: '#22d3d3', 蓝: '#468aff', 紫: '#a676ff', 粉: '#ff6aa8', 白: '#f1f1f1', 彩虹: 'conic-gradient(#f33,#fd3,#3f8,#3cf,#93f,#f33)' };
const colors = (a) => a.autoTags.filter((t) => colorTags.includes(t));
const swatch = (tag) => h('i.dot', { title: tag, style: { background: FAMILY_COLOR[tag.replace(/色$/, '')] } });
const icon = (key) => h('span.i', { html: ICON[key] });
const filter = () => ({ kind: '', scope: '', colors: new Set(), tags: new Set(), page: 0, expanded: false });
const isTheme = (a) => a.kind === 'theme';
const sourceLabel = (a) => a.local ? '我的资源' : a.historical ? '历史备份' : a.fromZip ? '压缩包' : a.folderAlias || '';
const menuBtn = (label, key, run, primary = false) => h('button.btn' + (primary ? '.primary' : ''), { onclick: run }, icon(key), label);
const canClassify = (d) => !!d.item;
const field = (name, input) => h('label.field', h('span', name), input);
const typeOptions = [['', '全部类型'], ['firmware', '原生灯效'], ['sequence', '序列'], ['frames', '帧动画']];
const scopes = [['', '全部来源'], ['starred', '已收藏'], ['local', '我的资源'], ['current', '当前版本'],
  ['zip', '压缩包'], ['history', '历史备份'], ['archived', '已归档']];
const selectBox = (title, choices, val, change) => h('select.inp.sm', { title, 'aria-label': title, onchange: (ev) => change(ev.target.value) },
  choices.map(([v, text]) => h('option', { value: v, selected: v === val }, text)));

// 只关闭浮层，保留所在页、卡片位置和当前预览。
function dismissFilters(focus = false) {
  const btn = $('#asset-filter-btn[aria-expanded="true"]');
  if (!btn) return;
  btn.click();
  if (focus) btn.focus();
}
document.addEventListener('pointerdown', (ev) => {
  if (!ev.target.closest('#asset-filter-panel, #asset-filter-btn')) dismissFilters();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !$('#modal-root').children.length) dismissFilters(true);
});

export function createGallery({ lib, UI, commit, commitDeletion, go, select, renderDetail, preview, actionBar,
  addToState, splitTheme, putCombo, putSuite, createTheme, tryAsset, openFiles, exportFile, exportEffects }) {
  const filters = { assets: filter(), themes: filter() };
  let editing = null, targetSlot = 0, top = 6, activeTrial, deletion;
  const selected = (a) => ({ type: 'resource', id: a.id });
  const all = () => [...lib.items.values()].filter(a => !a.deleted);
  const items = (themes) => all().filter((a) => isTheme(a) === themes);
  const count = (themes) => items(themes).filter((a) => !a.archived).length;
  const active = () => UI.view === 'assets' || UI.view === 'themes';
  function setPreview(show) {
    $('#app').classList.toggle('library-wide', !show);
    const btn = $('#toggle-preview');
    if (btn) {
      const label = show ? '收起预览，展开资源库' : '显示预览';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-expanded', String(show));
      btn.classList.toggle('on', !show);
    }
  }
  const showPreview = () => setPreview(true);
  function navigate(view) {
    if (editing) filters.assets = filter();
    if (active()) filters[UI.view].expanded = false;
    if (!filters[view]) showPreview();
    editing = null; deletion = null; top = 6;
    if (filters[view]) filters[view].page = 0;
  }
  function resetFilters() {
    UI.q = ''; filters[UI.view] = filter();
    if (editing) filters.assets.kind = 'firmware';
    main(); syncSelection();
  }
  function filtered() {
    const f = filters[UI.view];
    return items(UI.view === 'themes').filter((a) => matches(a, f, UI.q))
      .sort((a, b) => b.local - a.local);
  }
  const first = () => {
    const a = filtered()[0];
    return a ? selected(a) : null;
  };
  function show(a) {
    const view = isTheme(a) ? 'themes' : 'assets';
    filters[view] = filter();
    if (a.archived) filters[view].scope = 'archived';
    go(view, selected(a));
    const i = filtered().indexOf(a);
    filters[view].page = Math.max(0, Math.floor(i / PAGE));
    grid();
    $('#grid .sel')?.scrollIntoView({ block: 'nearest' });
  }
  function choose(a) {
    if (editing) return replace(a);
    if (UI.sel?.id !== a.id) top = 6;
    select(selected(a));
  }
  function update(a, patch) {
    const scroll = $('#grid').scrollTop;
    lib.change(a, patch);
    commit(); main(); renderDetail();
    if (UI.sel?.type === 'resource') syncSelection();
    $('#grid').scrollTop = scroll;
  }
  function nameButton(a, showName = false) {
    return renameButton(a, isTheme(a) ? '主题' : '灯效', rename, showName);
  }
  function rename(a, name) {
    lib.change(a, { name });
    commit();
    grid();
    // 只更新名称，保留当前的播放进度、顶面和试灯状态。
    if (UI.sel?.type !== 'resource') return;
    if (UI.sel.id === a.id) $('#detail h2').replaceChildren(nameButton(a, true));
    for (const row of $$('#detail .clip-row')) {
      if (row.dataset.id !== a.id) continue;
      $('b', row).textContent = name;
      row.title = $('.p-name', row).textContent + ' · ' + name;
    }
    syncSelection();
  }
  function favorite(a) {
    return h('button.star' + (a.favorite ? '.on' : ''), {
      title: a.favorite ? '取消收藏' : '收藏', 'aria-pressed': String(!!a.favorite),
      html: a.favorite ? ICON.starFill : ICON.star,
      onclick: (ev) => { ev.stopPropagation(); update(a, { favorite: !a.favorite }); },
    });
  }
  function assign(a, tag) {
    if (!a.tags?.includes(tag)) update(a, { tags: [...a.tags || [], tag] });
    toast('已标记「' + tag + '」');
  }
  async function newTag() {
    const raw = await promptBox('新建分类标签', '输入标签，用空格或逗号分隔多个标签');
    if (!raw) return;
    lib.data.tags = [...new Set([...lib.data.tags, ...splitTags(raw)])];
    commit(); main();
    const strip = $('.custom-tags');
    strip.scrollLeft = strip.scrollWidth;
  }
  async function removeTag(tag) {
    if (!await confirmBox('删除分类标签', '从所有灯效与主题中移除「' + tag + '」标签？资源会保留。', { danger: true, ok: '移除' })) return;
    for (const a of all()) if (a.tags?.includes(tag)) lib.change(a, { tags: a.tags.filter((t) => t !== tag) });
    lib.data.tags = lib.data.tags.filter((t) => t !== tag);
    for (const f of Object.values(filters)) f.tags.delete(tag);
    commit(); main(); renderDetail();
  }
  async function removeResources(targets) {
    const themes = UI.view === 'themes';
    const note = themes ? '灯效库中的灯效和已拆分的副本都会保留。' : '已有主题、序列和组合仍可正常播放。';
    if (!await confirmDeletion(themes ? '主题' : '灯效', targets, note)) return;
    const scroll = $('#grid').scrollTop, page = filters[UI.view].page, sel = UI.sel;
    const index = $$('#grid .card').findIndex(c => c.classList.contains('sel'));
    const undo = lib.remove(targets);
    commitDeletion();
    deletion = null;
    main();
    if (UI.sel?.type === 'resource') syncSelection(Math.max(0, index));
    $('#grid').scrollTop = scroll;
    const grid = $('#grid'), next = UI.sel;
    toast('已删除 ' + targets.length + (themes ? ' 套主题' : ' 个灯效'), '', () => {
      undo();
      commitDeletion();
      if (active()) {
        const restore = grid.isConnected && UI.sel === next && sel?.type === 'resource';
        if (restore) { filters[UI.view].page = page; UI.sel = sel; }
        main();
        if (!editing && UI.sel?.type !== 'draft') syncSelection();
        renderDetail();
        if (restore) $('#grid').scrollTop = scroll;
      }
      toast('已撤销删除');
    });
  }
  function main() {
    const themes = UI.view === 'themes', f = filters[UI.view], box = $('#main-inner');
    const title = editing ? '替换主题灯效' : themes ? '主题库' : '灯效库';
    const add = menuBtn('导入', 'plus', openFiles);
    if (!editing) deletion ??= deleteTools(themes ? '主题' : '灯效', removeResources, true);
    add.title = '导入或拖入 .diceanim、.dicecfg 文件';
    const refresh = () => {
      const position = $('.custom-tags').scrollLeft, scroll = $('#asset-filter-panel').scrollTop;
      f.page = 0; main(); syncSelection();
      $('.custom-tags').scrollLeft = position;
      $('#asset-filter-panel').scrollTop = scroll;
    };
    const n = f.colors.size + f.tags.size + Number(!!f.scope) + Number(!!f.kind && !editing);
    const q = h('input#q', { type: 'search', value: UI.q, 'aria-label': '搜索资源', placeholder: '搜索名称、编号、标签…', oninput: (ev) => {
      UI.q = ev.target.value; f.page = 0; grid(); $('#grid').scrollTop = 0; syncSelection();
    } });
    function option(tag, isColor = false) {
      const set = isColor ? f.colors : f.tags;
      return h('button.chip' + (isColor ? '.hue' : '') + (set.has(tag) ? '.on' : ''), {
        title: tag, 'aria-label': tag, 'aria-pressed': String(set.has(tag)),
        onclick: () => { if (set.has(tag)) set.delete(tag); else set.add(tag); refresh(); },
      }, isColor ? swatch(tag) : tag);
    }
    const panel = h('section#asset-filter-panel', { hidden: !f.expanded, 'aria-label': '筛选条件' });
    const toggle = h('button.btn.sm.fbtn#asset-filter-btn' + (f.expanded || n ? '.on' : ''), {
      title: '按类型、来源和特征筛选', 'aria-expanded': String(f.expanded), 'aria-controls': panel.id,
      onclick: () => {
        f.expanded = !f.expanded;
        panel.hidden = !f.expanded;
        toggle.setAttribute('aria-expanded', String(f.expanded));
        toggle.classList.toggle('on', f.expanded || n > 0);
      },
    }, icon('filter'), '筛选', n ? h('span.n', n) : null);
    const traits = [...new Set(items(themes).filter((a) => !f.kind || a.kind === f.kind).flatMap((a) => a.autoTags))].filter((t) =>
      !colorTags.includes(t) && !['帧动画', '序列'].includes(t));
    panel.append(h('div.frow',
      themes || editing ? null : selectBox('动画类型', typeOptions, f.kind, v => { f.kind = v; refresh(); }),
      selectBox('筛选资源', scopes, f.scope, v => { f.scope = v; refresh(); }),
      h('button.link', { onclick: resetFilters }, '重置'),
      h('button.icon-btn.sm', { title: '收起筛选 (Esc)', html: ICON.x, onclick: () => dismissFilters(true) })),
      h('div.frow.traits', h('b', '特征'), traits.sort((a, b) => a.localeCompare(b, 'zh')).map(t => option(t))));
    const custom = [...new Set([...lib.data.tags, ...all().flatMap((a) => a.tags || [])])];
    const activeFilter = (key, choices) => h('button.chip.on', { title: '清除此条件', onclick: () => { f[key] = ''; refresh(); } },
      choices.find(([v]) => v === f[key])[1], icon('x'));
    const tags = h('div.custom-tags', {
      onwheel: ev => {
        if (ev.deltaX || ev.ctrlKey || tags.scrollWidth <= tags.clientWidth) return;
        ev.preventDefault(); tags.scrollLeft += ev.deltaY;
      },
    }, !editing && f.kind ? activeFilter('kind', typeOptions) : null, f.scope ? activeFilter('scope', scopes) : null,
      [...f.tags].filter(t => !custom.includes(t)).map(t => option(t)),
      custom.map((t) => dropZone(h('span.tag-holder', option(t),
        h('button.icon-btn.xs', { title: '删除分类标签 ' + t, html: ICON.x, onclick: () => removeTag(t) })), canClassify, ({ item }) => assign(item, t))));
    const group = h('div.asset-filters',
      h('div.hues', { 'aria-label': '按颜色筛选', role: 'group' }, colorTags.map(t => option(t, true))),
      h('span.fsep'), tags,
      h('button.link.new-tag', { onclick: newTag, title: '新建标签后，可拖入卡片分类' }, icon('plus'), '新建标签'),
      n ? h('button.icon-btn.sm', { title: '清空筛选', onclick: resetFilters, html: ICON.x }) : null);
    const wide = h('button.icon-btn#toggle-preview', {
      'aria-controls': 'detail', html: ICON.panel, onclick: () => setPreview($('#app').classList.contains('library-wide')),
    });
    box.replaceChildren(h('header.assets-head', { translate: 'no' },
      h('div.assets-tools', h('h1', title), h('div.search', icon('search'), q), toggle,
        editing ? menuBtn('完成编辑', 'check', () => show(editing), true) :
          [deletion.toolbar, add, themes ? menuBtn('从组合新建', 'combo', () => createTheme(), true) : null, wide]),
      group, panel), h('div#grid.asset-grid'), h('div#pagination', { translate: 'no' }));
    setPreview(editing || !$('#app').classList.contains('library-wide'));
    grid();
  }
  function syncSelection(index = 0) {
    if (editing || $('#grid .sel')) return;
    const cards = $$('#grid .card'), card = cards[Math.min(index, cards.length - 1)];
    if (card) choose(lib.get(card.dataset.id));
    else { UI.sel = null; renderDetail(); }
  }
  function grid() {
    const f = filters[UI.view], list = filtered(), pages = Math.max(1, Math.ceil(list.length / PAGE));
    const box = $('#grid');
    f.page = Math.min(f.page, pages - 1);
    const start = f.page * PAGE;
    box.className = 'asset-grid ' + (UI.view === 'themes' ? 'grid-suite' : 'grid-fx');
    box.replaceChildren(...list.slice(start, start + PAGE).map(card));
    if (!editing) deletion.bind(box, list);
    if (!list.length) box.append(h('div.empty', h('div.empty-die', { html: ICON.search }),
      h('p', '没有匹配的资源'), h('button.btn.sm', { onclick: resetFilters }, '清空条件')));
    const turn = (p) => { f.page = p; grid(); box.scrollTop = 0; syncSelection(); };
    const pageBtn = (label, icon, page) => h('button.icon-btn.sm', {
      title: label, 'aria-label': label, html: icon, disabled: page < 0 || page >= pages, onclick: () => turn(page),
    });
    $('#pagination').replaceChildren(h('span', list.length ? (start + 1) + '–' + Math.min(list.length, start + PAGE) + ' / ' + list.length + (UI.view === 'themes' ? ' 套主题' : ' 个灯效') : '0 条'),
      pageBtn('上一页', ICON.up, f.page - 1),
      selectBox('跳转到页', Array.from({ length: pages }, (_, i) => [String(i), '第 ' + (i + 1) + ' 页']), String(f.page), (v) => turn(+v)),
      pageBtn('下一页', ICON.down, f.page + 1));
  }
  function card(a) {
    const theme = isTheme(a), c = h('canvas.' + (theme ? 'strip' : 'thumb'));
    const palette = colors(a), color = palette.find((t) => t !== '彩虹');
    const stamp = sourceLabel(a);
    let content, meta, payload;
    if (theme) {
      const parts = lib.parts(a);
      const keys = PART_KEYS.filter((k) => parts[k]);
      const list = keys.length ? keys.map((k) => parts[k]) : a.clips.slice(0, 5).map(lib.effect);
      if (list.length) thumb(c, list);
      content = h('div.strip-wrap', list.length ? c : h('div.blank-strip', icon('result'), '设备默认点数'),
        h('div.strip-lbl', keys.map((k) => h('span', stateName(k)))));
      meta = a.clips.length + ' 段' + (a.description ? ' · ' + a.description : '');
      payload = { type: 'theme', item: a, getParts: () => lib.parts(a, UI.sel?.id === a.id ? top : 6) };
    } else {
      const clip = lib.preview(a);
      thumb(c, clip);
      const native = a.kind === 'firmware';
      const info = native ? analyze(clip) : null;
      meta = native ? (info.infinite ? '循环' : fmtMs(info.end)) + ' · ' + info.layers + ' 层' :
        fmtMs(a.durationMs ?? clip.duration) + ' · ' + (a.steps ? a.steps.length + ' 段' : a.fps + ' FPS');
      content = h('div.thumb-wrap', c, h('div.badges', h('span.badge.txt', a.alias || KIND_NAMES[a.kind]),
        !native && a.alias ? h('span.badge.txt', KIND_NAMES[a.kind]) : null));
      payload = { type: native ? 'effect' : 'portable', item: a, effect: native ? clip : null };
    }
    const label = [a.alias, a.name, a.description].filter(Boolean).join(' · ');
    return draggable(h('div.card.asset' + (theme ? '.suite' : '.fx') + (UI.sel?.id === a.id ? '.sel' : ''), {
      title: label + (theme || editing ? '' : '\n双击从头播放，并在已选骰子上试灯'), role: 'button', tabindex: 0, dataset: { id: a.id },
      onclick: () => choose(a), ondblclick: ev => {
        if (editing || ev.currentTarget.classList.contains('picking') || ev.target.closest('button') || UI.sel?.id !== a.id) return;
        showPreview();
        if (!theme) activeTrial?.(true);
      }, onkeydown: (ev) => { if (ev.key === 'Enter' && ev.target === ev.currentTarget) choose(a); },
      style: { '--mc': color ? FAMILY_COLOR[color.replace(/色$/, '')] : '#ab74ff' },
    }, content, h('div.c-body', h('div.c-name', theme ? h('span.code', a.alias) : null, h('b', a.name), nameButton(a)),
      h('div.c-meta', [stamp, meta].filter(Boolean).join(' · ')),
      h('div.c-sw', palette.map(swatch), (a.tags || []).slice(0, 2).map((t) => h('span.tag', t)))),
      favorite(a)), payload);
  }
  function editInfo(a) {
    const inp = h('input.inp', { value: a.name });
    const tagBox = h('input.inp', { value: (a.tags || []).join('，'), placeholder: '用空格或逗号分隔' });
    const alias = h('input.inp', { value: a.alias || '' });
    modal({ title: '编辑名称和标签', body: h('div.resource-form', field('名称', inp),
      isTheme(a) ? field('固件别名（最多 15 个 UTF-8 字节）', alias) : null,
      field('自定义标签', tagBox), h('div.tags', a.autoTags.map((t) => h('span.tag', t))),
      h('p.muted.xs', '自动标签由颜色、图层和播放参数生成。')),
      actions: [{ label: '取消', value: null }, { label: '保存', primary: true, run: () => {
        const name = inp.value.trim(), tags = splitTags(tagBox.value);
        if (!name) { toast('请输入名称', 'err'); return false; }
        const patch = { name, tags };
        if (isTheme(a)) {
          patch.alias = alias.value.trim();
          try { encodeTheme({ ...a, ...patch }, lib.bytes); } catch (err) { toast(err.message, 'err'); return false; }
        }
        lib.data.tags = [...new Set([...lib.data.tags, ...tags])];
        update(a, patch);
      } }] });
  }
  function tagInfo(a) {
    return h('div.asset-tags', h('div.tags', [...a.tags || [], ...a.autoTags].map((tag) => {
      const color = colorTags.includes(tag);
      return h('button.tag' + (a.tags?.includes(tag) ? '.own' : ''), { title: '按此标签筛选', onclick: () => {
        const f = filters[UI.view];
        (color ? f.colors : f.tags).add(tag); f.page = 0; main(); syncSelection();
      } }, color ? swatch(tag) : null, tag);
    })), h('button.link', { onclick: () => editInfo(a) }, '编辑标签'));
  }
  function provenance(a) {
    const names = [...new Set([a.alias, ...a.aliases || [], a.otherAlias, a.resultAlias].filter(Boolean))];
    const paths = [...new Set([a.source, ...a.sources || []].filter(Boolean))];
    return h('details.provenance', h('summary', '来源与别名'), h('p', names.join(' · ')), paths.map((p) => h('div', p)));
  }
  function archive(a) {
    lib.change(a, { archived: !a.archived });
    commit();
    if (editing) go('themes');
    else { main(); syncSelection(); }
    toast(a.archived ? '已归档，可在「已归档」中恢复' : '已恢复');
  }
  function more(a) {
    const menu = [['编辑名称和标签', ICON.edit, () => editInfo(a)],
      ['导出 ' + (isTheme(a) ? '.dicecfg' : '.diceanim'), ICON.export, () => exportFile(a)],
      [a.archived ? '恢复到库' : '归档', ICON.folder, () => archive(a)]];
    if (!editing) menu.push([isTheme(a) ? '删除主题' : '删除灯效', ICON.trash, () => removeResources([a]), 'danger']);
    return menu;
  }
  function head(d, a) {
    const star = favorite(a); star.classList.add('big');
    d.append(h('div.d-head', h('div.d-kicker', icon(isTheme(a) ? 'layers' : 'spark'),
      [KIND_NAMES[a.kind], a.alias, sourceLabel(a)].filter(Boolean).join(' · ')),
      h('div.d-title-row', h('h2', nameButton(a, true)), star)));
  }
  function chooseState(e, combo) {
    const { close } = modal({ title: combo ? '放入自由组合' : '加入状态库', body: h('div.choose-state',
      (combo ? PART_KEYS : STATES.map((s) => s.key)).map((k) => h('button.btn', { onclick: () => {
        close(); if (combo) putCombo(k, e); else addToState(k, e);
      } }, stateName(k)))) });
  }
  function clipRow(a, label, play, state, i, canDrop = false) {
    const e = lib.effect(a.id), c = h('canvas.pthumb');
    thumb(c, e);
    const row = draggable(h('div.part.clip-row', { dataset: { id: a.id }, title: label + ' · ' + e.name, onclick: play },
      c, h('div.p-body', h('div.p-name', label), h('b', e.name)),
      h('button.icon-btn.sm', { html: ICON.play, title: '预览' }),
      h('button.icon-btn.sm', { html: ICON.plus, title: '放入组合', onclick: (ev) => {
        ev.stopPropagation(); if (state) putCombo(state, e); else chooseState(e, true);
      } })), { type: 'effect', effect: e, item: a });
    if (canDrop) {
      row.classList.toggle('target', targetSlot === i);
      dropZone(row, (d) => d.item?.kind === 'firmware', ({ item }) => replace(item, i));
    }
    return row;
  }
  function trialButton(d, a, restart) {
    const theme = isTheme(a), label = theme ? '试用主题' : '实体试灯';
    const status = h('div.trial-status', { translate: 'no', role: 'status', 'aria-live': 'polite' });
    const btn = h('button.btn.sm.trial', {
      title: theme ? '在勾选的骰子上临时启用主题，播放一个示例后可拿起或投掷' : '在勾选的骰子上播放，也可双击灯效卡片',
      onclick: ev => { if (ev.detail <= 1) start(false); },
    }, icon('bt'), label);
    async function start(fromCard) {
      if (btn.disabled || !btn.isConnected) return;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      status.classList.remove('failed');
      status.textContent = theme ? '正在启用临时主题…' : '正在发送灯效…';
      try {
        restart?.();
        const report = await tryAsset(a, null, { top, fromCard });
        if (!report) { status.textContent = ''; return; }
        status.classList.toggle('failed', !!(report.error || report.failed?.length));
        if (report.error) { status.textContent = report.error; return; }
        const done = report.ok.length + (theme ? ' 颗已启用，可拿起或投掷试用' : ' 颗已播放');
        status.textContent = report.failed.length ? done + '，' + report.failed.length + ' 颗失败' : done;
      } finally {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
      }
    }
    activeTrial = start;
    const controls = $('.transport', d);
    controls.setAttribute('translate', 'no');
    controls.append(btn);
    controls.after(status);
  }
  function animationDetail(d, a) {
    head(d, a);
    const clip = lib.preview(a), native = a.kind === 'firmware', player = preview(d, clip, native);
    trialButton(d, a, () => native ? player.setEffect(clip) : player.setPortable(clip));
    d.append(tagInfo(a));
    if (a.description) d.append(h('p.d-desc', a.description));
    const menu = more(a);
    if (native) {
      const info = analyze(clip);
      if (clip.layers.every((l) => ['shimmer', 'spatialMask', 'colorField', 'trail'].includes(l.type)))
        d.append(h('p.d-desc', '此片段仅调制已有光线，可在编辑器中添加底层光源查看效果。'));
      d.append(h('div.d-sec', '灯光层', h('em', (info.infinite ? '持续循环' : fmtMs(info.end)) + ' · ' + info.bytes + ' B')),
        h('ol.layer-list', clip.layers.map((l) => h('li', describeLayer(l)))));
      if (info.bytes > MAX_CLIP) d.append(h('p.warn', '超过 240 B，可实体试灯和导出原始文件，不能导出给游戏。'));
      const refs = items(true).filter((t) => !t.archived && t.clips.includes(a.id));
      if (refs.length) d.append(h('details.provenance', h('summary', '使用此灯效的主题（' + refs.length + '）'),
        refs.map((t) => h('button.link', { onclick: () => show(t) }, t.name))));
      menu.splice(1, 0, ['编辑并另存灯效', ICON.copy, () => openEditor(clip, { title: '编辑并另存灯效', lockState: true, allowShow: true,
        onSave: (e) => {
          const item = lib.saveEffect(e);
          commit(); show(item); toast('已按内容去重，定位到「' + item.name + '」');
        } })],
        ['导出给游戏', ICON.export, () => exportEffects(clip.name, [{ name: 'show', effect: clip }])]);
    } else if (a.kind === 'sequence') {
      d.append(h('div.d-sec', '序列分段', h('button.link', { onclick: () => player.setPortable(clip) }, '播放完整序列')),
        h('div.parts', a.steps.map((s, i) => clipRow(lib.get(s.id), '第 ' + (i + 1) + ' 段 · ' + fmtMs(s.holdMs),
          () => player.setEffect(lib.effect(s.id))))));
    } else d.append(h('p.d-desc', a.frameCount + ' 帧 · ' + a.fps + ' FPS · ' + fmtMs(a.durationMs) + ' · 28 颗 LED'));
    d.append(provenance(a));
    d.append(actionBar(native ? [menuBtn('加入状态库', 'plus', () => chooseState(clip, false), true),
      menuBtn('放入组合', 'combo', () => chooseState(clip, true))] :
      [menuBtn('导出 .diceanim', 'export', () => exportFile(a), true), menuBtn('编辑标签', 'edit', () => editInfo(a))], menu));
  }
  function editTheme(t) {
    editing = t; deletion = null; targetSlot = 0;
    filters.assets = { ...filter(), kind: 'firmware' };
    UI.view = 'assets'; UI.q = '';
    main(); renderDetail();
  }
  function replace(item, index = targetSlot) {
    try {
      const prev = editing;
      editing = lib.replace(editing, index, item);
      targetSlot = index;
      UI.sel = selected(editing);
      commit(); renderDetail();
      toast(prev === editing ? '已保存「' + editing.name + '」' : '已创建并保存主题副本，原主题已保留');
    } catch (err) { toast(err.message, 'err'); }
  }
  function themeDetail(d, t) {
    head(d, t);
    const slots = themeSlots(t);
    const bytes = encodeTheme(t, lib.bytes).length;
    const parts = () => lib.parts(t, top);
    let singleIndex, singleState;
    const player = preview(d, null, false, (face) => {
      top = face;
      loadSteps(player.mode === 'seq');
    });
    player.top = top;
    $$('.top-sel button', d).forEach((b, i) => b.classList.toggle('on', i + 1 === top));
    const controls = $('.transport', d);
    controls.classList.add('theme-controls');
    const mode = h('div.theme-mode', { translate: 'no', role: 'status' });
    const bar = h('div.segs.theme-steps', { translate: 'no' });
    const sequence = h('button.btn.sm', { onclick: () => loadSteps(true), title: '在电脑上从第一段开始预览投掷过程' }, '连贯预览');
    controls.append(sequence);
    trialButton(d, t);
    controls.before(bar);
    bar.after(mode);
    function highlight(index) {
      $$('.rules .clip-row', d).forEach((row, i) => {
        row.classList.toggle('playing', i === index);
        row.classList.toggle('target', editing && i === targetSlot);
      });
    }
    function playSlot(index) {
      if (editing) targetSlot = index;
      singleIndex = index;
      singleState = slots[index].state;
      player.setEffect(lib.effect(t.clips[index]));
      sequence.classList.remove('on');
      mode.textContent = '单段 · ' + slots[index].label;
      highlight(index);
      for (const step of bar.children) {
        step.classList.toggle('on', +step.dataset.index === index);
        step.firstChild.style.width = '0';
      }
    }
    function loadSteps(continuous) {
      const p = parts(), keys = PLAY_ORDER.filter(k => p[k]);
      bar.hidden = !keys.length;
      sequence.disabled = !keys.length;
      if (!keys.length) {
        if (slots.length) return playSlot(editing ? targetSlot : 0);
        player.setEffect(newEffect('result', { loops: 1, layers: [
          newLayer('fill', { mask: 'topPips', keys: [[0, '#ffffff']], dur: 700, fade: 150 }),
        ] }));
        mode.textContent = '设备默认点数示意 · 无连贯动画';
        return;
      }
      const byState = themePartIndices(t, { top });
      const indices = keys.map(k => byState[k]);
      const steps = keys.map((k, i) => h('button.segm', { dataset: { index: indices[i] },
        title: '单独预览' + stateName(k), onclick: () => playSlot(indices[i]) },
        h('i.fillp'), h('span', k === 'result' ? '展示' : stateName(k))));
      bar.replaceChildren(...steps);
      if (!continuous) return playSlot(editing ? targetSlot : (byState[singleState] ?? singleIndex ?? indices[0]));
      sequence.classList.add('on');
      player.onSeg = (key, index) => {
        mode.textContent = '连贯预览 · ' + (index + 1) + ' / ' + keys.length + ' · ' + stateName(key);
        highlight(indices[index]);
        steps.forEach((step, i) => {
          step.classList.toggle('on', i === index);
          step.firstChild.style.width = i < index ? '100%' : '0';
        });
      };
      player.onProgress = (i, progress) => { steps[i].firstChild.style.width = (100 * progress) + '%'; };
      player.setSequence(p, { trim: true });
      player.onSeg(keys[0], 0);
    }
    if (!editing) {
      d.append(tagInfo(t));
      if (t.description) d.append(h('p.d-desc', t.description));
    } else d.append(h('p.edit-note', '选中规则后单击左侧灯效，或直接拖入规则。' + (t.local ? '修改自动保存。' : '首次替换将创建副本。')));
    d.append(h('div.d-sec', '主题规则', h('em', slots.length + ' 段 · ' + bytes + ' / 2048 B')));
    if (slots.length) d.append(h('div.parts.rules', slots.map(({ id, label, state, index }) =>
      clipRow(lib.get(id), label, () => playSlot(index), state, index, !!editing))));
    loadSteps(false);
    if (editing) {
      d.append(actionBar([menuBtn('完成编辑', 'check', () => show(editing), true),
        menuBtn('导出主题', 'export', () => exportFile(t))], more(t)));
    } else {
      const actions = [];
      if (slots.length) actions.push(menuBtn('编辑主题', 'edit', () => editTheme(t), true));
      if (Object.keys(parts()).length) actions.push(menuBtn('放入组合', 'combo', () => putSuite(parts(), true)));
      else actions.push(menuBtn('导出主题', 'export', () => exportFile(t)));
      const menu = more(t);
      if (slots.some((slot) => slot.state)) menu.unshift(['拆分并替换五栏', ICON.split, () => splitTheme(t)]);
      menu.unshift(['复制主题', ICON.copy, async () => {
        const name = await promptBox('复制主题', '新主题名称', t.name + ' 副本');
        if (name) { const copy = lib.copyTheme(t, name); commit(); show(copy); }
      }]);
      d.append(provenance(t), actionBar(actions, menu));
    }
  }
  function detail(d) {
    const a = lib.get(UI.sel?.id);
    if (!a || a.deleted) return false;
    d.classList.add('resource-detail');
    if (isTheme(a)) themeDetail(d, a); else animationDetail(d, a);
    return true;
  }
  return { main, grid, detail, active, count, first, navigate, show, showPreview, isEditing: () => !!editing };
}
