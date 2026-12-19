#!/usr/bin/env python3
"""Build local name-only dictionaries from the bundled GeoNames archives.

Only Python's standard library is used. The delivered application itself does
not need Python; this script only regenerates its checked-in static data.
"""
from __future__ import annotations

import argparse
import json
import random
import re
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

parser = argparse.ArgumentParser(description="Build the OFMP place-name data in the selected project directory.")
parser.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parents[1] / "outputs" / "name")
ROOT = parser.parse_args().project_root.resolve()
SOURCE_DIR = ROOT / "data" / "source"
DATA_DIR = ROOT / "data"
SNAPSHOT = "2026-09-25"
CN_ETHNIC_SUFFIXES = (
    "维吾尔族", "柯尔克孜族", "哈萨克族", "达斡尔族", "乌孜别克族", "俄罗斯族",
    "鄂温克族", "鄂伦春族", "蒙古族", "朝鲜族", "满族", "滿族", "藏族", "回族",
    "彝族", "苗族", "壮族", "布依族", "侗族", "瑶族", "白族", "土家族",
    "哈尼族", "傣族", "黎族", "傈僳族", "佤族", "畲族", "高山族", "拉祜族",
    "水族", "东乡族", "纳西族", "景颇族", "土族", "仫佬族", "羌族", "布朗族",
    "撒拉族", "毛南族", "仡佬族", "锡伯族", "阿昌族", "普米族", "塔吉克族",
    "怒族", "德昂族", "保安族", "裕固族", "京族", "塔塔尔族", "独龙族",
    "赫哲族", "门巴族", "珞巴族", "基诺族",
)
CN_ROAD_LABEL_SUFFIXES = ("大道", "大街", "街道", "路")
# GeoNames CN admin1 codes for Xinjiang, Tibet, Guangxi, Inner Mongolia and
# Ningxia. These are used as a broad regional-style proxy, not as a claim that
# every resident or every name in those regions belongs to one ethnic group.
CN_REGIONAL_ADMIN1_CODES = {"13", "14", "16", "20", "21"}
# Minority-language place names also occur outside autonomous admin1 regions.
# This reviewed list complements, rather than replaces, classification from
# autonomous-area administrative ancestry. Values are normalized core names.
CN_REGIONAL_NAME_EXCEPTIONS = {
    "昂昂溪", "大兴安岭", "佳木斯", "梅里斯", "牡丹江", "齐齐哈尔",
    "萨尔图", "绥芬河", "汤旺河", "乌伊岭", "乌马河", "富拉尔基",
    "哈尔滨", "黑龙江", "鲁沙尔",
}
CN_ADMIN_MANUAL_SAMPLING_EXCLUSIONS = {
    # Previously reviewed as a fused lexical name rather than compositional
    # place-name material. Keep its real-name blacklist entry, omit it from
    # positional sampling.
    "攀枝花": "indivisible-three-character-name",
    # Manually excluded from training at the user's request. Keep it in the
    # modern-name blacklist so it cannot be generated as a candidate.
    "神农架": "manual-three-character-name-exclusion",
}
CN_ADMIN_TOWNSHIP_LABEL_SUFFIXES = ("乡", "镇", "苏木", "嘎查")
CN_ADMIN_MINING_LABEL_SUFFIXES = ("矿区", "矿")

# A feature is assigned to exactly one category in each country.
CODE_MAP = {
    "CN": {
        # Higher-level China dictionary ends at county/district level. GeoNames
        # ADM4/PPLA4 are township seats; keep them in the small-settlement pool.
        "admin": {"ADM1", "ADM2", "ADM3", "PPLC", "PPLA", "PPLA2", "PPLA3"},
        "town": {"ADM4", "ADM5", "PPLA4", "PPLA5", "PPL"},
        "urban": {"PPLX"},
    },
    "JP": {
        "admin": {"ADM1", "ADM2", "PPLC", "PPLA", "PPLA2"},
        "town": {"ADM3", "ADM4", "ADM5", "PPLA3", "PPLA4", "PPLA5", "PPL"},
        "urban": {"PPLX"},
    },
}

CN_STREET_ADMIN_SUFFIXES = ("街道办事处", "街道办", "街道")
CN_URBAN_MANUAL_SAMPLING_EXCLUSIONS = {
    "萨尔图街道": "minority-derived-place-name",
}
CN_URBAN_TWO_CHARACTER_ENDINGS = (
    "新村", "新城", "新区", "古城", "老城", "古镇", "广场", "公园",
    "新街", "老街", "大街", "小街", "中街", "东街", "西街", "南街", "北街",
    "新苑", "花园", "大院", "车站",
)
CN_URBAN_ONE_CHARACTER_ENDINGS = (
    "泾", "路", "街", "巷", "弄", "里", "坊", "门", "桥", "滩", "河", "浜",
    "湾", "塘", "园", "苑", "村", "站", "埠", "浦",
)

