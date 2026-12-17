// node tools/import-dice.mjs [../dice-test-tool]
// 读取 D6V3 交付文件、开发配置、压缩包与导出备份。素材按内容寻址，来源及别名不参与去重。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compileEffect, decodeEffect } from '../app/js/engine.mjs';
import { parseTheme, themeSignature, themeSlots } from '../app/js/theme.mjs';
import { tagCatalog } from '../app/js/catalog.mjs';
import { keyOf } from '../app/js/resources.mjs';

const root = path.resolve(process.argv[2] || fileURLToPath(new URL('../../dice-test-tool', import.meta.url)));
const output = fileURLToPath(new URL('../app/catalog/index.json', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file));
const json = (file) => JSON.parse(read(file));
const exists = (file) => fs.existsSync(path.join(root, file));
const b64 = (b) => Buffer.from(b).toString('base64');
const bytes = (s) => Buffer.from(s, 'base64');
const hash = (prefix, value) => prefix + createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const add = (items, value) => { if (value && !items.includes(value)) items.push(value); };
const unique = (items) => [...new Set(items.filter(Boolean))];
const stats = { sourceAnimations: 0, sourceThemes: 0, animationFiles: 0, themeFiles: 0, partFiles: 0, legacy: [] };
const animations = new Map(), themes = new Map(), parts = new Map();
const sources = new Map();
const zipEntries = new Map();
const all = [];
function scan(folder = '') {
  const entries = fs.readdirSync(path.join(root, folder), { withFileTypes: true });
  for (const entry of entries) {
    const file = folder ? folder + '/' + entry.name : entry.name;
    if (entry.isDirectory() && !['node_modules', '.git', 'build', 'test', '.gradle'].includes(entry.name)) scan(file);
    if (entry.isFile() && /\.(?:diceanim|dicecfg|dicecfgpart|zip|ts)$/.test(entry.name)) all.push(file);
  }
}
scan();
all.sort();
const archives = all.filter((p) => p.endsWith('.zip'));
if (archives.length) {
  const helper = fileURLToPath(new URL('./dice-archives.py', import.meta.url));
  const options = { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 128 << 20 };
  let text;
  try {
    text = execFileSync('python', [helper, ...archives], options);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    text = execFileSync('py', ['-3', helper, ...archives], options);
  }
  for (const line of text.trim().split(/\r?\n/).filter(Boolean)) {
    const [file, data] = JSON.parse(line);
    zipEntries.set(file, bytes(data));
  }
}
const load = (p) => zipEntries.get(p) || read(p);
const readMeta = (p) => zipEntries.has(p) || (!p.includes('!/') && exists(p)) ? JSON.parse(load(p)) : null;

