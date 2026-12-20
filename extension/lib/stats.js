(function (root) {
  "use strict";

  const { createEmptyStats, STORAGE_KEYS, CACHE_LIMITS } =
    root.AttenshieldDefaults || require("./defaults.js");

  async function hashKey(key) {
    const bytes = new TextEncoder().encode(key);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  // Serialize migration and commits so concurrent tabs never reintroduce raw keys.
  function createStatsRecorder(storage) {
    const { CUMULATIVE_STATS, COUNTED_TWEET_IDS, USER_CACHE } = STORAGE_KEYS;
    const marker = "hashedCountedTweetIdsV1";
    let tail = Promise.resolve();
    let migrated = false;

    async function ensurePrivacy() {
      if (migrated) return;
      const data = await storage.get([COUNTED_TWEET_IDS, marker]);
      if (!data[marker]) {
        const legacy = Array.isArray(data[COUNTED_TWEET_IDS]) ? data[COUNTED_TWEET_IDS] : [];
        const hashed = await Promise.all(legacy.filter(key => typeof key === "string" && key).map(hashKey));
        await storage.set({ [COUNTED_TWEET_IDS]: hashed, [marker]: true });
      }
      await storage.remove(USER_CACHE);
      migrated = true;
    }

    function enqueue(operation) {
      const result = tail.then(operation);
      tail = result.catch(() => {});
      return result;
    }

    async function commit(entries) {
      await ensurePrivacy();
      const data = await storage.get([CUMULATIVE_STATS, COUNTED_TWEET_IDS]);
      const stats = data[CUMULATIVE_STATS] || createEmptyStats();
      const ids = new Set(data[COUNTED_TWEET_IDS] || []);
      const before = stats.total;
      for (const { key, reason } of entries) {
        if (typeof key !== "string" || !key || !Object.hasOwn(stats.reasons, reason)) continue;
        const hashed = await hashKey(key);
        if (ids.has(hashed)) continue;
        ids.add(hashed);
        stats.total++;
        stats.reasons[reason]++;
      }

      if (stats.total !== before) {
        stats.updatedAt = Date.now();
        await storage.set({
          [CUMULATIVE_STATS]: stats,
          [COUNTED_TWEET_IDS]: [...ids].slice(-CACHE_LIMITS.MAX_COUNTED_TWEETS),
        });
      }
      return stats;
    }

    const record = entries => enqueue(() => commit(entries));
    record.migrate = () => enqueue(ensurePrivacy);
    return record;
  }

  const api = { createStatsRecorder, hashKey };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.AttenshieldStats = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