CN_ADMIN_SUFFIXES = (
    "特别行政区", "自治区", "自治州", "自治县", "自治旗", "矿区", "特区", "新区", "林区",
    "地区", "省", "市", "县", "区", "旗", "盟", "州"
)
CN_HISTORICAL_ADMIN_SUFFIXES = (
    "直隶州", "直隶厅", "都护府", "安抚司", "总管府", "郡", "府", "路", "道", "厅", "监", "省"
)
JP_ADMIN_SUFFIXES = ("市", "区", "郡", "県", "府", "都", "道", "町", "村")
HAN_RANGES = (
    (0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0xF900, 0xFAFF),
    (0x20000, 0x2A6DF), (0x2A700, 0x2B73F), (0x2B740, 0x2B81F),
    (0x2B820, 0x2CEAF), (0x2CEB0, 0x2EBEF), (0x2F800, 0x2FA1F),
    (0x30000, 0x3134F),
)
BRACKET_CONTENT = re.compile(r"\([^)]*\)|（[^）]*）|\[[^\]]*\]|［[^］]*］|【[^】]*】|\{[^}]*\}")
LEADING_NUMBER = re.compile(r"^\s*\d{1,10}\s*[-_.、:：#]\s*")
TRAILING_NUMBER = re.compile(r"\s*[-_.、:：#]\s*\d{1,10}\s*$")


def is_han_only(text: str) -> bool:
    return bool(text) and all(any(lo <= ord(char) <= hi for lo, hi in HAN_RANGES) for char in text)


def clean_name(value: str) -> str | None:
    value = unicodedata.normalize("NFKC", value).strip()
    value = BRACKET_CONTENT.sub("", value)
    value = LEADING_NUMBER.sub("", value)
    value = TRAILING_NUMBER.sub("", value).strip()
    # A strict Han-only alphabet prevents postcode, code, coordinate,
    # punctuation and mixed-column text from entering the training set.
    if not is_han_only(value) or len(value) < 2 or len(value) > 24:
        return None
    return value


def core_name(country: str, category: str, code: str, raw_name: str) -> str:
    suffixes = CN_ADMIN_SUFFIXES if country == "CN" else JP_ADMIN_SUFFIXES
    if country == "CN" and category == "urban" and code == "ADM4":
        suffixes = CN_STREET_ADMIN_SUFFIXES
    # Strip only recognized country-specific administrative endings on an
    # administrative feature; keep at least two Han code points in the core.
    if category == "admin" or code.startswith("ADM") or code.startswith("PPLA") or code == "PPLC":
        for suffix in sorted(suffixes, key=len, reverse=True):
            if raw_name.endswith(suffix):
                base = raw_name[:-len(suffix)]
                if len(base) >= 2:
                    raw_name = base
                break
        if country == "CN":
            # Many autonomous county/region aliases append an ethnic-group
            # label after the geographic core. Remove only recognized terminal
            # ethnonyms; do not ban the character 族 from other place names.
            changed = True
            while changed:
                changed = False
                for ethnic_suffix in sorted(CN_ETHNIC_SUFFIXES, key=len, reverse=True):
                    if raw_name.endswith(ethnic_suffix) and len(raw_name) - len(ethnic_suffix) >= 2:
                        raw_name = raw_name[:-len(ethnic_suffix)]
                        changed = True
                        break
    return raw_name


def historical_core_name(country: str, category: str, code: str, raw_name: str) -> str:
    """Normalize historical aliases with explicit Chinese admin unit endings."""
    core = core_name(country, category, code, raw_name)
    if country == "CN" and category == "admin":
        for suffix in sorted(CN_HISTORICAL_ADMIN_SUFFIXES, key=len, reverse=True):
            if core.endswith(suffix) and len(core) - len(suffix) >= 2:
                return core[:-len(suffix)]
    return core


