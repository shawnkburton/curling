"use strict";
const PAGE = 60;
let clubs = [], groups = [], stats = null, shown = PAGE, filtered = [];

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
  applyFilters();
}

function applyFilters() {
  const q = $("q").value.trim().toLowerCase();
  const prov = $("province").value;
  filtered = clubs.filter(c =>
    (!prov || c.province === prov) &&
    (!q || c.name.toLowerCase().includes(q) || c.city.toLowerCase().includes(q)) &&
    (!$("has-website").checked || c.website) &&
    (!$("has-email").checked || c.email) &&
    (!$("has-phone").checked || c.phone)
  );
  const sort = $("sort").value;
  const by = {
    province: (a, b) => a.province.localeCompare(b.province) || a.city.localeCompare(b.city) || a.name.localeCompare(b.name),
    name: (a, b) => a.name.localeCompare(b.name),
    city: (a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name),
  }[sort];
  filtered.sort(by);
  shown = PAGE;
  renderResults();
}

function badges(c) {
  const b = [];
  if (c.website) b.push("Website");
  if (c.email) b.push("Email");
  if (c.phone) b.push("Phone");
  if (c.address) b.push("Address");
  return b.length ? `<div class="badges">${b.map(x => `<span class="badge">${x}</span>`).join("")}</div>` : "";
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

for (const id of ["q", "province", "sort", "has-website", "has-email", "has-phone"])
  $(id).addEventListener("input", applyFilters);
$("show-more").addEventListener("click", () => { shown += PAGE; renderResults(); });
$("detail-close").addEventListener("click", () => $("detail").close());

load().catch(err => { $("tagline").textContent = "Could not load directory data."; console.error(err); });
