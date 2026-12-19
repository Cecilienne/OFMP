#!/usr/bin/env python3
"""Extract a compact, name-only historical Chinese admin set from TGAZ.

Usage:
  python scripts/name-generator/import-tgaz-history.py path/to/tgaz_bak_2018.zip

The input archive is intentionally not bundled with the app. Only this curated
CC0 name-only extract is checked in under data/historical-cn-admin.json.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "outputs" / "name"
OUTPUT = ROOT / "data" / "historical-cn-admin.json"
ALLOWED_TYPES = {
    "county", "prefecture", "commandery", "region", "department", "circuit",
    "sub-prefecture", "independent prefecture", "superior prefecture", "province",
    "county-level district", "prefecture-level district", "capital district",
}
TYPE_SUFFIXES = {
    "county": ("县",),
    "prefecture": ("府", "州"),
    "commandery": ("郡",),
    "region": ("州",),
    "department": ("州", "府", "厅"),
    "circuit": ("路", "道"),
    "sub-prefecture": ("州", "厅"),
    "independent prefecture": ("州",),
    "superior prefecture": ("府", "州"),
    "province": ("省",),
    "county-level district": ("区", "县"),
    "prefecture-level district": ("区", "府"),
}
CHINESE_GEO_BOUNDS = (73.0, 135.0, 17.0, 54.0)
BRACKETS = re.compile(r"\([^)]*\)|（[^）]*）|\[[^\]]*\]|［[^］]*］|【[^】]*】|\{[^}]*\}")
LEADING_NUMBER = re.compile(r"^\s*\d{1,10}\s*[-_.、:：#]")
TRAILING_NUMBER = re.compile(r"[-_.、:：#]\s*\d{1,10}\s*$")
HAN_RANGES = ((0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0xF900, 0xFAFF))


def sql_rows(statement: str):
    """Read MySQL INSERT tuples without splitting commas inside quoted values."""
    marker = statement.find(" VALUES ")
    if marker < 0:
        return
    i = marker + len(" VALUES ")
    while i < len(statement):
        while i < len(statement) and statement[i] != "(":
            i += 1
        if i >= len(statement):
            return
        i += 1
        fields, field = [], []
        quoted = False
        while i < len(statement):
            char = statement[i]
            if quoted:
                if char == "\\" and i + 1 < len(statement):
                    field.append(statement[i + 1])
                    i += 2
                    continue
                if char == "'":
                    if i + 1 < len(statement) and statement[i + 1] == "'":
                        field.append("'")
                        i += 2
                        continue
                    quoted = False
                    i += 1
                    continue
                field.append(char)
                i += 1
                continue
            if char == "'":
                quoted = True
                i += 1
            elif char == ",":
                fields.append("".join(field).strip())
                field = []
                i += 1
            elif char == ")":
                fields.append("".join(field).strip())
                yield fields
                i += 1
                break
            else:
                field.append(char)
                i += 1


def is_han_only(value: str) -> bool:
    return bool(value) and all(any(low <= ord(char) <= high for low, high in HAN_RANGES) for char in value)


def clean_name(value: str) -> str | None:
    value = unicodedata.normalize("NFKC", value).strip()
    value = BRACKETS.sub("", value)
    value = LEADING_NUMBER.sub("", value)
    value = TRAILING_NUMBER.sub("", value).strip()
    if not is_han_only(value) or not 2 <= len(value) <= 24:
        return None
    return value


def core_name(name: str, feature_type: str) -> str:
    for suffix in sorted(TYPE_SUFFIXES.get(feature_type, ()), key=len, reverse=True):
        if name.endswith(suffix) and len(name) - len(suffix) >= 2:
            return name[:-len(suffix)]
    return name


def read_rows(archive: zipfile.ZipFile, table: str):
    pattern = re.compile(rf"INSERT INTO `{re.escape(table)}`")
    for raw_line in archive.open("tgaz_bak_2018.sql"):
        # The legacy MySQL backup contains a few malformed bytes in comments
        # and transliterations. Replacement characters are rejected by the
        # strict Han-only name cleaner, while valid Chinese remains intact.
        line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
        if pattern.match(line):
            yield from sql_rows(line)


def main() -> None:
    global ROOT, OUTPUT
    parser = argparse.ArgumentParser(description="Import historical Chinese admin names into a name-data project.")
    parser.add_argument("archive", type=Path)
    parser.add_argument("--project-root", type=Path, default=ROOT)
    args = parser.parse_args()
    ROOT = args.project_root.resolve()
    OUTPUT = ROOT / "data" / "historical-cn-admin.json"
    archive_path = args.archive
    feature_types: dict[str, str] = {}
    places: dict[str, tuple[str, str, str, str]] = {}

    with zipfile.ZipFile(archive_path) as archive:
        if "tgaz_bak_2018.sql" not in archive.namelist():
            raise ValueError("Expected tgaz_bak_2018.sql in the TGAZ backup ZIP")
        for row in read_rows(archive, "ftype"):
            if len(row) > 6:
                feature_types[row[0]] = row[4].strip()
        for row in read_rows(archive, "placename"):
            # TGAZ placename fields: ID, feature type, end year, longitude, latitude.
            if len(row) > 15:
                places[row[0]] = (row[2], row[10], row[14], row[15])

        names: dict[tuple[str, str], set[str]] = defaultdict(set)
        for row in read_rows(archive, "spelling"):
            # TGAZ script_id 2 is Simplified Chinese; written_form is field 4.
            if len(row) < 4 or row[2] != "2":
                continue
            place = places.get(row[1])
            feature_type = feature_types.get(place[0]) if place else None
            if feature_type not in ALLOWED_TYPES:
                continue
            try:
                if int(place[1]) >= 1949:
                    continue
                longitude, latitude = float(place[2]), float(place[3])
            except (TypeError, ValueError):
                continue
            west, east, south, north = CHINESE_GEO_BOUNDS
            if not (west <= longitude <= east and south <= latitude <= north):
                continue
            raw_name = clean_name(row[3])
            if not raw_name:
                continue
            core = core_name(raw_name, feature_type)
            if len(core) < 2:
                continue
            names[(raw_name, core)].add(feature_type)

    records = []
    for (raw_name, core), types in sorted(names.items()):
        # Each distinct normalized name gets one count. Historical time slices
        # and duplicate spellings do not inflate its character weight.
        style = "regional" if any(marker in raw_name for marker in ("自治", "族", "土司", "羁縻")) else "han"
        records.append({
            "rawName": raw_name,
            "coreName": core,
            "frequency": 1,
            "nameStyle": style,
            "featureTypes": sorted(types),
            "historicalTrainingOnly": True,
        })

    document = {
        "meta": {
            "source": "TGAZ 2018 backup, Harvard Dataverse DOI 10.7910/DVN/H3OB28",
            "license": "CC0 1.0",
            "dataSelection": "Simplified Chinese spellings; historical administrative place records ending before 1949; county, prefecture, commandery, region, department, circuit and related administrative types; approximate China coordinate bounds; names only",
            "deduplication": "One count per normalized rawName/coreName pair, irrespective of repeated TGAZ time slices or duplicate spellings",
            "recordCount": len(records),
            "typeCounts": {
                feature_type: sum(feature_type in record["featureTypes"] for record in records)
                for feature_type in sorted(ALLOWED_TYPES)
            },
        },
        "records": records,
    }
    OUTPUT.write_text(json.dumps(document, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(records):,} unique historic name forms to {OUTPUT} ({OUTPUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
