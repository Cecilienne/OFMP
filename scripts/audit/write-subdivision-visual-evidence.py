"""Assemble labelled contact sheets from unmodified native viewport captures."""
import json
import shutil
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps

root = Path(__file__).resolve().parents[2]
captures = Path(sys.argv[1]).resolve()
reroll_captures = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else captures
output = root / '.workspace-artifacts/audit-evidence/split-matching-2026-10-28'
output.mkdir(parents=True, exist_ok=True)
font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 21)


def sheet(name, rows, columns, width, height, directory=captures):
    canvas = Image.new('RGB', (columns * width, ((len(rows) + columns - 1) // columns) * height), '#20272e')
    draw = ImageDraw.Draw(canvas)
    for i, (label, filename) in enumerate(rows):
        x, y = (i % columns) * width, (i // columns) * height
        source = directory / filename
        image = ImageOps.contain(Image.open(source).convert('RGB'), (width - 16, height - 48), Image.Resampling.LANCZOS)
        canvas.paste(image, (x + (width - image.width) // 2, y + 40))
        draw.text((x + 12, y + 6), label, font=font, fill='#eef4f7')
        shutil.copyfile(source, output / filename)
    canvas.save(output / name, quality=94)


sheet('subdivision-layouts.jpg', [
    ('种子0：5个不同子块', 'large-block-5-parts.png'),
    ('种子1：9个不同子块', 'large-block-9-parts.png'),
    ('种子2：11个不同子块', 'large-block-11-parts.png'),
    ('种子6：4个不同子块', 'large-block-4-parts.png'),
], 2, 480, 650)

reference = root / '.desktop-test/building-gap-visual-1793160324333/open-gap-reference.png'
shutil.copyfile(reference, captures / 'open-gap-before.png')
sheet('open-gap-comparison.jpg', [
    ('修复前：斜放的小建筑', 'open-gap-before.png'),
    ('修复后：匹配实际开放空间', 'open-gap-seed-0.png'),
], 2, 480, 570)

rerolls_file = reroll_captures / 'native-large-block-rerolls.json'
if rerolls_file.exists():
    sheet('native-tab-rerolls.jpg', [
        (f'Tab重新生成：第{i}次', f'native-large-block-reroll-{i}.png')
        for i in range(1, 5)
    ], 2, 480, 650, reroll_captures)
    shutil.copyfile(rerolls_file, output / rerolls_file.name)
    shutil.copyfile(reroll_captures / 'results.json', output / 'native-interaction-results.json')
for name in ['results.json']:
    if (captures / name).exists():
        shutil.copyfile(captures / name, output / ('desktop-' + name))
for name in ['source-info.json', 'geometry-validation.json', 'reroll-performance.json']:
    shutil.copyfile(root / '.desktop-test/split-matching-2026-10-28' / name, output / name)
for label in ['before', 'after']:
    shutil.copyfile(root / '.desktop-test/split-matching-2026-10-28' / label / 'report.json', output / (label + '-report.json'))
for source, target in [
    ('.tmp-split-open-before.txt', 'geometry-failures-before.txt'),
    ('.tmp-worker-split-before.txt', 'worker-failure-before.txt'),
    ('.tmp-split-full-tests.txt', 'full-tests.txt'),
]:
    shutil.copyfile(root / source, output / target)
print(json.dumps({'output': str(output), 'native': str(captures)}))
