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
