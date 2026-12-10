#!/usr/bin/env python3
"""Canadian Curling Clubs directory + club-site hosting.

Python standard library only. Serves the static directory at BASE_DOMAIN,
club sites at <slug>.<BASE_DOMAIN> (with /club/<slug> fallback), and a small
JSON API for creating club sites. New club sites are pending until approved
with the ADMIN_TOKEN, to prevent impersonation and spam.

Environment:
  BASE_DOMAIN    Base domain (default: curling.boozedonkey.com;
                 production: curling.com)
  PORT           Listen port (default: 3002)
  HOST           Bind address (default: 127.0.0.1)
  ADMIN_TOKEN    Enables POST /api/admin/approve when set
  CLUBSITES_DB   SQLite path (default: clubsites.db beside this file)
  NEWS_FEEDS     Comma-separated RSS feeds, each "Name=https://…" or a
                 plain URL; append "|filter" to keep only items that
                 mention curling (for general sports feeds)
  NEWS_CACHE_MINUTES  News cache TTL in minutes (default: 30)
  NEWS_CACHE_FILE     News cache path (default: news_cache.json beside
                 this file; never ship/commit it)
"""

import hashlib
import hmac
import html
import json
import os
import re
import sqlite3
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
BASE_DOMAIN = os.environ.get("BASE_DOMAIN", "curling.boozedonkey.com").strip().lower().strip(".")
PORT = int(os.environ.get("PORT", "3002"))
HOST = os.environ.get("HOST", "127.0.0.1")
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "")
DB_PATH = Path(os.environ.get("CLUBSITES_DB", str(ROOT / "clubsites.db")))

RESERVED_SLUGS = {
    "www", "api", "admin", "mail", "curling", "directory", "clubs", "club",
    "create", "login", "signup", "register", "account", "dashboard",
    "support", "help", "about", "contact", "blog", "news", "static",
    "assets", "data", "ftp", "smtp", "pop", "imap", "webmail", "ns1", "ns2",
    "test", "staging", "dev", "beta", "app", "portal", "members", "member",
    "bonspiels", "leagues", "search", "canada", "root", "system", "null",
}
SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_BODY = 64 * 1024

STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/create.html": ("create.html", "text/html; charset=utf-8"),
    "/newsletter.html": ("newsletter.html", "text/html; charset=utf-8"),
    "/newsletter.js": ("newsletter.js", "text/javascript; charset=utf-8"),
    "/newsletter-issue-01.html": ("newsletter-issue-01.html", "text/html; charset=utf-8"),
    "/create.js": ("create.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/news.js": ("news.js", "text/javascript; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/data/clubs.json": ("data/clubs.json", "application/json; charset=utf-8"),
    "/data/groups.json": ("data/groups.json", "application/json; charset=utf-8"),
    "/data/stores.json": ("data/stores.json", "application/json; charset=utf-8"),
    "/data/stats.json": ("data/stats.json", "application/json; charset=utf-8"),
    "/data/city-coords.json": ("data/city-coords.json", "application/json; charset=utf-8"),
    "/data/club-attributes.json": ("data/club-attributes.json", "application/json; charset=utf-8"),
    "/vendor/leaflet/leaflet.css": ("vendor/leaflet/leaflet.css", "text/css; charset=utf-8"),
    "/vendor/leaflet/leaflet.js": ("vendor/leaflet/leaflet.js", "text/javascript; charset=utf-8"),
    "/vendor/leaflet/MarkerCluster.css": ("vendor/leaflet/MarkerCluster.css", "text/css; charset=utf-8"),
    "/vendor/leaflet/MarkerCluster.Default.css": ("vendor/leaflet/MarkerCluster.Default.css", "text/css; charset=utf-8"),
    "/vendor/leaflet/leaflet.markercluster.js": ("vendor/leaflet/leaflet.markercluster.js", "text/javascript; charset=utf-8"),
    "/vendor/leaflet/images/marker-icon.png": ("vendor/leaflet/images/marker-icon.png", "image/png"),
    "/vendor/leaflet/images/marker-icon-2x.png": ("vendor/leaflet/images/marker-icon-2x.png", "image/png"),
    "/vendor/leaflet/images/marker-shadow.png": ("vendor/leaflet/images/marker-shadow.png", "image/png"),
    "/vendor/leaflet/images/layers.png": ("vendor/leaflet/images/layers.png", "image/png"),
    "/vendor/leaflet/images/layers-2x.png": ("vendor/leaflet/images/layers-2x.png", "image/png"),
}

FIELD_LIMITS = {
    "club_name": 120, "city": 80, "province": 60, "contact_email": 254,
    "tagline": 160, "about": 4000, "website": 300, "phone": 40,
}

# ---------------------------------------------------------------------------
# Curling news (RSS headline aggregation)
#
# Headlines, short summaries, source attribution and links only — full
# article text and images are never republished. Default feeds were
# verified to exist as RSS on 2026-12-09. CBC's feed description says
# "FOR PERSONAL USE ONLY"; check each provider's terms before public
# launch and drop a feed via NEWS_FEEDS if needed.
# ---------------------------------------------------------------------------

# (source name, feed URL, keep only items mentioning curling)
DEFAULT_NEWS_FEEDS = [
    ("World Curling", "https://worldcurling.org/feed/", False),
    ("Curling Canada", "https://www.curling.ca/feed/", False),
    # CBC publishes a dedicated curling feed, so no keyword filter needed.
    # The general CBC sports feed (…/rss-sports) can be swapped in via
    # NEWS_FEEDS with a "|filter" suffix.
    ("CBC Curling", "https://www.cbc.ca/webfeed/rss/rss-sports-curling", False),
]
NEWS_CACHE_PATH = Path(os.environ.get(
    "NEWS_CACHE_FILE", str(ROOT / "news_cache.json")))
try:
    NEWS_CACHE_SECONDS = max(0, int(os.environ.get("NEWS_CACHE_MINUTES", "30"))) * 60
except ValueError:
    NEWS_CACHE_SECONDS = 30 * 60
NEWS_MAX_ITEMS = 30
NEWS_FETCH_TIMEOUT = 8
NEWS_MAX_FEED_BYTES = 2 * 1024 * 1024
_news_lock = threading.Lock()
_news_cache = {"items": None, "fetched_at": 0.0}


def parse_news_feeds(value):
    """Parse NEWS_FEEDS: comma-separated Name=url[|filter] or plain URLs."""
    feeds = []
    for entry in (value or "").split(","):
        entry = entry.strip()
        if not entry:
            continue
        filter_curling = False
        if entry.endswith("|filter"):
            filter_curling = True
            entry = entry[: -len("|filter")].strip()
        if "=" in entry and not entry.lower().startswith(("http://", "https://")):
            name, url = entry.split("=", 1)
            name, url = name.strip(), url.strip()
        else:
            url = entry
            name = urlparse(url).netloc or url
        if urlparse(url).scheme in ("http", "https") and name:
            feeds.append((name, url, filter_curling))
    return feeds


def news_feeds():
    override = os.environ.get("NEWS_FEEDS", "").strip()
    if override:
        parsed = parse_news_feeds(override)
        if parsed:
            return parsed
    return list(DEFAULT_NEWS_FEEDS)


def _local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def _child_text(elem, names):
    for child in elem:
        if _local(child.tag) in names:
            text = "".join(child.itertext()).strip()
            if text:
                return text
    return ""


def _item_link(elem):
    for child in elem:
        if _local(child.tag) != "link":
            continue
        href = (child.get("href") or "").strip()  # Atom style
        rel = (child.get("rel") or "alternate").strip().lower()
        if href and rel in ("alternate", ""):
            return href
        text = "".join(child.itertext()).strip()  # RSS style
        if text:
            return text
    return ""


def _parse_date(value):
    value = (value or "").strip()
    if not value:
        return None
    try:
        dt = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def clean_summary(raw, limit=200):
    text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", raw or "")
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    text = html.unescape(text)
    # WordPress feeds append "The post … appeared first on …" boilerplate.
    text = re.split(r"\s*The post .+? appeared first on ", text)[0]
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > limit:
        text = text[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:") + "…"
    return text


def parse_rss(xml_bytes, source, filter_curling=False):
    """Parse RSS 2.0 / Atom bytes into news item dicts (newest first)."""
    root = ET.fromstring(xml_bytes)
    items = []
    for elem in root.iter():
        if _local(elem.tag) not in ("item", "entry"):
            continue
        title = re.sub(r"\s+", " ", _child_text(elem, {"title"})).strip()
        link = _item_link(elem)
        if not title or urlparse(link).scheme not in ("http", "https"):
            continue
        summary = clean_summary(
            _child_text(elem, {"description", "summary", "content", "encoded"}))
        categories = [
            "".join(c.itertext()).strip()
            for c in elem if _local(c.tag) in ("category", "subject")
        ]
        if filter_curling:
            haystack = " ".join([title, summary] + categories).lower()
            if "curling" not in haystack:
                continue
        published = _parse_date(_child_text(
            elem, {"pubdate", "published", "updated", "date"}))
        items.append({
            "title": title,
            "link": link,
            "source": source,
            "published": published.isoformat() if published else None,
            "summary": summary,
            "_ts": published.timestamp() if published else 0.0,
        })
    items.sort(key=lambda i: i["_ts"], reverse=True)
    return items


def fetch_feed(name, url, filter_curling):
    request = urllib.request.Request(url, headers={
        "User-Agent": (
            "CurlingDirectory/1.0 "
            f"(+https://{BASE_DOMAIN}/; RSS headline aggregation)"),
        "Accept": "application/rss+xml, application/atom+xml, "
                  "application/xml, text/xml;q=0.9, */*;q=0.5",
    })
    with urllib.request.urlopen(request, timeout=NEWS_FETCH_TIMEOUT) as resp:
        data = resp.read(NEWS_MAX_FEED_BYTES + 1)
    if len(data) > NEWS_MAX_FEED_BYTES:
        raise ValueError(f"feed larger than {NEWS_MAX_FEED_BYTES} bytes")
    return parse_rss(data, name, filter_curling)


def _merge_news(item_lists):
    seen, merged = set(), []
    for items in item_lists:
        for item in items:
            if item["link"] in seen:
                continue
            seen.add(item["link"])
            merged.append(item)
    merged.sort(key=lambda i: i.get("_ts", 0.0), reverse=True)
    return merged[:NEWS_MAX_ITEMS]


def _public_news(items, fetched_at, stale):
    return {
        "items": [
            {k: item.get(k) for k in
             ("title", "link", "source", "published", "summary")}
            for item in items
        ],
        "fetched_at": datetime.fromtimestamp(
            fetched_at, timezone.utc).isoformat() if fetched_at else None,
        "stale": bool(stale),
    }


def _load_news_disk_cache():
    try:
        data = json.loads(NEWS_CACHE_PATH.read_text(encoding="utf-8"))
        items = data["items"]
        for item in items:  # restore sort timestamps
            dt = _parse_date(item.get("published") or "")
            item["_ts"] = dt.timestamp() if dt else 0.0
        return items, float(data["fetched_at"])
    except (OSError, ValueError, KeyError, TypeError):
        return None, 0.0


def _save_news_disk_cache(items, fetched_at):
    try:
        NEWS_CACHE_PATH.write_text(json.dumps(
            {"items": _public_news(items, fetched_at, False)["items"],
             "fetched_at": fetched_at}), encoding="utf-8")
    except OSError:
        pass  # cache is best-effort; in-memory copy still serves


def get_news(now=None):
    """Return aggregated news, refreshing at most once per cache TTL.

    Serves stale cache when feeds fail; a single failing feed never
    breaks the response.
    """
    now = time.time() if now is None else now
    with _news_lock:
        if _news_cache["items"] is None:
            items, fetched_at = _load_news_disk_cache()
            if items is not None:
                _news_cache.update(items=items, fetched_at=fetched_at)
        cached, cached_at = _news_cache["items"], _news_cache["fetched_at"]
        if cached is not None and now - cached_at < NEWS_CACHE_SECONDS:
            return _public_news(cached, cached_at, stale=False)

        fetched_lists, failed_sources, successes = [], set(), 0
        for name, url, filter_curling in news_feeds():
            try:
                fetched_lists.append(fetch_feed(name, url, filter_curling))
                successes += 1
            except Exception as exc:  # per-feed isolation, by design
                print(f"news feed failed ({name}): {exc}")
                failed_sources.add(name)

        if successes:
            if failed_sources and cached:
                # Keep the failed feeds' last-known items alongside fresh ones.
                fetched_lists.append(
                    [i for i in cached if i.get("source") in failed_sources])
            items = _merge_news(fetched_lists)
            _news_cache.update(items=items, fetched_at=now)
            _save_news_disk_cache(items, now)
            return _public_news(items, now, stale=bool(failed_sources))
        if cached is not None:
            return _public_news(cached, cached_at, stale=True)
        return _public_news([], now, stale=True)


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS club_sites (
            slug TEXT PRIMARY KEY,
            club_name TEXT NOT NULL,
            city TEXT NOT NULL DEFAULT '',
            province TEXT NOT NULL DEFAULT '',
            contact_email TEXT NOT NULL,
            tagline TEXT NOT NULL DEFAULT '',
            about TEXT NOT NULL DEFAULT '',
            leagues_json TEXT NOT NULL DEFAULT '[]',
            bonspiels_json TEXT NOT NULL DEFAULT '[]',
            website TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            approved_at TEXT,
            sheets INTEGER,
            learn_to_curl INTEGER,
            wheelchair INTEGER,
            stick_curling INTEGER,
            rentals INTEGER
        )
        """
    )
    cols = {r[1] for r in conn.execute("PRAGMA table_info(club_sites)")}
    for col, decl in [("sheets", "INTEGER"), ("learn_to_curl", "INTEGER"),
                      ("wheelchair", "INTEGER"), ("stick_curling", "INTEGER"),
                      ("rentals", "INTEGER")]:
        if col not in cols:
            conn.execute(f"ALTER TABLE club_sites ADD COLUMN {col} {decl}")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS subscribers (
            email TEXT PRIMARY KEY,
            province TEXT NOT NULL DEFAULT '',
            consent_at TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'website'
        )
        """
    )
    conn.commit()
    return conn


def club_url(slug):
    return f"https://{slug}.{BASE_DOMAIN}/"


def public_record(row, full=True):
    rec = {
        "slug": row["slug"],
        "club_name": row["club_name"],
        "city": row["city"],
        "province": row["province"],
        "tagline": row["tagline"],
        "status": row["status"],
        "url": club_url(row["slug"]),
    }
    if full:
        rec.update({
            "contact_email": row["contact_email"],
            "about": row["about"],
            "leagues": json.loads(row["leagues_json"]),
            "bonspiels": json.loads(row["bonspiels_json"]),
            "website": row["website"],
            "phone": row["phone"],
            "sheets": row["sheets"],
            "learn_to_curl": bool(row["learn_to_curl"]) if row["learn_to_curl"] is not None else None,
            "wheelchair": bool(row["wheelchair"]) if row["wheelchair"] is not None else None,
            "stick_curling": bool(row["stick_curling"]) if row["stick_curling"] is not None else None,
            "rentals": bool(row["rentals"]) if row["rentals"] is not None else None,
            "created_at": row["created_at"],
        })
    return rec


def clean_list(value, field):
    if value is None:
        return []
    if isinstance(value, str):
        value = value.splitlines()
    if not isinstance(value, list) or len(value) > 30:
        raise ValueError(f"{field} must be a list of at most 30 items")
    items = []
    for item in value:
        if not isinstance(item, str):
            raise ValueError(f"{field} items must be strings")
        item = item.strip()
        if len(item) > 120:
            raise ValueError(f"{field} items must be at most 120 characters")
        if item:
            items.append(item)
    return items


def validate_submission(data):
    if not isinstance(data, dict):
        raise ValueError("JSON object required")
    out = {}
    for field, limit in FIELD_LIMITS.items():
        value = data.get(field, "")
        if value is None:
            value = ""
        if not isinstance(value, str):
            raise ValueError(f"{field} must be a string")
        value = value.strip()
        if len(value) > limit:
            raise ValueError(f"{field} must be at most {limit} characters")
        out[field] = value
    if not out["club_name"]:
        raise ValueError("club_name is required")
    if not EMAIL_RE.match(out["contact_email"]):
        raise ValueError("a valid contact_email is required")
    if out["website"]:
        parsed = urlparse(out["website"])
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("website must be an http(s) URL")
    slug = data.get("slug", "")
    if not isinstance(slug, str):
        raise ValueError("slug must be a string")
    slug = slug.strip().lower()
    if slug in RESERVED_SLUGS:
        raise ValueError("that subdomain is reserved")
    if not (3 <= len(slug) <= 40) or not SLUG_RE.match(slug) or "--" in slug:
        raise ValueError(
            "slug must be 3-40 lowercase letters, numbers or single hyphens, "
            "starting and ending with a letter or number"
        )
    out["slug"] = slug
    sheets = data.get("sheets")
    if sheets in (None, ""):
        out["sheets"] = None
    elif isinstance(sheets, bool) or not isinstance(sheets, int) or not (1 <= sheets <= 30):
        raise ValueError("sheets must be a whole number between 1 and 30")
    else:
        out["sheets"] = sheets
    for field in ("learn_to_curl", "wheelchair", "stick_curling", "rentals"):
        value = data.get(field)
        if value is None:
            out[field] = None
        elif isinstance(value, bool):
            out[field] = value
        else:
            raise ValueError(f"{field} must be true, false or omitted")
    out["leagues"] = clean_list(data.get("leagues"), "leagues")
    out["bonspiels"] = clean_list(data.get("bonspiels"), "bonspiels")
    return out


def esc(value):
    return html.escape(str(value or ""), quote=True)


def render_club_page(row):
    leagues = json.loads(row["leagues_json"])
    bonspiels = json.loads(row["bonspiels_json"])
    location = ", ".join(p for p in [row["city"], row["province"]] if p)

    def list_section(title, items):
        if not items:
            return ""
        lis = "".join(f"<li>{esc(i)}</li>" for i in items)
        return f"<section><h2>{esc(title)}</h2><ul>{lis}</ul></section>"

    contact_bits = []
    if row["contact_email"]:
        contact_bits.append(
            f'<li>Email: <a href="mailto:{esc(row["contact_email"])}">{esc(row["contact_email"])}</a></li>'
        )
    if row["phone"]:
        contact_bits.append(f"<li>Phone: {esc(row['phone'])}</li>")
    if row["website"]:
        contact_bits.append(
            f'<li>Website: <a href="{esc(row["website"])}" rel="noopener noreferrer">{esc(row["website"])}</a></li>'
        )
    facility_bits = []
    if row["sheets"]:
        facility_bits.append(f"{row['sheets']} sheets")
    for col, label in [("learn_to_curl", "Learn-to-curl"), ("wheelchair", "Wheelchair curling"),
                       ("stick_curling", "Stick curling"), ("rentals", "Ice / facility rentals")]:
        if row[col]:
            facility_bits.append(label)
    facilities = ""
    if facility_bits:
        facilities = "<section><h2>Facilities</h2><p>" + esc(" · ".join(facility_bits)) + "</p></section>"
    contact = ""
    if contact_bits:
        contact = "<section><h2>Contact</h2><ul>" + "".join(contact_bits) + "</ul></section>"
    tagline = f'<p class="club-tagline">{esc(row["tagline"])}</p>' if row["tagline"] else ""
    about = ""
    if row["about"]:
        paragraphs = "".join(
            f"<p>{esc(p)}</p>" for p in row["about"].split("\n\n") if p.strip()
        )
        about = f"<section><h2>About</h2>{paragraphs}</section>"
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(row['club_name'])}</title>
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<header class="club-header">
  <h1>🥌 {esc(row['club_name'])}</h1>
  {tagline}
  {f'<p>{esc(location)}</p>' if location else ''}
