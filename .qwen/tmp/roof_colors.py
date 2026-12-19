from PIL import Image
import os
for d in ['roof_tiles','roof_tiles_dark','roof_metal','roof_metal_blue','roof_metal_green','roof_flat','roof_flat_light']:
    p = f'public/textures/{d}/albedo.jpg'
    if not os.path.exists(p):
        continue
    im = Image.open(p).convert('RGB').resize((64, 64))
    px = list(im.getdata())
    r = sum(c[0] for c in px) / len(px)
    g = sum(c[1] for c in px) / len(px)
    b = sum(c[2] for c in px) / len(px)
    print(d, round(r), round(g), round(b))
