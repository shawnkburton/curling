"use strict";
const PAGE = 60;
let clubs = [], groups = [], stores = [], stats = null, shown = PAGE, filtered = [], filteredStores = [], view = 'list', userPos = null;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

async function load() {
  const [c, g, s, st] = await Promise.all([
    fetch("data/clubs.json").then(r => r.json()),
    fetch("data/groups.json").then(r => r.json()),
    fetch("data/stats.json").then(r => r.json()),
    fetch("data/stores.json").then(r => r.json()).catch(() => []),
  ]);
  clubs = c; groups = g; stats = s; stores = st;
  $("tagline").textContent = `${stats.club_count.toLocaleString()} curling clubs and facilities across North America`;
  const statClubs = $("stat-clubs"); if (statClubs) statClubs.textContent = stats.club_count.toLocaleString();
  if ($("stat-stores") && stats.store_count) $("stat-stores").textContent = stats.store_count.toLocaleString();
  if ($("stat-rentals") && stats.rentals_confirmed) $("stat-rentals").textContent = stats.rentals_confirmed.toLocaleString();
  $("generated").textContent = `Data generated ${stats.generated}.`;
  const countrySel = $("country");
  for (const country of ["Canada", "USA", "Mexico"]) {
    if (!stats.by_country[country]) continue;
    const o = document.createElement("option");
    o.value = country; o.textContent = `${country} (${stats.by_country[country].toLocaleString()})`;
    countrySel.appendChild(o);
  }
  populateProvinces();
  renderProvinceStats();
  renderGroups();
  const known = clubs.filter(c => c.sheets).length;
  $('sheets-note').textContent =
    `Sheets & facility details are being collected — shown where known (${known} clubs with sheet counts; rentals confirmed for ${stats.rentals_confirmed || 0} clubs so far, checked sample not a census). Filters match known values only.`;
  const subProv = $('sub-province');
  for (const country of ["Canada", "USA", "Mexico"]) {
    const regions = stats.by_province_by_country[country];
    if (!regions) continue;
    const group = document.createElement('optgroup'); group.label = country;
    for (const region of Object.keys(regions)) {
      const o = document.createElement('option');
      o.value = `${region}, ${country}`; o.textContent = region; group.appendChild(o);
    }
    subProv.appendChild(group);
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

function populateProvinces() {
  const sel = $("province");
  const current = sel.value;
  const country = $("country").value;
  sel.innerHTML = '<option value="">All provinces / states</option>';
  const countries = country ? [country] : ["Canada", "USA", "Mexico"];
  for (const ctry of countries) {
    const regions = stats.by_province_by_country[ctry] || {};
    const group = document.createElement("optgroup"); group.label = ctry;
    for (const [prov, n] of Object.entries(regions)) {
      const o = document.createElement("option");
      o.value = prov; o.textContent = `${prov} (${n})`;
      group.appendChild(o);
    }
    sel.appendChild(group);
  }
  if ([...sel.options].some(o => o.value === current)) sel.value = current;
}

function applyFilters() {
  const q = $("q").value.trim().toLowerCase();
  const prov = $("province").value;
  const country = $("country").value;
  const minSheets = parseInt($("min-sheets").value, 10) || 0;
  const attrs = [["attr-learn","learn_to_curl"],["attr-wheelchair","wheelchair"],
                 ["attr-stick","stick_curling"],["attr-rentals","rentals"]]
                 .filter(([id]) => $(id).checked).map(([, f]) => f);
  filtered = clubs.filter(c =>
    (!country || c.country === country) &&
    (!prov || c.province === prov) &&
    (!q || c.name.toLowerCase().includes(q) || c.city.toLowerCase().includes(q)) &&
    (!$("has-website").checked || c.website) &&
    (!$("has-email").checked || c.email) &&
    (!$("has-phone").checked || c.phone) &&
    (!minSheets || (c.sheets && c.sheets >= minSheets)) &&
    attrs.every(f => c[f] === true)
  );
  filteredStores = stores.filter(s =>
    (!country || s.country === country) &&
    (!prov || s.province === prov) &&
    (!q || s.name.toLowerCase().includes(q) || (s.city||'').toLowerCase().includes(q)));
  const sort = userPos ? "near" : $("sort").value;
  const by = {
    province: (a, b) => ({"Canada":0,"USA":1,"Mexico":2}[a.country]??9)-({"Canada":0,"USA":1,"Mexico":2}[b.country]??9) || a.province.localeCompare(b.province) || a.city.localeCompare(b.city) || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    city: (a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name),
    near: (a, b) => distanceKm(userPos, a) - distanceKm(userPos, b),
  }[sort];
  filtered.sort(by);
  shown = PAGE;
  renderResults(); renderStores();
  if (view === "map") renderMap();
}

function badges(c) {
  const b = [];
  if (c.sheets) b.push(`${c.sheets} sheets`);
  if (c.learn_to_curl) b.push("Learn-to-curl");
  if (c.wheelchair) b.push("Wheelchair");
  if (c.stick_curling) b.push("Stick");
  if (c.rentals) b.push(c.rental_type && c.rental_type !== "facility" ? `Rentals (${c.rental_type})` : "Rentals");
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
      <p>${esc(c.city)}, ${esc(c.province)}, ${esc(c.country)}</p>
      ${badges(c)}
    </button>`).join("") || `<p class="muted">No clubs match those filters.</p>`;
  $("show-more").hidden = shown >= filtered.length;
  document.querySelectorAll("#results .card").forEach(el =>
    el.addEventListener("click", () => showDetail(slice[Number(el.dataset.idx)])));
}

function renderStores() {
  const show = $('layer-stores').checked;
  $('stores-section').hidden = !show;
  if (!show) return;
  const online = filteredStores.filter(s => s.type === 'online_only').length;
  $('stores-note').textContent = `${filteredStores.length} equipment store${filteredStores.length===1?'':'s'} match (${online} online-only, no map pin). Specialist and documented curling-department stores only.`;
  $('stores').innerHTML = filteredStores.map(s => `
    <article class="card"><h3>${s.website ? `<a href="${esc(s.website)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name)}</h3>
    <p>${esc([s.city, s.province, s.country].filter(Boolean).join(', '))}${s.type==='online_only' ? ' · Online only' : ''}</p>
    ${s.address ? `<p class="muted">${esc(s.address)}</p>` : ''}
    ${s.phone ? `<p class="muted">${esc(s.phone)}</p>` : ''}
    <div class="badges"><span class="badge">${esc(s.type.replace(/_/g,' '))}</span>${s.brands ? `<span class="badge">${esc(s.brands)}</span>` : ''}</div></article>`).join('')
    || '<p class="muted">No equipment stores match those filters.</p>';
}
function showDetail(c) {
  const rows = [
    ["Location", `${c.city}, ${c.province}, ${c.country}`],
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
  const entries = [];
  for (const country of ["Canada", "USA", "Mexico"])
    for (const [prov, n] of Object.entries(stats.by_province_by_country[country] || {}))
      entries.push([prov, n, country]);
  $("province-stats").innerHTML = entries
    .sort((a, b) => b[1] - a[1])
    .map(([prov, n, country]) => `<button type="button" class="stat" data-prov="${esc(prov)}" data-country="${esc(country)}" aria-label="Show clubs in ${esc(prov)}, ${esc(country)}"><strong>${n}</strong>${esc(prov)}<small>${esc(country)}</small></button>`)
    .join("");
  document.querySelectorAll(".stat").forEach(el => el.addEventListener("click", () => {
    $("country").value = el.dataset.country;
    populateProvinces();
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

$("country").addEventListener("input", () => { populateProvinces(); applyFilters(); });
for (const id of ["q", "province", "sort", "has-website", "has-email", "has-phone",
                  "min-sheets", "attr-learn", "attr-wheelchair", "attr-stick", "attr-rentals", "layer-clubs", "layer-stores"])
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
let leafletMap = null, clusterLayer = null, storeLayer = null, userMarker = null;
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
  leafletMap.fitBounds([[14, -168], [72, -52]]);  // North America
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
  storeLayer = L.layerGroup(); leafletMap.addLayer(storeLayer);
}

function clubPopup(c) {
  const el = document.createElement('div');
  el.className = 'map-popup';
  el.innerHTML = `<strong>${esc(c.name)}</strong><br>${esc(c.city)}, ${esc(c.province)}, ${esc(c.country)}` +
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
    `Approximate locations for ${($('layer-clubs').checked ? pts.length : 0).toLocaleString()} clubs and ${($('layer-stores').checked ? filteredStores.filter(s=>s.lat).length : 0).toLocaleString()} equipment stores: ` +
    `${(byPrecision.address || 0).toLocaleString()} by street address, ` +
    `${(byPrecision.street || 0).toLocaleString()} by street, ` +
    `${(byPrecision.city || 0).toLocaleString()} by city, ` +
    `${(byPrecision.province || 0).toLocaleString()} by province. ` +
    'Click a cluster to zoom in, a pin for club details.';
  if (!(await loadLeaflet())) { $('map-fallback').hidden = false; return; }
  if (!leafletMap) initMap();
  clusterLayer.clearLayers(); storeLayer.clearLayers();
  const showClubs = $('layer-clubs').checked, showStores = $('layer-stores').checked;
  const storePts = showStores ? filteredStores.filter(s => s.lat && s.lng) : [];
  for (const s of storePts) {
    const icon = L.divIcon({className: 'store-pin', html: '<span style="background:#e87722;color:#fff;border:2px solid #fff;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-weight:700;box-shadow:0 1px 4px rgba(0,0,0,.4)">$</span>', iconSize: [22,22], iconAnchor: [11,11]});
    const m = L.marker([s.lat, s.lng], {icon, title: `${s.name}, ${s.city}`});
    m.bindPopup(`<strong>${esc(s.name)}</strong><br>${esc(s.type.replace(/_/g,' '))}<br>${esc([s.address, s.city, s.province, s.country].filter(Boolean).join(', '))}` +
      (s.phone ? `<br>${esc(s.phone)}` : '') +
      (s.website ? `<br><a href="${esc(s.website)}" target="_blank" rel="noopener">Website</a>` : ''));
    storeLayer.addLayer(m);
  }
  for (const c of (showClubs ? pts : [])) {
    const m = L.marker([c.lat, c.lng], {title: `${c.name}, ${c.city}`});
    m.bindPopup(clubPopup(c));
    clusterLayer.addLayer(m);
  }
  setTimeout(() => leafletMap.invalidateSize(), 50);
  const prov = $('province').value;
  const country = $('country').value;
  const fitKey = `${country}|${prov}`;
  if (centerOnUserPending && userPos) {
    centerOnUserPending = false;
    leafletMap.setView([userPos.lat, userPos.lng], 9);
  } else if (fitKey !== lastFitProvince) {
    lastFitProvince = fitKey;
    if ((prov || country) && pts.length) {
      leafletMap.fitBounds(L.latLngBounds(pts.map(c => [c.lat, c.lng])), {padding: [30, 30]});
    } else if (!prov && !country) {
      leafletMap.fitBounds([[14, -168], [72, -52]]);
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
    status.textContent = 'Please enter your email and choose a province or state.';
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
    status.textContent = 'Thanks — you are subscribed. Watch for curling updates in your province or state.';
    e.target.reset();
  } catch (err) {
    status.textContent = err.message === 'static' || err instanceof TypeError
      ? 'Signup opens when the full site launches at curling.boozedonkey.com — check back soon.'
      : err.message;
  }
}
