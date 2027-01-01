#!/usr/bin/env python3
"""Validate our EPS subset by rendering it and diffing against the SVG.

Parses the PostScript we emit (setrgbcolor / moveto / lineto / curveto /
closepath / fill / newpath), flattens cubics, rasterizes with Pillow using
scanline NONZERO winding fill (the SVG-default / PostScript fill rule;
VTracer stacked regions rely on winding numbers > 1 in places,
so even-odd would be wrong), does the same for the SVG paths,
and reports the mean absolute pixel difference.

This is NOT Ghostscript. It proves our EPS geometry/colors encode the same
shapes as the SVG. Ghostscript rendering is listed as untested in README
when gs is unavailable.
"""
import re, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageChops

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "test-output"

TOKEN = re.compile(r"[MLHVCSQTAZmlhvcsqtaz]|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?")

def flatten_svg_path(d):
    toks = TOKEN.findall(d)
    i = 0; cmd = ""; cur = (0.0, 0.0); start = cur; pc2 = None; pq = None
    subs = []; poly = []
    def nums():
        nonlocal i
        out = []
        while i < len(toks) and not re.fullmatch(r"[A-Za-z]", toks[i]):
            out.append(float(toks[i])); i += 1
        return out
    def cubic(p0, c1, c2, p1, steps=20):
        pts = []
        for s in range(1, steps + 1):
            t = s / steps; u = 1 - t
            pts.append((u**3*p0[0] + 3*u*u*t*c1[0] + 3*u*t*t*c2[0] + t**3*p1[0],
                        u**3*p0[1] + 3*u*u*t*c1[1] + 3*u*t*t*c2[1] + t**3*p1[1]))
        return pts
    while i < len(toks):
        if re.fullmatch(r"[A-Za-z]", toks[i]):
            cmd = toks[i]; i += 1
        if not cmd: break
        rel = cmd.islower(); up = cmd.upper()
        if up == "Z":
            if poly: subs.append(poly); poly = []
            cur = start; pc2 = pq = None; continue
        if up == "M":
            n = nums()
            if len(n) < 2: break
            if poly: subs.append(poly); poly = []
            cur = (cur[0]+n[0], cur[1]+n[1]) if rel else (n[0], n[1])
            start = cur; poly = [cur]; cmd = "l" if rel else "L"; pc2 = pq = None
            for k in range(2, len(n)-1, 2):
                cur = (cur[0]+n[k], cur[1]+n[k+1]) if rel else (n[k], n[k+1])
                poly.append(cur)
            continue
        n = nums()
        if up == "L":
            for k in range(0, len(n)-1, 2):
                cur = (cur[0]+n[k], cur[1]+n[k+1]) if rel else (n[k], n[k+1]); poly.append(cur)
            pc2 = pq = None
        elif up == "H":
            for v in n: cur = ((cur[0]+v) if rel else v, cur[1]); poly.append(cur)
            pc2 = pq = None
        elif up == "V":
            for v in n: cur = (cur[0], (cur[1]+v) if rel else v); poly.append(cur)
            pc2 = pq = None
        elif up == "C":
            for k in range(0, len(n)-5, 6):
                c1 = (cur[0]+n[k], cur[1]+n[k+1]) if rel else (n[k], n[k+1])
                c2 = (cur[0]+n[k+2], cur[1]+n[k+3]) if rel else (n[k+2], n[k+3])
                p = (cur[0]+n[k+4], cur[1]+n[k+5]) if rel else (n[k+4], n[k+5])
                poly += cubic(cur, c1, c2, p); pc2 = c2; pq = None; cur = p
        elif up == "S":
            for k in range(0, len(n)-3, 4):
                c1 = (2*cur[0]-pc2[0], 2*cur[1]-pc2[1]) if pc2 else cur
                c2 = (cur[0]+n[k], cur[1]+n[k+1]) if rel else (n[k], n[k+1])
                p = (cur[0]+n[k+2], cur[1]+n[k+3]) if rel else (n[k+2], n[k+3])
                poly += cubic(cur, c1, c2, p); pc2 = c2; pq = None; cur = p
        elif up == "Q":
            for k in range(0, len(n)-3, 4):
                q = (cur[0]+n[k], cur[1]+n[k+1]) if rel else (n[k], n[k+1])
                p = (cur[0]+n[k+2], cur[1]+n[k+3]) if rel else (n[k+2], n[k+3])
                c1 = (cur[0]+2/3*(q[0]-cur[0]), cur[1]+2/3*(q[1]-cur[1]))
                c2 = (p[0]+2/3*(q[0]-p[0]), p[1]+2/3*(q[1]-p[1]))
                poly += cubic(cur, c1, c2, p); pq = q; pc2 = None; cur = p
        elif up == "T":
            for k in range(0, len(n)-1, 2):
                q = (2*cur[0]-pq[0], 2*cur[1]-pq[1]) if pq else cur
                p = (cur[0]+n[k], cur[1]+n[k+1]) if rel else (n[k], n[k+1])
                c1 = (cur[0]+2/3*(q[0]-cur[0]), cur[1]+2/3*(q[1]-cur[1]))
                c2 = (p[0]+2/3*(q[0]-p[0]), p[1]+2/3*(q[1]-p[1]))
                poly += cubic(cur, c1, c2, p); pq = q; pc2 = None; cur = p
        elif up == "A":
            raise ValueError("arc in path — test parser does not support A")
        else:
            break
    if poly: subs.append(poly)
    return subs

