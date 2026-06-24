"use strict";

const STATUSES = [
  { key: "new", label: "New" },
  { key: "shortlist", label: "Shortlist" },
  { key: "review", label: "Reviewing" },
  { key: "contacted", label: "Contacted" },
  { key: "rejected", label: "Rejected" }
];
const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.key, s.label]));

const $ = (sel) => document.querySelector(sel);
const board = $("#board");
const drawer = $("#drawer");
const scrim = $("#scrim");

let applicants = [];
let activeFilter = "all";
let activeId = null;

/* ---------- data ---------- */
function load() {
  chrome.storage.local.get(["applicants"], (res) => {
    applicants = Array.isArray(res.applicants) ? res.applicants : [];
    render();
  });
}
function save() {
  chrome.storage.local.set({ applicants });
}

// live update if capture happens in another tab
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.applicants) {
    applicants = changes.applicants.newValue || [];
    render();
    if (activeId) renderDrawer(activeId); // keep open detail fresh
  }
});

/* ---------- helpers ---------- */
const esc = (s) =>
  (s == null ? "" : String(s)).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

function toast(msg) {
  let t = $(".toast");
  if (!t) {
    t = document.createElement("div");
    t.className = "toast";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), 1800);
}

/* ---------- stats ---------- */
function renderStats() {
  const total = applicants.length;
  const withEmail = applicants.filter((a) => a.email).length;
  const counts = {};
  STATUSES.forEach((s) => (counts[s.key] = 0));
  applicants.forEach((a) => {
    if (counts[a.status] != null) counts[a.status]++;
  });
  const active = total - counts.rejected;

  const cells = [
    { v: total, k: "Total captured", accent: false },
    { v: withEmail, k: "With email", accent: true },
    { v: active, k: "In play", accent: false },
    { v: counts.shortlist, k: "Shortlisted", accent: false },
    { v: counts.contacted, k: "Contacted", accent: false }
  ];
  $("#stats").innerHTML = cells
    .map(
      (c) =>
        `<div class="cell"><span class="v${c.accent ? " accent" : ""}">${c.v}</span><span class="k">${c.k}</span></div>`
    )
    .join("");
}

/* ---------- filters ---------- */
function renderFilters() {
  const wrap = $("#statusFilters");
  const opts = [{ key: "all", label: "All" }].concat(STATUSES);
  wrap.innerHTML = opts
    .map(
      (o) =>
        `<button class="chip" data-filter="${o.key}" aria-pressed="${
          activeFilter === o.key
        }"><span class="dot dot-${o.key}"></span>${esc(o.label)}</button>`
    )
    .join("");
  wrap.querySelectorAll(".chip").forEach((b) =>
    b.addEventListener("click", () => {
      activeFilter = b.dataset.filter;
      renderFilters();
      renderBoard();
    })
  );
}

