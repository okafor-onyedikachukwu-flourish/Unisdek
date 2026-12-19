"""Makes Unidesc's app icons from the school's crest (University of Nigeria Secondary School,
Nsukka), assets/unssn-crest-source.jpg: the crest on white, sized for each icon.

Run from the repo root:  python3 tools/make_icons.py   (needs: pip install pillow numpy)
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SOURCE = "assets/unssn-crest-source.jpg"
WHITE = (255, 255, 255)


def crest() -> Image.Image:
    """The crest, with the cut-off curve at the top trimmed and the shield closed with a line."""
    im = Image.open(SOURCE).convert("RGB")
    im = im.crop((0, 7, im.width, im.height))
    ImageDraw.Draw(im).line([(15, 1), (148, 1)], fill=(31, 96, 56), width=1)
    return im


def scaled(im: Image.Image, width: int) -> Image.Image:
    h = round(im.height * width / im.width)
    return im.resize((width, h), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))


def on(size: int, frac: float, background=WHITE + (255,)) -> Image.Image:
    out = Image.new("RGBA", (size, size), background)
    c = scaled(crest(), round(size * frac)).convert("RGBA")
    out.alpha_composite(c, ((size - c.width) // 2, (size - c.height) // 2))
    return out


def glyph(size: int, frac: float) -> Image.Image:
    """One-colour version for Android's themed icons: the crest's lines and green bands, in white."""
    c = scaled(crest(), round(size * frac))
    grey = np.asarray(c.convert("L")).astype(np.float32)
    alpha = np.clip((235 - grey) * 2.2, 0, 255).astype(np.uint8)
    g = Image.new("RGBA", c.size, (255, 255, 255, 0))
    g.putalpha(Image.fromarray(alpha))
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.alpha_composite(g, ((size - c.width) // 2, (size - c.height) // 2))
    return out


def main():
    on(1024, 0.82).convert("RGB").save("assets/icon.png")
    Image.new("RGB", (512, 512), WHITE).save("assets/android-icon-background.png")
    on(512, 0.54, (0, 0, 0, 0)).save("assets/android-icon-foreground.png")  # inside the round safe zone
    glyph(432, 0.54).save("assets/android-icon-monochrome.png")
    on(1024, 0.6, (0, 0, 0, 0)).save("assets/splash-icon.png")
    on(48, 0.9).convert("RGB").save("assets/favicon.png")
    # For the app itself (beside the name): the crest on white.
    on(256, 0.86).convert("RGB").save("assets/crest.png")
    # The web version (PWA): browser and home-screen icons.
    import os
    os.makedirs("public/icons", exist_ok=True)
    on(192, 0.86).convert("RGB").save("public/icons/icon-192.png")
    on(512, 0.86).convert("RGB").save("public/icons/icon-512.png")
    on(512, 0.62).convert("RGB").save("public/icons/maskable-512.png")  # inside the round safe zone
    on(180, 0.86).convert("RGB").save("public/icons/apple-touch-icon.png")


if __name__ == "__main__":
    main()
