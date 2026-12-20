"""Generate original painterly header scenes (SVG). Deterministic: re-run to rebuild public/assets/scenes/*.svg."""
import math, random, os
W, H = 1600, 420
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'assets', 'scenes')

def ridge(seed, base, amp, rough, fill, step=20, opacity=1):
    r = random.Random(seed); pts = []; y = base
    ph = [r.random() * 6 for _ in range(3)]
    for x in range(-20, W + 40, step):
        y = base - amp * (0.55 * math.sin(x / 260 + ph[0]) + 0.3 * math.sin(x / 97 + ph[1]) + 0.15 * math.sin(x / 41 + ph[2])) + r.uniform(-rough, rough)
        pts.append(f'{x},{y:.1f}')
    return f'<path d="M-20,{H} L{" L".join(pts)} L{W+40},{H} Z" fill="{fill}" opacity="{opacity}"/>'

def pines(seed, base, n, hmin, hmax, fill, spread=(0, W)):
    r = random.Random(seed); out = []
    for _ in range(n):
        x = r.uniform(*spread); h = r.uniform(hmin, hmax); w = h * r.uniform(0.28, 0.36); y = base + r.uniform(-8, 14)
        tiers = 3
        d = ''
        for t in range(tiers):
            ty = y - h + t * h * 0.28; tw = w * (0.55 + t * 0.25)
            d += f'M{x:.0f},{ty:.0f} L{x+tw/2:.0f},{ty+h*0.42:.0f} L{x-tw/2:.0f},{ty+h*0.42:.0f} Z '
        d += f'M{x-2:.0f},{y-h*0.2:.0f} h4 v{h*0.25:.0f} h-4 Z'
        out.append(d)
    return f'<path d="{" ".join(out)}" fill="{fill}"/>'

def stars(seed, n, ymax):
    r = random.Random(seed)
    return ''.join(f'<circle cx="{r.uniform(0,W):.0f}" cy="{r.uniform(0,ymax):.0f}" r="{r.uniform(.6,1.8):.1f}" fill="#fff6d8" opacity="{r.uniform(.3,.9):.2f}"/>' for _ in range(n))

def houses(seed, base, n, wall, lit):
    r = random.Random(seed); out = []
    for _ in range(n):
        x = r.uniform(80, W - 80); w = r.uniform(50, 90); h = r.uniform(40, 70); y = base + r.uniform(-6, 10)
        out.append(f'<path d="M{x},{y} v-{h} l{w/2},-{h*0.55} l{w/2},{h*0.55} v{h} Z" fill="{wall}"/>')
        for k in range(r.randint(1, 2)):
            wx = x + 10 + k * (w / 2); out.append(f'<rect x="{wx:.0f}" y="{y-h*0.7:.0f}" width="12" height="14" rx="2" fill="{lit}"/>')
    return ''.join(out)

def svg(name, sky, body, glow=None):
    stops = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in sky)
    g = ''
    if glow:
        cx, cy, rad, col, op = glow
        g = f'<radialGradient id="g" cx="{cx}" cy="{cy}" r="{rad}"><stop offset="0" stop-color="{col}" stop-opacity="{op}"/><stop offset="1" stop-color="{col}" stop-opacity="0"/></radialGradient>'
    doc = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">{stops}</linearGradient>{g}
