#!/usr/bin/env python3
"""Generate crisp Asta / Black Clover Anti-Magic 'LO' crest Android launcher icons & splash screens."""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent.parent
RES_DIR = ROOT / "mobile" / "android" / "app" / "src" / "main" / "res"
PWA_ICONS_DIR = ROOT / "pwa" / "icons"

OBSIDIAN = (11, 13, 18, 255)       # #0B0D12
PURE_BLACK = (0, 0, 0, 255)        # #000000 (OLED)
CRIMSON = (255, 42, 75, 255)       # #FF2A4B
CRIMSON_DEEP = (225, 29, 72, 255)  # #E11D48
STEEL = (203, 213, 225, 255)       # #CBD5E1
STEEL_BRIGHT = (241, 245, 249, 255)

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


def render_lo_crest(size: int, bg: tuple[int, int, int, int] = OBSIDIAN, inner_scale: float = 1.0, transparent_outer: bool = False) -> Image.Image:
    """Render supersampled chiseled Asta-inspired Anti-Magic 'LO' crest."""
    ss = 1024
    canvas = Image.new("RGBA", (ss, ss), (0, 0, 0, 0) if transparent_outer else bg)
    draw = ImageDraw.Draw(canvas)

    def pt(x: float, y: float) -> tuple[float, float]:
        cx = ss * 0.5
        cy = ss * 0.5
        return (cx + (x - 512.0) * inner_scale, cy + (y - 512.0) * inner_scale)

    def poly(coords: list[tuple[float, float]], fill=None, outline=None, width: int = 1):
        scaled = [pt(x, y) for (x, y) in coords]
        if fill is not None:
            draw.polygon(scaled, fill=fill)
        if outline is not None:
            draw.line(scaled + [scaled[0]], fill=outline, width=max(1, round(width * inner_scale)))

    # Outer angular grimoire shield
    shield_outer = [(512, 86), (866, 232), (836, 650), (512, 938), (188, 650), (158, 232)]
    shield_inner = [(512, 124), (826, 256), (798, 632), (512, 892), (226, 632), (198, 256)]

    # Subtle crimson aura behind shield
    glow = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.polygon([pt(x, y) for (x, y) in shield_outer], fill=(255, 42, 75, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=round(28 * inner_scale)))
    canvas = Image.alpha_composite(canvas, glow)
    draw = ImageDraw.Draw(canvas)

    poly(shield_outer, fill=CRIMSON_DEEP)
    poly(shield_inner, fill=OBSIDIAN)

    # Diagonal Anti-Magic crimson slash alpha-composited & clipped strictly inside shield
    slash_layer = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    ImageDraw.Draw(slash_layer).polygon([pt(x, y) for (x, y) in [(746, 178), (822, 224), (294, 836), (222, 796)]], fill=(255, 42, 75, 48))
    shield_mask = Image.new("L", (ss, ss), 0)
    ImageDraw.Draw(shield_mask).polygon([pt(x, y) for (x, y) in shield_inner], fill=255)
    clipped_slash = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    clipped_slash.paste(slash_layer, (0, 0), shield_mask)
    canvas = Image.alpha_composite(canvas, clipped_slash)
    draw = ImageDraw.Draw(canvas)

    # Top crimson grimoire star-notch
    top_notch = [(512, 142), (558, 214), (512, 198), (466, 214)]
    poly(top_notch, fill=CRIMSON)

    # Chiseled 'L' glyph (left, metallic steel silver)
    l_glyph = [
        (276, 336),
        (372, 336),
        (372, 584),
        (488, 584),
        (466, 672),
        (276, 672),
    ]
    poly(l_glyph, fill=STEEL)
    # Bevel highlight edge on L
    l_hi = [(276, 336), (372, 336), (350, 366), (306, 366), (306, 646), (276, 672)]
    poly(l_hi, fill=STEEL_BRIGHT)

    # Chiseled angular 'O' glyph (right, metallic steel silver with diagonal anti-magic notch)
    o_outer = [
        (556, 336),
        (736, 336),
        (766, 384),
        (766, 624),
        (722, 672),
        (542, 672),
        (506, 624),
        (506, 384),
    ]
    o_inner = [
        (594, 412),
        (686, 412),
        (686, 594),
        (594, 594),
    ]
    poly(o_outer, fill=STEEL)
    poly(o_inner, fill=OBSIDIAN)

    # Sharp crimson anti-magic slash cutting cleanly across the O glyph
    o_slash = [(746, 314), (792, 344), (528, 696), (484, 668)]
    poly(o_slash, fill=CRIMSON)

    # Crisp crimson blade-accent bar at bottom
    bottom_blade = [(354, 738), (670, 738), (636, 772), (388, 772)]
    poly(bottom_blade, fill=CRIMSON)

    return canvas.resize((size, size), resample=Image.Resampling.LANCZOS)


def apply_rounded_mask(img: Image.Image, radius_ratio: float = 0.22) -> Image.Image:
    size = img.size[0]
    radius = max(2, round(size * radius_ratio))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def make_round(img: Image.Image) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def main() -> None:
    master_bg = render_lo_crest(1024, bg=OBSIDIAN, inner_scale=0.92, transparent_outer=False)
    master_fg = render_lo_crest(1024, bg=OBSIDIAN, inner_scale=0.72, transparent_outer=True)

    for folder, (legacy_px, fg_px) in MIPMAP_SIZES.items():
        out_dir = RES_DIR / folder
        out_dir.mkdir(parents=True, exist_ok=True)

        legacy = apply_rounded_mask(master_bg.resize((legacy_px, legacy_px), Image.Resampling.LANCZOS), 0.2)
        legacy.save(out_dir / "ic_launcher.png", format="PNG", optimize=True)
        make_round(master_bg.resize((legacy_px, legacy_px), Image.Resampling.LANCZOS)).save(
            out_dir / "ic_launcher_round.png", format="PNG", optimize=True
        )
        fg = master_fg.resize((fg_px, fg_px), Image.Resampling.LANCZOS)
        fg.save(out_dir / "ic_launcher_foreground.png", format="PNG", optimize=True)

    for rel_path, (w, h) in SPLASH_SIZES.items():
        out_path = RES_DIR / rel_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        canvas = Image.new("RGBA", (w, h), PURE_BLACK)
        badge_px = max(108, round(min(w, h) * 0.34))
        badge = master_fg.resize((badge_px, badge_px), Image.Resampling.LANCZOS)
        canvas.paste(badge, ((w - badge_px) // 2, (h - badge_px) // 2), badge)
        canvas.save(out_path, format="PNG", optimize=True)

    # Also update PWA/web icons so login/favicon/assets match the new LO crest
    PWA_ICONS_DIR.mkdir(parents=True, exist_ok=True)
    master_bg.resize((512, 512), Image.Resampling.LANCZOS).save(PWA_ICONS_DIR / "asta-512.png", format="PNG", optimize=True)
    master_bg.resize((192, 192), Image.Resampling.LANCZOS).save(PWA_ICONS_DIR / "asta-192.png", format="PNG", optimize=True)

    print("Generated Asta Anti-Magic LO crest adaptive icons, splash screens, and PWA icons.")


if __name__ == "__main__":
    main()
