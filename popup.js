const $ = (id) => document.getElementById(id);

function refreshStats() {
  chrome.storage.local.get(["applicants"], (res) => {
    const list = Array.isArray(res.applicants) ? res.applicants : [];
    $("total").textContent = list.length;
    $("withEmail").textContent = list.filter((a) => a.email).length;
  });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}
const onLinkedIn = (tab) =>
  tab && /^https?:\/\/([a-z]+\.)?linkedin\.com/i.test(tab.url || "");

async function send(action, options) {
  const tab = await activeTab();
  if (!onLinkedIn(tab)) {
    setStatus("Open a LinkedIn page first.", true);
    return null;
  }
  try {
    return await chrome.tabs.sendMessage(tab.id, { action, options });
  } catch (e) {
    // inject then retry once (page may predate install)
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      return await chrome.tabs.sendMessage(tab.id, { action, options });
    } catch (e2) {
      setStatus("Couldn't reach the page. Reload it and retry.", true);
      return null;
    }
  }
}

function setStatus(msg, warn) {
  const s = $("status");
  s.className = "status" + (warn ? " warn" : "");
  s.textContent = msg;
}

async function syncState() {
  const tab = await activeTab();
  if (!onLinkedIn(tab)) return;
  try {
    const st = await chrome.tabs.sendMessage(tab.id, { action: "getState" });
    if (st) $("auto").checked = !!st.autoOn;
  } catch (e) {}
}

$("auto").addEventListener("change", async (e) => {
  await send(e.target.checked ? "startAuto" : "stopAuto");
  setStatus(e.target.checked ? "Auto-capture on — scroll the list." : "Auto-capture off.");
});

$("capture").addEventListener("click", async () => {
  setStatus("Capturing…");
  const res = await send("capture");
  if (res) {
    setStatus(res.found > 0 ? `Added ${res.added}, updated ${res.updated}.` : "No applicants detected here.", res.found === 0);
    refreshStats();
  }
});

$("reveal").addEventListener("click", async () => {
  setStatus("Revealing emails… keep this tab focused.");
  const res = await send("revealEmails");
  if (res && res.total != null) {
    setStatus(`Done — found ${res.revealed} of ${res.total}.`);
    refreshStats();
  } else if (res && res.error) {
    setStatus("A reveal pass is already running.", true);
  }
});

$("open").addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "openDashboard" });
  window.close();
});

refreshStats();
syncState();
