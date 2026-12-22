"""Draws Unidesc's shield icon, after the UNSSN crest: green bands on a white shield, a gold
lidded cup on a plinth in the middle, and the motto on a ribbon for the big versions."""
import sys

GREEN, DARK, GOLD, GOLD_EDGE, WHITE = "#0B6B3A", "#074D29", "#D4A017", "#7A5900", "#FFFFFF"

# The shield's outline in an 800-wide box: a top edge that dips in the middle, straight sides,
# and a point at the bottom.
SHIELD = ("M70 70 C250 44 330 104 400 104 C470 104 550 44 730 70 L730 470 "
          "C730 650 580 770 400 846 C220 770 70 650 70 470 Z")
INNER = ("M104 104 C262 84 334 136 400 136 C466 136 538 84 696 104 L696 468 "
         "C696 630 560 736 400 806 C240 736 104 630 104 468 Z")


def emblem(fill, edge, hole, edge_w=9):
    """The cup, after the one in the crest: a knob, a lid sitting on the bowl, two ring handles,
    a leaf on each side under the bowl, a stem with a knot, a foot, and a stepped plinth with an
    opening. Drawn twice, a dark edge and then the gold, so it stays clear at small sizes."""
    shapes = [
        '<circle cx="0" cy="14" r="15"/><rect x="-7" y="22" width="14" height="14"/>',   # knob
        '<path d="M-62 80 C-58 46 -32 32 0 32 C32 32 58 46 62 80 Z"/>',                  # lid
        '<rect x="-72" y="74" width="144" height="14" rx="6"/>',                          # lid's lip
        '<path d="M-114 96 H114 C112 172 66 208 0 210 C-66 208 -112 172 -114 96 Z"/>',   # bowl
        '<path d="M-8 214 C-64 222 -104 244 -134 278 C-98 274 -60 266 -8 254 Z"/>',    # left leaf
        '<path d="M8 214 C64 222 104 244 134 278 C98 274 60 266 8 254 Z"/>',           # right leaf
        '<rect x="-18" y="200" width="36" height="74"/>',                                 # stem
        '<path d="M-46 198 H46 L34 240 H-34 Z"/>',                                       # neck under the bowl
        '<ellipse cx="0" cy="232" rx="38" ry="18"/>',                                     # knot
        '<path d="M-58 268 H58 C64 284 78 294 94 300 H-94 C-78 294 -64 284 -58 268 Z"/>',# foot
        '<rect x="-86" y="298" width="172" height="18" rx="4"/>',                         # plinth step
        '<rect x="-108" y="314" width="216" height="106" rx="8"/>',                       # plinth
    ]
    handles = ('<path d="M-110 108 C-178 98 -184 190 -96 178"/>'
               '<path d="M110 108 C178 98 184 190 96 178"/>')
    holes = '<rect x="-62" y="342" width="124" height="54" rx="6"/>'                     # plinth opening
    body = "".join(shapes)
    return (f'<g fill="{edge}" stroke="{edge}" stroke-width="{edge_w*2}" stroke-linejoin="round">{body}</g>'
            f'<g fill="none" stroke="{edge}" stroke-width="{26+edge_w*2}" stroke-linecap="round">{handles}</g>'
            f'<g fill="{fill}">{body}</g>'
            f'<g fill="none" stroke="{fill}" stroke-width="26" stroke-linecap="round">{handles}</g>'
            f'<path d="M-72 90 H72" stroke="{edge}" stroke-width="{max(edge_w,6)}"/>'           # where the lid sits
            f'<g fill="{hole}" stroke="{edge}" stroke-width="{edge_w}">{holes}</g>')


def shield_body():
    return (f'<path d="{SHIELD}" fill="{WHITE}" stroke="{GREEN}" stroke-width="16"/>'
            f'<clipPath id="in"><path d="{INNER}"/></clipPath>'
            f'<g clip-path="url(#in)">'
            f'<rect x="0" y="0" width="800" height="262" fill="{GREEN}"/>'
            f'<rect x="0" y="640" width="800" height="110" fill="{GREEN}"/>'
            f'</g>'
            f'<path d="{INNER}" fill="none" stroke="{GREEN}" stroke-width="10"/>'
            f'<g transform="translate(400 286) scale(0.82)">{emblem(GOLD, GOLD_EDGE, WHITE)}</g>')


def shield_svg(pad=0):
    box = f"{40-pad} {30-pad} {720+2*pad} {836+2*pad}"
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}">{shield_body()}</svg>'


