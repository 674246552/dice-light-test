import { decodeEffect, compileEffect, clone, uid, MAX_CLIP, PLAY_ORDER } from './engine.mjs';
import { bytesOf, base64, portableFile, preparePortable, tagCatalog, groupTags } from './catalog.mjs';
import { parseTheme, themeSignature, encodeTheme, replaceThemeSlot, themeParts, themeStateClips } from './theme.mjs';

export const splitTags = (value) => [...new Set(value.trim().split(/[,，、\s]+/).filter(Boolean))];
const label = (s) => typeof s === 'string' ? s.trim() : '';
const validInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const priority = (item) => item.deleted ? 0 : item.archived ? 1 : 2;

// 以播放数据为键。原生段按字节，序列按共享片段及保持时长，主题忽略名称字段。
export function keyOf(a) {
  if (a.kind === 'firmware') return a.blob;
  if (a.kind === 'frames') return JSON.stringify([a.frames, a.fps, a.durationMs, a.loop,
    a.playbackMode ?? 'auto', a.repeatCount ?? null, a.prebufferMs ?? null]);
  if (a.kind === 'sequence') return JSON.stringify(a.steps.map((s) => [s.id, s.holdMs]));
  const header = bytesOf(a.header);
  header.fill(0, 16, 32);
  return base64(header) + ':' + a.clips.join(',');
}

// 先准备整批副本，再由界面一次保存。同一个动画在不同状态下可以独立编辑。
export function stateCopies(existing, incoming) {
  const states = new Set(incoming.map((e) => e.state));
  const key = (e) => e.state + ':' + base64(compileEffect(e));
  const known = new Map();
  for (const e of existing) if (states.has(e.state)) known.set(key(e), e);
  const added = [], skipped = [], now = Date.now();
  for (const e of incoming) {
    const k = key(e);
    if (known.has(k)) { skipped.push(known.get(k)); continue; }
    const copy = { ...clone(e), id: uid(), createdAt: now, updatedAt: now };
    known.set(k, copy);
    added.push(copy);
  }
  return { added, skipped };
}

// 整框替换只对新主题内部去重。先准备好所有片段，解析失败时旧灯效和引用保持原样。
export function replaceStateEffects(db, incoming) {
  const { added } = stateCopies([], incoming);
  const previous = db.effects;
  const removed = new Set(previous.filter(e => PLAY_ORDER.includes(e.state)).map(e => e.id));
  const defaults = { ...db.prefs.defaults };
  const moved = [];
  for (const suite of db.suites) {
    for (const [key, id] of Object.entries(suite.moved || {})) {
      if (!removed.has(id)) continue;
      moved.push({ suite, key, id });
      delete suite.moved[key];
    }
  }
  db.effects = previous.filter(e => !PLAY_ORDER.includes(e.state)).concat(added);
  for (const key of PLAY_ORDER) db.prefs.defaults[key] = added.find(e => e.state === key)?.id ?? null;
  return { added, removed: removed.size, undo() {
    db.effects = previous;
    Object.assign(db.prefs.defaults, defaults);
    for (const { suite, key, id } of moved) suite.moved[key] = id;
  } };
}

