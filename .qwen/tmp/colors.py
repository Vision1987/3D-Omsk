from PIL import Image
for d in ['stalin_stucco','stalin_brick','khrush_brick','khrush_panel','khrush_block','brezh_brick','brezh_block','late_panel']:
    im = Image.open(f'public/textures/omsk/{d}/wall.jpg').convert('RGB').resize((64, 64))
    px = list(im.getdata())
    r = sum(p[0] for p in px) / len(px)
    g = sum(p[1] for p in px) / len(px)
    b = sum(p[2] for p in px) / len(px)
    print(d, round(r), round(g), round(b))
