#!/usr/bin/env python3
"""Generate Android launcher mipmaps and splash screens from pwa/icons/asta-512.png."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent.parent
RES_DIR = ROOT / "mobile" / "android" / "app" / "src" / "main" / "res"
SRC_ICON = ROOT / "pwa" / "icons" / "asta-512.png"
if not SRC_ICON.is_file():
    SRC_ICON = ROOT / "pwa" / "icons" / "asta-192.png"

BG_COLOR = (11, 15, 23, 255)

MIPMAP_SIZES = {
    "mipmap-mdpi": (48, 108),
    "mipmap-hdpi": (72, 162),
    "mipmap-xhdpi": (96, 216),
    "mipmap-xxhdpi": (144, 324),
    "mipmap-xxxhdpi": (192, 432),
}

SPLASH_SIZES = {
    "drawable/splash.png": (480, 480),
    "drawable-port-mdpi/splash.png": (320, 480),
    "drawable-port-hdpi/splash.png": (480, 800),
    "drawable-port-xhdpi/splash.png": (720, 1280),
    "drawable-port-xxhdpi/splash.png": (960, 1600),
    "drawable-port-xxxhdpi/splash.png": (1280, 1920),
    "drawable-land-mdpi/splash.png": (480, 320),
    "drawable-land-hdpi/splash.png": (800, 480),
    "drawable-land-xhdpi/splash.png": (1280, 720),
    "drawable-land-xxhdpi/splash.png": (1600, 960),
    "drawable-land-xxxhdpi/splash.png": (1920, 1280),
}


def make_round(img: Image.Image) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, size, size), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def main() -> None:
    if not SRC_ICON.is_file():
        raise FileNotFoundError(f"Missing Asta source icon at {SRC_ICON}")

    with Image.open(SRC_ICON) as raw:
        icon_rgba = raw.convert("RGBA")

        for folder, (legacy_px, fg_px) in MIPMAP_SIZES.items():
            out_dir = RES_DIR / folder
            out_dir.mkdir(parents=True, exist_ok=True)

            legacy = ImageOps.fit(icon_rgba, (legacy_px, legacy_px), method=Image.Resampling.LANCZOS)
            legacy.save(out_dir / "ic_launcher.png", format="PNG", optimize=True)
            make_round(legacy).save(out_dir / "ic_launcher_round.png", format="PNG", optimize=True)

            # Adaptive foreground has 108dp canvas with safe 66dp center zone (~61%)
            inner_px = max(1, round(fg_px * 0.64))
            inner = ImageOps.fit(icon_rgba, (inner_px, inner_px), method=Image.Resampling.LANCZOS)
            fg_canvas = Image.new("RGBA", (fg_px, fg_px), (0, 0, 0, 0))
            offset = ((fg_px - inner_px) // 2, (fg_px - inner_px) // 2)
            fg_canvas.paste(inner, offset, inner)
            fg_canvas.save(out_dir / "ic_launcher_foreground.png", format="PNG", optimize=True)

        for rel_path, (w, h) in SPLASH_SIZES.items():
            out_path = RES_DIR / rel_path
            out_path.parent.mkdir(parents=True, exist_ok=True)
            canvas = Image.new("RGBA", (w, h), BG_COLOR)
            badge_px = max(96, round(min(w, h) * 0.32))
            badge = ImageOps.fit(icon_rgba, (badge_px, badge_px), method=Image.Resampling.LANCZOS)
            canvas.paste(badge, ((w - badge_px) // 2, (h - badge_px) // 2), badge)
            canvas.save(out_path, format="PNG", optimize=True)

    print(f"Generated Android Asta launcher icons and splash screens from {SRC_ICON.name}")


if __name__ == "__main__":
    main()