<filter id="paint" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="7"/><feDisplacementMap in="SourceGraphic" scale="9"/></filter>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3"/><feColorMatrix values="0 0 0 0 0.5  0 0 0 0 0.4  0 0 0 0 0.3  0 0 0 0.10 0"/></filter></defs>
<rect width="{W}" height="{H}" fill="url(#sky)"/>
{'<rect width="%d" height="%d" fill="url(#g)"/>' % (W, H) if glow else ''}
<g filter="url(#paint)">{body}</g>
<rect width="{W}" height="{H}" filter="url(#grain)"/>
</svg>'''
    open(os.path.join(OUT, f'{name}.svg'), 'w').write(doc)

# Day: green valley under a high sun (default daytime, CP, Admin)
svg('valley', [(0, '#6f9fb8'), (.55, '#b9cfa8'), (1, '#d9cf9a')],
    '<circle cx="1180" cy="90" r="46" fill="#fff3c4" opacity=".8"/>'
    + ridge(1, 230, 60, 3, '#7f9aa0', opacity=.75) + ridge(2, 280, 45, 2, '#5d7f63')
    + pines(3, 330, 40, 50, 110, '#3d5b3c') + ridge(4, 360, 25, 2, '#2f4730') + pines(5, 420, 22, 120, 200, '#1f3322'),
    (.74, .2, .5, '#fff2c0', .55))
# Dusk: violet sky over layered ridges (default dusk)
svg('dusk-ridge', [(0, '#3c2c55'), (.45, '#b45a5a'), (.8, '#e8a35a'), (1, '#f0c27a')],
    '<circle cx="420" cy="300" r="70" fill="#ffd38a" opacity=".85"/>'
    + ridge(11, 260, 70, 3, '#6b3f5e', opacity=.85) + ridge(12, 300, 50, 2, '#4a2b48')
    + pines(13, 350, 34, 50, 120, '#2c1a2e') + ridge(14, 380, 20, 2, '#1d1220'),
    (.26, .72, .45, '#ffb070', .6))
# Night: stars, moon and a small fire in the valley (default night, Rest)
svg('night-camp', [(0, '#0b1024'), (.6, '#1f2a4a'), (1, '#3a3350')],
    stars(21, 140, 260) + '<circle cx="1260" cy="80" r="30" fill="#f3ead0" opacity=".9"/>'
    + ridge(22, 250, 60, 3, '#232c45') + ridge(23, 300, 40, 2, '#171d30')
    + pines(24, 350, 36, 50, 120, '#0e1220')
    + '<ellipse cx="800" cy="392" rx="160" ry="34" fill="#ff9a40" opacity=".28"/>'
    + '<path d="M780,395 q20,-60 20,-70 q10,30 22,70 Z" fill="#ffb347"/><path d="M790,395 q10,-35 12,-44 q8,20 12,44 Z" fill="#ffe29a"/>'
    + ridge(25, 405, 10, 1, '#0a0d18'),
    (.5, .93, .35, '#ff9a40', .55))
# Tinkering: amber evening hamlet, workshop windows lit
svg('hamlet', [(0, '#2a1d2c'), (.5, '#8a4f3a'), (1, '#e0a25a')],
    stars(31, 40, 120) + ridge(32, 250, 50, 3, '#5a3a34', opacity=.85) + ridge(33, 300, 30, 2, '#3a2626')
    + houses(34, 345, 9, '#24171a', '#ffc766') + pines(35, 360, 14, 60, 120, '#1c1214') + ridge(36, 395, 12, 1, '#140c0e'),
    (.5, .85, .55, '#ffb35c', .5))
# Write: moonlit lake with reflection
svg('moon-lake', [(0, '#1a1438'), (.55, '#4b3a78'), (1, '#8a6fb0')],
    stars(41, 90, 200) + '<circle cx="700" cy="110" r="38" fill="#f6efe0" opacity=".9"/>'
    + ridge(42, 250, 60, 3, '#3a2c5c') + pines(43, 270, 30, 40, 90, '#241a3e')
    + '<rect x="0" y="285" width="1600" height="140" fill="#2a2150"/>'
    + ''.join(f'<rect x="{680 - i*6}" y="{295 + i*12}" width="{40 + i*12}" height="3" fill="#f6efe0" opacity="{.5 - i*.045:.2f}"/>' for i in range(10))
    + ridge(44, 415, 12, 1, '#120d24'),
    (.44, .26, .4, '#d9c8ff', .35))
# Move: sunrise over a mountain pass with a winding trail
svg('sunrise-pass', [(0, '#3b2a4a'), (.4, '#c2564a'), (.75, '#f19a52'), (1, '#f7cf86')],
    '<circle cx="1050" cy="250" r="80" fill="#ffd98f" opacity=".9"/>'
    + ridge(51, 230, 110, 4, '#7a3b44', opacity=.85) + ridge(52, 290, 70, 3, '#56283a')
    + '<path d="M300,420 C520,380 640,360 820,330 S1040,300 1120,282" stroke="#e8b27a" stroke-width="10" fill="none" opacity=".7" stroke-linecap="round"/>'
    + pines(53, 370, 26, 60, 130, '#2e1626') + ridge(54, 400, 14, 1, '#1d0d18'),
    (.66, .6, .5, '#ffbf6b', .6))
print('ok')
