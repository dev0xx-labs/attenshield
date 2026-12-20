(function (root) {
  "use strict";

  const GRAPHQL_SYMBOL = Symbol.for("x-shield.graphql");
  const MAX_DEPTH = 40;
  const MAX_NODES = 25000;

  function toFiniteNonNegativeInt(value) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return Math.floor(value);
    }
    return null;
  }

  function normalizeScreenName(raw) {
    if (typeof raw !== "string") return null;
    const cleaned = raw.trim().replace(/^@+/, "").toLowerCase();
    if (!cleaned || !/^[a-z0-9_]{1,32}$/.test(cleaned)) return null;
    return cleaned;
  }

  function extractUserFromCandidate(node) {
    if (!node || typeof node !== "object") return null;

    const core = node.core && typeof node.core === "object" ? node.core : null;
    const legacy =
      node.legacy && typeof node.legacy === "object" ? node.legacy : null;

    const screenNameRaw =
      (core && typeof core.screen_name === "string" && core.screen_name) ||
      (legacy && typeof legacy.screen_name === "string" && legacy.screen_name) ||
      (typeof node.screen_name === "string" ? node.screen_name : null);

    const handle = normalizeScreenName(screenNameRaw);
    if (!handle) return null;

    const displayName =
      (core && typeof core.name === "string" && core.name) ||
      (legacy && typeof legacy.name === "string" && legacy.name) ||
      (typeof node.name === "string" ? node.name : null);

    const followersCount =
      toFiniteNonNegativeInt(legacy && legacy.followers_count) ??
      toFiniteNonNegativeInt(node.followers_count);

    const followingCount =
      toFiniteNonNegativeInt(legacy && legacy.friends_count) ??
      toFiniteNonNegativeInt(node.friends_count) ??
      toFiniteNonNegativeInt(node.following_count);

    const verifiedType =
      (legacy && typeof legacy.verified_type === "string" && legacy.verified_type) ||
      (typeof node.verified_type === "string" ? node.verified_type : null);

    const hasVerifiedField =
      typeof node.is_blue_verified === "boolean" ||
      typeof (node.verification && node.verification.verified) === "boolean" ||
      typeof (legacy && legacy.verified) === "boolean" ||
      Boolean(verifiedType);

    const isVerified = hasVerifiedField
      ? Boolean(
          node.is_blue_verified === true ||
            (node.verification && node.verification.verified === true) ||
            (legacy && legacy.verified === true) ||
            (verifiedType && verifiedType.toLowerCase() !== "none")
        )
      : null;

    // Require at least one piece of useful metadata (counts, verification, or display name)
    if (
      followersCount === null &&
      followingCount === null &&
      isVerified === null &&
      !displayName
    ) {
      return null;
    }

    return {
      handle,
      name: displayName || null,
      followersCount,
      followingCount,
      isVerified,
      verifiedType: verifiedType || null,
    };
  }

  function mergeProfiles(existing, incoming) {
    if (!existing) return { ...incoming };
    return {
      handle: existing.handle,
      name: incoming.name || existing.name || null,
      followersCount:
        incoming.followersCount !== null
          ? incoming.followersCount
          : existing.followersCount,
      followingCount:
        incoming.followingCount !== null
          ? incoming.followingCount
          : existing.followingCount,
      isVerified:
        incoming.isVerified === true || existing.isVerified === true
          ? true
          : incoming.isVerified !== null
            ? incoming.isVerified
            : existing.isVerified,
      verifiedType: incoming.verifiedType || existing.verifiedType || null,
    };
  }

  function looksLikeUserNode(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    if (obj.__typename === "User") return true;
    if (
      (obj.core && typeof obj.core === "object" && typeof obj.core.screen_name === "string") ||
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
        typeof obj.is_blue_verified === "boolean")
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
        const val = node[keys[i]];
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
    return /\/(i\/api\/(graphql|2|1\.1)|graphql)\b/i.test(url);
  }

  const api = {
    extractUsersFromPayload,
    extractUserFromCandidate,
    mergeProfiles,
    normalizeScreenName,
    isTargetApiUrl,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root[GRAPHQL_SYMBOL] = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