def sampling_exclusion_reason(
    country: str, category: str, raw_name: str, feature_codes=(), normalized_core: str = "",
) -> str | None:
    # Chinese urban sampling uses street-level administrative records and
    # GeoNames R.ST only. Mixed PPLX names remain available for provenance and
    # the real-name blacklist, but do not contribute rural subplaces to urban
    # part frequencies. Admin road aliases are filtered by full source shape.
    if country == "CN" and category in {"admin", "urban"}:
        if category == "urban":
            if raw_name in CN_URBAN_MANUAL_SAMPLING_EXCLUSIONS:
                return CN_URBAN_MANUAL_SAMPLING_EXCLUSIONS[raw_name]
            if "ST" in feature_codes:
                return None
            if "ADM4" in feature_codes and raw_name.endswith(CN_STREET_ADMIN_SUFFIXES):
                return None
            return "pplx-not-street-level-training-source"
        if normalized_core in CN_ADMIN_MANUAL_SAMPLING_EXCLUSIONS:
            return CN_ADMIN_MANUAL_SAMPLING_EXCLUSIONS[normalized_core]
        if raw_name.endswith(CN_ADMIN_MINING_LABEL_SUFFIXES):
            return "mining-district-label"
        if len(raw_name) > 2 and raw_name.endswith(CN_ADMIN_TOWNSHIP_LABEL_SUFFIXES):
            return "lower-level-township-label"
        if raw_name.endswith(CN_ROAD_LABEL_SUFFIXES):
            return "road-label-alias"
    return None


def urban_parts(core: str) -> tuple[str, str] | None:
    """Split a real Chinese urban place into short name parts, never long spans."""
    chars = list(core)
    if len(chars) < 2:
        return None
    for ending in sorted(CN_URBAN_TWO_CHARACTER_ENDINGS, key=len, reverse=True):
        ending_chars = list(ending)
        if chars[-len(ending_chars):] == ending_chars and len(chars) > len(ending_chars):
            left_chars = chars[:-len(ending_chars)]
            if len(left_chars) <= 2:
                return "".join(left_chars), ending
            return "".join(left_chars[:2]), ending
    if len(chars) == 2:
        return chars[0], chars[1]
    if len(chars) == 3:
        return "".join(chars[:2]), chars[-1]
    if chars[-1] in CN_URBAN_ONE_CHARACTER_ENDINGS:
        return "".join(chars[:2]), chars[-1]
    return "".join(chars[:2]), "".join(chars[-2:])


def category_for(country: str, feature_class: str, feature_code: str) -> str | None:
    if country == "CN" and feature_class == "R" and feature_code == "ST":
        return "urban"
    if feature_class not in {"A", "P"}:
        return None
    for category, codes in CODE_MAP[country].items():
        if feature_code in codes:
            return category
    return None


def archive_text(country: str, file_name: str):
    path = SOURCE_DIR / file_name
    with zipfile.ZipFile(path) as archive:
        with archive.open(f"{country}.txt") as byte_stream:
            for line_number, raw_bytes in enumerate(byte_stream, 1):
                fields = raw_bytes.decode("utf-8").rstrip("\r\n").split("\t")
                yield line_number, fields


def alternate_name_columns(fields: list[str], country: str, line_number: int):
    """Read both legacy 4-column and V2 10-column GeoNames name rows."""
    if len(fields) == 4:
        # Legacy alternateNames.txt: alternateNameId, geonameId, language, name.
        return fields[1], fields[2], fields[3], False
    if len(fields) == 10:
        # alternateNamesV2.txt adds name flags and validity dates.
        return fields[1], fields[2], fields[3], fields[7] == "1"
    raise ValueError(
        f"alternateNames/{country}.txt line {line_number}: expected 4 or 10 fields, got {len(fields)}"
    )


def load_place_index(country: str):
    place_index = {}
    for line_number, fields in archive_text(country, f"{country}.zip"):
        if len(fields) != 19:
            raise ValueError(f"{country}.txt line {line_number}: expected 19 fields, got {len(fields)}")
        # Read only ID, display name for QA, feature class and feature code.
        # No field is ever appended to or combined with the place name.
        geoname_id, source_primary_name = fields[0], fields[1]
        feature_class, feature_code = fields[6], fields[7]
        category = category_for(country, feature_class, feature_code)
        if category:
            place_index[geoname_id] = {
                "geonameId": geoname_id,
                "category": category,
                "featureClass": feature_class,
                "featureCode": feature_code,
                "admin1Code": fields[10],
                "admin2Code": fields[11],
                "admin3Code": fields[12],
                "sourcePrimaryNameForInspectionOnly": source_primary_name,
            }
    return place_index


def is_target_language(country: str, language: str) -> bool:
    prefixes = ("zh",) if country == "CN" else ("ja",)
    return any(language == prefix or language.startswith(prefix + "-") for prefix in prefixes)


