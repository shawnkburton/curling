"use strict";
// The Sheet — newsletter signup page. Same fields, consent, honeypot and
// POST /api/subscribe behaviour as the directory page form in app.js.
const $ = id => document.getElementById(id);

const REGIONS = {
  "Canada": ["Alberta", "British Columbia", "Manitoba", "New Brunswick",
    "Newfoundland and Labrador", "Northwest Territories", "Nova Scotia",
    "Nunavut", "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan",
    "Yukon"],
  "USA": ["Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado",
    "Connecticut", "Delaware", "District of Columbia", "Florida", "Georgia",
    "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky",
    "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota",
    "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire",
    "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota",
    "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island",
    "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont",
    "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming"],
  "Mexico": ["Estado de México"],
};

function populateRegions() {
  const sel = $("sub-province");
  for (const [country, regions] of Object.entries(REGIONS)) {
    const group = document.createElement("optgroup");
    group.label = country;
    for (const region of regions) {
      const o = document.createElement("option");
      o.value = `${region}, ${country}`;
      o.textContent = region;
      group.appendChild(o);
    }
    sel.appendChild(group);
  }
}

async function subscribe(e) {
  e.preventDefault();
  const status = $("sub-status");
  const payload = {
    email: $("sub-email").value.trim(),
    province: $("sub-province").value,
    consent: $("sub-consent").checked,
    website: $("sub-website").value,
    source: "newsletter-page",
  };
  if (!payload.email || !payload.province) {
    status.textContent = "Please enter your email and choose a province or state.";
    return;
  }
  if (!payload.consent) {
    status.textContent = "Please tick the consent box so we can email you.";
    return;
  }
  try {
    const res = await fetch("/api/subscribe", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(payload),
    });
    if (res.status === 404 || res.status === 405) throw new Error("static");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Signup failed — please try again.");
    status.textContent = "Thanks — you are subscribed to The Sheet. Watch for curling updates in your province or state.";
    e.target.reset();
  } catch (err) {
    status.textContent = err.message === "static" || err instanceof TypeError
      ? "Signup opens when the full site launches at curling.boozedonkey.com — check back soon."
      : err.message;
  }
}

async function copyLink() {
  const url = location.origin + location.pathname;
  const status = $("copy-status");
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = "Link copied: " + url;
  } catch {
    status.textContent = "Copy this link: " + url;
  }
}

populateRegions();
$("subscribe-form").addEventListener("submit", subscribe);
$("copy-link").addEventListener("click", copyLink);
if (location.hostname.endsWith("github.io") || location.protocol === "file:") {
  $("sub-status").textContent =
    "Signup opens when the full site launches at curling.boozedonkey.com — check back soon.";
  $("subscribe-form").querySelector('button[type="submit"]').disabled = true;
}
