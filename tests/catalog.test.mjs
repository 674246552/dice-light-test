import test from 'node:test';
import assert from 'node:assert/strict';
import { newEffect, newLayer, compileEffect } from '../app/js/engine.mjs';
import { Resources, mergeCatalog, replaceStateEffects, stateCopies } from '../app/js/resources.mjs';
import { themeFromParts, themeParts, parseTheme } from '../app/js/theme.mjs';
import { base64, matches, effectTags } from '../app/js/catalog.mjs';

const base = { animations: [], themes: [] };
const solid = (hex) => newEffect('pickup', {
  name: hex, loops: 1, layers: [newLayer('fill', { scroll: 0, dur: 800, keys: [[0, hex]] })],
});
const red = solid('#ff0000'), blue = solid('#0000ff');

test('整套主题入库按状态和内容去重，保留用户命名，拆出的副本可独立编辑', () => {
  const lib = new Resources(base, {});
  const effect = lib.saveEffect({ ...red, tags: ['节日'] });
  const { item: theme } = lib.importTheme(themeFromParts({
    pickup: red, shake: red, toss: blue, land: blue, result: red,
  }, 'demo'), '红蓝主题');
  lib.change(effect, { name: '红光' });
  const existing = [{ ...red, name: '保留此名' }];
  const incoming = lib.stateEffects(theme);
  const { added, skipped } = stateCopies(existing, [...incoming, ...incoming]);
  assert.deepEqual(added.map(e => e.state), ['shake', 'toss', 'land', 'result']);
  assert.equal(skipped.length, 6);
  assert.equal(skipped[0], existing[0]);
  assert.equal(existing[0].name, '保留此名');
  assert.equal(added[0].name, '红光');
  assert.equal(added[0].origin, '红蓝主题');
  assert.deepEqual(added[0].tags, ['节日', 'demo']);
  assert.equal(stateCopies([...existing, ...added], incoming).added.length, 0);
  assert.notEqual(added[0].id, added[3].id);
  added[0].layers[0].dur = 100;
  assert.equal(added[3].layers[0].dur, 800);
  assert.equal(lib.effect(effect.id).layers[0].dur, 800);
});

test('新主题整框替换同内容的旧灯效，缺失状态留空，撤销恢复默认值和入库链接', () => {
  const lib = new Resources(base, {});
  const { item } = lib.importTheme(themeFromParts({ pickup: red, shake: red }, 'demo'), '新主题');
  const old = ['pickup', 'shake', 'toss', 'land', 'result'].map(state => ({
    ...red, state, id: 'old-' + state, origin: '旧主题',
  }));
  const defaults = Object.fromEntries(old.map(e => [e.state, e.id]));
  const db = {
    effects: old, catalog: lib.data, suites: [{ id: 'suite', moved: { pickup: defaults.pickup } }],
    prefs: { defaults: { ...defaults, suite: 'suite' }, combo: { toss: structuredClone(old[2]) } },
  };
  const before = structuredClone(db);
  const incoming = lib.stateEffects(item);
  const change = replaceStateEffects(db, [...incoming, ...incoming]);
  assert.equal(change.removed, 5);
  assert.deepEqual(db.effects.map(e => [e.state, e.origin]), [['pickup', '新主题'], ['shake', '新主题']]);
  assert.notEqual(db.effects[0].id, defaults.pickup);
  assert.deepEqual(db.prefs.defaults, {
    pickup: db.effects[0].id, shake: db.effects[1].id, toss: null, land: null, result: null, suite: 'suite',
  });
  assert.deepEqual(db.suites[0].moved, {});
  assert.deepEqual(db.prefs.combo, before.prefs.combo);
  assert.deepEqual(db.catalog, before.catalog);
  change.undo();
  assert.deepEqual(db, before);

  const clear = replaceStateEffects(db, []);
  assert.deepEqual(db.effects, []);
  assert.deepEqual(db.prefs.defaults, {
    pickup: null, shake: null, toss: null, land: null, result: null, suite: 'suite',
  });
  assert.deepEqual(db.prefs.combo, before.prefs.combo);
  assert.deepEqual(db.catalog, before.catalog);
  assert.deepEqual(db.suites[0].moved, {});
  clear.undo();
  assert.deepEqual(db, before);
});

