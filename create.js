"use strict";

const $ = (id) => document.getElementById(id);
const clubName = $("club-name");
const slugInput = $("slug");
let slugTouched = false;

function suggestSlug(name) {
  let s = name
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  // "Victoria Curling Club" -> "victoria"
  s = s.replace(/-(curling-club|curling|club)$/, "");
  return s.slice(0, 40).replace(/-+$/, "");
}

function updatePreview() {
  const slug = slugInput.value.trim().toLowerCase() || "yourclub";
  $("slug-preview").textContent = slug + ".curling.com";
  $("slug-preview-test").textContent =
    "Launches first as " + slug + ".curling.boozedonkey.com";
}

clubName.addEventListener("input", () => {
  if (!slugTouched) {
    slugInput.value = suggestSlug(clubName.value);
    updatePreview();

  }
});
slugInput.addEventListener("input", () => {
  slugTouched = true;
  slugInput.value = slugInput.value.toLowerCase().replace(/[^a-z0-9-]/g, "");
  updatePreview();
});
updatePreview();

const IS_STATIC = location.hostname.endsWith("github.io") || location.protocol === "file:";
if (IS_STATIC) {
  const notice = $("static-notice");
  notice.hidden = false;
  notice.textContent = "Club-site reservations open when the full site launches at " +
    "curling.boozedonkey.com. This preview can't accept reservations yet — please check back at launch.";
  $("submit").disabled = true;
  $("submit").textContent = "Reservations open at launch";
}

function lines(id) {
  return $(id).value.split("\n").map((s) => s.trim()).filter(Boolean);
}

// "Copy our existing website": server extracts plain text from the
// club's public site; values are applied with .value / textContent
// only (never innerHTML), so imported markup cannot inject anything.
$("import-button").addEventListener("click", async () => {
  const status = $("import-status");
  const button = $("import-button");
  const url = $("import-url").value.trim();
  if (IS_STATIC) {
    status.textContent = "Website import opens when the full site launches at " +
      "curling.boozedonkey.com — you can still fill in the form manually below.";
    return;
  }
  if (!url) {
    status.textContent = "Enter your existing website URL first.";
    return;
  }
  if (!$("import-rights").checked) {
    status.textContent = "Please confirm this is your club's website and " +
      "you have rights to reuse its content.";
    return;
  }
  button.disabled = true;
  status.textContent = "Importing from your website…";
  try {
    const res = await fetch("/api/import-website", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, rights_confirmed: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      status.textContent = (res.status === 404 || res.status === 405)
        ? "Website import opens when the full site launches at curling.boozedonkey.com — you can still fill in the form manually below."
        : "Could not import: " + (data.error || "please check the URL and try again.");
      return;
    }
    const setIf = (id, value) => { if (value) $(id).value = value; };
    if (!clubName.value.trim() && data.club_name) {
      clubName.value = data.club_name;
      if (!slugTouched) {
        slugInput.value = suggestSlug(clubName.value);
        updatePreview();
      }
    }
    setIf("tagline", data.tagline);
    setIf("about", data.about);
    if (Array.isArray(data.leagues) && data.leagues.length)
      $("leagues").value = data.leagues.join("\n");
    if (Array.isArray(data.bonspiels) && data.bonspiels.length)
      $("bonspiels").value = data.bonspiels.join("\n");
    setIf("contact-email", data.contact_email);
    setIf("phone", data.phone);
    setIf("website", data.website);
    setIf("image-url", data.image_url);
    const pages = Array.isArray(data.pages_fetched) ? data.pages_fetched.length : 1;
    status.textContent = "Imported from " + (data.source_url || url) +
      " (" + pages + " page" + (pages === 1 ? "" : "s") +
      "). Please review and edit everything below before submitting.";
  } catch (err) {
    status.textContent = "Could not reach the server — website import opens " +
      "at curling.boozedonkey.com; you can still fill in the form manually below.";
  } finally {
    button.disabled = false;
  }
});

$("create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = $("form-status");
  const button = $("submit");
  const payload = {
    club_name: clubName.value.trim(),
    slug: slugInput.value.trim().toLowerCase(),
    city: $("city").value.trim(),
    province: $("province").value,
    contact_email: $("contact-email").value.trim(),
    tagline: $("tagline").value.trim(),
    about: $("about").value.trim(),
    leagues: lines("leagues"),
    bonspiels: lines("bonspiels"),
    website: $("website").value.trim(),
    image_url: $("image-url").value.trim(),
    phone: $("phone").value.trim(),
    sheets: $("sheets").value ? parseInt($("sheets").value, 10) : null,
    learn_to_curl: $("learn-to-curl").checked || null,
    wheelchair: $("wheelchair").checked || null,
    stick_curling: $("stick-curling").checked || null,
    rentals: $("rentals").checked || null,
  };
  button.disabled = true;
  status.textContent = "Reserving your club site…";
  try {
    const res = await fetch("/api/club-sites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      status.textContent = (res.status === 404 || res.status === 405)
        ? "Club-site reservations open when the full site launches at curling.boozedonkey.com — please check back at launch."
        : "Could not create the site: " + (data.error || "please try again.");
      return;
    }
    status.textContent = "";
    const strong = document.createElement("strong");
    strong.textContent = "Reserved! ";
    const link = document.createElement("a");
    link.href = data.url;
    link.textContent = data.url;
    status.append(
      strong,
      document.createTextNode(
        "Your club site is pending approval and will go live at "),
      link,
      document.createTextNode(
        " once approved. The same name becomes " + data.slug +
        ".curling.com in production.")
    );
    $("create-form").reset();
    slugTouched = false;
    updatePreview();
  } catch (err) {
    status.textContent = "Could not reach the server — reservations open at curling.boozedonkey.com; please try again there.";
  } finally {
    button.disabled = false;
  }
});

// Add European country/region options from directory stats (static
// North America options above remain as fallback if fetch fails).
(async () => {
  try {
    const stats = await fetch("data/stats.json").then(r => r.json());
    const na = ["Canada", "USA", "Mexico"];
    const sel = $("province");
    const existing = new Set([...sel.querySelectorAll("optgroup")].map(g => g.label));
    for (const country of Object.keys(stats.by_country).filter(c => !na.includes(c)).sort()) {
      if (existing.has(country)) continue;
      const group = document.createElement("optgroup"); group.label = country;
      const regions = Object.keys(stats.by_province_by_country[country] || {}).filter(Boolean);
      for (const region of (regions.length ? regions : [country])) {
        const o = document.createElement("option");
        o.value = region === country ? country : `${region}, ${country}`;
        o.textContent = region;
        group.appendChild(o);
      }
      sel.appendChild(group);
    }
  } catch { /* keep static options */ }
})();
