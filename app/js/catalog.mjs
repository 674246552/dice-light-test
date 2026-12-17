// 资源索引和自动标签。提取脚本、浏览器导入与状态编辑使用同一套规则。
import { analyze, decodeEffect, familyOf, FAMILIES, TYPES, N, intToHex, prepare, evaluate } from './engine.mjs';

export const KIND_NAMES = { firmware: '原生', sequence: '序列', frames: '帧动画', theme: '主题' };
export const colorTag = (family) => family === '彩虹' ? family : family + '色';
export const colorTags = FAMILIES.map(colorTag);
export const bytesOf = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export function base64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
const unique = (a) => [...new Set(a)];
const durationTag = (ms) => ms < 1000 ? '短效' : ms <= 3000 ? '中等时长' : '长效';
function paletteTags(colors) {
  const tags = unique(colors);
  if (tags.length) tags.push(tags.length === 1 && !tags.includes('彩虹') ? '单色' : '多色');
  return tags;
}

export function effectTags(e, a = analyze(e)) {
  const layers = e.layers;
  const colors = [...a.families].map(colorTag);
  const traits = layers.map((l) => {
    if (l.type === 'fill' && (!l.scroll || l.keys.length === 1) && !l.randomFace) return '常亮';
    return TYPES[l.type].short;
  });
  if (a.bound || layers.some((l) => l.hue)) traits.push('摇晃联动');
  if (layers.some((l) => l.byTopFace || l.mask.startsWith('top'))) traits.push('顶面');
  if (layers.some((l) => /pips/i.test(l.mask))) traits.push('点位');
  if (layers.some((l) => l.delay)) traits.push('分段延迟');
  if (layers.some((l) => l.fade)) traits.push('渐变过渡');
  if (layers.some((l) => l.type === 'colorField' && l.mode === 1)) colors.push('彩虹');
  if (layers.some((l) => l.type === 'faceColor')) traits.push('按面取色');
  return unique([...paletteTags(colors), ...traits, layers.length > 1 ? '多层' : '单层',
    a.infinite ? '持续循环' : a.loops > 1 ? '有限循环' : '单次',
    durationTag(a.infinite ? a.cycle : a.end)]);
}

// 对帧内全部亮灯按亮度计权，去掉占比低于 3% 的过渡色。
function frameTags(a) {
  const bytes = bytesOf(a.frames);
  const weight = new Map();
  let total = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    const r = bytes[i], g = bytes[i + 1], b = bytes[i + 2];
    const family = familyOf(intToHex(r * 65536 + g * 256 + b));
    if (!family) continue;
    const v = Math.max(r, g, b);
    weight.set(family, (weight.get(family) || 0) + v);
    total += v;
  }
  const colors = [...weight].filter(([, w]) => w >= total * .03)
    .sort((a, b) => b[1] - a[1]).map(([f]) => colorTag(f));
  return [...paletteTags(colors), '帧动画', durationTag(a.durationMs),
    (a.repeatCount === 0 || (a.repeatCount == null && a.loop)) ? '持续循环' : a.repeatCount > 1 ? '有限循环' : '单次'];
}
export function groupTags(items) {
  if (!items.length) return ['内置点数'];
  const all = unique(items.flatMap((x) => x.autoTags));
  const skip = ['单色', '多色', '单层', '多层', '短效', '中等时长', '长效', '单次', '持续循环', '有限循环'];
  return [...paletteTags(all.filter((t) => colorTags.includes(t))),
    ...all.filter((t) => !skip.includes(t) && !colorTags.includes(t))];
}
export function tagCatalog(data) {
  const map = new Map(data.animations.map((a) => [a.id, a]));
  for (const a of data.animations) {
    if (a.kind === 'firmware') a.autoTags = effectTags(decodeEffect(bytesOf(a.blob)));
    if (a.kind === 'frames') a.autoTags = frameTags(a);
  }
  for (const a of data.animations) {
    if (a.kind === 'sequence') {
      const ms = a.steps.reduce((n, s) => n + s.holdMs, 0);
      a.autoTags = [...groupTags(a.steps.map((s) => map.get(s.id))), '序列', durationTag(ms), '单次'];
    }
  }
  for (const t of data.themes) t.autoTags = groupTags(t.clips.map((id) => map.get(id)));
  return data;
}

// 帧与序列走独立的播放时钟，不伪装成可写入骰子灯库的单段动画。
export function preparePortable(a, resolve) {
  if (a.kind === 'frames') {
    const bytes = bytesOf(a.frames);
    const stride = N * 3;
    return {
      duration: a.frameCount * 1000 / a.fps,
      draw(t, opt, out) {
        const first = Math.min(a.frameCount - 1, Math.floor(t * a.fps / 1000)) * stride;
        for (let i = 0; i < stride; i++) out[i] = bytes[first + i] / 255;
      },
    };
  }
  let duration = 0;
  const steps = a.steps.map(({ id, holdMs }) => {
    const start = duration;
    duration += holdMs;
    return { prep: prepare(resolve(id)), start, end: duration };
  });
  return {
    duration: Math.max(1, duration),
    draw(t, opt, out) {
      const step = steps.find((x) => x.end > t) || steps.at(-1);
      evaluate(step.prep, t - step.start, opt, out);
    },
  };
}

export function portableFile(a, get) {
  const data = { version: 1, hardware: 'd6v3', name: a.name, source: a.source || a.name + '.ts',
    alias: a.alias || undefined, folderAlias: a.folderAlias || undefined, description: a.description || undefined, kind: a.kind };
  if (a.kind === 'firmware') return { ...data, blobVersion: 8, blob: a.blob };
  if (a.kind === 'sequence') return { ...data, blobVersion: 8, steps: a.steps.map(({ id, holdMs }) => ({ holdMs, blob: get(id).blob })) };
  const { fps, frames, durationMs, frameCount, pixelCount, loop, playbackMode, repeatCount, prebufferMs } = a;
  return { ...data, fps, frames, durationMs, frameCount, pixelCount, loop, playbackMode, repeatCount, prebufferMs };
}

export function matches(item, filters, query) {
  const tags = new Set([...item.autoTags, ...item.tags || []]);
  if (filters.kind && item.kind !== filters.kind) return false;
  if (filters.scope === 'archived' ? !item.archived : item.archived) return false;
  if (filters.scope === 'starred' && !item.favorite) return false;
  if (filters.scope === 'local' && !item.local) return false;
  if (filters.scope === 'current' && (item.local || item.historical || item.fromZip)) return false;
  if (filters.scope === 'zip' && !item.fromZip) return false;
  if (filters.scope === 'history' && !item.historical) return false;
  if (filters.colors.size && ![...filters.colors].some((tag) => tags.has(tag))) return false;
  if (![...filters.tags].every((tag) => tags.has(tag))) return false;
  if (!query.trim()) return true;
  const text = [item.name, item.alias, item.description, item.folderAlias, item.resultAlias, item.otherAlias,
    ...item.sources || [], ...item.aliases || [], ...item.clipNames || [], ...tags].join(' ').toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every((q) => text.includes(q));
}