def _nonzero_mask(subs, w, h):
    """Scanline nonzero-winding fill (same rule as SVG default and PS fill)."""
    edges = []
    for poly in subs:
        n = len(poly)
        for i in range(n):
            x1, y1 = poly[i]; x2, y2 = poly[(i + 1) % n]
            if y1 == y2: continue
            edges.append((x1, y1, x2, y2))
    mask = Image.new("L", (w, h), 0)
    px = mask.load()
    for yy in range(h):
        y = yy + 0.5
        crossings = []
        for x1, y1, x2, y2 in edges:
            if (y1 <= y < y2) or (y2 <= y < y1):
                xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
                crossings.append((xi, 1 if y2 > y1 else -1))
        if not crossings: continue
        crossings.sort()
        winding = 0
        for idx, (xi, delta) in enumerate(crossings):
            winding += delta
            if winding != 0 and idx + 1 < len(crossings):
                x_start = int(xi + 0.5)
                x_end = int(crossings[idx + 1][0] + 0.5)
                for xx in range(max(0, x_start), min(w, x_end)):
                    px[xx, yy] = 255
    return mask

def paint(img, paths, color, flip_h=None):
    """paths: list of paths, each a list of subpath polygons.
    Nonzero winding within a path (holes cancel), union across paths."""
    w, h = img.size
    acc = Image.new("L", (w, h), 0)
    for subs in paths:
        if not subs: continue
        acc = ImageChops.lighter(acc, _nonzero_mask(subs, w, h))
    solid = Image.new("RGB", (w, h), color)
    img.paste(solid, (0, 0), acc)
    return img

def render_eps(path):
    text = path.read_text()
    bbox = re.search(r"%%BoundingBox: 0 0 (\d+) (\d+)", text)
    W, H = int(bbox.group(1)), int(bbox.group(2))
    scale_down = 900 / max(W, H)
    w, h = max(1, round(W * scale_down)), max(1, round(H * scale_down))
    img = Image.new("RGB", (w, h), (255, 255, 255))
    color = (0, 0, 0); subs = []; poly = []
    def sc(p): return (p[0] * scale_down, (H - p[1]) * scale_down)  # PS y-up -> image y-down
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("%"): continue
        toks = line.split()
        op = toks[-1]
        if op == "setrgbcolor":
            r, g, b = (float(toks[0]), float(toks[1]), float(toks[2]))
            color = (round(r*255), round(g*255), round(b*255))
        elif op == "newpath":
            poly = []
        elif op == "moveto":
            if poly: subs.append(poly)
            poly = [sc((float(toks[0]), float(toks[1])))]
        elif op == "lineto":
            poly.append(sc((float(toks[0]), float(toks[1]))))
        elif op == "curveto":
            p0 = poly[-1]
            c1 = sc((float(toks[0]), float(toks[1]))); c2 = sc((float(toks[2]), float(toks[3])))
            p1 = sc((float(toks[4]), float(toks[5])))
            steps = 20
            for s in range(1, steps + 1):
                t = s/steps; u = 1-t
                poly.append((u**3*p0[0]+3*u*u*t*c1[0]+3*u*t*t*c2[0]+t**3*p1[0],
                             u**3*p0[1]+3*u*u*t*c1[1]+3*u*t*t*c2[1]+t**3*p1[1]))
        elif op == "closepath":
            pass
        elif op == "fill":
            if poly: subs.append(poly); poly = []
            paint(img, [subs], color); subs = []
    return img