test('从状态库加入的灯效保留自定义标签，重复加入不覆盖原有分类', () => {
  const lib = new Resources(base, {});
  const item = lib.saveEffect({ ...red, tags: ['庆典'] });
  assert.equal(lib.saveEffect({ ...red, tags: ['其他'] }), item);
  const restored = new Resources(base, structuredClone(lib.data)).get(item.id);
  assert.deepEqual(restored.tags, ['庆典']);
  assert.ok(restored.autoTags.includes('红色'));
});

test('颜色命中任一，特征和自定义分类全部命中，别名可搜索', () => {
  const item = { autoTags: effectTags(red), aliases: ['12.34'], tags: ['演示'], name: '红灯' };
  const f = { colors: new Set(['红色', '蓝色']), tags: new Set(['单色', '演示', '短效', '常亮']) };
  assert.ok(matches(item, f, '12.34 红灯'));
  f.tags.add('呼吸');
  assert.equal(matches(item, f, ''), false);
  f.tags.clear(); f.colors.delete('红色');
  assert.equal(matches(item, f, ''), false);
  f.colors.clear(); item.archived = true;
  assert.equal(matches(item, f, ''), false);
  assert.ok(matches(item, { ...f, scope: 'archived' }, '演示'));
});

test('帧与序列按时间更新 RGB，色系包含每个主要颜色', () => {
  const lib = new Resources(base, {});
  const frames = Uint8Array.from({ length: 168 }, (_, i) => i % 3 === (i < 84 ? 0 : 2) ? 255 : 0);
  const raw = { name: '红蓝', kind: 'frames', version: 1, frames: base64(frames), fps: 2,
    frameCount: 2, loop: false, pixelCount: 28, durationMs: 1000 };
  const { item } = lib.importAnimation(raw);
  assert.equal(lib.importAnimation({ ...raw, name: '重复' }).added, false);
  const steps = [red, blue].map((e) => ({ holdMs: 500, blob: base64(compileEffect(e)) }));
  const seq = lib.importAnimation({ version: 1, name: '轮换', kind: 'sequence', blobVersion: 8, steps }).item;
  for (const clip of [item, seq]) {
    for (const t of ['红色', '蓝色', '多色', '中等时长']) assert.ok(clip.autoTags.includes(t));
    const out = new Float32Array(84), player = lib.preview(clip);
    player.draw(499, {}, out); assert.ok(out[0] > .8 && !out[2]);
    player.draw(500, {}, out); assert.ok(out[2] > .8 && !out[0]);
  }
  assert.throws(() => lib.importAnimation({ ...raw, frameCount: 3 }), /帧动画/);
  assert.equal(lib.data.animations.length, 4);
});

test('组合只写入投掷阶段，内置主题替换生成独立副本，整库迁移可恢复自定义记录', () => {
  const bytes = themeFromParts({ pickup: red, toss: blue, show: red }, '自定义');
  assert.deepEqual(themeParts(parseTheme(bytes)), {
    pickup: compileEffect(red), toss: compileEffect(blue),
  });
  const seed = new Resources(base, {});
  const { item: original } = seed.importTheme(bytes, '原主题');
  const data = seed.data;
  const lib = new Resources(data, {});
  const green = lib.saveEffect(solid('#00ff00'));
  const t = lib.replace(lib.get(original.id), 1, green);
  assert.notEqual(t.id, original.id);
  assert.ok(t.autoTags.includes('绿色'));
  assert.ok(!t.autoTags.includes('蓝色'));
  assert.ok(lib.get(original.id).autoTags.includes('蓝色'));
  lib.change(t, { tags: ['调试'], favorite: true });
  lib.data.tags.push('调试');
  const empty = new Resources(data, {});
  const imported = mergeCatalog(data, empty.data, JSON.parse(JSON.stringify(lib.data)));
  const restored = new Resources(data, imported);
  assert.deepEqual(restored.get(t.id).tags, ['调试']);
  assert.equal(restored.file(restored.get(t.id)).content, lib.file(t).content);
  assert.equal(mergeCatalog(data, imported, imported).themes.length, 1);
  const broken = structuredClone(imported);
  broken.edits[t.id].clips[0] = 'missing';
  assert.throws(() => mergeCatalog(data, empty.data, broken));
  assert.equal(empty.data.themes.length, 0);
});

