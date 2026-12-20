(function (root) {
  "use strict";

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    hideMode: "hard", // "hard" | "placeholder"
    hideUnverifiedFollowingGtFollowers: true,
    hideUnverifiedLowFollowers: true,
    minFollowersUnverified: 400,
    hideBioHashtag: true,
    hideWeirdSymbols: true,
    weirdSymbolsThreshold: 3,
    hideImageWithSymbols: true,
    imageSymbolsThreshold: 2,
  });

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: "settings",
    BLOCKED_HANDLES: "blockedHandles",
    BLOCKED_NAMES: "blockedNames",
    USER_CACHE: "userCache",
    TAB_STATS: "tabStats",
    LAST_STATS: "lastStats",
    SIDE_PANEL_MODE: "sidePanelMode",
  });

  const CACHE_LIMITS = Object.freeze({
    MAX_USERS: 2000,
    TTL_MS: 24 * 60 * 60 * 1000, // 24 hours
  });

  const FILTER_REASONS = Object.freeze({
    BLOCKLIST: "blocklist",
    RATIO: "ratio",
    LOW_FOLLOWERS: "low_followers",
    BIO_HASHTAG: "bio_hashtag",
    WEIRD_SYMBOLS: "weird_symbols",
    IMAGE_SYMBOLS: "image_symbols",
  });

  const REASON_LABELS = Object.freeze({
    blocklist: "Blocklist",
    ratio: "Ratio",
    low_followers: "Low Followers",
    bio_hashtag: "Bio Hashtag",
    weird_symbols: "Symbols",
    image_symbols: "Image+Symbols",
  });

  function createEmptyStats() {
    return {
      total: 0,
      reasons: {
        blocklist: 0,
        ratio: 0,
        low_followers: 0,
        bio_hashtag: 0,
        weird_symbols: 0,
        image_symbols: 0,
      },
      updatedAt: Date.now(),
    };
  }

  function clampInt(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const weirdSymbolsThreshold = clampInt(
      src.weirdSymbolsThreshold,
      1,
      15,
      DEFAULT_SETTINGS.weirdSymbolsThreshold
    );
    const defaultImageThreshold = Math.max(1, Math.min(2, weirdSymbolsThreshold));
    return {
      enabled:
        typeof src.enabled === "boolean" ? src.enabled : DEFAULT_SETTINGS.enabled,
      hideMode: src.hideMode === "placeholder" ? "placeholder" : "hard",
      hideUnverifiedFollowingGtFollowers:
        typeof src.hideUnverifiedFollowingGtFollowers === "boolean"
          ? src.hideUnverifiedFollowingGtFollowers
          : DEFAULT_SETTINGS.hideUnverifiedFollowingGtFollowers,
      hideUnverifiedLowFollowers:
        typeof src.hideUnverifiedLowFollowers === "boolean"
          ? src.hideUnverifiedLowFollowers
          : DEFAULT_SETTINGS.hideUnverifiedLowFollowers,
      minFollowersUnverified: clampInt(
        src.minFollowersUnverified,
        0,
        10000000,
        DEFAULT_SETTINGS.minFollowersUnverified
      ),
      hideBioHashtag:
        typeof src.hideBioHashtag === "boolean"
          ? src.hideBioHashtag
          : DEFAULT_SETTINGS.hideBioHashtag,
      hideWeirdSymbols:
        typeof src.hideWeirdSymbols === "boolean"
          ? src.hideWeirdSymbols
          : DEFAULT_SETTINGS.hideWeirdSymbols,
      weirdSymbolsThreshold,
      hideImageWithSymbols:
        typeof src.hideImageWithSymbols === "boolean"
          ? src.hideImageWithSymbols
          : DEFAULT_SETTINGS.hideImageWithSymbols,
      imageSymbolsThreshold: clampInt(
        src.imageSymbolsThreshold,
        1,
        10,
        defaultImageThreshold
      ),
    };
  }

  const api = {
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    CACHE_LIMITS,
    FILTER_REASONS,
    REASON_LABELS,
    createEmptyStats,
    normalizeSettings,
    clampInt,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.XShieldDefaults = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
