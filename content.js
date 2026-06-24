/* Applicant Desk — content script (v1.1)
 * Runs on linkedin.com.
 *
 * Capabilities:
 *  - Continuous auto-capture: watches the page as you scroll and grabs every
 *    applicant row that renders, with no clicking and no duplicates.
 *  - Email reveal: optionally clicks each "Contact info" trigger one at a time,
 *    THROTTLED (randomized delay) to avoid tripping LinkedIn's bot detection,
 *    and attaches the revealed email to the correct person.
 *  - Strict merge: one person = one entry, keyed on profile URL (or email/name),
 *    blanks filled in over time, your status/notes never overwritten.
 *
 * LinkedIn's markup is obfuscated and changes often, so detection leans on stable
 * signals (/in/ links, mailto:, "Contact" text) plus selector lists you can
 * override in the dashboard Settings panel.
 */

(() => {
  "use strict";

  const DEFAULTS = {
    cards: [
      "li.hiring-applicants__list-item",
      "li.artdeco-list__item",
      "div.application-outlet li",
      "[data-test-paginated-list-item]",
      "ol.scaffold-finite-scroll__content > li",
      "ol > li",
      "ul > li"
    ],
    nameWithin: [
      "span.artdeco-entity-lockup__title",
      ".hiring-people-card__title",
      "a[href*='/in/'] span[aria-hidden='true']",
      "a[href*='/in/']",
      "[aria-label]"
    ],
    headlineWithin: [
      "span.artdeco-entity-lockup__subtitle",
      ".hiring-people-card__subtitle",
      ".entity-result__primary-subtitle",
      ".t-14.t-black--light"
    ],
    locationWithin: [
      "span.artdeco-entity-lockup__caption",
      ".hiring-people-card__location",
      ".entity-result__secondary-subtitle"
    ],
    // triggers that reveal contact info / email
    contactTrigger: [
      "a#top-card-text-details-contact-info",
      "a[href*='overlay/contact-info']",
      "a[data-control-name*='contact']",
      "button[aria-label*='contact' i]",
      "a[aria-label*='contact' i]"
    ]
  };

  let SELECTORS = { ...DEFAULTS };
  let autoOn = false;
  let observer = null;
  let scrollTimer = null;
  let captureTimer = null;
  let revealRunning = false;
  let revealStop = false;

  /* ---------------- storage helpers ---------------- */
  const sget = (keys) => new Promise((r) => chrome.storage.local.get(keys, r));
  const sset = (obj) => new Promise((r) => chrome.storage.local.set(obj, r));

  async function loadConfig() {
    const res = await sget(["selectors", "autoCapture"]);
    if (res.selectors) SELECTORS = { ...DEFAULTS, ...res.selectors };
    autoOn = !!res.autoCapture;
  }

  /* ---------------- text / url helpers ---------------- */
  const clean = (s) =>
    (s || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();

  const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

  function normalizeProfileUrl(href) {
    if (!href) return "";
    try {
      const u = new URL(href, location.origin);
      const m = u.pathname.match(/\/in\/[^/]+/);
      return m ? "https://www.linkedin.com" + m[0] : "";
    } catch (e) {
      return "";
    }
  }

  const looksLikeName = (s) =>
    !!s && /^[\p{L}.''\-]+(?:\s+[\p{L}.''\-]+){0,3}$/u.test(s) && s.length <= 60;

  function firstText(root, list) {
    for (const sel of list) {
      let el;
      try { el = root.querySelector(sel); } catch (e) { continue; }
      if (el) {
        const t = clean(el.getAttribute && el.getAttribute("aria-label")) || clean(el.textContent);
        if (t) return t;
      }
    }
    return "";
  }

  function emailIn(node) {
    if (!node) return "";
    const mail = node.querySelector && node.querySelector("a[href^='mailto:']");
    if (mail) {
      const v = mail.getAttribute("href").replace(/^mailto:/i, "").split("?")[0];
      if (v) return clean(v);
    }
    const m = (node.textContent || "").match(EMAIL_RE);
    return m ? m[0] : "";
  }

  function nameFromCard(card) {
    const a = card.querySelector("a[href*='/in/']");
    const cands = [];
    if (a) {
      cands.push(clean(a.getAttribute("aria-label")));
      cands.push(clean(a.textContent));
    }
    cands.push(firstText(card, SELECTORS.nameWithin));
    const good = cands.find(looksLikeName);
    return good || cands.find(Boolean) || "";
  }

  /* ---------------- person model + merge ---------------- */
  function personKey(p) {
    if (p.profileUrl) return "p:" + p.profileUrl.toLowerCase();
    if (p.email) return "e:" + p.email.toLowerCase();
    if (p.name && p.name !== "(unknown)") return "n:" + p.name.toLowerCase();
    return "";
  }

  function extractCard(card) {
    const a = card.querySelector("a[href*='/in/']");
    const profileUrl = normalizeProfileUrl(a ? a.getAttribute("href") : "");
    const name = nameFromCard(card);
    if (!name && !profileUrl) return null;
    return {
      name: name || "(unknown)",
      profileUrl,
      headline: firstText(card, SELECTORS.headlineWithin),
      location: firstText(card, SELECTORS.locationWithin),
      email: emailIn(card)
    };
  }

  // pick the card selector that yields the most plausible people
  function findCards() {
    let best = [];
    for (const sel of SELECTORS.cards) {
      let nodes;
      try { nodes = document.querySelectorAll(sel); } catch (e) { continue; }
      if (!nodes || nodes.length < 2) continue;
      const people = Array.from(nodes).filter(
        (n) => n.querySelector("a[href*='/in/']") || looksLikeName(nameFromCard(n))
      );
      if (people.length > best.length) best = people;
    }
    return best;
  }

  function extractProfilePage() {
    const out = [];
    const profileUrl = normalizeProfileUrl(location.href);
    const h1 = document.querySelector("h1");
    const name =
      clean(h1 && h1.textContent) ||
      clean(document.title.replace(/\s*[|·].*$/, "").replace(/^\(\d+\)\s*/, ""));
    const email = emailIn(document.body);
    if (profileUrl || name) {
      out.push({
        name: name || "(unknown)",
        profileUrl,
        headline: clean((document.querySelector(".text-body-medium") || {}).textContent),
        location: clean((document.querySelector(".text-body-small.inline") || {}).textContent),
        email
      });
    }
    return out;
  }

  function collectPeople() {
    const cards = findCards();
    let people = [];
    if (cards.length) {
      people = cards.map(extractCard).filter(Boolean);
    }
    if (!people.length) people = extractProfilePage();
    // de-dupe within this pass
    const map = new Map();
    for (const p of people) {
      const k = personKey(p);
      if (!k) continue;
      const ex = map.get(k);
      if (ex) {
        for (const f of ["name", "profileUrl", "headline", "location", "email"])
          if (!ex[f] && p[f]) ex[f] = p[f];
      } else map.set(k, { ...p });
    }
    return Array.from(map.values());
  }

  async function mergeIntoStore(people) {
    if (!people.length) return { added: 0, updated: 0, total: 0 };
    const res = await sget(["applicants"]);
    const list = Array.isArray(res.applicants) ? res.applicants : [];
    const index = new Map();
    list.forEach((a, i) => {
      const k = personKey(a);
      if (k) index.set(k, i);
    });

    const now = Date.now();
    let added = 0, updated = 0;
    for (const p of people) {
      const k = personKey(p);
      if (!k) continue;
      if (index.has(k)) {
        const cur = list[index.get(k)];
        let changed = false;
        for (const f of ["name", "profileUrl", "headline", "location", "email"]) {
          if ((!cur[f] || cur[f] === "(unknown)") && p[f]) { cur[f] = p[f]; changed = true; }
        }
        cur.lastSeenAt = now;
        if (changed) updated++;
      } else {
        list.push({
          id: "a_" + now + "_" + Math.random().toString(36).slice(2, 8),
          status: "new",
          notes: "",
          capturedAt: now,
          lastSeenAt: now,
          source: location.href,
          ...p
        });
        index.set(k, list.length - 1);
        added++;
      }
    }
    if (added || updated) await sset({ applicants: list });
    return { added, updated, total: list.length, found: people.length };
  }

  async function captureVisible() {
    await loadConfig();
    const people = collectPeople();
    const r = await mergeIntoStore(people);
    updatePanel();
    return r;
  }

  /* ---------------- auto-capture (scroll / mutations) ---------------- */
  function scheduleCapture() {
    clearTimeout(captureTimer);
    captureTimer = setTimeout(() => { captureVisible(); }, 600);
  }

  function startAuto() {
    if (autoOn && observer) return;
    autoOn = true;
    sset({ autoCapture: true });

    observer = new MutationObserver((muts) => {
      // only react to node additions (new rows rendering in)
      for (const m of muts) {
        if (m.addedNodes && m.addedNodes.length) { scheduleCapture(); break; }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    scrollHandlerRef = () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(scheduleCapture, 400);
    };
    window.addEventListener("scroll", scrollHandlerRef, { passive: true, capture: true });

    captureVisible(); // grab whatever's already on screen
    updatePanel();
  }
  let scrollHandlerRef = null;

  function stopAuto() {
    autoOn = false;
    sset({ autoCapture: false });
    if (observer) { observer.disconnect(); observer = null; }
    if (scrollHandlerRef) {
      window.removeEventListener("scroll", scrollHandlerRef, { capture: true });
      scrollHandlerRef = null;
    }
    updatePanel();
  }

  /* ---------------- email reveal (throttled) ---------------- */
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function waitFor(pred, timeout = 4000, step = 120) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const tick = () => {
        let v;
        try { v = pred(); } catch (e) { v = null; }
        if (v) return resolve(v);
        if (Date.now() - t0 > timeout) return resolve(null);
        setTimeout(tick, step);
      };
      tick();
    });
  }

  function currentMailtos() {
    return new Set(
      Array.from(document.querySelectorAll("a[href^='mailto:']")).map((a) =>
        a.getAttribute("href").replace(/^mailto:/i, "").split("?")[0].toLowerCase()
      )
    );
  }

  function findContactTrigger(scope) {
    for (const sel of SELECTORS.contactTrigger) {
      let el;
      try { el = scope.querySelector(sel); } catch (e) { continue; }
      if (el) return el;
    }
    // text-based fallback: a link/button that says "contact"
    const clickables = scope.querySelectorAll("a, button, span[role='button']");
    for (const el of clickables) {
      const t = (el.textContent || "").toLowerCase();
      const al = (el.getAttribute("aria-label") || "").toLowerCase();
      if (/contact info|contact details|\bcontact\b/.test(t + " " + al)) return el;
    }
    return null;
  }

  async function closeAnyModal() {
    const dismiss = document.querySelector(
      "button.artdeco-modal__dismiss, button[aria-label*='dismiss' i], button[aria-label*='close' i]"
    );
    if (dismiss) { dismiss.click(); }
    else { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }
    await waitFor(() => !document.querySelector(".artdeco-modal"), 2500);
    await wait(120);
  }

  async function updateEmailForKey(key, email, fallbackPerson) {
    if (!email) return false;
    const res = await sget(["applicants"]);
    const list = Array.isArray(res.applicants) ? res.applicants : [];
    let target = list.find((a) => personKey(a) === key);
    if (!target && fallbackPerson) {
      // person wasn't stored yet — add them now
      target = {
        id: "a_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8),
        status: "new", notes: "", capturedAt: Date.now(), lastSeenAt: Date.now(),
        source: location.href, ...fallbackPerson
      };
      list.push(target);
    }
    if (!target) return false;
    if (target.email && target.email.toLowerCase() === email.toLowerCase()) return false;
    target.email = email;
    target.lastSeenAt = Date.now();
    await sset({ applicants: list });
    return true;
  }

  // Reveal emails for cards on the page that don't have one yet.
  async function revealEmails(opts = {}) {
    if (revealRunning) return { error: "already running" };
    revealRunning = true;
    revealStop = false;
    await loadConfig();

    const wasAuto = autoOn;
    if (wasAuto) stopAuto(); // avoid write races / DOM churn during reveal

    const baseDelay = Number(opts.delayMs) > 0 ? Number(opts.delayMs) : 1600;
    const jitter = 1200;

    let cards = findCards();
    // only those missing an email
    let queue = cards
      .map((card) => ({ card, person: extractCard(card) }))
      .filter((x) => x.person && !x.person.email);

    const onProfile = queue.length === 0 && normalizeProfileUrl(location.href);
    if (onProfile) {
      // single profile page: one reveal
      queue = [{ card: document.body, person: extractProfilePage()[0] }].filter((x) => x.person);
    }

    let revealed = 0, attempted = 0;
    const total = queue.length;
    updatePanel(`Revealing emails 0/${total}…`);

    for (const item of queue) {
      if (revealStop) break;
      attempted++;
      const key = personKey(item.person);
      const trigger = findContactTrigger(item.card) || findContactTrigger(document);
      if (trigger) {
        const before = currentMailtos();
        try { trigger.click(); } catch (e) {}
        const found = await waitFor(() => {
          const now = currentMailtos();
          for (const m of now) if (!before.has(m)) return m;
          return null;
        }, 4000);
        if (found) {
          const ok = await updateEmailForKey(key, found, item.person);
          if (ok) revealed++;
        }
        await closeAnyModal();
      }
      updatePanel(`Revealing emails ${attempted}/${total}…`);
      if (attempted < total && !revealStop) {
        await wait(baseDelay + Math.random() * jitter); // throttle
      }
    }

    revealRunning = false;
    if (wasAuto) startAuto();
    updatePanel();
    return { revealed, attempted, total };
  }

  /* ---------------- on-page control panel ---------------- */
  let panelEl = null;
  function buildPanel() {
    if (panelEl || !document.body) return;
    panelEl = document.createElement("div");
    panelEl.id = "applicant-desk-panel";
    Object.assign(panelEl.style, {
      position: "fixed", right: "18px", bottom: "18px", zIndex: "2147483646",
      width: "230px", background: "#fff", color: "#16221d",
      border: "1px solid #d8e0db", borderRadius: "12px",
      boxShadow: "0 10px 30px rgba(20,40,32,.18)",
      font: "13px/1.4 Inter, system-ui, sans-serif", overflow: "hidden"
    });
    panelEl.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;padding:10px 12px;background:#1f5f4f;color:#fff;font-weight:600">
        <span style="width:14px;height:16px;border-radius:3px;background:#fff;box-shadow:2px 2px 0 0 #c2702c"></span>
        Applicant Desk
        <span id="ad-x" style="margin-left:auto;cursor:pointer;opacity:.8">–</span>
      </div>
      <div id="ad-body" style="padding:12px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-bottom:10px">
          <input id="ad-auto" type="checkbox" style="width:16px;height:16px;accent-color:#1f5f4f">
          <span><b>Auto-capture</b> while scrolling</span>
        </label>
        <button id="ad-reveal" style="width:100%;border:none;border-radius:8px;padding:9px;background:#16221d;color:#fff;font:600 13px Inter;cursor:pointer">Reveal emails on page</button>
        <button id="ad-stopreveal" style="display:none;width:100%;border:none;border-radius:8px;padding:9px;background:#a85240;color:#fff;font:600 13px Inter;cursor:pointer;margin-top:6px">Stop revealing</button>
        <div id="ad-status" style="margin:10px 2px 0;color:#6c7b75;min-height:16px"></div>
        <button id="ad-dash" style="width:100%;margin-top:10px;border:1px solid #d8e0db;background:#fff;color:#1f5f4f;border-radius:8px;padding:8px;font:600 13px Inter;cursor:pointer">Open dashboard →</button>
      </div>`;
    document.body.appendChild(panelEl);

    panelEl.querySelector("#ad-auto").addEventListener("change", (e) => {
      if (e.target.checked) startAuto(); else stopAuto();
    });
    panelEl.querySelector("#ad-reveal").addEventListener("click", async () => {
      panelEl.querySelector("#ad-reveal").style.display = "none";
      panelEl.querySelector("#ad-stopreveal").style.display = "block";
      const r = await revealEmails();
      panelEl.querySelector("#ad-reveal").style.display = "block";
      panelEl.querySelector("#ad-stopreveal").style.display = "none";
      if (r && r.total != null) updatePanel(`Done — found ${r.revealed} of ${r.total}.`);
    });
    panelEl.querySelector("#ad-stopreveal").addEventListener("click", () => { revealStop = true; });
    panelEl.querySelector("#ad-dash").addEventListener("click", () => {
      chrome.runtime.sendMessage({ action: "openDashboard" });
    });
    const body = panelEl.querySelector("#ad-body");
    panelEl.querySelector("#ad-x").addEventListener("click", () => {
      body.style.display = body.style.display === "none" ? "block" : "none";
    });
  }

  let statusMsg = "";
  async function updatePanel(msg) {
    if (typeof msg === "string") statusMsg = msg;
    if (!panelEl) return;
    const auto = panelEl.querySelector("#ad-auto");
    if (auto) auto.checked = autoOn;
    const res = await sget(["applicants"]);
    const list = Array.isArray(res.applicants) ? res.applicants : [];
    const withEmail = list.filter((a) => a.email).length;
    const st = panelEl.querySelector("#ad-status");
    if (st) {
      st.textContent = statusMsg
        ? statusMsg
        : `${list.length} captured · ${withEmail} with email${autoOn ? " · watching…" : ""}`;
    }
  }

  /* ---------------- messages ---------------- */
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.action === "capture") { captureVisible().then(sendResponse); return true; }
    if (msg.action === "startAuto") { startAuto(); sendResponse({ ok: true, autoOn }); return true; }
    if (msg.action === "stopAuto") { stopAuto(); sendResponse({ ok: true, autoOn }); return true; }
    if (msg.action === "toggleAuto") { autoOn ? stopAuto() : startAuto(); sendResponse({ ok: true, autoOn }); return true; }
    if (msg.action === "revealEmails") { revealEmails(msg.options || {}).then(sendResponse); return true; }
    if (msg.action === "getState") {
      sget(["applicants"]).then((res) => {
        const list = Array.isArray(res.applicants) ? res.applicants : [];
        sendResponse({ autoOn, total: list.length, withEmail: list.filter((a) => a.email).length, revealRunning });
      });
      return true;
    }
  });

  /* ---------------- init ---------------- */
  (async function init() {
    await loadConfig();
    if (document.body) buildPanel(); else window.addEventListener("DOMContentLoaded", buildPanel);
    updatePanel();
    if (autoOn) startAuto(); // resume across page navigations
  })();
})();
