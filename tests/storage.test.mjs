import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DEFAULT_SETTINGS, normalizeSettings } = require("../extension/lib/defaults.js");
const {
  normalizeHandleList,
  parseHandlesInput,
  normalizeNameList,
  parseNamesInput,
  pruneUserCache,
  mergeUsersIntoCache,
  exportBackupPayload,
  parseImportPayload,
} = require("../extension/lib/storage.js");

test("normalizes handles and display names cleanly", () => {
  assert.deepEqual(
    normalizeHandleList(["@Alice", "alice", "  @@Bob_123 ", "invalid handle!", ""]),
    ["alice", "bob_123"]
  );

  assert.deepEqual(
    parseHandlesInput("@One, two;\n@THREE  two"),
    ["one", "two", "three"]
  );

  assert.deepEqual(
    normalizeNameList(["  AI Alpha ", "ai alpha", "Crypto Bot", ""]),
    ["AI Alpha", "Crypto Bot"]
  );

  assert.deepEqual(
    parseNamesInput("Growth Hacker, AI Guru\ngrowth hacker"),
    ["Growth Hacker", "AI Guru"]
  );
});

test("normalizes and clamps settings safely", () => {
  const s = normalizeSettings({
    enabled: false,
    hideMode: "placeholder",
    minFollowersUnverified: -50,
    weirdSymbolsThreshold: 999,
    imageSymbolsThreshold: 0,
  });

  assert.equal(s.enabled, false);
  assert.equal(s.hideMode, "placeholder");
  assert.equal(s.minFollowersUnverified, 0);
  assert.equal(s.weirdSymbolsThreshold, 15);
  assert.equal(s.imageSymbolsThreshold, 1);

  const fallback = normalizeSettings(null);
  assert.deepEqual(fallback, DEFAULT_SETTINGS);
});

test("user cache enforces TTL expiration and bounded LRU eviction", () => {
  const now = 10_000_000;
  const limits = { MAX_USERS: 3, TTL_MS: 1000 };

  let cache = {};
  cache = mergeUsersIntoCache(
    cache,
    [{ handle: "expired_user", followersCount: 10, followingCount: 20, isVerified: false }],
    now - 5000,
    limits
  );
  // Adding fresh users should prune expired_user
  cache = mergeUsersIntoCache(
    cache,
    [
      { handle: "user1", followersCount: 100, followingCount: 50, isVerified: false },
      { handle: "user2", followersCount: 200, followingCount: 50, isVerified: false },
    ],
    now - 200,
    limits
  );
  assert.equal(Boolean(cache.expired_user), false);
  assert.equal(Object.keys(cache).length, 2);

  // Add 2 more newer users -> LRU cap of 3 evicts oldest entries
  cache = mergeUsersIntoCache(
    cache,
    [
      { handle: "user3", followersCount: 300, followingCount: 50, isVerified: false },
      { handle: "user4", followersCount: 400, followingCount: 50, isVerified: true },
    ],
    now,
    limits
  );
  assert.equal(Object.keys(cache).length, 3);
  assert.equal(Boolean(cache.user3), true);
  assert.equal(Boolean(cache.user4), true);

  // Prune explicitly preserves valid entries
  const pruned = pruneUserCache(cache, now + 500, limits);
  assert.equal(Object.keys(pruned).length, 3);
});

test("JSON export and import round-trip and validation", () => {
  const payload = exportBackupPayload({
    blockedHandles: ["@Spammer", "Grifter"],
    blockedNames: ["AI Slop"],
    settings: { ...DEFAULT_SETTINGS, minFollowersUnverified: 750 },
  });

  const json = JSON.stringify(payload);
  const parsed = parseImportPayload(json);

  assert.deepEqual(parsed.blockedHandles, ["spammer", "grifter"]);
  assert.deepEqual(parsed.blockedNames, ["AI Slop"]);
  assert.equal(parsed.settings.minFollowersUnverified, 750);

  assert.throws(() => parseImportPayload("{}"), /must contain/);
  assert.throws(() => parseImportPayload("[]"), /expected a JSON object/);
});