test('无效序列不写入半成品或独有片段', () => {
  const lib = new Resources(base, {});
  assert.throws(() => lib.importAnimation({
    kind: 'sequence', version: 1, name: '无效', blobVersion: 8,
    steps: [{ holdMs: 1, blob: base64(compileEffect(blue)) }, { holdMs: -5, blob: '' }],
  }));
  assert.equal(lib.items.size, 0);
});

test('灯效和主题改名后更新缓存、搜索和导出，重新载入保留引用及固件别名', () => {
  const seed = new Resources(base, {});
  const { id: effectId } = seed.saveEffect(red);
  const lib = new Resources(seed.data, {});
  const bytes = themeFromParts({ pickup: red }, 'demo');
  const { item: theme } = lib.importTheme(bytes, '原主题');
  const themeId = theme.id;
  const playing = lib.effect(effectId);
  assert.equal(playing.name, red.name);
  lib.change(lib.get(effectId), { name: '晨光' });
  assert.equal(playing.name, '晨光');
  lib.change(lib.get(effectId), { name: '霞光' });
  assert.equal(playing.name, '霞光');
  lib.change(theme, { name: '晚霞映照山谷' });
  assert.equal(lib.parts(theme).pickup.name, '霞光');
  assert.equal(seed.data.animations[0].name, red.name);

  const restored = new Resources(seed.data, JSON.parse(JSON.stringify(lib.data)));
  const filters = { colors: new Set(), tags: new Set() };
  for (const [id, name] of [[effectId, '霞光'], [themeId, '晚霞映照山谷']]) {
    const item = restored.get(id);
    assert.equal(item.id, id);
    assert.ok(matches(item, filters, name));
    assert.equal(restored.file(item).name, name);
  }
  const saved = restored.get(themeId);
  assert.deepEqual(saved.clips, [effectId]);
  assert.equal(saved.alias, 'demo');
  assert.equal(restored.file(saved).content, base64(bytes));
  assert.equal(JSON.parse(restored.file(restored.get(effectId)).content).name, '霞光');
});

test('删除随附主题后优先匹配未删副本，副本也删除后可重新导入原主题', () => {
  const seed = new Resources(base, {});
  const bytes = themeFromParts({ pickup: red }, 'demo');
  const { item: original } = seed.importTheme(bytes, '随附主题');
  const lib = new Resources(seed.data, {});
  const copy = lib.copyTheme(lib.get(original.id), '副本');
  lib.change(lib.get(original.id), { archived: true });
  lib.remove([lib.get(original.id)]);
  assert.ok(!seed.data.themes[0].deleted);
  assert.equal(lib.importTheme(bytes).item.id, copy.id);

  const reloaded = new Resources(seed.data, structuredClone(lib.data));
  assert.equal(reloaded.get(original.id).deleted, true);
  assert.equal(reloaded.importTheme(bytes).item.id, copy.id);
  reloaded.remove([reloaded.get(copy.id)]);
  assert.equal(reloaded.get(copy.id), undefined);
  const { item, added } = reloaded.importTheme(bytes);
  assert.ok(added && !item.deleted && !item.archived);
  assert.equal(item.id, original.id);
  assert.equal(reloaded.importTheme(bytes).added, false);
});

