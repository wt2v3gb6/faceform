"""Build traits.json from the Human Phenotypes mirror and references.json."""

import argparse
import concurrent.futures
import json
import re
import urllib.request
from html import unescape
from pathlib import Path
from xml.etree import ElementTree

SOURCE = "https://phenotypes.net"
ROOT = Path(__file__).resolve().parents[1]
TEXTURES = {
    "straight": {"straight", "strait"},
    "wavy": {"wavy"},
    "curly": {"curly", "ringlet"},
    "coily": {"coily", "kinky", "peppercorn"},
}
EYE_COLORS = {
    "brown": {"brown", "dark"},
    "hazel": {"hazel"},
    "green": {"green", "greenish", "light"},
    "blue": {"blue", "light"},
    "gray": {"gray", "grey", "light"},
}
QUALIFIERS = set("""
and or to with often sometimes usually rarely sporadically mostly commonly
occasionally even especially rather slightly very more less medium dark light
lighter fairer coarse tight plentiful abundant dirty ash golden white yellowish
reddish water brilliant in rare few cases but not always typically predominately
predominantly can be may is are varies ranges that from mixed
""".split())
HAIR_COLORS = set("blonde blond black brown blackish red reddish".split())
EYES = set().union(*EYE_COLORS.values())
HAIR = set().union(*TEXTURES.values(), HAIR_COLORS)
WORDS = re.compile(r"[a-z]+")
HAIR_LABEL = re.compile(r"\bhair\b")
EYE_LABEL = re.compile(r"\beyes?\b")


def fetch(url):
    request = urllib.request.Request(
        url, headers={"User-Agent": "Faceform source data research; physical trait categories"}
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read().decode("utf-8")


def descriptions(keys, cache):
    sitemap = ElementTree.fromstring(fetch(SOURCE + "/sitemap.xml"))
    routes = {}
    for location in sitemap.findall(".//{*}loc"):
        match = re.fullmatch(re.escape(SOURCE) + r"/(p|basic)/([^/]+)", location.text)
        if match:
            section, name = match.groups()
            routes[("basic/" if section == "basic" else "") + name.lower()] = location.text
    if missing := keys - routes.keys():
        raise ValueError(f"No source page for {sorted(missing)}")

    def get_section(key):
        path = cache / (key.replace("/", "_") + ".json") if cache else None
        if path and path.is_file():
            url, text = json.loads(path.read_text(encoding="utf-8"))
            if url == routes[key] and text:
                return key, text
        title = "Description" if key.startswith("basic/") else "Physical traits"
        anchor = re.search(
            r'<h3\b[^>]*>' + title + r'</h3>\s*.*?<div class="reading">(.*?)</div>',
            fetch(routes[key]),
            re.S,
        )
        if anchor is None:
            raise ValueError(f"No {title} section at {routes[key]}")
        text = unescape(re.sub(r"<[^>]*>", "", anchor.group(1)))
        if path:
            path.write_text(json.dumps([routes[key], text]), encoding="utf-8")
        return key, text

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        return dict(pool.map(get_section, sorted(keys)))


def nearby_terms(sentence, label, vocabulary):
    """Keep adjacent trait phrases, stopping before a subsequent list item."""
    allowed = vocabulary | QUALIFIERS
    before = sentence[:label.start()]
    after = sentence[label.end():].split(",", 1)[0]
    if re.match(r"\s+(?:and|or|with)\b", after):
        after = ""
    left = len(before)
    for word in reversed(list(WORDS.finditer(before))):
        if word.group() not in allowed:
            break
        left = word.start()
    right = 0
    for word in WORDS.finditer(after):
        if word.group() not in allowed - {"with"}:
            break
        right = word.end()
    return before[left:], after[:right]


def extract(text):
    text = re.sub(r"\bred[- ]?haired\b", "red hair", text.casefold())
    text = re.sub(r"\b(dark|light|blue|brown|green|gray|grey|hazel)[- ]eyed\b", r"\1 eyes", text)
    # A description after the word "skin" can otherwise bleed into subsequent hair colors.
    text = re.sub(r"\bskin\s+(?!(?:with|and)\b)[^,.!?;]*,", "skin,", text)
    textures, hair_colors, eye_colors = set(), set(), set()
    for sentence in re.split(r"[.!?;]", text):
        for label in HAIR_LABEL.finditer(sentence):
            prefix = sentence[:label.start()]
            suffix = sentence[label.end():]
            if re.search(r"\b(?:body|facial|beard)\s+$", prefix) or re.match(r"\s+(?:growth|line)\b", suffix):
                continue
            left, right = nearby_terms(sentence, label, HAIR)
            description = left + " " + right
            terms = set(WORDS.findall(description))
            textures.update(color for color, variants in TEXTURES.items() if terms & variants)
            if re.search(r"\bstraight to (?:tight[- ]?)?curly\b", description):
                textures.add("wavy")
            # A color stated solely as a rare exception is insufficient to score the profile.
            if not (set(WORDS.findall(left)) & HAIR_COLORS) and "in rare cases" in right:
                continue
            if terms & {"black", "blackish"}:
                hair_colors.add("black")
            if "brown" in terms:
                hair_colors.add("brown")
            if terms & {"blonde", "blond"}:
                hair_colors.add("blond")
            if re.search(r"\b(?:red|reddish)\b(?![- ](?:brown|blond))", description):
                hair_colors.add("red")
            if "dark" in terms and not terms & HAIR_COLORS:
                hair_colors.update(("black", "brown"))
            if re.search(r"\b(?:blond|blonde)\s+to\s+black\b", description):
                hair_colors.add("brown")
        for label in EYE_LABEL.finditer(sentence):
            left, right = nearby_terms(sentence, label, EYES)
            if re.match(r"\s+(?:apertures|fold|features|lids?)\b", sentence[label.end():]):
                continue
            terms = set(WORDS.findall(left + " " + right))
            eye_colors.update(color for color, variants in EYE_COLORS.items() if terms & variants)

    return {key: sorted(values) for key, values in (
        ("hairTexture", textures), ("eyeColor", eye_colors), ("hairColor", hair_colors)
    ) if values}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="Optional directory outside the site for downloaded source excerpts")
    args = parser.parse_args()
    if args.cache:
        args.cache.mkdir(parents=True, exist_ok=True)
    references = json.loads((ROOT / "references.json").read_text(encoding="utf-8-sig"))
    keys = {path[:-5] for _, path, _ in references}
    sections = descriptions(keys, args.cache)
    traits = {key: values for key, text in sections.items() if (values := extract(text))}
    # Keep one profile per line so data edits are easy to review.
    output = ",\n".join(f"  {json.dumps(key)}: {json.dumps(values)}" for key, values in traits.items())
    (ROOT / "traits.json").write_text("{\n" + output + "\n}\n", encoding="utf-8")
    print(f"{len(traits)} of {len(keys)} references have a usable description")
    for field in ("hairTexture", "eyeColor", "hairColor"):
        print(f"{field}: {sum(field in values for values in traits.values())}")


if __name__ == "__main__":
    main()