/* ---------- board ---------- */
function currentView() {
  const q = $("#search").value.trim().toLowerCase();
  let list = applicants.slice();

  if (activeFilter !== "all") list = list.filter((a) => a.status === activeFilter);
  if (q) {
    list = list.filter((a) =>
      [a.name, a.headline, a.location, a.email, a.notes]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }

  const sort = $("#sort").value;
  const order = { new: 0, shortlist: 1, review: 2, contacted: 3, rejected: 4 };
  list.sort((a, b) => {
    if (sort === "name") return (a.name || "").localeCompare(b.name || "");
    if (sort === "email") return (b.email ? 1 : 0) - (a.email ? 1 : 0);
    if (sort === "status") return (order[a.status] ?? 9) - (order[b.status] ?? 9);
    return (b.lastSeenAt || b.capturedAt || 0) - (a.lastSeenAt || a.capturedAt || 0);
  });
  return list;
}

function cardHtml(a) {
  const st = a.status || "new";
  const email = a.email
    ? `<span class="email-tag">✉ ${esc(a.email)}</span>`
    : `<span class="no-email">no email captured</span>`;
  const loc = a.location ? `<span>📍 ${esc(a.location)}</span>` : "";
  return `<article class="card s-${st}" data-id="${esc(a.id)}" tabindex="0" role="button" aria-label="Open ${esc(a.name)}">
      <div class="card-top">
        <h3 class="name">${esc(a.name || "(unknown)")}</h3>
        <span class="status-pill pill-${st}">${esc(STATUS_LABEL[st] || st)}</span>
      </div>
      ${a.headline ? `<p class="headline">${esc(a.headline)}</p>` : ""}
      <div class="meta">${email}${loc}</div>
    </article>`;
}

function renderBoard() {
  const list = currentView();
  if (applicants.length === 0) {
    board.innerHTML = "";
    board.appendChild($("#emptyTpl").content.cloneNode(true));
    return;
  }
  if (list.length === 0) {
    board.innerHTML = `<div class="empty"><h2>No matches</h2><p>Try a different search or filter.</p></div>`;
    return;
  }
  board.innerHTML = list.map(cardHtml).join("");
  board.querySelectorAll(".card").forEach((c) => {
    const open = () => openDrawer(c.dataset.id);
    c.addEventListener("click", open);
    c.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });
}

function render() {
  renderStats();
  renderFilters();
  renderBoard();
}

/* ---------- drawer ---------- */
function openDrawer(id) {
  activeId = id;
  renderDrawer(id);
  drawer.classList.add("show");
  drawer.setAttribute("aria-hidden", "false");
  scrim.classList.add("show");
}
function closeDrawer() {
  activeId = null;
  drawer.classList.remove("show");
  drawer.setAttribute("aria-hidden", "true");
  scrim.classList.remove("show");
}

function renderDrawer(id) {
  const a = applicants.find((x) => x.id === id);
  if (!a) return closeDrawer();
  const inner = $("#drawerInner");

  const profileRow = a.profileUrl
    ? `<div class="d-row"><span class="d-key">Profile</span><a href="${esc(a.profileUrl)}" target="_blank" rel="noopener">${esc(a.profileUrl.replace("https://www.linkedin.com", ""))}</a></div>`
    : "";
  const emailRow = a.email
    ? `<div class="d-row"><span class="d-key">Email</span><span><a href="mailto:${esc(a.email)}">${esc(a.email)}</a><button class="copy-btn" data-copy="${esc(a.email)}">Copy</button></span></div>`
    : `<div class="d-row"><span class="d-key">Email</span><span class="no-email">Not captured. Open the profile's contact info, then capture again.</span></div>`;
  const locRow = a.location
    ? `<div class="d-row"><span class="d-key">Location</span><span>${esc(a.location)}</span></div>`
    : "";
  const capRow = a.capturedAt
    ? `<div class="d-row"><span class="d-key">Captured</span><span>${new Date(a.capturedAt).toLocaleString()}</span></div>`
    : "";

  inner.innerHTML = `
    <button class="drawer-close" id="drawerClose" aria-label="Close">×</button>
    <h2>${esc(a.name || "(unknown)")}</h2>
    ${a.headline ? `<p class="d-headline">${esc(a.headline)}</p>` : ""}
    ${profileRow}${emailRow}${locRow}${capRow}

    <div class="d-section-label">Pipeline status</div>
    <div class="status-picker" id="statusPicker">
      ${STATUSES.map(
        (s) =>
          `<button class="chip" data-status="${s.key}" aria-pressed="${a.status === s.key}"><span class="dot dot-${s.key}"></span>${s.label}</button>`
      ).join("")}
    </div>

    <div class="d-section-label">Notes</div>
    <textarea id="notes" placeholder="Interview thoughts, follow-ups, links…">${esc(a.notes || "")}</textarea>

    <div class="drawer-foot">
      <button class="btn btn-danger" id="deleteOne">Delete applicant</button>
      ${a.profileUrl ? `<a class="btn btn-primary" href="${esc(a.profileUrl)}" target="_blank" rel="noopener">Open profile ↗</a>` : ""}
    </div>`;

  $("#drawerClose").addEventListener("click", closeDrawer);
  inner.querySelectorAll(".copy-btn").forEach((b) =>
    b.addEventListener("click", () => {
      navigator.clipboard.writeText(b.dataset.copy);
      toast("Email copied");
    })
  );
  $("#statusPicker").querySelectorAll(".chip").forEach((b) =>
    b.addEventListener("click", () => {
      a.status = b.dataset.status;
      save();
      renderDrawer(id);
      renderStats();
      renderBoard();
    })
  );
  const notes = $("#notes");
  let nTimer;
  notes.addEventListener("input", () => {
    clearTimeout(nTimer);
    nTimer = setTimeout(() => {
      a.notes = notes.value;
      save();
    }, 400);
  });
  $("#deleteOne").addEventListener("click", () => {
    applicants = applicants.filter((x) => x.id !== id);
    save();
    closeDrawer();
    render();
    toast("Applicant removed");
  });
}

scrim.addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeDrawer();
    $("#settingsModal").classList.remove("show");
  }
});

