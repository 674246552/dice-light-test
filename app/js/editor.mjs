/* 灯效编辑器：分层编辑 + 实时预览。保存时把编辑好的规范交给回调。 */
import { STATES, SHOW, TYPES, BLENDS, MASKS, maskOf, maskKey, newLayer, clone, effectBytes, MAX_CLIP, rateCapable, rateBound, idleCapable, timing, normalizeEffect, intToHex, hexToInt } from './engine.mjs';
import { PARAMS, LIMITS, hasTrack } from './native.mjs';
import { draggable, dropZone } from './drag.mjs';
import { Player } from './player.mjs';
import { h, modal, ICON, toast, fmtMs } from './ui.mjs';
import * as Dev from './device.mjs';
import { notifyBatch } from './device-panel.mjs';

const SWATCHES = ['#ffffff', '#ffe6b0', '#ffc21a', '#ff7a1a', '#ff2a2a', '#ff3c5a', '#ff4fa8', '#8a5cff', '#2f6bff', '#28d8ff', '#1fe0b0', '#4dff88', '#000000'];

export function openEditor(effect, { title = '编辑灯效', onSave, allowShow = false, lockState = false } = {}) {
  const e = normalizeEffect(clone(effect));
  let player, compact = false;
  const form = h('div.ed-form');
  const stage = h('div.ed-stage');
  const cDie = h('canvas.ed-die'), cNet = h('canvas.ed-net'), cTl = h('canvas.ed-tl');
  const bytesEl = h('div.ed-bytes');
  const shakeBox = h('div.ed-shake');
  const topSel = h('div.seg.top-sel', [1, 2, 3, 4, 5, 6].map((n) => h('button', { dataset: { n }, class: n === 6 ? 'on' : '', onclick: (ev) => { player.top = n; topSel.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.n === n)); } }, n)));
  const tryBtn = h('button.btn.sm', { disabled: !Dev.ready(), onclick: async () => {
    try { notifyBatch(await Dev.previewEffect(e), '已试灯'); } catch (err) { toast(err.message, 'err'); }
  } }, h('span.i', { html: ICON.die }), '实体试灯');
  stage.append(
    h('div.ed-stage-top', h('span.lbl', '顶面'), topSel, h('button.btn.sm.ghost', { onclick: () => player.restart() }, h('span.i', { html: ICON.restart }), '重播'), tryBtn),
    cDie, cNet, shakeBox, h('div.tl-wrap', cTl), bytesEl,
    h('p.sim-note', '电脑上是模拟预览（近似效果），颜色与节奏以实体骰子为准。'),
  );

  function refresh(full = false) {
    const n = effectBytes(e);
    const tm = timing(e);
    bytesEl.innerHTML = '';
    bytesEl.append(
      h('span', tm.infinite ? '持续循环' : `总长 ${fmtMs(tm.end)}`),
      h('span', `${e.layers.length} 层`),
      h('span' + (n > MAX_CLIP ? '.bad' : ''), `${n} / ${MAX_CLIP} 字节`),
    );
    if (player) {
      const t = player.t;
      player.setEffect(e);
      if (!full) player.t = t;
      shakeBox.hidden = !player.bound;
    }
    if (full) renderForm();
  }

  // 摇晃强度控制（只有带运动绑定的灯效显示）
  const shakeAuto = h('input', { type: 'checkbox', checked: true, onchange: () => { player.autoShake = shakeAuto.checked; } });
  const shakeRange = h('input', { type: 'range', min: 0, max: 9, step: 0.1, value: 4, oninput: () => { player.shake = +shakeRange.value; shakeAuto.checked = false; player.autoShake = false; } });
  shakeBox.append(h('span.lbl', '模拟摇晃强度'), shakeRange, h('label.chk', shakeAuto, '自动'));

  function field(label, input, hint) { return h('label.field', h('span', label, hint ? h('em', hint) : null), input); }
  function num(obj, key, { min = 0, max = 65535, step = 10, full = false } = {}) {
    return h('input.inp.num', { type: 'number', min, max, step, value: obj[key], oninput: (ev) => {
      obj[key] = Math.min(max, Math.max(min, Math.round(+ev.target.value)));
      refresh(full);
    }, onchange: (ev) => { ev.target.value = obj[key]; } });
  }
  function range(obj, key, { min, max, step = 1, fmt = (v) => v, full = false }) {
    const out = h('output', fmt(obj[key]));
    const r = h('input', { type: 'range', min, max, step, value: obj[key], oninput: (ev) => { obj[key] = +ev.target.value; out.textContent = fmt(obj[key]); refresh(full); } });
    return h('div.range', r, out);
  }
  function check(obj, key, label, full = false) {
    return h('label.chk', h('input', { type: 'checkbox', checked: !!obj[key], onchange: (ev) => { obj[key] = ev.target.checked; refresh(full); } }), label);
  }
  function select(obj, key, opts, full = false) {
    return h('select.inp', { onchange: (ev) => { obj[key] = opts[ev.target.selectedIndex][0]; refresh(full); } }, opts.map(([v, t]) => h('option', { value: v, selected: obj[key] === v }, t)));
  }

  // 色键编辑：渐变条（可拖动色标，点击空白处加色标）+ 列表
  function keysEditor(l, single = false) {
    const box = h('div.keys');
    const draw = () => {
      box.innerHTML = '';
      const keys = l.keys;
      if (single) {
        if (!keys.length) keys.push([0, '#ffffff']);
        box.append(colorPick(keys[0], () => refresh()));
        return;
      }
      keys.sort((a, b) => a[0] - b[0]);
      const bar = h('div.kbar');
      const paint = () => { bar.style.background = keys.length === 1 ? keys[0][1] : `linear-gradient(90deg, ${keys.map(([t, c]) => `${c} ${(t / 255 * 100).toFixed(1)}%`).join(',')})`; };
      paint();
      keys.forEach((k, i) => {
        const mk = h('div.kmark', { style: { left: (k[0] / 255 * 100) + '%', background: k[1] }, title: '拖动改位置' });
        mk.addEventListener('pointerdown', (ev) => {
          ev.stopPropagation(); mk.setPointerCapture(ev.pointerId);
          const rect = bar.getBoundingClientRect();
          const move = (e2) => { k[0] = Math.round(Math.max(0, Math.min(1, (e2.clientX - rect.left) / rect.width)) * 255); mk.style.left = (k[0] / 255 * 100) + '%'; paint(); pos[i].value = k[0]; refresh(); };
          const up = () => { mk.removeEventListener('pointermove', move); mk.removeEventListener('pointerup', up); draw(); };
          mk.addEventListener('pointermove', move); mk.addEventListener('pointerup', up);
        });
        bar.append(mk);
      });
      bar.addEventListener('click', (ev) => {
        if (ev.target !== bar) return;
        if (keys.length >= 15) return toast('一层最多 15 个色键');
        const rect = bar.getBoundingClientRect();
        const t = Math.round((ev.clientX - rect.left) / rect.width * 255);
        const near = keys.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a));
        keys.push([t, near[1]]); refresh(); draw();
      });
      const pos = [];
      const list = h('div.klist', keys.map((k, i) => {
        const p = h('input.inp.num.xs', { type: 'number', min: 0, max: 255, value: k[0], title: '位置 0..255', onchange: (ev) => { k[0] = Math.max(0, Math.min(255, +ev.target.value)); refresh(); draw(); } });
        pos.push(p);
        return h('div.krow', colorPick(k, () => { paint(); refresh(); bar.children[i] && (bar.children[i].style.background = k[1]); }), p,
          h('button.icon-btn.sm', { title: '删除色键', disabled: keys.length <= 1, html: ICON.x, onclick: () => { keys.splice(i, 1); refresh(); draw(); } }));
      }));
      box.append(h('div.kbar-wrap', bar, h('span.khint', '点击色带空白处添加色键，拖动色标调整位置')), list);
    };
    draw();
    return box;
  }
  function colorPick(k, changed) {
    const inp = h('input.color', { type: 'color', value: k[1], oninput: (ev) => { k[1] = ev.target.value; hex.value = k[1]; changed(); } });
    const hex = h('input.inp.hex', { value: k[1], onchange: (ev) => { if (/^#?[0-9a-f]{6}$/i.test(ev.target.value)) { k[1] = '#' + ev.target.value.replace('#', '').toLowerCase(); inp.value = k[1]; changed(); } else ev.target.value = k[1]; } });
    const sw = h('div.swatches', SWATCHES.map((c) => h('button.sw', { style: { background: c }, title: c, onclick: (ev) => { ev.preventDefault(); k[1] = c; inp.value = c; hex.value = c; changed(); } })));
    return h('div.cpick', inp, hex, sw);
  }

  function maskOptions(l) {
    const options = MASKS.map((m) => [m.key, m.name]);
    options.push(l.mask.startsWith('led:') ? [l.mask, maskOf(l.mask).name] : ['led:0fffffff', '自定义灯位']);
    return select(l, 'mask', options, true);
  }
  function spatialFields(l) {
    const box = h('div.layer-spec');
    if (hasTrack(l.type)) box.append(field('颜色', keysEditor(l, !['axial', 'faceColor', 'colorField'].includes(l.type))));
    if (l.type === 'axial') {
      box.append(h('div.chks', check(l, 'angular', '绕轴旋转'), check(l, 'sensor', '传感器方向'), check(l, 'wrap', '循环色带')));
    } else if (l.type === 'faceColor') {
      const fixed = { face: l.fixedColor >>> 24 };
      const face = select(fixed, 'face', [[254, '无'], [255, '当前顶面'], ...Array.from({ length: 6 }, (_, i) => [i, (i + 1) + ' 点面'])]);
      face.addEventListener('change', () => { l.fixedColor = fixed.face * 0x1000000 + (l.fixedColor & 0xffffff); refresh(); });
      const color = [0, intToHex(l.fixedColor)];
      box.append(h('div.chks', check(l, 'perFace', '每面随机'), check(l, 'interpolate', '渐变取色')),
        h('div.grid2', field('固定颜色的面', face), field('固定色', colorPick(color, () => {
          l.fixedColor = fixed.face * 0x1000000 + hexToInt(color[1]); refresh();
        }))));
    }
    const inputs = PARAMS[l.type].filter(([, , , label]) => label).map(([key, kind, , label, options]) => {
      const [min, max] = LIMITS[kind];
      const input = options ? select(l, key, options.map((s, i) => [i, s]))
        : num(l, key, { min: key === 'interval' ? 1 : min, max, step: 1 });
      return field(label, input);
    });
    if (inputs.length > 3) {
      box.append(h('details', h('summary', { style: { cursor: 'pointer' } }, '空间参数'),
        h('p.sim-note', '方向分量以 127 为单位，宽度以 100 为单位。桌面预览用顶面模拟传感器方向。'),
        h('div.grid3', inputs)));
    } else box.append(h('div.grid3', inputs));
    return box;
  }

  function layerCard(l, i) {
    const T = l.type;
    function changeType(type) {
      const { dur, delay, fade, mask, intensity } = l;
      const next = newLayer(type, { dur, delay, fade, mask, intensity });
      if (l.keys.length && hasTrack(type)) {
        next.keys = ['fill', 'noise', 'axial', 'faceColor', 'colorField'].includes(type) ? l.keys : l.keys.slice(0, 1);
      }
      if (!['noise', 'shimmer', 'spatialMask', 'colorField', 'trail'].includes(type)) next.blend = l.blend;
      e.layers[i] = next;
      refresh(true);
    }
    const head = h('div.layer-head',
      draggable(h('b', { style: { cursor: 'grab' }, title: '拖放到其他图层以调整顺序' }, `⠿ 第 ${i + 1} 层`), { type: 'layer', index: i }),
      h('select.inp', { onchange: (ev) => changeType(ev.target.value) },
        Object.entries(TYPES).map(([key, v]) => h('option', { value: key, selected: key === T }, v.name))),
      h('div.sp'),
      h('button.icon-btn.sm', { title: '上移', disabled: i === 0, html: ICON.up, onclick: () => { e.layers.splice(i - 1, 0, e.layers.splice(i, 1)[0]); refresh(true); } }),
      h('button.icon-btn.sm', { title: '下移', disabled: i === e.layers.length - 1, html: ICON.down, onclick: () => { e.layers.splice(i + 1, 0, e.layers.splice(i, 1)[0]); refresh(true); } }),
      h('button.icon-btn.sm', { title: '复制这一层', disabled: e.layers.length >= 8, html: ICON.copy, onclick: () => { e.layers.splice(i + 1, 0, clone(l)); refresh(true); } }),
      h('button.icon-btn.sm.danger', { title: '删除这一层', disabled: e.layers.length <= 1, html: ICON.trash, onclick: () => { e.layers.splice(i, 1); refresh(true); } }),
    );
    const g1 = h('div.grid3',
      field('灯位', maskOptions(l)),
      field('合成', select(l, 'blend', Object.entries(BLENDS).map(([k, v]) => [k, v.name]), true), i === 0 ? '第一层一般用覆盖' : ''),
      field('亮度', range(l, 'intensity', { min: 0, max: 255, fmt: (v) => Math.round(v / 2.55) + '%' })),
    );
    const g2 = h('div.grid3',
      field('单轮时长', num(l, 'dur', { min: 1, max: 65535, step: 20 }), '毫秒'),
      field('延迟开始', num(l, 'delay', { min: 0, max: 65535, step: 20 }), '毫秒'),
      field('淡入', num(l, 'fade', { min: 0, max: 65535, step: 20 }), '毫秒'),
    );
    const spec = h('div.layer-spec');
    if (l.mask.startsWith('led:')) {
      const hex = h('input.inp', { value: l.mask.slice(4).toUpperCase(), maxLength: 8, onchange: () => {
        if (!/^[0-9a-f]{1,8}$/i.test(hex.value) || parseInt(hex.value, 16) > 0x0fffffff) {
          toast('灯位掩码范围为 00000000 至 0FFFFFFF', 'err');
          hex.value = l.mask.slice(4).toUpperCase();
          return;
        }
        l.mask = maskKey(parseInt(hex.value, 16));
        refresh(true);
      } });
      spec.append(field('灯位掩码', hex, '十六进制，最低位是 1 点面的灯，0 表示全部'));
    }
    if (T === 'fill') {
      spec.append(field('颜色（色键）', keysEditor(l)),
        h('div.grid3',
          field('流动速度', range(l, 'scroll', { min: -128, max: 127, fmt: (v) => v ? `每轮 ${(v / 10).toFixed(1)} 圈` : '不流动' }), '负数反向'),
          field('色带铺开', range(l, 'spread', { min: 0, max: 255, fmt: (v) => v ? `绕骰子 ${(v / 10).toFixed(1)} 圈` : '整颗同色' })),
          h('div.field.chks', check(l, 'byFace', '按面取色'), check(l, 'byTopFace', '按顶面取色'), check(l, 'randomFace', '逐面随机')),
        ));
    } else if (T === 'rainbow') {
      spec.append(h('div.grid3',
        field('流动速度', range(l, 'scroll', { min: -128, max: 127, fmt: (v) => v ? `每轮 ${(v / 10).toFixed(1)} 圈` : '不流动' })),
        field('色相铺开', range(l, 'spread', { min: 0, max: 255, fmt: (v) => v ? `${(v / 10).toFixed(1)} 圈` : '整颗同色' })),
        h('div.field.chks', check(l, 'byFace', '按面取色'), check(l, 'sameColor', '全骰同色')),
      ));
    } else if (T === 'breath') {
      spec.append(field('颜色', keysEditor(l, true)));
    } else if (T === 'blink') {
      spec.append(h('div.grid3', field('颜色', keysEditor(l, true)), field('每轮亮多久', num(l, 'onMs', { min: 1, max: 65535, step: 10 }), '毫秒')));
    } else if (T === 'noise') {
      spec.append(field('闪点颜色', keysEditor(l)),
        h('div.grid4',
          field('密度', num(l.noise, 'freq', { min: 1, max: 255, step: 1 }), '次/秒'),
          field('密度浮动', num(l.noise, 'freqVar', { min: 0, max: 255, step: 1 }), '0.1 次'),
          field('每次亮', num(l.noise, 'on', { min: 5, max: 1275, step: 5 }), '毫秒'),
          field('时长浮动', num(l.noise, 'onVar', { min: 0, max: 1275, step: 5 }), '毫秒'),
        ),
        h('div.chks', check(l, 'keepBg', '保留下层底色（只在闪点处发光）')));
    } else spec.append(spatialFields(l));
    // 运动绑定
    const bind = h('div.bind');
    if (rateCapable(l) || idleCapable(l)) {
      bind.append(h('div.bind-h', h('span.i', { html: ICON.shake }), '摇晃联动', h('em', '根据摇晃强度调整速度、亮度或颜色')));
      const g = h('div.grid3');
      if (rateCapable(l)) {
        const on = rateBound(l);
        const box = h('div.field', h('label.chk', h('input', { type: 'checkbox', checked: on, onchange: (ev) => {
          l.bindRate = ev.target.checked; l.rate = l.bindRate ? 30 : 0; refresh(true);
        } }), '联动速度'));
        if (on) box.append(range(l, 'rate', { min: 0, max: 255, fmt: (v) => `最强时 ×${(v / 10).toFixed(1)}` }));
        box.addEventListener('input', (ev) => { if (ev.target.type === 'range') l.bindRate = true; }, true);
        g.append(box);
      }
      if (idleCapable(l)) {
        const on = l.idle != null && l.idle !== '';
        const box = h('div.field', h('label.chk', h('input', { type: 'checkbox', checked: on, onchange: (ev) => { l.idle = ev.target.checked ? Math.round(l.intensity * 0.4) : null; refresh(true); } }), '联动亮度'));
        if (on) box.append(range(l, 'idle', { min: 0, max: 255, fmt: (v) => `静止 ${Math.round(v / 2.55)}%` }));
        g.append(box);
      }
      if (T === 'rainbow') g.append(h('div.field.chks', check(l, 'hue', '摇晃时色相偏移')));
      bind.append(g);
    }
    const card = h('div.layer-card', head, compact ? [] : [g1, g2, spec, bind]);
    return dropZone(card, (d) => d.type === 'layer' && d.index !== i, ({ index }) => {
      e.layers.splice(i, 0, e.layers.splice(index, 1)[0]);
      refresh(true);
    });
  }

  function renderForm() {
    form.innerHTML = '';
    const stOpts = [...STATES, ...(allowShow || e.state === 'show' ? [SHOW] : [])].map((s) => [s.key, s.name]);
    const loopsInf = timing(e).infinite;
    const loopsNum = h('input.inp.num', { type: 'number', min: 1, max: 254, value: loopsInf ? 1 : e.loops, disabled: loopsInf, oninput: (ev) => { e.loops = Math.max(1, Math.min(254, +ev.target.value || 1)); refresh(); } });
    form.append(
      h('div.grid2',
        field('名称', h('input.inp', { value: e.name, oninput: (ev) => { e.name = ev.target.value; } })),
        field('所属状态', lockState ? h('input.inp', { value: stOpts.find((o) => o[0] === e.state)?.[1] ?? e.state, disabled: true }) : select(e, 'state', stOpts)),
      ),
      field('标签', h('input.inp', { value: e.tags.join('，'), placeholder: '用逗号或空格分隔，例如：柔和，派对', oninput: (ev) => { e.tags = ev.target.value.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean); } })),
      field('说明', h('textarea.inp', { rows: 2, value: e.desc, placeholder: '这段灯光是什么样子、适合什么场合', oninput: (ev) => { e.desc = ev.target.value; } })),
      h('div.grid2',
        field('播放', h('div.loops',
          h('label.chk', h('input', { type: 'radio', name: 'lp', checked: loopsInf, onchange: () => { e.loops = 0; refresh(true); } }), '持续循环'),
          h('label.chk', h('input', { type: 'radio', name: 'lp', checked: !loopsInf, onchange: () => { e.loops = Math.min(254, +loopsNum.value || 1); refresh(true); } }), '播放', loopsNum, '轮'),
        ), '每层都按这个轮数重复'),
        field('切换过渡', num(e, 'trans', { min: 0, max: 65535, step: 50 }), '毫秒，从上一段灯光淡过来'),
      ),
      h('div.layers-h', h('span.i', { html: ICON.layers }), h('b', '灯光层'), h('em', '拖动层号排序，从上到下依次叠加，最多 8 层'),
        h('button.link', { onclick: () => {
          compact = !compact;
          renderForm();
          form.querySelector('.layers-h').scrollIntoView({ block: 'start' });
        } }, compact ? '展开参数' : '收起参数')),
      ...e.layers.map(layerCard),
      h('div.add-layer', h('span', '添加一层：'), Object.entries(TYPES).map(([k, v]) => h('button.btn.sm.ghost', {
        disabled: e.layers.length >= 8,
        onclick: () => { e.layers.push(newLayer(k, TYPES[k].id < 5 ? { blend: 'add' } : {})); refresh(true); },
      }, h('span.i', { html: ICON.plus }), v.short))),
    );
  }

  renderForm();
  const offDevice = Dev.Dev.on(() => { tryBtn.disabled = !Dev.ready(); });
  const m = modal({
    title, wide: true, cls: 'editor',
    body: h('div.ed', form, stage),
    actions: [
      { label: '取消', value: null },
      { label: '保存', primary: true, run: () => {
        if (!e.name.trim()) { toast('请填写名称', 'err'); return false; }
        if (effectBytes(e) > MAX_CLIP) { toast(`超过单段 ${MAX_CLIP} 字节上限，请减少层或色键`, 'err'); return false; }
        e.updatedAt = Date.now();
        onSave?.(e);
        return true;
      } },
    ],
    onClose: () => { offDevice(); player?.destroy(); },
  });
  player = new Player({ die: cDie, net: cNet, timeline: cTl });
  refresh();
  return m;
}
