"""Draws the You Matter wordmark as outlines: public/logo.svg (colour), logo-white.svg, mark.svg (favicon).
Traced from screenshots. If the original logo file turns up, replace these three files with it."""
import pathlib, re
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
R = pathlib.Path(__file__).parent.parent
F = {w: TTFont(R / f'node_modules/@fontsource/poppins/files/poppins-latin-{w}-normal.woff') for w in (400, 500)}
def word(text, w, x0, x1, base, size):
    """Outlines of text, ink running exactly from x0 to x1, sitting on base."""
    f = F[w]; gs = f.getGlyphSet(); cm = f.getBestCmap(); s = size / f['head'].unitsPerEm
    x, at = 0, []
    for c in text: at.append((cm[ord(c)], x)); x += gs[cm[ord(c)]].width
    def ink(g):
        b = BoundsPen(gs); gs[g].draw(b); return b.bounds
    lo = at[0][1] + ink(at[0][0])[0]; hi = at[-1][1] + ink(at[-1][0])[2]
    sx = (x1 - x0) / (hi - lo); out = []
    for g, gx in at:
        p = SVGPathPen(gs); gs[g].draw(TransformPen(p, (sx, 0, 0, -s, x0 + (gx - lo) * sx, base))); out.append(p.getCommands())
    return re.sub(r'-?\d+\.\d+', lambda m: f'{float(m[0]):.1f}', ''.join(out))
MARK = 'M88 66C66 66 60 130 60 180A190 190 0 0 0 440 180C440 130 434 66 412 66C378 66 300 150 250 247C200 150 122 66 88 66Z'
mark = lambda fill, t='': f'<g fill="{fill}"{t}><path d="{MARK}"/><circle cx="250" cy="111" r="47"/></g>'
letters = word('Y', 400, 130, 255, 172, 232) + word('u', 400, 404, 520, 172, 232) + word('Matter', 500, 181, 520, 263, 107)
def logo(a, b):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="126 4 398 264" role="img" aria-label="You Matter">'
            f'<path fill="{a}" d="{letters}"/>{mark(b, " transform=" + chr(34) + "translate(231.5 41) scale(.342)" + chr(34))}</svg>')
(R / 'public/logo.svg').write_text(logo('#81a684', '#e8998d'))
(R / 'public/logo-white.svg').write_text(logo('#fff', '#fff'))
(R / 'public/mark.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="40 30 420 370">{mark("#e8998d")}</svg>')
