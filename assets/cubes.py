"""The cube avatars, defined once for both apps.

Run `python3 assets/cubes.py` after a change: it rewrites ui/Sources/Gork/BlockCubes.swift and
android/app/src/main/java/app/gork/android/BlockCubes.kt. Av.svg draws a preview with the apps' math (ortho view, flat shading).
"""
import json, math, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent

PITCH, YAW0 = 0.52, -0.62
L = (-0.45, 0.75, 0.85); _l = math.sqrt(sum(c * c for c in L)); LIGHT = tuple(c / _l for c in L)

def rgb(h): h = h.lstrip("#"); return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
MATS = {  # hi, lo, eye
    "grey": ("#f6f6f8", "#4c4c54", "#1c1c20"), "obs": ("#6a6a74", "#1c1c20", "#ffffff"),
    "bone": ("#f8f4ed", "#7b7368", "#3a332b"), "slate": ("#eef2f8", "#414b5c", "#161b24"),
    "sand": ("#f8e6d7", "#6f4a36", "#2e1d13"), "sage": ("#edf2ea", "#4e5c46", "#1b2218"),
    "sky": ("#bcdcff", "#2c5c9c", "#0e1c33"), "coral": ("#ffc2b3", "#a5463a", "#3a1510"),
    "mint": ("#bdeed3", "#2c7653", "#0e2a1c"), "butter": ("#ffe7a3", "#9c7420", "#3a2a08"),
    "lilac": ("#d8ccff", "#5a489c", "#1e1638"), "blush": ("#ffd0e0", "#a3476b", "#3a0f22"),
    "peach": ("#ffd8b8", "#b0612a", "#3a1c08"), "pist": ("#e2f5b8", "#6a8a22", "#222c08"),
    "aqua": ("#bdf0f0", "#2a7f86", "#0b2a2d"), "orchid": ("#f3c9f2", "#8e3f8c", "#2e0c2d"),
    "ink": ("#3a3a42", "#101014", "#ffffff"),
    "red": ("#ff8a8a", "#9a1a1a", "#3a0808"), "choc": ("#c08a68", "#4a2a18", "#ffffff"),
}
GLOW = {"obs", "ink"}

def rotY(p, a): x, y, z = p; return (x * math.cos(a) + z * math.sin(a), y, -x * math.sin(a) + z * math.cos(a))
def rotX(p, a): x, y, z = p; return (x, y * math.cos(a) - z * math.sin(a), y * math.sin(a) + z * math.cos(a))
def view(p): return rotX(rotY(p, YAW0), PITCH)
def norm(v): l = math.sqrt(sum(c * c for c in v)); return tuple(c / l for c in v)
def sub(a, b): return tuple(x - y for x, y in zip(a, b))
def cross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])

def shade(m, n):
    hi, lo = rgb(MATS[m][0]), rgb(MATS[m][1])
    i = min(1, max(0, sum(a * b for a, b in zip(n, LIGHT))))
    c = [l + (h - l) * (0.1 + 0.9 * i ** 0.75) for h, l in zip(hi, lo)]
    return "#%02x%02x%02x" % tuple(round(v * 255) for v in c)

class Mesh(list): src = None
def box(w, h, d, y0=0.0, at=(0, 0, 0)):
    m = Mesh(_box(w, h, d, y0, at)); m.src = ["box", w, h, d, y0, *at]; return m
def _box(w, h, d, y0, at):
    x, z, y1 = w / 2, d / 2, y0 + h
    F = [[(-x, y1, -z), (-x, y1, z), (x, y1, z), (x, y1, -z)], [(-x, y0, z), (-x, y0, -z), (x, y0, -z), (x, y0, z)],
         [(-x, y0, z), (x, y0, z), (x, y1, z), (-x, y1, z)], [(x, y0, -z), (-x, y0, -z), (-x, y1, -z), (x, y1, -z)],
         [(x, y0, z), (x, y0, -z), (x, y1, -z), (x, y1, z)], [(-x, y0, -z), (-x, y0, z), (-x, y1, z), (-x, y1, -z)]]
    return [[tuple(a + b for a, b in zip(p, at)) for p in f] for f in F]
def pyramid(s, h, at):  # square-based, for ears, hats and crown points
    m = Mesh(_pyramid(s, h, at)); m.src = ["pyr", s, h, *at]; return m
