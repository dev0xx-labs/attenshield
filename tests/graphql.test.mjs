import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  extractUsersFromPayload,
  mergeProfiles,
  isTargetApiUrl,
} = require("../extension/lib/graphql.js");

test("extracts modern core + legacy user shapes from realistic HomeTimeline GraphQL payload", () => {
  const fixture = {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              type: "TimelineAddEntries",
              entries: [
                {
                  entryId: "tweet-1001",
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "Tweet",
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                rest_id: "111",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "ModernCoreUser",
                                  name: "Modern Core Display",
                                },
                                legacy: {
                                  followers_count: 120,
                                  friends_count: 980,
                                  verified: false,
                                },
                              },
                            },
                          },
                          legacy: {
                            full_text: "Hello timeline",
                          },
                        },
                      },
                    },
                  },
                },
                {
                  entryId: "tweet-1002",
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "Tweet",
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                rest_id: "222",
                                is_blue_verified: true,
                                legacy: {
                                  screen_name: "LegacyVerified",
                                  name: "Verified Builder",
                                  followers_count: 54000,
                                  friends_count: 320,
                                  verified: false,
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  };

  const users = extractUsersFromPayload(fixture);
  const byHandle = new Map(users.map((u) => [u.handle, u]));

  assert.equal(byHandle.size, 2);
  assert.deepEqual(byHandle.get("moderncoreuser"), {
    handle: "moderncoreuser",
    name: "Modern Core Display",
    followersCount: 120,
    followingCount: 980,
    isVerified: false,
    verifiedType: null,
    bio: null,
    hasBioHashtag: null,
    bioUrls: [],
  });

  assert.deepEqual(byHandle.get("legacyverified"), {
    handle: "legacyverified",
    name: "Verified Builder",
    followersCount: 54000,
    followingCount: 320,
    isVerified: true,
    verifiedType: null,
    bio: null,
    hasBioHashtag: null,
    bioUrls: [],
  });
});

