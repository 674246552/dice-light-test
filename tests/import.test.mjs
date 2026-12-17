import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Resources } from '../app/js/resources.mjs';
import { tagCatalog } from '../app/js/catalog.mjs';
import { themePartIndices } from '../app/js/theme.mjs';
import { buildScene } from '../app/lib/dice-web-bluetooth/lights.mjs';
import { compileEffect, PLAY_ORDER } from '../app/js/engine.mjs';

const index = new URL('../app/catalog/index.json', import.meta.url);
const data = JSON.parse(readFileSync(index));
const { stats, animations, themes } = data;

test('随附所有原生灯效、序列可装入 RAM，主题的示例槽位和当前顶面预览一致', () => {
  const resources = new Resources(data, {});
  for (const a of animations) {
    if (a.kind === 'frames') continue;
    const ids = a.steps ? a.steps.map(step => step.id) : [a.id];
    const entries = Object.fromEntries(ids.map(id => [id, compileEffect(resources.effect(id))]));
    const scene = buildScene(entries);
    assert.equal(scene.indices.size, new Set(ids).size, a.name);
    for (const id of ids) assert.equal(scene.continuous.has(id), resources.bytes(id)[0] === 0, a.name);
  }
  for (const t of themes) {
    for (let top = 1; top <= 6; top++) {
      const slots = themePartIndices(t, { top });
      const part = PLAY_ORDER.find(k => Number.isInteger(slots[k]));
      if (t.clips.length) {
        assert.ok(part, t.name);
        assert.equal(t.clips[slots[part]], resources.parts(t, top)[part].id, t.name);
      } else assert.equal(part, undefined);
    }
  }
});

test('每个动画及主题入口都能追溯到素材，所有引用均为原生灯效', () => {
  assert.equal(animations.length, stats.animations);
  assert.equal(themes.length, stats.themes);
  const items = [...animations, ...themes];
  const ids = new Map(items.map((a) => [a.id, a]));
  assert.equal(ids.size, items.length);
  const sources = new Set(items.flatMap((a) => a.sources));
  const count = (re) => [...sources].filter((p) => re.test(p)).length;
  assert.equal(count(/^anim\/.*\.ts$/), stats.sourceAnimations);
  assert.equal(count(/^configs(-dev)?\/.*\.ts$/), stats.sourceThemes);
  for (const a of items) {
    const clips = a.clips || a.steps?.map((s) => s.id) || [];
    for (const ref of clips) assert.equal(ids.get(ref)?.kind, 'firmware', a.name);
    if (a.kind === 'theme') {
      assert.equal(a.clipNames.length, clips.length);
      assert.equal(a.clipDescriptions.length, clips.length);
    }
    if (a.kind === 'frames') assert.equal(Buffer.from(a.frames, 'base64').length, a.frameCount * 28 * 3);
    assert.ok(a.aliases.includes(a.alias));
    assert.ok(a.sources.length);
  }
  const parts = new Set(themes.flatMap((t) => [t.resultAlias, t.otherAlias]).filter(Boolean));
  assert.equal(parts.size, stats.parts);
  for (const entry of stats.legacy) assert.ok(readFileSync(new URL(entry.file, index)).length);
});

test('不同别名的相同灯效合并，同名的不同版本和历史备份可分别访问', () => {
  const breath = animations.filter((a) => a.aliases.includes('0.5'));
  assert.equal(breath.length, 1);
  assert.ok(breath[0].aliases.includes('12.36'));
  const variants = themes.filter((a) => a.alias === 'tower-blue');
  assert.ok(variants.some((a) => a.fromZip));
  assert.ok(variants.some((a) => a.historical));
  assert.ok(variants.some((a) => !a.historical && !a.fromZip));
  assert.equal(new Set(variants.map((a) => a.clips.join(','))).size, variants.length);
});

test('全部灯效与主题导出后重新导入可命中唯一原条目', () => {
  const library = {};
  const resources = new Resources(data, library);
  for (const a of [...animations, ...themes]) {
    const file = resources.file(a);
    const { item, added } = a.kind === 'theme'
      ? resources.importTheme(Buffer.from(file.content, 'base64'), file.name, file.meta)
      : resources.importAnimation(JSON.parse(file.content));
    assert.equal(added, false, a.name);
    assert.equal(item.id, a.id, a.name);
  }
  assert.equal(library.animations.length + library.themes.length, 0);
});

test('索引中的自动标签与当前灯效、主题参数一致', () => {
  const regenerated = tagCatalog(structuredClone(data));
  for (const key of ['animations', 'themes']) {
    data[key].forEach((a, i) => {
      assert.ok(a.autoTags.length && a.autoTags.every((tag) => typeof tag === 'string' && tag.length));
      assert.equal(new Set(a.autoTags).size, a.autoTags.length);
      assert.deepEqual(a.autoTags, regenerated[key][i].autoTags, a.name);
    });
  }
});
