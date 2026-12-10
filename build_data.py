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
import re
import unicodedata

HERE = pathlib.Path(__file__).resolve().parent
FILES = HERE.parent / "files"
CLUBS_CSV = FILES / "north-america-europe-curling-clubs.csv"
GROUPS_CSV = FILES / "facebook-curling-groups.csv"
DATA_DIR = HERE / "data"
GEOCODE_CACHE = HERE.parent / "hidden_files" / "geocode-cache.json"
GEOCODE_CACHE_US = HERE.parent / "hidden_files" / "north-america" / "geocode-cache-us.json"
GEOCODE_CACHE_EUROPE = HERE.parent / "hidden_files" / "europe" / "geocode-cache.json"
CITY_COORDS = DATA_DIR / "city-coords.json"
CLUB_ATTRIBUTES = DATA_DIR / "club-attributes.json"
STORES_CSV = FILES / "curling-equipment-stores.csv"
BONSPIELS_CSV = FILES / "bonspiels.csv"  # may not exist yet; empty-safe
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
    # Scottish Curling RCCC areas (most Scottish clubs list area, not city).
    "Area 1 (Ayrshire)": (55.45, -4.6),
    "Area 2 (Galloway & Rhins of Galloway)": (54.9, -4.7),
    "Area 3 (Dumfriesshire & Stewartry)": (55.1, -3.8),
    "Area 4 (Border)": (55.55, -2.8),
    "Area 5 (Argyll & Renfrewshire)": (56.0, -5.0),
    "Area 6 (Bigar District & Upper Clydesdale, Lanarkshire)": (55.65, -3.8),
    "Area 7 (Dunbartonshire & Glasgow)": (55.95, -4.45),
    "Area 8 (East Lothian, Midlothian, Peeblesshire)": (55.85, -3.1),
    "Area 9 (Central, Forth & Endrick, Stirlingshire, West Lothian)": (56.05, -4.0),
    "Area 10 (Cupar, East of Fife, West of Fife, Loch Leven)": (56.25, -3.1),
    "Area 11 (Atholl, Breadalbane, Perth & District, Strathmore, Upper Strathearn)": (56.55, -3.9),
    "Area 12 (Angus, Dundee & District, North and South Esk, North-Eastern)": (56.7, -2.7),
    "Area 13 (Grampian, Inverness, Moray, Ross & Cromarty, Sutherland)": (57.6, -4.2),
}
# Country centroids, last-resort map placement only (precision "country").
COUNTRY_CENTROIDS = {
    "Canada": (56.1, -106.3), "USA": (39.8, -98.6), "Mexico": (23.6, -102.6),
    "Scotland": (57.0, -4.2), "England": (52.6, -1.5), "Wales": (52.4, -3.7),
    "Ireland": (53.4, -8.2), "Sweden": (62.0, 15.0), "Norway": (64.5, 11.5),
    "Denmark": (56.2, 10.0), "Finland": (63.2, 26.0), "Iceland": (65.0, -18.7),
    "Switzerland": (46.8, 8.2), "Germany": (51.1, 10.4), "Austria": (47.6, 14.1),
    "Netherlands": (52.2, 5.3), "Belgium": (50.6, 4.6), "Luxembourg": (49.8, 6.1),
    "France": (46.6, 2.5), "Italy": (42.8, 12.8), "Spain": (40.2, -3.6),
    "Andorra": (42.55, 1.6), "Croatia": (45.3, 16.4), "Slovenia": (46.1, 15.0),
    "Serbia": (44.0, 20.8), "Bosnia and Herzegovina": (43.9, 17.7),
    "Czechia": (49.8, 15.5), "Poland": (52.1, 19.4), "Hungary": (47.2, 19.5),
    "Slovakia": (48.7, 19.7), "Romania": (45.9, 25.0), "Bulgaria": (42.8, 25.5),
    "Estonia": (58.7, 25.0), "Latvia": (56.9, 24.9), "Lithuania": (56.0, 23.9),
    "Russia": (60.0, 90.0), "Belarus": (53.7, 27.9), "Ukraine": (49.0, 31.5),
    "Kazakhstan": (48.2, 66.9), "Monaco": (43.74, 7.42), "Turkey": (39.0, 35.2),
}
NORTH_AMERICA = {"Canada", "USA", "Mexico"}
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


MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
               "July", "August", "September", "October", "November",
               "December"]


def parse_month(value):
    """Recurring month as 1-12 from a number, name, or abbreviation."""
    v = clean(value).lower().rstrip(".")
    if not v:
        return None
    if v.isdigit() and 1 <= int(v) <= 12:
        return int(v)
    for i, name in enumerate(MONTH_NAMES, 1):
        if v == name.lower() or v == name[:3].lower():
            return i
    return None


def valid_iso_date(value):
    v = clean(value)
    try:
        return datetime.date.fromisoformat(v).isoformat() if v else ""
    except ValueError:
        return ""