def regional_admin_area_codes(country: str, place_index: dict):
    """Find ADM2/ADM3 autonomous areas from their own Chinese alternate names."""
    regional_admin2 = set()
    regional_admin3 = set()
    regional_admin2_ids = set()
    regional_admin3_ids = set()
    regional_entity_name_keys = set()
    if country != "CN":
        return regional_admin2, regional_admin3, regional_admin2_ids, regional_admin3_ids, regional_entity_name_keys
    for line_number, fields in archive_text(country, f"alternateNames-{country}.zip"):
        geoname_id, language, raw_name, _is_historic = alternate_name_columns(
            fields, country, line_number,
        )
        if not is_target_language(country, language):
            continue
        feature = place_index.get(geoname_id)
        if not feature or feature["featureCode"] not in {"ADM2", "ADM3"}:
            continue
        name = clean_name(raw_name)
        if not name or not ("自治" in name or "族" in name):
            continue
        normalized_core = core_name(country, "admin", feature["featureCode"], name)
        if feature["admin1Code"] and feature["admin2Code"]:
            regional_entity_name_keys.add((
                normalized_core, feature["admin1Code"], feature["admin2Code"],
            ))
        if feature["featureCode"] == "ADM2" and feature["admin2Code"]:
            regional_admin2_ids.add(geoname_id)
            regional_admin2.add((feature["admin1Code"], feature["admin2Code"]))
        elif feature["featureCode"] == "ADM3" and feature["admin3Code"]:
            regional_admin3_ids.add(geoname_id)
            regional_admin3.add((
                feature["admin1Code"], feature["admin2Code"], feature["admin3Code"],
            ))
    return (
        regional_admin2, regional_admin3, regional_admin2_ids, regional_admin3_ids,
        regional_entity_name_keys,
    )


def name_style(
    country: str,
    feature: dict,
    raw_name: str,
    core_name: str,
    regional_admin2: set[tuple[str, str]] | None = None,
    regional_admin3: set[tuple[str, str, str]] | None = None,
    regional_admin2_ids: set[str] | None = None,
    regional_admin3_ids: set[str] | None = None,
    regional_entity_name_keys: set[tuple[str, str, str]] | None = None,
) -> tuple[str, str]:
    if country != "CN":
        return "default", "style-separation-not-applied"
    if raw_name in CN_REGIONAL_NAME_EXCEPTIONS or core_name in CN_REGIONAL_NAME_EXCEPTIONS:
        return "regional", "curated-minority-language-toponym"
    if feature.get("admin1Code") in CN_REGIONAL_ADMIN1_CODES:
        return "regional", "autonomous-admin1-region"
    if feature.get("geonameId") in (regional_admin2_ids or set()):
        return "regional", "autonomous-admin2-entity"
    if feature.get("geonameId") in (regional_admin3_ids or set()):
        return "regional", "autonomous-admin3-entity"
    if (
        core_name, feature.get("admin1Code"), feature.get("admin2Code")
    ) in (regional_entity_name_keys or set()):
        return "regional", "autonomous-area-name-alias"
    if (feature.get("admin1Code"), feature.get("admin2Code")) in (regional_admin2 or set()):
        return "regional", "inside-autonomous-admin2-region"
    if (
        feature.get("admin1Code"), feature.get("admin2Code"), feature.get("admin3Code")
    ) in (regional_admin3 or set()):
        return "regional", "inside-autonomous-admin3-region"
    if "自治" in raw_name or "族" in raw_name:
        return "regional", "autonomy-or-ethnic-name-marker"
    return "han", "default-han-pool"