test("extracts retweets, quote tweets, verification.verified, and legacy.verified_type", () => {
  const fixture = {
    data: {
      tweetResult: {
        result: {
          core: {
            user_results: {
              result: {
                __typename: "User",
                verification: { verified: true },
                core: { screen_name: "RetweeterOrg", name: "Org Account" },
                legacy: {
                  followers_count: 10000,
                  friends_count: 10,
                  verified_type: "Business",
                },
              },
            },
          },
          legacy: {
            retweeted_status_result: {
              result: {
                core: {
                  user_results: {
                    result: {
                      __typename: "User",
                      is_blue_verified: false,
                      legacy: {
                        screen_name: "OriginalPoster",
                        name: "Original Poster",
                        followers_count: 85,
                        friends_count: 450,
                        verified: false,
                      },
                    },
                  },
                },
                quoted_status_result: {
                  result: {
                    core: {
                      user_results: {
                        result: {
                          __typename: "User",
                          legacy: {
                            screen_name: "QuotedGov",
                            name: "Gov Agency",
                            followers_count: 250000,
                            friends_count: 5,
                            verified: false,
                            verified_type: "Government",
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };

  const users = extractUsersFromPayload(fixture);
  const byHandle = new Map(users.map((u) => [u.handle, u]));

  assert.equal(byHandle.size, 3);
  assert.equal(byHandle.get("retweeterorg").isVerified, true);
  assert.equal(byHandle.get("retweeterorg").verifiedType, "Business");
  assert.equal(byHandle.get("originalposter").followersCount, 85);
  assert.equal(byHandle.get("originalposter").followingCount, 450);
  assert.equal(byHandle.get("originalposter").isVerified, false);
  assert.equal(byHandle.get("quotedgov").isVerified, true);
  assert.equal(byHandle.get("quotedgov").verifiedType, "Government");
});

test("merges duplicate partial and full user records safely without losing data", () => {
  const payload = {
    items: [
      {
        user_results: {
          result: {
            __typename: "User",
            core: { screen_name: "SplitUser", name: "Split Name" },
            is_blue_verified: true,
          },
        },
      },
      {
        user_results: {
          result: {
            __typename: "User",
            legacy: {
              screen_name: "splituser",
              followers_count: 777,
              friends_count: 111,
              verified: false,
            },
          },
        },
      },
    ],
  };

  const users = extractUsersFromPayload(payload);
  assert.equal(users.length, 1);
  assert.equal(users[0].handle, "splituser");
  assert.equal(users[0].name, "Split Name");
  assert.equal(users[0].followersCount, 777);
  assert.equal(users[0].followingCount, 111);
  assert.equal(users[0].isVerified, true);
});

test("handles cyclic objects and non-object inputs safely", () => {
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  assert.deepEqual(extractUsersFromPayload(cyclic), []);
  assert.deepEqual(extractUsersFromPayload(null), []);
  assert.deepEqual(extractUsersFromPayload("not an object"), []);
});

test("isTargetApiUrl matches X GraphQL and API paths and rejects unrelated URLs", () => {
  assert.equal(
    isTargetApiUrl("https://x.com/i/api/graphql/abc123/HomeTimeline?variables={}"),
    true
  );
  assert.equal(
    isTargetApiUrl("https://x.com/i/api/graphql/xyz999/TweetDetail?variables={}"),
    true
  );
  assert.equal(
    isTargetApiUrl("https://twitter.com/i/api/2/timeline/home.json"),
    true
  );
  assert.equal(
    isTargetApiUrl("https://x.com/i/api/1.1/statuses/show.json"),
    true
  );
  assert.equal(
    isTargetApiUrl("https://api.x.com/2/tweets/12345"),
    true
  );
  assert.equal(isTargetApiUrl("/i/api/graphql/HomeLatestTimeline"), true);
  assert.equal(isTargetApiUrl("https://pbs.twimg.com/media/abc.jpg"), false);
  assert.equal(isTargetApiUrl("https://x.com/home"), false);
});

test("extracts X 2026 TweetDetail relationship_counts + core schema without legacy counts", () => {
  const tweetDetailFixture = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: "TimelineAddEntries",
            entries: [
              {
                entryId: "tweet-999001",
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: "Tweet",
                        core: {
                          user_results: {
                            result: {
                              __typename: "User",
                              rest_id: "10001",
                              is_blue_verified: true,
                              core: {
                                screen_name: "K_e_nt_a",
                                name: "KENTA",
                              },
                              relationship_counts: {
                                followers: 4200,
                                following: 310,
                              },
                              verification: {
                                verified: false,
                                verified_type: "Blue",
                              },
                              legacy: {
                                default_profile: false,
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
              {
                entryId: "conversationthread-999002",
                content: {
                  items: [
                    {
                      item: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              __typename: "TweetWithVisibilityResults",
                              tweet: {
                                core: {
                                  user_results: {
                                    result: {
                                      __typename: "User",
                                      rest_id: "10002",
                                      is_blue_verified: false,
                                      core: {
                                        screen_name: "lAmiin00",
                                        name: "Cabal Degen",
                                      },
                                      relationship_counts: {
                                        followers: 558,
                                        following: 914,
                                      },
                                      verification: {
                                        verified: false,
                                        verified_type: "None",
                                      },
                                      legacy: {
                                        default_profile: true,
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    },
  };

  const users = extractUsersFromPayload(tweetDetailFixture);
  const byHandle = new Map(users.map((u) => [u.handle, u]));

  assert.equal(byHandle.size, 2);
  assert.deepEqual(byHandle.get("lamiin00"), {
    handle: "lamiin00",
    name: "Cabal Degen",
    followersCount: 558,
    followingCount: 914,
    isVerified: false,
    verifiedType: null,
    bio: null,
    hasBioHashtag: null,
    bioUrls: [],
  });
  assert.deepEqual(byHandle.get("k_e_nt_a"), {
    handle: "k_e_nt_a",
    name: "KENTA",
    followersCount: 4200,
    followingCount: 310,
    isVerified: true,
    verifiedType: "Blue",
    bio: null,
    hasBioHashtag: null,
    bioUrls: [],
  });
});

test("mergeProfiles preserves existing counts when partial update has null or undefined counts", () => {
  const full = {
    handle: "lamiin00",
    name: "Cabal Degen",
    followersCount: 558,
    followingCount: 914,
    isVerified: false,
    verifiedType: null,
  };
  const partialNull = {
    handle: "lamiin00",
    name: "Cabal Degen",
    followersCount: null,
    followingCount: undefined,
    isVerified: null,
    verifiedType: null,
  };
  const merged = mergeProfiles(full, partialNull);
  assert.equal(merged.followersCount, 558);
  assert.equal(merged.followingCount, 914);
  assert.equal(merged.isVerified, false);
});

test("walks large TweetDetail payloads past heavy telemetry/media noise without truncating replies", () => {
  const noisyEntries = [];
  for (let i = 0; i < 40; i++) {
    noisyEntries.push({
      entryId: `noise-${i}`,
      clientEventInfo: {
        items: Array.from({ length: 800 }, (_, j) => ({ idx: j, nested: { v: j } })),
      },
      video_info: {
        variants: Array.from({ length: 100 }, (_, j) => ({ bitrate: j })),
      },
    });
  }
  noisyEntries.push({
    entryId: "reply-late",
    content: {
      itemContent: {
        tweet_results: {
          result: {
            core: {
              user_results: {
                result: {
                  __typename: "User",
                  is_blue_verified: false,
                  core: { screen_name: "LateReplyUser", name: "Late Reply" },
                  relationship_counts: { followers: 120, following: 800 },
                },
              },
            },
          },
        },
      },
    },
  });

  const users = extractUsersFromPayload({ entries: noisyEntries });
  assert.equal(users.length, 1);
  assert.equal(users[0].handle, "latereplyuser");
  assert.equal(users[0].followersCount, 120);
  assert.equal(users[0].followingCount, 800);
});

test("extracts bio from profile_bio.description, legacy.description, core.description, and entities.description.hashtags without clobbering", () => {
  const payload = {
    entries: [
      {
        user_results: {
          result: {
            __typename: "User",
            is_blue_verified: true,
            core: { screen_name: "ModernBioTag", name: "Modern Bio" },
            profile_bio: { description: "Building #AI and #100x agents" },
            relationship_counts: { followers: 5000, following: 200 },
          },
        },
      },
      {
        user_results: {
          result: {
            __typename: "User",
            is_blue_verified: false,
            legacy: {
              screen_name: "LegacyBioTag",
              name: "Legacy Bio",
              description: "DeFi & #Web3 builder",
              followers_count: 1800,
              friends_count: 300,
            },
          },
        },
      },
      {
        user_results: {
          result: {
            __typename: "User",
            core: {
              screen_name: "CoreBioSafe",
              name: "Core Bio",
              description: "C# engineer, #1 fan, docs at https://example.com/guide#crypto",
            },
            relationship_counts: { followers: 1200, following: 200 },
          },
        },
      },
      {
        user_results: {
          result: {
            __typename: "User",
            is_blue_verified: true,
            core: { screen_name: "EntityOnlyTag", name: "Entity Tag" },
            relationship_counts: { followers: 9000, following: 100 },
            legacy: {
              entities: {
                description: {
                  hashtags: [{ text: "crypto", indices: [0, 7] }],
                },
              },
            },
          },
        },
      },
      // Subsequent partial update for ModernBioTag without bio MUST NOT clobber existing bio/hasBioHashtag
      {
        user_results: {
          result: {
            __typename: "User",
            core: { screen_name: "ModernBioTag", name: "Modern Bio" },
            legacy: { default_profile: true },
          },
        },
      },
    ],
  };

  const users = extractUsersFromPayload(payload);
  const byHandle = new Map(users.map((u) => [u.handle, u]));

  assert.equal(byHandle.get("modernbiotag").bio, "Building #AI and #100x agents");
  assert.equal(byHandle.get("modernbiotag").hasBioHashtag, true);

  assert.equal(byHandle.get("legacybiotag").bio, "DeFi & #Web3 builder");
  assert.equal(byHandle.get("legacybiotag").hasBioHashtag, true);

  assert.equal(
    byHandle.get("corebiosafe").bio,
    "C# engineer, #1 fan, docs at https://example.com/guide#crypto"
  );
  assert.equal(byHandle.get("corebiosafe").hasBioHashtag, false);

  assert.equal(byHandle.get("entityonlytag").bio, null);
  assert.equal(byHandle.get("entityonlytag").hasBioHashtag, true);

  // Explicit mergeProfiles check: partial update with empty/null bio does not clobber
  const merged = mergeProfiles(byHandle.get("modernbiotag"), {
    handle: "modernbiotag",
    name: "Modern Bio",
    followersCount: null,
    followingCount: null,
    isVerified: null,
    verifiedType: null,
    bio: "",
    hasBioHashtag: false,
  });
  assert.equal(merged.bio, "Building #AI and #100x agents");
  assert.equal(merged.hasBioHashtag, true);
});

test("extracts t.co-expanded bio/profile URLs into bioUrls from legacy, profile_bio, and user entities without clobbering", () => {
  const payload = {
    entries: [
      // 1. t.co-shortened bio description with expanded_url in legacy.entities.description.urls
      {
        user_results: {
          result: {
            __typename: "User",
            is_blue_verified: true,
            core: { screen_name: "TrenchGuerilla", name: "Trench" },
            relationship_counts: { followers: 12000, following: 400 },
            legacy: {
              description: "Daily launches https://t.co/abc123XYZ",
              entities: {
                description: {
                  urls: [
                    {
                      url: "https://t.co/abc123XYZ",
                      expanded_url: "https://pump.fun/profile/trenchguerilla",
                      display_url: "pump.fun/profile/trench…",
                    },
                  ],
                },
              },
            },
          },
        },
      },
      // 2. Profile website URL in legacy.entities.url.urls (t.co shortened in legacy.url)
      {
        user_results: {
          result: {
            __typename: "User",
            is_blue_verified: false,
            core: { screen_name: "CoinLauncher", name: "Launcher" },
            relationship_counts: { followers: 2500, following: 200 },
            legacy: {
              description: "Building on Solana",
              url: "https://t.co/site999",
              entities: {
                url: {
                  urls: [
                    {
                      url: "https://t.co/site999",
                      expanded_url: "https://pump.fun/coin/xyz123",
                      display_url: "pump.fun/coin/xyz123",
                    },
                  ],
                },
              },
            },
          },
        },
      },
      // 3. Modern profile_bio.entities.urls & user.entities.url.urls
      {
        user_results: {
          result: {
            __typename: "User",
            is_blue_verified: true,
            core: { screen_name: "ModernSubdomain", name: "Modern Sub" },
            relationship_counts: { followers: 8000, following: 300 },
            profile_bio: {
              description: "Check link",
              entities: {
                urls: [
                  {
                    expanded_url: "https://app.pump.fun/board",
                    display_url: "app.pump.fun/board",
                  },
                ],
              },
            },
          },
        },
      },
      // 4. Subsequent partial update for TrenchGuerilla with no entities MUST NOT clobber bioUrls
      {
        user_results: {
          result: {
            __typename: "User",
            core: { screen_name: "TrenchGuerilla", name: "Trench" },
            legacy: { default_profile: true },
          },
        },
      },
    ],
  };

  const users = extractUsersFromPayload(payload);
  const byHandle = new Map(users.map((u) => [u.handle, u]));

  assert.ok(
    byHandle
      .get("trenchguerilla")
      .bioUrls.includes("https://pump.fun/profile/trenchguerilla")
  );
  assert.ok(
    byHandle
      .get("coinlauncher")
      .bioUrls.includes("https://pump.fun/coin/xyz123")
  );
  assert.ok(
    byHandle
      .get("modernsubdomain")
      .bioUrls.includes("https://app.pump.fun/board")
  );
});