MOTTO = "EXCELLENCE THROUGH HONEST LABOUR"
# Letter widths of Crimson Text Bold at 44 px, measured once with Pillow's ImageFont.getlength.
WIDTHS = {' ': 9.0, 'A': 30.9, 'B': 26.0, 'C': 27.4, 'E': 25.7, 'G': 30.3, 'H': 31.2, 'L': 25.7, 'N': 33.4, 'O': 30.2, 'R': 29.3, 'S': 20.8, 'T': 28.6, 'U': 31.5, 'X': 33.0}


def _bez(p0, p1, p2, p3, n=400):
    pts = []
    for i in range(n + 1):
        u = i / n
        a, b, c, d = (1-u)**3, 3*(1-u)**2*u, 3*(1-u)*u**2, u**3
        pts.append((a*p0[0]+b*p1[0]+c*p2[0]+d*p3[0], a*p0[1]+b*p1[1]+c*p2[1]+d*p3[1]))
    return pts


def motto_text(size=40, spacing=1.2, drop=14):
    import math
    pts = _bez((30, 608), (80, 765), (230, 912), (400, 930)) + _bez((400, 930), (570, 912), (720, 765), (770, 608))[1:]
    acc = [0.0]
    for a, b in zip(pts, pts[1:]):
        acc.append(acc[-1] + math.dist(a, b))
    def at(s):
        for i in range(1, len(acc)):
            if acc[i] >= s:
                a, b = pts[i-1], pts[i]
                f = (s - acc[i-1]) / max(acc[i] - acc[i-1], 1e-9)
                ang = math.degrees(math.atan2(b[1]-a[1], b[0]-a[0]))
                return a[0] + (b[0]-a[0])*f, a[1] + (b[1]-a[1])*f, ang
        return pts[-1][0], pts[-1][1], 0.0
    adv = [WIDTHS.get(ch, 22) * size / 44 + spacing for ch in MOTTO]
    s = (acc[-1] - sum(adv)) / 2
    out = []
    for ch, w in zip(MOTTO, adv):
        if ch != " ":
            x, y, ang = at(s + w/2)
            # Upside down along the bottom of a smile curve: read left to right, letters upright.
            out.append(f'<text transform="translate({x:.1f} {y:.1f}) rotate({ang:.1f})" y="{drop}" text-anchor="middle">{ch}</text>')
        s += w
    return (f'<g font-family="\'Crimson Text\', Georgia, serif" font-weight="700" font-size="{size}" '
            f'fill="{GREEN}">' + "".join(out) + '</g>')


def motto_svg():
    # A ribbon that wraps under the shield and turns up on each side, with forked ends.
    ribbon = ("M10 560 C60 720 220 880 400 896 C580 880 740 720 790 560 "
              "L790 640 C740 790 580 948 400 966 C220 948 60 790 10 640 Z")
    tails = ('<path d="M10 560 L-40 548 L-14 600 L-40 652 L10 640 Z"/>'
             '<path d="M790 560 L840 548 L814 600 L840 652 L790 640 Z"/>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-60 20 920 970">'
            f'<g fill="{WHITE}" stroke="{GREEN}" stroke-width="10" stroke-linejoin="round">{tails}</g>'
            f'{shield_body()}'
            f'<path d="{ribbon}" fill="{WHITE}" stroke="{GREEN}" stroke-width="10" stroke-linejoin="round"/>'
            f'{motto_text()}</svg>')


def mono_svg():
    """One colour, for Android's themed icons: the shield in white with the bands and the cup
    cut out of it."""
    cut = ('<rect x="0" y="0" width="800" height="262" fill="black" clip-path="url(#in)"/>'
           '<rect x="0" y="640" width="800" height="110" fill="black" clip-path="url(#in)"/>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="40 30 720 836">'
            f'<defs><clipPath id="in"><path d="{INNER}"/></clipPath>'
            f'<mask id="k"><path d="{SHIELD}" fill="white"/>'
            f'<path d="{INNER}" fill="none" stroke="black" stroke-width="18"/>{cut}'
            f'<g transform="translate(400 286) scale(0.82)">{emblem("black", "black", "white", 0)}</g>'
            f'<rect x="0" y="0" width="800" height="262" fill="white" clip-path="url(#in)" opacity="0"/>'
            f'</mask></defs><rect x="0" y="0" width="800" height="900" fill="white" mask="url(#k)"/></svg>')


def main(out: str):
    """Writes the three drawings into the folder out."""
    open(f"{out}/unidesc-shield.svg", "w").write(shield_svg())
    open(f"{out}/unidesc-shield-motto.svg", "w").write(motto_svg())
    open(f"{out}/unidesc-shield-mono.svg", "w").write(mono_svg())


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "assets")
