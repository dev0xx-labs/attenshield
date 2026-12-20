(function () {
  "use strict";

  const {
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    createEmptyStats,
    normalizeSettings,
    normalizeDomainList,
  } = globalThis.XShieldDefaults;

  const {
    normalizeHandleList,
    parseHandlesInput,
    normalizeNameList,
    parseNamesInput,
    exportBackupPayload,
    parseImportPayload,
  } = globalThis.XShieldStorage;

  const $ = (id) => document.getElementById(id);

  let state = {
    settings: normalizeSettings(DEFAULT_SETTINGS),
    blockedHandles: [],
    blockedNames: [],
    cacheCount: 0,
    stats: createEmptyStats(),
    activeTab: "filters",
    activeSubTab: "handles",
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

  function setMetricValue(id, value) {
    const el = $(id);
    if (!el) return;
    const num = Number(value) || 0;
    el.textContent = String(num);
    el.dataset.nonzero = num > 0 ? "true" : "false";
  }

  function renderHeader() {
    const enabled = state.settings.enabled;
    $("masterEnabled").checked = enabled;
    const pill = $("statusPill");
    pill.textContent = enabled ? "ACTIVE" : "PAUSED";
    pill.classList.toggle("paused", !enabled);
    document.body.classList.toggle("paused", !enabled);
  }

  function renderStats() {
    const s = state.stats || createEmptyStats();
    const r = s.reasons || {};
    $("statTotal").textContent = String(s.total || 0);
    setMetricValue("statBlocklist", r.blocklist);
    setMetricValue("statBotRatio", r.bot_ratio);
    setMetricValue("statFollowFarm", r.follow_farm);
    setMetricValue("statRatio", r.ratio);
    setMetricValue("statLowFollowers", r.low_followers);
    setMetricValue("statBioHashtag", (Number(r.bio_hashtag) || 0) + (Number(r.bio_link) || 0));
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
    if (hintBioLinks) {
      hintBioLinks.textContent =
        domains.length === 0
          ? "none"
          : domains.length === 1
            ? domains[0]
            : `${domains[0]} +${domains.length - 1}`;
    }
    const rowBioLinks = $("rowBioLinks");
    if (rowBioLinks) {
      rowBioLinks.title =
        domains.length > 0
          ? `Hide any account with blocked domains in profile bio or website link (${domains.join(", ")})`
          : "Hide any account with blocked domains in profile bio or website link";
    }

    const hintBot = $("hintBotRatio");
    if (hintBot) hintBot.textContent = `< ${s.botRatioThreshold}x`;
    const hintFarm = $("hintFollowFarm");
    if (hintFarm) {
      hintFarm.textContent = `> ${formatCompactCount(s.followFarmMinFollowing)} · < ${s.followFarmMaxRatio}x`;
    }
    const hintSym = $("hintSymbols");
    if (hintSym) hintSym.textContent = `≥ ${s.weirdSymbolsThreshold}`;
    const hintImg = $("hintImageSymbols");
    if (hintImg) hintImg.textContent = `≥ ${s.imageSymbolsThreshold}`;

    const activeCount = [
      s.hideBotRatio,
      s.hideFollowFarm,
      s.hideUnverifiedFollowingGtFollowers,
      s.hideUnverifiedLowFollowers,
      s.hideBioHashtag,
      s.hideBioLinks,
      s.hideWeirdSymbols,
      s.hideImageWithSymbols,
    ].filter(Boolean).length;
    const rulesEl = $("activeRulesSummary");
    if (rulesEl) rulesEl.textContent = `${activeCount}/8 RULES`;

    $("modeHard").classList.toggle("active", s.hideMode === "hard");
    $("modePlaceholder").classList.toggle("active", s.hideMode === "placeholder");

    const hintEl = $("tuningHint");
    if (hintEl) {
      const modeLabel = s.hideMode === "placeholder" ? "Peek" : "Hard";
      hintEl.textContent = `${modeLabel} · ${s.botRatioThreshold}x · ${formatCompactCount(s.followFarmMinFollowing)}/${s.followFarmMaxRatio}x`;
    }

    $("cacheCount").textContent = String(state.cacheCount);
  }

  function renderBlocklist() {
    const handlesCount = state.blockedHandles.length;
    const namesCount = state.blockedNames.length;
    $("handlesCount").textContent = String(handlesCount);
    $("namesCount").textContent = String(namesCount);
    $("blocklistTotalCount").textContent = String(handlesCount + namesCount);

    const isHandles = state.activeSubTab === "handles";
    $("subTabHandles").classList.toggle("active", isHandles);
    $("subTabNames").classList.toggle("active", !isHandles);

    $("blockInput").placeholder = isHandles
      ? "@handle1, @handle2"
      : "Display name, substring";
    $("blockSearch").placeholder = isHandles
      ? "Filter handles…"
      : "Filter names…";

    const items = isHandles ? state.blockedHandles : state.blockedNames;
    const query = state.searchQuery.trim().toLowerCase();
    const filtered = query
      ? items.filter((item) => item.toLowerCase().includes(query))
      : items;

    const container = $("blockList");
    container.textContent = "";

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = query
        ? "No matching entries"
        : isHandles
          ? "No blocked handles"
          : "No blocked display names";
      container.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const chip = document.createElement("div");
      chip.className = "chip";

      const span = document.createElement("span");
      span.className = isHandles ? "chip-text mono" : "chip-text";
      span.textContent = isHandles ? `@${item}` : item;

      const del = document.createElement("button");
      del.type = "button";
      del.className = "chip-del";
      del.setAttribute("data-item", item);
      del.setAttribute("aria-label", `Remove ${item}`);
      del.textContent = "×";

      chip.appendChild(span);
      chip.appendChild(del);
      container.appendChild(chip);
    }
  }

  function renderAll() {
    renderHeader();
    renderStats();
    renderFilters();
    renderBlocklist();
  }

  async function saveSettings(partial) {
    state.settings = normalizeSettings({ ...state.settings, ...partial });
    renderHeader();
    renderFilters();
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: state.settings });
  }

  async function saveBlocklist(type, list) {
    if (type === "handles") {
      state.blockedHandles = normalizeHandleList(list);
      await chrome.storage.local.set({
        [STORAGE_KEYS.BLOCKED_HANDLES]: state.blockedHandles,
      });
    } else {
      state.blockedNames = normalizeNameList(list);
      await chrome.storage.local.set({
        [STORAGE_KEYS.BLOCKED_NAMES]: state.blockedNames,
      });
    }
    renderBlocklist();
  }

  async function addBlockEntries() {
    const raw = $("blockInput").value;
    if (!raw.trim()) return;

    if (state.activeSubTab === "handles") {
      const parsed = parseHandlesInput(raw);
      if (parsed.length === 0) {
        showToast("Enter valid X handles");
        return;
      }
      const merged = normalizeHandleList([...state.blockedHandles, ...parsed]);
      const added = merged.length - state.blockedHandles.length;
      $("blockInput").value = "";
      await saveBlocklist("handles", merged);
      showToast(added > 0 ? `Added ${added} handle${added > 1 ? "s" : ""}` : "Already blocked");
    } else {
      const parsed = parseNamesInput(raw);
      if (parsed.length === 0) return;
      const merged = normalizeNameList([...state.blockedNames, ...parsed]);
      const added = merged.length - state.blockedNames.length;
      $("blockInput").value = "";
      await saveBlocklist("names", merged);
      showToast(added > 0 ? `Added ${added} name${added > 1 ? "s" : ""}` : "Already blocked");
    }
  }

  async function removeBlockEntry(item) {
    if (state.activeSubTab === "handles") {
      const next = state.blockedHandles.filter((h) => h !== item);
      await saveBlocklist("handles", next);
      showToast(`Removed @${item}`);
    } else {
      const next = state.blockedNames.filter((n) => n !== item);
      await saveBlocklist("names", next);
      showToast(`Removed "${item}"`);
    }
  }

  function resolveStatsFromData(data) {
    const tabStats = data[STORAGE_KEYS.TAB_STATS] || {};
    if (
      state.activeBrowserTabId !== null &&
      tabStats[String(state.activeBrowserTabId)]
    ) {
      return tabStats[String(state.activeBrowserTabId)];
    }
    return data[STORAGE_KEYS.LAST_STATS] || createEmptyStats();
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
      STORAGE_KEYS.BLOCKED_NAMES,
      STORAGE_KEYS.USER_CACHE,
      STORAGE_KEYS.TAB_STATS,
      STORAGE_KEYS.LAST_STATS,
      STORAGE_KEYS.SIDE_PANEL_MODE,
    ]);

    state.settings = normalizeSettings(data[STORAGE_KEYS.SETTINGS]);
    state.blockedHandles = normalizeHandleList(data[STORAGE_KEYS.BLOCKED_HANDLES]);
    state.blockedNames = normalizeNameList(data[STORAGE_KEYS.BLOCKED_NAMES]);
    state.cacheCount = data[STORAGE_KEYS.USER_CACHE]
      ? Object.keys(data[STORAGE_KEYS.USER_CACHE]).length
      : 0;
    state.stats = resolveStatsFromData(data);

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
    $("panelFilters").classList.toggle("active", tabName === "filters");
    $("panelBlocklist").classList.toggle("active", tabName === "blocklist");
  }

  function exportJson() {
    const payload = exportBackupPayload({
      settings: state.settings,
      blockedHandles: state.blockedHandles,
      blockedNames: state.blockedNames,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "x-shield-backup.json";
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
      if (parsed.blockedNames) {
        state.blockedNames = normalizeNameList([
          ...state.blockedNames,
          ...parsed.blockedNames,
        ]);
        updates[STORAGE_KEYS.BLOCKED_NAMES] = state.blockedNames;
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

    $("modeHard").addEventListener("click", () => {
      saveSettings({ hideMode: "hard" });
    });

    $("modePlaceholder").addEventListener("click", () => {
      saveSettings({ hideMode: "placeholder" });
    });

    $("resetDefaultsBtn").addEventListener("click", async () => {
      await saveSettings(DEFAULT_SETTINGS);
      showToast("Reset to defaults");
    });

    $("clearCacheBtn").addEventListener("click", async () => {
      state.cacheCount = 0;
      await chrome.storage.local.set({ [STORAGE_KEYS.USER_CACHE]: {} });
      renderFilters();
      showToast("Cache cleared");
    });

    $("tabFilters").addEventListener("click", () => switchTab("filters"));
    $("tabBlocklist").addEventListener("click", () => switchTab("blocklist"));

    $("subTabHandles").addEventListener("click", () => {
      state.activeSubTab = "handles";
      state.searchQuery = "";
      $("blockSearch").value = "";
      renderBlocklist();
    });

    $("subTabNames").addEventListener("click", () => {
      state.activeSubTab = "names";
      state.searchQuery = "";
      $("blockSearch").value = "";
      renderBlocklist();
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

    $("clearListBtn").addEventListener("click", async () => {
      if (state.activeSubTab === "handles") {
        if (state.blockedHandles.length === 0) return;
        await saveBlocklist("handles", []);
        showToast("Cleared handles");
      } else {
        if (state.blockedNames.length === 0) return;
        await saveBlocklist("names", []);
        showToast("Cleared names");
      }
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
          chrome.storage.local
            .get([STORAGE_KEYS.TAB_STATS, STORAGE_KEYS.LAST_STATS])
            .then((d) => {
              state.stats = resolveStatsFromData(d);
              renderStats();
            })
            .catch(() => {});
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
      if (changes[STORAGE_KEYS.BLOCKED_NAMES]) {
        state.blockedNames = normalizeNameList(
          changes[STORAGE_KEYS.BLOCKED_NAMES].newValue
        );
        renderBlocklist();
      }
      if (changes[STORAGE_KEYS.USER_CACHE]) {
        const val = changes[STORAGE_KEYS.USER_CACHE].newValue;
        state.cacheCount = val ? Object.keys(val).length : 0;
        renderFilters();
      }
      if (changes[STORAGE_KEYS.TAB_STATS] || changes[STORAGE_KEYS.LAST_STATS]) {
        chrome.storage.local
          .get([STORAGE_KEYS.TAB_STATS, STORAGE_KEYS.LAST_STATS])
          .then((d) => {
            state.stats = resolveStatsFromData(d);
            renderStats();
          })
          .catch(() => {});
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
