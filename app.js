"use strict";
const PAGE = 60;
let clubs = [], groups = [], stores = [], bonspiels = [], stats = null, shown = PAGE, filtered = [], filteredStores = [], filteredBonspiels = [], bonspielShown = PAGE, view = 'list', userPos = null;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const NA_COUNTRIES = ["Canada", "USA", "Mexico"];
const CONTINENTS = {"North America": NA_COUNTRIES, "Europe": []};
// Europe list is filled from stats in load() so new countries appear automatically.
function allCountries() {
  return [...NA_COUNTRIES, ...Object.keys(stats.by_country).filter(c => !NA_COUNTRIES.includes(c)).sort()];
}
const loc = (...parts) => parts.filter(Boolean).join(", ");

async function load() {
  const [c, g, s, st, bs] = await Promise.all([
    fetch("data/clubs.json").then(r => r.json()),
    fetch("data/groups.json").then(r => r.json()),
    fetch("data/stats.json").then(r => r.json()),
    fetch("data/stores.json").then(r => r.json()).catch(() => []),
    fetch("data/bonspiels.json").then(r => r.ok ? r.json() : []).catch(() => []),
  ]);
  clubs = c; groups = g; stats = s; stores = st; bonspiels = bs;
  CONTINENTS["Europe"] = Object.keys(stats.by_country).filter(x => !NA_COUNTRIES.includes(x)).sort();
  $("tagline").textContent = `${stats.club_count.toLocaleString()} curling clubs and facilities across North America and Europe`;
  const statClubs = $("stat-clubs"); if (statClubs) statClubs.textContent = stats.club_count.toLocaleString();
  if ($("stat-stores") && stats.store_count) $("stat-stores").textContent = stats.store_count.toLocaleString();
  if ($("stat-rentals") && stats.rentals_confirmed) $("stat-rentals").textContent = stats.rentals_confirmed.toLocaleString();
  if ($("stat-bonspiels")) $("stat-bonspiels").textContent =
    (stats.bonspiel_count ?? bonspiels.length).toLocaleString();
  $("generated").textContent = `Data generated ${stats.generated}.`;
  const countrySel = $("country");
  for (const [continent, countries] of Object.entries(CONTINENTS)) {
    const present = countries.filter(c => stats.by_country[c]);
    if (!present.length) continue;
    const group = document.createElement("optgroup"); group.label = continent;
    for (const country of present) {
      const o = document.createElement("option");
      o.value = country; o.textContent = `${country} (${stats.by_country[country].toLocaleString()})`;
      group.appendChild(o);
    }
    countrySel.appendChild(group);
  }
  const statCountries = $("stat-countries");
  if (statCountries) statCountries.textContent = Object.keys(stats.by_country).length;
  populateProvinces();
  populateBonspielFilters();
  renderBonspiels();
  updateTravelLink();
  renderProvinceStats();
  renderGroups();
  const known = clubs.filter(c => c.sheets).length;
  $('sheets-note').textContent =
    `Sheets & facility details are being collected — shown where known (${known} clubs with sheet counts; rentals confirmed for ${stats.rentals_confirmed || 0} clubs so far, checked sample not a census). Filters match known values only.`;
  const subProv = $('sub-province');
  for (const country of allCountries()) {
    const regions = Object.keys(stats.by_province_by_country[country] || {}).filter(Boolean);
    const group = document.createElement('optgroup'); group.label = country;
    if (!regions.length) {
      const o = document.createElement('option');
      o.value = country; o.textContent = country; group.appendChild(o);
    }
    for (const region of regions) {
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
  sel.innerHTML = '<option value="">All provinces / states / regions</option>';
  const countries = country ? [country] : allCountries();
  for (const ctry of countries) {
    const regions = stats.by_province_by_country[ctry] || {};
    const group = document.createElement("optgroup"); group.label = ctry;
    for (const [prov, n] of Object.entries(regions)) {
      if (!prov) continue;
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
    province: (a, b) => (NA_COUNTRIES.includes(a.country)?0:1)-(NA_COUNTRIES.includes(b.country)?0:1) || a.country.localeCompare(b.country) || a.province.localeCompare(b.province) || a.city.localeCompare(b.city) || a.name.localeCompare(b.name),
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
      <p>${esc(loc(c.city, c.province, c.country))}</p>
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
    ["Location", loc(c.city, c.province, c.country)],
    ["Address", c.address],
    ["Sheets", c.sheets ? String(c.sheets) : ""],
    ["Facilities", [["learn_to_curl","Learn-to-curl"],["wheelchair","Wheelchair curling"],
      ["stick_curling","Stick curling"],["rentals","Ice / facility rentals"]]
      .filter(([f]) => c[f] === true).map(([, label]) => label).join(" · ")],
    ["Map location", {address:"By street address (approx.)", street:"By street (approx.)",
      city:"By city (approx.)", province:"By region (approx.)", country:"By country (approx.)"}[c.coord_precision] || ""],
    ["Website", c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener">${esc(c.website.replace(/^https?:\/\//, ""))}</a>` : ""],
    ["Email", c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ""],
    ["Phone", c.phone ? `<a href="tel:${esc(c.phone.replace(/[^+\d]/g, ""))}">${esc(c.phone)}</a>` : ""],
    ["Listing status", c.verification],
    ["Source", c.source_url ? `<a href="${esc(c.source_url)}" target="_blank" rel="noopener">${esc(c.source_name || "Source")}</a>` : esc(c.source_name)],
  ].filter(([, v]) => v);
  $("detail-body").innerHTML = `<h2 id="detail-title">${esc(c.name)}</h2><dl>` +
    rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + `</dl>` +
    `<p class="travel-prompt">Travelling here? <a href="${FB_PAGE_URL}" target="_blank" rel="noopener">Connect on Facebook before you travel</a> to ask about spare spots and drop-in games.</p>`;
  $("detail").showModal();
}

// ---------- Bonspiels, travelling, accommodation ----------
// Booking.com links are plain search links (no affiliate ID yet).
// Affiliate placeholder: once a Booking.com affiliate account exists,
// add its aid parameter in bookingUrl() below — nowhere else.
const FB_PAGE_URL = "https://www.facebook.com/profile.php?id=61597494717293";
const MONTHS = ["January","February","March","April","May","June","July",
  "August","September","October","November","December"];

function isoDatePlusDays(iso, days) {
  const d = new Date(iso + "T00:00:00Z");
  if (isNaN(d)) return "";
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function isIsoDate(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || "") && !isNaN(new Date(v + "T00:00:00Z")); }

// https://www.booking.com/searchresults.html?ss=<city, province/state>
//   &checkin=YYYY-MM-DD&checkout=YYYY-MM-DD  (dates only when known)
function bookingUrl(city, province, checkin, checkout) {
  const params = new URLSearchParams();
  const ss = [city, province].filter(Boolean).join(", ");
  if (ss) params.set("ss", ss);
  if (isIsoDate(checkin) && isIsoDate(checkout) && checkout > checkin) {
    params.set("checkin", checkin);
    params.set("checkout", checkout);
  }
  const qs = params.toString();
  return "https://www.booking.com/searchresults.html" + (qs ? "?" + qs : "");
}
function bonspielBookingUrl(b) {
  let checkin = "", checkout = "";
  if (isIsoDate(b.start_date)) {
    checkin = b.start_date;
    checkout = (isIsoDate(b.end_date) && b.end_date > b.start_date)
      ? b.end_date : isoDatePlusDays(b.start_date, 1);
  }
  return bookingUrl(b.city, b.province, checkin, checkout);
}
function formatBonspielWhen(b) {
  const fmt = iso => {
    const d = new Date(iso + "T00:00:00Z");
    return `${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  };
  if (isIsoDate(b.start_date)) {
    return (isIsoDate(b.end_date) && b.end_date > b.start_date)
      ? `${fmt(b.start_date)} – ${fmt(b.end_date)}` : fmt(b.start_date);
  }
  if (b.recurring_month) return `Usually in ${b.recurring_month} (confirm dates with the host)`;
  return "Dates to be confirmed with the host";
}

function populateBonspielFilters() {
  const fill = (id, values, allLabel) => {
    const sel = $(id), current = sel.value;
    sel.innerHTML = `<option value="">${allLabel}</option>`;
    for (const v of values) {
      const o = document.createElement("option");
      o.value = v; o.textContent = v; sel.appendChild(o);
    }
    if (values.includes(current)) sel.value = current;
  };
  const countries = [...new Set(bonspiels.map(b => b.country).filter(Boolean))].sort();
  fill("b-country", countries, "All countries");
  const country = $("b-country").value;
  const provinces = [...new Set(bonspiels
    .filter(b => !country || b.country === country)
    .map(b => b.province).filter(Boolean))].sort();
  fill("b-province", provinces, "All provinces / states / regions");
  const categories = [...new Set(bonspiels.map(b => b.category).filter(Boolean))].sort();
  fill("b-category", categories, "All categories");
}

function bonspielMatchesListFilters(b) {
  const q = $("b-q").value.trim().toLowerCase();
  const country = $("b-country").value, prov = $("b-province").value;
  const category = $("b-category").value, month = parseInt($("b-month").value, 10) || 0;
  return (!country || b.country === country) &&
    (!prov || b.province === prov) &&
    (!category || b.category === category) &&
    (!month || b.month === month) &&
    (!q || [b.name, b.host_club, b.city, b.category].join(" ").toLowerCase().includes(q));
}
function bonspielsForMap() {
  // Map pins respect the main country/province filter as well as the
  // bonspiel list filters.
  const country = $("country").value, prov = $("province").value;
  return bonspiels.filter(b => b.lat && b.lng &&
    (!country || b.country === country) &&
    (!prov || b.province === prov) &&
    bonspielMatchesListFilters(b));
}

function renderBonspiels() {
  filteredBonspiels = bonspiels.filter(bonspielMatchesListFilters);
  const note = $("bonspiels-note");
  note.textContent = bonspiels.length
    ? `${bonspiels.length.toLocaleString()} bonspiels compiled from public listings so far — coverage is partial, not a census. Always confirm dates, fees and entry details with the host club.`
    : "Bonspiel listings are being compiled from public sources — none are listed yet, and coverage will be partial, not a census. Check the Facebook groups below for upcoming bonspiels in the meantime.";
  $("bonspiel-count").textContent = bonspiels.length
    ? `${filteredBonspiels.length.toLocaleString()} bonspiel${filteredBonspiels.length === 1 ? "" : "s"} found`
    : "";
  const slice = filteredBonspiels.slice(0, bonspielShown);
  $("bonspiel-results").innerHTML = slice.map(b => {
    const place = [b.city, b.province, b.country].filter(Boolean).join(", ");
    const links = [];
    if (b.website_url) links.push(`<a href="${esc(b.website_url)}" target="_blank" rel="noopener">Registration / event site</a>`);
    if (b.source_url && b.source_url !== b.website_url)
      links.push(`<a href="${esc(b.source_url)}" target="_blank" rel="noopener">Source listing</a>`);
    links.push(`<a href="${esc(bonspielBookingUrl(b))}" target="_blank" rel="noopener">Find accommodation</a>`);
    links.push(`<a href="${FB_PAGE_URL}" target="_blank" rel="noopener">Connect on Facebook before you travel</a>`);
    return `<article class="card bonspiel-card">
      <h3>${esc(b.name)}</h3>
      <p>${esc(place)}</p>
      ${b.host_club ? `<p class="muted">Host: ${esc(b.host_club)}</p>` : ""}
      <p>${esc(formatBonspielWhen(b))}</p>
      ${b.entry_fee ? `<p class="muted">Entry fee: ${esc(b.entry_fee)}</p>` : ""}
      ${b.category ? `<div class="badges"><span class="badge">${esc(b.category)}</span></div>` : ""}
      <p class="card-links">${links.join(" · ")}</p>
    </article>`;
  }).join("") || (bonspiels.length
    ? `<p class="muted">No bonspiels match those filters.</p>` : "");
  $("bonspiel-more").hidden = bonspielShown >= filteredBonspiels.length;
}

function updateTravelLink() {
  const city = $("travel-city").value.trim();
  const province = $("travel-province").value.trim();
  const checkin = $("travel-checkin").value;
  const checkout = $("travel-checkout").value;
  const status = $("travel-status");
  if ((checkin && !checkout) || (!checkin && checkout)) {
    status.textContent = "Pick both check-in and check-out dates, or neither.";
  } else if (checkin && checkout && checkout <= checkin) {
    status.textContent = "Check-out must be after check-in — dates left off the search link.";
  } else {
    status.textContent = city
      ? "Opens Booking.com search results in a new tab."
      : "Enter a city to search accommodation there.";
  }
  $("travel-booking-link").href = bookingUrl(city, province, checkin, checkout);
}

function renderProvinceStats() {
  const entries = [];
  for (const country of allCountries())
    for (const [prov, n] of Object.entries(stats.by_province_by_country[country] || {}))
      if (prov) entries.push([prov, n, country]);
  entries.sort((a, b) => b[1] - a[1]);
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
                  "min-sheets", "attr-learn", "attr-wheelchair", "attr-stick", "attr-rentals", "layer-clubs", "layer-stores", "layer-bonspiels"])
  $(id).addEventListener("input", applyFilters);
$("show-more").addEventListener("click", () => { shown += PAGE; renderResults(); });
for (const id of ["b-q", "b-province", "b-category", "b-month"])
  $(id).addEventListener("input", () => {
    bonspielShown = PAGE; renderBonspiels();
    if (view === "map") renderMap();
  });
$("b-country").addEventListener("input", () => {
  populateBonspielFilters(); bonspielShown = PAGE; renderBonspiels();
  if (view === "map") renderMap();
});
$("bonspiel-more").addEventListener("click", () => { bonspielShown += PAGE; renderBonspiels(); });
for (const id of ["travel-city", "travel-province", "travel-checkin", "travel-checkout"])
  $(id).addEventListener("input", updateTravelLink);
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
let leafletMap = null, clusterLayer = null, storeLayer = null, bonspielLayer = null, userMarker = null;
let leafletLoading = null, lastFitProvince = null, centerOnUserPending = false;
const PRECISION_NOTE = {address: "Plotted by street address (approx.)",
  street: "Plotted by street (approx.)", city: "Plotted by city (approx.)",
  province: "Plotted by region (approx.)", country: "Plotted by country (approx.)"};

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
  leafletMap.fitBounds([[14, -168], [72, 90]]);  // North America + Europe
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
  bonspielLayer = L.layerGroup(); leafletMap.addLayer(bonspielLayer);
}

function clubPopup(c) {
  const el = document.createElement('div');
  el.className = 'map-popup';
  el.innerHTML = `<strong>${esc(c.name)}</strong><br>${esc(loc(c.city, c.province, c.country))}` +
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
  const bonspielPts = $('layer-bonspiels').checked ? bonspielsForMap() : [];
  $('map-note').textContent =
    `Approximate locations for ${($('layer-clubs').checked ? pts.length : 0).toLocaleString()} clubs, ${($('layer-stores').checked ? filteredStores.filter(s=>s.lat).length : 0).toLocaleString()} equipment stores and ${bonspielPts.length.toLocaleString()} bonspiel hosts: ` +
    `${(byPrecision.address || 0).toLocaleString()} by street address, ` +
    `${(byPrecision.street || 0).toLocaleString()} by street, ` +
    `${(byPrecision.city || 0).toLocaleString()} by city, ` +
    `${(byPrecision.province || 0).toLocaleString()} by region, ${(byPrecision.country || 0).toLocaleString()} by country. ` +
    'Click a cluster to zoom in, a pin for club details.';
  if (!(await loadLeaflet())) { $('map-fallback').hidden = false; return; }
  if (!leafletMap) initMap();
  clusterLayer.clearLayers(); storeLayer.clearLayers(); bonspielLayer.clearLayers();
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
  for (const b of bonspielPts) {
    const icon = L.divIcon({className: 'bonspiel-pin', html: '<span style="background:#7b2d8b;color:#fff;border:2px solid #fff;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-weight:700;box-shadow:0 1px 4px rgba(0,0,0,.4)">\u2605</span>', iconSize: [24,24], iconAnchor: [12,12]});
    const m = L.marker([b.lat, b.lng], {icon, title: `${b.name}, ${b.city}`});
    m.bindPopup(`<strong>${esc(b.name)}</strong><br>${esc([b.host_club, b.city, b.province].filter(Boolean).join(', '))}` +
      `<br>${esc(formatBonspielWhen(b))}` +
      (b.website_url ? `<br><a href="${esc(b.website_url)}" target="_blank" rel="noopener">Registration / event site</a>` : '') +
      `<br><a href="${esc(bonspielBookingUrl(b))}" target="_blank" rel="noopener">Find accommodation</a>` +
      `<br><a href="${FB_PAGE_URL}" target="_blank" rel="noopener">Connect on Facebook before you travel</a>`);
    bonspielLayer.addLayer(m);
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
    const fitPts = (showClubs ? pts : []).concat(bonspielPts);
    if ((prov || country) && fitPts.length) {
      leafletMap.fitBounds(L.latLngBounds(fitPts.map(c => [c.lat, c.lng])), {padding: [30, 30]});
    } else if (!prov && !country) {
      leafletMap.fitBounds([[14, -168], [72, 90]]);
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
    status.textContent = 'Please enter your email and choose a province, state or region.';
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
    status.textContent = 'Thanks — you are subscribed. Watch for curling updates in your province, state or region.';
    e.target.reset();
  } catch (err) {
    status.textContent = err.message === 'static' || err instanceof TypeError
      ? 'Signup opens when the full site launches at curling.boozedonkey.com — check back soon.'
      : err.message;
  }
}
