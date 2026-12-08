#!/usr/bin/env python3
"""Build web/src/weather-icons.js from the Weather Icons SVGs (Erik Flowers, SIL OFL 1.1; see tools/weather-icons/LICENSE.txt).

    git clone --depth 1 https://github.com/erikflowers/weather-icons /tmp/weather-icons
    python3 tools/weather-icons/gen.py /tmp/weather-icons/svg > web/src/weather-icons.js

Each wi-*.svg is one path made of several subpaths (cloud, sun rays, drops). This splits them so the page can color the
parts (CSS variables --sunc, --rainc, --boltc), and redraws the sun ring as a real circle behind the cloud (a mask hides it
where the cloud is, with a small gap), because in the originals the ring and the cloud outline are one merged contour.
Night icons are drawn the same way from their day twin, with an outlined crescent moon in place of the sun; the clear-night
moon is that crescent alone (the set's own moons are a bitten disc).
Standard library only. The result is deterministic; the icon name table that picks a symbol is GLYPH in web/src/icons.js."""
import json, math, re, sys

SRC = sys.argv[1]
SYMBOLS = ['day-sunny', 'night-clear', 'day-sunny-overcast', 'night-alt-partly-cloudy', 'day-cloudy', 'night-alt-cloudy', 'day-cloudy-high',
           'night-alt-cloudy-high', 'cloud', 'day-fog', 'night-fog', 'day-sprinkle', 'night-alt-sprinkle', 'day-rain', 'night-alt-rain',
           'day-rain-wind', 'night-alt-rain-wind', 'day-sleet', 'night-alt-sleet', 'day-showers', 'night-alt-showers', 'day-thunderstorm',
           'night-alt-thunderstorm', 'day-sleet-storm', 'night-alt-sleet-storm', 'day-snow', 'night-alt-snow', 'raindrop']
# the plain (no sun) icon whose cloud each day icon reuses, shifted into place; the two small-cloud icons fit a scaled plain cloud
TWIN = {'day-cloudy-high': 'cloud', 'day-sunny-overcast': 'cloud', 'day-fog': 'fog', 'day-cloudy': 'cloud', 'day-snow': 'snow', 'day-rain': 'rain',
        'day-showers': 'showers', 'day-sprinkle': 'sprinkle', 'day-sleet': 'sleet', 'day-thunderstorm': 'thunderstorm', 'day-rain-wind': 'rain-wind',
        'day-sleet-storm': 'thunderstorm'}
FIT = {'day-cloudy-high': 1, 'day-sunny-overcast': 3}  # which subpath of the day icon is its cloud interior, for the scaled fit
RING_GUESS = {'day-sunny-overcast': (15.1, 12.6, 6.1, 4.2), 'day-cloudy-high': (17.4, 15.6, 4.2, 2.5)}
RING_STD = (17.3, 12.1, 5.8, 4.2)
GAP = 1.7  # the sun stops this far (half of it each side) from the cloud outline
# each night icon is its day twin with the sun swapped for a crescent moon (rays dropped), so cloud, drops and gaps match
NIGHT = {'night-alt-partly-cloudy': 'day-sunny-overcast', 'night-alt-cloudy': 'day-cloudy', 'night-alt-cloudy-high': 'day-cloudy-high',
         'night-fog': 'day-fog', 'night-alt-sprinkle': 'day-sprinkle', 'night-alt-rain': 'day-rain', 'night-alt-rain-wind': 'day-rain-wind',
         'night-alt-sleet': 'day-sleet', 'night-alt-showers': 'day-showers', 'night-alt-thunderstorm': 'day-thunderstorm',
         'night-alt-sleet-storm': 'day-sleet-storm', 'night-alt-snow': 'day-snow'}
NAMES = sorted((set(SYMBOLS) - set(NIGHT) - {'night-clear'}) | set(TWIN.values()))