def _pyramid(s, h, at):
    x, cx, cy, cz = s / 2, *at
    b = [(cx - x, cy, cz + x), (cx + x, cy, cz + x), (cx + x, cy, cz - x), (cx - x, cy, cz - x)]
    t = (cx, cy + h, cz)
    return [[b[i], b[(i + 1) % 4], t] for i in range(4)]

# decal shapes in (u, v), v down; front face u = x, v = -y
def ellipse(cx, cy, rx, ry, n=16): return [(cx + rx * math.cos(2 * math.pi * i / n), cy + ry * math.sin(2 * math.pi * i / n)) for i in range(n)]
def rrect(cx, cy, w, h, r0, n=5):
    r = min(r0, w / 2, h / 2); P = []
    for x, y, a0 in [(cx + w / 2 - r, cy - h / 2 + r, -math.pi / 2), (cx + w / 2 - r, cy + h / 2 - r, 0), (cx - w / 2 + r, cy + h / 2 - r, math.pi / 2), (cx - w / 2 + r, cy - h / 2 + r, math.pi)]:
        P += [(x + r * math.cos(a0 + i / n * math.pi / 2), y + r * math.sin(a0 + i / n * math.pi / 2)) for i in range(n + 1)]
    return P
def arc(cx, cy, w, up, n=10): return [(cx + (t := i / n * 2 - 1) * w, cy + (-1 if up else 1) * (1 - t * t) * w * 0.8) for i in range(n + 1)]
def tri(cx, cy, s): return [(cx, cy - s / 2), (cx + s * 0.55, cy + s / 2), (cx - s * 0.55, cy + s / 2)]
def star(cx, cy, r): return [(cx + (r if i % 2 == 0 else r * 0.45) * math.sin(i * math.pi / 5), cy - (r if i % 2 == 0 else r * 0.45) * math.cos(i * math.pi / 5)) for i in range(10)]
def heart(cx, cy, s): return [(cx + s * 16 * math.sin(t) ** 3 / 17, cy - s * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 17) for t in [i / 24 * 2 * math.pi for i in range(24)]]

def FRONT(z): return (lambda u, v: (u, -v, z), (0, 0, 1), "f", z)
def TOP(y): return (lambda u, v: (u, y, v), (0, 1, 0), "t", y)

