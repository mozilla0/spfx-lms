#!/usr/bin/env python3
"""
Erzeugt das Demo-Video «Phishing in 90 Sekunden» (1280×720, 30 fps, ohne Ton, mit Text).

Aufruf:  python3 demo/tools/make_phishing_video.py [Ausgabedatei]
Benötigt: Python 3 mit Pillow, ffmpeg, Schrift «Inter» (sonst DejaVu Sans).
"""
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720
FPS = 30
FADE = 0.4

BLUE = (15, 108, 189)
DARK = (12, 59, 94)
INK = (50, 49, 48)
SUBTLE = (96, 94, 92)
BG = (250, 249, 248)
WHITE = (255, 255, 255)
RED = (164, 38, 44)
AMBER = (138, 55, 7)
AMBER_BG = (253, 243, 232)
GREEN = (16, 124, 16)


def font(weight: str, size: int) -> ImageFont.FreeTypeFont:
    candidates = {
        'regular': ['/usr/share/fonts/opentype/inter/Inter-Regular.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'],
        'semibold': ['/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
        'bold': ['/usr/share/fonts/opentype/inter/Inter-Bold.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],
    }[weight]
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def wrap(draw: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines, line = [], ''
    for word in text.split():
        test = f'{line} {word}'.strip()
        if draw.textlength(test, font=f) <= width:
            line = test
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def text_block(draw, xy, text, f, fill, width, spacing=1.35) -> int:
    x, y = xy
    for line in wrap(draw, text, f, width):
        draw.text((x, y), line, font=f, fill=fill)
        y += int(f.size * spacing)
    return y


def frame(title: str | None = None, kicker: str | None = None) -> tuple[Image.Image, ImageDraw.ImageDraw, int]:
    im = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 8], fill=BLUE)
    d.text((64, H - 52), 'Security Awareness · Microsoft 365', font=font('regular', 20), fill=SUBTLE)
    y = 72
    if kicker:
        d.text((64, y), kicker.upper(), font=font('semibold', 22), fill=BLUE)
        y += 40
    if title:
        y = text_block(d, (64, y), title, font('bold', 52), INK, W - 128, 1.2) + 24
    return im, d, y


def numbered(d, x, y, n, color=BLUE):
    d.ellipse([x, y, x + 40, y + 40], fill=color)
    f = font('bold', 22)
    w = d.textlength(str(n), font=f)
    d.text((x + 20 - w / 2, y + 7), str(n), font=f, fill=WHITE)


def bullets(d, y, items, size=30, width=W - 200, color=BLUE) -> int:
    f = font('regular', size)
    fb = font('semibold', size)
    for i, (head, body) in enumerate(items, 1):
        numbered(d, 64, y, i, color)
        y2 = text_block(d, (124, y), head, fb, INK, width)
        if body:
            y2 = text_block(d, (124, y2 + 2), body, font('regular', size - 6), SUBTLE, width)
        y = y2 + 22
    return y


def slide_title():
    im = Image.new('RGB', (W, H), DARK)
    d = ImageDraw.Draw(im)
    d.text((80, 200), 'SECURITY AWARENESS · MICROSOFT 365', font=font('semibold', 24), fill=(160, 200, 235))
    d.text((80, 250), 'Phishing in 90 Sekunden', font=font('bold', 76), fill=WHITE)
    text_block(d, (80, 370), 'Woran du gefälschte Nachrichten in Outlook und Teams erkennst – und was du dann tust.',
               font('regular', 32), (225, 237, 247), 1000)
    # Schild-Symbol
    cx, cy = 1110, 560
    d.polygon([(cx, cy - 70), (cx + 60, cy - 45), (cx + 55, cy + 20), (cx, cy + 70), (cx - 55, cy + 20), (cx - 60, cy - 45)],
              outline=WHITE, width=6)
    d.line([(cx - 25, cy), (cx - 5, cy + 22), (cx + 30, cy - 20)], fill=WHITE, width=8)
    return im


def slide_what():
    im, d, y = frame('Was ist Phishing?', 'Grundlagen')
    y = text_block(d, (64, y), 'Angreifer geben sich als vertrauenswürdige Absender aus – IT-Support, Chefin, Lieferant, Microsoft –, '
                   'um an Passwörter, Bestätigungscodes, Daten oder Geld zu kommen.', font('regular', 32), INK, W - 128) + 30
    channels = ['E-Mail in Outlook', 'Chat in Teams', 'SMS und Anrufe', 'QR-Codes']
    x = 64
    f = font('semibold', 26)
    for c in channels:
        w = d.textlength(c, font=f) + 48
        d.rounded_rectangle([x, y, x + w, y + 60], radius=30, fill=WHITE, outline=BLUE, width=2)
        d.text((x + 24, y + 14), c, font=f, fill=BLUE)
        x += w + 16
    return im


def slide_mail():
    im, d, y = frame('So sieht ein Angriff aus', 'Beispiel')
    # Mail-Karte
    x0, y0, x1, y1 = 64, y, 820, y + 400
    d.rounded_rectangle([x0, y0, x1, y1], radius=10, fill=WHITE, outline=(225, 223, 221), width=2)
    d.rounded_rectangle([x0 + 24, y0 + 22, x0 + 104, y0 + 52], radius=6, fill=AMBER_BG)
    d.text((x0 + 36, y0 + 26), 'Extern', font=font('semibold', 20), fill=AMBER)
    d.text((x0 + 120, y0 + 24), 'Microsoft 365 Support', font=font('semibold', 24), fill=INK)
    d.text((x0 + 24, y0 + 66), 'support@micr0soft-sicherheit.example', font=font('regular', 22), fill=SUBTLE)
    d.text((x0 + 24, y0 + 112), 'Ihr Postfach wird heute gesperrt', font=font('bold', 30), fill=INK)
    text_block(d, (x0 + 24, y0 + 162), 'Wir haben verdächtige Aktivitäten festgestellt. Bestätigen Sie Ihr Konto innerhalb '
               'von 2 Stunden, sonst werden alle E-Mails gelöscht.', font('regular', 24), INK, 700)
    d.rounded_rectangle([x0 + 24, y0 + 290, x0 + 274, y0 + 346], radius=6, fill=BLUE)
    d.text((x0 + 56, y0 + 304), 'Jetzt bestätigen', font=font('semibold', 24), fill=WHITE)
    d.text((x0 + 24, y0 + 360), 'login-m365-konto.example/verify', font=font('regular', 18), fill=SUBTLE)
    # Markierungen
    for n, (mx, my) in enumerate([(x0 - 22, y0 + 20), (x0 - 22, y0 + 110), (x0 + 286, y0 + 298), (x0 - 22, y0 + 352)], 1):
        numbered(d, mx, my, n, RED)
    # Legende
    lx = 870
    items = ['Absender extern, Domain mit 0 statt o', 'Zeitdruck und Drohung', 'Button führt nicht zu Microsoft', 'Linkziel passt nicht zum Absender']
    ly = y0 + 10
    for n, t in enumerate(items, 1):
        numbered(d, lx, ly, n, RED)
        ly = text_block(d, (lx + 56, ly + 4), t, font('regular', 24), INK, 330) + 26
    return im


def slide_signals_1():
    im, d, y = frame('Warnsignale 1 und 2', 'Erkennen')
    bullets(d, y + 10, [
        ('Absender und «Extern»-Hinweis prüfen',
         'Outlook und Teams markieren Nachrichten von ausserhalb. Schau dir die ganze Adresse an, nicht nur den Anzeigenamen.'),
        ('Zeitdruck, Drohung oder ungewöhnliche Bitte',
         '«Sofort», «gesperrt», «vertraulich», eine Zahlung oder Gutscheine – das sind klassische Druckmittel.'),
    ], color=RED)
    return im


def slide_signals_2():
    im, d, y = frame('Warnsignale 3 und 4', 'Erkennen')
    bullets(d, y + 10, [
        ('Linkziel vor dem Klick prüfen',
         'Maus über den Link halten oder lange antippen: Passt die Adresse wirklich zum Absender?'),
        ('Unerwartete Anmeldung oder MFA-Anfrage',
         'Eine Anmeldeseite nach einem Link oder eine Authenticator-Anfrage, die du nicht ausgelöst hast, ist ein Alarmzeichen.'),
    ], color=RED)
    return im


def slide_teams():
    im, d, y = frame('Auch in Teams und per QR-Code', 'Andere Kanäle')
    bullets(d, y + 10, [
        ('Externe Chats nur annehmen, wenn du die Person kennst',
         'Teams fragt bei neuen externen Kontakten, ob du die Nachricht annehmen oder blockieren willst.'),
        ('Dateien und Links im Chat genauso prüfen wie in E-Mails',
         'Angreifer geben sich auch im Chat als IT-Support aus.'),
        ('QR-Codes in Mails nicht scannen',
         'Sie umgehen Linkprüfungen und führen oft zu gefälschten Anmeldeseiten auf dem Handy.'),
    ], size=28)
    return im


def slide_action():
    im, d, y = frame('Was du tust', 'Handeln')
    bullets(d, y + 10, [
        ('Nicht klicken, nicht antworten, nichts öffnen', ''),
        ('In Outlook melden: «Melden» → «Phishing melden»', 'So wird die Nachricht geprüft und für alle gesperrt.'),
        ('Doch geklickt? Sofort den Servicedesk informieren', 'Und das Passwort ändern. Schnell melden ist wichtiger als sich zu schämen.'),
        ('MFA-Anfragen nie ungeprüft bestätigen', 'Nur Anmeldungen genehmigen, die du gerade selbst ausgelöst hast.'),
    ], size=28, color=GREEN)
    return im


def slide_end():
    im = Image.new('RGB', (W, H), DARK)
    d = ImageDraw.Draw(im)
    d.text((80, 250), 'Merksatz', font=font('semibold', 28), fill=(160, 200, 235))
    d.text((80, 300), 'Im Zweifel: melden statt klicken.', font=font('bold', 64), fill=WHITE)
    text_block(d, (80, 410), 'Weiter geht es im Lernportal mit «Phishing in Outlook erkennen».', font('regular', 30), (225, 237, 247), 1000)
    return im


SCENES = [
    (slide_title, 6),
    (slide_what, 10),
    (slide_mail, 14),
    (slide_signals_1, 11),
    (slide_signals_2, 11),
    (slide_teams, 12),
    (slide_action, 14),
    (slide_end, 6),
]


def render(out: str, preview_dir: str | None = None) -> None:
    if not shutil.which('ffmpeg'):
        sys.exit('ffmpeg fehlt.')
    tmp = tempfile.mkdtemp(prefix='lms-video-')
    parts = []
    for i, (fn, seconds) in enumerate(SCENES):
        png = os.path.join(tmp, f's{i}.png')
        fn().save(png)
        if preview_dir:
            shutil.copy(png, os.path.join(preview_dir, f'scene-{i + 1}.png'))
        part = os.path.join(tmp, f'p{i}.mp4')
        part_tmp = os.path.join(tmp, f'p{i}.tmp.mp4')
        vf = (f'format=yuv420p,loop=-1:1,trim=duration={seconds},'
              f'fade=t=in:st=0:d={FADE},fade=t=out:st={seconds - FADE}:d={FADE}')
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', png, '-vf', vf,
                        '-r', str(FPS), '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
                        part_tmp], check=True)
        os.replace(part_tmp, part)
        parts.append(part)
    listing = os.path.join(tmp, 'list.txt')
    with open(listing, 'w') as fh:
        fh.writelines(f"file '{p}'\n" for p in parts)
    out_tmp = out + '.tmp.mp4'
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listing,
                    '-c', 'copy', '-movflags', '+faststart', out_tmp], check=True)
    os.replace(out_tmp, out)
    shutil.rmtree(tmp, ignore_errors=True)
    print(f'{out}: {sum(s for _, s in SCENES)} s')


if __name__ == '__main__':
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'videos', 'phishing-in-90-sekunden.mp4')
    preview = os.environ.get('PREVIEW_DIR')
    render(os.path.abspath(target), preview)
