# Canadian Curling Clubs — directory + club sites

Dynamic site for the T470 home server, Python standard library only
(`server.py` + SQLite). No external CDNs, fonts or trackers.

- **Directory** at the base domain: searchable index of 1,034 Canadian clubs.
- **Curling news**: dynamic headline aggregation from RSS feeds (see below).
- **Club sites**: any club can create its own site at
  `<club>.<base-domain>` — e.g. `victoria.curling.com` in production.
- **Base domain is configurable** via `BASE_DOMAIN`, so moving from the
  interim test domain to production is a config change, not a code change:
  - Interim/test: `BASE_DOMAIN=curling.boozedonkey.com`
    (club sites at `<club>.curling.boozedonkey.com`)
  - Production: `BASE_DOMAIN=curling.com`
    (club sites at `<club>.curling.com`)
- Port: **3002** (FitTrack/Caddy uses :80, Listed uses :3001).

> **curling.com ownership:** the production domain is owned by Shawn's
> business partner. Launching on curling.com requires the partner's
> DNS/Cloudflare access or delegation (nameservers pointed at Shawn's
> Cloudflare account, or zone access granted), including a wildcard record
> for `*.curling.com`. Until then, run on the test domain. Do not contact
> the partner from here.

## Privacy rule

Personal contacts are never published. `build_data.py` blanks email/phone for
rows flagged `contact_type=personal`, never outputs `contact_name` /
`contact_role`, and never outputs the free-text `notes` field. Update the
placeholder correction email in `index.html` before launch.

Club-site submissions are stored in `clubsites.db` (created on first run).
**Do not commit or ship a populated `clubsites.db`** — treat it like a
`.gitignore` entry; it contains submitters' contact emails. Back it up with
the rest of the T470 (e.g. `sqlite3 clubsites.db ".backup clubsites-backup.db"`,
or copy the file while the service is stopped).

## Run it

```sh
cd /home/<user>/curling-website
BASE_DOMAIN=curling.boozedonkey.com PORT=3002 ADMIN_TOKEN='<choose-a-long-random-token>' \
  python3 server.py
```

Environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `BASE_DOMAIN` | `curling.boozedonkey.com` | Base domain; club sites are `<slug>.<BASE_DOMAIN>` |
| `PORT` | `3002` | Listen port |
| `HOST` | `127.0.0.1` | Bind address (localhost is enough behind the tunnel) |
| `ADMIN_TOKEN` | *(unset)* | Enables the approval endpoint; unset = admin disabled |
| `CLUBSITES_DB` | `clubsites.db` beside `server.py` | SQLite database path |
| `NEWS_FEEDS` | World Curling, Curling Canada, CBC Curling | Comma-separated `Name=url` pairs or plain URLs; append `\|filter` to a feed to keep only items mentioning curling |
| `NEWS_CACHE_MINUTES` | `30` | How often news feeds are re-fetched at most |
| `NEWS_CACHE_FILE` | `news_cache.json` beside `server.py` | On-disk news cache (do not ship/commit) |

## Club-site creation + approval workflow

1. A club fills in **`/create.html`** (linked from the directory header):
   club name, desired subdomain (suggested from the club name, with live
   preview), city, province, contact email, tagline, about, leagues and
   bonspiels (one per line), website, phone.
2. `POST /api/club-sites` validates the slug (3–40 chars, lowercase
   letters/numbers/hyphens, not reserved — `www`, `api`, `admin`, `mail`,
   `curling`, `directory`, … — and unique) and stores the site as
   **`pending`**. The subdomain shows a "pending approval" page; nothing is
   publicly rendered yet. This is the impersonation/spam gate.
3. Shawn approves it:

   ```sh
   curl -X POST https://curling.boozedonkey.com/api/admin/approve \
     -H 'Content-Type: application/json' \
     -H 'X-Admin-Token: <ADMIN_TOKEN>' \
     -d '{"slug":"victoria"}'
   ```