test('批量删除被主题和序列分别引用的灯效，重载后仍能预览和导出，显式导入才恢复', () => {
  const lib = new Resources(base, {});
  const a = lib.saveEffect(red), b = lib.saveEffect(blue);
  const raw = JSON.parse(lib.file(a).content);
  const bytes = themeFromParts({ pickup: red }, 'demo');
  const { item: theme } = lib.importTheme(bytes);
  const steps = [{ holdMs: 500, blob: b.blob }];
  const { item: seq } = lib.importAnimation({ kind: 'sequence', name: '蓝', version: 1, blobVersion: 8, steps });
  lib.remove([a, b]);

  const reloaded = new Resources(base, structuredClone(lib.data));
  assert.equal(reloaded.parts(reloaded.get(theme.id)).pickup.id, a.id);
  assert.equal(reloaded.file(reloaded.get(theme.id)).content, base64(bytes));
  assert.equal(reloaded.preview(reloaded.get(seq.id)).duration, 500);
  assert.deepEqual(JSON.parse(reloaded.file(reloaded.get(seq.id)).content).steps, steps);
  const { item } = reloaded.importTheme(themeFromParts({ pickup: red, toss: blue }, 'both'));
  assert.deepEqual(item.clips, [a.id, b.id]);
  for (const id of item.clips) assert.equal(reloaded.get(id).deleted, true);
  const restored = reloaded.importAnimation(raw);
  assert.ok(restored.added && !restored.item.deleted);
  assert.equal(restored.item.id, a.id);
  assert.equal(reloaded.get(b.id).deleted, true);
  reloaded.remove([item, reloaded.get(seq.id)]);
  assert.equal(reloaded.get(b.id), undefined);
  assert.ok(!reloaded.get(a.id).deleted);
});

test('同时删除本地主题和它独占的灯效，清除修改记录，再次导入不受旧索引影响', () => {
  const lib = new Resources(base, {});
  const bytes = themeFromParts({ pickup: red }, 'demo');
  const { item: theme } = lib.importTheme(bytes);
  const effect = lib.get(theme.clips[0]);
  lib.change(effect, { name: '红灯' });
  lib.remove([effect, theme]);
  assert.equal(lib.data.animations.length, 0);
  assert.equal(lib.data.themes.length, 0);
  assert.equal(lib.data.edits[effect.id], undefined);
  const { item, added } = lib.importTheme(bytes);
  assert.ok(added);
  assert.equal(lib.file(item).content, base64(bytes));
});

test('撤销批量删除还原随附标记、本地主题和已回收的引用，替换最后引用后回收片段', () => {
  const seed = new Resources(base, {});
  const { item: original } = seed.importTheme(themeFromParts({ pickup: red }, 'seed'));
  const lib = new Resources(seed.data, {});
  const { item: local } = lib.importTheme(themeFromParts({ pickup: blue }, 'test'));
  const clip = lib.get(local.clips[0]), bundled = lib.get(original.id);
  lib.change(bundled, { favorite: true });
  lib.change(local, { name: '用户主题' });
  lib.remove([clip]);
  const before = structuredClone(lib.data);
  const undo = lib.remove([local, bundled]);
  assert.equal(lib.get(clip.id), undefined);
  assert.equal(lib.get(original.id).deleted, true);
  undo();
  assert.deepEqual(lib.data, before);
  assert.equal(lib.get(original.id).favorite, true);
  assert.equal(lib.importTheme(themeFromParts({ pickup: blue }, 'test')).item.name, '用户主题');
  assert.equal(lib.get(clip.id).deleted, true);
  lib.replace(lib.get(local.id), 0, lib.get(bundled.clips[0]));
  assert.equal(lib.get(clip.id), undefined);
  const reloaded = new Resources(seed.data, structuredClone(lib.data));
  assert.equal(reloaded.parts(reloaded.get(local.id)).pickup.id, bundled.clips[0]);
});
