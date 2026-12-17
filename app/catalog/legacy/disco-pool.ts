export const alias = '2.3';
export const desc = '滚动时可摇晃切换 disco.2 到 disco.8. 停稳后按 1 到 6 点分别以红橙黄绿蓝紫点亮全部 LED 1100ms. 禁用 active 和额外点数确认动画.';

import {
  ANIM_LED_MASK_NONE,
  BEHAVIOR_DEFAULT,
  BehavTrigger,
  buildAnimBlob,
  ConfigBlobBuilder,
  PRIO_MOTION,
} from '../../src/config-blob-builder';
import {BlinkLayer} from '../../src/config-builder';
import disco2 from '../../anim/37/cycle-neon-traffic';
import disco3 from '../../anim/37/cycle-police-chase';
import disco4 from '../../anim/37/cycle-rainbow-fragment';
import disco5 from '../../anim/37/fill-face-casino';
import disco6 from '../../anim/37/fill-glitch-signal';
import disco7 from '../../anim/37/noise-rainbow';
import disco8 from '../../anim/37/noise-short';

const builder = new ConfigBlobBuilder()
  .setName(alias)
  .setShakeSwitchEnabled(true)
  .disableBehaviorAnimations(BehavTrigger.BEHAV_TRIGGER_DICE_ACTIVE)
  .disableBehaviorAnimations(BehavTrigger.BEHAV_TRIGGER_DICE_RESULT_CONFIRM);

const rollingIdx = [disco2, disco3, disco4, disco5, disco6, disco7, disco8]
  .map(config => builder.addAnim(buildAnimBlob(config.loopCount, config.layers, 0)));

builder.addRuleAnim(
  BehavTrigger.BEHAV_TRIGGER_DICE_ROLLING,
  BEHAVIOR_DEFAULT,
  PRIO_MOTION,
  rollingIdx[0]
);

for (const animIdx of rollingIdx) {
  builder.addPoolAnim(BehavTrigger.BEHAV_TRIGGER_DICE_ROLLING, animIdx);
}

const resultColors = [0xFF0000, 0xFF8000, 0xFFFF00, 0x00FF00, 0x0000FF, 0x8000FF];
for (const [faceIndex, color] of resultColors.entries()) {
  builder.addRule(
    BehavTrigger.BEHAV_TRIGGER_DICE_RESULT,
    faceIndex,
    PRIO_MOTION,
    buildAnimBlob(1, [new BlinkLayer({
      color,
      ledMask: ANIM_LED_MASK_NONE,
      onMs: 1100,
      durationMs: 1100,
      fadeMs: 0,
    })], 0)
  );
}

export default builder;
