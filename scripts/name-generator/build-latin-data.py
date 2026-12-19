#!/usr/bin/env python3
"""Build offline Latin-script and Slavic Cyrillic settlement models from GeoNames."""
from __future__ import annotations

import argparse
import json
import hashlib
import math
import random
import re
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

parser = argparse.ArgumentParser(description="Build the OFMP place-name data in the selected project directory.")
parser.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parents[1] / "outputs" / "name")
ROOT = parser.parse_args().project_root.resolve()
SOURCE_DIR = ROOT / "data" / "source" / "latin"
DATA_DIR = ROOT / "data"
SNAPSHOT = "2026-09-26"

# Keep submodels country-specific. One batch uses a single source country, so
# e.g. Polish orthography cannot mix with Croatian morphology halfway through.
STYLE_MODELS = {
    "english": {"US": "United States", "GB": "United Kingdom", "IE": "Ireland", "AU": "Australia", "NZ": "New Zealand"},
    "french": {"FR": "France"},
    "spanish-portuguese": {
        "ES": "Spain", "MX": "Mexico", "AR": "Argentina", "CL": "Chile", "CO": "Colombia",
        "PE": "Peru", "BO": "Bolivia", "EC": "Ecuador", "PY": "Paraguay", "UY": "Uruguay",
        "VE": "Venezuela", "CR": "Costa Rica", "PA": "Panama", "GT": "Guatemala",
        "HN": "Honduras", "SV": "El Salvador", "NI": "Nicaragua", "DO": "Dominican Republic",
        "CU": "Cuba", "PT": "Portugal", "BR": "Brazil",
    },
    "italian": {"IT": "Italy"},
    "germanic-nordic": {"DE": "Germany", "AT": "Austria", "NL": "Netherlands", "DK": "Denmark", "SE": "Sweden", "NO": "Norway", "IS": "Iceland"},
}
CYRILLIC_MODELS = {
    "RU-ru": {"country": "RU", "language": "ru", "label": "Russia · Russian"},
    "UA-uk": {"country": "UA", "language": "uk", "label": "Ukraine · Ukrainian"},
    "BY-be": {"country": "BY", "language": "be", "label": "Belarus · Belarusian"},
    "BY-ru": {"country": "BY", "language": "ru", "label": "Belarus · Russian"},
    "BG-bg": {"country": "BG", "language": "bg", "label": "Bulgaria · Bulgarian"},
    "RS-sr": {"country": "RS", "language": "sr", "label": "Serbia · Serbian"},
    "MK-mk": {"country": "MK", "language": "mk", "label": "North Macedonia · Macedonian"},
}
SETTLEMENT_CODES = {
    "PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5", "PPLC", "PPLF", "PPLG", "PPLL", "PPLR", "PPLS",
}
BRACKETS = re.compile(r"\([^)]*\)|（[^）]*）|\[[^\]]*\]|［[^］]*］|【[^】]*】|\{[^}]*\}")
QA_ROWS = 100
# Keep each offline style file small enough to ship with a desktop app. Sampling
# happens inside each source-country model, so language families remain separate.
MAX_RECORDS_PER_STYLE = 20_000
MAX_RECORDS_PER_COUNTRY = 8_000
MAX_STYLE_BYTES = 3 * 1024 * 1024


def latin_only(name: str) -> bool:
    return bool(name) and all(
        (unicodedata.category(char).startswith("L") and "LATIN" in unicodedata.name(char, ""))
        or char in " '-’.-"
        for char in name
    )


def cyrillic_only(name: str) -> bool:
    return bool(name) and all(
        (unicodedata.category(char).startswith("L") and "CYRILLIC" in unicodedata.name(char, ""))
        or char in " '-’.-"
        for char in name
    )


