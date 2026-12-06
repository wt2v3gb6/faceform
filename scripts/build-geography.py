"""Sample approximate distribution coordinates from the atlas maps (requires Pillow)."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
import math
from pathlib import Path
from urllib.request import Request, urlopen

from PIL import Image, ImageChops


ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://phenotypes.net/assets/"
GRID = 5


def open_map(key, cache):
    file = cache / f"{key.replace('/', '_')}.gif"
    if not file.exists():
        request = Request(SOURCE + key + ".gif", headers={"User-Agent": "Faceform atlas data generator"})
        with urlopen(request, timeout=20) as response:
            file.write_bytes(response.read())
    return Image.open(BytesIO(file.read_bytes())).convert("RGB")


def sample_map(image):
    # The atlas GIFs draw a centered Mollweide world inside their background.
    bounds = ImageChops.difference(image, Image.new("RGB", image.size, image.getpixel((0, 0)))).getbbox()
    if not bounds:
        return []
    left, top, right, bottom = bounds
    half_width = (right - left) / 2
    half_height = (bottom - top) / 2
    if not 1.95 < half_width / half_height < 2.05:
        raise ValueError(f"Unexpected atlas projection {bounds}")

    center_x = left + half_width
    center_y = top + half_height
    pixels = image.load()
    cells = set()
    for y in range(top, bottom):
        theta = math.asin((center_y - y - 0.5) / half_height)
        lat = math.degrees(math.asin((2 * theta + math.sin(2 * theta)) / math.pi))
        longitude_scale = 180 / (half_width * math.cos(theta))
        for x in range(left, right):
            red, green, blue = pixels[x, y]
            if red == green and blue == 0 and red >= 63:
                lon = (x + 0.5 - center_x) * longitude_scale
                if abs(lon) <= 180:
                    cells.add((round(lon / GRID) * GRID, round(lat / GRID) * GRID))
    return sorted(cells)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="Cache directory outside the site for source maps")
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    references = json.loads((ROOT / "references.json").read_text(encoding="utf-8-sig"))
    keys = sorted({file[:-5] for _, file, _ in references})

    def measure(key):
        try:
            return key, sample_map(open_map(key, args.cache))
        except (OSError, ValueError) as error:
            print(f"{key}: {error}")
            return key, []

    with ThreadPoolExecutor(max_workers=12) as pool:
        measured = dict(pool.map(measure, keys))
    index = {key: cells for key, cells in measured.items() if cells}
    print(f"Mapped {len(index)} of {len(keys)} references")
    print("Unmapped:", ", ".join(sorted(set(keys) - index.keys())) or "none")
    lines = [f"  {json.dumps(key)}: {json.dumps(value, separators=(',', ':'))}" for key, value in index.items()]
    (ROOT / "geography.json").write_text("{\n" + ",\n".join(lines) + "\n}\n", encoding="utf-8")


if __name__ == "__main__":
    main()
