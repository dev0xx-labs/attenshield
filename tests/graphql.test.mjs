import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  extractUsersFromPayload,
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
  });

  assert.deepEqual(byHandle.get("legacyverified"), {
    handle: "legacyverified",
    name: "Verified Builder",
    followersCount: 54000,
    followingCount: 320,
    isVerified: true,
    verifiedType: null,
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
    isTargetApiUrl("https://twitter.com/i/api/2/timeline/home.json"),
    true
  );
  assert.equal(isTargetApiUrl("/i/api/graphql/HomeLatestTimeline"), true);
  assert.equal(isTargetApiUrl("https://pbs.twimg.com/media/abc.jpg"), false);
  assert.equal(isTargetApiUrl("https://x.com/home"), false);
});
