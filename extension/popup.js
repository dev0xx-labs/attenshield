(function () {
  "use strict";

  const {
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    createEmptyStats,
    normalizeSettings,
    normalizeDomainList,
  } = globalThis.AttenshieldDefaults;

  const {
    normalizeHandleList,
    parseHandlesInput,
    exportBackupPayload,
    parseImportPayload,
  } = globalThis.AttenshieldStorage;

  const $ = (id) => document.getElementById(id);

  let state = {
    settings: normalizeSettings(DEFAULT_SETTINGS),
    blockedHandles: [],
    whitelistedHandles: [],
    stats: createEmptyStats(),
    activeTab: "filters",
    searchQuery: "",
    activeBrowserTabId: null,
  };

  let toastTimer = null;

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("visible");
    }, 2200);
  }

  function formatCompactCount(n) {
    const num = Number(n) || 0;
    if (num >= 1000) {
      const k = num / 1000;
      return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}k`;
    }
    return String(num);
  }

  const countFormat = new Intl.NumberFormat("en-US");

  function setMetricValue(id, value) {
    const el = $(id);
    if (!el) return;
    const num = Number(value) || 0;
    el.textContent = countFormat.format(num);
    el.dataset.nonzero = num > 0 ? "true" : "false";
  }

  function renderHeader() {
    const enabled = state.settings.enabled;
    $("masterEnabled").checked = enabled;
    const label = $("statusLabel");
    label.textContent = enabled ? "ACTIVE" : "PAUSED";
    label.parentElement.title = enabled ? "Pause Attenshield" : "Resume Attenshield";
  }

  function renderStats() {
    const s = state.stats || createEmptyStats();
    const r = s.reasons || {};
    $("statTotal").textContent = countFormat.format(s.total || 0);
    $("statTotal").classList.toggle("large", s.total >= 10000);
    setMetricValue("statBlocklist", r.blocklist);
    setMetricValue("statBotRatio", r.bot_ratio);
    setMetricValue("statFollowFarm", r.follow_farm);
    setMetricValue("statRatio", r.ratio);
    setMetricValue("statLowFollowers", r.low_followers);
    setMetricValue("statBioHashtag", r.bio_hashtag);
    setMetricValue("statBioLinks", r.bio_link);
    setMetricValue("statWeirdSymbols", r.weird_symbols);
    setMetricValue("statImageSymbols", r.image_symbols);
  }

  function setRuleRowState(ruleKey, active) {
    const row = document.querySelector(`.rule-row[data-rule="${ruleKey}"]`);
    if (row) row.classList.toggle("is-off", !active);
  }

  function renderFilters() {
    const s = state.settings;
    $("hideBotRatio").checked = s.hideBotRatio;
    $("botRatioThreshold").value = String(s.botRatioThreshold);
    $("hideFollowFarm").checked = s.hideFollowFarm;
    $("followFarmMinFollowing").value = String(s.followFarmMinFollowing);
    $("followFarmMaxRatio").value = String(s.followFarmMaxRatio);
    $("hideRatio").checked = s.hideUnverifiedFollowingGtFollowers;
    $("hideLowFollowers").checked = s.hideUnverifiedLowFollowers;
    $("minFollowers").value = String(s.minFollowersUnverified);
    $("hideBioHashtag").checked = s.hideBioHashtag;
    $("hideBioLinks").checked = s.hideBioLinks;
    $("blockedBioDomains").value = (s.blockedBioDomains || []).join(", ");
    $("hideWeirdSymbols").checked = s.hideWeirdSymbols;
    $("symbolsThreshold").value = String(s.weirdSymbolsThreshold);
    $("hideImageSymbols").checked = s.hideImageWithSymbols;
    $("imageSymbolsThreshold").value = String(s.imageSymbolsThreshold);

    setRuleRowState("bot-ratio", s.hideBotRatio);
    setRuleRowState("follow-farm", s.hideFollowFarm);
    setRuleRowState("ratio", s.hideUnverifiedFollowingGtFollowers);
    setRuleRowState("low-followers", s.hideUnverifiedLowFollowers);
    setRuleRowState("bio-hashtag", s.hideBioHashtag);
    setRuleRowState("bio-links", s.hideBioLinks);
    setRuleRowState("symbols", s.hideWeirdSymbols);
    setRuleRowState("image-symbols", s.hideImageWithSymbols);

    const domains = s.blockedBioDomains || [];
    const hintBioLinks = $("hintBioLinks");
    hintBioLinks.textContent = domains.length > 1
      ? `${domains[0]} +${domains.length - 1}`
      : domains[0] || "none";
    hintBioLinks.title = domains.join(", ");
    $("hintLowReach").textContent = `< ${s.minFollowersUnverified}`;
    $("hintBotRatio").textContent = `< ${s.botRatioThreshold}x`;
    $("hintFollowFarm").textContent = `> ${formatCompactCount(s.followFarmMinFollowing)} · < ${s.followFarmMaxRatio}x`;
    $("hintSymbols").textContent = `≥ ${s.weirdSymbolsThreshold}`;
    $("hintImageSymbols").textContent = `≥ ${s.imageSymbolsThreshold}`;
  }

  function renderBlocklist() {
    const items = state.blockedHandles;
    $("blocklistTotalCount").textContent = String(items.length);
    const query = state.searchQuery.trim().replace(/^@+/, "").toLowerCase();
    const filtered = query
      ? items.filter((item) => item.toLowerCase().includes(query))
      : items;

    const container = $("blockList");
    container.textContent = "";

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = query ? "No matching handles" : "No blocked handles";
      container.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of filtered.slice(0, 100)) {
      const chip = document.createElement("div");
      chip.className = "chip";

      const span = document.createElement("span");
      span.className = "chip-text mono";
      span.textContent = `@${item}`;
      span.title = span.textContent;

      const del = document.createElement("button");
      del.type = "button";
      del.className = "chip-del";
      del.setAttribute("data-item", item);
      del.setAttribute("aria-label", `Remove ${item}`);
      del.textContent = "×";

      chip.appendChild(span);
      chip.appendChild(del);
      fragment.appendChild(chip);
    }
    container.appendChild(fragment);
    if (filtered.length > 100) {
      const hint = document.createElement("div");
      hint.className = "empty-state";
      hint.textContent = `Showing 100 of ${filtered.length}. Search to find more.`;
      container.appendChild(hint);
    }
  }

  function renderWhitelist() {
    $("whitelistTotalCount").textContent = String(state.whitelistedHandles.length);
    const container = $("whitelistList");
    container.textContent = "";
    if (!state.whitelistedHandles.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No whitelisted handles";
      container.appendChild(empty);
      return;
    }
    for (const item of state.whitelistedHandles) {
      const chip = document.createElement("div");
      chip.className = "chip";
      const span = document.createElement("span");
      span.className = "chip-text mono";
      span.textContent = `@${item}`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "chip-del";
      del.dataset.item = item;
      del.setAttribute("aria-label", `Remove ${item}`);
      del.textContent = "×";
      chip.append(span, del);
      container.appendChild(chip);
    }
  }

  async function addWhitelistEntries() {
    const parsed = parseHandlesInput($("whitelistInput").value);
    if (!parsed.length) { showToast("Enter valid X handles"); return; }
    state.whitelistedHandles = normalizeHandleList([...state.whitelistedHandles, ...parsed]);
    state.blockedHandles = state.blockedHandles.filter(handle => !parsed.includes(handle));
    $("whitelistInput").value = "";
    await chrome.storage.local.set({ [STORAGE_KEYS.WHITELISTED_HANDLES]: state.whitelistedHandles, [STORAGE_KEYS.BLOCKED_HANDLES]: state.blockedHandles });
    renderWhitelist();
    renderBlocklist();
  }

  function renderAll() {
    renderHeader();
    renderStats();
    renderFilters();
    renderBlocklist();
    renderWhitelist();
  }

  async function saveSettings(partial) {
    state.settings = normalizeSettings({ ...state.settings, ...partial });
    renderHeader();
    renderFilters();
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: state.settings });
  }

  async function saveBlocklist(handles) {
    state.blockedHandles = handles;
    await chrome.storage.local.set({ [STORAGE_KEYS.BLOCKED_HANDLES]: handles });
    renderBlocklist();
  }

  async function addBlockEntries() {
    const raw = $("blockInput").value;
    if (!raw.trim()) return;

    const parsed = parseHandlesInput(raw);
    if (parsed.length === 0) {
      showToast("Enter valid X handles");
      return;
    }
    const merged = normalizeHandleList([...state.blockedHandles, ...parsed]);
    const added = merged.length - state.blockedHandles.length;
    $("blockInput").value = "";
    state.whitelistedHandles = state.whitelistedHandles.filter(handle => !parsed.includes(handle));
    state.blockedHandles = merged;
    await chrome.storage.local.set({ [STORAGE_KEYS.BLOCKED_HANDLES]: merged, [STORAGE_KEYS.WHITELISTED_HANDLES]: state.whitelistedHandles });
    renderBlocklist();
    renderWhitelist();
    showToast(added > 0 ? `Added ${added} handle${added > 1 ? "s" : ""}` : "Already blocked");
  }

  async function removeBlockEntry(item) {
    await saveBlocklist(state.blockedHandles.filter((handle) => handle !== item));
    showToast(`Removed @${item}`);
  }

  async function loadAllState() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && typeof tabs[0].id === "number") {
        state.activeBrowserTabId = tabs[0].id;
      }
    } catch (_) {}

    const data = await chrome.storage.local.get([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.BLOCKED_HANDLES,
      STORAGE_KEYS.WHITELISTED_HANDLES,
      STORAGE_KEYS.CUMULATIVE_STATS,
      STORAGE_KEYS.SIDE_PANEL_MODE,
    ]);

    state.settings = normalizeSettings(data[STORAGE_KEYS.SETTINGS]);
    state.blockedHandles = normalizeHandleList(data[STORAGE_KEYS.BLOCKED_HANDLES]);
    state.whitelistedHandles = normalizeHandleList(data[STORAGE_KEYS.WHITELISTED_HANDLES]);
    state.stats = data[STORAGE_KEYS.CUMULATIVE_STATS] || createEmptyStats();

    $("sidePanelBtn").classList.toggle(
      "active",
      Boolean(data[STORAGE_KEYS.SIDE_PANEL_MODE])
    );

    renderAll();
    document.body.dataset.xsReady = "true";
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    $("tabFilters").classList.toggle("active", tabName === "filters");
    $("tabFilters").setAttribute("aria-selected", String(tabName === "filters"));
    $("tabBlocklist").classList.toggle("active", tabName === "blocklist");
    $("tabBlocklist").setAttribute("aria-selected", String(tabName === "blocklist"));
    $("tabWhitelist").classList.toggle("active", tabName === "whitelist");
    $("tabWhitelist").setAttribute("aria-selected", String(tabName === "whitelist"));
    $("panelWhitelist").classList.toggle("active", tabName === "whitelist");
    $("panelFilters").classList.toggle("active", tabName === "filters");
    $("panelBlocklist").classList.toggle("active", tabName === "blocklist");
  }

  function exportJson() {
    const payload = exportBackupPayload({
      settings: state.settings,
      blockedHandles: state.blockedHandles,
      whitelistedHandles: state.whitelistedHandles,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "attenshield-backup.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Exported backup JSON");
  }

  async function importJsonFile(file) {
    try {
      const text = await file.text();
      const parsed = parseImportPayload(text);
      const updates = {};

      if (parsed.blockedHandles) {
        state.blockedHandles = normalizeHandleList([
          ...state.blockedHandles,
          ...parsed.blockedHandles,
        ]);
        updates[STORAGE_KEYS.BLOCKED_HANDLES] = state.blockedHandles;
      }
      if (parsed.whitelistedHandles) {
        state.whitelistedHandles = normalizeHandleList([...state.whitelistedHandles, ...parsed.whitelistedHandles]);
      }
      if (parsed.blockedHandles || parsed.whitelistedHandles) {
        state.blockedHandles = state.blockedHandles.filter(handle => !state.whitelistedHandles.includes(handle));
        updates[STORAGE_KEYS.BLOCKED_HANDLES] = state.blockedHandles;
        updates[STORAGE_KEYS.WHITELISTED_HANDLES] = state.whitelistedHandles;
      }
      if (parsed.settings) {
        state.settings = parsed.settings;
        updates[STORAGE_KEYS.SETTINGS] = state.settings;
      }

      await chrome.storage.local.set(updates);
      renderAll();
      showToast("Backup imported");
    } catch (err) {
      showToast(err && err.message ? err.message : "Invalid backup JSON");
    }
  }

  function bindEvents() {
    for (const button of document.querySelectorAll("button[aria-expanded]")) {
      const panel = $(button.getAttribute("aria-controls"));
      button.addEventListener("click", () => {
        panel.inert = !panel.inert;
        button.setAttribute("aria-expanded", String(!panel.inert));
      });
    }

    for (const toggle of document.querySelectorAll(".toggle")) {
      toggle.addEventListener("click", (event) => event.stopPropagation());
    }

    $("masterEnabled").addEventListener("change", () => {
      saveSettings({ enabled: $("masterEnabled").checked });
    });

    $("hideBotRatio").addEventListener("change", () => {
      saveSettings({ hideBotRatio: $("hideBotRatio").checked });
    });

    $("botRatioThreshold").addEventListener("change", () => {
      saveSettings({ botRatioThreshold: Number($("botRatioThreshold").value) });
    });

    $("hideFollowFarm").addEventListener("change", () => {
      saveSettings({ hideFollowFarm: $("hideFollowFarm").checked });
    });

    $("followFarmMinFollowing").addEventListener("change", () => {
      saveSettings({
        followFarmMinFollowing: Number($("followFarmMinFollowing").value),
      });
    });

    $("followFarmMaxRatio").addEventListener("change", () => {
      saveSettings({
        followFarmMaxRatio: Number($("followFarmMaxRatio").value),
      });
    });

    $("hideRatio").addEventListener("change", () => {
      saveSettings({
        hideUnverifiedFollowingGtFollowers: $("hideRatio").checked,
      });
    });

    $("hideLowFollowers").addEventListener("change", () => {
      saveSettings({
        hideUnverifiedLowFollowers: $("hideLowFollowers").checked,
      });
    });

    $("minFollowers").addEventListener("change", () => {
      saveSettings({
        minFollowersUnverified: Number($("minFollowers").value),
      });
    });

    $("hideBioHashtag").addEventListener("change", () => {
      saveSettings({
        hideBioHashtag: $("hideBioHashtag").checked,
      });
    });

    $("hideBioLinks").addEventListener("change", () => {
      saveSettings({
        hideBioLinks: $("hideBioLinks").checked,
      });
    });

    $("blockedBioDomains").addEventListener("change", () => {
      saveSettings({
        blockedBioDomains: normalizeDomainList($("blockedBioDomains").value, []),
      });
    });

    $("hideWeirdSymbols").addEventListener("change", () => {
      saveSettings({
        hideWeirdSymbols: $("hideWeirdSymbols").checked,
      });
    });

    $("symbolsThreshold").addEventListener("change", () => {
      saveSettings({
        weirdSymbolsThreshold: Number($("symbolsThreshold").value),
      });
    });

    $("hideImageSymbols").addEventListener("change", () => {
      saveSettings({
        hideImageWithSymbols: $("hideImageSymbols").checked,
      });
    });

    $("imageSymbolsThreshold").addEventListener("change", () => {
      saveSettings({
        imageSymbolsThreshold: Number($("imageSymbolsThreshold").value),
      });
    });

    $("tabFilters").addEventListener("click", () => switchTab("filters"));
    $("tabBlocklist").addEventListener("click", () => switchTab("blocklist"));
    $("tabWhitelist").addEventListener("click", () => switchTab("whitelist"));
    $("addWhitelistBtn").addEventListener("click", addWhitelistEntries);
    $("whitelistInput").addEventListener("keydown", e => { if (e.key === "Enter") addWhitelistEntries(); });
    $("whitelistList").addEventListener("click", async e => {
      const btn = e.target.closest(".chip-del");
      if (!btn) return;
      state.whitelistedHandles = state.whitelistedHandles.filter(handle => handle !== btn.dataset.item);
      await chrome.storage.local.set({ [STORAGE_KEYS.WHITELISTED_HANDLES]: state.whitelistedHandles });
      renderWhitelist();
    });

    $("addBlockBtn").addEventListener("click", addBlockEntries);
    $("blockInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") addBlockEntries();
    });

    $("blockSearch").addEventListener("input", () => {
      state.searchQuery = $("blockSearch").value;
      renderBlocklist();
    });

    $("blockList").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip-del");
      if (btn) removeBlockEntry(btn.getAttribute("data-item"));
    });

    $("exportBtn").addEventListener("click", exportJson);
    $("importBtn").addEventListener("click", () => $("importFile").click());
    $("importFile").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importJsonFile(file);
      e.target.value = "";
    });

    $("sidePanelBtn").addEventListener("click", async () => {
      const data = await chrome.storage.local.get(STORAGE_KEYS.SIDE_PANEL_MODE);
      const next = !Boolean(data[STORAGE_KEYS.SIDE_PANEL_MODE]);
      await chrome.runtime
        .sendMessage({ type: "setSidePanelMode", enabled: next })
        .catch(() => {});
      $("sidePanelBtn").classList.toggle("active", next);
      if (next && state.activeBrowserTabId !== null && chrome.sidePanel && chrome.sidePanel.open) {
        try {
          await chrome.sidePanel.open({ tabId: state.activeBrowserTabId });
          window.close();
          return;
        } catch (_) {}
      }
      showToast(next ? "Side panel enabled" : "Popup mode enabled");
    });

    if (chrome.tabs && chrome.tabs.onActivated) {
      chrome.tabs.onActivated.addListener((activeInfo) => {
        if (activeInfo && typeof activeInfo.tabId === "number") {
          state.activeBrowserTabId = activeInfo.tabId;
        }
      });
    }

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes[STORAGE_KEYS.SETTINGS]) {
        state.settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
        renderHeader();
        renderFilters();
      }
      if (changes[STORAGE_KEYS.BLOCKED_HANDLES]) {
        state.blockedHandles = normalizeHandleList(
          changes[STORAGE_KEYS.BLOCKED_HANDLES].newValue
        );
        renderBlocklist();
      }
      if (changes[STORAGE_KEYS.WHITELISTED_HANDLES]) {
        state.whitelistedHandles = normalizeHandleList(changes[STORAGE_KEYS.WHITELISTED_HANDLES].newValue);
        renderWhitelist();
      }
      if (changes[STORAGE_KEYS.CUMULATIVE_STATS]) {
        state.stats = changes[STORAGE_KEYS.CUMULATIVE_STATS].newValue || createEmptyStats();
        renderStats();
      }
    });
  }

  function syncSidePanelClass() {
    const isSidePanel =
      window.location.search.includes("sidepanel") || window.innerWidth > 410;
    document.documentElement.classList.toggle("side-panel", isSidePanel);
    document.body.classList.toggle("side-panel", isSidePanel);
  }

  syncSidePanelClass();
  window.addEventListener("resize", syncSidePanelClass);

  bindEvents();
  loadAllState();
})();