def clean_name(value: str, min_length: int = 3, script: str = "latin") -> str | None:
    value = unicodedata.normalize("NFC", unicodedata.normalize("NFKC", value)).strip()
    value = BRACKETS.sub("", value)
    value = value.replace("‘", "'").replace("’", "'")
    value = re.sub(r"[‐‑‒–—−]", "-", value)
    value = re.sub(r"\s+", " ", value)
    value = re.sub(r"\s*([ '-])\s*", r"\1", value)
    value = value.strip(" -'")
    script_check = cyrillic_only if script == "cyrillic" else latin_only
    if not (min_length <= len(value) <= 70) or not script_check(value):
        return None
    if re.search(r"(?:[-'.]{2,}|(?:^| )[-'.]|[-'.](?:$| ))", value):
        return None
    if not any(unicodedata.category(char).startswith("L") for char in value):
        return None
    return value


def all_country_rows():
    path = SOURCE_DIR / "allCountries.zip"
    if not path.exists():
        raise SystemExit("Missing GeoNames global settlement archive: data/source/latin/allCountries.zip\n"
                         "Download https://download.geonames.org/export/dump/allCountries.zip")
    with zipfile.ZipFile(path) as archive:
        if "allCountries.txt" not in archive.namelist():
            raise ValueError(f"{path.name} does not contain allCountries.txt")
        with archive.open("allCountries.txt") as stream:
            for line_number, raw in enumerate(stream, 1):
                fields = raw.decode("utf-8").rstrip("\r\n").split("\t")
                if len(fields) != 19:
                    raise ValueError(f"allCountries.txt line {line_number}: expected 19 fields, got {len(fields)}")
                # Strict field isolation: ID/country/feature fields are only
                # used for association and filtering. Column 2 alone is name.
                yield line_number, fields


def sample_records(country: str, grouped_names: dict[str, set[tuple[str, str]]], limit: int):
    """Select a reproducible, frequency-aware subset without replacement.

    Exponential-race keys with sqrt(frequency) preserve common forms while
    preventing a few duplicated labels from taking over the small model.
    Frequencies remain the count of distinct GeoNames place IDs.
    """
    ranked = []
    for name_key, entries in grouped_names.items():
        variants = sorted({name for _, name in entries}, key=lambda text: (text.casefold(), text))
        display_name = variants[0]
        frequency = len({place_id for place_id, _ in entries})
        digest = hashlib.blake2b(f"{country}\0{name_key}".encode("utf-8"), digest_size=8).digest()
        unit = (int.from_bytes(digest, "big") + 1) / (2**64 + 1)
        key = -math.log(unit) / math.sqrt(max(1, frequency))
        ranked.append((key, display_name.casefold(), display_name, frequency))
    ranked.sort()
    selected = ranked[:limit]
    return [
        {"rawName": name, "frequency": frequency}
        for _, _, name, frequency in sorted(selected, key=lambda item: (item[2].casefold(), item[2]))
    ]