def build_position_statistics(sampling_records: list[dict]) -> dict:
    prefix1_counts = defaultdict(int)
    prefix2_counts = defaultdict(int)
    suffix_counts = defaultdict(int)
    suffix1_counts = defaultdict(int)
    suffix2_counts = defaultdict(int)
    suffix_three_character_name_counts = defaultdict(int)
    first_position_long_counts = defaultdict(int)
    second_position_long_counts = defaultdict(int)
    prefix_suffix_counts = defaultdict(int)
    for record in sampling_records:
        chars = list(record["coreName"])
        frequency = record["frequency"]
        if len(chars) == 2:
            prefix1_counts[chars[0]] += frequency
            suffix1_counts[chars[-1]] += frequency
        elif len(chars) >= 3:
            prefix2_counts["".join(chars[:2])] += frequency
            first_position_long_counts[chars[0]] += frequency
            second_position_long_counts[chars[1]] += frequency
            suffix2_counts[chars[-1]] += frequency
            if len(chars) == 3:
                suffix_three_character_name_counts[chars[-1]] += frequency
        if len(chars) >= 2:
            suffix_counts[chars[-1]] += frequency
        if len(chars) >= 4:
            prefix_suffix_counts[("".join(chars[:2]), chars[-1])] += frequency
    return {
        "prefix1": [[key, value] for key, value in sorted(prefix1_counts.items())],
        "prefix2": [[key, value] for key, value in sorted(prefix2_counts.items())],
        "suffix": [[key, value] for key, value in sorted(suffix_counts.items())],
        "suffix1": [[key, value] for key, value in sorted(suffix1_counts.items())],
        "suffix2": [[key, value] for key, value in sorted(suffix2_counts.items())],
        "suffixFromThreeCharacterNames": [
            [key, value] for key, value in sorted(suffix_three_character_name_counts.items())
        ],
        "firstPositionLong": [[key, value] for key, value in sorted(first_position_long_counts.items())],
        "secondPositionLong": [[key, value] for key, value in sorted(second_position_long_counts.items())],
        "prefixSuffixFromLongNames": [[prefix, suffix, value]
                                      for (prefix, suffix), value in sorted(prefix_suffix_counts.items())],
    }


def build_historical_novel_characters(modern_records: list[dict], historical_records: list[dict]) -> dict:
    """Return only historical Han characters absent from every modern raw/core name."""
    modern_characters = set()
    for record in modern_records:
        modern_characters.update(record["rawName"])
        modern_characters.update(record["coreName"])

    counts_by_style = defaultdict(lambda: defaultdict(int))
    for record in historical_records:
        style = record["nameStyle"]
        if style not in {"han", "regional"}:
            continue
        frequency = record["frequency"]
        for character in record["coreName"]:
            if character not in modern_characters:
                counts_by_style[style][character] += frequency
    return {
        style: [[character, count] for character, count in sorted(counts.items())]
        for style, counts in sorted(counts_by_style.items())
    }


def build_urban_part_statistics(sampling_records: list[dict]) -> dict:
    left_counts = defaultdict(int)
    right_counts = defaultdict(int)
    pair_counts = defaultdict(int)
    for record in sampling_records:
        parts = record.get("urbanParts")
        if not parts:
            continue
        left, right = parts
        frequency = record["frequency"]
        left_counts[left] += frequency
        right_counts[right] += frequency
        pair_counts[(left, right)] += frequency
    return {
        "leftPart": [[key, value] for key, value in sorted(left_counts.items())],
        "rightPart": [[key, value] for key, value in sorted(right_counts.items())],
        "observedPairs": [[left, right, value] for (left, right), value in sorted(pair_counts.items())],
    }