class Av:
    def __init__(s, name, note, body):
        s.name, s.note, s.body, s.parts, s.decals, s.extra = name, note, body, [], [], []
        s.id = "block_" + name.lower().replace(" ", "")
        s.add(box(1, 1, 1), body)
    def add(s, F, m, glow=False): s.parts.append((F, m, glow)); return s
    def d(s, surf, pts, fill=None, stroke=None, width=0.0, glow=False, soft=False, blink=None, eye=False):
        s.decals.append((surf, pts, fill, stroke, width, glow, soft)); s.extra.append((blink, eye)); return s
    @property
    def eye(s): return MATS[s.body][2]
    @property
    def glow(s): return s.body in GLOW
    def eyes(s, kind, cy=-0.6, gap=0.34, size=0.24, look=(0, 0), surf=None, col=None, only=None):
        f = surf or FRONT(0.5); col = col or s.eye; g = s.glow
        for i, x in enumerate([-gap / 2, gap / 2]):
            k = only[i] if only else kind
            if k == "squircle":
                s.d(f, rrect(x, cy, size * 0.8, size, size * 0.3), col, glow=g, blink=cy, eye=col == s.eye)
                if not g: s.d(f, ellipse(x + size * 0.16 + look[0], cy - size * 0.2 + look[1], size * 0.11, size * 0.11, 8), "#ffffff", blink=cy)
            elif k == "pill": s.d(f, rrect(x, cy, size * 0.42, size, size * 0.21), col, glow=g, blink=cy, eye=col == s.eye)
            elif k in ("round", "dot"):
                s.d(f, ellipse(x, cy, size / 2 if k == "dot" else size * 0.42, size / 2), col, glow=g, blink=cy, eye=col == s.eye)
                if not g: s.d(f, ellipse(x + size * 0.14, cy - size * 0.16, size * 0.13, size * 0.13, 8), "#ffffff", blink=cy)
            elif k == "happy": s.d(f, arc(x, cy + size * 0.15, size * 0.5, True), stroke=col, width=size * 0.24, glow=g, blink=cy, eye=col == s.eye)
            elif k == "sleepy": s.d(f, arc(x, cy - size * 0.1, size * 0.5, False), stroke=col, width=size * 0.22, glow=g, blink=cy, eye=col == s.eye)
            elif k == "tri": s.d(f, tri(x, cy, size), col, glow=g, blink=cy, eye=col == s.eye)
            elif k == "rect": s.d(f, rrect(x, cy, size, size * 0.5, 0.02), col, glow=g, blink=cy, eye=col == s.eye)
            elif k == "star": s.d(f, star(x, cy, size * 0.6), col, glow=g, blink=cy, eye=col == s.eye)
            elif k == "heart": s.d(f, heart(x, cy, size * 0.55), "#e0445e")
            elif k == "x":
                s.d(f, [(x - size * .35, cy - size * .35), (x + size * .35, cy + size * .35)], stroke=col, width=size * .2, eye=col == s.eye)
                s.d(f, [(x + size * .35, cy - size * .35), (x - size * .35, cy + size * .35)], stroke=col, width=size * .2, eye=col == s.eye)
            elif k == "wide":
                s.d(f, ellipse(x, cy, size * 0.5, size * 0.5), "#ffffff", blink=cy)
                s.d(f, ellipse(x + look[0], cy + look[1], size * 0.22, size * 0.22), col, blink=cy, eye=col == s.eye)
        return s
    def blush(s, cy=-0.42, gap=0.6, r=0.08):
        for x in [-gap / 2, gap / 2]: s.d(FRONT(0.5), ellipse(x, cy, r, r * 0.55), "#ff8c8c", soft=True)
        return s

    def svg(s, size):
        polys = []
        for F, m, glow in s.parts:
            for f in F:
                n = norm(cross(sub(f[1], f[0]), sub(f[2], f[0])))
                if view(n)[2] <= 1e-4: continue
                P = [view(p) for p in f]
                polys.append((sum(p[2] for p in P) / len(P), P, "#ffffff" if glow else shade(m, n), glow, m in GLOW))
        polys.sort(key=lambda t: t[0])
        for surf, pts, fill, stroke, width, glow, soft in s.decals:
            at, n = surf[:2]
            if view(n)[2] <= 0.05: continue
            polys.append((math.inf, [view(at(u, v)) for u, v in pts], (fill, stroke, width), glow, soft))
        allp = [p for t in polys if t[0] != math.inf for p in t[1]]
        xs, ys = [p[0] for p in allp], [-p[1] for p in allp]
        S = min(size * 0.5, size * 0.74 / (max(ys) - min(ys)), size * 0.86 / (max(xs) - min(xs)))
        cx = size / 2 - S * (min(xs) + max(xs)) / 2; gy = size * 0.5 - S * (min(ys) + max(ys)) / 2 + size * 0.02
        T = lambda p: f"{cx + p[0] * S:.2f},{gy - p[1] * S:.2f}"
        out = [f'<ellipse cx="{size / 2:.1f}" cy="{gy + size * 0.02:.1f}" rx="{0.62 * S * 1.25:.1f}" ry="{S * 0.11 * 1.25:.1f}" fill="url(#sh)"/>']
        gw = max(1, size * 0.022)
        for z, P, paint, glow, flag in polys:
            pts = " ".join(T(p) for p in P)
            if z != math.inf:
                out.append(f'<polygon points="{pts}" fill="{paint}" stroke="{paint}" stroke-width="0.5" stroke-linejoin="round"/>')
                if flag: out.append(f'<polygon points="{pts}" fill="none" stroke="#ffffff" stroke-opacity=".16" stroke-width=".75"/>')
                continue
            fill, stroke, width = paint
            halo = lambda el: "".join(f'<{el} stroke="#fff" stroke-opacity="{a}" stroke-width="{w}" fill="none" stroke-linejoin="round" stroke-linecap="round"/>' for w, a in [(gw * 4 + width * S, .07), (gw * 2 + width * S, .14)]) if glow else ""
            if stroke:
                out.append(halo(f'polyline points="{pts}"'))
                out.append(f'<polyline points="{pts}" fill="none" stroke="{stroke}" stroke-width="{max(0.8, width * S):.2f}" stroke-linecap="round" stroke-linejoin="round"/>')
            else:
                out.append(halo(f'polygon points="{pts}"'))
                out.append(f'<polygon points="{pts}" fill="{fill}"{" fill-opacity=\".55\"" if flag else ""}/>')
        return f'<svg width="{size}" height="{size}" viewBox="0 0 {size} {size}" style="overflow: visible" aria-hidden="true"><defs><radialGradient id="sh"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs>{"".join(out)}</svg>'

