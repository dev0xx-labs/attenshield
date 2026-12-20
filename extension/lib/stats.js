(function (root) {
  "use strict";

  const { createEmptyStats, STORAGE_KEYS, CACHE_LIMITS } =
    root.XShieldDefaults || require("./defaults.js");

  // Only the service worker creates a recorder. Serialize the entire read/merge/write
  // so simultaneous reports from different tabs see each other's committed IDs.
  function createStatsRecorder(storage) {
    const { CUMULATIVE_STATS, COUNTED_TWEET_IDS } = STORAGE_KEYS;
    let tail = Promise.resolve();

    async function commit(entries) {
      const data = await storage.get([CUMULATIVE_STATS, COUNTED_TWEET_IDS]);
      const stats = data[CUMULATIVE_STATS] || createEmptyStats();
      const ids = new Set(data[COUNTED_TWEET_IDS] || []);
      const before = stats.total;
      for (const { key, reason } of entries) {
        if (typeof key !== "string" || !key || ids.has(key)) continue;
        if (!Object.hasOwn(stats.reasons, reason)) continue;
        ids.add(key);
        stats.total++;
        stats.reasons[reason]++;
      }

      // Keep the original reason even if settings or profile data later change.
      if (stats.total !== before) {
        stats.updatedAt = Date.now();
        await storage.set({
          [CUMULATIVE_STATS]: stats,
          [COUNTED_TWEET_IDS]: [...ids].slice(-CACHE_LIMITS.MAX_COUNTED_TWEETS),
        });
      }
      return stats;
    }

    return (entries) => {
      const result = tail.then(() => commit(entries));
      tail = result.catch(() => {}); // A failed write must not stall later reports.
      return result;
    };
  }

  const api = { createStatsRecorder };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.XShieldStats = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
