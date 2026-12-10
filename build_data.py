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
CLUBS_CSV = FILES / "north-america-curling-clubs.csv"
GROUPS_CSV = FILES / "facebook-curling-groups.csv"
DATA_DIR = HERE / "data"
GEOCODE_CACHE = HERE.parent / "hidden_files" / "geocode-cache.json"
GEOCODE_CACHE_US = HERE.parent / "hidden_files" / "north-america" / "geocode-cache-us.json"
CITY_COORDS = DATA_DIR / "city-coords.json"
CLUB_ATTRIBUTES = DATA_DIR / "club-attributes.json"
STORES_CSV = FILES / "curling-equipment-stores.csv"
STORES_GEOCODE_CACHE = HERE.parent / "hidden_files" / "stores-geocode-cache.json"
# Approximate province/territory centroids, last-resort map placement only.
PROVINCE_CENTROIDS = {
    "Alberta": (54.5, -115.0), "British Columbia": (54.0, -125.0),
    "Manitoba": (54.0, -98.0), "New Brunswick": (46.6, -66.2),
    "Newfoundland and Labrador": (52.9, -57.7), "Nova Scotia": (45.2, -63.1),
    "Northwest Territories": (66.0, -120.0), "Nunavut": (70.0, -88.0),
    "Ontario": (50.0, -86.0), "Prince Edward Island": (46.4, -63.3),
    "Quebec": (53.0, -72.0), "Saskatchewan": (52.9, -106.4),
    "Yukon": (63.5, -135.5),
    # US state / Mexican state centroids, last-resort only.
    "New Jersey": (40.2, -74.7), "New York": (43.0, -75.5),
    "North Dakota": (47.5, -100.5), "Estado de México": (19.3, -99.6),
}
ATTRIBUTE_FIELDS = ["sheets", "learn_to_curl", "wheelchair", "stick_curling", "rentals", "rental_type"]


