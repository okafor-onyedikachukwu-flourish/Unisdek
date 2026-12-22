"""Makes every Unidesc icon from its shield, drawn after the UNSSN crest (tools/shield.py): green
bands on a white shield with a gold cup in the middle, and the motto on a ribbon for the big
version.

Run from the repo root:  python3 tools/make_icons.py   (needs: rsvg-convert, pip install pillow)
"""
import io
import os
import subprocess
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
import shield  # noqa: E402

WHITE = (255, 255, 255, 255)
CLEAR = (0, 0, 0, 0)


def render(svg: str, height: int) -> Image.Image:
    png = subprocess.run(["rsvg-convert", "-h", str(height), svg], check=True, capture_output=True).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")


def on(svg: str, size: int, frac: float, background=WHITE) -> Image.Image:
    """The drawing, frac of the canvas tall (or wide, if it is wider), centred on a square."""
    im = render(svg, round(size * frac))
    if im.width > size * frac:
        im = render(svg, round(size * frac * im.height / im.width))
    out = Image.new("RGBA", (size, size), background)
    out.alpha_composite(im, ((size - im.width) // 2, (size - im.height) // 2))
    return out


def main():
    shield.main("assets")
    s, motto, mono = "assets/unidesc-shield.svg", "assets/unidesc-shield-motto.svg", "assets/unidesc-shield-mono.svg"
    on(s, 1024, 0.80).convert("RGB").save("assets/icon.png")
    Image.new("RGB", (512, 512), WHITE[:3]).save("assets/android-icon-background.png")
    on(s, 512, 0.48, CLEAR).save("assets/android-icon-foreground.png")  # inside the round safe zone
    on(mono, 432, 0.48, CLEAR).save("assets/android-icon-monochrome.png")
    on(motto, 1024, 0.96, CLEAR).save("assets/splash-icon.png")  # the big version, with the motto
    on(s, 48, 0.96, CLEAR).save("assets/favicon.png")
    on(s, 256, 0.84).convert("RGB").save("assets/mark.png")  # beside the name inside the app
    os.makedirs("public/icons", exist_ok=True)  # the web version (PWA)
    on(s, 192, 0.84).convert("RGB").save("public/icons/icon-192.png")
    on(s, 512, 0.84).convert("RGB").save("public/icons/icon-512.png")
    on(s, 512, 0.60).convert("RGB").save("public/icons/maskable-512.png")  # inside the round safe zone
    on(s, 180, 0.80).convert("RGB").save("public/icons/apple-touch-icon.png")


if __name__ == "__main__":
    main()
