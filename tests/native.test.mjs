import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  TYPES, N, analyze, compileEffect, decodeEffect, evaluate, exportModule, maskLeds, newEffect, newLayer,
  normalizeEffect, prepare, readEffect, timing,
} from '../app/js/engine.mjs';

const single = (type, params = {}) => newEffect('show', { loops: 0, layers: [newLayer(type, params)] });

test('全部原生灯效及主题片段按原字节往返，六个顶面可预览', () => {
  const catalog = JSON.parse(readFileSync(new URL('../app/catalog/index.json', import.meta.url), 'utf8'));
  const covered = new Set();
  for (const entry of catalog.animations) {
    if (entry.kind !== 'firmware') continue;
    const source = Buffer.from(entry.blob, 'base64');
    const e = normalizeEffect(decodeEffect(source));
    const prep = prepare(e);
    e.layers.forEach((l) => covered.add(l.type));
    assert.ok(source.equals(compileEffect(e)), entry.id);
    for (let top = 1; top <= 6; top++) {
      const colors = evaluate(prep, top * 100, { top, shake: top });
      assert.equal(colors.length, 3 * N);
      assert.ok(colors.every((c) => c >= 0 && c <= 1), entry.id);
    }
  }
  assert.deepEqual(covered, new Set(Object.keys(TYPES)));
});

test('分段解析读取指定偏移，独立灯效拒绝缺失字段、未知层和多余字节', () => {
  const bytes = Buffer.from('AQEAAAAAAP8AAAAAiBMAAAAAAAoK', 'base64');
  const pair = Buffer.concat([bytes, bytes]);
  const { effect, offset } = readEffect(pair, bytes.length);
  assert.equal(effect.layers[0].type, 'rainbow');
  assert.equal(effect.layers[0].dur, 5000);
  assert.equal(offset, pair.length);
  assert.throws(() => decodeEffect(pair), /多余/);
  assert.throws(() => decodeEffect(bytes.subarray(0, -1)), /不完整/);
  for (const [index, value] of [[1, 0], [1, 9], [4, 9], [5, 6], [18, 16]]) {
    const invalid = Buffer.from(bytes);
    invalid[index] = value;
    assert.throws(() => decodeEffect(invalid));
  }
});

test('带符号参数、掩码、运动绑定和持续循环编码可以编辑', () => {
  const e = single('axial', {
    angular: true, wrap: true, scroll: -128, offset: -180, mask: 'led:01042109',
    bindRate: true, rate: 0, idle: 255,
  });
  const data = compileEffect(e);
  assert.equal(data[0], 0);
  assert.equal(data[6], 0xc5);
  const decoded = decodeEffect(data);
  const layer = decoded.layers[0];
  assert.ok(timing(decoded).infinite);
  assert.ok(analyze(decoded).bound);
  assert.equal(layer.offset, -180);
  assert.equal(layer.scroll, -128);
  assert.deepEqual(maskLeds(layer.mask), maskLeds('centers'));
  layer.scroll = 4;
  layer.mask = 'faceCenter:3';
  const changed = decodeEffect(compileEffect(decoded));
  assert.equal(changed.layers[0].scroll, 4);
  const active = maskLeds(changed.layers[0].mask);
  assert.deepEqual([...active.keys()].filter((i) => active[i]), [8]);
  assert.equal(compileEffect(newEffect())[0], 255);
});

test('按顶面取色使用固件整数采样，顶面点位仅亮出实际点数', () => {
  const palette = ['#ff0000', '#ff8000', '#ffff00', '#00ff00', '#0000ff', '#8b00ff'];
  const prep = prepare(single('fill', {
    byTopFace: true, scroll: 0, spread: 10, intensity: 255, mask: 'topPips',
    keys: palette.map((color, i) => [Math.floor(i * 166 * 255 / 1000), color]),
  }));
  for (let top = 1; top <= 6; top++) {
    const colors = evaluate(prep, 500, { top });
    let lit = 0;
    for (let i = 0; i < colors.length; i += 3) {
      const rgb = Array.from(colors.subarray(i, i + 3), (c) => Math.round(255 * c));
      if (rgb.some(Boolean)) {
        assert.equal('#' + Buffer.from(rgb).toString('hex'), palette[top - 1]);
        lit++;
      }
    }
    assert.equal(lit, top);
  }
});

test('动态颜色参与标签分析，余辉在重播时清空', () => {
  assert.ok(analyze(single('rainbow', { hue: true })).bound);
  assert.ok(analyze(single('colorField', { mode: 1 })).families.has('彩虹'));
  assert.ok(analyze(single('faceColor', { fixedColor: 0xff00ff00 })).families.has('绿'));
  const e = single('blink', { onMs: 40, delay: 40 });
  e.layers.push(newLayer('trail', { tau: 200 }));
  const p = prepare(e);
  const peak = evaluate(p, 60)[0];
  const faded = evaluate(p, 150)[0];
  assert.ok(faded > 0 && faded < peak);
  assert.equal(evaluate(p, 0)[0], 0);
});

test('先建立亮度再用色场着色的图层可独立预览', () => {
  const effect = single('axial', { blend: 'intensity', keys: [[0, '#ffffff']] });
  effect.layers.push(newLayer('colorField', { mode: 0, keys: [[0, '#00ff00']] }));
  const frame = evaluate(prepare(effect), 100);
  assert.ok(frame[1] > 0);
  assert.equal(frame[0], 0);
  assert.equal(frame[2], 0);
});

test('多行名称在游戏模块注释中合为一行，规范原文完整', async () => {
  const effect = single('orbit');
  effect.name = '第一行\r\n第二行';
  const text = exportModule(effect.name, [{ name: 'show', effect }]);
  const result = await import('data:text/javascript,' + encodeURIComponent(text));
  assert.equal(result.spec.show.name, effect.name);
  assert.deepEqual(result.lights.show, compileEffect(effect));
});
