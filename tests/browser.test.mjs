#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROD_EXT_DIR = path.resolve(__dirname, "../extension");

function findChromiumBinary() {
  const candidates = [
    path.join(
      os.homedir(),
      ".cache/ms-playwright/chromium-1148/chrome-linux/chrome"
    ),
    "/snap/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error("No Chromium binary found for extension verification.");
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.consoleErrors = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
        if (msg.method === "Runtime.exceptionThrown") {
          this.consoleErrors.push(
            msg.params?.exceptionDetails?.exception?.description ||
              msg.params?.exceptionDetails?.text ||
              "Runtime exception"
          );
        } else if (
          msg.method === "Runtime.consoleAPICalled" &&
          msg.params?.type === "error"
        ) {
          const args = (msg.params.args || []).map((a) => a.value || a.description || "").join(" ");
          this.consoleErrors.push(args);
        }
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async evaluate(expression, sessionId = undefined) {
    const res = await this.send(
      "Runtime.evaluate",
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          "Evaluate error"
      );
    }
    return res.result?.value;
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch (_) {}
    }
  }
}

async function waitFor(fn, timeoutMs = 10000, intervalMs = 120) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(
    `Timed out after ${timeoutMs}ms${lastErr ? `: ${lastErr.message}` : ""}`
  );
}

function buildMockHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Local Mock Timeline (Not X)</title>
</head>
<body>
  <main id="timeline">
    <!-- 1. Normal human (1200 followers, 300 following) -> VISIBLE -->
    <div data-testid="cellInnerDiv" id="cell-normal">
      <article data-testid="tweet" id="tweet-normal-human" data-tweet-id="1001">
        <div data-testid="User-Name">
          <a href="/normal_human"><span>Normal Human</span></a>
          <span>@normal_human</span>
        </div>
        <div data-testid="tweetText">Debugging a Rust lifetime error with coffee this morning.</div>
        <a href="/normal_human/status/1001">1m</a>
      </article>
    </div>

    <!-- 2. Verified low followers (< 400) with healthy ratio -> VISIBLE (Low Followers stays unverified-only) -->
    <div data-testid="cellInnerDiv" id="cell-verified">
      <article data-testid="tweet" id="tweet-verified-low" data-tweet-id="1002">
        <div data-testid="User-Name">
          <a href="/verified_dev"><span>Verified Dev</span></a>
          <svg data-testid="icon-verified" width="16" height="16"></svg>
          <span>@verified_dev</span>
        </div>
        <div data-testid="tweetText">Just opened a new account for our open-source project.</div>
        <a href="/verified_dev/status/1002">2m</a>
      </article>
    </div>

    <!-- 2b. Verified account with following > followers -> HIDDEN (ratio applies to verified too) -->
    <div data-testid="cellInnerDiv" id="cell-verified-bad-ratio">
      <article data-testid="tweet" id="tweet-verified-bad-ratio" data-tweet-id="1011">
        <div data-testid="User-Name">
          <a href="/verified_ratio_guy"><span>Verified Ratio Guy</span></a>
          <svg data-testid="icon-verified" width="16" height="16"></svg>
          <span>@verified_ratio_guy</span>
        </div>
        <div data-testid="tweetText">Follow for follow verified engagement farm.</div>
        <a href="/verified_ratio_guy/status/1011">2m</a>
      </article>
    </div>

    <!-- 3. Manually blocked handle -> HIDDEN (blocklist) -->
    <div data-testid="cellInnerDiv" id="cell-blocked-handle">
      <article data-testid="tweet" id="tweet-blocked-handle" data-tweet-id="1003">
        <div data-testid="User-Name">
          <a href="/manual_blocked"><span>Friendly Name</span></a>
          <span>@manual_blocked</span>
        </div>
        <div data-testid="tweetText">Regular text from a manually blocked handle.</div>
        <a href="/manual_blocked/status/1003">3m</a>
      </article>
    </div>

    <!-- 4. Legacy substring match with an unlisted handle -> VISIBLE -->
    <div data-testid="cellInnerDiv" id="cell-legacy-match">
      <article data-testid="tweet" id="tweet-legacy-match" data-tweet-id="1004">
        <div data-testid="User-Name">
          <a href="/random_handle_4"><span>John | AI Alpha Insider</span></a>
          <span>@random_handle_4</span>
        </div>
        <div data-testid="tweetText">Regular text from an unlisted handle.</div>
        <a href="/random_handle_4/status/1004">4m</a>
      </article>
    </div>

    <!-- 5. Unverified + following > followers (GraphQL) -> HIDDEN (ratio) -->
    <div data-testid="cellInnerDiv" id="cell-bad-ratio">
      <article data-testid="tweet" id="tweet-bad-ratio" data-tweet-id="1005">
        <div data-testid="User-Name">
          <a href="/ratio_bot"><span>Reply Bot</span></a>
          <span>@ratio_bot</span>
        </div>
        <div data-testid="tweetText">So true!! Totally agree with this take.</div>
        <a href="/ratio_bot/status/1005">5m</a>
      </article>
    </div>

    <!-- 6. Unverified + < 400 followers (GraphQL) -> HIDDEN (low_followers) -->
    <div data-testid="cellInnerDiv" id="cell-low-followers">
      <article data-testid="tweet" id="tweet-low-followers" data-tweet-id="1006">
        <div data-testid="User-Name">
          <a href="/tiny_unverified"><span>New Account</span></a>
          <span>@tiny_unverified</span>
        </div>
        <div data-testid="tweetText">Hello everyone on the timeline.</div>
        <a href="/tiny_unverified/status/1006">6m</a>
      </article>
    </div>

    <!-- 7. Weird symbols + fancy Unicode + Twemoji img alt -> HIDDEN (weird_symbols) -->
    <div data-testid="cellInnerDiv" id="cell-weird-symbols">
      <article data-testid="tweet" id="tweet-weird-symbols" data-tweet-id="1007">
        <div data-testid="User-Name">
          <a href="/slop_writer"><span>Growth Writer</span></a>
          <span>@slop_writer</span>
        </div>
        <div data-testid="tweetText">
          𝐓𝐡𝐢𝐬 𝐀𝐈 𝐰𝐨𝐫𝐤𝐟𝐥𝐨𝐰 𝐜𝐡𝐚𝐧𝐠𝐞𝐝 𝐞𝐯𝐞𝐫𝐲𝐭𝐡𝐢𝐧𝐠
          <img alt="🚀" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
          <img alt="👇" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        </div>
        <a href="/slop_writer/status/1007">7m</a>
      </article>
    </div>

    <!-- 8. Image post with weird symbols -> HIDDEN (image_symbols) -->
    <div data-testid="cellInnerDiv" id="cell-image-symbols">
      <article data-testid="tweet" id="tweet-image-symbols" data-tweet-id="1008">
        <div data-testid="User-Name">
          <a href="/slop_img_poster"><span>AI Visuals</span></a>
          <span>@slop_img_poster</span>
        </div>
        <div data-testid="tweetText">
          <img alt="🚨" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
          5 prompts to replace your agency
          <img alt="👇" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        </div>
        <div data-testid="tweetPhoto">
          <img alt="Image" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        </div>
        <a href="/slop_img_poster/status/1008">8m</a>
      </article>
    </div>

    <!-- 9. Normal human photo with casual emoji -> VISIBLE -->
    <div data-testid="cellInnerDiv" id="cell-normal-photo">
      <article data-testid="tweet" id="tweet-normal-photo" data-tweet-id="1009">
        <div data-testid="User-Name">
          <a href="/hiker_maya"><span>Maya</span></a>
          <span>@hiker_maya</span>
        </div>
        <div data-testid="tweetText">
          Morning trail view before the fog cleared
          <img alt="🏔️" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        </div>
        <div data-testid="tweetPhoto">
          <img alt="Mountain trail at sunrise" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />
        </div>
        <a href="/hiker_maya/status/1009">9m</a>
      </article>
    </div>

    <!-- 10. Quick-block button target -> VISIBLE initially, HIDDEN after clicking .xs-block-btn -->
    <div data-testid="cellInnerDiv" id="cell-quickblock">
      <article data-testid="tweet" id="tweet-quickblock-target" data-tweet-id="1010">
        <div data-testid="User-Name">
          <a href="/annoying_reply_guy"><span>Annoying Guy</span></a>
          <span>@annoying_reply_guy</span>
        </div>
        <div data-testid="tweetText">Have you considered buying my course?</div>
        <a href="/annoying_reply_guy/status/1010">10m</a>
      </article>
    </div>

    <!-- 11. Verified account with #hashtag in profile_bio.description -> HIDDEN (bio_hashtag) -->
    <div data-testid="cellInnerDiv" id="cell-bio-hashtag">
      <article data-testid="tweet" id="tweet-bio-hashtag" data-tweet-id="1012">
        <div data-testid="User-Name">
          <a href="/bio_hashtag_verified"><span>Crypto Founder</span></a>
          <svg data-testid="icon-verified" width="16" height="16"></svg>
          <span>@bio_hashtag_verified</span>
        </div>
        <div data-testid="tweetText">Excited to share our Q4 roadmap today.</div>
        <a href="/bio_hashtag_verified/status/1012">11m</a>
      </article>
    </div>

    <!-- 12. Account with C#, #1, and URL fragment in legacy.description -> VISIBLE (no false positive) -->
    <div data-testid="cellInnerDiv" id="cell-bio-safe">
      <article data-testid="tweet" id="tweet-bio-safe" data-tweet-id="1013">
        <div data-testid="User-Name">
          <a href="/csharp_engineer"><span>CSharp Dev</span></a>
          <span>@csharp_engineer</span>
        </div>
        <div data-testid="tweetText">Writing unit tests for the parser tonight.</div>
        <a href="/csharp_engineer/status/1013">12m</a>
      </article>
    </div>

    <!-- 13. Bot Ratio account (100 followers / 250 following = 0.40x < 0.5x) -> HIDDEN (bot_ratio) -->
    <div data-testid="cellInnerDiv" id="cell-bot-ratio">
      <article data-testid="tweet" id="tweet-bot-ratio" data-tweet-id="1014">
        <div data-testid="User-Name">
          <a href="/bot_ratio_acct"><span>Auto Replier</span></a>
          <span>@bot_ratio_acct</span>
        </div>
        <div data-testid="tweetText">Great insights here!</div>
        <a href="/bot_ratio_acct/status/1014">13m</a>
      </article>
    </div>

    <!-- 14. Verified Follow Farm (@Drac0logic, 6,102 following / 8,608 followers = 1.41x < 1.5x) -> HIDDEN (follow_farm) -->
    <div data-testid="cellInnerDiv" id="cell-follow-farm">
      <article data-testid="tweet" id="tweet-follow-farm" data-tweet-id="1015">
        <div data-testid="User-Name">
          <a href="/Drac0logic"><span>Drac0logic</span></a>
          <svg data-testid="icon-verified" width="16" height="16"></svg>
          <span>@Drac0logic</span>
        </div>
        <div data-testid="tweetText">Big week ahead for builders.</div>
        <a href="/Drac0logic/status/1015">14m</a>
      </article>
    </div>

    <!-- 15. Verified account with t.co-expanded pump.fun link in bio entities -> HIDDEN (bio_link) -->
    <div data-testid="cellInnerDiv" id="cell-bio-link">
      <article data-testid="tweet" id="tweet-bio-link" data-tweet-id="1016">
        <div data-testid="User-Name">
          <a href="/trench_pump"><span>Trench Guerilla</span></a>
          <svg data-testid="icon-verified" width="16" height="16"></svg>
          <span>@trench_pump</span>
        </div>
        <div data-testid="tweetText">Watching charts all afternoon.</div>
        <a href="/trench_pump/status/1016">15m</a>
      </article>
    </div>

    <!-- 16. Account with similar non-matching domain mypump.fun -> VISIBLE (no false positive) -->
    <div data-testid="cellInnerDiv" id="cell-bio-link-safe">
      <article data-testid="tweet" id="tweet-bio-link-safe" data-tweet-id="1017">
        <div data-testid="User-Name">
          <a href="/gym_mypump"><span>Gym Coach</span></a>
          <span>@gym_mypump</span>
        </div>
        <div data-testid="tweetText">Morning workout logged.</div>
        <a href="/gym_mypump/status/1017">16m</a>
      </article>
    </div>
  </main>

  <script>
    window.__mockGraphqlLoaded = false;
    fetch("/i/api/graphql/HomeTimeline?variables=%7B%7D")
      .then((r) => r.json())
      .then((data) => {
        window.__mockGraphqlLoaded = Boolean(data && data.data);
      });
  </script>
