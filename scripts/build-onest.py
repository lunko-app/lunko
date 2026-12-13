"""Static Onest fonts for the app from the variable web font (SIL Open Font License 1.1).

Android loads one file per weight, so the variable font is cut into the four weights the
interface uses (500, 600, 700, 800) and the Latin and Cyrillic subsets are merged back into one
file per weight.

    python scripts/build-onest.py <folder with onest-*-wght-normal.woff2> assets/fonts

Needs fontTools with brotli. The output is committed; run again only to update the font.
"""

import sys
import tempfile
from pathlib import Path

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SUBSETS = ["latin", "latin-ext", "cyrillic", "cyrillic-ext", "vietnamese"]
WEIGHTS = {400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold"}


def rename(font: TTFont, style: str) -> None:
    family = "Onest"
    full = f"{family} {style}"
    postscript = f"{family}-{style}"
    names = font["name"]
    # Drop the variable font's own style records and write the static ones.
    names.names = [record for record in names.names if record.nameID not in (1, 2, 3, 4, 6, 16, 17, 25)]
    for name_id, value in (
        (1, full),
        (2, "Regular"),
        (3, postscript),
        (4, full),
        (6, postscript),
        (16, family),
        (17, style),
    ):
        names.setName(value, name_id, 3, 1, 0x409)


def build(source: Path, target: Path) -> None:
    target.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as scratch:
        for weight, style in WEIGHTS.items():
            parts = []
            for subset in SUBSETS:
                font = TTFont(source / f"onest-{subset}-wght-normal.woff2")
                static = instantiateVariableFont(font, {"wght": weight})
                static.flavor = None
                part = Path(scratch) / f"{subset}-{weight}.ttf"
                static.save(part)
                parts.append(str(part))
            merged = Merger().merge(parts)
            rename(merged, style)
            merged["OS/2"].usWeightClass = weight
            out = target / f"Onest-{style}.ttf"
            merged.save(out)
            features = sorted({record.FeatureTag for record in merged["GSUB"].table.FeatureList.FeatureRecord})
            glyphs = len(merged.getGlyphOrder())
            print(f"{out.name}: {glyphs} glyphs, GSUB features {' '.join(features)}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    build(Path(sys.argv[1]), Path(sys.argv[2]))