def parse(d):
    """-> subpaths as {d (absolute start), bb, pts (all points), ends [(cmd, x, y)], start}"""
    toks = re.findall(r'[MmLlHhVvCcSsQqTtAaZz]|-?\d*\.?\d+(?:e-?\d+)?', d)
    out, cur, x, y, sx, sy, i, cmd = [], None, 0, 0, 0, 0, 0, None

    def num():
        nonlocal i
        v = float(toks[i]); i += 1
        return v
    while i < len(toks):
        if re.match(r'[A-Za-z]', toks[i]):
            cmd = toks[i]; i += 1
        if cmd in 'Zz':
            if cur is not None: cur['pts'].append((sx, sy))
            x, y = sx, sy; cmd = None
            continue
        rel, c = cmd.islower(), cmd.upper()
        if c == 'M':
            nx, ny = num(), num()
            if rel: nx += x; ny += y
            x, y = nx, ny; sx, sy = x, y
            cur = {'pts': [(x, y)], 'ends': []}; out.append(cur)
            cmd = 'l' if rel else 'L'
            continue
        n = {'L': 2, 'H': 1, 'V': 1, 'C': 6, 'S': 4, 'Q': 4, 'T': 2, 'A': 7}[c]
        a = [num() for _ in range(n)]
        if c == 'H': nx, ny = a[0] + (x if rel else 0), y
        elif c == 'V': nx, ny = x, a[0] + (y if rel else 0)
        elif c == 'A': nx, ny = a[5] + (x if rel else 0), a[6] + (y if rel else 0)
        else: nx, ny = a[-2] + (x if rel else 0), a[-1] + (y if rel else 0)
        if c in 'CSQ':
            for k in range(0, n - 2, 2): cur['pts'].append((a[k] + (x if rel else 0), a[k + 1] + (y if rel else 0)))
        cur['pts'].append((nx, ny)); cur['ends'].append((c, nx, ny)); x, y = nx, ny
    return out


def load(name):
    s = open(f'{SRC}/wi-{name}.svg').read().replace('\n', ' ')
    d = re.search(r' d="([^"]+)"', s).group(1)
    sub = parse(d)
    parts = re.findall(r'[Mm][^Mm]*', d.replace('\t', ' '))
    assert len(parts) == len(sub), name
    items = []
    for p, q in zip(parts, sub):
        xs, ys = [a for a, b in q['pts']], [b for a, b in q['pts']]
        m = re.match(r'^([Mm])\s*(-?\d*\.?\d+(?:e-?\d+)?)[\s,]*(-?\d*\.?\d+(?:e-?\d+)?)(.*)$', p.strip(), re.S)
        d2 = f"M{q['pts'][0][0]:.2f} {q['pts'][0][1]:.2f}" + m.group(4)  # a relative first 'm' becomes absolute, so a subpath stands alone
        items.append({'d': re.sub(r'\s+', ' ', d2).strip(), 'bb': [min(xs), min(ys), max(xs), max(ys)], 'pts': q['pts'], 'ends': q['ends']})
    return items


def area(b): return (b[2] - b[0]) * (b[3] - b[1])
def sarea(p): return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2
def inside(a, b): return b[0] - .3 <= a[0] and a[2] <= b[2] + .3 and b[1] - .3 <= a[1] and a[3] <= b[3] + .3
PRECIP = re.compile(r'(sprinkle|rain|showers|sleet|snow|hail|thunder|storm)')


def roles(n, items):
    """-> [[d, role]] with role '' (text color), 'sun' (yellow), 'rn' (blue). Holes stay with their outline."""
    day = n.startswith('day-')
    if n in ('day-sunny', 'night-clear'):
        return [[i['d'], 'sun' if day else ''] for i in items]
    for i in items: i['s'] = sarea(i['pts'])
    order = sorted(range(len(items)), key=lambda k: -area(items[k]['bb']))
    holeof = {}
    for k in order:
        for j in order:
            if j != k and area(items[j]['bb']) > area(items[k]['bb']) and inside(items[k]['bb'], items[j]['bb']) and items[k]['s'] * items[j]['s'] < 0 and k not in holeof:
                holeof[k] = j

    def top(k):
        while k in holeof: k = holeof[k]
        return k
    g = {}
    for k in range(len(items)): g.setdefault(top(k), []).append(k)
    big = max(g, key=lambda k: area(items[k]['bb']))
    precip = bool(PRECIP.search(n))
    res = []
    for o, ks in g.items():
        b = items[o]['bb']; w, h, cy = b[2] - b[0], b[3] - b[1], (b[1] + b[3]) / 2
        r = ''
        if o != big:
            if day and b[0] >= 20.5 and w <= 4.5: r = 'sun'
            elif precip and cy >= 16.5 and w <= 8: r = 'rn'
            elif day and w <= 4.5 and h <= 4.5: r = 'sun'
            elif day and n == 'day-sunny-overcast' and 7 < w < 9: r = 'sun'
            if n.endswith('sprinkle') and cy >= 13 and b[0] < 20.5: r = 'rn'  # every drop, also the small one inside the cloud
            if 'sleet' in n and r == 'rn' and h <= 2.0: r = ''  # the small round drops are hail or snow: white
            if 'snow' in n and r == 'rn': r = ''
        res.append([' '.join(items[k]['d'] for k in ks), r])
    return res


