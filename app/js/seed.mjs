/* 骰子灯光规范库 · 内置灯效
 * 五个状态库的初始内容：一部分整理自已经上线的游戏（幸运7 / 真心话大冒险 / 七上八下 / 画甲虫），一部分为规范库新增。
 * 第一次打开规范库时写入 data/library.json；之后可在软件里随意修改、删除，也可以在「设置」里把缺少的内置灯效补回来。 */
import { newLayer, uid } from './engine.mjs';

const BLACK = '#000000', WHITE = '#ffffff', WARM = '#ffe6b0', GOLD = '#ffc21a', RED = '#ff2a2a', ORANGE = '#ff7a1a';
const MINT = '#1fe0b0', GREEN = '#4dff88', CHERRY = '#ff3c5a', PINK = '#ff4fa8', VIOLET = '#8a5cff', CYAN = '#28d8ff';
const SKY = '#4aa8ff', ICE = '#bfeaff', CLOVER = '#3cf07a', CREAM = '#fff3dc', BLUE = '#2f6bff';
const BUNTING = [[0, CHERRY], [64, GOLD], [128, MINT], [192, ORANGE], [255, CHERRY]];
const CANDY = [[0, PINK], [64, GOLD], [128, CYAN], [192, VIOLET], [255, PINK]];
const SUNSET = [[0, '#ff4d6d'], [85, '#ff9f1c'], [170, '#ffd23f'], [255, '#ff4d6d']];

const L = (type, o) => newLayer(type, o);
const fill = (keys, o = {}) => L('fill', { keys, scroll: 10, spread: 0, ...o });
const solid = (c, o = {}) => L('fill', { keys: [[0, c]], scroll: 0, spread: 0, ...o });
const pips = (c, o = {}) => solid(c, { mask: 'topPips', intensity: 235, dur: 60000, ...o });
const pulse = (c, o = {}) => fill([[0, BLACK], [128, c], [255, BLACK]], o);
const breath = (c, o = {}) => L('breath', { keys: [[0, c]], ...o });
const sparkle = (o = {}) => L('noise', { blend: 'add', keepBg: true, intensity: 190, keys: [[0, o.color ?? WHITE]], noise: { freq: 14, freqVar: 4, on: 40, onVar: 20, ...(o.noise || {}) }, ...o });
const rainbow = (o = {}) => L('rainbow', { byFace: true, intensity: 230, scroll: 60, spread: 10, ...o });
const bright = (b) => Math.round(b * 255);

let order = 0;
function fx(state, name, loops, layers, meta = {}) {
  return { id: 'b' + (++order).toString().padStart(3, '0') + uid('').slice(-4), name, state, tags: meta.tags || [], desc: meta.desc || '', loops, trans: meta.trans || 0, layers, source: 'builtin', origin: meta.origin || '规范库', createdAt: 0, updatedAt: 0 };
}

