(function (root) {
  "use strict";

  async function installDefaultBlocklist(storage, loadAccounts) {
    const data = await storage.get(["blockedHandles", "defaultBlocklistInstalled"]);
    if (data.defaultBlocklistInstalled) return;
    const accounts = await loadAccounts();
    const existing = Array.isArray(data.blockedHandles) ? data.blockedHandles : [];
    const handles = root.AttenshieldStorage.normalizeHandleList([
      ...existing, ...accounts.map((account) => account.handle),
    ]);
    await storage.set({ blockedHandles: handles, defaultBlocklistInstalled: true });
  }

  const api = { installDefaultBlocklist };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AttenshieldBlocklistMigration = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
