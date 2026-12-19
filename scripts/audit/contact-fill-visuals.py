from pathlib import Path
from PIL import Image, ImageOps, ImageDraw, ImageFont
import sys

root = Path(sys.argv[1]).resolve()
names = [p for p in sorted(root.glob('*.png')) if not p.name.startswith('contact-')]
font = ImageFont.truetype('C:/Windows/Fonts/arial.ttf', 20)
for batch in range(0, len(names), 4):
    sheet = Image.new('RGB', (1200, 860), '#20282e')
    draw = ImageDraw.Draw(sheet)
    for index, file in enumerate(names[batch:batch+4]):
        x, y = (index % 2) * 600, (index // 2) * 430
        picture = ImageOps.contain(Image.open(file).convert('RGB'), (590, 390))
        sheet.paste(picture, (x + (600-picture.width)//2, y+35))
        draw.text((x+10, y+7), file.stem, fill='white', font=font)
    output = root / f'contact-{batch//4+1}.jpg'
    sheet.save(output, quality=92)
    print(output)
