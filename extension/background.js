importScripts("lib/defaults.js", "lib/storage.js", "lib/default-blocklist-migration.js", "lib/stats.js");

const { STORAGE_KEYS } = globalThis.AttenshieldDefaults;

async function applySidePanelPref() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SIDE_PANEL_MODE);
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    await chrome.sidePanel
      .setPanelBehavior({
        openPanelOnActionClick: Boolean(data[STORAGE_KEYS.SIDE_PANEL_MODE]),
      })
      .catch(() => {});
  }
}

const recordHidden = globalThis.AttenshieldStats.createStatsRecorder(chrome.storage.local);

function updateBadge(count) {
  const text = count > 999 ? "999+" : count ? String(count) : "";
  chrome.action.setBadgeText({ text }).catch(() => {});
}

async function initialize() {
  await recordHidden.migrate();
  await applySidePanelPref();
  await chrome.action.setBadgeBackgroundColor({ color: "#18181c" });
  if (chrome.action.setBadgeTextColor) {
    await chrome.action.setBadgeTextColor({ color: "#ddd0b4" });
  }
  const data = await chrome.storage.local.get(STORAGE_KEYS.CUMULATIVE_STATS);
  updateBadge(data[STORAGE_KEYS.CUMULATIVE_STATS]?.total);
}

chrome.runtime.onInstalled.addListener(() => {
  globalThis.AttenshieldBlocklistMigration.installDefaultBlocklist(
    chrome.storage.local,
    async () => {
      const response = await fetch(chrome.runtime.getURL("lib/default-blocklist.json"));
      if (!response.ok) throw new Error("Could not load bundled blocklist");
      return (await response.json()).accounts;
    }
  ).catch(console.error);
  initialize();
});
chrome.runtime.onStartup.addListener(initialize);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "recordHidden" && Array.isArray(msg.entries)) {
    recordHidden(msg.entries).then((stats) => {
      updateBadge(stats.total);
      sendResponse({ ok: true });
    }, () => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === "setSidePanelMode") {
    (async () => {
      await chrome.storage.local.set({
        [STORAGE_KEYS.SIDE_PANEL_MODE]: Boolean(msg.enabled),
      });
      await applySidePanelPref();
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
