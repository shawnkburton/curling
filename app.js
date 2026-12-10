"use strict";
const PAGE = 60;
let clubs = [], groups = [], stats = null, shown = PAGE, filtered = [], view = 'list', userPos = null;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

async function load() {
  const [c, g, s] = await Promise.all([
    fetch("data/clubs.json").then(r => r.json()),
    fetch("data/groups.json").then(r => r.json()),
    fetch("data/stats.json").then(r => r.json()),
  ]);
  clubs = c; groups = g; stats = s;
  $("tagline").textContent = `${stats.club_count.toLocaleString()} curling clubs and facilities across Canada`;
  $("generated").textContent = `Data generated ${stats.generated}.`;
  const sel = $("province");
  for (const [prov, n] of Object.entries(stats.by_province)) {
    const o = document.createElement("option");
    o.value = prov; o.textContent = `${prov} (${n})`;
    sel.appendChild(o);
  }
  renderProvinceStats();
  renderGroups();
  const known = clubs.filter(c => c.sheets).length;
  $('sheets-note').textContent =
    `Sheets & facility details are being collected — shown where known (${known} clubs so far). Filters match known values only.`;
  const subProv = $('sub-province');
  for (const p of Object.keys(stats.by_province)) {
    const o = document.createElement('option'); o.value = p; o.textContent = p; subProv.appendChild(o);
  }
  $('view-list').addEventListener('click', () => setView('list'));
  $('view-map').addEventListener('click', () => setView('map'));
  $('near-me').addEventListener('click', nearMe);
  $('subscribe-form').addEventListener('submit', subscribe);
  if (location.hostname.endsWith('github.io') || location.protocol === 'file:') {
    $('sub-status').textContent =
      'Signup opens when the full site launches at curling.boozedonkey.com — check back soon.';
    $('subscribe-form').querySelector('button[type="submit"]').disabled = true;
  }
  applyFilters();
}

function applyFilters() {
  const q = $("q").value.trim().toLowerCase();
  const prov = $("province").value;
  const minSheets = parseInt($("min-sheets").value, 10) || 0;
  const attrs = [["attr-learn","learn_to_curl"],["attr-wheelchair","wheelchair"],
                 ["attr-stick","stick_curling"],["attr-rentals","rentals"]]
                 .filter(([id]) => $(id).checked).map(([, f]) => f);
  filtered = clubs.filter(c =>
    (!prov || c.province === prov) &&
    (!q || c.name.toLowerCase().includes(q) || c.city.toLowerCase().includes(q)) &&
    (!$("has-website").checked || c.website) &&
    (!$("has-email").checked || c.email) &&
    (!$("has-phone").checked || c.phone) &&
    (!minSheets || (c.sheets && c.sheets >= minSheets)) &&
    attrs.every(f => c[f] === true)
  );
  const sort = userPos ? "near" : $("sort").value;
  const by = {
    province: (a, b) => a.province.localeCompare(b.province) || a.city.localeCompare(b.city) || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    city: (a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name),
    near: (a, b) => distanceKm(userPos, a) - distanceKm(userPos, b),
  }[sort];
  filtered.sort(by);
  shown = PAGE;
  renderResults();
  if (view === "map") renderMap();
}

function badges(c) {
  const b = [];
  if (c.sheets) b.push(`${c.sheets} sheets`);
  if (c.learn_to_curl) b.push("Learn-to-curl");
  if (c.wheelchair) b.push("Wheelchair");
  if (c.stick_curling) b.push("Stick");
  if (c.rentals) b.push("Rentals");
  if (c.website) b.push("Website");
  if (c.email) b.push("Email");
  if (c.phone) b.push("Phone");
  if (userPos && c.lat) b.push(`${Math.round(distanceKm(userPos, c)).toLocaleString()} km away (approx.)`);
  return b.length ? `<div class="badges">${b.map(x => `<span class="badge">${esc(x)}</span>`).join("")}</div>` : "";
}

function renderResults() {
  $("result-count").textContent = `${filtered.length.toLocaleString()} club${filtered.length === 1 ? "" : "s"} found`;
  const slice = filtered.slice(0, shown);
  $("results").innerHTML = slice.map((c, i) => `
    <button type="button" class="card" data-idx="${i}" aria-label="Details for ${esc(c.name)}">
      <h3>${esc(c.name)}</h3>
      <p>${esc(c.city)}, ${esc(c.province)}</p>
      ${badges(c)}
    </button>`).join("") || `<p class="muted">No clubs match those filters.</p>`;
  $("show-more").hidden = shown >= filtered.length;
  document.querySelectorAll("#results .card").forEach(el =>
    el.addEventListener("click", () => showDetail(slice[Number(el.dataset.idx)])));
}