F5 = FRONT(0.5); F51 = FRONT(0.501); DK = "#1c1c20"
A = []
def new(name, note, body, id=None):
    a = Av(name, note, body); a.id = id or a.id; A.append(a); return a

new("Classic", "Square eyes, looking up.", "sky", id="block_cube").eyes("squircle", look=(0.02, -0.01))
new("Obsidian", "Black, glowing pill eyes.", "obs").eyes("pill", gap=0.32, size=0.3)
new("Dozy", "Half asleep, a bit pink.", "bone").eyes("sleepy", cy=-0.58, gap=0.36, size=0.18).blush(-0.45)
new("Sunny", "Smiling with its eyes.", "mint").eyes("happy", gap=0.36, size=0.18).blush(-0.45)
new("Cat", "Pointed ears on top.", "peach").add(pyramid(0.26, 0.26, (-0.28, 1, 0.08)), "peach").add(pyramid(0.26, 0.26, (0.28, 1, 0.08)), "peach").eyes("dot", gap=0.32, size=0.14).d(F5, tri(0, -0.47, 0.06), "#e0708a")
new("Beacon", "Antenna up, always listening.", "slate").add(box(0.05, 0.36, 0.05, y0=1), "slate").add(box(0.16, 0.16, 0.16, y0=1.34), "obs", glow=True).eyes("dot", gap=0.3, size=0.13)
new("Pilot", "Eyes behind a dark visor.", "grey").d(F5, rrect(0, -0.58, 0.82, 0.38, 0.14), DK).d(F51, rrect(-0.15, -0.58, 0.1, 0.13, 0.04), "#ffffff", glow=True, blink=-0.58).d(F51, rrect(0.15, -0.58, 0.1, 0.13, 0.04), "#ffffff", glow=True, blink=-0.58)
new("Screen", "Its face is a screen. (Gork)", "sky").d(F5, rrect(0, -0.5, 0.84, 0.7, 0.08), "#141418").d(F51, rrect(-0.18, -0.58, 0.1, 0.18, 0), "#ffffff", glow=True, blink=-0.58).d(F51, rrect(0.18, -0.58, 0.1, 0.18, 0), "#ffffff", glow=True, blink=-0.58).d(F51, rrect(0, -0.32, 0.24, 0.06, 0), "#ffffff", glow=True)
new("Cyclops", "One big eye.", "coral").eyes("wide", gap=0, size=0.36, look=(0.03, -0.02), only=["wide", "none"])
new("Specs", "Round glasses, small eyes.", "sage").eyes("dot", gap=0.36, size=0.1).d(F5, ellipse(-0.18, -0.6, 0.13, 0.13, 20) + [ellipse(-0.18, -0.6, 0.13, 0.13, 20)[0]], stroke=DK, width=0.035).d(F5, ellipse(0.18, -0.6, 0.13, 0.13, 20) + [ellipse(0.18, -0.6, 0.13, 0.13, 20)[0]], stroke=DK, width=0.035).d(F5, [(-0.05, -0.62), (0.05, -0.62)], stroke=DK, width=0.035)
new("Serious", "Flat brows. Means business.", "butter").eyes("dot", cy=-0.56, gap=0.3, size=0.12).d(F5, [(-0.24, -0.72), (-0.08, -0.72)], stroke=MATS["butter"][2], width=0.045).d(F5, [(0.08, -0.72), (0.24, -0.72)], stroke=MATS["butter"][2], width=0.045)
new("Wink", "One eye shut, one open.", "lilac").eyes("round", gap=0.34, size=0.2, only=["happy", "round"]).blush(-0.45)
new("Moustache", "Dot eyes, big moustache.", "bone").eyes("dot", cy=-0.64, gap=0.3, size=0.12).d(F5, [(-0.22, -0.4), (-0.12, -0.46), (0, -0.42), (0.12, -0.46), (0.22, -0.4), (0.12, -0.38), (0, -0.4), (-0.12, -0.38)], "#3a332b")
new("Bunny", "Two tall ears.", "blush").add(box(0.14, 0.42, 0.08, y0=1, at=(-0.2, 0, 0.1)), "blush").add(box(0.14, 0.42, 0.08, y0=1, at=(0.2, 0, 0.1)), "blush").eyes("round", gap=0.32, size=0.16).blush(-0.42)
new("Top hat", "Dressed for the evening.", "grey").add(box(0.84, 0.06, 0.84, y0=1), "ink").add(box(0.56, 0.42, 0.56, y0=1.06), "ink").add(box(0.565, 0.08, 0.565, y0=1.1), "coral").eyes("dot", gap=0.3, size=0.13)
new("Cap", "Peak forward, ready to go.", "sky").add(box(1.02, 0.18, 1.02, y0=0.86), "coral").add(box(0.7, 0.05, 0.3, y0=0.86, at=(0, 0, 0.64)), "coral").eyes("squircle", cy=-0.55, gap=0.3, size=0.2)
new("Sprout", "A leaf grows on top.", "sage").add(box(0.05, 0.22, 0.05, y0=1), "pist").add(box(0.22, 0.05, 0.12, y0=1.18, at=(0.12, 0, 0)), "pist").add(box(0.16, 0.05, 0.1, y0=1.12, at=(-0.1, 0, 0)), "pist").eyes("happy", gap=0.34, size=0.16)
new("Headset", "Headphones on, in the zone.", "coral").add(box(1.08, 0.06, 0.16, y0=1.02), "ink").add(box(0.06, 0.06, 0.16, y0=0.96, at=(-0.53, 0, 0)), "ink").add(box(0.06, 0.06, 0.16, y0=0.96, at=(0.53, 0, 0)), "ink").add(box(0.1, 0.34, 0.3, y0=0.4, at=(-0.55, 0, 0)), "ink").add(box(0.1, 0.34, 0.3, y0=0.4, at=(0.55, 0, 0)), "ink").eyes("sleepy", gap=0.32, size=0.16)
new("Robot", "Bolts, square eyes, a grille.", "slate").add(box(0.1, 0.16, 0.16, y0=0.45, at=(0.55, 0, 0)), "grey").add(box(0.1, 0.16, 0.16, y0=0.45, at=(-0.55, 0, 0)), "grey").eyes("rect", cy=-0.64, gap=0.36, size=0.16).d(F5, rrect(0, -0.32, 0.4, 0.12, 0.02), DK).d(F51, [(-0.1, -0.37), (-0.1, -0.27)], stroke="#eef2f8", width=0.02).d(F51, [(0, -0.37), (0, -0.27)], stroke="#eef2f8", width=0.02).d(F51, [(0.1, -0.37), (0.1, -0.27)], stroke="#eef2f8", width=0.02)
new("Slit", "One quiet glowing line.", "obs").d(F5, rrect(0, -0.62, 0.46, 0.07, 0.035), "#ffffff", glow=True)
new("Wow", "Surprised. Round mouth.", "aqua").eyes("round", cy=-0.66, gap=0.34, size=0.18).d(F5, ellipse(0, -0.38, 0.06, 0.08), MATS["aqua"][2])
new("Grin", "Big open smile.", "butter").eyes("dot", cy=-0.66, gap=0.3, size=0.12).d(F5, [(-0.18, -0.46)] + [(t * 0.18, -0.46 + (1 - t * t) * 0.14) for t in [i / 5 - 1 for i in range(1, 10)]] + [(0.18, -0.46)], MATS["butter"][2]).d(F51, ellipse(0, -0.37, 0.07, 0.035), "#e0708a")
new("Starry", "Dark cube, star eyes.", "obs").eyes("star", gap=0.36, size=0.26)
new("Scanner", "A visor bar that sweeps.", "mint").d(F5, rrect(0, -0.6, 0.86, 0.2, 0.1), DK).d(F51, rrect(0.12, -0.6, 0.26, 0.08, 0.04), "#7dffb4", glow=True)
new("Freckles", "Dots on the cheeks.", "sand").eyes("round", gap=0.34, size=0.16).d(F5, ellipse(-0.3, -0.42, 0.02, 0.02, 8), "#b07a5a").d(F5, ellipse(-0.24, -0.38, 0.02, 0.02, 8), "#b07a5a").d(F5, ellipse(-0.33, -0.36, 0.02, 0.02, 8), "#b07a5a").d(F5, ellipse(0.3, -0.42, 0.02, 0.02, 8), "#b07a5a").d(F5, ellipse(0.24, -0.38, 0.02, 0.02, 8), "#b07a5a").d(F5, ellipse(0.33, -0.36, 0.02, 0.02, 8), "#b07a5a")
crown = new("Crown", "A small gold crown.", "lilac").add(box(0.6, 0.12, 0.6, y0=1), "butter")
for x, z in [(-0.24, 0.24), (0.24, 0.24), (-0.24, -0.24), (0.24, -0.24)]: crown.add(pyramid(0.12, 0.16, (x, 1.12, z)), "butter")
crown.eyes("happy", gap=0.34, size=0.16)
new("Piggy", "A square snout.", "blush").add(box(0.34, 0.22, 0.1, y0=0.3, at=(0, 0, 0.55)), "blush").d(FRONT(0.601), ellipse(-0.07, -0.41, 0.03, 0.045, 10), MATS["blush"][2]).d(FRONT(0.601), ellipse(0.07, -0.41, 0.03, 0.045, 10), MATS["blush"][2]).eyes("dot", cy=-0.7, gap=0.36, size=0.1)
dice = new("Dice", "Pips on top, eyes in front.", "bone").eyes("dot", gap=0.32, size=0.14)
for u, v in [(-0.25, -0.25), (0, 0), (0.25, 0.25)]: dice.d(TOP(1.0), ellipse(u, v, 0.06, 0.06, 12), "#3a332b")
new("Lovestruck", "Heart eyes.", "orchid").eyes("heart", gap=0.36, size=0.22)
new("Dizzy", "X eyes after a long task.", "pist").eyes("x", gap=0.34, size=0.14).d(F5, arc(0, -0.38, 0.08, False, 6), stroke=MATS["pist"][2], width=0.03)

