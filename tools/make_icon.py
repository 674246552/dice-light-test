"""生成「骰子管理器」图标：app/icons/dice.ico + 网页用的 png
来源 app/icons/dice-3d.png 是软件里同一个 3D 骰子渲染出来的（黑色亮面、点位发光：顶面金、两侧粉 / 紫）。
大尺寸（48~256）直接用 3D 渲染图，并在背后加一圈淡淡的光，放在深色任务栏上也看得清；
小尺寸（16~32）3D 细节会糊，改画一个正面的五点骰子。
用法：python tools/make_icon.py（需要 Pillow）"""
import os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS = os.path.join(ROOT, 'app', 'icons')
GOLD, PINK, VIOLET = (255, 196, 46), (255, 70, 150), (150, 92, 255)


def big_master():
    src = Image.open(os.path.join(ICONS, 'dice-3d.png')).convert('RGBA')
    src = src.crop(src.getbbox())
    side = int(max(src.size) * 1.1)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    ox, oy = (side - src.width) // 2, (side - src.height) // 2
    # 背后的光晕：骰子轮廓放大、模糊、染成紫粉色
    mask = Image.new('L', (side, side), 0)
    mask.paste(src.getchannel('A').point(lambda a: 255 if a > 40 else 0), (ox, oy))
    mask = mask.filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.GaussianBlur(side * 0.03))
    glow = Image.new('RGBA', (side, side), (170, 110, 255, 0))
    glow.putalpha(mask.point(lambda a: int(a * 0.45)))
    canvas.alpha_composite(glow)
    canvas.alpha_composite(src, (ox, oy))
    return canvas


def small(size):
    """小图标：圆角黑方块 + 五个点（中间金色，四角粉紫）"""
    k = 8  # 先画大再缩小，边缘更平滑
    S = size * k
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pad = int(S * 0.06)
    d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=int(S * 0.22), fill=(16, 17, 22, 255), outline=(120, 110, 150, 255), width=max(k, int(S * 0.045)))
    r = S * (0.105 if size <= 16 else 0.095)
    for (u, v), col in [((.5, .5), GOLD), ((.27, .27), PINK), ((.73, .73), PINK), ((.73, .27), VIOLET), ((.27, .73), VIOLET)]:
        cx, cy = u * S, v * S
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col + (255,))
    return im.resize((size, size), Image.LANCZOS)


def main():
    master = big_master()
    imgs = {s: master.resize((s, s), Image.LANCZOS) for s in (256, 128, 64, 48)}
    imgs.update({s: small(s) for s in (32, 24, 16)})
    for s in (256, 128, 64):
        imgs[s].save(os.path.join(ICONS, f'dice-{s}.png'))
    order = [256, 128, 64, 48, 32, 24, 16]
    imgs[256].save(os.path.join(ICONS, 'dice.ico'), format='ICO', sizes=[(s, s) for s in order], append_images=[imgs[s] for s in order[1:]])
    print('ok', os.path.join(ICONS, 'dice.ico'))


if __name__ == '__main__':
    main()