def build_country(country: str):
    place_index = load_place_index(country)
    regional_admin2, regional_admin3, regional_admin2_ids, regional_admin3_ids, regional_entity_name_keys = \
        regional_admin_area_codes(country, place_index)
    # category -> (rawName, coreName, nameStyle) -> {distinct IDs, feature codes}
    grouped = {
        category: defaultdict(lambda: {"ids": set(), "codes": set()})
        for category in ("admin", "town", "urban")
    }
    historical_grouped = defaultdict(lambda: {
        "ids": set(), "codes": set(), "sources": set(), "feature_types": set(), "frequency_floor": 0,
    })
    qa_eligible = []
    seen_id_name = set()

    for line_number, fields in archive_text(country, f"alternateNames-{country}.zip"):
        geoname_id, language, name_field, is_historic = alternate_name_columns(
            fields, country, line_number,
        )
        feature = place_index.get(geoname_id)
        if feature is None or not is_target_language(country, language):
            continue
        # Use only column 4 (alternate name), with language code and feature
        # code read separately for filtering/classification. No adjacent source
        # field is joined into the name.
        name = clean_name(name_field)
        if not name:
            continue
        code = feature["featureCode"]
        category = feature["category"]
        if country == "CN" and code == "ADM4" and name.endswith(CN_STREET_ADMIN_SUFFIXES):
            category = "urban"
        core = (historical_core_name(country, category, code, name) if is_historic
                else core_name(country, category, code, name))
        style, style_reason = name_style(
            country, feature, name, core, regional_admin2, regional_admin3,
            regional_admin2_ids, regional_admin3_ids, regional_entity_name_keys,
        )
        key = (geoname_id, name, is_historic)
        if key in seen_id_name:
            continue
        seen_id_name.add(key)

        # Historical aliases are not part of the modern-name blacklist. For
        # Chinese county-and-above generation they remain useful as a small,
        # separate character-frequency supplement; their exact names are
        # allowed as outputs when they are no longer used today.
        if is_historic:
            if country == "CN" and category == "admin":
                item = historical_grouped[(name, core, style)]
                item["ids"].add(geoname_id)
                item["codes"].add(code)
                item["sources"].add("GeoNames isHistoric alternate name")
            continue

        item = grouped[category][(name, core, style)]
        item["ids"].add(geoname_id)
        item["codes"].add(code)
        qa_eligible.append({
            "country": country,
            "geonameId": geoname_id,
            "language": language,
            "sourcePrimaryNameForInspectionOnly": feature["sourcePrimaryNameForInspectionOnly"],
            "featureClass": feature["featureClass"],
            "featureCode": code,
            "admin1Code": feature["admin1Code"],
            "nameStyle": style,
            "nameStyleReason": style_reason,
            "sourceField": "alternate name (column 4), language-tagged individual row",
            "rawName": name,
            "coreName": core,
            "checks": {
                "selectedValueIsStandaloneHanOnly": is_han_only(name),
                "hasCodeOrPostcode": bool(re.search(r"\d", name)),
                "hasCoordinates": bool(re.search(r"[-+]?\d+\.\d+", name)),
                "hasBrackets": bool(re.search(r"[()（）\[\]【】]", name)),
                "containsTabOrJoinedFields": "\t" in name,
            },
        })

    datasets = {}
    blacklist = set()
    derived_blacklist = set()
    for category in ("admin", "town", "urban"):
        records = []
        for (raw_name, core, style), item in sorted(grouped[category].items()):
            blacklist.update((raw_name, core))
            for source_name in (raw_name, core):
                points = list(source_name)
                if len(points) >= 4:
                    # Bar the exact 2+1 fragment obtained by discarding the
                    # middle of a long real name, as well as its full/raw/core forms.
                    derived_blacklist.add("".join(points[:2]) + points[-1])
            exclusion_reason = sampling_exclusion_reason(
                country, category, raw_name, item["codes"], core,
            )
            record = {
                "rawName": raw_name,
                "coreName": core,
                "frequency": len(item["ids"]),
                "featureCodes": sorted(item["codes"]),
                "nameStyle": style,
            }
            if country == "CN" and category == "urban" and exclusion_reason is None:
                parts = urban_parts(core)
                if parts:
                    record["urbanParts"] = list(parts)
                else:
                    exclusion_reason = "street-name-too-short"
            if exclusion_reason:
                record["samplingEligible"] = False
                record["samplingExclusionReason"] = exclusion_reason
            records.append(record)

        historical_records = []
        if country == "CN" and category == "admin":
            historical_file = DATA_DIR / "historical-cn-admin.json"
            if historical_file.exists():
                history_document = json.loads(historical_file.read_text(encoding="utf-8"))
                for record in history_document.get("records", []):
                    raw_name = clean_name(record.get("rawName", ""))
                    core = clean_name(record.get("coreName", ""))
                    style = record.get("nameStyle", "han")
                    if not raw_name or not core or style not in {"han", "regional"} or len(core) < 2:
                        continue
                    item = historical_grouped[(raw_name, core, style)]
                    item["frequency_floor"] = max(item["frequency_floor"], int(record.get("frequency", 1)))
                    item["sources"].add("TGAZ Harvard Dataverse CC0 1.0")
                    item["feature_types"].update(record.get("featureTypes", []))
            for (raw_name, core, style), item in sorted(historical_grouped.items()):
                if len(core) < 2:
                    continue
                historical_records.append({
                    "rawName": raw_name,
                    "coreName": core,
                    # TGAZ supplies one vote per deduplicated raw/core form;
                    # the GeoNames source may raise that to its distinct-ID count.
                    "frequency": max(len(item["ids"]), item["frequency_floor"]),
                    "featureCodes": sorted(item["codes"]),
                    "historicalFeatureTypes": sorted(item["feature_types"]),
                    "sources": sorted(item["sources"]),
                    "nameStyle": style,
                    "historicalTrainingOnly": True,
                })
        unthinned_record_count = len(records)
        if country == "CN" and category == "town":
            # Randomly retain 60% of the very large town/village training set.
            # The full original/core-name blacklist below is built before this
            # thinning step, so removed training rows remain forbidden output.
            sample_rng = random.Random(20260925)
            keep = round(len(records) * 0.60)
            records = sorted(sample_rng.sample(records, keep), key=lambda item: (item["rawName"], item["coreName"]))
        sampling_records = [
            record for record in records
            if record.get("samplingEligible") is not False
            and not (country == "CN" and category == "urban" and record.get("nameStyle") == "regional")
        ]
        # Historical names only contribute novel characters to the separate
        # low-weight first-character supplement; they do not affect normal
        # position, ending, length, or style frequencies.
        statistics_records = sampling_records
        statistics = build_position_statistics(statistics_records)
        statistics_by_style = {
            style: build_position_statistics([record for record in statistics_records if record["nameStyle"] == style])
            for style in sorted({record["nameStyle"] for record in statistics_records})
        }
        style_place_frequency = defaultdict(int)
        for record in statistics_records:
            style_place_frequency[record["nameStyle"]] += record["frequency"]
        urban_part_statistics = build_urban_part_statistics(sampling_records) \
            if country == "CN" and category == "urban" else None
        datasets[category] = {
            "meta": {
                "country": country,
                "category": category,
                "source": (
                    "GeoNames country dump + alternate names; CN/admin historical training also includes a curated TGAZ name-only extract"
                    if country == "CN" and category == "admin" else
                    "GeoNames country dump + country-split alternate-name table"
                ),
                "sourceFiles": [
                    f"data/source/{country}.zip", f"data/source/alternateNames-{country}.zip",
                    *(["data/historical-cn-admin.json"] if country == "CN" and category == "admin" else []),
                ],
                "snapshotDate": SNAPSHOT,
                "license": (
                    "GeoNames CC BY 4.0; historical supplement TGAZ CC0 1.0"
                    if country == "CN" and category == "admin" else
                    "Creative Commons Attribution 4.0 International (CC BY 4.0)"
                ),
                "nameField": "alternate-name column 4, language-filtered and Han-only; legacy 4-column and V2 10-column GeoNames layouts accepted",
                "historicalNameField": (
                    "GeoNames alternate-name column 4 where isHistoric (column 8) is 1 plus deduplicated Simplified-Chinese TGAZ county-and-above historical forms; statistical training only, excluded from modern-name blacklists"
                    if country == "CN" and category == "admin" else
                    "not used"
                ),
                "languageCodes": ["zh and zh-* variants"] if country == "CN" else ["ja and ja-* variants"],
                "nameStyleClassification": (
                    "regional proxy for CN admin1 codes 13/14/16/20/21, autonomous ADM2/ADM3 entities and descendants, name markers, and reviewed minority-language toponyms; otherwise han"
                    if country == "CN" else "not applied"
                ),
                "featureCodes": sorted({code for record in records for code in record["featureCodes"]}),
                "samplingExclusions": (
                    [
                        "PPLX records retained for provenance/blacklist only",
                        "regional-style records retained for blacklist but excluded from CN urban sampling",
                        "萨尔图街道 excluded as a minority-derived place-name exception",
                    ]
                    if country == "CN" and category == "urban" else
                    (
                        [
                            "road-label-alias suffix: 大道/大街/街道/路",
                            "mining-district labels ending 矿/矿区",
                            "3+ character lower-level labels ending 乡/镇/苏木/嘎查",
                            "manually reviewed fused name: 攀枝花 (retained only in the real-name blacklist)",
                            "manually excluded name: 神农架 (retained only in the real-name blacklist)",
                        ]
                        if country == "CN" and category == "admin" else []
                    )
                ),
                "urbanSegmentation": (
                    "CN urban only: each selected street-level core name is split into a 1-2 Han-character left part and a 1-2 Han-character right part; recognized two-character endings such as 新村/新区/广场 stay intact; long middle spans are discarded"
                    if country == "CN" and category == "urban" else None
                ),
                "deduplication": "one cleaned rawName per GeoNames ID before counts; frequency counts distinct place IDs",
                "unthinnedRecordCount": unthinned_record_count,
                "trainingSample": (
                    "street-level-only CN urban sample; PPLX and regional-style records retained for provenance/blacklist but excluded from training"
                    if country == "CN" and category == "urban" else
                    ("deterministic random 60% subset; CN town only" if country == "CN" and category == "town" else "complete cleaned category")
                ),
                "recordCount": len(records),
                "samplingRecordCount": len(sampling_records),
                "samplingExcludedRecordCount": len(records) - len(sampling_records),
                "sourcePlaceFrequency": sum(record["frequency"] for record in records),
                "samplingPlaceFrequency": sum(record["frequency"] for record in sampling_records),
                "historicalTrainingRecordCount": len(historical_records),
                "historicalTrainingPlaceFrequency": sum(record["frequency"] for record in historical_records),
                "stylePlaceFrequency": dict(sorted(style_place_frequency.items())),
            },
            "statistics": statistics,
            "statisticsByStyle": statistics_by_style,
            **({"historicalNovelCharactersByStyle": build_historical_novel_characters(
                records, historical_records
            )} if country == "CN" and category == "admin" else {}),
            **({"urbanPartStatistics": urban_part_statistics} if urban_part_statistics is not None else {}),
            **({"historicalRecords": historical_records} if historical_records else {}),
            "records": records,
        }

    rng = random.Random(20260925 + (0 if country == "CN" else 1))
    samples = rng.sample(qa_eligible, min(100, len(qa_eligible)))
    return datasets, samples, sorted(blacklist), sorted(derived_blacklist)


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    qa = {}
    blacklists = {}
    derived_blacklists = {}
    for country in ("CN", "JP"):
        datasets, qa[country], blacklists[country], derived_blacklists[country] = build_country(country)
        if country == "CN":
            novel_by_style = datasets["admin"].get("historicalNovelCharactersByStyle", {})
            review_data = {
                "meta": {
                    "definition": "Historical core-name characters absent from every modern CN/admin rawName and coreName",
                    "normalWeight": 1,
                    "weightAfterModernNameCollision": 3,
                    "characterCount": len({character for entries in novel_by_style.values() for character, _ in entries}),
                },
                "byStyle": {
                    style: [
                        {"character": character, "historicalOccurrences": count,
                         "normalWeight": 1, "weightAfterModernNameCollision": 3}
                        for character, count in entries
                    ]
                    for style, entries in novel_by_style.items()
                },
            }
            review_target = DATA_DIR / "historical-novel-characters-cn-admin.json"
            review_target.write_text(json.dumps(review_data, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"{review_target.relative_to(ROOT)}: {review_data['meta']['characterCount']:,} novel characters")
        for category in ("admin", "town", "urban"):
            data = datasets[category]
            payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            target = DATA_DIR / f"{country.lower()}-{category}.js"
            license_comment = (
                "GeoNames CC BY 4.0 + TGAZ CC0 1.0"
                if country == "CN" and category == "admin" else
                "GeoNames CC BY 4.0"
            )
            target.write_text(
                f"/* {license_comment}; generated {SNAPSHOT}. */\n"
                f"window.PlaceNameData=window.PlaceNameData||{{}};"
                f"window.PlaceNameData[{json.dumps(country)}]=window.PlaceNameData[{json.dumps(country)}]||{{}};"
                f"window.PlaceNameData[{json.dumps(country)}][{json.dumps(category)}]={payload};\n",
                encoding="utf-8",
            )
            print(f"{target.relative_to(ROOT)}: {len(data['records']):,} unique names, "
                  f"{target.stat().st_size / 1024 / 1024:.2f} MiB")

    blacklist_payload = json.dumps({**blacklists, "derived": derived_blacklists}, ensure_ascii=False, separators=(",", ":"))
    blacklist_target = DATA_DIR / "blacklist.js"
    blacklist_target.write_text(
        f"/* Complete raw/core name blacklist from GeoNames; generated {SNAPSHOT}. */\n"
        f"window.PlaceNameData=window.PlaceNameData||{{}};"
        f"window.PlaceNameData.blacklists={blacklist_payload};\n",
        encoding="utf-8",
    )
    print(f"{blacklist_target.relative_to(ROOT)}: {sum(len(v) for v in blacklists.values()):,} raw/core names + "
          f"{sum(len(v) for v in derived_blacklists.values()):,} long-name truncations, "
          f"{blacklist_target.stat().st_size / 1024 / 1024:.2f} MiB")

    (DATA_DIR / "qa-samples.json").write_text(json.dumps(qa, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\nManual field-isolation sample (100 randomly selected source rows per country):")
    for country in ("CN", "JP"):
        print(f"\n[{country}]")
        for index, item in enumerate(qa[country], 1):
            c = item["checks"]
            valid = c["selectedValueIsStandaloneHanOnly"] and not any(
                (c["hasCodeOrPostcode"], c["hasCoordinates"], c["hasBrackets"], c["containsTabOrJoinedFields"])
            )
            primary = json.dumps(item["sourcePrimaryNameForInspectionOnly"], ensure_ascii=True)
            name = json.dumps(item["rawName"], ensure_ascii=True)
            core = json.dumps(item["coreName"], ensure_ascii=True)
            print(f"{index:03d} id={item['geonameId']} lang={item['language']} code={item['featureCode']} "
                  f"primary={primary} name={name} core={core} field-isolated={'PASS' if valid else 'FAIL'}")
    print(f"\nSaved {DATA_DIR / 'qa-samples.json'}")


if __name__ == "__main__":
    main()