def load_json(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def geocode_key(address, city, province, country="Canada"):
    return " ".join(f"{address}, {city}, {province}, {country}".lower().split())


def legacy_geocode_key(address, city, province):
    return " ".join(f"{address}, {city}, {province}".lower().split())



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
    geocodes = load_json(GEOCODE_CACHE, {})
    geocodes.update(load_json(GEOCODE_CACHE_US, {}))
    city_coords = load_json(CITY_COORDS, {})
    attributes = load_json(CLUB_ATTRIBUTES, {})
    with CLUBS_CSV.open(newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            contact_type = clean(row.get("contact_type")).lower()
            email = clean(row.get("public_email"))
            phone = clean(row.get("public_phone"))
            if contact_type == "personal":
                withheld += bool(email) + bool(phone)
                email = ""
                phone = ""
            name = clean(row.get("club_name"))
            city = clean(row.get("city"))
            province = clean(row.get("province_territory"))
            country = clean(row.get("country")) or "Canada"
            address = clean(row.get("street_address"))
            # Coordinates: address geocode > city centroid > province centroid.
            lat = lng = None
            precision = "province"
            geo = (geocodes.get(geocode_key(address, city, province, country))
                   or geocodes.get(legacy_geocode_key(address, city, province))) if address else None
            chosen = ((geo or {}).get("chosen") or (geo or {}).get("result")) if isinstance(geo, dict) else None
            if chosen and chosen.get("lat") is not None:
                lat, lng = chosen["lat"], chosen["lng"]
                precision = chosen.get("precision") or "address"
            elif f"{city}|{province}|{country}" in city_coords:
                lat, lng = city_coords[f"{city}|{province}|{country}"]
                precision = "city"
            elif f"{city}|{province}" in city_coords:
                lat, lng = city_coords[f"{city}|{province}"]
                precision = "city"
            elif province in PROVINCE_CENTROIDS:
                lat, lng = PROVINCE_CENTROIDS[province]
            seeded = attributes.get(f"{name}|{city}|{province}", {})
            # CSV columns win over seeded values when present.
            def attr(field):
                raw = clean(row.get(field))
                if raw:
                    if field == "sheets":
                        try:
                            return int(raw)
                        except ValueError:
                            return None
                    return raw.lower() in ("1", "true", "yes", "y")
                return seeded.get(field)
            clubs.append({
                "name": name,
                "entity_type": clean(row.get("entity_type")),
                "province": province,
                "country": country,
                "city": city,
                "address": address,
                "lat": lat,
                "lng": lng,
                "coord_precision": precision,
                **{field: attr(field) for field in ATTRIBUTE_FIELDS},
                "website": normalize_url(row.get("website")),
                "email": email,
                "phone": phone,
                "verification": clean(row.get("verification_status")),
                "source_name": clean(row.get("source_name")),
                "source_url": normalize_url(row.get("source_url")),
            })
    country_order = {"Canada": 0, "USA": 1, "Mexico": 2}
    clubs.sort(key=lambda c: (country_order.get(c["country"], 9), c["province"], c["city"], c["name"]))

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

    stores = []
    store_geo = load_json(STORES_GEOCODE_CACHE, {})
    if STORES_CSV.exists():
        with STORES_CSV.open(newline="", encoding="utf-8-sig") as f:
            for row in csv.DictReader(f):
                name, city = clean(row.get("store_name")), clean(row.get("city"))
                province, country = clean(row.get("province_state")), clean(row.get("country"))
                address, stype = clean(row.get("street_address")), clean(row.get("type"))
                lat = lng = None; precision = "none"
                if stype != "online_only" and address:
                    geo = store_geo.get(geocode_key(address, city, province, country)) or {}
                    res = geo.get("result") if isinstance(geo, dict) else None
                    if res and res.get("lat") is not None:
                        lat, lng, precision = res["lat"], res["lng"], res.get("precision") or "address"
                    elif f"{city}|{province}|{country}" in city_coords:
                        lat, lng = city_coords[f"{city}|{province}|{country}"]; precision = "city"
                    elif f"{city}|{province}" in city_coords:
                        lat, lng = city_coords[f"{city}|{province}"]; precision = "city"
                stores.append({"name": name, "type": stype, "country": country,
                    "province": province, "city": city, "address": address,
                    "lat": lat, "lng": lng, "coord_precision": precision,
                    "website": normalize_url(row.get("website")),
                    "email": clean(row.get("public_email")), "phone": clean(row.get("public_phone")),
                    "brands": clean(row.get("brands_carried")),
                    "source_url": normalize_url(row.get("source_url"))})
    by_province = collections.Counter(c["province"] for c in clubs)
    by_country = collections.Counter(c["country"] for c in clubs)
    by_province_by_country = {}
    for country in by_country:
        by_province_by_country[country] = dict(sorted(
            collections.Counter(c["province"] for c in clubs if c["country"] == country).items()))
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
        "by_country": dict(by_country),
        "by_province_by_country": by_province_by_country,
        "by_verification": dict(collections.Counter(c["verification"] for c in clubs)),
        "coord_precision": dict(collections.Counter(c["coord_precision"] for c in clubs)),
        "sheets_known": sum(1 for c in clubs if c["sheets"]),
        "rentals_confirmed": sum(1 for c in clubs if c["rentals"] is True),
        "store_count": len(stores),
        "stores_physical": sum(1 for s_ in stores if s_["lat"] is not None),
        "stores_by_country": dict(collections.Counter(s_["country"] for s_ in stores)),
        "stores_by_type": dict(collections.Counter(s_["type"] for s_ in stores)),
    }

    (DATA_DIR / "clubs.json").write_text(json.dumps(clubs, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "stores.json").write_text(json.dumps(stores, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "groups.json").write_text(json.dumps(groups, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"clubs: {len(clubs)}  groups: {len(groups)}")
    print(f"with website/email/phone/address: {stats['with_website']}/{stats['with_email']}/{stats['with_phone']}/{stats['with_address']}")
    print(f"personal contact fields withheld: {withheld}")
    print(f"stores: {len(stores)} physical-pinned: {stats['stores_physical']} rentals confirmed: {stats['rentals_confirmed']}")
    print(f"wrote {DATA_DIR}/clubs.json, groups.json, stores.json, stats.json")


if __name__ == "__main__":
    main()
