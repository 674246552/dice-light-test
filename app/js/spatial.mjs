// D6V3 的逻辑灯法向量，来自 dice-test-tool/src/d6-layout.ts 的传感器坐标表。
// 固件的空间层使用逻辑灯序。传感器方向在桌面预览中用选中的顶面近似。
function unit(v) {
  const norm = Math.hypot(...v);
  return norm ? v.map((x) => x / norm) : [0, 1, 0];
}
const normals = [
  [-1, 1000, 18], [-763, 453, 460], [-777, 454, -437],
  [-1000, 1, 17], [-765, -447, 464], [-780, -446, -439],
  [-441, 452, 776], [436, 450, 779], [-2, 1, 1000], [-463, -456, 760],
  [452, -440, 776], [436, 450, -779], [-447, 447, -775],
  [-23, 1, -1000], [403, -468, -787], [-463, -456, -760],
  [762, 456, 459], [777, 454, -437], [1000, -2, 18],
  [765, -447, 464], [778, -450, -438], [450, -777, -441],
  [-15, -868, -497], [-468, -767, -439], [-19, -1000, -16],
  [448, -770, 454], [-13, -861, 509], [-473, -761, 445],
].map(unit);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp = (x) => Math.min(1, Math.max(0, x));
const TAU = Math.PI * 2;
const gaussian = (d, width) => Math.exp(-0.5 * (d / Math.max(.01, width)) ** 2);
function smooth(a, b, x) {
  const t = a === b ? +(x >= b) : clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function coordinates(axis) {
  const u = unit(cross(axis, Math.abs(axis[2]) < .95 ? [0, 0, 1] : [0, 1, 0]));
  const v = cross(axis, u);
  return normals.map((n) => {
    const height = Math.max(-1, Math.min(1, dot(axis, n)));
    const angle = Math.atan2(dot(v, n), dot(u, n));
    return { height, angle, distance: Math.acos(height) };
  });
}
const byTop = [0, 3, 8, 13, 18, 24].map((i) => coordinates(normals[i]));
export function layerGeometry(l) {
  if (l.type === 'colorField' && !l.mode) return coordinates(unit([l.mixX, l.mixY, l.mixZ]));
  if (l.x != null) return coordinates(unit([l.x, l.y, l.z]));
}

function displacement(l, progress, seconds, scale = 100) {
  let t = progress * ((l.cycles || 10) / 10);
  if (t >= 1) t %= 1;
  if (l.curve === 1) t = smooth(l.start, l.end, t * 255);
  if (l.curve === 2) return (l.center + l.amplitude * Math.sin(seconds * TAU * l.frequency / 10)) / scale;
  if (l.curve === 3) return l.from / scale;
  return (l.from + (l.to - l.from) * t) / scale;
}

export function axialPosition(l, top, i, phase) {
  const p = byTop[top - 1][i];
  const spatial = l.angular ? p.angle / TAU : 1 - p.distance / Math.PI;
  const pos = spatial * (l.spread || 10) / 10 + phase * l.scroll / 10 + l.offset / 256;
  return l.angular || l.wrap ? pos - Math.floor(pos) : clamp(pos);
}

export function colorPosition(l, p, ms) {
  if (l.mode === 1) return p.angle / TAU + ms * l.speed / 256000;
  if (l.mode === 2) {
    const wave = Math.sin(TAU * (p.height / 2 + ms * l.sinSpeed / 65536000));
    return smooth(l.edge1, l.edge2, 127.5 * (1 + wave));
  }
  return (1 + p.height) / 2;
}

export function spatialIntensity(l, p, top, led, ms) {
  const progress = ms / Math.max(1, l.dur), seconds = ms / 1000;
  switch (l.type) {
    case 'point': return gaussian(p.distance, l.width / 100);
    case 'shockwave': return gaussian(p.distance - displacement(l, progress, seconds), l.width / 100);
    case 'plane':
    case 'axialBand': return gaussian(p.height - displacement(l, progress, seconds), l.width / 100);
    case 'orbit': {
      const angle = l.fixed ? l.angle : l.phase + l.speed * seconds;
      const d = p.angle - (angle + l.twist * p.height) / 1000;
      const offset = d - TAU * Math.round(d / TAU);
      const height = l.axialWidth === 255 ? 1 : gaussian(p.height - l.axialCenter / 100, l.axialWidth / 100);
      return height * gaussian(offset, l.width / 100);
    }
    case 'spatialMask': {
      if (l.mode === 0) return clamp(displacement(l, progress, seconds, 255));
      if (l.mode === 1) {
        const d = Math.abs(p.height - displacement(l, progress, seconds));
        return 1 - smooth(l.edge1, l.edge2, d * 100);
      }
      const distance = Math.max(l.blackStart - ms, ms - l.blackEnd);
      return l.feather ? clamp(distance / l.feather) : +(distance > 0);
    }
    case 'impact': {
      const a = byTop[top - 1][led.i].distance;
      const r = (l.invert ? Math.PI - a : a) - seconds * l.speed / 10;
      return gaussian(r, l.width / 100) * (l.decay ? Math.exp(-ms / l.decay) : 1);
    }
    case 'gravity': {
      const d = byTop[top - 1][led.i].height;
      const level = l.surface / 100 + l.ripple / 255 * Math.sin(seconds * TAU + p.angle);
      return 1 - smooth(-l.softness, l.softness, 100 * (d - level));
    }
    case 'face': return l.faces >>> (led.face - 1) & 1;
    default: throw new Error('未知空间层 ' + l.type);
  }
}