// 只在 library.json 中存储新增资源和用户的修改。资源引用使用稳定的 id。
export class Resources {
  constructor(base, data) {
    this.data = data;
    data.edits ??= {};
    data.tags ??= [];
    data.animations ??= [];
    data.themes ??= [];
    this.items = new Map();
    this.effects = new Map();
    this.keys = new Map();
    const add = (a, local) => {
      const item = { ...a, ...data.edits[a.id], kind: a.kind || 'theme', local };
      this.items.set(a.id, item);
      this.index(item);
    };
    for (const a of [...base.animations, ...base.themes]) add(a, false);
    for (const a of [...data.animations, ...data.themes]) add(a, true);
  }
  get = (id) => this.items.get(id);
  bytes = (id) => bytesOf(this.get(id).blob);
  effect = (id) => {
    if (!this.effects.has(id)) {
      const a = this.get(id);
      // 预览中的片段可能在改名后才被拖出或导出，始终读取库里的当前名称。
      this.effects.set(id, { ...decodeEffect(this.bytes(id)), id, get name() { return a.name; }, tags: a.tags || [],
        origin: a.alias || '灯效素材', desc: a.description || '', source: 'catalog' });
    }
    return this.effects.get(id);
  };
  preview(a) {
    return a.kind === 'firmware' ? this.effect(a.id) : preparePortable(a, this.effect);
  }
  parts(t, top = 6) {
    const parts = {};
    for (const [state, id] of Object.entries(themeParts(t, { top }))) parts[state] = { ...this.effect(id), state };
    return parts;
  }
  stateEffects(t) {
    return Object.entries(themeStateClips(t)).flatMap(([state, ids]) => ids.map((id) => {
      const effect = this.effect(id);
      return { ...effect, state, source: 'theme', origin: t.name,
        tags: [...new Set([...effect.tags, t.alias])] };
    }));
  }
  change(a, patch) {
    Object.assign(this.data.edits[a.id] ??= {}, patch);
    Object.assign(a, patch);
    this.effects.delete(a.id);
    if ('archived' in patch) this.reindex();
  }
  // 同内容可有多个副本。优先返回库里可见的条目，仍保留已删除片段供引用和重新导入。
  index(item) {
    const key = keyOf(item), other = this.get(this.keys.get(key));
    if (!other || priority(item) > priority(other)) this.keys.set(key, item.id);
  }
  reindex() {
    this.keys.clear();
    for (const item of this.items.values()) this.index(item);
  }
  remove(items) {
    // 只复制要修改的记录，撤销时连同回收的引用、原排序和用户标记一起恢复。
    const previous = this.items;
    const { animations, themes, edits } = this.data;
    this.items = new Map(previous);
    this.data.edits = { ...edits };
    for (const a of items) {
      if (this.get(a.id) !== a || a.deleted) continue;
      this.items.set(a.id, { ...a, deleted: true });
      this.data.edits[a.id] = { ...edits[a.id], deleted: true };
      this.effects.delete(a.id);
    }
    this.cleanup();
    return () => {
      this.items = previous;
      Object.assign(this.data, { animations, themes, edits });
      this.effects.clear();
      this.reindex();
    };
  }
  // 整批标记后再检查引用。保留随附资源和仍在使用的片段，包括已归档主题、序列的片段。
  cleanup() {
    const used = new Set();
    for (const a of this.items.values()) {
      if (a.local && a.deleted) continue;
      if (a.kind === 'theme') for (const id of a.clips) used.add(id);
      if (a.kind === 'sequence') for (const step of a.steps) used.add(step.id);
    }
    const keep = ({ id }) => {
      if (!this.get(id).deleted || used.has(id)) return true;
      this.items.delete(id);
      this.effects.delete(id);
      delete this.data.edits[id];
      return false;
    };
    this.data.animations = this.data.animations.filter(keep);
    this.data.themes = this.data.themes.filter(keep);
    this.reindex();
  }
  record(a) {
    const key = a.kind === 'theme' ? 'themes' : 'animations';
    this.data[key].unshift(a);
    const item = { ...a, local: true };
    this.items.set(a.id, item);
    this.index(item);
    return item;
  }
  copyTheme(t, name) {
    const { alias, header, clips, clipNames, clipDescriptions, tags } = t;
    return this.record({ id: uid('t'), name, kind: 'theme', alias, header, clips: [...clips],
      clipNames, clipDescriptions, tags, sources: [t.name], autoTags: [...t.autoTags] });
  }
  replace(t, index, a) {
    if (!a || a.kind !== 'firmware') throw new Error('主题槽位只支持原生灯效');
    if (t.clips[index] === a.id) return t;
    const draft = replaceThemeSlot(t, index, a.id, this.bytes);
    const item = t.local ? t : this.copyTheme(t, t.name + ' 副本');
    const patch = { clips: draft.clips, clipNames: draft.clips.map((id, i) => i === index ? a.name : t.clipNames?.[i] || this.get(id).name),
      clipDescriptions: draft.clips.map((id, i) => i === index ? a.description || '' : t.clipDescriptions?.[i] || ''),
      autoTags: groupTags(draft.clips.map(this.get)), description: '' };
    this.change(item, patch);
    this.cleanup();
    return item;
  }
  saveEffect(e) {
    const { item, added } = this.importAnimation({ name: e.name, description: e.desc, version: 1, blobVersion: 8,
      kind: 'firmware', blob: base64(compileEffect(e)) });
    if (added && e.tags?.length) this.change(item, { tags: [...e.tags] });
    return item;
  }
  importAnimation(raw) {
    if (raw.version !== 1 || !label(raw.name) || (raw.hardware && raw.hardware !== 'd6v3'))
      throw new Error('需要 D6V3 动画文件');
    const a = { kind: raw.kind, name: raw.name.trim(), alias: label(raw.alias), source: label(raw.source),
      folderAlias: label(raw.folderAlias), description: label(raw.description) };
    const pending = new Map();
    if (a.kind === 'frames') {
      const { frames, frameCount, pixelCount, durationMs, fps, loop, playbackMode, repeatCount, prebufferMs } = raw;
      if (pixelCount !== 28 || !validInt(frameCount, 1, 1801) || !validInt(durationMs, 100, 60000)
        || !validInt(fps, 1, 30) || typeof loop !== 'boolean' || ![undefined, 'clip', 'stream', 'auto'].includes(playbackMode)
        || (repeatCount !== undefined && !validInt(repeatCount, 0, 0xffffffff))
        || (prebufferMs !== undefined && !validInt(prebufferMs, 100, 2000))
        || typeof frames !== 'string' || bytesOf(frames).length !== frameCount * 84) throw new Error('帧动画参数或长度无效');
      Object.assign(a, { frames: base64(bytesOf(frames)), frameCount, pixelCount, durationMs, fps, loop, playbackMode, repeatCount, prebufferMs });
    } else if (raw.blobVersion === 8 && a.kind === 'sequence' && Array.isArray(raw.steps) && raw.steps.length) {
      a.steps = raw.steps.map(({ blob, holdMs }, i) => {
        if (!validInt(holdMs, 0, 60000)) throw new Error('序列时间无效');
        return { id: this.stageClip(pending, blob, a.name + ' · ' + (i + 1)), holdMs };
      });
    } else if (raw.blobVersion === 8 && a.kind === 'firmware') {
      this.stageClip(pending, raw.blob, a.name);
      pending.clear();
      a.blob = base64(bytesOf(raw.blob));
    } else throw new Error('不支持的动画类型或版本');
    return this.finishImport(a, pending);
  }
  stageClip(pending, raw, name, description = '') {
    const bytes = bytesOf(raw);
    const blob = base64(bytes);
    if (this.keys.has(blob)) return this.keys.get(blob);
    if (!pending.has(blob)) {
      const e = decodeEffect(bytes);
      if (base64(compileEffect(e)) !== blob) throw new Error('无法无损读取这段灯效');
      pending.set(blob, { id: uid('a'), kind: 'firmware', blob, name, description });
    }
    return pending.get(blob).id;
  }
  importTheme(bytes, name, meta) {
    const a = parseTheme(bytes);
    const pending = new Map();
    if (meta?.signature !== themeSignature(bytes)) meta = null;
    const clipNames = a.clips.map((_, i) => label(meta?.animations?.[i]?.name) || a.alias + ' · ' + (i + 1));
    const clipDescriptions = a.clips.map((_, i) => label(meta?.animations?.[i]?.description));
    const clips = a.clips.map((b, i) => this.stageClip(pending, base64(b), clipNames[i], clipDescriptions[i]));
    return this.finishImport({ ...a, name: name || a.alias, description: label(meta?.description),
      kind: 'theme', clips, clipNames, clipDescriptions }, pending);
  }
  finishImport(a, pending) {
    const found = this.get(this.keys.get(keyOf(a)));
    if (found?.deleted) {
      this.change(found, { deleted: false, archived: false });
      return { item: found, added: true };
    }
    if (found) return { item: found, added: false };
    a.id = uid(a.kind === 'theme' ? 't' : 'a');
    const clips = [...pending.values()];
    tagCatalog({ animations: clips, themes: [] });
    const resolve = (id) => this.get(id) || clips.find((x) => x.id === id);
    if (a.kind === 'theme') {
      a.autoTags = groupTags(a.clips.map(resolve));
    } else if (a.kind === 'sequence') {
      const refs = [...new Set(a.steps.map((s) => s.id))].map((id) => ({ ...resolve(id) }));
      tagCatalog({ animations: [...refs, a], themes: [] });
    } else tagCatalog({ animations: [a], themes: [] });
    for (const clip of clips) this.record(clip);
    return { item: this.record(a), added: true };
  }
  file(a) {
    if (a.kind !== 'theme') return { name: a.name, ext: '.diceanim', content: JSON.stringify(portableFile(a, this.get)) + '\n' };
    const bytes = encodeTheme(a, this.bytes);
    const meta = { format: 'dice-config-description', version: 1, signature: themeSignature(bytes), description: a.description || a.name,
      animations: a.clips.map((id, i) => ({ name: a.clipNames?.[i] || this.get(id).name,
        description: a.clipDescriptions?.[i] || this.get(id).description || '' })) };
    return { name: a.name, ext: '.dicecfg', content: base64(bytes), meta };
  }
}
// 先在副本上校验所有新引用，避免损坏的用户备份影响随附目录。
export function mergeCatalog(base, current, incoming) {
  const merged = structuredClone(current);
  merged.tags = [...new Set([...merged.tags, ...incoming.tags || []])];
  if (!merged.tags.every((t) => typeof t === 'string')) throw new Error('分类标签无效');
  const known = new Set([...base.animations, ...base.themes, ...merged.animations, ...merged.themes].map((a) => a.id));
  const added = [];
  for (const type of ['animations', 'themes']) {
    for (const a of incoming[type] || []) {
      if (known.has(a.id)) continue;
      if (!/^[at][a-z0-9]+$/.test(a.id) || (type === 'themes') !== (a.kind === 'theme')) throw new Error('用户资源格式无效');
      known.add(a.id); added.push(a.id); merged[type].push(a);
    }
  }
  for (const [id, patch] of Object.entries(incoming.edits || {})) {
    if (!/^[at][a-z0-9]+$/.test(id)) throw new Error('用户修改记录无效');
    if (!Object.hasOwn(merged.edits, id)) merged.edits[id] = patch;
  }
  const lib = new Resources(base, merged);
  const check = new Resources({ animations: [], themes: [] }, {});
  for (const id of new Set([...added, ...Object.keys(incoming.edits || {})])) {
    const item = lib.get(id);
    if (!item || !label(item.name) || !item.autoTags?.every((t) => typeof t === 'string') ||
        (item.tags && !item.tags.every((t) => typeof t === 'string'))) throw new Error('用户备份中有无效或缺失的资源');
    if (item.kind === 'theme') encodeTheme(item, lib.bytes);
    else check.importAnimation(portableFile(item, lib.get));
  }
  return merged;
}

export function checkSingle(e) {
  if (compileEffect(e).length > MAX_CLIP) throw new Error('该片段超过 ' + MAX_CLIP + ' 字节，不能导出给游戏，可试灯或导出原始文件');
}