</header>
<main class="club-main">
  {about}
  {list_section('Leagues', leagues)}
  {list_section('Bonspiels', bonspiels)}
  {facilities}
  {contact}
</main>
<footer>
  <p>Part of the <a href="https://{esc(BASE_DOMAIN)}/">curling community directory</a>.</p>
</footer>
</body>
</html>
"""


def render_simple_page(title, message):
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<header class="club-header"><h1>🥌 {esc(title)}</h1></header>
<main class="club-main"><p>{esc(message)}</p>
<p><a href="https://{esc(BASE_DOMAIN)}/">Back to the curling community directory</a></p></main>
</body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    server_version = "CurlingDirectory/1.0"

    # -- helpers ---------------------------------------------------------
    def log_message(self, fmt, *args):
        print(f"{self.address_string()} {fmt % args}")

    def send_bytes(self, code, body, content_type):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; style-src 'self'; "
            "script-src 'self'; base-uri 'self'; frame-ancestors 'none'",
        )
        if self.command != "HEAD":
            self.end_headers()
            self.wfile.write(body)
        else:
            self.end_headers()

    def send_json(self, code, obj):
        self.send_bytes(code, json.dumps(obj), "application/json; charset=utf-8")

    def host_slug(self):
        """Return club slug if Host is <slug>.BASE_DOMAIN, else None."""
        host = (self.headers.get("Host") or "").strip().lower()
        host = host.split(":")[0].strip(".")
        if not host or host in (BASE_DOMAIN, f"www.{BASE_DOMAIN}"):
            return None
        suffix = f".{BASE_DOMAIN}"
        if host.endswith(suffix):
            slug = host[: -len(suffix)]
            if slug and "." not in slug and slug != "www":
                return slug
            return ""  # malformed subdomain
        return None  # localhost / LAN IP / other host: serve base site

    def read_json(self):
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != "application/json":
            raise ValueError("Content-Type must be application/json")
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            raise ValueError("request body missing or too large")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def get_site(self, slug):
        conn = db()
        try:
            return conn.execute(
                "SELECT * FROM club_sites WHERE slug = ?", (slug,)
            ).fetchone()
        finally:
            conn.close()

    def serve_club(self, slug):
        row = self.get_site(slug)
        if row is None:
            self.send_bytes(404, render_simple_page(
                "Club site not found",
                "No club site has been created at this address yet."),
                "text/html; charset=utf-8")
        elif row["status"] != "approved":
            self.send_bytes(200, render_simple_page(
                "Pending approval",
                "This club site has been created and is waiting for approval "
                "before it goes live."),
                "text/html; charset=utf-8")
        else:
            self.send_bytes(200, render_club_page(row),
                            "text/html; charset=utf-8")

    def serve_static(self, path):
        entry = STATIC_FILES.get(path)
        if entry is None:
            self.send_json(404, {"error": "not found"})
            return
        rel, ctype = entry
        target = (ROOT / rel).resolve()
        if ROOT not in target.parents and target != ROOT:
            self.send_json(404, {"error": "not found"})
            return
        if not target.is_file():
            self.send_json(404, {"error": "not found"})
            return
        self.send_bytes(200, target.read_bytes(), ctype)

    # -- routes ----------------------------------------------------------
    def do_GET(self):
        self.handle_method()

    def do_HEAD(self):
        self.handle_method()

    def do_POST(self):
        self.handle_method()

    def handle_method(self):
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        if path != "/" and path.endswith("/"):
            path = path.rstrip("/")
        slug_host = self.host_slug()

        try:
            if self.command in ("GET", "HEAD"):
                if slug_host is not None and path in ("/", "/index.html"):
                    if slug_host == "":
                        self.send_bytes(404, render_simple_page(
                            "Club site not found", "Unknown club address."),
                            "text/html; charset=utf-8")
                    else:
                        self.serve_club(slug_host)
                    return
                if path == "/api/admin/subscribers":
                    self.list_subscribers()
                    return
                if path == "/api/news":
                    self.send_json(200, get_news())
                    return
                if path == "/api/club-sites":
                    conn = db()
                    try:
                        rows = conn.execute(
                            "SELECT * FROM club_sites WHERE status='approved' "
                            "ORDER BY club_name"
                        ).fetchall()
                    finally:
                        conn.close()
                    self.send_json(200, {"club_sites": [
                        public_record(r, full=False) for r in rows]})
                    return
                m = re.fullmatch(r"/api/club-sites/([a-z0-9-]{3,40})", path)
                if m:
                    row = self.get_site(m.group(1))
                    if row is None:
                        self.send_json(404, {"error": "club site not found"})
                    elif row["status"] != "approved":
                        self.send_json(200, {
                            "slug": row["slug"], "status": row["status"],
                            "url": club_url(row["slug"])})
                    else:
                        self.send_json(200, public_record(row))
                    return
                m = re.fullmatch(r"/club/([a-z0-9-]{3,40})", path)
                if m:
                    self.serve_club(m.group(1))
                    return
                self.serve_static(path)
                return

            if self.command == "POST":
                if path == "/api/club-sites":
                    self.create_site()
                    return
                if path == "/api/subscribe":
                    self.subscribe()
                    return
                if path == "/api/admin/approve":
                    self.approve_site()
                    return
                self.send_json(404, {"error": "not found"})
                return

            self.send_json(405, {"error": "method not allowed"})
        except (ValueError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": str(exc)})
        except BrokenPipeError:
            pass

    def create_site(self):
        data = validate_submission(self.read_json())
        now = datetime.now(timezone.utc).isoformat()
        conn = db()
        try:
            conn.execute(
                """INSERT INTO club_sites
                   (slug, club_name, city, province, contact_email, tagline,
                    about, leagues_json, bonspiels_json, website, phone,
                    sheets, learn_to_curl, wheelchair, stick_curling, rentals,
                    status, created_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?)""",
                (data["slug"], data["club_name"], data["city"],
                 data["province"], data["contact_email"], data["tagline"],
                 data["about"], json.dumps(data["leagues"]),
                 json.dumps(data["bonspiels"]), data["website"],
                 data["phone"], data["sheets"],
                 *(None if data[f] is None else int(data[f]) for f in
                   ("learn_to_curl", "wheelchair", "stick_curling", "rentals")),
                 now),
            )
            conn.commit()
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "that subdomain is already taken"})
            return
        finally:
            conn.close()
        self.send_json(201, {
            "slug": data["slug"],
            "club_name": data["club_name"],
            "status": "pending",
            "url": club_url(data["slug"]),
            "message": "Club site created and pending approval.",
        })

    def subscribe(self):
        data = self.read_json()
        if not isinstance(data, dict):
            raise ValueError("JSON object required")
        if str(data.get("website") or "").strip():
            # Honeypot filled: look successful, store nothing.
            self.send_json(200, {"ok": True})
            return
        email = str(data.get("email") or "").strip().lower()
        province = str(data.get("province") or "").strip()
        if len(email) > 254 or not EMAIL_RE.match(email):
            raise ValueError("a valid email is required")
        if not province or len(province) > 60:
            raise ValueError("province is required")
        if data.get("consent") is not True:
            raise ValueError("consent is required")
        source = str(data.get("source") or "website").strip()[:60] or "website"
        now = datetime.now(timezone.utc).isoformat()
        conn = db()
        try:
            conn.execute(
                """INSERT INTO subscribers (email, province, consent_at, source)
                   VALUES (?,?,?,?)
                   ON CONFLICT(email) DO UPDATE SET
                     province=excluded.province,
                     consent_at=excluded.consent_at,
                     source=excluded.source""",
                (email, province, now, source))
            conn.commit()
        finally:
            conn.close()
        self.send_json(200, {"ok": True, "email": email, "province": province})

    def list_subscribers(self):
        if not ADMIN_TOKEN:
            self.send_json(503, {"error": "admin endpoints are disabled"})
            return
        supplied = self.headers.get("X-Admin-Token") or ""
        if not hmac.compare_digest(
            hashlib.sha256(supplied.encode()).digest(),
            hashlib.sha256(ADMIN_TOKEN.encode()).digest(),
        ):
            self.send_json(401, {"error": "invalid admin token"})
            return
        conn = db()
        try:
            rows = conn.execute(
                "SELECT email, province, consent_at, source FROM subscribers "
                "ORDER BY consent_at").fetchall()
        finally:
            conn.close()
        self.send_json(200, {"count": len(rows), "subscribers": [dict(r) for r in rows]})

    def approve_site(self):
        if not ADMIN_TOKEN:
            self.send_json(503, {"error": "admin endpoints are disabled"})
            return
        supplied = self.headers.get("X-Admin-Token") or ""
        if not hmac.compare_digest(
            hashlib.sha256(supplied.encode()).digest(),
            hashlib.sha256(ADMIN_TOKEN.encode()).digest(),
        ):
            self.send_json(401, {"error": "invalid admin token"})
            return
        data = self.read_json()
        slug = str(data.get("slug", "")).strip().lower() if isinstance(data, dict) else ""
        if not SLUG_RE.match(slug):
            raise ValueError("valid slug required")
        conn = db()
        try:
            cur = conn.execute(
                "UPDATE club_sites SET status='approved', approved_at=? "
                "WHERE slug=?",
                (datetime.now(timezone.utc).isoformat(), slug),
            )
            conn.commit()
            changed = cur.rowcount
        finally:
            conn.close()
        if not changed:
            self.send_json(404, {"error": "club site not found"})
            return
        self.send_json(200, {
            "slug": slug, "status": "approved", "url": club_url(slug)})


def main():
    conn = db()
    conn.close()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Serving {BASE_DOMAIN} on http://{HOST}:{PORT} (db: {DB_PATH})")
    print("Admin approval endpoint:", "enabled" if ADMIN_TOKEN else "disabled")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