def render_svg(path):
    text = path.read_text()
    vb = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', text)
    W, H = float(vb.group(1)), float(vb.group(2))
    # our export: optional transform scale on <g>, then <g fill><path d/></g>
    gscale = 1.0
    m = re.search(r'transform="scale\(([\d.]+)\)"', text)
    if m: gscale = float(m.group(1))
    W, H = W * gscale, H * gscale
    scale_down = 900 / max(W, H)
    w, h = max(1, round(W * scale_down)), max(1, round(H * scale_down))
    img = Image.new("RGB", (w, h), (255, 255, 255))
    for gm in re.finditer(r'<g fill="([^"]+)"[^>]*>(.*?)</g>', text, re.S):
        hexcol = gm.group(1).lstrip("#")
        color = tuple(int(hexcol[i:i+2], 16) for i in (0, 2, 4))
        subs_list = []
        for pm in re.finditer(r'<path d="([^"]+)"/>', gm.group(2)):
            subs = flatten_svg_path(pm.group(1))
            scaled = [[(x*gscale*scale_down, y*gscale*scale_down) for x, y in poly] for poly in subs]
            subs_list.append(scaled)
        paint(img, subs_list, color)
    return img

def main():
    names = sys.argv[1:] or ["silhouette", "logo", "illustration", "photo", "gap-bw", "gap-color"]
    failures = 0
    for name in names:
        ep = OUT / f"{name}.eps"; sp = OUT / f"{name}.svg"
        if not ep.exists() or not sp.exists():
            print(f"SKIP {name}: run npm run test:engine first"); failures += 1; continue
        a = render_eps(ep); b = render_svg(sp)
        if a.size != b.size:
            b = b.resize(a.size)
        a.save(OUT / f"{name}-eps-render.png"); b.save(OUT / f"{name}-svg-render.png")
        pa, pb = a.load(), b.load()
        total = 0; diff = 0; big = 0
        for y in range(a.size[1]):
            for x in range(a.size[0]):
                ca, cb = pa[x, y], pb[x, y]
                d = sum(abs(ca[i]-cb[i]) for i in range(3)) / 3
                total += d
                if d > 12: big += 1
        mad = total / (a.size[0]*a.size[1])
        pct = 100 * big / (a.size[0]*a.size[1])
        ok = mad < 2.0 and pct < 1.0
        if name.startswith("gap"):
            # enclosed gap (232,340)/600x700 must show paper in BOTH renders;
            # torso (300,350) must be dark. EPS has no alpha: "see-through"
            # means no white fill paints the gap (paper shows), torso painted.
            gw, gh = a.size
            def smp(img, fx, fy):
                x = min(gw-1, int(fx*gw)); y = min(gh-1, int(fy*gh))
                return img.load()[x, y]
            ga, gb = smp(a, 232/600, 340/700), smp(b, 232/600, 340/700)
            ta, tb = smp(a, 300/600, 350/700), smp(b, 300/600, 350/700)
            def bright(c): return sum(c)/3 > 240
            def dark(c): return sum(c)/3 < 60
            gap_ok = bright(ga) and bright(gb) and dark(ta) and dark(tb)
            print(f"  gap-check {name}: EPS gap={ga} torso={ta} | SVG gap={gb} torso={tb} -> {'OK' if gap_ok else 'FAIL'}")
            ok = ok and gap_ok
        if not ok: failures += 1
        print(f"{'OK  ' if ok else 'FAIL'} {name}: EPS-vs-SVG mean abs diff {mad:.3f}, pixels differing >12: {pct:.3f}%")
    print("NOTE: subset renderer, not Ghostscript (gs unavailable in sandbox).")
    sys.exit(1 if failures else 0)

if __name__ == "__main__":
    main()