def normalize_match_text(value):
    """Loose club/city matching: case, accents, punctuation, and the
    generic 'curling club/club' suffix are ignored."""
    text = unicodedata.normalize("NFKD", clean(value).lower().replace("&", " and "))
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r"[^a-z0-9]+", " ", text).strip()
    text = re.sub(r"\b(curling club|curling|club)$", "", text).strip()
    text = re.sub(r"\band\b", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def load_bonspiels(clubs, city_coords):
    """Ingest files/bonspiels.csv if present (empty list if not).

    Coordinates: matching directory club (host_club + city) first, then
    the city centroid from city-coords.json, else null. The free-text
    notes column is never published (it may hold personal contacts).
    """
    if not BONSPIELS_CSV.exists():
        return []
    by_name_city = {}
    by_name = {}
    by_city_province = {}
    for club in clubs:
        if club["lat"] is None:
            continue
        by_name_city.setdefault(
            (normalize_match_text(club["name"]),
             normalize_match_text(club["city"])), club)
        by_name.setdefault(normalize_match_text(club["name"]), []).append(club)
        by_city_province.setdefault(
            (normalize_match_text(club["city"]), club["province"]),
            []).append(club)
    bonspiels = []
    with BONSPIELS_CSV.open(newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            name = clean(row.get("bonspiel_name"))
            if not name:
                continue
            host = clean(row.get("host_club"))
            city = clean(row.get("city"))
            province = clean(row.get("province_state"))
            country = clean(row.get("country"))
            start = valid_iso_date(row.get("start_date"))
            end = valid_iso_date(row.get("end_date"))
            month = parse_month(row.get("recurring_month"))
            if month is None and start:
                month = int(start[5:7])
            lat = lng = None
            precision = "none"
            match = by_name_city.get(
                (normalize_match_text(host), normalize_match_text(city)))
            if match is None:
                same_name = by_name.get(normalize_match_text(host), [])
                if len(same_name) == 1:
                    match = same_name[0]
                elif len(same_name) > 1 and province:
                    in_province = [c for c in same_name
                                   if c["province"] == province]
                    if len(in_province) == 1:
                        match = in_province[0]
            if match is not None:
                lat, lng, precision = match["lat"], match["lng"], "club"
            if lat is None and host and province:
                # Host given as a short name / town (city column blank):
                # a club in that town+province gives a city-level pin.
                in_town = by_city_province.get(
                    (normalize_match_text(host), province), [])
                if in_town:
                    lat, lng, precision = \
                        in_town[0]["lat"], in_town[0]["lng"], "city"
            if lat is None and f"{city}|{province}|{country}" in city_coords:
                lat, lng = city_coords[f"{city}|{province}|{country}"]
                precision = "city"
            if lat is None and f"{city}|{province}" in city_coords:
                lat, lng = city_coords[f"{city}|{province}"]
                precision = "city"
            bonspiels.append({
                "name": name,
                "host_club": host,
                "city": city,
                "province": province,
                "country": country,
                "start_date": start,
                "end_date": end,
                "recurring_month": MONTH_NAMES[month - 1] if month else "",
                "month": month,
                "category": clean(row.get("category")),
                "entry_fee": clean(row.get("entry_fee")),
                "website_url": normalize_url(row.get("website_url")),
                "source_url": normalize_url(row.get("source_url")),
                "last_checked": valid_iso_date(row.get("last_checked")),
                "lat": lat,
                "lng": lng,
                "coord_precision": precision,
            })
    bonspiels.sort(key=lambda b: (
        b["start_date"] or "9999", b["month"] or 99,
        b["country"], b["province"], b["city"], b["name"].lower()))
    return bonspiels


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    withheld = 0
    clubs = []
    geocodes = load_json(GEOCODE_CACHE, {})
    geocodes.update(load_json(GEOCODE_CACHE_US, {}))
    geocodes.update(load_json(GEOCODE_CACHE_EUROPE, {}))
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
            elif country in COUNTRY_CENTROIDS:
                lat, lng = COUNTRY_CENTROIDS[country]
                precision = "country"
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
    clubs.sort(key=lambda c: (0 if c["country"] in NORTH_AMERICA else 1, c["country"], c["province"], c["city"], c["name"]))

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
    bonspiels = load_bonspiels(clubs, city_coords)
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
        "by_continent": {
            "North America": sum(n for ctry, n in by_country.items() if ctry in NORTH_AMERICA),
            "Europe": sum(n for ctry, n in by_country.items() if ctry not in NORTH_AMERICA),
        },
        "by_province_by_country": by_province_by_country,
        "by_verification": dict(collections.Counter(c["verification"] for c in clubs)),
        "coord_precision": dict(collections.Counter(c["coord_precision"] for c in clubs)),
        "sheets_known": sum(1 for c in clubs if c["sheets"]),
        "rentals_confirmed": sum(1 for c in clubs if c["rentals"] is True),
        "store_count": len(stores),
        "stores_physical": sum(1 for s_ in stores if s_["lat"] is not None),
        "stores_by_country": dict(collections.Counter(s_["country"] for s_ in stores)),
        "stores_by_type": dict(collections.Counter(s_["type"] for s_ in stores)),
        "bonspiel_count": len(bonspiels),
        "bonspiels_with_coords": sum(1 for b in bonspiels if b["lat"] is not None),
        "bonspiels_by_country": dict(collections.Counter(
            b["country"] for b in bonspiels if b["country"])),
    }

    (DATA_DIR / "clubs.json").write_text(json.dumps(clubs, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "stores.json").write_text(json.dumps(stores, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "bonspiels.json").write_text(json.dumps(bonspiels, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "groups.json").write_text(json.dumps(groups, ensure_ascii=False), encoding="utf-8")
    (DATA_DIR / "stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"clubs: {len(clubs)}  groups: {len(groups)}")
    print(f"with website/email/phone/address: {stats['with_website']}/{stats['with_email']}/{stats['with_phone']}/{stats['with_address']}")
    print(f"personal contact fields withheld: {withheld}")
    print(f"stores: {len(stores)} physical-pinned: {stats['stores_physical']} rentals confirmed: {stats['rentals_confirmed']}")
    print(f"bonspiels: {len(bonspiels)} "
          f"({'from ' + str(BONSPIELS_CSV) if BONSPIELS_CSV.exists() else 'no bonspiels.csv yet — empty list'}) "
          f"with coords: {stats['bonspiels_with_coords']}")
    print(f"wrote {DATA_DIR}/clubs.json, groups.json, stores.json, bonspiels.json, stats.json")


if __name__ == "__main__":
    main()
