from PIL import Image
im = Image.open('reference/Ленинградская 1.PNG')
im.crop((130, 130, 520, 400)).resize((1170, 810)).save('.qwen/tmp/ref_left.png')
im.crop((520, 150, 1000, 380)).resize((1440, 690)).save('.qwen/tmp/ref_right.png')
