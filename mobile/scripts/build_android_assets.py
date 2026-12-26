#!/usr/bin/env python3
"""Generate crisp Android launcher mipmaps and splash screens from the Asta artwork."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent.parent
RES_DIR = ROOT / "mobile" / "android" / "app" / "src" / "main" / "res"

CANDIDATE_SOURCES = (
    ROOT / "mobile" / "assets" / "asta-source.png",
    ROOT / "Pasted image.png",
    ROOT / "pwa" / "icons" / "asta-512.png",
    ROOT / "pwa" / "icons" / "asta-192.png",
)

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


def find_source() -> Path:
    for p in CANDIDATE_SOURCES:
        if p.is_file():
            return p
    raise FileNotFoundError("No Asta source image found in repo.")


def crisp_fit(rgba: Image.Image, size: int, centering: tuple[float, float] = (0.5, 0.38)) -> Image.Image:
    fitted = ImageOps.fit(rgba, (size, size), method=Image.Resampling.LANCZOS, centering=centering)
    if size >= 180:
        fitted = fitted.filter(ImageFilter.UnsharpMask(radius=1.0, percent=95, threshold=2))
    return fitted


def apply_rounded_mask(img: Image.Image, radius_ratio: float = 0.2) -> Image.Image:
    size = img.size[0]
    radius = max(2, round(size * radius_ratio))
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def make_round(img: Image.Image) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def main() -> None:
    src = find_source()
    with Image.open(src) as raw:
        icon_rgba = raw.convert("RGBA")

        for folder, (legacy_px, fg_px) in MIPMAP_SIZES.items():
            out_dir = RES_DIR / folder
            out_dir.mkdir(parents=True, exist_ok=True)

            legacy_sq = crisp_fit(icon_rgba, legacy_px)
            legacy_rounded = apply_rounded_mask(legacy_sq, radius_ratio=0.18)
            legacy_canvas = Image.new("RGBA", (legacy_px, legacy_px), BG_COLOR)
            legacy_canvas.paste(legacy_rounded, (0, 0), legacy_rounded)
            legacy_canvas.save(out_dir / "ic_launcher.png", format="PNG", optimize=True)
            make_round(legacy_sq).save(out_dir / "ic_launcher_round.png", format="PNG", optimize=True)

            # Adaptive icon foreground: 108dp canvas with safe inner ~68% framing so
            # circular/squircle launcher masks never clip Asta's face, headband, or eyes.
            inner_px = max(1, round(fg_px * 0.68))
            inner = apply_rounded_mask(crisp_fit(icon_rgba, inner_px), radius_ratio=0.18)
            fg_canvas = Image.new("RGBA", (fg_px, fg_px), (0, 0, 0, 0))
            offset = ((fg_px - inner_px) // 2, (fg_px - inner_px) // 2)
            fg_canvas.paste(inner, offset, inner)
            fg_canvas.save(out_dir / "ic_launcher_foreground.png", format="PNG", optimize=True)

        for rel_path, (w, h) in SPLASH_SIZES.items():
            out_path = RES_DIR / rel_path
            out_path.parent.mkdir(parents=True, exist_ok=True)
            canvas = Image.new("RGBA", (w, h), BG_COLOR)
            badge_px = max(96, round(min(w, h) * 0.30))
            badge = apply_rounded_mask(crisp_fit(icon_rgba, badge_px), radius_ratio=0.18)
            canvas.paste(badge, ((w - badge_px) // 2, (h - badge_px) // 2), badge)
            canvas.save(out_path, format="PNG", optimize=True)

    unused_vec = RES_DIR / "drawable-v24" / "ic_launcher_foreground.xml"
    if unused_vec.is_file():
        unused_vec.unlink()

    print(f"Generated Android Asta launcher icons and splash screens from {src.name}")


if __name__ == "__main__":
    main()
