// 页内拖放仅传递当前窗口的对象，外部文件单独交给导入器。
let current = null;
function finish() {
  current = null;
  document.body.removeAttribute('data-drag');
  document.querySelectorAll('.dragging,.drop-active,.drop-ready').forEach((el) =>
    el.classList.remove('dragging', 'drop-active', 'drop-ready'));
}

export function draggable(el, payload) {
  el.draggable = true;
  el.addEventListener('dragstart', (ev) => {
    ev.stopPropagation();
    current = payload;
    ev.dataTransfer.effectAllowed = 'copyMove';
    ev.dataTransfer.setData('application/x-dice-light', payload.type);
    document.body.dataset.drag = payload.type;
    el.classList.add('dragging');
    for (const dest of document.querySelectorAll('[data-drop]')) {
      if (dest !== el && dest.canReceive(payload)) dest.classList.add('drop-ready');
    }
  });
  el.addEventListener('dragend', finish);
  return el;
}

export function dropZone(el, canReceive, receive) {
  el.dataset.drop = '';
  el.canReceive = canReceive;
  el.addEventListener('dragover', (ev) => {
    if (!current || el.classList.contains('dragging') || !canReceive(current)) return;
    ev.preventDefault(); ev.stopPropagation();
    ev.dataTransfer.dropEffect = current.type === 'layer' || (current.slot && el.classList.contains('slot')) ? 'move' : 'copy';
    el.classList.add('drop-active');
  });
  el.addEventListener('dragleave', (ev) => {
    if (!el.contains(ev.relatedTarget)) el.classList.remove('drop-active');
  });
  el.addEventListener('drop', (ev) => {
    if (!current || el.classList.contains('dragging') || !canReceive(current)) return;
    ev.preventDefault(); ev.stopPropagation();
    const data = current;
    finish();
    try { receive(data); } catch (err) { window.dispatchEvent(new CustomEvent('drop-error', { detail: err.message })); }
  });
  return el;
}

export function fileDrops(importFiles) {
  const hasFiles = (ev) => ev.dataTransfer?.types.includes('Files');
  document.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    document.body.classList.add('file-drop');
  });
  document.addEventListener('dragleave', (ev) => {
    if (!ev.relatedTarget) document.body.classList.remove('file-drop');
  });
  document.addEventListener('drop', (ev) => {
    document.body.classList.remove('file-drop');
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    importFiles([...ev.dataTransfer.files]);
  });
}