4. The club site goes live at `https://victoria.curling.boozedonkey.com/`
   (and `https://victoria.curling.com/` once production DNS is in place).

API summary:

| Endpoint | Description |
|---|---|
| `POST /api/club-sites` | Create a club site (JSON); returns 201 + reserved URL + `pending` status |
| `POST /api/import-website` | `{url, rights_confirmed:true}` — extract plain text from the club's public site to prefill the create form (SSRF-hardened; stores nothing) |
| `GET /api/club-sites` | List approved club sites |
| `GET /api/club-sites/<slug>` | Approved site record (pending sites return status only) |
| `POST /api/admin/approve` | Approve a site; requires `X-Admin-Token` header matching `ADMIN_TOKEN` |
| `GET /club/<slug>` | Club site on the base host (fallback for local testing without wildcard DNS) |
| `GET /api/news` | Aggregated curling headlines as JSON: `{items:[{title, link, source, published, summary}], fetched_at, stale}` |

## Curling news

The directory page has a **Curling news** section fed by `GET /api/news`.
The server aggregates RSS feeds (Python stdlib only), deduplicates by link,
sorts newest first, and caps the list at 30 items. Default sources,
verified as live RSS feeds on 2026-12-09:

| Source | Feed |
|---|---|
| World Curling | `https://worldcurling.org/feed/` |
| Curling Canada | `https://www.curling.ca/feed/` |
| CBC Curling | `https://www.cbc.ca/webfeed/rss/rss-sports-curling` (CBC's dedicated curling feed; the general `…/rss-sports` feed can be swapped in with a `\|filter` suffix to keep only curling items) |

Cache behaviour: feeds are fetched at most once per `NEWS_CACHE_MINUTES`
(default 30), with an 8-second timeout per feed and a descriptive
User-Agent. Results are cached in memory and in `news_cache.json` beside
`server.py` (**exclude it from copies/zips**, like `clubsites.db`). If a
feed fails or blocks the request, its last-known items are kept and the
response is marked `"stale": true`; one failing feed never breaks the page.

To add/remove feeds, set `NEWS_FEEDS`, e.g.:

```sh
NEWS_FEEDS='World Curling=https://worldcurling.org/feed/,CBC Sports=https://www.cbc.ca/webfeed/rss/rss-sports|filter'
```

Attribution/copyright: only headlines, a short summary (HTML stripped,
~200 characters), the source name and a link to the original article are
shown — full article text and images are never republished. Note CBC's
feed description says "FOR PERSONAL USE ONLY", so check each provider's
terms before public launch and remove any feed via `NEWS_FEEDS` if needed.

All user content is HTML-escaped when rendered; field lengths are capped;
the API is JSON-only.

## Refresh directory data (one command)

After the CSVs in `../files/` change:

```sh
cd ~/workspace/goals/canadian-curling-club-community-index/website
python3 build_data.py
```

Regenerates `data/clubs.json`, `data/groups.json`, `data/stats.json`, then
re-copy the folder to the T470. **Exclude `clubsites.db` when copying** so
live submissions are not overwritten:

```sh
rsync -av --exclude clubsites.db --exclude news_cache.json --exclude __pycache__ \
  ~/workspace/goals/canadian-curling-club-community-index/website/ \
  <user>@<t470-host>:/home/<user>/curling-website/
```

## systemd unit

`/etc/systemd/system/curling-website.service`:

```ini
[Unit]
Description=Canadian Curling Clubs directory + club sites
After=network.target

[Service]
User=<user>
WorkingDirectory=/home/<user>/curling-website
Environment=BASE_DOMAIN=curling.boozedonkey.com
Environment=PORT=3002
Environment=ADMIN_TOKEN=<choose-a-long-random-token>
ExecStart=/usr/bin/python3 /home/<user>/curling-website/server.py
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now curling-website
curl -I http://localhost:3002/
```

For production, change `BASE_DOMAIN` to `curling.com` and restart the unit.
(A static file server / Caddy `file_server` is no longer sufficient — club
sites and the API need `server.py`.)

## Cloudflare Tunnel hostnames

Use the **existing** tunnel on the T470 (the Fittrack-home tunnel). Do **not**
create a second tunnel or run a second `cloudflared` — one cloudflared per
machine serves all hostnames. Each hostname below is a Public Hostname on
that tunnel, service `HTTP` → `localhost:3002`.

**Interim (test domain, Shawn's Cloudflare account):**

1. `curling.boozedonkey.com` — Subdomain `curling`, Domain `boozedonkey.com`
2. `*.curling.boozedonkey.com` — Subdomain `*.curling`, Domain `boozedonkey.com`
   (wildcard, so every club subdomain reaches the server)

**Production (requires the partner's DNS/Cloudflare delegation for
curling.com — nameservers or zone access):**

1. `curling.com` — apex
2. `www.curling.com`
3. `*.curling.com` — wildcard for club subdomains

Cloudflare creates the DNS records automatically for tunnel hostnames in a
zone it manages. Wildcard tunnel hostnames are supported; the server reads
the `Host` header to route `<slug>.<base-domain>` to the right club site.

These steps need Shawn's Cloudflare sign-in (and, for production, the
partner's delegation); none have been done from here.

## Verification checklist

- [ ] `python3 build_data.py` runs clean; club count matches CSV rows.
- [ ] `grep -i personal data/clubs.json` returns nothing; no `contact_name` in JSON.
- [ ] `python3 server.py` starts; `http://localhost:3002/` loads the directory.
- [ ] `curl http://localhost:3002/api/news` returns headlines with sources/links; the news section renders on the directory page.
- [ ] Create a test club site via `/create.html`; subdomain shows "pending approval".
- [ ] Approve it with the curl command above; subdomain renders the club site.
- [ ] Placeholder correction email in `index.html` replaced with a real address.
- [ ] Tunnel hostnames added: base + wildcard on the test domain.
- [ ] `https://curling.boozedonkey.com/` and a test club subdomain load from outside the LAN.
- [ ] Production: partner delegation for curling.com, `BASE_DOMAIN=curling.com`,
      tunnel hostnames `curling.com`, `www.curling.com`, `*.curling.com`.

## Map, facility attributes & newsletter (added 2026-12-09)

- **Map view**: Leaflet 1.9.4 + Leaflet.markercluster 1.5.3, vendored under
  `vendor/leaflet/` (with licences) and lazy-loaded when Map view is first
  opened, over OpenStreetMap standard tiles
  (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`, © OpenStreetMap
  contributors — attribution shown on the map). Tiles load in the browser
  for normal browsing only; do not bulk-download them. Clubs are plotted by
  street-address geocode where available, else street, else city centroid,
  else province centroid; `coord_precision` in `data/clubs.json` records
  which. All locations are approximate. If tiles fail, a fallback note
  shows and the list view still works.
- **Address geocoding**: NRCan Geolocator API (https://geolocator.api.geo.ca/),
  Natural Resources Canada, Open Government Licence – Canada. Results cached
  in `hidden_files/geocode-cache.json` (goal workspace, not shipped);
  `build_data.py` merges the cache when present. City centroids in
  `data/city-coords.json` derived from GeoNames (CC BY 4.0, geonames.org).
- **Sheets / learn-to-curl / wheelchair / stick / rentals**: optional fields,
  `null` = unknown (never implied "no"). Hand-seeded values with sources live
  in `data/club-attributes.json` (checked 2026-12-09); clubs can also supply
  them on the create form. Filters match known values only.
- **Newsletter**: `POST /api/subscribe` {email, province, consent:true,
  source, website(honeypot)} stores subscribers in SQLite (`subscribers`
  table in clubsites.db) with consent timestamp; re-subscribing updates
  province. Export: `GET /api/admin/subscribers` with `X-Admin-Token`.
  **TODO before any mailing: add double opt-in** (confirmation email) and an
  unsubscribe mechanism; no email is sent yet. Subscriber emails must never
  be committed to git or included in the zip.
- **GitHub Pages (static)**: directory, map, filters and groups work;
  club-site reservations, newsletter signup and live news need `server.py`,
  so those show a "opens at launch" notice instead of raw errors.

## Bonspiels, travelling, accommodation & website import (added 2026-12-09)

- **Bonspiels**: `build_data.py` ingests `../files/bonspiels.csv` when
  present (empty-safe: writes `data/bonspiels.json` as `[]` and
  `bonspiel_count: 0` when absent) into `data/bonspiels.json` +
  `stats.json` (`bonspiel_count`, `bonspiels_with_coords`,
  `bonspiels_by_country`). Coordinates come from the matching directory
  club (host + city, then unique host name, then host-as-town), else the
  `data/city-coords.json` city centroid, else `null`. The CSV `notes`
  column is never published. UI: filterable list (search, country,
  province/state, category, month) and a purple ★ map layer that also
  follows the main country/province filter. Coverage is partial — the
  section says so and entries link to their source listing.
- **Travelling / Facebook**: "Travelling? Connect with clubs on
  Facebook" section links the Canadian Curling Clubs Page, the
  "Bonspiels around the world!" group, and the 57-groups section;
  club detail dialogs and bonspiel entries carry a "Connect on
  Facebook before you travel" prompt. Links/copy only.
- **Accommodation**: each bonspiel entry and the travelling-section
  search box link to Booking.com search results
  (`searchresults.html?ss=<city, province/state>` plus
  `checkin`/`checkout` only when dates are known; checkout is the end
  date, or start + 1 day). New tab, `rel=noopener`, no affiliate ID
  yet — see the affiliate placeholder comment in `app.js`
  (`bookingUrl()` is the only place an `aid` would be added).
- **Copy our existing website** (`create.html`): with the
  rights-confirmation checkbox ticked, `POST /api/import-website`
  fetches the club's public homepage plus up to 3 obvious same-domain
  about/leagues/bonspiels pages and returns extracted plain text
  (title, meta description, headings, main paragraphs, contact
  email/phone, logo/hero image URL) to prefill the form for
  review/edit; an "Imported from <url>" attribution note is appended
  to About. Nothing is stored or mirrored. SSRF defences: http/https
  only, no URL credentials, standard ports only, localhost/private/
  loopback/link-local/reserved/CGNAT/multicast addresses rejected,
  DNS answers all checked and the connection pinned to a validated
  IP, redirects (max 3) re-validated, ~8s timeout, ~1.5MB cap, HTML
  content-types only, per-client rate limit (20/10 min). Imported
  values are applied via `.value`/`textContent` only. On GitHub Pages
  the import button shows the launch notice; manual fields still work.
  An optional logo/hero `image_url` field is stored with the club
  site and shown (https only) once approved.

## Europe expansion (added 2026-12-09)

- `build_data.py` ingests `../files/north-america-europe-curling-clubs.csv`
  (North America 1,362 + Europe 1,211 = 2,573; Europe-only file and
  summary in `../files/europe-curling-clubs*.{csv,md}`). Scotland/England/
  Wales are separate country values. Site wording is "North America and
  Europe" (not world); country filter groups by continent, region filter
  adapts per country, newsletter/create region selects include Europe.
- Europe geocoding: GeoNames city centroids (CC BY 4.0) plus paced
  Nominatim/OpenStreetMap queries (© OpenStreetMap contributors, ODbL),
  cached in `hidden_files/europe/geocode-cache.json` (not shipped).
  Europe pin precision: address 10, street 44, city 507, region 594
  (mostly Scottish RCCC-area centroids), country 56 — region/country
  pins are approximate placeholders, labelled as such in the UI.
