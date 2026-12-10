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
      status.textContent = "Could not create the site: " +
        (data.error || ("server returned " + res.status));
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
    status.textContent = "Network error — please try again.";
  } finally {
    button.disabled = false;
  }
});