// 源工具只把 anim 根目录和一级目录的 .ts 作为入口。lib 目录是共享实现。
// 优先使用经源工具渲染的快照，避免每次提取都为随机灯效创造一个新版本。
const main = 'mobile-assets/d6v3/';
const manifest = json(main + 'manifest.json');
if (manifest.hardware !== 'd6v3' || manifest.pixelCount !== 28) throw Error('Expected D6V3 exports');
for (const { file } of [...manifest.animations, ...manifest.configs]) {
  if (!exists(main + file)) throw Error('Missing export: ' + file);
}
for (const file of all) {
  if (/^\.codex-tmp\/disco-before-delete-[^/]+\/disco-pool\.ts$/.test(file)) {
    stats.legacy.push({ file: 'legacy/disco-pool.ts', source: file, alias: '2.3',
      reason: '旧版 DICE_RESULT_CONFIRM 事件与 V9 不兼容，仅归档源码' });
  }
  let target;
  if (/^anim\/(?:[^/]+\/)?[^/]+\.ts$/.test(file) && !file.endsWith('.d.ts')) {
    target = main + file.replace(/^anim\//, 'mobile-animations/').replace(/\.ts$/, '.diceanim');
    stats.sourceAnimations++;
  } else if (/^configs(-dev)?\/.*\.ts$/.test(file)) {
    const name = path.basename(file, '.ts');
    target = file.startsWith('configs-dev/') ? 'mobile-assets/flight-trials/' + name.split('-')[0] + '/' + name + '.dicecfg'
      : main + file.replace(/^configs\//, 'mobile-configs/').replace(/\.ts$/, '.dicecfg');
    stats.sourceThemes++;
  } else continue;
  if (!exists(target)) throw Error('Missing D6V3 export for ' + file + ': ' + target);
  sources.set(target, file);
}

function flags(file) {
  if (file.startsWith('.codex-tmp/')) return { historical: true };
  if (file.includes('!/')) return { fromZip: true };
  return {};
}

function merge(data, file, payload) {
  const isTheme = payload.kind === 'theme';
  const map = isTheme ? themes : animations;
  const content = keyOf(payload);
  const id = hash(isTheme ? 't' : 'a', [payload.kind, content]);
  const current = map.get(id);
  const { alias, name, description = '', source, folderAlias, embedded } = data;
  if (current) {
    if (current.kind !== payload.kind || keyOf(current) !== content) throw Error('Conflicting catalog ID: ' + id);
    add(current.aliases, alias);
    // 常规条目只列实际素材路径。相同备份不重复占据搜索列表。
    if (!file.startsWith('.codex-tmp/') || current.historical) {
      add(current.sources, sources.get(file));
      add(current.sources, file);
    }
    return id;
  }
  if (payload.kind === 'firmware') {
    const decoded = decodeEffect(bytes(payload.blob));
    if (b64(compileEffect(decoded)) !== payload.blob) throw Error('Invalid native clip: ' + file);
  }
  const item = { id, name, alias, aliases: unique([alias]), description, source, folderAlias, embedded,
    sources: unique([sources.get(file), file]), ...flags(file), ...payload };
  map.set(id, item);
  return id;
}

function native(blob, data, file) {
  return merge(data, file, { kind: 'firmware', blob });
}

function animation(file, a) {
  stats.animationFiles++;
  if (a.version !== 1 || (a.hardware && a.hardware !== 'd6v3') || (a.blobVersion != null && a.blobVersion !== 8))
    throw Error('Unexpected animation format: ' + file);
  if (a.kind === 'firmware') {
    // 无版本号的旧版闪点参数为 4 个 uint16，转换为 Hz 和 5 ms 刻度各占一个字节。
    if (!a.blobVersion && /\/37\/noise-(rainbow|short)\.ts$/.test('/' + a.source)) {
      const old = bytes(a.blob);
      const params = [0, 2, 4, 6].map((n) => old.readUInt16LE(old.length - 8 + n) / (n < 4 ? 1 : 5));
      if (params.some((p) => !Number.isInteger(p) || p > 255)) throw Error('Invalid legacy NOISE: ' + file);
      a.blob = b64([...old.subarray(0, -8), ...params]);
    }
    return native(a.blob, a, file);
  }
  if (a.kind === 'sequence' && a.steps?.length) {
    const steps = a.steps.map(({ holdMs, blob }, i) => {
      if (!Number.isInteger(holdMs) || holdMs < 0 || holdMs > 60000) throw Error('Invalid sequence: ' + file);
      const name = a.name + ' · 第 ' + (i + 1) + ' 段';
      const id = native(blob, { name, alias: a.alias + '#' + (i + 1), embedded: 'sequence',
        source: a.source, folderAlias: a.folderAlias, description: a.description }, file + '#' + (i + 1));
      return { holdMs, id };
    });
    return merge(a, file, { kind: 'sequence', steps });
  }
  if (a.kind === 'frames') {
    const { kind, fps, durationMs, frameCount, pixelCount, loop, repeatCount, playbackMode, prebufferMs, frames } = a;
    if (pixelCount !== 28 || frameCount * 84 !== bytes(frames).length || !(durationMs > 0 && fps > 0))
      throw Error('Invalid D6V3 frames: ' + file);
    const payload = { kind, fps, durationMs, frameCount, pixelCount, loop, repeatCount, playbackMode, prebufferMs, frames };
    return merge(a, file, payload);
  }
  throw Error('Unknown animation: ' + file);
}

// 分件根据标志、掩码和绑定的实际动画内容关联。忽略两个分件在完整主题中的交错排列与动画表下标。
function partKey(theme, result) {
  const h = bytes(theme.header);
  const mask = result ? 7 << 21 : ~(7 << 21);
  const data = [result, result ? 0 : h[6], h.readUInt32LE(8) & mask, h.readUInt32LE(12) & mask];
  let at = 32;
  for (let i = 0; i < h[3] + h[4]; i++) {
    const length = i < h[3] ? 4 : 2;
    const rule = h.subarray(at, at + length);
    if ((rule[0] >= 21) === result) data.push([b64(rule.subarray(0, -1)), theme.clips[rule.at(-1)]]);
    at += length;
  }
  return hash('p', data);
}

function config(file) {
  const isPart = file.endsWith('.dicecfgpart');
  const part = isPart ? JSON.parse(load(file)) : null;
  const raw = isPart ? bytes(part.blob) : load(file);
  const meta = isPart ? part.metadata : readMeta(file + '.meta.json');
  const theme = parseTheme(raw);
  if (meta && (meta.signature !== themeSignature(raw) || meta.animations.length !== theme.clips.length))
    throw Error('Mismatched metadata: ' + file);
  const { alias, header } = theme;
  const name = path.basename(file, path.extname(file));
  const clipNames = [], clipDescriptions = [];
  const slots = themeSlots(theme);
  const clips = theme.clips.map((blob, i) => {
    const info = meta?.animations[i];
    clipNames.push(info?.name || '');
    clipDescriptions.push(info?.description || '');
    const title = info?.name && !/^动画 [0-9]+ /.test(info.name) ? info.name : name + ' · ' + slots[i].label;
    return native(b64(blob), { name: title, alias: alias + '#' + (i + 1), embedded: 'theme',
      description: info?.description || '', source: name + '/' + (i + 1) + '.ts' }, file + '#' + (i + 1));
  });
  if (isPart) {
    stats.partFiles++;
    const key = partKey({ header, clips }, part.type === 'result');
    if (!parts.has(key)) parts.set(key, alias);
    return;
  }
  stats.themeFiles++;
  merge({ alias, name, description: meta?.description }, file, { kind: 'theme',
    header, clips, clipNames, clipDescriptions });
}

for (const group of [all.filter((p) => !p.startsWith('.codex-tmp/')), [...zipEntries.keys()], all.filter((p) => p.startsWith('.codex-tmp/'))]) {
  const files = group.filter((p) => /\.(diceanim|dicecfg|dicecfgpart)$/.test(p));
  // 原生文件优先命名；序列、主题和分件内相同的片段共用该条目。
  const sequences = [];
  for (const file of files.filter((p) => p.endsWith('.diceanim'))) {
    const a = JSON.parse(load(file));
    if (a.kind === 'sequence') sequences.push([file, a]);
    else animation(file, a);
  }
  for (const [file, a] of sequences) animation(file, a);
  for (const ext of ['.dicecfg', '.dicecfgpart']) for (const p of files) if (p.endsWith(ext)) config(p);
}
for (const t of themes.values()) {
  t.resultAlias = parts.get(partKey(t, true));
  t.otherAlias = parts.get(partKey(t, false));
}
for (const row of json('configs/parts-manifest.json').sources) {
  const theme = [...themes.values()].find((t) => t.sources.includes('configs/' + row.source));
  if (theme?.resultAlias !== row.resultAlias || theme?.otherAlias !== row.otherAlias)
    throw Error('Cannot resolve theme parts: ' + row.source);
}
const data = tagCatalog({ version: 1, hardware: 'd6v3', stats, animations: [...animations.values()], themes: [...themes.values()] });
stats.parts = parts.size;
stats.animations = animations.size;
stats.themes = themes.size;
for (const kind of ['firmware', 'frames', 'sequence', 'theme']) {
  const entries = (kind === 'theme' ? data.themes : data.animations).filter((a) => a.kind === kind);
  stats[kind] = { total: entries.length, embedded: entries.filter((a) => a.embedded).length,
    historical: entries.filter((a) => a.historical).length, fromZip: entries.filter((a) => a.fromZip).length };
}
console.log(stats);
const rows = (items) => items.map((row) => JSON.stringify(row)).join(',\n');
const { animations: a, themes: t, ...info } = data;
const text = JSON.stringify(info).slice(0, -1) + ',\n"animations":[\n' + rows(a) + '\n],\n"themes":[\n' + rows(t) + '\n]}\n';
fs.mkdirSync(path.dirname(output), { recursive: true });
for (const legacy of stats.legacy) {
  const dest = path.join(path.dirname(output), legacy.file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, read(legacy.source));
}
fs.writeFileSync(output + '.tmp', text);
fs.renameSync(output + '.tmp', output);
