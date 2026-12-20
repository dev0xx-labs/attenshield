import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DEFAULT_SETTINGS, normalizeSettings } = require("../extension/lib/defaults.js");
const {
  normalizeHandleList,
  parseHandlesInput,
  pruneUserCache,
  mergeUsersIntoCache,
  exportBackupPayload,
  parseImportPayload,
} = require("../extension/lib/storage.js");

test("normalizes handles cleanly", () => {
  assert.deepEqual(
    normalizeHandleList(["@Alice", "alice", "  @@Bob_123 ", "invalid handle!", ""]),
    ["alice", "bob_123"]
  );

  assert.deepEqual(
    parseHandlesInput("@One, two;\n@THREE  two"),
    ["one", "two", "three"]
  );
});

test("legacy backups keep handles and ignore unsupported fields", () => {
  const backup = {
    blockedHandles: ["@Example"],
    blockedNames: ["Old match"],
    settings: { hideMode: "placeholder", minFollowersUnverified: 525 },
  };
  const parsed = parseImportPayload(backup);
  assert.deepEqual(parsed, {
    blockedHandles: ["example"],
    settings: { ...DEFAULT_SETTINGS, minFollowersUnverified: 525 },
  });
  const exported = exportBackupPayload(backup);
  assert.equal("blockedNames" in exported, false);
  assert.equal("hideMode" in exported.settings, false);
  assert.throws(() => parseImportPayload({ blockedNames: ["Old match"] }), /must contain/);
});

test("normalizes and clamps settings safely", () => {
  const s = normalizeSettings({
    enabled: false,
    hideMode: "placeholder",
    hideBotRatio: false,
    botRatioThreshold: 0.001,
    hideFollowFarm: false,
    followFarmMinFollowing: 10,
    followFarmMaxRatio: 99,
    minFollowersUnverified: -50,
    weirdSymbolsThreshold: 999,
    imageSymbolsThreshold: 0,
  });

  assert.equal(s.enabled, false);
  assert.equal("hideMode" in s, false);
  assert.equal(s.hideBotRatio, false);
  assert.equal(s.botRatioThreshold, 0.05);
  assert.equal(s.hideFollowFarm, false);
  assert.equal(s.followFarmMinFollowing, 100);
  assert.equal(s.followFarmMaxRatio, 10);
  assert.equal(s.minFollowersUnverified, 0);
  assert.equal(s.weirdSymbolsThreshold, 15);
  assert.equal(s.imageSymbolsThreshold, 1);

  // Backwards compatibility: legacy saved settings without new keys inherit defaults
  const legacy = normalizeSettings({
    enabled: true,
    hideUnverifiedFollowingGtFollowers: true,
    minFollowersUnverified: 600,
  });
  assert.equal(legacy.hideBotRatio, true);
  assert.equal(legacy.botRatioThreshold, 0.5);
  assert.equal(legacy.hideFollowFarm, true);
  assert.equal(legacy.followFarmMinFollowing, 2000);
  assert.equal(legacy.followFarmMaxRatio, 1.5);
  assert.equal(legacy.hideBioLinks, true);
  assert.deepEqual(legacy.blockedBioDomains, ["pump.fun"]);
  assert.equal(legacy.minFollowersUnverified, 600);

  // Domain normalization strips protocol, www, paths, duplicates
  const domNorm = normalizeSettings({
    blockedBioDomains: ["https://www.Pump.Fun/profile/abc", "app.example.io", "pump.fun", "not a domain"],
  });
  assert.deepEqual(domNorm.blockedBioDomains, ["pump.fun", "app.example.io"]);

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
    settings: { ...DEFAULT_SETTINGS, minFollowersUnverified: 750 },
  });

  const json = JSON.stringify(payload);
  const parsed = parseImportPayload(json);

  assert.deepEqual(parsed.blockedHandles, ["spammer", "grifter"]);
  assert.equal(parsed.settings.minFollowersUnverified, 750);

  assert.throws(() => parseImportPayload("{}"), /must contain/);
  assert.throws(() => parseImportPayload("[]"), /expected a JSON object/);
});