def rot(P, c, a): return [(c[0] + (u - c[0]) * math.cos(a) - (v - c[1]) * math.sin(a), c[1] + (u - c[0]) * math.sin(a) + (v - c[1]) * math.cos(a)) for u, v in P]
def ring(cx, cy, r): e = ellipse(cx, cy, r, r, 20); return e + [e[0]]
def zee(x, y, s): return [(x, y), (x + s, y), (x, y + s), (x + s, y + s)]
FR6 = FRONT(0.601)

d = new("Derp", "One big eye, one tiny. Tongue out.", "pist")
d.d(F5, ellipse(-0.17, -0.62, 0.14, 0.14), "#ffffff").d(F51, ellipse(-0.13, -0.6, 0.06, 0.06), d.eye).d(F5, ellipse(0.2, -0.66, 0.04, 0.04, 10), d.eye)
d.d(F5, [(-0.14, -0.38), (0.14, -0.4)], stroke=d.eye, width=0.035).add(box(0.12, 0.03, 0.16, y0=0.37, at=(0.04, 0, 0.56)), "blush")
t = new("Cheeky", "Tongue sticking out.", "sky").eyes("happy", gap=0.34, size=0.16)
t.d(F5, arc(0, -0.4, 0.12, False, 8), stroke=t.eye, width=0.035).add(box(0.14, 0.04, 0.2, y0=0.36, at=(0, 0, 0.58)), "blush")
u = new("Unibrow", "One brow to rule them all.", "sand").eyes("dot", cy=-0.58, gap=0.3, size=0.12)
u.d(F5, [(-0.27, -0.7), (-0.12, -0.74), (0, -0.72), (0.12, -0.74), (0.27, -0.7)], stroke=u.eye, width=0.07)
g = new("Googly", "Eyes going their own way.", "coral")
for x, l in [(-0.18, (-0.05, 0.05)), (0.18, (0.06, -0.06))]: g.d(F5, ellipse(x, -0.6, 0.15, 0.15), "#ffffff").d(F51, ellipse(x + l[0], -0.6 + l[1], 0.065, 0.065), "#141416")
g.d(F5, ellipse(0, -0.34, 0.05, 0.03), g.eye)
n = new("Nerd", "Square specs, buck teeth.", "butter").eyes("dot", gap=0.34, size=0.09)
for x in (-0.17, 0.17): n.d(F5, rrect(x, -0.6, 0.26, 0.2, 0.03) + [rrect(x, -0.6, 0.26, 0.2, 0.03)[0]], stroke="#141416", width=0.035)
n.d(F5, [(-0.04, -0.6), (0.04, -0.6)], stroke="#141416", width=0.035).d(F5, rrect(-0.035, -0.32, 0.06, 0.09, 0.01), "#ffffff").d(F5, rrect(0.035, -0.32, 0.06, 0.09, 0.01), "#ffffff")
v = new("Count", "Fangs and a widow's peak.", "slate").add(box(1.004, 0.14, 1.004, y0=0.88), "ink").d(F51, [(-0.5, -0.86), (0.5, -0.86), (0.5, -0.88), (0, -0.66), (-0.5, -0.88)], "#1a1a20")
v.eyes("sleepy", cy=-0.52, gap=0.32, size=0.14).d(F5, [(-0.12, -0.3), (0.12, -0.3)], stroke=v.eye, width=0.03).d(F5, [(-0.105, -0.3), (-0.035, -0.3), (-0.07, -0.2)], "#ffffff").d(F5, [(0.035, -0.3), (0.105, -0.3), (0.07, -0.2)], "#ffffff")
new("Clown", "Red nose. Honk.", "bone").add(box(0.18, 0.18, 0.14, y0=0.38, at=(0, 0, 0.56)), "red").eyes("round", cy=-0.68, gap=0.36, size=0.16).blush(-0.4, 0.66, 0.1)
p = new("Party", "Hat on. It's somebody's birthday.", "mint").add(pyramid(0.42, 0.62, (0.12, 1, 0)), "orchid").add(box(0.1, 0.1, 0.1, y0=1.6, at=(0.12, 0, 0)), "butter").eyes("happy", gap=0.34, size=0.16).blush(-0.45)
m = new("Mohawk", "Punk. Very soft inside.", "grey")
for i, z in enumerate([-0.36, -0.18, 0, 0.18, 0.36]): m.add(box(0.1, [0.22, 0.3, 0.36, 0.3, 0.22][i], 0.12, y0=1, at=(0, 0, z)), "red")
m.eyes("squircle", gap=0.32, size=0.2).d(F5, [(-0.08, -0.36), (0.08, -0.36)], stroke=m.eye, width=0.03)
sm = new("Smug", "Knows something you don't.", "lilac")
for x in (-0.17, 0.17): sm.d(F5, ellipse(x, -0.58, 0.07, 0.07), sm.eye).d(F51, rrect(x, -0.64, 0.17, 0.08, 0), "#d8ccff")
sm.d(F5, [(-0.05, -0.38), (0.08, -0.38), (0.15, -0.42)], stroke=sm.eye, width=0.035)
sw = new("Nervous", "Sweating a deadline.", "peach").eyes("round", cy=-0.62, gap=0.32, size=0.16)
sw.d(F5, [(-0.15, -0.36), (-0.08, -0.4), (0, -0.36), (0.08, -0.4), (0.15, -0.36)], stroke=sw.eye, width=0.03)
sw.d(F51, [(0.37, -0.9), (0.42, -0.8), (0.43, -0.76), (0.4, -0.72), (0.34, -0.72), (0.31, -0.76), (0.32, -0.8)], "#7cc4ff")
b = new("Ouch", "A plaster on the cheek.", "sage").eyes("x", cy=-0.62, gap=0.32, size=0.12).d(F5, arc(0, -0.36, 0.08, False, 6), stroke="#1b2218", width=0.03)
for a in (0.6, -0.6): b.d(F51, rot(rrect(0.28, -0.42, 0.24, 0.08, 0.03), (0.28, -0.42), a), "#f8f4ed")
dv = new("Diver", "Goggles and a snorkel.", "aqua").d(F5, rrect(0, -0.62, 0.78, 0.3, 0.12), "#1f3a52").d(F51, rrect(0, -0.62, 0.7, 0.22, 0.09), "#9ad8ff")
dv.eyes("dot", cy=-0.62, gap=0.3, size=0.1, col="#0b2a2d").add(box(0.08, 0.62, 0.08, y0=0.5, at=(0.56, 0, 0.12)), "butter").add(box(0.08, 0.08, 0.22, y0=0.42, at=(0.56, 0, 0.2)), "butter")
bt = new("Dapper", "Bowtie for the board meeting.", "bone").eyes("dot", cy=-0.64, gap=0.3, size=0.12)
bt.d(F5, [(-0.2, -0.24), (0, -0.16), (-0.2, -0.08)], "#e0445e").d(F5, [(0.2, -0.24), (0, -0.16), (0.2, -0.08)], "#e0445e").d(F51, rrect(0, -0.16, 0.07, 0.08, 0.02), "#a12a3e")
pr = new("Pirate", "Eyepatch. Arr.", "butter").eyes("round", gap=0.36, size=0.18, only=["none", "round"])
pr.d(F5, [(-0.5, -0.86), (0.5, -0.5)], stroke="#141416", width=0.03).d(F51, ellipse(-0.18, -0.62, 0.12, 0.1), "#141416").d(F5, [(-0.12, -0.36), (0.12, -0.38)], stroke=pr.eye, width=0.035)
k = new("Smooch", "Puckered up.", "orchid").eyes("happy", gap=0.34, size=0.16).blush(-0.45)
k.d(F5, ellipse(0, -0.39, 0.06, 0.04), "#d43a6a").d(F5, ellipse(0, -0.33, 0.06, 0.04), "#d43a6a")
z = new("Snoozy", "Asleep on the job.", "slate").eyes("sleepy", gap=0.34, size=0.16).d(F5, ellipse(0, -0.36, 0.04, 0.03), "#161b24")
for x, y, sz in [(0.28, -1.06, 0.1), (0.42, -1.22, 0.13), (0.58, -1.4, 0.16)]: z.d(F5, zee(x, y, sz), stroke="#414b5c", width=0.035)
ic = new("Melty", "An ice cube on a hot day.", "aqua").add(box(1.5, 0.02, 1.4, y0=-0.02), "sky")
ic.eyes("round", cy=-0.62, gap=0.34, size=0.16).d(F5, [(-0.12, -0.36), (0, -0.4), (0.12, -0.36)], stroke=ic.eye, width=0.03)
for x, h in [(-0.3, 0.16), (0.05, 0.1), (0.32, 0.2)]: ic.d(F51, rrect(x, -h / 2, 0.08, h, 0.04), "#e6fbff")
pp = new("Propeller", "Beanie with a spinner. Wheee.", "blush").add(box(0.7, 0.1, 0.7, y0=1), "sky").add(box(0.04, 0.14, 0.04, y0=1.1), "grey")
pp.add(box(0.56, 0.03, 0.09, y0=1.24), "red").add(box(0.09, 0.03, 0.56, y0=1.241), "butter").eyes("round", gap=0.34, size=0.16)
sw2 = new("Sandwich", "Bun, lettuce, patty, bun.", "butter").add(box(1.08, 0.07, 1.08, y0=0.3), "pist").add(box(1.04, 0.2, 1.04, y0=0.37), "choc").add(box(1.08, 0.05, 1.08, y0=0.57), "red")
sw2.eyes("dot", cy=-0.8, gap=0.3, size=0.1)
for u_, v_ in [(-0.25, -0.1), (0.15, 0.2), (0.3, -0.25), (-0.05, 0.28)]: sw2.d(TOP(1.001), ellipse(u_, v_, 0.03, 0.05, 8), "#fff6dd")


