(function (root) {
  "use strict";

  const DEFAULT_BLOCKED_BIO_DOMAINS = Object.freeze(["pump.fun"]);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    hideMode: "hard", // "hard" | "placeholder"
    hideBotRatio: true,
    botRatioThreshold: 0.5,
    hideFollowFarm: true,
    followFarmMinFollowing: 2000,
    followFarmMaxRatio: 1.5,
    hideUnverifiedFollowingGtFollowers: true,
    hideUnverifiedLowFollowers: true,
    minFollowersUnverified: 400,
    hideBioHashtag: true,
    hideBioLinks: true,
    blockedBioDomains: DEFAULT_BLOCKED_BIO_DOMAINS,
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
    BOT_RATIO: "bot_ratio",
    FOLLOW_FARM: "follow_farm",
    RATIO: "ratio",
    LOW_FOLLOWERS: "low_followers",
    BIO_HASHTAG: "bio_hashtag",
    BIO_LINK: "bio_link",
    WEIRD_SYMBOLS: "weird_symbols",
    IMAGE_SYMBOLS: "image_symbols",
  });

  const REASON_LABELS = Object.freeze({
    blocklist: "Blocklist",
    bot_ratio: "Bot Ratio",
    follow_farm: "Follow Farm",
    ratio: "Bad Ratio",
    low_followers: "Low Reach",
    bio_hashtag: "Bio Tags",
    bio_link: "Bio Links",
    weird_symbols: "Symbol Slop",
    image_symbols: "Media Slop",
  });

  function createEmptyStats() {
    return {
      total: 0,
      reasons: {
        blocklist: 0,
        bot_ratio: 0,
        follow_farm: 0,
        ratio: 0,
        low_followers: 0,
        bio_hashtag: 0,
        bio_link: 0,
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

  function clampFloat(value, min, max, fallback, decimals = 2) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.min(max, Math.max(min, n));
    const factor = Math.pow(10, decimals);
    return Math.round(clamped * factor) / factor;
  }

  const DOMAIN_RE =
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

  function normalizeDomain(raw) {
    if (typeof raw !== "string") return "";
    let s = raw.trim().toLowerCase();
    if (!s) return "";
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    s = s.split(/[/?#\s]/)[0] || "";
    s = s.replace(/:\d+$/, "");
    s = s.replace(/^www\./, "");
    s = s.replace(/^\.+|\.+$/g, "");
    if (!DOMAIN_RE.test(s)) return "";
    return s;
  }

  function normalizeDomainList(raw, fallback = DEFAULT_BLOCKED_BIO_DOMAINS) {
    if (raw === undefined || raw === null) {
      return [...fallback];
    }
    const items = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(/[\s,;]+/)
        : null;
    if (!items) return [...fallback];

    const seen = new Set();
    const out = [];
    for (const item of items) {
      const dom = normalizeDomain(item);
      if (dom && !seen.has(dom)) {
        seen.add(dom);
        out.push(dom);
      }
    }
    return out;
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
      hideBotRatio:
        typeof src.hideBotRatio === "boolean"
          ? src.hideBotRatio
          : DEFAULT_SETTINGS.hideBotRatio,
      botRatioThreshold: clampFloat(
        src.botRatioThreshold,
        0.05,
        10,
        DEFAULT_SETTINGS.botRatioThreshold,
        2
      ),
      hideFollowFarm:
        typeof src.hideFollowFarm === "boolean"
          ? src.hideFollowFarm
          : DEFAULT_SETTINGS.hideFollowFarm,
      followFarmMinFollowing: clampInt(
        src.followFarmMinFollowing,
        100,
        10000000,
        DEFAULT_SETTINGS.followFarmMinFollowing
      ),
      followFarmMaxRatio: clampFloat(
        src.followFarmMaxRatio,
        0.1,
        10,
        DEFAULT_SETTINGS.followFarmMaxRatio,
        2
      ),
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
      hideBioLinks:
        typeof src.hideBioLinks === "boolean"
          ? src.hideBioLinks
          : DEFAULT_SETTINGS.hideBioLinks,
      blockedBioDomains: normalizeDomainList(
        src.blockedBioDomains,
        DEFAULT_BLOCKED_BIO_DOMAINS
      ),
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
    DEFAULT_BLOCKED_BIO_DOMAINS,
    STORAGE_KEYS,
    CACHE_LIMITS,
    FILTER_REASONS,
    REASON_LABELS,
    createEmptyStats,
    normalizeSettings,
    normalizeDomain,
    normalizeDomainList,
    clampInt,
    clampFloat,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.XShieldDefaults = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
