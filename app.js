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
      centerOnUserPending = true;
      shown = PAGE; applyFilters();
      if (view === 'map' && leafletMap) {
        centerOnUserPending = false;
        leafletMap.setView([userPos.lat, userPos.lng], 9);
        if (userMarker) userMarker.remove();
        userMarker = L.circleMarker([userPos.lat, userPos.lng],
          {radius: 8, color: '#1463a8', fillColor: '#1463a8', fillOpacity: .9})
          .bindPopup('You are here (approx.)').addTo(leafletMap);
      }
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

// Interactive map: Leaflet (vendored) + OpenStreetMap tiles, lazy-loaded
// only when Map view is first opened. Tiles are fetched by the browser for
// normal browsing only; nothing is bulk-downloaded.
let leafletMap = null, clusterLayer = null, userMarker = null;
let leafletLoading = null, lastFitProvince = null, centerOnUserPending = false;
const PRECISION_NOTE = {address: "Plotted by street address (approx.)",
  street: "Plotted by street (approx.)", city: "Plotted by city (approx.)",
  province: "Plotted by province (approx.)"};

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src; el.onload = resolve; el.onerror = reject;
    document.head.appendChild(el);
  });
}
async function loadLeaflet() {
  if (window.L && L.markerClusterGroup) return true;
  if (!leafletLoading) {
    leafletLoading = (async () => {
      await loadScript('vendor/leaflet/leaflet.js');
      await loadScript('vendor/leaflet/leaflet.markercluster.js');
    })();
  }
  try { await leafletLoading; return !!(window.L && L.markerClusterGroup); }
  catch { leafletLoading = null; return false; }
}

function initMap() {
  L.Icon.Default.prototype.options.imagePath = 'vendor/leaflet/images/';
  leafletMap = L.map('map', {scrollWheelZoom: true});
  leafletMap.fitBounds([[42, -141], [72, -52]]);  // Canada
  let tilesLoaded = 0, tilesFailed = 0;
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  });
  tiles.on('tileload', () => { tilesLoaded++; $('map-fallback').hidden = true; });
  tiles.on('tileerror', () => {
    tilesFailed++;
    if (!tilesLoaded && tilesFailed >= 4) $('map-fallback').hidden = false;
  });
  tiles.addTo(leafletMap);
  clusterLayer = L.markerClusterGroup({showCoverageOnHover: false, maxClusterRadius: 60});
  leafletMap.addLayer(clusterLayer);
}

function clubPopup(c) {
  const el = document.createElement('div');
  el.className = 'map-popup';
  el.innerHTML = `<strong>${esc(c.name)}</strong><br>${esc(c.city)}, ${esc(c.province)}` +
    (c.address ? `<br>${esc(c.address)}` : '') +
    `<br><span class="muted">${esc(PRECISION_NOTE[c.coord_precision] || '')}</span><br>`;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.textContent = 'Club details';
  btn.addEventListener('click', () => showDetail(c));
  el.appendChild(btn);
  return el;
}

async function renderMap() {
  const pts = filtered.filter(c => c.lat && c.lng);
  const byPrecision = {};
  for (const c of pts) byPrecision[c.coord_precision] = (byPrecision[c.coord_precision] || 0) + 1;
  $('map-note').textContent =
    `Approximate locations for ${pts.length.toLocaleString()} clubs: ` +
    `${(byPrecision.address || 0).toLocaleString()} by street address, ` +
    `${(byPrecision.street || 0).toLocaleString()} by street, ` +
    `${(byPrecision.city || 0).toLocaleString()} by city, ` +
    `${(byPrecision.province || 0).toLocaleString()} by province. ` +
    'Click a cluster to zoom in, a pin for club details.';
  if (!(await loadLeaflet())) { $('map-fallback').hidden = false; return; }
  if (!leafletMap) initMap();
  clusterLayer.clearLayers();
  for (const c of pts) {
    const m = L.marker([c.lat, c.lng], {title: `${c.name}, ${c.city}`});
    m.bindPopup(clubPopup(c));
    clusterLayer.addLayer(m);
  }
  setTimeout(() => leafletMap.invalidateSize(), 50);
  const prov = $('province').value;
  if (centerOnUserPending && userPos) {
    centerOnUserPending = false;
    leafletMap.setView([userPos.lat, userPos.lng], 9);
  } else if (prov !== lastFitProvince) {
    lastFitProvince = prov;
    if (prov && pts.length) {
      leafletMap.fitBounds(L.latLngBounds(pts.map(c => [c.lat, c.lng])), {padding: [30, 30]});
    } else if (!prov) {
      leafletMap.fitBounds([[42, -141], [72, -52]]);
    }
  }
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
