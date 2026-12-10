#!/usr/bin/env python3
"""Build public JSON for the curling directory from the project CSVs.

Privacy: personal contacts are never written to the public JSON.
- If contact_type == "personal", public_email/public_phone are blanked.
- contact_name/contact_role are never output.
- The free-text notes field is never output (it may contain personal
  contact details after the enrichment pass).

Handles both the original 12-column clubs CSV and the enriched
17-column schema (extra columns are optional).
"""
import csv
import json
import pathlib
import collections
import datetime

HERE = pathlib.Path(__file__).resolve().parent
FILES = HERE.parent / "files"
CLUBS_CSV = FILES / "canada-curling-clubs.csv"
GROUPS_CSV = FILES / "facebook-curling-groups.csv"
DATA_DIR = HERE / "data"


def clean(v):
    return (v or "").strip()


def normalize_url(v):
    v = clean(v)
    if not v:
        return ""
    if v.startswith(("http://", "https://")):
        return v
    # Bare domain like example.ca or www.example.ca/path
    if "." in v.split("/")[0] and " " not in v:
        return "https://" + v
    return ""


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    withheld = 0
    clubs = []
    with CLUBS_CSV.open(newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            contact_type = clean(row.get("contact_type")).lower()
            email = clean(row.get("public_email"))
            phone = clean(row.get("public_phone"))
            if contact_type == "personal":
                withheld += bool(email) + bool(phone)
                email = ""
                phone = ""
            clubs.append({
                "name": clean(row.get("club_name")),
                "entity_type": clean(row.get("entity_type")),
                "province": clean(row.get("province_territory")),
                "city": clean(row.get("city")),
                "address": clean(row.get("street_address")),
                "website": normalize_url(row.get("website")),
                "email": email,
                "phone": phone,
                "verification": clean(row.get("verification_status")),
                "source_name": clean(row.get("source_name")),
                "source_url": normalize_url(row.get("source_url")),
            })
    clubs.sort(key=lambda c: (c["province"], c["city"], c["name"]))

    groups = []
    if GROUPS_CSV.exists():
        with GROUPS_CSV.open(newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                try:
                    members = int(float(clean(row.get("member_count")) or 0))
                except ValueError:
                    members = 0
                groups.append({
                    "name": clean(row.get("group_name")),
                    "url": normalize_url(row.get("group_url")),
                    "visibility": clean(row.get("visibility")),
                    "member_count": members,
                    "focus": clean(row.get("focus")),
                    "geography": clean(row.get("likely_geography")),
                })
    groups.sort(key=lambda g: (-g["member_count"], g["name"].lower()))

    by_province = collections.Counter(c["province"] for c in clubs)
    stats = {
        "generated": datetime.date.today().isoformat(),
        "club_count": len(clubs),
        "group_count": len(groups),
        "with_website": sum(1 for c in clubs if c["website"]),
        "with_email": sum(1 for c in clubs if c["email"]),
        "with_phone": sum(1 for c in clubs if c["phone"]),
        "with_address": sum(1 for c in clubs if c["address"]),
        "personal_contact_fields_withheld": withheld,
        "by_province": dict(sorted(by_province.items())),
        "by_verification": dict(collections.Counter(c["verification"] for c in clubs)),
    }

    (DATA_DIR / "clubs.json").write_text(json.dumps(clubs, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "groups.json").write_text(json.dumps(groups, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"clubs: {len(clubs)}  groups: {len(groups)}")
    print(f"with website/email/phone/address: {stats['with_website']}/{stats['with_email']}/{stats['with_phone']}/{stats['with_address']}")
    print(f"personal contact fields withheld: {withheld}")
    print(f"wrote {DATA_DIR}/clubs.json, groups.json, stats.json")


if __name__ == "__main__":
    main()
