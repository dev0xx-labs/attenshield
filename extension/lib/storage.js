(function (root) {
  "use strict";

  const defaultsApi =
    root.XShieldDefaults ||
    (typeof require === "function" ? require("./defaults.js") : null);

  const CACHE_LIMITS = defaultsApi.CACHE_LIMITS;
  const normalizeSettings = defaultsApi.normalizeSettings;

  function normalizeHandle(raw) {
    if (typeof raw !== "string") return "";
    return raw.trim().replace(/^@+/, "").toLowerCase();
  }

  function normalizeHandleList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const norm = normalizeHandle(item);
      if (norm && /^[a-z0-9_]{1,32}$/.test(norm) && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
    return out;
  }

  function parseHandlesInput(raw) {
    if (typeof raw !== "string") return [];
    const parts = raw.split(/[\s,;]+/);
    return normalizeHandleList(parts);
  }

  function normalizeNameList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      const key = trimmed.toLowerCase();
      if (trimmed && !seen.has(key)) {
        seen.add(key);
        out.push(trimmed);
      }
    }
    return out;
  }

  function parseNamesInput(raw) {
    if (typeof raw !== "string") return [];
    const parts = raw.split(/[\n,;]+/);
    return normalizeNameList(parts);
  }

  function normalizeBioUrlList(rawList) {
    if (!Array.isArray(rawList) || rawList.length === 0) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().slice(0, 300);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(trimmed);
        if (out.length >= 20) break;
      }
    }
    return out;
  }

  function pruneUserCache(cacheObj, now = Date.now(), limits = CACHE_LIMITS) {
    const maxUsers = limits.MAX_USERS || CACHE_LIMITS.MAX_USERS;
    const ttlMs = limits.TTL_MS || CACHE_LIMITS.TTL_MS;
    const entries = [];

    if (cacheObj && typeof cacheObj === "object") {
      for (const [key, entry] of Object.entries(cacheObj)) {
        const handle = normalizeHandle(key);
        if (!handle || !entry || typeof entry !== "object") continue;
        const updatedAt =
          typeof entry.updatedAt === "number" ? entry.updatedAt : now;
        if (now - updatedAt > ttlMs) continue;
        entries.push([
          handle,
          {
            handle,
            name: typeof entry.name === "string" ? entry.name : null,
            followersCount:
              typeof entry.followersCount === "number" &&
              Number.isFinite(entry.followersCount)
                ? entry.followersCount
                : null,
            followingCount:
              typeof entry.followingCount === "number" &&
              Number.isFinite(entry.followingCount)
                ? entry.followingCount
                : null,
            isVerified:
              typeof entry.isVerified === "boolean" ? entry.isVerified : null,
            verifiedType:
              typeof entry.verifiedType === "string"
                ? entry.verifiedType
                : null,
            bio: typeof entry.bio === "string" ? entry.bio.slice(0, 500) : null,
            hasBioHashtag:
              typeof entry.hasBioHashtag === "boolean"
                ? entry.hasBioHashtag
                : null,
            bioUrls: normalizeBioUrlList(entry.bioUrls),
            updatedAt,
          },
        ]);
      }
    }

    if (entries.length > maxUsers) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      entries.length = maxUsers;
    }

    const pruned = {};
    for (const [handle, entry] of entries) {
      pruned[handle] = entry;
    }
    return pruned;
  }

  function mergeUsersIntoCache(cacheObj, users, now = Date.now(), limits = CACHE_LIMITS) {
    const next = pruneUserCache(cacheObj, now, limits);
    if (!Array.isArray(users) || users.length === 0) return next;

    for (const user of users) {
      if (!user || typeof user !== "object") continue;
      const handle = normalizeHandle(user.handle);
      if (!handle) continue;
      const prev = next[handle];
      const incomingHasBio =
        typeof user.bio === "string" && user.bio.trim().length > 0;
      const prevHasBio =
        Boolean(prev) && typeof prev.bio === "string" && prev.bio.trim().length > 0;

      const mergedBio = incomingHasBio
        ? user.bio.slice(0, 500)
        : prevHasBio
          ? prev.bio
          : typeof user.bio === "string"
            ? user.bio.slice(0, 500)
            : prev && typeof prev.bio === "string"
              ? prev.bio
              : null;

      const mergedHasBioHashtag = incomingHasBio
        ? typeof user.hasBioHashtag === "boolean"
          ? user.hasBioHashtag
          : prev
            ? prev.hasBioHashtag
            : null
        : user.hasBioHashtag === true || (prev && prev.hasBioHashtag === true)
          ? true
          : typeof user.hasBioHashtag === "boolean"
            ? user.hasBioHashtag
            : prev
              ? prev.hasBioHashtag
              : null;

      const mergedBioUrls = normalizeBioUrlList([
        ...(prev && Array.isArray(prev.bioUrls) ? prev.bioUrls : []),
        ...(Array.isArray(user.bioUrls) ? user.bioUrls : []),
      ]);

      next[handle] = {
        handle,
        name: user.name || (prev && prev.name) || null,
        followersCount:
          typeof user.followersCount === "number" &&
          Number.isFinite(user.followersCount)
            ? user.followersCount
            : prev
              ? prev.followersCount
              : null,
        followingCount:
          typeof user.followingCount === "number" &&
          Number.isFinite(user.followingCount)
            ? user.followingCount
            : prev
              ? prev.followingCount
              : null,
        isVerified:
          user.isVerified === true || (prev && prev.isVerified === true)
            ? true
            : typeof user.isVerified === "boolean"
              ? user.isVerified
              : prev
                ? prev.isVerified
                : null,
        verifiedType: user.verifiedType || (prev && prev.verifiedType) || null,
        bio: mergedBio,
        hasBioHashtag: mergedHasBioHashtag,
        bioUrls: mergedBioUrls,
        updatedAt: now,
      };
    }

    return pruneUserCache(next, now, limits);
  }

  function exportBackupPayload(state) {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      blockedHandles: normalizeHandleList(state && state.blockedHandles),
      blockedNames: normalizeNameList(state && state.blockedNames),
      settings: normalizeSettings(state && state.settings),
    };
  }

  function parseImportPayload(jsonOrObj) {
    let parsed = jsonOrObj;
    if (typeof jsonOrObj === "string") {
      parsed = JSON.parse(jsonOrObj);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid backup format: expected a JSON object.");
    }

    const hasHandles = Array.isArray(parsed.blockedHandles);
    const hasNames = Array.isArray(parsed.blockedNames);
    const hasSettings =
      parsed.settings && typeof parsed.settings === "object" && !Array.isArray(parsed.settings);

    if (!hasHandles && !hasNames && !hasSettings) {
      throw new Error(
        "Backup JSON must contain blockedHandles, blockedNames, or settings."
      );
    }

    return {
      blockedHandles: hasHandles ? normalizeHandleList(parsed.blockedHandles) : null,
      blockedNames: hasNames ? normalizeNameList(parsed.blockedNames) : null,
      settings: hasSettings ? normalizeSettings(parsed.settings) : null,
    };
  }

  const api = {
    normalizeHandle,
    normalizeHandleList,
    parseHandlesInput,
    normalizeNameList,
    parseNamesInput,
    pruneUserCache,
    mergeUsersIntoCache,
    exportBackupPayload,
    parseImportPayload,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.XShieldStorage = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
