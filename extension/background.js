importScripts("lib/defaults.js", "lib/storage.js");

const { STORAGE_KEYS } = globalThis.XShieldDefaults;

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

chrome.runtime.onInstalled.addListener(async () => {
  await applySidePanelPref();
});

chrome.runtime.onStartup.addListener(async () => {
  await applySidePanelPref();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEYS.TAB_STATS);
    const tabStats = data[STORAGE_KEYS.TAB_STATS] || {};
    if (Object.prototype.hasOwnProperty.call(tabStats, String(tabId))) {
      delete tabStats[String(tabId)];
      await chrome.storage.local.set({ [STORAGE_KEYS.TAB_STATS]: tabStats });
    }
  } catch (_) {}
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "updateStats") {
    const stats = msg.stats || { total: 0, reasons: {} };
    const tabId = sender && sender.tab ? sender.tab.id : null;
    const count = Number(stats.total) || 0;
    const badgeText = count > 0 ? (count > 999 ? "999+" : String(count)) : "";

    const badgeTarget = tabId ? { tabId, text: badgeText } : { text: badgeText };
    chrome.action.setBadgeText(badgeTarget).catch(() => {});
    chrome.action
      .setBadgeBackgroundColor(
        tabId ? { tabId, color: "#18181c" } : { color: "#18181c" }
      )
      .catch(() => {});
    if (chrome.action.setBadgeTextColor) {
      chrome.action
        .setBadgeTextColor(
          tabId ? { tabId, color: "#ddd0b4" } : { color: "#ddd0b4" }
        )
        .catch(() => {});
    }

    (async () => {
      try {
        const data = await chrome.storage.local.get(STORAGE_KEYS.TAB_STATS);
        const tabStats = data[STORAGE_KEYS.TAB_STATS] || {};
        if (tabId !== null) {
          tabStats[String(tabId)] = stats;
        }
        await chrome.storage.local.set({
          [STORAGE_KEYS.TAB_STATS]: tabStats,
          [STORAGE_KEYS.LAST_STATS]: stats,
        });
      } catch (_) {}
      sendResponse({ ok: true });
    })();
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
