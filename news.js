"use strict";
// Curling news headlines from /api/news. All feed content is inserted via
// textContent, never innerHTML, so headlines/summaries cannot inject markup.
(function () {
  const box = document.getElementById("news");
  const updated = document.getElementById("news-updated");
  if (!box) return;

  function message(text) {
    box.replaceChildren();
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = text;
    box.appendChild(p);
  }

  function formatDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString(undefined, {
      year: "numeric", month: "short", day: "numeric",
    });
  }

  if (location.hostname.endsWith("github.io") || location.protocol === "file:") {
    message("Live curling news opens when the full site launches at curling.boozedonkey.com.");
    return;
  }
  fetch("/api/news")
    .then(r => {
      if (!r.ok) throw new Error("news request failed");
      return r.json();
    })
    .then(data => {
      const items = Array.isArray(data.items) ? data.items : [];
      if (updated && data.fetched_at) {
        const when = new Date(data.fetched_at);
        updated.textContent = isNaN(when)
          ? ""
          : `Updated ${when.toLocaleString()}${data.stale ? " (showing last available headlines)" : ""}.`;
      }
      if (!items.length) {
        message("No curling headlines available right now — please check back later.");
        return;
      }
      box.replaceChildren();
      for (const item of items) {
        const card = document.createElement("article");
        card.className = "card news-card";

        const h = document.createElement("h3");
        const a = document.createElement("a");
        // Only link out to http(s) article URLs.
        if (/^https?:\/\//i.test(item.link || "")) {
          a.href = item.link;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
        }
        a.textContent = item.title || "Untitled";
        h.appendChild(a);
        card.appendChild(h);

        const meta = document.createElement("p");
        meta.className = "muted news-meta";
        meta.textContent = [item.source, formatDate(item.published)]
          .filter(Boolean).join(" · ");
        card.appendChild(meta);

        if (item.summary) {
          const p = document.createElement("p");
          p.textContent = item.summary;
          card.appendChild(p);
        }
        box.appendChild(card);
      }
    })
    .catch(() => {
      message("Curling news is unavailable right now — please check back later.");
    });
})();