</body>
</html>`;
}

function buildMockGraphQLPayload() {
  return {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              type: "TimelineAddEntries",
              entries: [
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "normal_human",
                                  name: "Normal Human",
                                },
                                legacy: {
                                  followers_count: 1200,
                                  friends_count: 300,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: true,
                                legacy: {
                                  screen_name: "verified_dev",
                                  name: "Verified Dev",
                                  followers_count: 120,
                                  friends_count: 40,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: true,
                                core: {
                                  screen_name: "verified_ratio_guy",
                                  name: "Verified Ratio Guy",
                                },
                                relationship_counts: {
                                  followers: 700,
                                  following: 1000,
                                },
                                verification: {
                                  verified: true,
                                  verified_type: "Blue",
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
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "ratio_bot",
                                  name: "Reply Bot",
                                },
                                legacy: {
                                  followers_count: 1400,
                                  friends_count: 2400,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                legacy: {
                                  screen_name: "tiny_unverified",
                                  name: "New Account",
                                  followers_count: 150,
                                  friends_count: 40,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "slop_writer",
                                  name: "Growth Writer",
                                },
                                legacy: {
                                  followers_count: 5000,
                                  friends_count: 400,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "slop_img_poster",
                                  name: "AI Visuals",
                                },
                                legacy: {
                                  followers_count: 2500,
                                  friends_count: 300,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "hiker_maya",
                                  name: "Maya",
                                },
                                legacy: {
                                  followers_count: 950,
                                  friends_count: 410,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "annoying_reply_guy",
                                  name: "Annoying Guy",
                                },
                                legacy: {
                                  followers_count: 1400,
                                  friends_count: 200,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: true,
                                core: {
                                  screen_name: "bio_hashtag_verified",
                                  name: "Crypto Founder",
                                },
                                profile_bio: {
                                  description: "Building #Web3 & #100x AI tools",
                                },
                                relationship_counts: {
                                  followers: 12000,
                                  following: 250,
                                },
                                verification: {
                                  verified: true,
                                  verified_type: "Blue",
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
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                legacy: {
                                  screen_name: "csharp_engineer",
                                  name: "CSharp Dev",
                                  description:
                                    "C# engineer, #1 coffee lover, docs at https://example.com/guide#crypto",
                                  followers_count: 1500,
                                  friends_count: 300,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "bot_ratio_acct",
                                  name: "Auto Replier",
                                },
                                legacy: {
                                  followers_count: 100,
                                  friends_count: 250,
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: true,
                                core: {
                                  screen_name: "Drac0logic",
                                  name: "Drac0logic",
                                },
                                relationship_counts: {
                                  followers: 8608,
                                  following: 6102,
                                },
                                verification: {
                                  verified: true,
                                  verified_type: "Blue",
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
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: true,
                                core: {
                                  screen_name: "trench_pump",
                                  name: "Trench Guerilla",
                                },
                                relationship_counts: {
                                  followers: 15000,
                                  following: 8000,
                                },
                                legacy: {
                                  description: "Daily launches https://t.co/pump123",
                                  entities: {
                                    description: {
                                      urls: [
                                        {
                                          url: "https://t.co/pump123",
                                          expanded_url:
                                            "https://pump.fun/profile/trenchguerilla",
                                          display_url: "pump.fun/profile/trench…",
                                        },
                                      ],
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
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                is_blue_verified: false,
                                core: {
                                  screen_name: "gym_mypump",
                                  name: "Gym Coach",
                                },
                                legacy: {
                                  followers_count: 1800,
                                  friends_count: 250,
                                  description: "Workouts at https://t.co/gym1",
                                  entities: {
                                    description: {
                                      urls: [
                                        {
                                          url: "https://t.co/gym1",
                                          expanded_url:
                                            "https://mypump.fun/workouts",
                                          display_url: "mypump.fun/workouts",
                                        },
                                      ],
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
              ],
            },
          ],
        },
      },
    },
  };
}

function buildMockTweetDetailPayload() {
  return {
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
                              rest_id: "5001",
                              is_blue_verified: true,
                              core: {
                                screen_name: "focal_verified",
                                name: "Focal Author",
                              },
                              relationship_counts: {
                                followers: 25000,
                                following: 400,
                              },
                              verification: {
                                verified: false,
                                verified_type: "Blue",
                              },
                              legacy: { default_profile: false },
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
                                      rest_id: "5002",
                                      is_blue_verified: false,
                                      core: {
                                        screen_name: "K_e_nt_a",
                                        name: "KENTA",
                                      },
                                      relationship_counts: {
                                        followers: 1500,
                                        following: 420,
                                      },
                                      verification: {
                                        verified: false,
                                        verified_type: "None",
                                      },
                                      legacy: { default_profile: false },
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
                                      rest_id: "5003",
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
                                      legacy: { default_profile: true },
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
                      item: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              __typename: "User",
                              core: {
                                screen_name: "split_legacy_reply",
                                name: "Split @inkonchain",
                              },
                              legacy: {
                                followers_count: 180,
                                friends_count: 120,
                                verified: false,
                              },
                              is_blue_verified: false,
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
}

function buildPartialHoverCardPayload() {
  return {
    data: {
      user: {
        result: {
          __typename: "User",
          core: {
            screen_name: "lAmiin00",
            name: "Cabal Degen",
          },
          legacy: {
            default_profile: true,
          },
        },
      },
    },
  };
}

async function verifyPopupControls(client, sid) {
  const evaluate = (expr) => client.evaluate(expr, sid);
  const fonts = await evaluate(`(async () => {
    await document.fonts.ready;
    return {
      loaded: Array.from(document.fonts, face => [face.family, face.status]),
      total: getComputedStyle(document.getElementById("statTotal")).fontFamily,
      body: getComputedStyle(document.body).fontFamily,
      label: getComputedStyle(document.getElementById("statusLabel")).fontFamily,
    };
  })()`);
  assert.match(fonts.total, /^geistMono,/);
  assert.match(fonts.body, /xVf, "X VF".*Geist/);
  assert.match(fonts.label, /^cursorDisplay, "CURSOR Display Medium"/);
  assert.ok(fonts.loaded.some(([name, status]) => name === "geistMono" && status === "loaded"));

  // Check the browser's selected glyph source as well as the declared stack.
  await client.send("DOM.enable", {}, sid);
  await client.send("CSS.enable", {}, sid);
  const { root } = await client.send("DOM.getDocument", {}, sid);
  const { nodeId } = await client.send("DOM.querySelector", {
    nodeId: root.nodeId, selector: "#statTotal",
  }, sid);
  const used = await client.send("CSS.getPlatformFontsForNode", { nodeId }, sid);
  assert.ok(used.fonts.some(f => f.isCustomFont && f.postScriptName === "GeistMono-Regular" && f.glyphCount));

  for (const width of [280, 360, 620, 800, 960]) {
    await client.send("Emulation.setDeviceMetricsOverride", {
      width, height: 760, deviceScaleFactor: 1, mobile: false,
    }, sid);
    const layout = await evaluate(`(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      document.getElementById("tabBlocklist").click();
      const blocklist = document.body.scrollWidth === innerWidth &&
        rect(".blocklist-controls").width === innerWidth && rect("#blockList").width === innerWidth &&
        rect("#blockList").bottom === innerHeight;
      document.getElementById("tabFilters").click();
      const icon = rect("#sidePanelBtn");
      return {
        blocklist,
        fluid: document.body.scrollWidth === innerWidth &&
          [".header", ".telemetry", ".tabs", ".rule-row", ".rule-list"]
            .every(s => rect(s).left === 0 && rect(s).right === innerWidth),
        fillsPanel: Math.abs(rect(".rule-row:last-child").bottom - innerHeight) < 1,
        corner: innerWidth - icon.right < 30 && icon.top < 20 &&
          icon.bottom < rect("#statusLabel").top &&
          document.querySelectorAll("header button, header input").length === 1,
      };
    })()`);
    assert.deepEqual(layout, { blocklist: true, fluid: true, fillsPanel: true, corner: true }, "Popup at " + width);
  }
  await client.send("Emulation.clearDeviceMetricsOverride", {}, sid);

  assert.equal(await evaluate(`document.querySelector("#tuningSection, #activeRulesSummary, footer, .segmented, .subtabs, #resetDefaultsBtn, #clearCacheBtn, #cacheCount") === null &&
    !/\\b(Peek|Hard|Reset|cached|Names)\\b/i.test(document.body.textContent) &&
    !document.body.textContent.includes("RULES") && document.querySelectorAll(".rule-row").length === 8 &&
    document.querySelectorAll(".disclosure[inert]").length === 9 &&
    document.getElementById("minFollowers").closest(".disclosure").offsetHeight === 0`), true);

  for (const open of [true, false]) {
    await evaluate('document.getElementById("statTotal").click()');
    await waitFor(() => evaluate(`(() => {
      const details = document.getElementById("statsDetails");
      return details.inert === ${!open} && (details.offsetHeight > 0) === ${open} &&
        document.querySelector(".telemetry-total-group").ariaExpanded === "${open}" &&
        details.querySelectorAll(".metric").length === 9;
    })()`), 3000);
  }

  const fields = await evaluate(`Array.from(document.querySelectorAll(".rule-row"), row => {
    const button = row.querySelector("button");
    const details = row.querySelector(".disclosure");
    button.click();
    if (details.inert || !details.querySelector("p").textContent || button.ariaExpanded !== "true") {
      throw Error("Failed to expand " + row.dataset.rule);
    }
    button.click();
    if (!details.inert || button.ariaExpanded !== "false") throw Error("Failed to collapse");
    return Array.from(details.querySelectorAll("input"), input => input.id);
  })`);
  assert.deepEqual(fields, [
    ["botRatioThreshold"], ["followFarmMinFollowing", "followFarmMaxRatio"],
    [], ["minFollowers"], [], ["blockedBioDomains"], ["symbolsThreshold"], ["imageSymbolsThreshold"],
  ]);

  for (const enabled of [false, true]) {
    const result = await evaluate(`(() => {
      document.querySelector('[data-rule="bot-ratio"] .toggle').click();
      document.querySelector(".status-control .slider").click();
      return [document.getElementById("hideBotRatio").checked,
        document.getElementById("detailsBotRatio").inert,
        document.querySelector('#masterEnabled[role="switch"]').checked,
        document.getElementById("statusLabel").textContent];
    })()`);
    assert.deepEqual(result, [enabled, true, enabled, enabled ? "ACTIVE" : "PAUSED"]);
    await waitFor(() => evaluate(`chrome.storage.local.get("settings").then(({settings}) =>
      settings.enabled === ${enabled} && settings.hideBotRatio === ${enabled})`), 3000);
  }
  console.log("[PASS] Local Geist Mono glyphs, responsive header, optional stats, independent switches and disclosures");
}

async function openPage(client, url) {
  const { targetId } = await client.send("Target.createTarget", { url });
  const { sessionId } = await client.send("Target.attachToTarget", { targetId, flatten: true });
  await client.send("Runtime.enable", {}, sessionId);
  return sessionId;
}

function readCounts(client, sid) {
  return client.evaluate(`["statTotal", "statBlocklist", "statRatio", "statLowFollowers"]
    .map(id => document.getElementById(id).textContent)`, sid);
}

async function verifyCumulativeStats(client, detailSid, popupSid, popupTargetId, mockUrl, extId) {
  assert.deepEqual(await readCounts(client, popupSid), ["13", "2", "3", "2"]);
  const secondSid = await openPage(client, mockUrl);
  await waitFor(() => client.evaluate(`
    document.querySelectorAll('[data-xs-hidden="placeholder"]').length === 11
  `, secondSid));

  // Each tab mounts an old ID, one shared ID, a distinct ID, and the same no-link post.
  // A quoted link precedes the author's timestamp to exercise permalink selection.
  await Promise.all([detailSid, secondSid].map((sid, tab) => client.evaluate(`(() => {
    for (const id of ["1003", "9007199254740992", "900719925474099${tab+3}", ""]) {
      const article = document.createElement("article");
      article.dataset.testid = "tweet";
      article.className = "remount";
      article.innerHTML = '<div data-testid="User-Name"><a href="/manual_blocked">@manual_blocked</a></div>' +
        '<div data-testid="tweetText">Same text</div>' +
        (id ? '<a href="/quoted/status/999">Quote</a><a href="/manual_blocked/status/' +
          id + '?s=20"><time>now</time></a>' : '<time datetime="2026-12-01T12:00:00Z">now</time>');
      document.getElementById("timeline").appendChild(article);
    }
  })()`, sid)));

  await waitFor(() => client.evaluate('document.getElementById("statTotal").textContent === "17"', popupSid));
  assert.deepEqual(await readCounts(client, popupSid), ["17", "6", "3", "2"]);
  await client.evaluate(`document.querySelectorAll(".remount").forEach(el => {
    const clone = el.cloneNode(true);
    clone.removeAttribute("data-xs-hidden");
    el.replaceWith(clone);
  })`, detailSid);
  await waitFor(() => client.evaluate(`document.querySelectorAll(".remount[data-xs-hidden]").length === 4`, detailSid));

  await client.send("Target.closeTarget", { targetId: popupTargetId });
  const reopened = await openPage(client, `chrome-extension://${extId}/popup.html`);
  await waitFor(() => client.evaluate('document.body?.dataset.xsReady === "true"', reopened));
  assert.deepEqual(await readCounts(client, reopened), ["17", "6", "3", "2"]);
  assert.equal(await client.evaluate(`chrome.action.getBadgeText({})`, reopened), "");
  const ids = await client.evaluate('chrome.storage.local.get("countedTweetIds").then(d => d.countedTweetIds)', reopened);
  assert.equal(ids.length, 17);
  assert.ok(ids.every(id => /^[a-f0-9]{64}$/.test(id)), "Stored deduplication keys must be hashes");
  assert.ok(!JSON.stringify(ids).includes("Same text"));
}