test("partial profile updates never clobber existing follower/following counts, and full updates enrich null entries", () => {
  const now = 20_000_000;

  // 1. Seed with a null-count entry (e.g., from an older cache or partial hover node)
  let cache = mergeUsersIntoCache(
    {},
    [
      {
        handle: "@lAmiin00",
        name: "Cabal Degen",
        followersCount: null,
        followingCount: null,
        isVerified: false,
        verifiedType: null,
      },
    ],
    now - 1000
  );
  assert.equal(cache.lamiin00.followersCount, null);
  assert.equal(cache.lamiin00.followingCount, null);

  // 2. Full GraphQL payload populates counts
  cache = mergeUsersIntoCache(
    cache,
    [
      {
        handle: "lAmiin00",
        name: "Cabal Degen",
        followersCount: 558,
        followingCount: 914,
        isVerified: false,
        verifiedType: null,
      },
    ],
    now
  );
  assert.equal(cache.lamiin00.followersCount, 558);
  assert.equal(cache.lamiin00.followingCount, 914);

  // 3. Subsequent partial update (null / undefined / NaN counts) MUST NOT clobber 558 / 914
  cache = mergeUsersIntoCache(
    cache,
    [
      {
        handle: "lamiin00",
        name: null,
        followersCount: undefined,
        followingCount: Number.NaN,
        isVerified: null,
        verifiedType: null,
      },
    ],
    now + 1000
  );
  assert.equal(cache.lamiin00.name, "Cabal Degen");
  assert.equal(cache.lamiin00.followersCount, 558);
  assert.equal(cache.lamiin00.followingCount, 914);
  assert.equal(cache.lamiin00.isVerified, false);
});

test("user cache persists bio and hasBioHashtag without clobbering on partial updates", () => {
  const now = 30_000_000;
  let cache = mergeUsersIntoCache(
    {},
    [
      {
        handle: "bio_shill",
        name: "Shill",
        followersCount: 4000,
        followingCount: 200,
        isVerified: true,
        bio: "Early #crypto & #AI investor",
        hasBioHashtag: true,
      },
    ],
    now
  );
  assert.equal(cache.bio_shill.bio, "Early #crypto & #AI investor");
  assert.equal(cache.bio_shill.hasBioHashtag, true);

  // Partial update with null/empty bio must not erase bio or hasBioHashtag
  cache = mergeUsersIntoCache(
    cache,
    [
      {
        handle: "bio_shill",
        name: "Shill",
        followersCount: null,
        followingCount: null,
        isVerified: null,
        bio: null,
        hasBioHashtag: null,
      },
    ],
    now + 1000
  );
  assert.equal(cache.bio_shill.bio, "Early #crypto & #AI investor");
  assert.equal(cache.bio_shill.hasBioHashtag, true);

  // Full updated bio without hashtag replaces bio and clears hasBioHashtag
  cache = mergeUsersIntoCache(
    cache,
    [
      {
        handle: "bio_shill",
        bio: "Systems engineer writing C# and Rust",
        hasBioHashtag: false,
      },
    ],
    now + 2000
  );
  assert.equal(cache.bio_shill.bio, "Systems engineer writing C# and Rust");
  assert.equal(cache.bio_shill.hasBioHashtag, false);
});

test("user cache persists bioUrls without clobbering on partial updates", () => {
  const now = 40_000_000;
  let cache = mergeUsersIntoCache(
    {},
    [
      {
        handle: "pump_shill",
        followersCount: 6000,
        followingCount: 300,
        isVerified: true,
        bio: "Check https://t.co/xyz",
        bioUrls: ["https://pump.fun/profile/trenchguerilla"],
      },
    ],
    now
  );
  assert.deepEqual(cache.pump_shill.bioUrls, [
    "https://pump.fun/profile/trenchguerilla",
  ]);

  // Partial update with empty bioUrls MUST NOT clobber cached bioUrls
  cache = mergeUsersIntoCache(
    cache,
    [
      {
        handle: "pump_shill",
        followersCount: null,
        followingCount: null,
        bioUrls: [],
      },
    ],
    now + 1000
  );
  assert.deepEqual(cache.pump_shill.bioUrls, [
    "https://pump.fun/profile/trenchguerilla",
  ]);
});
