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
NOSE_LABEL = re.compile(r"\bnoses?\b")
NOSE_PROFILE_LABEL = re.compile(r"\b(?:nasal|nose) (?:bridge|profile)\b")
NOSE_FIELDS = {
    "noseWidth": {
        "narrow": {"narrow", "narrowest", "leptorrhine", "hyperleptorrhine"},
        "medium": {"midwidth", "mesorrhine"},
        "wide": {"wide", "broad", "widest", "platyrrhine", "hyperplatyrrhine"},
    },
    "noseLength": {"short": {"short"}, "medium": {"midlength"}, "long": {"long"}},
    "noseProfile": {
        "straight": {"straight"}, "convex": {"convex", "aquiline"}, "concave": {"concave"},
    },
}
NOSE_WORDS = set().union(*(terms for options in NOSE_FIELDS.values() for terms in options.values()))
NOSE_MODIFIERS = set("""
    exceptionally comparatively predominantly rather relatively mildly slightly
    significantly strongly fairly extremely very usually sometimes often markedly
    somewhat moderately bulbous plump deep assyriform
    pronounced prominent weakly large big small fleshy swollen flattened flat
    depressed hyper high low rooted bridged broad based rounded snub triangular
    round tipped funnel shaped button hooked as well as being that may can be
    are is tend tends to or and rather than frequently occasionally rarely most mostly but
    not particularly too of a an the
""".split())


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


def nose_phrases(sentence, label):
    vocabulary = NOSE_WORDS | NOSE_MODIFIERS
    before = sentence[:label.start()]
    after = sentence[label.end():]
    left = len(before)
    if not before.rstrip().endswith(","):
        for word in reversed(list(WORDS.finditer(before))):
            if word.group() not in vocabulary:
                break
            left = word.start()
    right = 0
    for word in WORDS.finditer(after):
        if word.group() not in vocabulary:
            # A following noun can make the last phrase about another feature,
            # as in "a wide nose, short chin".
            if word.group() not in {"with", "in", "compared", "than", "among"} and not re.search(
                    r"[,)]\s*$", after[right:word.start()]):
                part = re.split(r",|\b(?:and|with)\b", after[:right])
                right -= len(part[-1])
            break
        right = word.end()
    return before[left:], after[:right]


def extract_nose(text):
    text = re.sub(r"\b(lepto|meso|platy)-\s*(?:to\s+)?(?=(?:hyper[- ]*)?(?:lepto|meso|platy)rrhine\b)",
                  r"\1rrhine or ", text)
    text = re.sub(r"\bmedium[- ](?:wide|width)\b", "midwidth", text)
    text = re.sub(r"\b(?:medium[- ]length|moderate length|average length)\b", "midlength", text)
    values = {field: set() for field in NOSE_FIELDS}
    for sentence in re.split(r"[.!?;]", text):
        profiles = list(NOSE_PROFILE_LABEL.finditer(sentence))
        noses = [
            label for label in NOSE_LABEL.finditer(sentence)
            if not any(profile.start() <= label.start() < profile.end() for profile in profiles)
        ]
        for label in noses + profiles:
            left, right = nose_phrases(sentence, label)
            phrase = re.sub(r"\bnot\s+(?:(?:very|especially|particularly|too|so)\s+)?\w+", "",
                            left + " " + right)
            # A long tip, wide bridge or round wing does not describe the overall nose.
            phrase = re.sub(r"\b(?:long|short|wide|broad|narrow)[- ](?:tipped|bridged|backed|based)\b",
                            "", phrase)
            terms = set(WORDS.findall(phrase))
            for field, categories in NOSE_FIELDS.items():
                if label in profiles and field != "noseProfile":
                    continue
                values[field].update(category for category, words in categories.items() if terms & words)
        if not noses and (standalone := re.match(
            r"\W*(?:(?:mildly|strongly|hyper)\W+)*(?:hyper)?(?:lepto|meso|platy)rrhine"
            r"(?:\W+(?:(?:or|to|sometimes|mildly)\W+)*(?:hyper)?(?:lepto|meso|platy)rrhine)*\b",
            sentence,
        )):
            terms = set(WORDS.findall(standalone.group()))
            values["noseWidth"].update(
                category for category, words in NOSE_FIELDS["noseWidth"].items() if terms & words
            )
    return values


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

    traits = {"hairTexture": textures, "eyeColor": eye_colors, "hairColor": hair_colors}
    return {key: sorted(values) for key, values in (traits | extract_nose(text)).items() if values}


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
    for field in ("hairTexture", "eyeColor", "hairColor", *NOSE_FIELDS):
        print(f"{field}: {sum(field in values for values in traits.values())}")


if __name__ == "__main__":
    main()