async function launchChromiumWithExtension(chromiumBin, extDir, userDataDir) {
  const proc = spawn(
    chromiumBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${userDataDir}`,
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  let stderrBuf = "";
  proc.stderr.on("data", (d) => {
    stderrBuf += d.toString();
  });

  const wsUrl = await waitFor(() => {
    const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    return m ? m[1] : null;
  }, 15000);

  const client = new CDPClient(wsUrl);
  await client.connect();

  // Find loaded extension ID from service worker target
  const extId = await waitFor(async () => {
    const { targetInfos } = await client.send("Target.getTargets");
    for (const t of targetInfos) {
      const m = (t.url || "").match(/^chrome-extension:\/\/([a-z]{32})\//);
      if (m) return m[1];
    }
    return null;
  }, 10000);

  return { proc, client, extId };
}

const closeBrowser = async (b) => {
  if (!b) return;
  b.client.close();
  if (b.proc.exitCode === null) {
    b.proc.kill("SIGTERM");
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { b.proc.kill("SIGKILL"); } catch (_) {}
        resolve();
      }, 3000);
      b.proc.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
};

async function run() {
  const chromiumBin = findChromiumBinary();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "attenshield-e2e-"));
  const prodProfileDir = path.join(tmpRoot, "profile-prod");
  const mockProfileDir = path.join(tmpRoot, "profile-mock");
  const mockExtDir = path.join(tmpRoot, "ext-mock");

  // Local mock HTTP server (strictly 127.0.0.1, NEVER x.com)
  const server = http.createServer((req, res) => {
    if (req.url && req.url.startsWith("/i/api/graphql/HomeTimeline")) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(buildMockGraphQLPayload()));
      return;
    }
    if (req.url && req.url.startsWith("/i/api/graphql/xyz/TweetDetail")) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(buildMockTweetDetailPayload()));
      return;
    }
    if (req.url && req.url.startsWith("/i/api/graphql/xyz/UserByScreenName")) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(buildPartialHoverCardPayload()));
      return;
    }
    if (req.url === "/mock-timeline.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(buildMockHtml());
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const mockUrl = `http://127.0.0.1:${port}/mock-timeline.html`;

  let prodBrowser = null;
  let mockBrowser = null;

  try {
    // --- PHASE 1: Verify unmodified production extension loads cleanly ---
    prodBrowser = await launchChromiumWithExtension(
      chromiumBin,
      PROD_EXT_DIR,
      prodProfileDir
    );
    const { targetId: prodPopupTarget } = await prodBrowser.client.send(
      "Target.createTarget",
      { url: `chrome-extension://${prodBrowser.extId}/popup.html` }
    );
    const { sessionId: prodPopupSid } = await prodBrowser.client.send(
      "Target.attachToTarget",
      { targetId: prodPopupTarget, flatten: true }
    );
    await prodBrowser.client.send("Runtime.enable", {}, prodPopupSid);

    const prodTitle = await waitFor(
      () =>
        prodBrowser.client.evaluate(
          `document.querySelector("h1") && document.querySelector("h1").textContent`,
          prodPopupSid
        ),
      5000
    );
    assert.equal(prodTitle, "Attenshield");
    assert.equal(
      prodBrowser.client.consoleErrors.length,
      0,
      `Production extension console errors: ${prodBrowser.client.consoleErrors.join("; ")}`
    );
    console.log(
      `[PASS] Unmodified production extension loaded cleanly (id=${prodBrowser.extId}, zero console errors)`
    );

    prodBrowser.client.close();
    prodBrowser.proc.kill("SIGTERM");
    prodBrowser = null;

    // --- PHASE 2: Full E2E mock-DOM + GraphQL fetch + popup persistence + quick-block ---
    copyDir(PROD_EXT_DIR, mockExtDir);
    const mockManifestPath = path.join(mockExtDir, "manifest.json");
    const mockManifest = JSON.parse(fs.readFileSync(mockManifestPath, "utf8"));
    for (const cs of mockManifest.content_scripts) {
      cs.matches.push("http://127.0.0.1/*");
    }
    fs.writeFileSync(mockManifestPath, JSON.stringify(mockManifest, null, 2));

    mockBrowser = await launchChromiumWithExtension(
      chromiumBin,
      mockExtDir,
      mockProfileDir
    );
    const { client, extId } = mockBrowser;

    // 2A. Open popup.html, add and search handles, edit threshold, reload & verify persistence
    const { targetId: popupTargetId } = await client.send("Target.createTarget", {
      url: `chrome-extension://${extId}/popup.html`,
    });
    const { sessionId: popupSid } = await client.send("Target.attachToTarget", {
      targetId: popupTargetId,
      flatten: true,
    });
    await client.send("Runtime.enable", {}, popupSid);
    await client.send("Page.enable", {}, popupSid);

    await waitFor(
      () => client.evaluate(`document.body && document.body.dataset.xsReady === "true"`, popupSid),
      5000
    );

    await waitFor(() => client.evaluate(`chrome.storage.local.get("blockedHandles").then(d => d.blockedHandles?.length === 827)`, popupSid), 5000);
    await waitFor(() => client.evaluate(`document.getElementById("blocklistTotalCount").textContent === "827"`, popupSid), 5000);
    assert.equal(await client.evaluate(`document.querySelectorAll(".chip").length`, popupSid), 100);
    const { targetId: sideTarget } = await client.send("Target.createTarget", { url: `chrome-extension://${extId}/popup.html?sidepanel=1` });
    const { sessionId: sideSid } = await client.send("Target.attachToTarget", { targetId: sideTarget, flatten: true });
    await client.send("Runtime.enable", {}, sideSid);
    await waitFor(() => client.evaluate(`document.body.dataset.xsReady === "true" && document.getElementById("blocklistTotalCount").textContent === "827"`, sideSid), 5000);
    assert.equal(await client.evaluate(`document.querySelectorAll(".chip").length`, sideSid), 100);
    await client.send("Target.closeTarget", { targetId: sideTarget });
    const defaultHandle = await client.evaluate(`chrome.storage.local.get("blockedHandles").then(d => d.blockedHandles[500])`, popupSid);
    await client.evaluate(`(() => { const search = document.getElementById("blockSearch"); search.value = ${JSON.stringify(defaultHandle)}; search.dispatchEvent(new Event("input")); document.querySelector(".chip-del[data-item=" + JSON.stringify(${JSON.stringify(defaultHandle)}) + "]").click(); })()`, popupSid);
    await waitFor(() => client.evaluate(`chrome.storage.local.get("blockedHandles").then(d => d.blockedHandles.length === 826 && !d.blockedHandles.includes(${JSON.stringify(defaultHandle)}))`, popupSid), 5000);
    await client.send("Page.reload", {}, popupSid);
    await waitFor(() => client.evaluate(`document.body.dataset.xsReady === "true" && document.getElementById("blocklistTotalCount").textContent === "826"`, popupSid), 5000);
    await client.evaluate(`chrome.storage.local.set({blockedHandles: []})`, popupSid);
    await waitFor(() => client.evaluate(`document.getElementById("blocklistTotalCount").textContent === "0"`, popupSid), 5000);
    console.log("[PASS] 827 defaults loaded, searchable, and removal persisted after reload");

    await verifyPopupControls(client, popupSid);
    await client.evaluate(`document.querySelector('[data-rule="low-followers"] button').click()`, popupSid);
    await waitFor(() => client.evaluate(
      `document.getElementById("detailsLowFollowers").offsetHeight >= document.getElementById("minFollowers").offsetHeight`,
      popupSid
    ), 3000);

    // Edit threshold to 450, then back to 400 after reload check
    await client.evaluate(
      `(() => {
        const inp = document.getElementById("minFollowers");
        inp.value = "450";
        inp.dispatchEvent(new Event("change", { bubbles: true }));

        document.getElementById("tabBlocklist").click();
        const blockInput = document.getElementById("blockInput");
        blockInput.value = "@Manual_Blocked, @temp, @TEMP";
        document.getElementById("addBlockBtn").click();
      })()`,
      popupSid
    );

    await waitFor(async () => {
      const saved = await client.evaluate(
        `new Promise(r => chrome.storage.local.get(["settings","blockedHandles"], r))`,
        popupSid
      );
      return (
        saved?.settings?.minFollowersUnverified === 450 &&
        saved?.blockedHandles?.includes("manual_blocked") &&
        saved?.blockedHandles?.includes("temp")
      );
    }, 5000);

    assert.deepEqual(await client.evaluate(`(() => {
      const search = document.getElementById("blockSearch");
      search.value = "@TEM";
      search.dispatchEvent(new Event("input"));
      const chips = Array.from(document.querySelectorAll(".chip-text"), chip => chip.textContent);
      document.querySelector(".chip-del").click();
      return chips;
    })()`, popupSid), ["@temp"]);
    await waitFor(() => client.evaluate(`
      document.querySelector(".empty-state")?.textContent === "No matching handles" &&
      chrome.storage.local.get("blockedHandles").then(({blockedHandles}) =>
        blockedHandles.length === 1 && blockedHandles[0] === "manual_blocked")
    `, popupSid), 3000);

    // Simulate an upgrade with obsolete keys still present in the profile.
    await client.evaluate(`(async () => {
      const { settings } = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({
        blockedNames: ["AI Alpha"],
        settings: { ...settings, hideMode: "placeholder" },
      });
    })()`, popupSid);

    // Reload popup and verify persistence
    await client.send("Page.reload", {}, popupSid);
    const persisted = await waitFor(
      () =>
        client.evaluate(
          `(() => {
            const minEl = document.getElementById("minFollowers");
            const countEl = document.getElementById("blocklistTotalCount");
            if (!minEl || !countEl) return null;
            if (minEl.value === "450" && countEl.textContent === "1" &&
                document.getElementById("hintLowReach").textContent === "< 450" &&
                document.getElementById("detailsLowFollowers").inert) {
              return { minFollowers: minEl.value, blocklistCount: countEl.textContent };
            }
            return null;
          })()`,
          popupSid
        ),
      5000
    );
    assert.deepEqual(persisted, { minFollowers: "450", blocklistCount: "1" });

    console.log("[PASS] Popup UI renders, edits settings/blocklist, and persists across reload");

    // 2B. Open local mock X timeline page (127.0.0.1)
    const { targetId: pageTargetId } = await client.send("Target.createTarget", {
      url: mockUrl,
    });
    const { sessionId: pageSid } = await client.send("Target.attachToTarget", {
      targetId: pageTargetId,
      flatten: true,
    });
    await client.send("Runtime.enable", {}, pageSid);

    // Wait for GraphQL interception + content script evaluation to hide all 10 target tweets
    const tweetStates = await waitFor(async () => {
      const states = await client.evaluate(
        `(() => {
          const ids = [
            "tweet-normal-human",
            "tweet-verified-low",
            "tweet-verified-bad-ratio",
            "tweet-blocked-handle",
            "tweet-legacy-match",
            "tweet-bot-ratio",
            "tweet-follow-farm",
            "tweet-bad-ratio",
            "tweet-low-followers",
            "tweet-bio-hashtag",
            "tweet-bio-safe",
            "tweet-bio-link",
            "tweet-bio-link-safe",
            "tweet-weird-symbols",
            "tweet-image-symbols",
            "tweet-normal-photo",
            "tweet-quickblock-target",
          ];
          const map = {};
          for (const id of ids) {
            const el = document.getElementById(id);
            map[id] = {
              hidden: el.getAttribute("data-xs-hidden"),
              reason: el.getAttribute("data-xs-reason"),
              hasQuickBlockBtn: Boolean(el.querySelector(".xs-block-btn")),
            };
          }
          return map;
        })()`,
        pageSid
      );
      if (
        states["tweet-bot-ratio"].hidden === "placeholder" &&
        states["tweet-follow-farm"].hidden === "placeholder" &&
        states["tweet-bad-ratio"].hidden === "placeholder" &&
        states["tweet-verified-bad-ratio"].hidden === "placeholder" &&
        states["tweet-bio-hashtag"].hidden === "placeholder" &&
        states["tweet-bio-link"].hidden === "placeholder" &&
        states["tweet-low-followers"].hidden === "placeholder" &&
        states["tweet-quickblock-target"].hasQuickBlockBtn
      ) {
        return states;
      }
      return null;
    }, 8000);

    // Assert visible tweets remain untouched (verified low followers with healthy ratio & C#/#1/URL-fragment bio stay visible)
    assert.equal(tweetStates["tweet-normal-human"].hidden, null);
    assert.equal(tweetStates["tweet-verified-low"].hidden, null);
    assert.equal(tweetStates["tweet-bio-safe"].hidden, null);
    assert.equal(tweetStates["tweet-bio-link-safe"].hidden, null);
    assert.equal(tweetStates["tweet-normal-photo"].hidden, null);
    assert.equal(tweetStates["tweet-quickblock-target"].hidden, null);

    // Assert every filter rule hid its exact target tweet with exact reason
    assert.equal(tweetStates["tweet-bot-ratio"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-bot-ratio"].reason, "bot_ratio");
    assert.equal(tweetStates["tweet-follow-farm"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-follow-farm"].reason, "follow_farm");
    assert.equal(tweetStates["tweet-verified-bad-ratio"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-verified-bad-ratio"].reason, "ratio");
    assert.equal(tweetStates["tweet-bio-hashtag"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-bio-hashtag"].reason, "bio_hashtag");
    assert.equal(tweetStates["tweet-bio-link"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-bio-link"].reason, "bio_link");
    assert.equal(tweetStates["tweet-blocked-handle"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-blocked-handle"].reason, "blocklist");
    assert.equal(tweetStates["tweet-legacy-match"].hidden, null);
    assert.equal(tweetStates["tweet-legacy-match"].reason, null);
    assert.equal(tweetStates["tweet-bad-ratio"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-bad-ratio"].reason, "ratio");
    assert.equal(tweetStates["tweet-low-followers"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-low-followers"].reason, "low_followers");
    assert.equal(tweetStates["tweet-weird-symbols"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-weird-symbols"].reason, "weird_symbols");
    assert.equal(tweetStates["tweet-image-symbols"].hidden, "placeholder");
    assert.equal(tweetStates["tweet-image-symbols"].reason, "image_symbols");

    console.log(
      "[PASS] MAIN-world GraphQL interceptor + content script hid all 10 target tweets (including Bio Links pump.fun, Bot Ratio, Follow Farm @Drac0logic, verified Bad Ratio & Bio Tags) and preserved all 7 clean/exempt tweets"
    );

    // 2C. Click quick-block button on tweet-quickblock-target
    await client.evaluate(
      `document.querySelector("#tweet-quickblock-target .xs-block-btn").click()`,
      pageSid
    );

    await waitFor(async () => {
      const st = await client.evaluate(
        `(() => {
          const el = document.getElementById("tweet-quickblock-target");
          return { hidden: el.getAttribute("data-xs-hidden"), reason: el.getAttribute("data-xs-reason") };
        })()`,
        pageSid
      );
      return st.hidden === "placeholder" && st.reason === "blocklist";
    }, 5000);

    const storageAfterQuickBlock = await waitFor(async () => {
      const d = await client.evaluate(
        `new Promise(r => chrome.storage.local.get(["blockedHandles", "cumulativeStats", "userCache"], r))`,
        popupSid
      );
      if (
        d?.blockedHandles?.includes("annoying_reply_guy") &&
        d?.cumulativeStats?.total === 11
      ) {
        return d;
      }
      return null;
    }, 5000);

    assert.equal(storageAfterQuickBlock.cumulativeStats.total, 11);
    assert.deepEqual(storageAfterQuickBlock.cumulativeStats.reasons, {
      blocklist: 2,
      bot_ratio: 1,
      follow_farm: 1,
      ratio: 2,
      low_followers: 1,
      bio_hashtag: 1,
      bio_link: 1,
      weird_symbols: 1,
      image_symbols: 1,
    });
    assert.equal(storageAfterQuickBlock.userCache, undefined);
    console.log(
      "[PASS] Quick-block button hid @annoying_reply_guy immediately, persisted to chrome.storage.local, and updated live stats breakdown (11 hidden)"
    );

    // Each filtered tweet occupies a compact, visible stub and can be peeked.
    assert.equal(await client.evaluate(`(() => {
      const hidden = [...document.querySelectorAll('[data-xs-hidden="placeholder"]')];
      return hidden.length === 11 && hidden.every(el =>
        el.getBoundingClientRect().height > 0 &&
        el.querySelector(":scope > .xs-placeholder-bar .xs-peek-btn") &&
        getComputedStyle(el.querySelector('[data-testid="tweetText"]')).display === "none"
      );
    })()`, pageSid), true);
    assert.equal(await client.evaluate(`(() => {
      const bar = document.querySelector("#tweet-blocked-handle .xs-placeholder-bar");
      return !!bar.querySelector(".xs-placeholder-icon svg") &&
        bar.querySelector(".xs-reason-badge").textContent === "Blocklist" &&
        !/attenshield|tweet hidden/i.test(bar.textContent);
    })()`, pageSid), true);
    assert.equal(await client.evaluate('!!document.querySelector("#tweet-normal-human .xs-whitelist-btn, #tweet-blocked-handle .xs-whitelist-btn")', pageSid), false);
    await client.evaluate('document.querySelector("#tweet-blocked-handle .xs-peek-btn").click()', pageSid);
    const cleanPeek = `(() => {
      const el = document.getElementById("tweet-blocked-handle");
      const normal = document.getElementById("tweet-normal-human");
      const style = getComputedStyle(el);
      const normalStyle = getComputedStyle(normal);
      return !!el.querySelector(".xs-whitelist-btn") && !normal.querySelector(".xs-whitelist-btn") && !el.hasAttribute("data-xs-hidden") && !el.hasAttribute("data-xs-reason") &&
        !el.querySelector(".xs-placeholder-bar, .xs-placeholder-icon, .xs-reason-badge, .xs-peek-btn, .xs-block-btn") &&
        getComputedStyle(el.querySelector('[data-testid="tweetText"]')).display !== "none" &&
        ["display", "padding", "borderWidth", "minHeight"].every(prop => style[prop] === normalStyle[prop]);
    })()`;
    assert.equal(await client.evaluate(cleanPeek, pageSid), true);
    await client.evaluate(`(() => {
      const marker = document.createElement("span");
      document.getElementById("tweet-blocked-handle").appendChild(marker);
      marker.remove();
    })()`, pageSid);
    await client.evaluate('new Promise(resolve => setTimeout(resolve, 250))', pageSid);
    assert.equal(await client.evaluate(cleanPeek, pageSid), true);
    await client.evaluate('document.querySelector("#tweet-bad-ratio .xs-peek-btn").click()', pageSid);
    const cleanRatioPeek = cleanPeek.replaceAll("tweet-blocked-handle", "tweet-bad-ratio");
    assert.equal(await client.evaluate(cleanRatioPeek, pageSid), true);
    await client.evaluate('document.getElementById("tweet-bad-ratio").appendChild(document.createElement("span"))', pageSid);
    await client.evaluate('new Promise(resolve => setTimeout(resolve, 250))', pageSid);
    assert.equal(await client.evaluate(cleanRatioPeek, pageSid), true);
    assert.equal(await client.evaluate('document.getElementById("statTotal").textContent', popupSid), "11");

    // Verify popup live stats DOM reflects 11 hidden, Bot/Farm === 1, and distinct Bio Tags and Bio Links counts
    const popupStats = await waitFor(async () => {
      const val = await client.evaluate(
        `({
          total: document.getElementById("statTotal").textContent,
          bot: document.getElementById("statBotRatio").textContent,
          farm: document.getElementById("statFollowFarm").textContent,
          tags: document.getElementById("statBioHashtag").textContent,
          links: document.getElementById("statBioLinks").textContent,
        })`,
        popupSid
      );
      return val.total === "11" && val.bot === "1" && val.farm === "1" && val.tags === "1" && val.links === "1"
        ? val
        : null;
    }, 5000);
    assert.deepEqual(popupStats, { total: "11", bot: "1", farm: "1", tags: "1", links: "1" });

    // Toggle Bio Tags OFF -> @bio_hashtag_verified becomes visible and Bio Links stays at 1
    await client.evaluate(
      `(() => {
        const cb = document.getElementById("hideBioHashtag");
        cb.checked = false;
        cb.dispatchEvent(new Event("change", { bubbles: true }));
      })()`,
      popupSid
    );
    await waitFor(
      () =>
        client.evaluate(
          `document.getElementById("tweet-bio-hashtag").getAttribute("data-xs-hidden") === null`,
          pageSid
        ),
      5000
    );
    assert.equal(await client.evaluate('document.getElementById("statBioHashtag").textContent', popupSid), "1");

    // Toggle Bio Links OFF -> @trench_pump becomes visible and past totals remain unchanged
    await client.evaluate(
      `(() => {
        const cb = document.getElementById("hideBioLinks");
        cb.checked = false;
        cb.dispatchEvent(new Event("change", { bubbles: true }));
      })()`,
      popupSid
    );
    await waitFor(
      () =>
        client.evaluate(
          `document.getElementById("tweet-bio-link").getAttribute("data-xs-hidden") === null`,
          pageSid
        ),
      5000
    );
    assert.equal(await client.evaluate('document.getElementById("statBioLinks").textContent', popupSid), "1");

    // Toggle Bio Tags & Bio Links back ON -> both hidden again
    await client.evaluate(
      `(() => {
        const cb1 = document.getElementById("hideBioHashtag");
        cb1.checked = true;
        cb1.dispatchEvent(new Event("change", { bubbles: true }));
        const cb2 = document.getElementById("hideBioLinks");
        cb2.checked = true;
        cb2.dispatchEvent(new Event("change", { bubbles: true }));
      })()`,
      popupSid
    );
    await waitFor(
      () =>
        client.evaluate(
          `document.getElementById("tweet-bio-hashtag").getAttribute("data-xs-hidden") === "placeholder" && document.getElementById("tweet-bio-link").getAttribute("data-xs-hidden") === "placeholder"`,
          pageSid
        ),
      5000
    );

    assert.equal(
      client.consoleErrors.length,
      0,
      `Console errors detected: ${client.consoleErrors.join("; ")}`
    );
    console.log(
      "[PASS] Placeholder rendering, Peek, live filter switching and popup live stats verified with zero console errors"
    );

    // Restore the threshold and verify that saving drops obsolete settings.
    await client.evaluate(`(() => {
      const inp = document.getElementById("minFollowers");
      inp.value = "400";
      inp.dispatchEvent(new Event("change", { bubbles: true }));
    })()`, popupSid);
    await waitFor(() => client.evaluate(`chrome.storage.local.get("settings").then(({settings}) =>
      settings.minFollowersUnverified === 400 && !("hideMode" in settings))`, popupSid), 3000);

    // Pause reveals the timeline, resume hides it, and reload remounts all prior IDs.
    for (const enabled of [false, true]) {
      await client.evaluate('document.querySelector(".status-control .slider").click()', popupSid);
      await waitFor(() => client.evaluate(`
        document.querySelectorAll('[data-xs-hidden="placeholder"]').length === ${enabled ? 11 : 0}
      `, pageSid), 5000);
      assert.equal(await client.evaluate('document.getElementById("statTotal").textContent', popupSid), "11");
      assert.equal(await client.evaluate('document.querySelectorAll(".xs-placeholder-bar").length', pageSid), enabled ? 11 : 0);
    }
    await client.send("Page.reload", {}, pageSid);
    await waitFor(() => client.evaluate(`
      performance.getEntriesByType("navigation")[0].type === "reload" &&
      document.querySelectorAll('[data-xs-hidden="placeholder"]').length === 11
    `, pageSid), 5000);
    assert.equal(await client.evaluate('document.getElementById("statTotal").textContent', popupSid), "11");

    // Simulate SPA navigation to a TweetDetail page with Ethos-like links/badges and replies
    await client.evaluate(
      `(() => {
        history.pushState({}, "", "/focal_verified/status/999001");
        const main = document.getElementById("timeline");
        main.innerHTML = \`
          <div data-testid="cellInnerDiv" id="td-focal">
            <article data-testid="tweet" id="tweet-td-focal" data-tweet-id="999001">
              <div data-testid="Tweet-User-Avatar">
                <a href="/focal_verified">avatar</a>
                <a href="https://app.ethos.network/profile/x/focal_verified" class="ethos-badge">1850 ≡</a>
              </div>
              <div data-testid="User-Name">
                <a href="/focal_verified"><span>Focal Author</span></a>
                <svg data-testid="icon-verified" width="16" height="16"></svg>
                <a href="/focal_verified"><span>@focal_verified</span></a>
              </div>
              <div data-testid="tweetText">Main focal tweet about inkchain.</div>
              <a href="/focal_verified/status/999001">2h</a>
            </article>
          </div>

          <div data-testid="cellInnerDiv" id="td-reply-kenta">
            <article data-testid="tweet" id="tweet-td-kenta" data-tweet-id="999002">
              <div data-testid="Tweet-User-Avatar">
                <a href="/K_e_nt_a">avatar</a>
                <a href="https://app.ethos.network/profile/x/K_e_nt_a" class="ethos-badge">1400 ≡</a>
              </div>
              <div data-testid="User-Name">
                <a href="https://app.ethos.network/profile/x/K_e_nt_a" class="ethos-inline">1400 ≡</a>
                <a href="/K_e_nt_a"><span>KENTA</span></a>
                <a href="/K_e_nt_a"><span>@K_e_nt_a</span></a>
                <span>·</span>
                <a href="/K_e_nt_a/status/999002"><time>1h</time></a>
                <svg data-testid="grok-icon" width="14" height="14"></svg>
              </div>
              <div data-testid="tweetText">$ANITA mascot of inkchain</div>
            </article>
          </div>

          <div data-testid="cellInnerDiv" id="td-reply-lamiin">
            <article data-testid="tweet" id="tweet-td-lamiin" data-tweet-id="999003">
              <div data-testid="Tweet-User-Avatar">
                <a href="/lAmiin00">avatar</a>
                <a href="https://app.ethos.network/profile/x/lAmiin00" class="ethos-badge">1200 ≡</a>
              </div>
              <div data-testid="User-Name">
                <a href="https://app.ethos.network/profile/x/lAmiin00" class="ethos-inline">1200 ≡</a>
                <a href="/lAmiin00"><span>Cabal Degen</span></a>
                <a href="/lAmiin00"><span>@lAmiin00</span></a>
                <span>·</span>
                <a href="/lAmiin00/status/999003"><time>1h</time></a>
                <svg data-testid="non-verified-grey-icon" width="14" height="14"></svg>
              </div>
              <div data-testid="tweetText">lfg $ANITA</div>
            </article>
          </div>

          <div data-testid="cellInnerDiv" id="td-reply-split">
            <article data-testid="tweet" id="tweet-td-split" data-tweet-id="999004">
              <div data-testid="User-Name">
                <a href="/split_legacy_reply"><span>Split @inkonchain</span></a>
                <a href="/split_legacy_reply"><span>@split_legacy_reply</span></a>
                <span>·</span>
                <a href="/split_legacy_reply/status/999004"><time>45m</time></a>
              </div>
              <div data-testid="tweetText">gm everyone</div>
            </article>
          </div>
        \`;
        return fetch("/i/api/graphql/xyz/TweetDetail?variables=%7B%7D").then(r => r.json());
      })()`,
      pageSid
    );

    const tdStates = await waitFor(async () => {
      const s = await client.evaluate(
        `(() => {
          const ids = ["tweet-td-focal", "tweet-td-kenta", "tweet-td-lamiin", "tweet-td-split"];
          const out = {};
          for (const id of ids) {
            const el = document.getElementById(id);
            out[id] = {
              hidden: el.getAttribute("data-xs-hidden"),
              reason: el.getAttribute("data-xs-reason"),
              handle: el.getAttribute("data-attenshield-handle"),
              profile: el.getAttribute("data-attenshield-profile"),
              decision: el.getAttribute("data-attenshield-decision"),
            };
          }
          return out;
        })()`,
        pageSid
      );
      if (
        s["tweet-td-lamiin"].hidden === "placeholder" &&
        s["tweet-td-split"].hidden === "placeholder"
      ) {
        return s;
      }
      return null;
    }, 8000);

    // Focal tweet & healthy reply stay visible
    assert.equal(tdStates["tweet-td-focal"].hidden, null);
    assert.equal(tdStates["tweet-td-focal"].handle, "focal_verified");
    assert.equal(tdStates["tweet-td-focal"].decision, "allow");

    assert.equal(tdStates["tweet-td-kenta"].hidden, null);
    assert.equal(tdStates["tweet-td-kenta"].handle, "k_e_nt_a");
    assert.equal(
      tdStates["tweet-td-kenta"].profile,
      "flw=1500;ing=420;ver=false;domVer=false"
    );
    assert.equal(tdStates["tweet-td-kenta"].decision, "allow");

    // @lAmiin00 (unverified, 914 following > 558 followers, Ethos badges present) MUST be hidden as ratio
    assert.equal(tdStates["tweet-td-lamiin"].hidden, "placeholder");
    assert.equal(tdStates["tweet-td-lamiin"].reason, "ratio");
    assert.equal(tdStates["tweet-td-lamiin"].handle, "lamiin00");
    assert.equal(
      tdStates["tweet-td-lamiin"].profile,
      "flw=558;ing=914;ver=false;domVer=false"
    );
    assert.equal(tdStates["tweet-td-lamiin"].decision, "hide:ratio");

    // Display name containing "@inkonchain" must still resolve real handle @split_legacy_reply and hide for low_followers
    assert.equal(tdStates["tweet-td-split"].hidden, "placeholder");
    assert.equal(tdStates["tweet-td-split"].reason, "low_followers");
    assert.equal(tdStates["tweet-td-split"].handle, "split_legacy_reply");
    assert.equal(
      tdStates["tweet-td-split"].profile,
      "flw=180;ing=120;ver=false;domVer=false"
    );
    assert.equal(tdStates["tweet-td-split"].decision, "hide:low_followers");

    // Fire a subsequent partial UserByScreenName XHR without counts -> MUST NOT clobber @lAmiin00 counts or unhide it
    await client.evaluate(
      `new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", "/i/api/graphql/xyz/UserByScreenName?variables=%7B%7D");
        xhr.onload = () => resolve(xhr.status);
        xhr.onerror = reject;
        xhr.send();
      })`,
      pageSid
    );

    // Give content script time to process the partial update and verify two new IDs add to the 11 from the timeline
    const tdPopupTotal = await waitFor(async () => {
      const val = await client.evaluate(
        `document.getElementById("statTotal").textContent`,
        popupSid
      );
      return val === "13" ? val : null;
    }, 5000);
    assert.equal(tdPopupTotal, "13");

    const lamiinAfterPartial = await client.evaluate(
      `(() => {
        const el = document.getElementById("tweet-td-lamiin");
        return {
          hidden: el.getAttribute("data-xs-hidden"),
          profile: el.getAttribute("data-attenshield-profile"),
          decision: el.getAttribute("data-attenshield-decision"),
        };
      })()`,
      pageSid
    );
    assert.equal(lamiinAfterPartial.hidden, "placeholder");
    assert.equal(
      lamiinAfterPartial.profile,
      "flw=558;ing=914;ver=false;domVer=false"
    );
    assert.equal(lamiinAfterPartial.decision, "hide:ratio");

    assert.equal(
      client.consoleErrors.length,
      0,
      `Console errors detected: ${client.consoleErrors.join("; ")}`
    );
    console.log(
      "[PASS] TweetDetail SPA navigation + 2026 relationship_counts + Ethos DOM badges + partial XHR clobber protection + DevTools debug attributes verified"
    );
    await verifyCumulativeStats(client, pageSid, popupSid, popupTargetId, mockUrl, extId);
    assert.deepEqual(client.consoleErrors, []);
    await closeBrowser(mockBrowser);
    mockBrowser = await launchChromiumWithExtension(chromiumBin, mockExtDir, mockProfileDir);
    const restarted = mockBrowser.client;
    const panel = await openPage(restarted, `chrome-extension://${mockBrowser.extId}/popup.html?sidepanel=1`);
    await waitFor(() => restarted.evaluate('document.body?.dataset.xsReady === "true"', panel));
    assert.deepEqual(await readCounts(restarted, panel), ["17", "6", "3", "2"]);
    const previousIds = await restarted.evaluate(
      'chrome.storage.local.get("countedTweetIds").then(d => d.countedTweetIds)', panel
    );
    assert.equal(previousIds.length, 17);
    const timeline = await openPage(restarted, mockUrl);
    await waitFor(() => restarted.evaluate(`
      document.querySelectorAll('[data-xs-hidden="placeholder"]').length === 11
    `, timeline));
    assert.deepEqual(await readCounts(restarted, panel), ["17", "6", "3", "2"]);
    await restarted.evaluate(`(async () => {
      const {settings} = await chrome.storage.local.get("settings");
      await chrome.storage.local.set({settings: {...settings, hideBotRatio: false,
        hideFollowFarm: false, hideUnverifiedFollowingGtFollowers: false,
        hideUnverifiedLowFollowers: false, hideBioHashtag: true,
        hideWeirdSymbols: false, hideImageWithSymbols: false}});
    })()`, panel);
    await restarted.evaluate(`(() => {
      const cases = [[999,10,"pump.fun"], [1000,500,"pump.fun"],
        [1000,501,"pump.fun"], [50000,30000,"pump.fun"],
        [50000,1000,"pump.fun"], [5000,0,"pump.fun"],
        [10,100,"example.com"], [null,100,"pump.fun"], [999,null,"pump.fun"]];
      const main = document.getElementById("timeline");
      main.innerHTML = cases.map((_, i) =>
        '<div data-testid="cellInnerDiv"><article data-testid="tweet" id="gate-' + i + '">' +
        '<div data-testid="User-Name"><a href="/gate' + i + '">@gate' + i + '</a></div>' +
        '<div data-testid="tweetText">normal post</div><a href="/gate' + i + '/status/' + (200001+i) + '">time</a>' +
        '</article></div>').join("");
      window.postMessage({source: "attenshield-interceptor", type: "ATTENSHIELD_USERS",
        users: cases.map(([followersCount, followingCount, domain], i) => ({
          handle: 'gate' + i, followersCount, followingCount,
          bio: i === 0 ? '#crypto' : '', bioUrls: ['https://' + domain]
        }))}, "*");
    })()`, timeline);
    await waitFor(() => restarted.evaluate(`document.querySelector('#gate-8').getAttribute('data-attenshield-profile')?.includes('flw=999')`, timeline));
    assert.deepEqual(await restarted.evaluate(`Array.from({length: 9}, (_, i) =>
      document.querySelector('#gate-' + i).getAttribute('data-xs-reason'))`, timeline),
      ["bio_hashtag", null, "bio_link", "bio_link", null, null, null, null, null]);
    assert.deepEqual(await restarted.evaluate(`Array.from(document.querySelectorAll('#gate-0 .xs-reason-badge'), el => el.textContent)`, timeline), ["Bio tags", "Bio link"]);
    assert.equal(await restarted.evaluate(`!!document.querySelector('#gate-0 .xs-placeholder-icon svg')`, timeline), true);
    console.log("[PASS] Bio link follower boundaries, missing metadata and multiple filter badges");
    await restarted.evaluate(`(() => {
      const copy = document.querySelector("#gate-0").cloneNode(true);
      copy.id = "gate-copy";
      copy.dataset.tweetId = "300001";
      document.getElementById("timeline").appendChild(copy);
    })()`, timeline);
    await waitFor(() => restarted.evaluate('!!document.querySelector("#gate-copy .xs-peek-btn")', timeline));
    await restarted.evaluate('document.querySelector("#gate-0 .xs-peek-btn").click()', timeline);
    assert.equal(await restarted.evaluate('!!document.querySelector("#gate-0 .xs-whitelist-btn")', timeline), true);
    await restarted.evaluate('document.querySelector("#gate-0 .xs-whitelist-btn").click()', timeline);
    await waitFor(() => restarted.evaluate('!document.querySelector("#gate-copy").hasAttribute("data-xs-hidden") && !document.querySelector("#gate-0 .xs-whitelist-btn")', timeline));
    await waitFor(() => restarted.evaluate('chrome.storage.local.get("whitelistedHandles").then(d => d.whitelistedHandles.includes("gate0"))', panel));
    await restarted.evaluate('document.getElementById("tabWhitelist").click()', panel);
    assert.equal(await restarted.evaluate('document.getElementById("whitelistList").textContent.includes("@gate0")', panel), true);
    await restarted.evaluate('document.querySelector("#whitelistList [data-item=gate0]").click()', panel);
    await waitFor(() => restarted.evaluate('document.querySelector("#gate-0").getAttribute("data-xs-hidden") === "placeholder"', timeline));
    await restarted.evaluate('document.getElementById("whitelistInput").value = "@Gate0"; document.getElementById("addWhitelistBtn").click()', panel);
    await waitFor(() => restarted.evaluate('!document.querySelector("#gate-copy").hasAttribute("data-xs-hidden")', timeline));
    await restarted.evaluate('document.getElementById("tabBlocklist").click(); document.getElementById("blockInput").value = "@gate0"; document.getElementById("addBlockBtn").click()', panel);
    await waitFor(() => restarted.evaluate('chrome.storage.local.get(["blockedHandles", "whitelistedHandles"]).then(d => d.blockedHandles.includes("gate0") && !d.whitelistedHandles.includes("gate0"))', panel));
    await restarted.evaluate('document.getElementById("tabWhitelist").click(); document.getElementById("whitelistInput").value = "@gate0"; document.getElementById("addWhitelistBtn").click()', panel);
    await waitFor(() => restarted.evaluate('chrome.storage.local.get(["blockedHandles", "whitelistedHandles"]).then(d => !d.blockedHandles.includes("gate0") && d.whitelistedHandles.includes("gate0"))', panel));
    assert.deepEqual(restarted.consoleErrors, []);
    console.log("[PASS] Cumulative totals, first reasons, remounts, concurrent tabs, popup reopen and browser restart");
  } finally {
    await closeBrowser(prodBrowser);
    await closeBrowser(mockBrowser);
    server.close();
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (_) {}
  }
}

run().catch((err) => {
  console.error("[FAIL]", err);
  process.exit(1);
});