def main():
    country_style = {country: (style, label) for style, models in STYLE_MODELS.items()
                     for country, label in models.items()}
    cyrillic_countries = {model["country"] for model in CYRILLIC_MODELS.values()}
    # (style, country) -> normalized-name -> set of distinct source IDs/forms.
    grouped = defaultdict(lambda: defaultdict(set))
    settlement_ids = defaultdict(dict)
    qa_by_country = defaultdict(list)
    qa_seen_counts = defaultdict(int)
    qa_rng = {}
    seen_id_name = set()

    for line_number, fields in all_country_rows():
        geoname_id, source_name = fields[0], fields[1]
        feature_class, feature_code, country = fields[6], fields[7], fields[8]
        if feature_class != "P" or feature_code not in SETTLEMENT_CODES:
            continue
        if country in cyrillic_countries:
            settlement_ids[country][geoname_id] = feature_code
        if country not in country_style:
            continue
        name = clean_name(source_name, min_length=1)
        if not name:
            continue
        style, _ = country_style[country]
        if country not in qa_rng:
            qa_rng[country] = random.Random(f"{SNAPSHOT}:{country}")
        qa_seen_counts[country] += 1
        qa_row = {
            "country": country,
            "line": line_number,
            "geonameId": geoname_id,
            "featureClass": feature_class,
            "featureCode": feature_code,
            "sourceNameColumn": "column 2: name",
            "rawName": name,
            "checks": {
                "lettersAndAllowedSeparatorsOnly": latin_only(name),
                "hasDigitsOrCodes": bool(re.search(r"\d", name)),
                "hasCoordinates": bool(re.search(r"[-+]?\d+\.\d+", name)),
                "hasBrackets": bool(re.search(r"[()（）\[\]【】]", name)),
                "containsTabsOrJoinedFields": "\t" in name,
            },
        }
        if len(qa_by_country[country]) < QA_ROWS:
            qa_by_country[country].append(qa_row)
        else:
            slot = qa_rng[country].randrange(qa_seen_counts[country])
            if slot < QA_ROWS:
                qa_by_country[country][slot] = qa_row
        if len(name) < 3:
            continue
        name_key = unicodedata.normalize("NFC", name).casefold()
        unique_key = (country, geoname_id, name_key)
        if unique_key in seen_id_name:
            continue
        seen_id_name.add(unique_key)
        grouped[(style, country)][name_key].add((geoname_id, name))

    for model_id, model_config in CYRILLIC_MODELS.items():
        country = model_config["country"]
        language = model_config["language"]
        source_path = SOURCE_DIR / "cyrillic" / f"{country}.zip"
        if not source_path.exists():
            raise SystemExit(f"Missing GeoNames alternate-name archive: {source_path.relative_to(ROOT)}\n"
                             f"Download https://download.geonames.org/export/dump/alternatenames/{country}.zip")
        with zipfile.ZipFile(source_path) as archive:
            member = f"{country}.txt"
            if member not in archive.namelist():
                raise ValueError(f"{source_path.name} does not contain {member}")
            with archive.open(member) as stream:
                for line_number, raw in enumerate(stream, 1):
                    fields = raw.decode("utf-8").rstrip("\r\n").split("\t")
                    if len(fields) < 4:
                        raise ValueError(f"{member} line {line_number}: expected at least 4 fields")
                    geoname_id, language_code, source_name = fields[1], fields[2], fields[3]
                    if geoname_id not in settlement_ids[country] or language_code.lower() != language:
                        continue
                    name = clean_name(source_name, min_length=3, script="cyrillic")
                    if not name:
                        continue
                    if model_id not in qa_rng:
                        qa_rng[model_id] = random.Random(f"{SNAPSHOT}:{model_id}")
                    qa_seen_counts[model_id] += 1
                    qa_row = {
                        "country": country,
                        "language": language,
                        "line": line_number,
                        "geonameId": geoname_id,
                        "featureClass": "P",
                        "featureCode": settlement_ids[country][geoname_id],
                        "sourceNameColumn": "column 4: alternateName; joined by GeoNames ID to P settlement",
                        "rawName": name,
                        "checks": {
                            "lettersAndAllowedSeparatorsOnly": cyrillic_only(name),
                            "hasDigitsOrCodes": bool(re.search(r"\d", name)),
                            "hasCoordinates": bool(re.search(r"[-+]?\d+\.\d+", name)),
                            "hasBrackets": bool(re.search(r"[()（）\[\]【】]", name)),
                            "containsTabsOrJoinedFields": "\t" in name,
                        },
                    }
                    if len(qa_by_country[model_id]) < QA_ROWS:
                        qa_by_country[model_id].append(qa_row)
                    else:
                        slot = qa_rng[model_id].randrange(qa_seen_counts[model_id])
                        if slot < QA_ROWS:
                            qa_by_country[model_id][slot] = qa_row
                    name_key = unicodedata.normalize("NFC", name).casefold()
                    grouped[("slavic-cyrillic", model_id)][name_key].add((geoname_id, name))

    outputs = {}
    style_models = dict(STYLE_MODELS)
    style_models["slavic-cyrillic"] = {model_id: model["label"] for model_id, model in CYRILLIC_MODELS.items()}
    for style, countries in style_models.items():
        models = {}
        # Divide the style budget among country submodels, retaining enough
        # names in every language model and keeping total rows bounded.
        country_limit = max(500, min(MAX_RECORDS_PER_COUNTRY, MAX_RECORDS_PER_STYLE // len(countries)))
        for country, country_label in countries.items():
            records = sample_records(country, grouped[(style, country)], country_limit)
            if len(records) < 100:
                raise ValueError(f"Only {len(records)} usable settlement names for {country}; at least 100 are required for a submodel.")
            if len(records) < 500:
                print(f"NOTICE: {country} has only {len(records)} clean unique settlement names; keeping the complete submodel.")
            models[country] = {
                "label": country_label,
                "recordCount": len(records),
                "blacklistExtras": [],
                "records": records,
            }
        cyrillic_style = style == "slavic-cyrillic"
        outputs[style] = {
            "meta": {
                "source": "GeoNames country and alternate-name dumps, populated-place features only" if cyrillic_style else "GeoNames global country dump, populated-place features only",
                "snapshotDate": SNAPSHOT,
                "license": "Creative Commons Attribution 4.0 International (CC BY 4.0)",
                "sourceFiles": (["data/source/latin/allCountries.zip"]
                    + [f"data/source/latin/cyrillic/{country}.zip" for country in sorted({model["country"] for model in CYRILLIC_MODELS.values()})]
                    if cyrillic_style else ["data/source/latin/allCountries.zip"]),
                "featureClass": "P",
                "featureCodes": sorted(SETTLEMENT_CODES),
                "nameField": "column 4 (alternateName) only; GeoNames ID, language code and P feature join are used only for association/filtering and QA" if cyrillic_style else "column 2 (name) only; other columns are used only for country/feature filtering and QA",
                "script": "Cyrillic" if cyrillic_style else "Latin",
                "deduplication": "same normalized name per source-language model is one training record; frequency counts distinct GeoNames IDs",
                "sampling": f"deterministic frequency-aware sample capped at {country_limit} names per source country and {MAX_RECORDS_PER_STYLE} names per style; the bundled blacklist covers every bundled training name",
                "neighborhoodsIncluded": False,
                "submodelRule": "one source-country model is selected per batch; no country submodel mixing inside a batch",
                "modelCount": len(models),
                "recordCount": sum(model["recordCount"] for model in models.values()),
            },
            "models": models,
        }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    for style, payload in outputs.items():
        target = DATA_DIR / ("slavic-cyrillic.js" if style == "slavic-cyrillic" else f"latin-{style}.js")
        js = "/* GeoNames CC BY 4.0; generated from local source archives. */\n"
        js += "window.LatinPlaceData=window.LatinPlaceData||{};\n"
        js += f"window.LatinPlaceData[{json.dumps(style)}]={json.dumps(payload, ensure_ascii=False, separators=(',', ':'))};\n"
        output_bytes = len(js.encode("utf-8"))
        if output_bytes > MAX_STYLE_BYTES:
            raise ValueError(f"{style} data exceeds the {MAX_STYLE_BYTES / 1024 / 1024:.0f} MiB size limit ({output_bytes / 1024 / 1024:.2f} MiB). Lower the sample cap before bundling.")
        target.write_text(js, encoding="utf-8")
        print(f"{target.relative_to(ROOT)}: {payload['meta']['recordCount']:,} unique settlements, {output_bytes / 1024 / 1024:.2f} MiB (limit 3.00 MiB)")

    qa_target = DATA_DIR / "latin-qa-samples.json"
    qa_target.write_text(json.dumps(qa_by_country, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nSaved field-isolation audit: {qa_target.relative_to(ROOT)}")
    for country in sorted(qa_by_country):
        rows = qa_by_country[country]
        valid = len(rows) >= QA_ROWS and all(row["checks"]["lettersAndAllowedSeparatorsOnly"] and not any(
            (row["checks"]["hasDigitsOrCodes"], row["checks"]["hasCoordinates"],
             row["checks"]["hasBrackets"], row["checks"]["containsTabsOrJoinedFields"])
        ) for row in rows)
        print(f"{country}: inspected {len(rows)} names, field isolation={'PASS' if valid else 'FAIL'}")
        if not valid:
            raise ValueError(f"Field-isolation audit failed for {country}.")


if __name__ == "__main__":
    main()
