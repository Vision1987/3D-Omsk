from PIL import Image
im = Image.open('reference/Ленинградская 1.PNG').convert('RGB')
# sample facade patches (avoid windows/sky), original coordinates
pts = [(250, 255), (400, 270), (520, 280), (700, 300), (900, 330), (240, 310)]
for p in pts:
    print(p, im.getpixel(p))
# average region on right facade wall
w, h = im.size
crop = im.crop((800, 250, 940, 340))
px = list(crop.get_flattened_data()) if hasattr(crop, 'get_flattened_data') else list(crop.getdata())
print('avg', tuple(round(sum(c[i] for c in px) / len(px)) for i in range(3)), 'size', im.size)
