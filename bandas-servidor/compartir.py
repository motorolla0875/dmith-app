# Imagen para que la banda comparta en sus historias (1080x1920). Uso: python3 compartir.py tapa.jpg salida.jpg "Nombre" es
# Fondo: recursos/plantilla.jpg (escenario neón con marco vacío, hecho con Gemini). Los textos y la tapa se ponen acá.
import sys, os
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps
tapa, out, nombre, lang = sys.argv[1], sys.argv[2], sys.argv[3], (sys.argv[4] if len(sys.argv) > 4 else 'es')
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'recursos')
TX = {'es': ('¡Jugá nuestro disco en', 'Descargalo gratis'), 'en': ('Play our album in', 'Download it free'), 'pt': ('Jogue nosso álbum no', 'Baixe grátis')}
t1, t2 = TX.get(lang, TX['en'])
W, H = 1080, 1920
TIT = lambda s: ImageFont.truetype(os.path.join(R, 'titulo.ttf'), s)
TXT = lambda s: ImageFont.truetype(os.path.join(R, 'texto.ttf'), s)
ROSA, CELESTE = (255, 70, 220), (70, 230, 255)

im = Image.open(os.path.join(R, 'plantilla.jpg')).convert('RGB').resize((W, H))

# sombra abajo para que se lean los textos sobre el público
sombra = Image.new('L', (1, H), 0)
for y in range(1240, H): sombra.putpixel((0, y), min(215, int((y - 1240) / 260 * 215)))
im.paste(Image.new('RGB', (W, H), (6, 2, 16)), (0, 0), sombra.resize((W, H)))

# tapa dentro del marco de neón
S, X0, Y0 = 700, 190, 504
cv = ImageOps.fit(Image.open(tapa).convert('RGB'), (S, S), Image.LANCZOS)
im.paste(cv, (X0, Y0))

def brillo(dibujar, radio, veces=1):
    # dibuja en una capa aparte, la desenfoca y la suma (efecto neón)
    capa = Image.new('RGBA', (W, H), (0, 0, 0, 0)); dibujar(ImageDraw.Draw(capa))
    capa = capa.filter(ImageFilter.GaussianBlur(radio))
    for _ in range(veces): im.paste(capa, (0, 0), capa)

def ajustar(txt, fuente, size, ancho):
    f = fuente(size)
    while ImageDraw.Draw(im).textlength(txt, font=f) > ancho and size > 30: size -= 4; f = fuente(size)
    return f

# nombre de la banda: neón rosa
nom = nombre.upper()
fn = ajustar(nom, TIT, 170, W - 120)
d = ImageDraw.Draw(im)
bb = d.textbbox((0, 0), nom, font=fn); tw, th = bb[2] - bb[0], bb[3] - bb[1]
xn, yn = (W - tw) / 2 - bb[0], 270 - th / 2 - bb[1]
brillo(lambda g: g.text((xn, yn), nom, font=fn, fill=ROSA + (255,), stroke_width=10, stroke_fill=ROSA + (255,)), 22, 2)
d = ImageDraw.Draw(im)
d.text((xn, yn), nom, font=fn, fill=(255, 245, 255), stroke_width=3, stroke_fill=(255, 120, 235))

def centro(y, txt, f, fill, stroke=0, sc=(0, 0, 0)):
    d = ImageDraw.Draw(im)
    d.text(((W - d.textlength(txt, font=f)) / 2, y), txt, font=f, fill=fill, stroke_width=stroke, stroke_fill=sc)

centro(1272, t1, ajustar(t1, TXT, 56, W - 140), (255, 255, 255), 3, (30, 6, 45))
logo = Image.open(os.path.join(R, 'logo.png')).convert('RGBA'); lw = 640; logo = logo.resize((lw, int(logo.height * lw / logo.width)), Image.LANCZOS)
im.paste(logo, ((W - lw) // 2, 1355), logo)
yb = 1355 + logo.height + 30
centro(yb, t2, TXT(44), CELESTE, 2, (6, 2, 16))

# botones de tienda con borde de neón
bw, bh, gap = 420, 124, 36; bx = (W - 2 * bw - gap) // 2; by = yb + 82
for k, (txt, col) in enumerate([('App Store', ROSA), ('Google Play', CELESTE)]):
    xx = bx + k * (bw + gap)
    brillo(lambda g: g.rounded_rectangle((xx, by, xx + bw, by + bh), 62, outline=col + (255,), width=12), 14)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((xx, by, xx + bw, by + bh), 62, fill=(12, 4, 30), outline=col, width=5)
    f = TXT(50); bb = d.textbbox((0, 0), txt, font=f)
    d.text((xx + (bw - (bb[2] - bb[0])) / 2 - bb[0], by + (bh - (bb[3] - bb[1])) / 2 - bb[1]), txt, font=f, fill=(255, 255, 255))

im.save(out, quality=90)
print('ok', out)
