import { CMD, bytes, uint, frameControl, frameStatus } from './wire.mjs';

const START = 1, END = 2, STOP = 3;
const STREAM = 1, CLIP = 2;
const BUFFERING = 1, DRAINING = 6, DONE = 7;
const MAX_SEQ = 0xffffffff, RGB_BYTES = 28 * 3;
const reasons = ['未知原因', '设备停止', '会话被替换', '连接中断', '设备超时', '内容校验失败', '系统中断'];
let lastId = Math.floor(Math.random() * MAX_SEQ);

function checksum(data) {
  let crc = 0xffffffff;
  for (const value of data) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function wait(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    }
    signal?.addEventListener('abort', finish, {once: true});
  });
}

// 设备负责播放时钟。每次等待一个应答，按设备报告的空闲帧数和接收位置发送。
export async function transferFrames(send, asset, signal, onStarted) {
  if (signal?.aborted) return;
  const {frames, frameCount, pixelCount, fps, playbackMode = 'auto', prebufferMs = 1000,
    repeatCount = asset?.loop ? 0 : 1} = asset || {};
  if (pixelCount !== 28 || !Number.isInteger(frameCount) || frameCount < 1 ||
      !(frames instanceof Uint8Array) || frames.length !== frameCount * RGB_BYTES)
    throw new Error('帧动画需要完整的 28 灯 RGB 数据');
  if (!Number.isInteger(fps) || fps < 1 || fps > 30 ||
      !Number.isInteger(prebufferMs) || prebufferMs < 100 || prebufferMs > 2000 ||
      !Number.isInteger(repeatCount) || repeatCount < 0 || repeatCount > MAX_SEQ ||
      !['auto', 'stream', 'clip'].includes(playbackMode))
    throw new Error('帧动画的帧率、缓存、重复次数或播放模式无效');

  // 应答超时后重发同一份帧数据。主动取消须等待在途写入结束，随后只停止本次会话。
  async function request(command, payload, stopping = false) {
    for (let attempt = 1; ; attempt++) {
      try {
        const reply = await send(command, payload);
        if (!stopping && !signal?.aborted) return frameStatus(reply);
        return;
      } catch (error) {
        if (stopping ? error.status === 7 : signal?.aborted) return;
        if (error.frameTimeout && attempt < 3) continue;
        if (error.status === 6) throw new Error('当前固件不支持缓冲帧动画');
        throw new Error((stopping ? '帧动画停止失败' : '帧动画传输失败') + ' · ' + error.message);
      }
    }
  }

  const data = new Uint8Array(frames);
  const caps = await request(CMD.frameStatus, uint(1, 0));
  if (!caps || signal?.aborted) return;
  if (caps.pixelCount !== pixelCount || caps.frameBytes !== RGB_BYTES || fps > caps.maxFps || caps.maxInflight < 1)
    throw new Error('帧动画与设备的灯数或帧率能力不匹配');
  const clip = playbackMode === 'clip' || (playbackMode === 'auto' && frameCount <= caps.clipCapacity);
  const prebuffer = Math.ceil(fps * prebufferMs / 1000);
  if (clip && frameCount > caps.clipCapacity) throw new Error('帧数超过设备的整段缓存容量');
  if (!clip && prebuffer > caps.streamCapacity) throw new Error('预缓冲帧数超过设备的流式缓存容量');
  const count = clip ? frameCount : repeatCount ? frameCount * repeatCount : Infinity;
  if (count !== Infinity && count > MAX_SEQ) throw new Error('帧动画总帧数超过协议上限');
  const target = Math.min(caps.streamCapacity, Math.max(prebuffer, Math.ceil(fps * 1.5)));
  const pollMs = clip ? 100 : Math.min(50, Math.floor(1000 / fps));
  do { lastId = lastId % MAX_SEQ + 1; } while (lastId === caps.sessionId);
  const sessionId = lastId;
  let started = false, finished = false, ended = false;
  let next = 0;
  try {
    let status = await request(CMD.frameCtrl, frameControl(START, sessionId, {
      mode: clip ? CLIP : STREAM, fps, pixelCount, format: 1,
      prebufferMs: clip ? 0 : prebufferMs, totalFrames: clip ? frameCount : 0,
      repeatCount: clip ? repeatCount : 0, crc: clip ? checksum(data) : 0,
    }));
    while (!signal?.aborted) {
      if (status.sessionId !== sessionId) throw new Error('帧动画会话已被替换');
      if (status.nextRxSeq !== next) throw new Error('帧动画接收位置与发送数据不匹配');
      if (status.state < BUFFERING || status.state > DONE)
        throw new Error('帧动画异常结束 · ' + (reasons[status.reason] || status.reason));
      if (!started && status.framesPresented > 0) {
        started = true;
        onStarted?.();
      }
      if (status.state === DONE) {
        finished = true;
        if (!started || next !== count) throw new Error('设备未确认完整播放帧动画');
        return;
      }
      if (signal?.aborted) return;
      const room = clip ? status.freeFrames : Math.min(status.freeFrames, target - status.bufferedFrames);
      if (next < count && room > 0) {
        const size = Math.min(2, room, count - next);
        if (next > MAX_SEQ - size) throw new Error('流式帧动画序号已用尽');
        const packet = new Uint8Array(size * RGB_BYTES);
        for (let i = 0; i < size; i++) {
          const offset = ((next + i) % frameCount) * RGB_BYTES;
          packet.set(data.subarray(offset, offset + RGB_BYTES), i * RGB_BYTES);
        }
        status = await request(CMD.frameData, [...uint(1, sessionId), ...uint(2, next), ...bytes(3, packet)]);
        next += size;
      } else if (!clip && next === count && !ended && status.state !== DRAINING) {
        ended = true;
        status = await request(CMD.frameCtrl, frameControl(END, sessionId, {finalSeq: next}));
      } else {
        await wait(pollMs, signal);
        if (signal?.aborted) return;
        status = await request(CMD.frameStatus, uint(1, sessionId));
      }
    }
  } finally {
    if (!finished) await request(CMD.frameCtrl, frameControl(STOP, sessionId), true);
  }
}
