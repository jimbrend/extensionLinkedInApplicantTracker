/* Applicant Desk — background service worker (MV3) */

const DASHBOARD_URL = chrome.runtime.getURL("dashboard.html");

// Open (or focus) the dashboard tab
async function openDashboard() {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => t.url && t.url.startsWith(DASHBOARD_URL));
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId != null) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
  } else {
    await chrome.tabs.create({ url: DASHBOARD_URL });
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.action === "openDashboard") {
    openDashboard();
    sendResponse({ ok: true });
  }
  return false;
});

// First install: seed empty store + open dashboard so it's discoverable
chrome.runtime.onInstalled.addListener(async (details) => {
  const res = await chrome.storage.local.get(["applicants"]);
  if (!Array.isArray(res.applicants)) {
    await chrome.storage.local.set({ applicants: [] });
  }
  if (details.reason === "install") {
    openDashboard();
  }
});
