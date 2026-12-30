# Imagen para que la banda comparta en sus historias (1080x1920). Uso: python3 compartir.py tapa.jpg salida.jpg "Nombre" es
import sys, os
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance, ImageOps
tapa, out, nombre, lang = sys.argv[1], sys.argv[2], sys.argv[3], (sys.argv[4] if len(sys.argv) > 4 else 'es')
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'recursos')
TX = {'es': ('¡Jugá nuestro disco en', 'Descargalo gratis'), 'en': ('Play our album in', 'Download it free'), 'pt': ('Jogue nosso álbum no', 'Baixe grátis')}
t1, t2 = TX.get(lang, TX['en'])
W, H = 1080, 1920
F = lambda s: ImageFont.truetype(os.path.join(R, 'fuente.ttf'), s)
bg = Image.open(os.path.join(R, 'fondo.jpg')).convert('RGB')
sc = max(W / bg.width, H / bg.height); bg = bg.resize((int(bg.width * sc) + 1, int(bg.height * sc) + 1)).crop((0, 0, W, H))
bg = ImageEnhance.Brightness(bg.filter(ImageFilter.GaussianBlur(6))).enhance(0.55)
im = bg.copy(); d = ImageDraw.Draw(im)
# tapa con brillo neón
cv = Image.open(tapa).convert('RGB'); s = 760; cv = ImageOps.fit(cv, (s, s), Image.LANCZOS)
glow = Image.new('RGBA', (W, H), (0, 0, 0, 0)); gd = ImageDraw.Draw(glow)
x0, y0 = (W - s) // 2, 300
for i, (c, w) in enumerate([((255, 61, 240, 90), 40), ((60, 240, 255, 70), 22)]):
    gd.rounded_rectangle((x0 - w, y0 - w, x0 + s + w, y0 + s + w), 60, fill=c)
glow = glow.filter(ImageFilter.GaussianBlur(28)); im.paste(glow, (0, 0), glow)
mask = Image.new('L', (s, s), 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, s, s), 40, fill=255)
im.paste(cv, (x0, y0), mask); d = ImageDraw.Draw(im)
d.rounded_rectangle((x0 - 4, y0 - 4, x0 + s + 4, y0 + s + 4), 44, outline=(255, 140, 250), width=5)
def centro(y, txt, size, fill, stroke=0, sc=(0, 0, 0)):
    f = F(size)
    while d.textlength(txt, font=f) > W - 100 and size > 30: size -= 4; f = F(size)
    d.text(((W - d.textlength(txt, font=f)) / 2, y), txt, font=f, fill=fill, stroke_width=stroke, stroke_fill=sc)
centro(110, nombre.upper(), 84, (255, 255, 255), 6, (120, 20, 120))
centro(1120, t1, 64, (255, 255, 255), 4, (40, 10, 60))
logo = Image.open(os.path.join(R, 'logo.png')).convert('RGBA'); lw = 760; logo = logo.resize((lw, int(logo.height * lw / logo.width)))
im.paste(logo, ((W - lw) // 2, 1215), logo); d = ImageDraw.Draw(im)
yb = 1215 + logo.height + 70
centro(yb, t2, 50, (143, 248, 255))
bw, bh, gap = 400, 120, 40; bx = (W - 2 * bw - gap) // 2; by = yb + 90
for k, txt in enumerate(['App Store', 'Google Play']):
    xx = bx + k * (bw + gap)
    d.rounded_rectangle((xx, by, xx + bw, by + bh), 30, fill=(10, 4, 28), outline=(255, 255, 255), width=4)
    f = F(52); d.text((xx + (bw - d.textlength(txt, font=f)) / 2, by + 30), txt, font=f, fill=(255, 255, 255))
im.save(out, quality=90)
print('ok', out)
