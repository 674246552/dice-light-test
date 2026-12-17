import test from 'node:test';
import assert from 'node:assert/strict';
import { compileEffect, newEffect, newLayer } from '../app/js/engine.mjs';
import {
  encodeTheme, parseTheme, replaceThemeSlot, themeParts, themeSignature, themeSlots, themeStateClips,
} from '../app/js/theme.mjs';

function theme(clips, rules = [], pools = [], disabled = 0) {
  const header = Uint8Array.of(0xce, 0xd1, 9, rules.length, pools.length, clips.length, 1, 0,
    ...new Uint8Array(8), 116, ...new Uint8Array(15), ...rules.flat(), ...pools.flat());
  new DataView(header.buffer).setUint32(8, disabled, true);
  return { alias: 't', header: btoa(String.fromCharCode(...header)), clips };
}

const clip = (type, options) => compileEffect(newEffect('pickup', { layers: [newLayer(type, options)] }));

test('设备内置点数主题可以没有灯效，重命名后说明文件的签名有效', () => {
  const original = Buffer.from('ztEJAAAAAAAAAAEA/gBAADMuMTQAAAAAAAAAAAAAAAD22kmF', 'base64');
  const parsed = parseTheme(original);
  assert.equal(parsed.alias, '3.14');
  assert.deepEqual(themeSlots(parsed), []);
  assert.deepEqual(themeParts(parsed), {});
  assert.deepEqual(encodeTheme(parsed), new Uint8Array(original));
  assert.equal(themeSignature(original), '36:c9362f77');
  const renamed = encodeTheme({ ...parsed, alias: '五个汉字长' });
  assert.equal(parseTheme(renamed).alias, '五个汉字长');
  assert.equal(themeSignature(renamed), themeSignature(original));
  assert.throws(() => encodeTheme({ ...parsed, alias: '超过五个汉字' }), /15/);
  renamed[16] ^= 1;
  assert.throws(() => parseTheme(renamed), /CRC32/);
});

test('同一灯效可绑定多个事件，组合依照池顺序、顶面条件及禁用位取值', () => {
  const source = theme(['a', 'b', 'c'], [
    [17, 255, 7, 0], [18, 255, 7, 0], [19, 255, 6, 2], [20, 255, 6, 2],
    [21, 255, 7, 1], [21, 5, 7, 2], [23, 255, 7, 0],
  ], [[17, 1], [17, 0], [18, 0], [18, 1]], 1 << 19);
  assert.equal(themeSlots(source)[0].label, '拿起 / 摇晃 / 退出 / 拿起池 2 / 摇晃池 1');
  assert.deepEqual(themeParts(source), { pickup: 'b', shake: 'a', land: 'c', result: 'c' });
  assert.deepEqual(themeParts(source, { top: 1, pool: 3 }),
    { pickup: 'a', shake: 'b', land: 'c', result: 'b' });
});

test('替换共用槽位后保留全部规则和池，校验失败不能修改原主题', () => {
  const source = theme(['a', 'b'], [[17, 255, 7, 1], [21, 255, 7, 0]], [[18, 1]]);
  source.clipNames = ['结果', '运动'];
  const registry = { a: clip('rainbow'), b: clip('breath'), c: clip('noise') };
  const get = (id) => registry[id];
  const next = replaceThemeSlot(source, 1, 'c', get);
  assert.deepEqual(next.clipNames, ['结果', '']);
  assert.equal(next.header, source.header);
  const parsed = parseTheme(encodeTheme(next, get));
  assert.deepEqual(parsed.clips, [registry.a, registry.c]);
  assert.deepEqual(themeParts(parsed), { pickup: registry.c, shake: registry.c, result: registry.a });
  assert.throws(() => replaceThemeSlot(source, 2, 'c', get), /槽位/);
  assert.throws(() => replaceThemeSlot(source, 1, 'frames', get), /原生/);
  assert.deepEqual(source.clips, ['a', 'b']);
  assert.deepEqual(source.clipNames, ['结果', '运动']);
});

test('点数只接受符合固件要求的静态顶面灯效', () => {
  const fixed = { mask: 'topPips', scroll: 0, fade: 150 };
  const source = theme([clip('fill', fixed)], [[22, 255, 7, 0]]);
  assert.deepEqual(parseTheme(encodeTheme(source)).clips, source.clips);
  const palette = { ...fixed, keys: [[0, '#ff0000'], [255, '#0000ff']] };
  assert.doesNotThrow(() => replaceThemeSlot(source, 0, clip('fill', { ...palette, byTopFace: true })));
  for (const layer of [palette, { ...fixed, fade: 0 }, { ...fixed, rate: 20 }, { ...fixed, scroll: 1 }]) {
    assert.throws(() => replaceThemeSlot(source, 0, clip('fill', layer)), /点数/);
  }
});

test('主题按整包计数并校验索引、事件和优先级', () => {
  const layer = newLayer('fill', { keys: [[0, '#000000'], [64, '#ffaa00'], [128, '#ff00aa'], [255, '#000000']] });
  const long = compileEffect(newEffect('result', { layers: Array(8).fill(layer) }));
  assert.ok(long.length > 240);
  assert.deepEqual(parseTheme(encodeTheme(theme([long]))).clips, [long]);
  assert.throws(() => encodeTheme(theme(Array(8).fill(long))), /2048/);
  assert.throws(() => encodeTheme(theme([long], [[21, 255, 7, 1]])), /引用/);
  assert.throws(() => encodeTheme(theme([long], [[21, 255, 8, 0]])), /优先级/);
  assert.throws(() => encodeTheme(theme([long], [], [[21, 0]])), /动画池/);
});

test('拆分主题按各自的池顺序收齐拿起和摇晃，再补普通规则，每个状态独立去重', () => {
  const source = theme(['a', 'b', 'c', 'a', 'd'], [
    [17, 255, 7, 4], [17, 0, 7, 1], [18, 255, 7, 3],
    [19, 255, 7, 2], [20, 255, 7, 2],
  ], [[17, 2], [18, 1], [17, 0], [18, 2], [17, 3], [18, 1]]);
  assert.deepEqual(themeStateClips(source), {
    pickup: ['c', 'a', 'b', 'd'], shake: ['b', 'c', 'a'], toss: ['c'], land: ['c'],
  });
});

test('拆分展示效果按点数顺序收齐所有分支，默认项排在最后，跳过独立点数和系统事件', () => {
  const source = theme(['default', 'six', 'one', 'other'], [
    [21, 255, 7, 0], [21, 5, 7, 1], [21, 0, 7, 2], [21, 3, 7, 2],
    [16, 255, 7, 3], [22, 255, 7, 3], [23, 255, 7, 3], [1, 255, 7, 3],
  ]);
  assert.deepEqual(themeStateClips(source), { result: ['one', 'six', 'default'] });
});

test('拆分忽略禁用的事件、关闭的动画池和未绑定的槽位，不生成空状态', () => {
  const source = theme(['a', 'b', 'c'], [[17, 255, 7, 0], [18, 255, 7, 0]],
    [[17, 1], [18, 1]], 1 << 17);
  assert.deepEqual(themeStateClips(source), { shake: ['b', 'a'] });
  const header = Buffer.from(source.header, 'base64');
  header[6] = 0;
  assert.deepEqual(themeStateClips({ ...source, header: header.toString('base64') }), { shake: ['a'] });
  assert.deepEqual(themeStateClips(theme([])), {});
});
