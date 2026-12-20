(function (root) {
  "use strict";

  const GRAPHQL_SYMBOL = Symbol.for("attenshield.graphql");
  const MAX_DEPTH = 64;
  const MAX_NODES = 150000;

  // Massive telemetry / media leaf subtrees that never contain User profile records
  const SKIP_WALK_KEYS = new Set([
    "clientEventInfo",
    "feedbackInfo",
    "video_info",
    "sizes",
    "original_info",
    "features",
    "focus_rects",
    "faces",
    "palette",
    "ext_media_availability",
    "edit_control",
    "views",
    "ext_views",
    "quick_promote_eligibility",
    "grok_analysis_button",
    "unmention_data",
  ]);

  function toFiniteNonNegativeInt(value) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return Math.floor(value);
    }
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.floor(parsed);
      }
    }
    return null;
  }

  function normalizeScreenName(raw) {
    if (typeof raw !== "string") return null;
    const cleaned = raw.trim().replace(/^@+/, "").toLowerCase();
    if (!cleaned || !/^[a-z0-9_]{1,32}$/.test(cleaned)) return null;
    return cleaned;
  }

  const URL_STRIP_RE =
    /\b(?:https?:\/\/|www\.)[^\s<>"')]+|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\/[^\s<>"')]*|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+#[^\s<>"')]*/gi;
  const BIO_HASHTAG_RE = /(?<![\p{L}\p{N}_/])#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*/u;

  function findBioHashtag(bio) {
    if (typeof bio !== "string" || !bio.includes("#")) return null;
    const stripped = bio.replace(URL_STRIP_RE, " ");
    const match = stripped.match(BIO_HASHTAG_RE);
    return match ? match[0] : null;
  }

  const MAX_BIO_URLS = 20;
  const MAX_URL_LEN = 300;
  const TEXT_URL_TOKEN_RE =
    /(?<![a-z0-9._@-])(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s<>"')\]}]*)?/gi;

  function normalizeBioUrlList(rawList) {
    if (!Array.isArray(rawList) || rawList.length === 0) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().replace(/[.,;:!?)]+$/, "").slice(0, MAX_URL_LEN);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(trimmed);
        if (out.length >= MAX_BIO_URLS) break;
      }
    }
    return out;
  }

  function mergeBioUrls(existingUrls, incomingUrls) {
    const combined = [];
    if (Array.isArray(existingUrls)) combined.push(...existingUrls);
    if (Array.isArray(incomingUrls)) combined.push(...incomingUrls);
    return normalizeBioUrlList(combined);
  }

  function collectUrlStringsFromText(text, bucket) {
    if (typeof text !== "string" || !text.includes(".")) return;
    TEXT_URL_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = TEXT_URL_TOKEN_RE.exec(text)) !== null) {
      if (m[0]) bucket.push(m[0]);
    }
  }

  function extractEntityAndProfileUrls(node, core, legacy, profileBio, bioText) {
    const raw = [];
    const urlArrays = [
      legacy && legacy.entities && legacy.entities.description && legacy.entities.description.urls,
      legacy && legacy.entities && legacy.entities.url && legacy.entities.url.urls,
      profileBio && profileBio.entities && profileBio.entities.description && profileBio.entities.description.urls,
      profileBio && profileBio.entities && profileBio.entities.url && profileBio.entities.url.urls,
      profileBio && profileBio.entities && profileBio.entities.urls,
      node.entities && node.entities.description && node.entities.description.urls,
      node.entities && node.entities.url && node.entities.url.urls,
      node.entities && node.entities.urls,
    ];

    for (const arr of urlArrays) {
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (typeof item === "string") {
          raw.push(item);
          continue;
        }
        if (!item || typeof item !== "object") continue;
        const expanded =
          typeof item.expanded_url === "string" ? item.expanded_url.trim() : "";
        const display =
          typeof item.display_url === "string" ? item.display_url.trim() : "";
        const shortUrl =
          typeof item.url === "string" ? item.url.trim() : "";

        if (expanded) raw.push(expanded);
        if (display) raw.push(display);
        if (shortUrl && (!expanded && !display || !/^https?:\/\/t\.co\//i.test(shortUrl))) {
          raw.push(shortUrl);
        }
      }
    }

    const directUrls = [
      legacy && legacy.url,
      profileBio && profileBio.url,
      core && core.url,
      node.url,
    ];
    for (const u of directUrls) {
      if (typeof u === "string" && u.trim()) {
        if (!/^https?:\/\/t\.co\//i.test(u.trim()) || raw.length === 0) {
          raw.push(u.trim());
        }
      }
    }

    // Also pull URLs / bare domains from raw description strings
    const descSources = [
      bioText,
      legacy && legacy.description,
      profileBio && profileBio.description,
    ];
    for (const txt of descSources) {
      collectUrlStringsFromText(txt, raw);
    }

    return normalizeBioUrlList(raw);
  }

  function extractEntityHashtags(node, legacy, profileBio) {
    const candidates = [
      profileBio &&
        profileBio.entities &&
        profileBio.entities.hashtags,
      profileBio &&
        profileBio.entities &&
        profileBio.entities.description &&
        profileBio.entities.description.hashtags,
      legacy &&
        legacy.entities &&
        legacy.entities.description &&
        legacy.entities.description.hashtags,
      node.entities &&
        node.entities.description &&
        node.entities.description.hashtags,
    ];
    let sawEntitiesField = false;
    for (const arr of candidates) {
      if (Array.isArray(arr)) {
        sawEntitiesField = true;
        if (arr.length > 0) {
          return { sawEntitiesField: true, hasHashtag: true };
        }
      }
    }
    return { sawEntitiesField, hasHashtag: false };
  }

  function normalizeVerifiedType(raw) {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toLowerCase() === "none") return null;
    return trimmed;
  }

  function extractUserFromCandidate(node) {
    if (!node || typeof node !== "object") return null;

    const core = node.core && typeof node.core === "object" ? node.core : null;
    const legacy =
      node.legacy && typeof node.legacy === "object" ? node.legacy : null;
    const relCounts =
      node.relationship_counts && typeof node.relationship_counts === "object"
        ? node.relationship_counts
        : null;
    const publicMetrics =
      node.public_metrics && typeof node.public_metrics === "object"
        ? node.public_metrics
        : null;
    const verification =
      node.verification && typeof node.verification === "object"
        ? node.verification
        : null;
    const profileBio =
      node.profile_bio && typeof node.profile_bio === "object"
        ? node.profile_bio
        : null;

    const screenNameRaw =
      (core && typeof core.screen_name === "string" && core.screen_name) ||
      (legacy && typeof legacy.screen_name === "string" && legacy.screen_name) ||
      (typeof node.screen_name === "string" ? node.screen_name : null) ||
      ((node.__typename === "User" || publicMetrics) &&
      typeof node.username === "string"
        ? node.username
        : null);

    const handle = normalizeScreenName(screenNameRaw);
    if (!handle) return null;

    const displayName =
      (core && typeof core.name === "string" && core.name) ||
      (legacy && typeof legacy.name === "string" && legacy.name) ||
      (typeof node.name === "string" ? node.name : null);

    // X 2026 moved counts from legacy.{followers_count,friends_count} to
    // relationship_counts.{followers,following}; check modern paths first and keep fallbacks.
    const followersCount =
      toFiniteNonNegativeInt(relCounts && relCounts.followers) ??
      toFiniteNonNegativeInt(relCounts && relCounts.followers_count) ??
      toFiniteNonNegativeInt(legacy && legacy.followers_count) ??
      toFiniteNonNegativeInt(legacy && legacy.normal_followers_count) ??
      toFiniteNonNegativeInt(publicMetrics && publicMetrics.followers_count) ??
      toFiniteNonNegativeInt(node.followers_count) ??
      toFiniteNonNegativeInt(node.normal_followers_count);

    const followingCount =
      toFiniteNonNegativeInt(relCounts && relCounts.following) ??
      toFiniteNonNegativeInt(relCounts && relCounts.friends) ??
      toFiniteNonNegativeInt(relCounts && relCounts.following_count) ??
      toFiniteNonNegativeInt(relCounts && relCounts.friends_count) ??
      toFiniteNonNegativeInt(legacy && legacy.friends_count) ??
      toFiniteNonNegativeInt(legacy && legacy.following_count) ??
      toFiniteNonNegativeInt(publicMetrics && publicMetrics.following_count) ??
      toFiniteNonNegativeInt(node.friends_count) ??
      toFiniteNonNegativeInt(node.following_count);

    const rawVerifiedType =
      (verification &&
        typeof verification.verified_type === "string" &&
        verification.verified_type) ||
      (legacy &&
        typeof legacy.verified_type === "string" &&
        legacy.verified_type) ||
      (typeof node.verified_type === "string" ? node.verified_type : null);

    const verifiedType = normalizeVerifiedType(rawVerifiedType);

    const hasVerifiedField =
      typeof node.is_blue_verified === "boolean" ||
      typeof node.ext_is_blue_verified === "boolean" ||
      typeof node.verified === "boolean" ||
      typeof (verification && verification.verified) === "boolean" ||
      typeof (verification && verification.is_blue_verified) === "boolean" ||
      typeof (legacy && legacy.verified) === "boolean" ||
      (typeof rawVerifiedType === "string" && rawVerifiedType.trim().length > 0);

    const isVerified = hasVerifiedField
      ? Boolean(
          node.is_blue_verified === true ||
            node.ext_is_blue_verified === true ||
            node.verified === true ||
            (verification && verification.verified === true) ||
            (verification && verification.is_blue_verified === true) ||
            (legacy && legacy.verified === true) ||
            Boolean(verifiedType)
        )
      : null;

    const rawBio =
      profileBio && typeof profileBio.description === "string"
        ? profileBio.description
        : legacy && typeof legacy.description === "string"
          ? legacy.description
          : core && typeof core.description === "string"
            ? core.description
            : typeof node.description === "string"
              ? node.description
              : null;

    const bio = rawBio !== null ? rawBio.slice(0, 500) : null;
    const entityTags = extractEntityHashtags(node, legacy, profileBio);
    const hasBioHashtag = entityTags.hasHashtag
      ? true
      : bio !== null
        ? Boolean(findBioHashtag(bio))
        : entityTags.sawEntitiesField
          ? false
          : null;
    const bioUrls = extractEntityAndProfileUrls(node, core, legacy, profileBio, bio);

    // Require at least one piece of useful metadata (counts, verification, bio, bioUrls, or display name)
    if (
      followersCount === null &&
      followingCount === null &&
      isVerified === null &&
      !displayName &&
      bio === null &&
      hasBioHashtag === null &&
      bioUrls.length === 0
    ) {
      return null;
    }

    return {
      handle,
      name: displayName || null,
      followersCount,
      followingCount,
      isVerified,
      verifiedType,
      bio,
      hasBioHashtag,
      bioUrls,
    };
  }

  function mergeProfiles(existing, incoming) {
    if (!existing) return incoming ? { ...incoming } : null;
    if (!incoming) return { ...existing };

    const nextFollowers =
      typeof incoming.followersCount === "number" &&
      Number.isFinite(incoming.followersCount)
        ? incoming.followersCount
        : typeof existing.followersCount === "number" &&
            Number.isFinite(existing.followersCount)
          ? existing.followersCount
          : null;

    const nextFollowing =
      typeof incoming.followingCount === "number" &&
      Number.isFinite(incoming.followingCount)
        ? incoming.followingCount
        : typeof existing.followingCount === "number" &&
            Number.isFinite(existing.followingCount)
          ? existing.followingCount
          : null;

    const nextVerified =
      incoming.isVerified === true || existing.isVerified === true
        ? true
        : typeof incoming.isVerified === "boolean"
          ? incoming.isVerified
          : typeof existing.isVerified === "boolean"
            ? existing.isVerified
            : null;

    const incomingHasBioText =
      typeof incoming.bio === "string" && incoming.bio.trim().length > 0;
    const existingHasBioText =
      typeof existing.bio === "string" && existing.bio.trim().length > 0;

    let nextBio = null;
    let nextHasBioHashtag = null;
    if (incomingHasBioText) {
      nextBio = incoming.bio;
      nextHasBioHashtag =
        typeof incoming.hasBioHashtag === "boolean"
          ? incoming.hasBioHashtag
          : Boolean(findBioHashtag(incoming.bio));
    } else {
      nextBio = existingHasBioText
        ? existing.bio
        : typeof incoming.bio === "string"
          ? incoming.bio
          : typeof existing.bio === "string"
            ? existing.bio
            : null;
      nextHasBioHashtag =
        incoming.hasBioHashtag === true || existing.hasBioHashtag === true
          ? true
          : typeof incoming.hasBioHashtag === "boolean"
            ? incoming.hasBioHashtag
            : typeof existing.hasBioHashtag === "boolean"
              ? existing.hasBioHashtag
              : null;
    }

    const nextBioUrls = mergeBioUrls(existing.bioUrls, incoming.bioUrls);

    return {
      handle: existing.handle || incoming.handle,
      name: incoming.name || existing.name || null,
      followersCount: nextFollowers,
      followingCount: nextFollowing,
      isVerified: nextVerified,
      verifiedType: incoming.verifiedType || existing.verifiedType || null,
      bio: nextBio,
      hasBioHashtag: nextHasBioHashtag,
      bioUrls: nextBioUrls,
    };
  }

  function looksLikeUserNode(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    if (obj.__typename === "User") return true;
    if (
      obj.relationship_counts &&
      typeof obj.relationship_counts === "object"
    ) {
      return true;
    }
    if (
      (obj.core &&
        typeof obj.core === "object" &&
        typeof obj.core.screen_name === "string") ||
      (obj.legacy &&
        typeof obj.legacy === "object" &&
        (typeof obj.legacy.screen_name === "string" ||
          typeof obj.legacy.followers_count === "number"))
    ) {
      return true;
    }
    if (
      typeof obj.screen_name === "string" &&
      (typeof obj.followers_count === "number" ||
        typeof obj.friends_count === "number" ||
        typeof obj.following_count === "number" ||
        typeof obj.is_blue_verified === "boolean" ||
        typeof obj.ext_is_blue_verified === "boolean")
    ) {
      return true;
    }
    if (
      typeof obj.username === "string" &&
      obj.public_metrics &&
      typeof obj.public_metrics === "object"
    ) {
      return true;
    }
    return false;
  }

  function extractUsersFromPayload(payload) {
    const byHandle = new Map();
    if (!payload || typeof payload !== "object") return [];

    const seen = new WeakSet();
    let visited = 0;

    function walk(node, depth) {
      if (!node || typeof node !== "object") return;
      if (depth > MAX_DEPTH || visited >= MAX_NODES) return;
      if (seen.has(node)) return;
      seen.add(node);
      visited++;

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          walk(node[i], depth + 1);
        }
        return;
      }

      // Fast path for X's user_results.result wrapper
      if (node.user_results && typeof node.user_results === "object") {
        const res = node.user_results.result;
        if (res && typeof res === "object") {
          const extracted = extractUserFromCandidate(res);
          if (extracted) {
            byHandle.set(
              extracted.handle,
              mergeProfiles(byHandle.get(extracted.handle), extracted)
            );
          }
        }
      }

      if (looksLikeUserNode(node)) {
        const extracted = extractUserFromCandidate(node);
        if (extracted) {
          byHandle.set(
            extracted.handle,
            mergeProfiles(byHandle.get(extracted.handle), extracted)
          );
        }
      }

      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (SKIP_WALK_KEYS.has(key)) continue;
        const val = node[key];
        if (val && typeof val === "object") {
          walk(val, depth + 1);
        }
      }
    }

    walk(payload, 0);
    return Array.from(byHandle.values());
  }

  function isTargetApiUrl(url) {
    if (typeof url !== "string" || !url) return false;
    return /\/(i\/api\/(graphql|2|1\.1)|graphql)\b|^https?:\/\/api\.(x|twitter)\.com\/(graphql|2|1\.1)\//i.test(
      url
    );
  }

  const api = {
    extractUsersFromPayload,
    extractUserFromCandidate,
    mergeProfiles,
    normalizeScreenName,
    findBioHashtag,
    isTargetApiUrl,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root[GRAPHQL_SYMBOL] = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