/* ---------- export ---------- */
function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function exportCsv() {
  if (!applicants.length) return toast("Nothing to export");
  const cols = ["name", "email", "headline", "location", "status", "profileUrl", "notes"];
  const rows = [cols.join(",")];
  applicants.forEach((a) => rows.push(cols.map((c) => csvCell(a[c])).join(",")));
  const stamp = new Date().toISOString().slice(0, 10);
  download(`applicants-${stamp}.csv`, rows.join("\n"), "text/csv");
  toast(`Exported ${applicants.length} applicants`);
}
function exportJson() {
  if (!applicants.length) return toast("Nothing to export");
  const stamp = new Date().toISOString().slice(0, 10);
  download(`applicants-${stamp}.json`, JSON.stringify(applicants, null, 2), "application/json");
  toast(`Exported ${applicants.length} applicants`);
}

/* ---------- settings ---------- */
const DEFAULT_CARDS = [
  "li.hiring-applicants__list-item",
  "li.artdeco-list__item",
  "div.application-outlet li",
  "[data-test-paginated-list-item]",
  "ol > li"
].join("\n");
const DEFAULT_NAME = [
  "[aria-label]",
  "span.artdeco-entity-lockup__title",
  ".hiring-people-card__title",
  "a[href*='/in/'] span",
  "a[href*='/in/']"
].join("\n");
const DEFAULT_CONTACT = [
  "a#top-card-text-details-contact-info",
  "a[href*='overlay/contact-info']",
  "a[data-control-name*='contact']",
  "button[aria-label*='contact' i]",
  "a[aria-label*='contact' i]"
].join("\n");

function openSettings() {
  chrome.storage.local.get(["selectors"], (res) => {
    const sel = res.selectors || {};
    $("#selCards").value = (sel.cards || []).join("\n") || DEFAULT_CARDS;
    $("#selName").value = (sel.nameWithin || []).join("\n") || DEFAULT_NAME;
    $("#selContact").value = (sel.contactTrigger || []).join("\n") || DEFAULT_CONTACT;
    $("#settingsModal").classList.add("show");
  });
}
function saveSettings() {
  const cards = $("#selCards").value.split("\n").map((s) => s.trim()).filter(Boolean);
  const nameWithin = $("#selName").value.split("\n").map((s) => s.trim()).filter(Boolean);
  const contactTrigger = $("#selContact").value.split("\n").map((s) => s.trim()).filter(Boolean);
  chrome.storage.local.set({ selectors: { cards, nameWithin, contactTrigger } }, () => {
    $("#settingsModal").classList.remove("show");
    toast("Selectors saved");
  });
}
function resetSettings() {
  chrome.storage.local.remove("selectors", () => {
    $("#selCards").value = DEFAULT_CARDS;
    $("#selName").value = DEFAULT_NAME;
    $("#selContact").value = DEFAULT_CONTACT;
    toast("Reset to defaults");
  });
}

/* ---------- wire up ---------- */
$("#search").addEventListener("input", renderBoard);
$("#sort").addEventListener("change", renderBoard);
$("#exportCsv").addEventListener("click", exportCsv);
$("#exportJson").addEventListener("click", exportJson);
$("#settingsBtn").addEventListener("click", openSettings);
$("#saveSel").addEventListener("click", saveSettings);
$("#resetSel").addEventListener("click", resetSettings);
$("#settingsModal").addEventListener("click", (e) => {
  if (e.target.id === "settingsModal") e.target.classList.remove("show");
});

load();