export function builtinEffects() {
  order = 0;
  return [
    // ================= 拿起 =================
    fx('pickup', '暖白柔光呼吸', 255, [breath(WARM, { dur: 1000, intensity: bright(0.55) })], { origin: '幸运7', tags: ['柔和', '通用'], desc: '拿起骰子时暖白色柔和呼吸，像握住一盏小灯。' }),
    fx('pickup', '薄荷唤醒', 255, [breath(MINT, { dur: 1000, intensity: bright(0.55) })], { origin: '真心话大冒险', tags: ['清新'], desc: '薄荷绿柔和呼吸，告诉玩家骰子已经醒了。' }),
    fx('pickup', '金色灯笼', 255, [breath(GOLD, { dur: 1600, intensity: bright(0.45) })], { origin: '幸运7', tags: ['等待', '慢'], desc: '金色慢呼吸，适合“轮到你投骰”的等待阶段。' }),
    fx('pickup', '铅笔黄呼吸', 255, [breath('#ffd23f', { dur: 1000, intensity: bright(0.55) })], { origin: '画甲虫', tags: ['明快'] }),
    fx('pickup', '本色三连闪', 3, [pulse(CHERRY, { dur: 360, intensity: bright(0.95) })], { origin: '幸运7', tags: ['打招呼', '识别'], desc: '樱桃红快闪三下，用于连上骰子 / 找出这颗骰子。' }),
    fx('pickup', '彩旗光带慢转', 255, [fill(BUNTING, { intensity: 70, dur: 4000, spread: 10 })], { origin: '幸运7', tags: ['氛围', '低亮'], desc: '彩旗四色光带绕骰子慢慢转圈，低亮度待机。' }),
    fx('pickup', '渐亮苏醒', 1, [
      fill([[0, BLACK], [255, WARM]], { dur: 700 }),
      breath(WARM, { dur: 1400, delay: 700, intensity: 200 }),
    ], { tags: ['唤醒'], desc: '从全黑慢慢亮起暖白，再转入呼吸。', }),
    fx('pickup', '冰蓝心跳', 255, [fill([[0, BLACK], [30, ICE], [70, BLACK], [110, ICE], [150, BLACK], [255, BLACK]], { dur: 1100, intensity: 220 })], { tags: ['心跳', '冷色'], desc: '冰蓝色“咚咚”两下的心跳节奏。' }),
    fx('pickup', '顶面点位亮起', 1, [solid(WARM, { mask: 'topPips', dur: 60000, fade: 400, intensity: 220 })], { tags: ['点位', '简洁'], desc: '只亮拿起瞬间朝上那一面的点位。' }),
    fx('pickup', '紫罗兰微光', 255, [breath(VIOLET, { dur: 2000, intensity: bright(0.3) })], { origin: '画甲虫', tags: ['低亮', '神秘'] }),

    // ================= 抛出 =================
    fx('toss', '白金彗星', 255, [
      fill([[0, WHITE], [36, GOLD], [96, ORANGE], [150, BLACK], [255, BLACK]], { dur: 280, spread: 10 }),
      sparkle({ dur: 280, intensity: 230 }),
    ], { origin: '幸运7', tags: ['彗星', '快'], desc: '白金色彗星绕骰子飞转，加白色闪点，像一颗流星。' }),
    fx('toss', '青色流星', 255, [
      fill([[0, WHITE], [30, CYAN], [110, BLUE], [170, BLACK], [255, BLACK]], { dur: 240, spread: 10 }),
      sparkle({ dur: 240, intensity: 200, color: ICE }),
    ], { tags: ['彗星', '冷色'] }),
    fx('toss', '闪电频闪', 255, [L('blink', { keys: [[0, WHITE]], dur: 110, onMs: 35, intensity: 255 })], { tags: ['频闪', '激烈'], desc: '白光高速频闪。' }),
    fx('toss', '彩虹飞旋', 255, [rainbow({ dur: 300, scroll: 10 })], { tags: ['彩虹', '快'], desc: '按面彩虹高速飞转。' }),
    fx('toss', '火焰升腾', 255, [
      fill([[0, RED], [128, ORANGE], [255, RED]], { dur: 360, spread: 10, intensity: 220 }),
      sparkle({ dur: 360, intensity: 230, color: '#ffd23f', noise: { freq: 24, freqVar: 6, on: 30, onVar: 15 } }),
    ], { tags: ['火焰', '暖色'] }),
    fx('toss', '双子光环', 255, [fill([[0, WHITE], [30, PINK], [70, BLACK], [128, WHITE], [158, CYAN], [198, BLACK], [255, WHITE]], { dur: 320, spread: 10 })], { tags: ['双色', '快'], desc: '一粉一青两束光对称追逐。' }),
    fx('toss', '金粉喷洒', 255, [
      solid(GOLD, { intensity: 60, dur: 400 }),
      sparkle({ dur: 400, intensity: 255, color: '#fff0b0', noise: { freq: 32, freqVar: 8, on: 25, onVar: 10 } }),
    ], { tags: ['闪点', '暖色'] }),

    // ================= 摇晃 =================
    fx('shake', '彩旗光带绕圈', 255, [fill(BUNTING, { dur: 700, spread: 10, rate: 30, idle: 110, intensity: 255 })], { origin: '幸运7', tags: ['摇晃联动', '派对'], desc: '彩旗四色光带绕骰子转，摇得越猛转得越快、越亮。' }),
    fx('shake', '绿色光波', 255, [fill([[0, '#06401c'], [128, GREEN], [255, '#06401c']], { dur: 600, spread: 20, rate: 30, idle: 140, intensity: 255 })], { origin: '真心话大冒险', tags: ['摇晃联动'] }),
    fx('shake', '糖果光带', 255, [fill(CANDY, { dur: 700, spread: 10, rate: 30, idle: 110, intensity: 255 })], { origin: '七上八下', tags: ['摇晃联动', '糖果'] }),
    fx('shake', '日落调色盘', 255, [fill(SUNSET, { dur: 900, spread: 10, rate: 30, idle: 110, intensity: 255 })], { origin: '画甲虫', tags: ['摇晃联动', '暖色'] }),
    fx('shake', '彩虹加速', 255, [rainbow({ dur: 1200, scroll: 10, byFace: false, rate: 40, idle: 90, hue: true, intensity: 250 })], { tags: ['摇晃联动', '彩虹'], desc: '彩虹绕骰子流转，摇晃越猛越快、越亮，色相也会偏移。' }),
    fx('shake', '心跳加速', 255, [pulse(RED, { dur: 700, rate: 35, idle: 120, intensity: 255 })], { tags: ['摇晃联动', '紧张'], desc: '红色脉冲，越摇心跳越快。' }),
    fx('shake', '闪点沸腾', 255, [
      solid(VIOLET, { intensity: 60, dur: 1000 }),
      sparkle({ dur: 1000, intensity: 240, rate: 40, color: WHITE, noise: { freq: 18, freqVar: 6, on: 35, onVar: 15 } }),
    ], { tags: ['摇晃联动', '闪点'], desc: '暗紫底色上的白色闪点，摇得越猛越密。' }),
    fx('shake', '蓝紫漩涡', 255, [fill([[0, BLUE], [85, VIOLET], [170, CYAN], [255, BLUE]], { dur: 800, scroll: -10, spread: 10, rate: 30, idle: 120, intensity: 255 })], { tags: ['摇晃联动', '冷色'] }),

    // ================= 落地 =================
    fx('land', '红光一闪 · 彩虹律动', 1, [
      fill([[0, RED], [70, RED], [255, BLACK]], { dur: 300 }),
      rainbow({ dur: 6000, delay: 260, fade: 150, scroll: 120 }),
      sparkle({ dur: 6000, delay: 260 }),
    ], { origin: '幸运7', tags: ['冲击', '彩虹'], desc: '触桌一瞬红光闪一次，随后按面彩虹 + 白色闪点，直到停稳。' }),
    fx('land', '粉色冲击', 1, [
      pulse(PINK, { dur: 260, keys: [[0, BLACK], [60, PINK], [255, BLACK]] }),
      rainbow({ dur: 6000, delay: 220, fade: 150, scroll: 120 }),
      sparkle({ dur: 6000, delay: 220 }),
    ], { origin: '七上八下', tags: ['冲击', '彩虹'] }),
    fx('land', 'POW 白闪 · 网点', 1, [
      fill([[0, BLACK], [40, WHITE], [255, BLACK]], { dur: 240 }),
      solid(VIOLET, { intensity: 90, dur: 6000, delay: 200, fade: 150 }),
      sparkle({ dur: 6000, delay: 200, intensity: 220, color: GOLD, noise: { freq: 16, freqVar: 4, on: 40, onVar: 20 } }),
    ], { origin: '画甲虫', tags: ['冲击', '漫画'] }),
    fx('land', '白光爆闪', 1, [fill([[0, WHITE], [40, WHITE], [255, BLACK]], { dur: 450, intensity: 255 })], { tags: ['冲击', '简洁'], desc: '一次干脆的白光爆闪后熄灭。' }),
    fx('land', '金色涟漪', 1, [fill([[0, BLACK], [20, GOLD], [80, BLACK], [120, '#a57a10'], [170, BLACK], [200, '#4a3608'], [255, BLACK]], { dur: 1200, intensity: 255 })], { tags: ['涟漪', '暖色'], desc: '金光一圈圈减弱，像水面涟漪。' }),
    fx('land', '蓝色落水', 1, [
      fill([[0, ICE], [40, SKY], [255, BLACK]], { dur: 400 }),
      fill([[0, '#0a2a66'], [128, BLUE], [255, '#0a2a66']], { dur: 1500, delay: 350, fade: 300, spread: 10, intensity: 170 }),
    ], { tags: ['冷色'] }),
    fx('land', '烟花绽放', 1, [
      fill([[0, WHITE], [50, WHITE], [255, BLACK]], { dur: 300 }),
      sparkle({ dur: 2500, delay: 150, intensity: 255, color: PINK, noise: { freq: 22, freqVar: 6, on: 60, onVar: 30 } }),
      sparkle({ dur: 2500, delay: 150, intensity: 255, color: GOLD, noise: { freq: 22, freqVar: 6, on: 60, onVar: 30 } }),
      sparkle({ dur: 2500, delay: 150, intensity: 255, color: CYAN, noise: { freq: 22, freqVar: 6, on: 60, onVar: 30 } }),
    ], { tags: ['闪点', '多彩'], desc: '白闪后粉、金、青三色闪点四处绽放。' }),

    // ================= 展示结果 =================
    fx('result', '彩虹留一秒 · 暖白点数', 1, [
      rainbow({ dur: 1000, scroll: 20 }),
      sparkle({ dur: 1000 }),
      pips(WARM, { delay: 1000, fade: 300 }),
    ], { origin: '幸运7', tags: ['点数', '通用'], desc: '停稳后彩虹再留 1 秒，然后只亮顶面点数（暖白）。' }),
    fx('result', '幸运金三连闪', 1, [
      fill([[0, BLACK], [22, GOLD], [60, BLACK], [100, GOLD], [140, BLACK], [180, GOLD], [255, BLACK]], { dur: 1500 }),
      sparkle({ dur: 1700, intensity: 220, color: CLOVER, noise: { freq: 20, freqVar: 5, on: 40, onVar: 20 } }),
      pips(GOLD, { delay: 1500, fade: 300 }),
    ], { origin: '幸运7', tags: ['点数', '好结果'], desc: '金色三连闪 + 四叶草绿闪点，然后顶面点数金色。' }),
    fx('result', '橙光扫两圈', 1, [
      fill([[0, ORANGE], [90, BLACK], [128, BLACK], [218, ORANGE], [255, ORANGE]], { intensity: 240, dur: 1500, scroll: 20, spread: 10 }),
      pips(ORANGE, { delay: 1400, fade: 300 }),
    ], { origin: '幸运7', tags: ['点数', '差一点'] }),
    fx('result', '暖白淡亮', 1, [
      fill([[0, BLACK], [90, WARM], [255, BLACK]], { intensity: 120, dur: 1000 }),
      pips(WARM, { intensity: 150, delay: 800, fade: 300 }),
    ], { origin: '幸运7', tags: ['点数', '普通结果'] }),
    fx('result', '青色点数常亮', 255, [pips(CYAN, { fade: 300 })], { tags: ['点数', '简洁'], desc: '只亮顶面点数（青色），一直保持。' }),
    fx('result', '奶油白点数', 1, [
      solid(VIOLET, { intensity: 80, dur: 500 }),
      sparkle({ dur: 500, intensity: 180, noise: { freq: 12, freqVar: 3, on: 40, onVar: 20 } }),
      solid(CREAM, { mask: 'topPips', intensity: 235, dur: 60000, delay: 250, fade: 250 }),
    ], { origin: '画甲虫', tags: ['点数'] }),
    fx('result', '冠军彩虹狂欢', 8, [
      rainbow({ intensity: 240, dur: 1000, scroll: 20, byFace: false }),
      sparkle({ dur: 1000, intensity: 230, noise: { freq: 22, freqVar: 5, on: 40, onVar: 20 } }),
      fill([[0, BLACK], [30, GOLD], [110, BLACK], [255, BLACK]], { blend: 'add', intensity: 170, dur: 1000 }),
    ], { origin: '幸运7', tags: ['庆祝', '好结果'], desc: '彩虹流转 + 白色闪点 + 每秒一次金闪，约 8 秒。' }),
    fx('result', '失落红光', 1, [
      fill([[0, BLACK], [45, '#ff5a4a'], [100, BLACK], [150, '#ff5a4a'], [205, BLACK], [255, BLACK]], { dur: 640 }),
      solid('#ff5a4a', { mask: 'topPips', intensity: 120, dur: 60000, delay: 640, fade: 300 }),
    ], { origin: '画甲虫', tags: ['点数', '坏结果'], desc: '珊瑚红闪两下，顶面点数留暗红。' }),
    fx('result', '蓝底金点', 3, [
      solid('#184878', { intensity: 72, dur: 320 }),
      L('blink', { blend: 'add', intensity: 200, mask: 'topPips', dur: 280, delay: 120, onMs: 120, keys: [[0, '#ffb040']] }),
    ], { origin: '骰子库样例', tags: ['点数', '双层'], desc: '全骰暗蓝底，顶面点位闪三次金光（官方双层样例）。' }),
    fx('result', '点数呼吸', 255, [breath(GOLD, { mask: 'topPips', dur: 1400, intensity: 240 })], { tags: ['点数', '呼吸'] }),
  ];
}