def fit_circle(pts, cx, cy, r):
    for _ in range(4):
        sel = [(x, y) for x, y in pts if abs(math.hypot(x - cx, y - cy) - r) < 0.35]
        if len(sel) < 4: break
        A = [[2 * x, 2 * y, 1] for x, y in sel]; b = [x * x + y * y for x, y in sel]
        M = [[sum(a[i] * a[j] for a in A) for j in range(3)] for i in range(3)]; v = [sum(a[i] * bb for a, bb in zip(A, b)) for i in range(3)]
        for i in range(3):
            p = max(range(i, 3), key=lambda q: abs(M[q][i])); M[i], M[p] = M[p], M[i]; v[i], v[p] = v[p], v[i]
            for q in range(i + 1, 3):
                f = M[q][i] / M[i][i]; M[q] = [a - f * c for a, c in zip(M[q], M[i])]; v[q] -= f * v[i]
        x = [0] * 3
        for i in reversed(range(3)): x[i] = (v[i] - sum(M[i][j] * x[j] for j in range(i + 1, 3))) / M[i][i]
        cx, cy = x[0], x[1]; r = math.sqrt(x[2] + cx * cx + cy * cy)
    return cx, cy, r


def ring(items, n):
    cx, cy, ro, ri = RING_GUESS.get(n, RING_STD)
    ends = [(x, y) for i in items for _, x, y in i['ends']] + [i['pts'][0] for i in items]
    cx, cy, ro = fit_circle(ends, cx, cy, ro)
    inn = [math.hypot(x - cx, y - cy) for x, y in ends if abs(math.hypot(x - cx, y - cy) - ri) < 0.4]
    return cx, cy, ro, (sum(inn) / len(inn) if inn else ri)


def polygon(pts): return 'M' + 'L'.join(f'{x:.2f} {y:.2f}' for x, y in pts) + 'Z'


def bolt(items):
    """the bolt is part of the cloud contour: its corners are the run of straight segments below the cloud"""
    e = items[0]['ends']
    s = next(k for k in range(len(e) - 1) if e[k][0] in 'CS' and e[k + 1][0] == 'L' and e[k + 1][2] > 23)
    pts = []
    for k in range(s, len(e)):
        pts.append((e[k][1], e[k][2]))
        if e[k][0] == 'L' and k + 1 < len(e) and e[k + 1][0] == 'C' and e[k + 1][1] < e[k][1] - 1: break
    return polygon(pts)


def streak(items):
    """rain-wind: the long rain line is the cloud outline's tail"""
    e = items[0]['ends']
    i = next(k for k in range(1, len(e)) if e[k][0] == 'L' and e[k][2] > 22.5 and e[k][1] > 14)
    j = next(k for k in range(i + 1, len(e)) if e[k][0] == 'L')
    return polygon([(e[k][1], e[k][2]) for k in range(i - 1, j + 1)])


CLS = {'': '', 'sun': ' style="fill:var(--sunc)"', 'rn': ' style="fill:var(--rainc)"'}
raw = {n: load(n) for n in NAMES}
rl = {n: roles(n, raw[n]) for n in NAMES}


def crescent(cx, cy, r, k=1):
    """outline of a crescent: the circle (cx, cy, r) minus a smaller one shifted up and right (k=-1: down and left), as one closed path"""
    c2x, c2y, r2 = cx + k * .525 * r, cy - k * .35 * r, .875 * r
    dx, dy = c2x - cx, c2y - cy; d = math.hypot(dx, dy)
    a = (r * r - r2 * r2 + d * d) / (2 * d); h = math.sqrt(r * r - a * a)
    mx, my = cx + a * dx / d, cy + a * dy / d
    p1, p2 = (mx + h * dy / d, my - h * dx / d), (mx - h * dy / d, my + h * dx / d)
    return f'M{p1[0]:.2f} {p1[1]:.2f}A{r:.2f} {r:.2f} 0 1 0 {p2[0]:.2f} {p2[1]:.2f}A{r2:.2f} {r2:.2f} 0 0 1 {p1[0]:.2f} {p1[1]:.2f}Z'


MOON = '<path d="{d}" fill="none" stroke="currentColor" stroke-width="{w}" stroke-linejoin="round"{m}/>'


