#!/usr/bin/env python3
"""Generate crisp 192x192 and 512x512 PWA PNG icons from an Asta source image.

Usage:
  python3 scripts/build_pwa_icons.py                      # auto-detects pwa/icons/asta-source.*
  python3 scripts/build_pwa_icons.py path/to/asta.jpg     # uses a custom image path
  python3 scripts/build_pwa_icons.py --generate-placeholder
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "pwa" / "icons"
CANDIDATE_NAMES = (
    "asta-source.png",
    "asta-source.jpg",
    "asta-source.jpeg",
    "asta-source.webp",
)


def find_source_image(explicit: str | None) -> Path | None:
    if explicit:
        p = Path(explicit).expanduser().resolve()
        if not p.is_file():
            raise FileNotFoundError(f"Source image not found: {p}")
        return p
    for name in CANDIDATE_NAMES:
        candidate = ICONS_DIR / name
        if candidate.is_file():
            return candidate
    return None


def build_from_source(source_path: Path, maskable_padding: float = 0.0) -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    with Image.open(source_path) as img:
        rgba = img.convert("RGBA")
        for size in (192, 512):
            if maskable_padding > 0:
                inner = max(1, round(size * (1.0 - 2 * maskable_padding)))
                fitted = ImageOps.fit(rgba, (inner, inner), method=Image.Resampling.LANCZOS)
                canvas = Image.new("RGBA", (size, size), (11, 15, 23, 255))
                offset = ((size - inner) // 2, (size - inner) // 2)
                canvas.paste(fitted, offset, fitted)
                out_img = canvas
            else:
                out_img = ImageOps.fit(rgba, (size, size), method=Image.Resampling.LANCZOS)
            out_path = ICONS_DIR / f"asta-{size}.png"
            out_img.save(out_path, format="PNG", optimize=True)
            print(f"Generated {out_path} ({size}x{size})")


def generate_placeholder_icons() -> None:
    """Create dark crimson/cyan Black Clover-inspired placeholder PNGs until asta-source is added."""
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    size = 512
    img = Image.new("RGBA", (size, size), (11, 15, 23, 255))
    draw = ImageDraw.Draw(img)

    # Outer dark border ring
    draw.rounded_rectangle([16, 16, size - 16, size - 16], radius=104, fill=(14, 19, 32, 255), outline=(34, 211, 238, 120), width=6)
    draw.ellipse([54, 54, size - 54, size - 54], outline=(244, 63, 94, 140), width=6)

    # Demon-Slayer sword silhouette
    draw.polygon([(256, 70), (298, 126), (286, 332), (226, 332), (214, 126)], fill=(190, 24, 93, 230), outline=(251, 113, 133, 255))
    draw.rounded_rectangle([176, 328, 336, 352], radius=10, fill=(15, 23, 42, 255), outline=(34, 211, 238, 220), width=4)
    draw.rounded_rectangle([242, 352, 270, 422], radius=8, fill=(30, 41, 59, 255), outline=(251, 113, 133, 200), width=3)
    draw.ellipse([238, 420, 274, 456], fill=(15, 23, 42, 255), outline=(34, 211, 238, 220), width=4)

    # Center badge + LO monogram
    draw.ellipse([204, 154, 308, 258], fill=(11, 15, 23, 240), outline=(34, 211, 238, 230), width=5)
    font = ImageFont.load_default(size=44) if hasattr(ImageFont, "load_default") else ImageFont.load_default()
    bbox = draw.textbbox((0, 0), "LO", font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text((256 - tw / 2, 206 - th / 2 - 4), "LO", fill=(34, 211, 238, 255), font=font)

    for target_size in (192, 512):
        resized = img.resize((target_size, target_size), Image.Resampling.LANCZOS)
        out_path = ICONS_DIR / f"asta-{target_size}.png"
        resized.save(out_path, format="PNG", optimize=True)
        print(f"Generated placeholder {out_path} ({target_size}x{target_size})")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build 192x192 & 512x512 PWA PNG icons.")
    parser.add_argument("source", nargs="?", help="Optional path to source Asta PNG/JPG image.")
    parser.add_argument("--generate-placeholder", action="store_true", help="Generate temporary placeholder PNGs.")
    parser.add_argument("--maskable-padding", type=float, default=0.0, help="Optional padding fraction (e.g. 0.08).")
    args = parser.parse_args()

    if args.generate_placeholder:
        generate_placeholder_icons()
        return 0

    src = find_source_image(args.source)
    if src is None:
        print(
            "No source image found in pwa/icons/asta-source.{png,jpg,jpeg,webp}. "
            "Pass a path or run with --generate-placeholder.",
            file=sys.stderr,
        )
        return 1

    build_from_source(src, maskable_padding=args.maskable_padding)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
