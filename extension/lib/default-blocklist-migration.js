(function (root) {
  "use strict";

  async function installDefaultBlocklist(storage, loadAccounts) {
    const data = await storage.get(["blockedHandles", "whitelistedHandles", "defaultBlocklistInstalled"]);
    if (data.defaultBlocklistInstalled) return;
    const accounts = await loadAccounts();
    const existing = Array.isArray(data.blockedHandles) ? data.blockedHandles : [];
    const handles = root.AttenshieldStorage.normalizeHandleList([
      ...existing, ...accounts.map((account) => account.handle),
    ]);
    const whitelist = new Set(root.AttenshieldStorage.normalizeHandleList(data.whitelistedHandles));
    await storage.set({ blockedHandles: handles.filter(handle => !whitelist.has(handle)), defaultBlocklistInstalled: true });
  }

  const api = { installDefaultBlocklist };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AttenshieldBlocklistMigration = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