function showDetail(c) {
  const rows = [
    ["Location", `${c.city}, ${c.province}`],
    ["Address", c.address],
    ["Sheets", c.sheets ? String(c.sheets) : ""],
    ["Facilities", [["learn_to_curl","Learn-to-curl"],["wheelchair","Wheelchair curling"],
      ["stick_curling","Stick curling"],["rentals","Ice / facility rentals"]]
      .filter(([f]) => c[f] === true).map(([, label]) => label).join(" · ")],
    ["Map location", {address:"By street address (approx.)", street:"By street (approx.)",
      city:"By city (approx.)", province:"By province (approx.)"}[c.coord_precision] || ""],
    ["Website", c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener">${esc(c.website.replace(/^https?:\/\//, ""))}</a>` : ""],
    ["Email", c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ""],
    ["Phone", c.phone ? `<a href="tel:${esc(c.phone.replace(/[^+\d]/g, ""))}">${esc(c.phone)}</a>` : ""],
    ["Listing status", c.verification],
    ["Source", c.source_url ? `<a href="${esc(c.source_url)}" target="_blank" rel="noopener">${esc(c.source_name || "Source")}</a>` : esc(c.source_name)],
  ].filter(([, v]) => v);
  $("detail-body").innerHTML = `<h2 id="detail-title">${esc(c.name)}</h2><dl>` +
    rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + `</dl>`;
  $("detail").showModal();
}

function renderProvinceStats() {
  $("province-stats").innerHTML = Object.entries(stats.by_province)
    .sort((a, b) => b[1] - a[1])
    .map(([prov, n]) => `<button type="button" class="stat" data-prov="${esc(prov)}" aria-label="Show clubs in ${esc(prov)}"><strong>${n}</strong>${esc(prov)}</button>`)
    .join("");
  document.querySelectorAll(".stat").forEach(el => el.addEventListener("click", () => {
    $("province").value = el.dataset.prov;
    applyFilters();
    $("q").scrollIntoView({ behavior: "smooth", block: "start" });
  }));
}

function renderGroups() {
  $("groups").innerHTML = groups.map(g => `
    <article class="card">
      <h3><a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.name)}</a></h3>
      <p>${g.member_count.toLocaleString()} members · ${g.visibility === "OPEN" ? "Public" : "Private (discoverable)"}</p>
      <p class="muted">${esc(g.focus)}${g.geography && g.geography !== "unknown" ? " · " + esc(g.geography) : ""}</p>
    </article>`).join("");
}

for (const id of ["q", "province", "sort", "has-website", "has-email", "has-phone",
                  "min-sheets", "attr-learn", "attr-wheelchair", "attr-stick", "attr-rentals"])
  $(id).addEventListener("input", applyFilters);
$("show-more").addEventListener("click", () => { shown += PAGE; renderResults(); });
$("detail-close").addEventListener("click", () => $("detail").close());

load().catch(err => { $("tagline").textContent = "Could not load directory data."; console.error(err); });


function distanceKm(pos, c) {
  if (!c.lat) return Infinity;
  const R = 6371, rad = Math.PI / 180;
  const dLat = (c.lat - pos.lat) * rad, dLng = (c.lng - pos.lng) * rad;
  const a = Math.sin(dLat/2)**2 + Math.cos(pos.lat*rad) * Math.cos(c.lat*rad) * Math.sin(dLng/2)**2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function nearMe() {
  const status = $('near-me-status');
  if (!navigator.geolocation) {
    status.textContent = 'Location is not available in this browser.';
    return;
  }
  status.textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(
    p => {
      userPos = {lat: p.coords.latitude, lng: p.coords.longitude};
      status.textContent = 'Showing nearest clubs first (by approximate club location). Your location is not stored.';
      shown = PAGE; applyFilters();
    },
    () => { status.textContent = 'Location permission denied — directory unchanged.'; },
    {timeout: 10000});
}

function setView(v) {
  view = v;
  $('view-list').setAttribute('aria-pressed', String(v === 'list'));
  $('view-map').setAttribute('aria-pressed', String(v === 'map'));
  $('map-wrap').hidden = v !== 'map';
  $('results').hidden = v === 'map';
  $('show-more').hidden = v === 'map';
  if (v === 'map') renderMap();
}

// Simplified Canada outline (stylized, [lng, lat] points) — no external tiles.
const CANADA_OUTLINE = [[-141,69.7],[-136,69.6],[-131,70.1],[-126,70.2],[-121,69.9],[-116,68.9],
[-111,68.2],[-106,68.6],[-101,69.1],[-96,69.2],[-91,69.6],[-86,68.9],[-83,66.4],[-81,63.5],
[-79,62.2],[-82,61],[-86,60],[-90,58.9],[-93.5,57.6],[-94.5,55.5],[-93,52.5],[-89,49.5],
[-95,49],[-110,49],[-123,49],[-123,48.4],[-125,49.3],[-127.5,50.7],[-130,54],[-132,56.5],
[-134.5,58.8],[-137,60.2],[-139.5,64],[-141,66.5],[-141,69.7]];
const HUDSON = [[-94.5,57.6],[-92,55],[-90,52],[-86,51.5],[-82,52],[-79,51.2],[-78.5,53.5],
[-79.5,56],[-82,58.5],[-86,60],[-90,58.9],[-93.5,57.6]];
const ATLANTIC = [[-79,43.3],[-76,43.6],[-72,45],[-69,47.2],[-66,45],[-64,43.6],[-60,45.8],
[-64.5,49.5],[-65.5,50.2],[-60,52],[-64,58.5],[-68,58.8],[-72,62],[-78,62.2],[-79,58],
[-79.5,53.5],[-78.5,51.2],[-82,46.5],[-84.5,46.5],[-87,47],[-89,48],[-89,49.5]];
const ISLANDS = [[-110,73],[-100,74],[-90,73.5],[-82,76],[-95,79],[-115,77],[-125,71.5]];

function project(lat, lng, w, h) {
  return [ (lng + 142) / 90 * w, (84 - lat) / 42.5 * h ];
}
function outlinePath(points, w, h) {
  return points.map(([lng, lat], i) => {
    const [x, y] = project(lat, lng, w, h);
    return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ') + ' Z';
}

function renderMap() {
  const w = 960, h = 560;
  const pts = filtered.filter(c => c.lat && c.lng);
  // Grid-cluster markers so dense southern cities stay readable/clickable.
  const cell = 14, clusters = new Map();
  for (const c of pts) {
    const [x, y] = project(c.lat, c.lng, w, h);
    const key = `${Math.floor(x/cell)},${Math.floor(y/cell)}`;
    if (!clusters.has(key)) clusters.set(key, {x, y, clubs: []});
    clusters.get(key).clubs.push(c);
  }
  const shapes = [CANADA_OUTLINE, ATLANTIC].map(p =>
    `<path d="${outlinePath(p, w, h)}" class="map-land"/>`).join('')
    + `<path d="${outlinePath(HUDSON, w, h)}" class="map-water"/>`
    + ISLANDS.map(([lng, lat]) => {
        const [x, y] = project(lat, lng, w, h);
        return `<ellipse cx="${x}" cy="${y}" rx="34" ry="12" class="map-land"/>`;
      }).join('');
  const markers = [...clusters.values()].map((cl, i) => {
    const n = cl.clubs.length;
    const label = n === 1 ? `${cl.clubs[0].name}, ${cl.clubs[0].city}`
                          : `${n} clubs near ${cl.clubs[0].city}`;
    return `<g class="marker" data-cluster="${i}" tabindex="0" role="button" aria-label="${esc(label)}">
      <title>${esc(label)}</title>
      <circle cx="${cl.x.toFixed(1)}" cy="${cl.y.toFixed(1)}" r="${n === 1 ? 4 : Math.min(13, 5 + Math.log2(n) * 2)}"/>
      ${n > 1 ? `<text x="${cl.x.toFixed(1)}" y="${(cl.y + 3.5).toFixed(1)}">${n}</text>` : ''}
    </g>`;
  }).join('');
  $('map').innerHTML =
    `<svg viewBox="0 0 ${w} ${h}" width="100%" aria-hidden="false">${shapes}${markers}</svg>`;
  const list = [...clusters.values()];
  $('map').querySelectorAll('.marker').forEach(el => {
    const open = () => {
      const cl = list[Number(el.dataset.cluster)];
      if (cl.clubs.length === 1) return showDetail(cl.clubs[0]);
      // Cluster: narrow the list to these clubs' city/province, back to list view.
      $('q').value = cl.clubs[0].city;
      setView('list'); shown = PAGE; applyFilters();
    };
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
  const byPrecision = {};
  for (const c of pts) byPrecision[c.coord_precision] = (byPrecision[c.coord_precision] || 0) + 1;
  $('map-note').textContent =
    `Approximate locations for ${pts.length.toLocaleString()} clubs: ` +
    `${(byPrecision.address || 0).toLocaleString()} by street address, ` +
    `${(byPrecision.street || 0).toLocaleString()} by street, ` +
    `${(byPrecision.city || 0).toLocaleString()} by city, ` +
    `${(byPrecision.province || 0).toLocaleString()} by province. ` +
    'Click a marker for club details; numbered clusters open the list for that city.';
}

async function subscribe(e) {
  e.preventDefault();
  const status = $('sub-status');
  const payload = {
    email: $('sub-email').value.trim(),
    province: $('sub-province').value,
    consent: $('sub-consent').checked,
    website: $('sub-website').value,
    source: 'website',
  };
  if (!payload.email || !payload.province) {
    status.textContent = 'Please enter your email and choose a province.';
    return;
  }
  if (!payload.consent) {
    status.textContent = 'Please tick the consent box so we can email you.';
    return;
  }
  try {
    const res = await fetch('/api/subscribe', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    if (res.status === 404 || res.status === 405) throw new Error('static');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Signup failed — please try again.');
    status.textContent = 'Thanks — you are subscribed. Watch for curling updates in your province.';
    e.target.reset();
  } catch (err) {
    status.textContent = err.message === 'static' || err instanceof TypeError
      ? 'Signup opens when the full site launches at curling.boozedonkey.com — check back soon.'
      : err.message;
  }
}