def symbol(n, night=None):
    if n == 'night-clear':
        return f'<symbol id="w-{n}" viewBox="0 0 30 30">' + MOON.format(d=crescent(15, 15, 8), w=1.7, m='') + '</symbol>'
    if n in NIGHT: return symbol(NIGHT[n], n)
    items, shapes, hole, over, body = raw[n], rl[n], '', '', ''
    if night: shapes = [[d, c] for d, c in shapes if c != 'sun']
    if n in TWIN:
        t = TWIN[n]; cx, cy, ro, ri = ring(items, n)
        dx = items[0]['bb'][0] - raw[t][0]['bb'][0]
        xf = f'translate({dx:.2f} 0)'
        if n in FIT:
            o, g = raw[t][1]['bb'], items[FIT[n]]['bb']
            s = ((g[2] - g[0]) / (o[2] - o[0]) + (g[3] - g[1]) / (o[3] - o[1])) / 2
            xf = f'translate({(g[0] + g[2]) / 2 - s * (o[0] + o[2]) / 2:.3f} {(g[1] + g[3]) / 2 - s * (o[1] + o[3]) / 2:.3f}) scale({s:.4f})'
        # the mask shape is the closed plain cloud: the outline icons are open at the bottom, so their own contour is not a silhouette
        sil = f'translate({items[0]["bb"][0] - raw["cloud"][0]["bb"][0]:.2f} 0)' if n not in FIT else xf
        cloud = [d for d, c in rl[t] if c == '']
        if n == 'day-fog': cloud = [max(cloud, key=len)]
        own = max(shapes, key=lambda p: len(p[0]))  # this icon's merged cloud+ring outline, replaced by the cloud and the circle
        if 'thunder' in n or 'sleet-storm' in n:
            b = bolt(items); hole += b; over += f'<path style="fill:var(--boltc);stroke:var(--boltc)" stroke-width=".5" stroke-linejoin="round" d="{b}"/>'
        if 'rain-wind' in n:
            s_ = streak(items); hole += s_; over += f'<path style="fill:var(--rainc);stroke:var(--rainc)" stroke-width=".4" stroke-linejoin="round" d="{s_}"/>'
        body += (f'<mask id="wm-{night or n}" maskUnits="userSpaceOnUse" x="-5" y="-5" width="40" height="40"><rect x="-5" y="-5" width="40" height="40" fill="#fff"/>'
                 f'<path transform="{sil}" d="{raw["cloud"][0]["d"]}" fill="#000" stroke="#000" stroke-width="{GAP}" stroke-linejoin="round"/></mask>')
        if hole: body += f'<clipPath id="wc-{night or n}"><path clip-rule="evenodd" d="M-5 -5H35V35H-5Z{hole}"/></clipPath>'
        # behind a cloud the crescent opens toward it and sits a little further out, so its full curve shows above the cloud
        if night: body += MOON.format(d=crescent(cx + 1, cy - 1, ro + .6, -1), w=f'{ro - ri + .1:.2f}', m=f' mask="url(#wm-{night})"')
        else: body += (f'<circle mask="url(#wm-{n})" cx="{cx:.2f}" cy="{cy:.2f}" r="{(ro + ri) / 2:.2f}" fill="none" stroke-width="{ro - ri + .1:.2f}" style="stroke:var(--sunc)"/>')
        g = f'<g transform="{xf}">' + ''.join(f'<path d="{d}"/>' for d in cloud) + '</g>'
        body += f'<g clip-path="url(#wc-{night or n})">{g}</g>' if hole else g
        body += ''.join(f'<path{CLS[c]} d="{d}"/>' for d, c in shapes if [d, c] != own) + over
    else:
        if 'thunder' in n or 'sleet-storm' in n:
            b = bolt(items); hole += b; over += f'<path style="fill:var(--boltc);stroke:var(--boltc)" stroke-width=".5" stroke-linejoin="round" d="{b}"/>'
        if 'rain-wind' in n:
            s_ = streak(items); hole += s_; over += f'<path style="fill:var(--rainc);stroke:var(--rainc)" stroke-width=".4" stroke-linejoin="round" d="{s_}"/>'
        if hole: body += f'<clipPath id="wc-{n}"><path clip-rule="evenodd" d="M-5 -5H35V35H-5Z{hole}"/></clipPath>'
        body += ''.join((f'<path clip-path="url(#wc-{n})" d="{d}"/>' if (hole and c == '') else f'<path{CLS[c]} d="{d}"/>') for d, c in shapes) + over
    return f'<symbol id="w-{night or n}" viewBox="0 0 30 30">{body}</symbol>'


sprite = '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' + ''.join(symbol(n) for n in SYMBOLS) + '</svg>'
assert '`' not in sprite and '${' not in sprite
print('// Generated by tools/weather-icons/gen.py from the Weather Icons set (SIL OFL 1.1, see tools/weather-icons/LICENSE.txt). Do not edit by hand.')
print('// One <symbol id="w-NAME"> per glyph; colors come from the CSS variables --sunc, --rainc, --boltc; the rest is currentColor.')
print('export const SPRITE = `' + sprite + '`;')