def data(a):
    r = lambda x: round(x, 3)
    parts = [[*[r(v) if isinstance(v, float) else v for v in F.src], m, int(glow)] for F, m, glow in a.parts]
    decals = []
    for (surf, pts, fill, stroke, width, glow, soft), (blink, eye) in zip(a.decals, a.extra):
        d = {"s": surf[2], "at": surf[3], "p": [r(c) for p in pts for c in p]}
        if fill: d["f"] = fill
        if stroke: d["k"], d["w"] = stroke, r(width)
        if glow: d["g"] = 1
        if soft: d["a"] = 0.35
        if blink is not None: d["b"] = r(blink)
        if eye: d["e"] = 1
        decals.append(d)
    return json.dumps({"id": a.id, "name": a.name, "note": a.note, "parts": parts, "decals": decals}, separators=(",", ":"))

if __name__ == "__main__":
    import collections; assert len(A) == 50 and len({a.id for a in A}) == 50, (len(A), [k for k, v in collections.Counter(a.id for a in A).items() if v > 1])
    rows = [data(a) for a in A]
    head = "// Generated by assets/cubes.py from its avatar definitions. Change those and run the script; don't edit this file.\n"
    (ROOT / "ui/Sources/Gork/BlockCubes.swift").write_text(head + "extension Blocks {\n    static let cubeData: [String] = [\n" + "".join(f'        ##"{r}"##,\n' for r in rows) + "    ]\n}\n")
    (ROOT / "android/app/src/main/java/app/gork/android/BlockCubes.kt").write_text("package app.gork.android\n\n" + head + "internal val CUBE_DATA = listOf(\n" + "".join(f'    """{r}""",\n' for r in rows) + ")\n")
    print("\n".join(f"{a.id}" for a in A))
