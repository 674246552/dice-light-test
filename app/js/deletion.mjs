import { h, $, $$, ICON, confirmBox, toast } from './ui.mjs';

// 一个列表一个选择集。翻页保留勾选，筛掉的项目不会被删除。
export function deleteTools(kind, remove, paged = false) {
  const picked = new Set();
  let page = [], active = false;
  const start = h('button.btn.sm.batch-start', { onclick: () => setActive(true) }, '批量删除');
  const all = h('button.btn.sm', { onclick: () => {
    const clear = page.every(({ item }) => picked.has(item));
    for (const { item } of page) {
      if (clear) picked.delete(item); else picked.add(item);
    }
    sync();
  } });
  const submit = h('button.btn.sm.danger.batch-delete', { onclick: () => remove([...picked]) });
  const cancel = h('button.btn.sm.batch-cancel', { onclick: () => setActive(false) }, '取消');
  const actions = h('div.batch-actions', { hidden: true }, all, submit, cancel);
  const toolbar = h('div.delete-tools', start, actions);

  function setActive(value) {
    active = value;
    start.hidden = value;
    actions.hidden = !value;
    picked.clear();
    sync();
  }
  function sync() {
    start.disabled = all.disabled = !page.length;
    const full = page.length && page.every(({ item }) => picked.has(item));
    all.textContent = paged ? (full ? '取消本页' : '全选本页') : (full ? '取消全选' : '全选');
    submit.disabled = !picked.size;
    submit.textContent = '删除 (' + picked.size + ')';
    for (const { card, item } of page) {
      card.classList.toggle('picking', active);
      card.draggable = !active;
      if (active) {
        card.setAttribute('role', 'checkbox');
        card.setAttribute('aria-checked', String(picked.has(item)));
      } else {
        card.setAttribute('role', 'button');
        card.removeAttribute('aria-checked');
      }
    }
  }
  function bind(grid, list) {
    const byId = new Map(list.map(item => [item.id, item]));
    for (const item of picked) if (byId.get(item.id) !== item) picked.delete(item);
    page = $$('.card', grid).map(card => {
      const item = byId.get(card.dataset.id);
      const label = '删除' + kind + '「' + item.name + '」';
      card.append(h('button.icon-btn.sm.danger.card-delete', {
        title: label + '（Delete）', 'aria-label': label, 'aria-keyshortcuts': 'Delete', html: ICON.trash,
        onclick: ev => { ev.stopPropagation(); remove([item]); },
        ondblclick: ev => ev.stopPropagation(),
      }), h('span.pick-mark', { html: ICON.check }));
      const toggle = ev => {
        if (!active) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (picked.has(item)) picked.delete(item); else picked.add(item);
        sync();
      };
      card.addEventListener('click', toggle, true);
      card.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' || ev.key === ' ') toggle(ev);
      }, true);
      return { card, item };
    });
    sync();
  }
  return { toolbar, bind };
}

export async function confirmDeletion(kind, items, note) {
  if (!items.length) return false;
  const grid = $('#grid');
  const names = items.slice(0, 3).map(a => '「' + a.name + '」').join('、');
  const total = items.length > 3 ? '等 ' + items.length + ' 项' : '';
  const favorites = items.filter(a => a.favorite).length;
  const extra = favorites ? '\n' + (items.length > 1 ? '其中 ' + favorites + ' 项' : '此项') + '也会从收藏中移除。' : '';
  const ok = items.length === 1 ? '删除' : '删除 ' + items.length + ' 项';
  const message = `确定删除${names}${total}？${extra}\n${note}`;
  if (!await confirmBox('删除' + kind, message, { ok, danger: true, focusOk: true })) return false;
  // 确认期间，其他窗口的自动保存可能触发整库刷新。
  if (grid.isConnected) return true;
  toast('列表已刷新，请重新选择后删除', 'err');
  return false;
}
