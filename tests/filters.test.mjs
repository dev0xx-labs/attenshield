import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DEFAULT_SETTINGS, FILTER_REASONS } = require("../extension/lib/defaults.js");
const {
  evaluateTweet,
  analyzeSymbols,
  findBioHashtag,
  findBlockedBioDomain,
} = require("../extension/lib/filters.js");

function makeConfig(overrides = {}) {
  return {
    settings: { ...DEFAULT_SETTINGS, ...(overrides.settings || {}) },
    blockedHandles: overrides.blockedHandles || [],
  };
}

test("manual handle blocklist matches author, retweeter, and quoted author (case-insensitive, @-stripped)", () => {
  const cfg = makeConfig({
    blockedHandles: ["@SpamBot_99", "  GrifterAccount  "],
  });

  const direct = evaluateTweet(
    { authorHandle: "spambot_99", text: "Totally normal text" },
    cfg
  );
  assert.equal(direct.hide, true);
  assert.equal(direct.reason, FILTER_REASONS.BLOCKLIST);

  const retweet = evaluateTweet(
    {
      authorHandle: "good_author",
      retweeterHandle: "GRIFTERACCOUNT",
      text: "Good tweet",
    },
    cfg
  );
  assert.equal(retweet.hide, true);
  assert.equal(retweet.reason, FILTER_REASONS.BLOCKLIST);

  const quote = evaluateTweet(
    {
      authorHandle: "good_author",
      quotedHandles: ["SpamBot_99"],
      text: "Look at this",
    },
    cfg
  );
  assert.equal(quote.hide, true);
  assert.equal(quote.reason, FILTER_REASONS.BLOCKLIST);

  const allowed = evaluateTweet(
    { authorHandle: "normal_user", text: "Hello world" },
    cfg
  );
  assert.equal(allowed.hide, false);
});

test("only exact handles trigger manual blocks, even with legacy settings", () => {
  const config = {
    ...makeConfig({ blockedHandles: ["alpha"] }),
    blockedNames: ["alpha"],
    nameList: ["alpha"],
  };
  const tweet = {
    authorHandle: "alpha_2",
    quotedHandles: ["real_alpha"],
    authorName: "Alpha",
    profile: { name: "Alpha" },
    quotedNames: ["alpha"],
    text: "Hello @alpha",
  };
  assert.equal(evaluateTweet(tweet, config).hide, false);
  assert.equal(evaluateTweet({ ...tweet, authorHandle: "@ALPHA" }, config).reason, FILTER_REASONS.BLOCKLIST);
});

test("following > followers rule (Bad Ratio) hides ANY account with 0.5 <= ratio < 1.0", () => {
  const cfg = makeConfig();

  const badRatioUnverified = evaluateTweet(
    {
      authorHandle: "replyguy",
      text: "Great point!",
      domVerified: false,
      profile: { followersCount: 600, followingCount: 900, isVerified: false },
    },
    cfg
  );
  assert.equal(badRatioUnverified.hide, true);
  assert.equal(badRatioUnverified.reason, FILTER_REASONS.RATIO);

  const goodRatio = evaluateTweet(
    {
      authorHandle: "normalperson",
      text: "Just reading docs",
      domVerified: false,
      profile: { followersCount: 900, followingCount: 400, isVerified: false },
    },
    cfg
  );
  assert.equal(goodRatio.hide, false);

  const verifiedBadRatioByGraphQL = evaluateTweet(
    {
      authorHandle: "verified_ratio",
      text: "Hello",
      domVerified: false,
      profile: { followersCount: 700, followingCount: 1000, isVerified: true },
    },
    cfg
  );
  assert.equal(verifiedBadRatioByGraphQL.hide, true);
  assert.equal(verifiedBadRatioByGraphQL.reason, FILTER_REASONS.RATIO);

  const verifiedBadRatioByDom = evaluateTweet(
    {
      authorHandle: "verified_dom",
      text: "Hello",
      domVerified: true,
      profile: { followersCount: 600, followingCount: 900, isVerified: true },
    },
    cfg
  );
  assert.equal(verifiedBadRatioByDom.hide, true);
  assert.equal(verifiedBadRatioByDom.reason, FILTER_REASONS.RATIO);

  const verifiedGoodRatio = evaluateTweet(
    {
      authorHandle: "verified_healthy",
      text: "Hello",
      domVerified: true,
      profile: { followersCount: 900, followingCount: 200, isVerified: true },
    },
    cfg
  );
  assert.equal(verifiedGoodRatio.hide, false);

  // Disabling Bad Ratio preserves accounts with 0.5 <= ratio < 1.0 (not Bot Ratio or Follow Farm)
  const disabledCfg = makeConfig({
    settings: { hideUnverifiedFollowingGtFollowers: false },
  });
  assert.equal(
    evaluateTweet(
      {
        authorHandle: "verified_ratio",
        text: "Hello",
        domVerified: true,
        profile: { followersCount: 700, followingCount: 1000, isVerified: true },
      },
      disabledCfg
    ).hide,
    false
  );

  // Unknown counts must never false-positive
  const unknownCounts = evaluateTweet(
    { authorHandle: "unloaded", text: "Hello", domVerified: false, profile: null },
    cfg
  );
  assert.equal(unknownCounts.hide, false);
});

test("Bot Ratio rule hides verified & unverified accounts below threshold before Bad Ratio, guards following === 0", () => {
  const cfg = makeConfig();

  // 100 followers / 250 following = 0.40 < 0.5 -> Bot Ratio (not Bad Ratio)
  const botUnverified = evaluateTweet(
    {
      authorHandle: "bot_ratio_acct",
      text: "Nice post!",
      domVerified: false,
      profile: { followersCount: 100, followingCount: 250, isVerified: false },
    },
    cfg
  );
  assert.equal(botUnverified.hide, true);
  assert.equal(botUnverified.reason, FILTER_REASONS.BOT_RATIO);

  // Verified severe bot ratio -> still hidden as Bot Ratio
  const botVerified = evaluateTweet(
    {
      authorHandle: "verified_bot_ratio",
      text: "Agreed!",
      domVerified: true,
      profile: { followersCount: 400, followingCount: 1500, isVerified: true },
    },
    cfg
  );
  assert.equal(botVerified.hide, true);
  assert.equal(botVerified.reason, FILTER_REASONS.BOT_RATIO);

  // Boundary: exact 0.50 (500 / 1000) is NOT Bot Ratio (falls through to Bad Ratio)
  const exactHalf = evaluateTweet(
    {
      authorHandle: "half_ratio",
      text: "Hello",
      domVerified: true,
      profile: { followersCount: 500, followingCount: 1000, isVerified: true },
    },
    cfg
  );
  assert.equal(exactHalf.hide, true);
  assert.equal(exactHalf.reason, FILTER_REASONS.RATIO);

  // following === 0 MUST NEVER trigger Bot Ratio
  const zeroFollowing = evaluateTweet(
    {
      authorHandle: "zero_following_acct",
      text: "Announcement",
      domVerified: true,
      profile: { followersCount: 0, followingCount: 0, isVerified: true },
    },
    cfg
  );
  assert.equal(zeroFollowing.hide, false);

  // Disabling Bot Ratio falls through to Bad Ratio (or allows if Bad Ratio is also off)
  const botOff = makeConfig({ settings: { hideBotRatio: false } });
  const fallbackToRatio = evaluateTweet(
    {
      authorHandle: "bot_ratio_acct",
      text: "Nice post!",
      domVerified: true,
      profile: { followersCount: 100, followingCount: 250, isVerified: true },
    },
    botOff
  );
  assert.equal(fallbackToRatio.hide, true);
  assert.equal(fallbackToRatio.reason, FILTER_REASONS.RATIO);

  // Custom threshold (0.8) catches 700 / 1000 = 0.70 as Bot Ratio
  const stricterBot = makeConfig({ settings: { botRatioThreshold: 0.8 } });
  const caughtCustom = evaluateTweet(
    {
      authorHandle: "custom_bot",
      text: "Hello",
      domVerified: true,
      profile: { followersCount: 700, followingCount: 1000, isVerified: true },
    },
    stricterBot
  );
  assert.equal(caughtCustom.hide, true);
  assert.equal(caughtCustom.reason, FILTER_REASONS.BOT_RATIO);
});

test("Follow Farm rule catches @Drac0logic (6,102 following / 8,608 followers = 1.41x) and avoids false positives", () => {
  const cfg = makeConfig();

  // Exact owner case: @Drac0logic (verified, 6,102 following, 8,608 followers -> 1.41x < 1.5x)
  const drac0logic = evaluateTweet(
    {
      authorHandle: "Drac0logic",
      text: "Sharing market thoughts today.",
      domVerified: true,
      profile: { followersCount: 8608, followingCount: 6102, isVerified: true },
    },
    cfg
  );
  assert.equal(drac0logic.hide, true);
  assert.equal(drac0logic.reason, FILTER_REASONS.FOLLOW_FARM);

  // Unverified follow farm (2,500 following / 3,000 followers = 1.2x)
  const unverifiedFarm = evaluateTweet(
    {
      authorHandle: "unverified_farm",
      text: "gm",
      domVerified: false,
      profile: { followersCount: 3000, followingCount: 2500, isVerified: false },
    },
    cfg
  );
  assert.equal(unverifiedFarm.hide, true);
  assert.equal(unverifiedFarm.reason, FILTER_REASONS.FOLLOW_FARM);

  // High following but healthy ratio >= 1.5x (3,000 following / 4,500 followers = 1.5x) -> VISIBLE
  const healthyLarge = evaluateTweet(
    {
      authorHandle: "big_creator",
      text: "Great thread",
      domVerified: true,
      profile: { followersCount: 4500, followingCount: 3000, isVerified: true },
    },
    cfg
  );
  assert.equal(healthyLarge.hide, false);

  // Ratio 1.4x but following <= 2000 (2,000 following / 2,800 followers) -> VISIBLE
  const normalSmall = evaluateTweet(
    {
      authorHandle: "regular_person",
      text: "Coffee time",
      domVerified: false,
      profile: { followersCount: 2800, followingCount: 2000, isVerified: false },
    },
    cfg
  );
  assert.equal(normalSmall.hide, false);

  // following === 0 MUST NEVER trigger Follow Farm
  const zeroFollowing = evaluateTweet(
    {
      authorHandle: "zero_following",
      text: "Hello",
      domVerified: true,
      profile: { followersCount: 0, followingCount: 0, isVerified: true },
    },
    cfg
  );
  assert.equal(zeroFollowing.hide, false);

  // Disabling Follow Farm allows @Drac0logic
  const farmOff = makeConfig({ settings: { hideFollowFarm: false } });
  assert.equal(
    evaluateTweet(
      {
        authorHandle: "Drac0logic",
        text: "Sharing market thoughts today.",
        domVerified: true,
        profile: { followersCount: 8608, followingCount: 6102, isVerified: true },
      },
      farmOff
    ).hide,
    false
  );
});

test("unverified + low followers rule respects default 400 and custom thresholds, exempts verified", () => {
  const defaultCfg = makeConfig();

  const lowUnverified = evaluateTweet(
    {
      authorHandle: "newacct",
      text: "Random take",
      domVerified: false,
      profile: { followersCount: 150, followingCount: 50, isVerified: false },
    },
    defaultCfg
  );
  assert.equal(lowUnverified.hide, true);
  assert.equal(lowUnverified.reason, FILTER_REASONS.LOW_FOLLOWERS);

  const atThreshold = evaluateTweet(
    {
      authorHandle: "exact400",
      text: "Normal post",
      domVerified: false,
      profile: { followersCount: 400, followingCount: 200, isVerified: false },
    },
    defaultCfg
  );
  assert.equal(atThreshold.hide, false);

  const customCfg = makeConfig({
    settings: { minFollowersUnverified: 1000 },
  });
  const hiddenUnderCustom = evaluateTweet(
    {
      authorHandle: "midacct",
      text: "Normal post",
      domVerified: false,
      profile: { followersCount: 800, followingCount: 200, isVerified: false },
    },
    customCfg
  );
  assert.equal(hiddenUnderCustom.hide, true);
  assert.equal(hiddenUnderCustom.reason, FILTER_REASONS.LOW_FOLLOWERS);

  const verifiedLowFollowers = evaluateTweet(
    {
      authorHandle: "new_verified",
      text: "Normal post",
      domVerified: true,
      profile: { followersCount: 42, followingCount: 10, isVerified: true },
    },
    defaultCfg
  );
  assert.equal(verifiedLowFollowers.hide, false);
});

test("weird symbols / fancy Unicode slop detection catches slop and avoids normal human false positives", () => {
  const cfg = makeConfig();

  // Fancy Mathematical Alphanumeric Unicode font
  const fancyFont = evaluateTweet(
    { authorHandle: "slop1", text: "𝐓𝐡𝐢𝐬 𝐀𝐈 𝐭𝐨𝐨𝐥 𝐜𝐡𝐚𝐧𝐠𝐞𝐝 𝐞𝐯𝐞𝐫𝐲𝐭𝐡𝐢𝐧𝐠" },
    cfg
  );
  assert.equal(fancyFont.hide, true);
  assert.equal(fancyFont.reason, FILTER_REASONS.WEIRD_SYMBOLS);

  // Single math variable in normal math tweet should NOT false-positive
  const singleMathVar = evaluateTweet(
    { authorHandle: "mathematician", text: "If 𝑥 = 4, then the integral converges nicely." },
    cfg
  );
  assert.equal(singleMathVar.hide, false);

  // Enclosed alphanumerics & keycap bullets
  const enclosed = evaluateTweet(
    { authorHandle: "slop2", text: "Step ① build\nStep ② ship\nStep ③ profit" },
    cfg
  );
  assert.equal(enclosed.hide, true);
  assert.equal(enclosed.reason, FILTER_REASONS.WEIRD_SYMBOLS);

  // Country flags must NOT be penalized
  const countryFlags = evaluateTweet(
    { authorHandle: "traveler", text: "Flying from 🇺🇸 to 🇲🇦 and then 🇯🇵 next month!" },
    cfg
  );
  assert.equal(countryFlags.hide, false);

  // Zalgo combining marks
  const zalgo = evaluateTweet(
    { authorHandle: "slop3", text: "W̸̡̪̯ͨ͊̽̅̾̎A̶̧̨̱̹̭̯ͧ̾ͬK̷̙̲̝͖ͭ̏ͥͮ͟E UP" },
    cfg
  );
  assert.equal(zalgo.hide, true);
  assert.equal(zalgo.reason, FILTER_REASONS.WEIRD_SYMBOLS);

  // Normal accented European / Vietnamese text should NOT false-positive
  const accented = evaluateTweet(
    { authorHandle: "human", authorName: "Renée José", text: "Great coffee in Đà Nẵng today!" },
    cfg
  );
  assert.equal(accented.hide, false);

  // Box drawing art
  const boxArt = evaluateTweet(
    { authorHandle: "slop4", text: "╔══════════════╗\nAI ROADMAP\n╚══════════════╝" },
    cfg
  );
  assert.equal(boxArt.hide, true);
  assert.equal(boxArt.reason, FILTER_REASONS.WEIRD_SYMBOLS);

  // Emoji/symbol bullet slop
  const emojiSlop = evaluateTweet(
    {
      authorHandle: "slop5",
      text: "🚀 10 AI prompts you MUST save 👇🧵✨\n⚡ Fast\n🔥 Easy\n💎 Free",
    },
    cfg
  );
  assert.equal(emojiSlop.hide, true);
  assert.equal(emojiSlop.reason, FILTER_REASONS.WEIRD_SYMBOLS);

  // Display name with decorative symbol spam
  const slopDisplayName = evaluateTweet(
    {
      authorHandle: "slop6",
      authorName: "✦ Alex 🚀 💎 ⌘",
      text: "Just a short reply",
    },
    cfg
  );
  assert.equal(slopDisplayName.hide, true);
  assert.equal(slopDisplayName.reason, FILTER_REASONS.WEIRD_SYMBOLS);

  // Normal human tweet with 1-2 casual emojis
  const casualHuman = evaluateTweet(
    { authorHandle: "friend", authorName: "Sarah ☕", text: "Good morning everyone! Nice weather today ☀️" },
    cfg
  );
  assert.equal(casualHuman.hide, false);

  // Threshold customization
  const relaxedCfg = makeConfig({ settings: { weirdSymbolsThreshold: 6 } });
  const mildSymbols = evaluateTweet(
    { authorHandle: "mild", text: "Shipping today 🚀🔥✨" },
    relaxedCfg
  );
  assert.equal(analyzeSymbols("Shipping today 🚀🔥✨").score, 3);
  assert.equal(mildSymbols.hide, false);
});

test("image posts with weird symbols use stricter sensitivity while preserving normal human photos", () => {
  const cfg = makeConfig();

  // Normal human photo + plain text
  const normalPhoto = evaluateTweet(
    {
      authorHandle: "photographer",
      authorName: "Maya",
      text: "Golden hour in Lisbon before the rain.",
      hasMedia: true,
      mediaAltTexts: ["Image"],
    },
    cfg
  );
  assert.equal(normalPhoto.hide, false);

  // Normal human photo + 1-2 casual non-slop emojis
  const casualEmojiPhoto = evaluateTweet(
    {
      authorHandle: "hiker",
      authorName: "Sam",
      text: "Sunday hike with the dog 🏔️🐶",
      hasMedia: true,
      mediaAltTexts: ["Golden retriever on a mountain trail"],
    },
    cfg
  );
  assert.equal(casualEmojiPhoto.hide, false);

  // Normal photo + 1 single decorative emoji stays below threshold 2
  const oneSparklePhoto = evaluateTweet(
    {
      authorHandle: "builder",
      authorName: "Lin",
      text: "Just shipped v2 ✨",
      hasMedia: true,
      mediaAltTexts: [],
    },
    cfg
  );
  assert.equal(oneSparklePhoto.hide, false);

  // Image post + 2 slop symbols -> hidden as image_symbols (even though score 2 < text threshold 3)
  const slopImage2 = evaluateTweet(
    {
      authorHandle: "ai_thread",
      text: "🚨 5 prompts to replace your team 👇",
      hasMedia: true,
      mediaAltTexts: [],
    },
    cfg
  );
  assert.equal(slopImage2.hide, true);
  assert.equal(slopImage2.reason, FILTER_REASONS.IMAGE_SYMBOLS);

  // Image post + fancy Unicode font -> hidden as image_symbols
  const fancyImage = evaluateTweet(
    {
      authorHandle: "infographic_slop",
      text: "𝐓𝐡𝐞 𝐀𝐈 𝐒𝐭𝐚𝐜𝐤 𝟐𝟎𝟐𝟔",
      hasMedia: true,
    },
    cfg
  );
  assert.equal(fancyImage.hide, true);
  assert.equal(fancyImage.reason, FILTER_REASONS.IMAGE_SYMBOLS);

  // Image post + symbol-heavy alt text -> hidden as image_symbols
  const altSlopImage = evaluateTweet(
    {
      authorHandle: "chart_poster",
      text: "Look at this diagram",
      hasMedia: true,
      mediaAltTexts: ["⚡ FREE GUIDE 🚀 👇"],
    },
    cfg
  );
  assert.equal(altSlopImage.hide, true);
  assert.equal(altSlopImage.reason, FILTER_REASONS.IMAGE_SYMBOLS);

  // Disabling hideImageWithSymbols allows score-2 image post
  const disabledImgRule = makeConfig({
    settings: { hideImageWithSymbols: false },
  });
  const allowedWhenOff = evaluateTweet(
    {
      authorHandle: "ai_thread",
      text: "🚨 5 prompts to check 👇",
      hasMedia: true,
    },
    disabledImgRule
  );
  assert.equal(allowedWhenOff.hide, false);
});

test("master enabled=false disables all filtering", () => {
  const cfg = makeConfig({
    settings: { enabled: false },
    blockedHandles: ["evilbot"],
  });
  const res = evaluateTweet(
    {
      authorHandle: "evilbot",
      text: "🚀🔥👇🧵✨ 𝐓𝐡𝐢𝐬 𝐢𝐬 𝐬𝐥𝐨𝐩",
      hasMedia: true,
      profile: { followersCount: 5, followingCount: 5000, isVerified: false },
    },
    cfg
  );
  assert.equal(res.hide, false);
  assert.equal(res.reason, null);
});

test("reproduces live TweetDetail reply @lAmiin00 (unverified, 914 following > 558 followers)", () => {
  const cfg = makeConfig();
  const res = evaluateTweet(
    {
      authorHandle: "lamiin00",
      authorName: "Cabal Degen",
      text: "lfg $ANITA",
      hasMedia: false,
      domVerified: false,
      profile: {
        handle: "lamiin00",
        name: "Cabal Degen",
        followersCount: 558,
        followingCount: 914,
        isVerified: false,
        verifiedType: null,
      },
    },
    cfg
  );
  assert.equal(res.hide, true);
  assert.equal(res.reason, FILTER_REASONS.RATIO);
});

test("bio hashtag rule hides verified and unverified accounts with hashtags and avoids URL/C#/#1 false positives", () => {
  const cfg = makeConfig();

  // Direct helper checks
  assert.equal(findBioHashtag("Building #crypto and #Web3"), "#crypto");
  assert.equal(findBioHashtag("Exploring #AI agents"), "#AI");
  assert.equal(findBioHashtag("Hunting #100x gems"), "#100x");
  assert.equal(findBioHashtag("Docs: https://example.com/page#anchor"), null);
  assert.equal(findBioHashtag("Visit www.example.com/docs#crypto"), null);
  assert.equal(findBioHashtag("See example.com#web3 for details"), null);
  assert.equal(findBioHashtag("Senior C# and F# developer"), null);
  assert.equal(findBioHashtag("Ranked #1 in #2026"), null);
  assert.equal(findBioHashtag("Path foo/#bar should not match"), null);

  // Verified account with bio hashtag -> HIDDEN (bio_hashtag)
  const verifiedBioTag = evaluateTweet(
    {
      authorHandle: "verified_shill",
      text: "Normal tweet text",
      domVerified: true,
      profile: {
        followersCount: 15000,
        followingCount: 200,
        isVerified: true,
        bio: "Founder | #AI #Web3",
        hasBioHashtag: true,
      },
    },
    cfg
  );
  assert.equal(verifiedBioTag.hide, true);
  assert.equal(verifiedBioTag.reason, FILTER_REASONS.BIO_HASHTAG);
  assert.match(verifiedBioTag.detail, /#AI/);

  // Entity-only bio hashtag (hasBioHashtag=true, bio=null) -> HIDDEN
  const entityOnly = evaluateTweet(
    {
      authorHandle: "entity_shill",
      text: "gm",
      domVerified: false,
      profile: {
        followersCount: 5000,
        followingCount: 100,
        isVerified: false,
        bio: null,
        hasBioHashtag: true,
      },
    },
    cfg
  );
  assert.equal(entityOnly.hide, true);
  assert.equal(entityOnly.reason, FILTER_REASONS.BIO_HASHTAG);

  // URL fragment, C#, and #1 in bio -> NOT hidden
  const safeBio = evaluateTweet(
    {
      authorHandle: "csharp_dev",
      text: "Just merged a PR",
      domVerified: false,
      profile: {
        followersCount: 1200,
        followingCount: 300,
        isVerified: false,
        bio: "C# developer, #1 coffee fan. https://mysite.dev/about#crypto",
        hasBioHashtag: false,
      },
    },
    cfg
  );
  assert.equal(safeBio.hide, false);

  // Disabling hideBioHashtag allows bio-hashtag accounts
  const disabledCfg = makeConfig({ settings: { hideBioHashtag: false } });
  const allowedWhenOff = evaluateTweet(
    {
      authorHandle: "verified_shill",
      text: "Normal tweet text",
      domVerified: true,
      profile: {
        followersCount: 15000,
        followingCount: 200,
        isVerified: true,
        bio: "Founder | #AI #Web3",
        hasBioHashtag: true,
      },
    },
    disabledCfg
  );
  assert.equal(allowedWhenOff.hide, false);
});

test("Bio Links rule hides pump.fun links (t.co expanded, profile website, subdomain, bare text) and avoids false positives", () => {
  const cfg = makeConfig();

  // Direct helper checks
  assert.equal(
    findBlockedBioDomain(
      ["https://pump.fun/profile/trenchguerilla"],
      "Check https://t.co/abc123",
      ["pump.fun"]
    ),
    "pump.fun"
  );
  assert.equal(
    findBlockedBioDomain(["https://app.pump.fun/coin/xyz"], "", ["pump.fun"]),
    "pump.fun"
  );
  assert.equal(
    findBlockedBioDomain([], "Live on pump.fun/profile/degen123", ["pump.fun"]),
    "pump.fun"
  );
  assert.equal(
    findBlockedBioDomain(
      ["https://mypump.fun/profile/safe"],
      "Visit mypump.fun/coin/abc and example.com/pump.fun",
      ["pump.fun"]
    ),
    null
  );

  // 1. Verified account with t.co-shortened bio + expanded_url in bioUrls -> HIDDEN (bio_link)
  const tcoExpanded = evaluateTweet(
    {
      authorHandle: "trench_verified",
      text: "Normal post",
      domVerified: true,
      profile: {
        followersCount: 12000,
        followingCount: 6500,
        isVerified: true,
        bio: "Daily alpha https://t.co/abc123",
        bioUrls: ["https://pump.fun/profile/trenchguerilla"],
      },
    },
    cfg
  );
  assert.equal(tcoExpanded.hide, true);
  assert.equal(tcoExpanded.reason, FILTER_REASONS.BIO_LINK);

  // 2. Unverified account with profile website URL pump.fun/coin/xyz -> HIDDEN (bio_link)
  const websiteUrl = evaluateTweet(
    {
      authorHandle: "coin_creator",
      text: "Normal post",
      domVerified: false,
      profile: {
        followersCount: 1500,
        followingCount: 800,
        isVerified: false,
        bio: "Solana builder",
        bioUrls: ["https://pump.fun/coin/xyz987"],
      },
    },
    cfg
  );
  assert.equal(websiteUrl.hide, true);
  assert.equal(websiteUrl.reason, FILTER_REASONS.BIO_LINK);

  // 3. Subdomain app.pump.fun -> HIDDEN (bio_link)
  const subdomain = evaluateTweet(
    {
      authorHandle: "sub_trader",
      text: "Normal post",
      domVerified: true,
      profile: {
        followersCount: 8000,
        followingCount: 4200,
        isVerified: true,
        bio: "Trading live",
        bioUrls: ["https://app.pump.fun/board"],
      },
    },
    cfg
  );
  assert.equal(subdomain.hide, true);
  assert.equal(subdomain.reason, FILTER_REASONS.BIO_LINK);

  // 4. Plain text schemeless pump.fun/profile/... in bio -> HIDDEN (bio_link)
  const plainText = evaluateTweet(
    {
      authorHandle: "bare_link_user",
      text: "gm",
      domVerified: false,
      profile: {
        followersCount: 2000,
        followingCount: 1100,
        isVerified: false,
        bio: "Find me at pump.fun/profile/trench01",
        bioUrls: [],
      },
    },
    cfg
  );
  assert.equal(plainText.hide, true);
  assert.equal(plainText.reason, FILTER_REASONS.BIO_LINK);

  // 5. Non-matching similar domain mypump.fun -> VISIBLE
  const nonMatch = evaluateTweet(
    {
      authorHandle: "gym_coach",
      text: "Leg day!",
      domVerified: false,
      profile: {
        followersCount: 2200,
        followingCount: 300,
        isVerified: false,
        bio: "Fitness app at mypump.fun/workouts",
        bioUrls: ["https://mypump.fun/workouts"],
      },
    },
    cfg
  );
  assert.equal(nonMatch.hide, false);

  // 6. Toggle OFF allows pump.fun accounts
  const disabledCfg = makeConfig({ settings: { hideBioLinks: false } });
  assert.equal(
    evaluateTweet(
      {
        authorHandle: "trench_verified",
        text: "Normal post",
        domVerified: true,
        profile: {
          followersCount: 12000,
          followingCount: 300,
          isVerified: true,
          bio: "https://t.co/abc123",
          bioUrls: ["https://pump.fun/profile/trenchguerilla"],
        },
      },
      disabledCfg
    ).hide,
    false
  );
});


test("Bio link gate requires valid counts and observes follower and ratio boundaries", () => {
  const settings = { ...DEFAULT_SETTINGS, hideBotRatio: false, hideFollowFarm: false,
    hideUnverifiedFollowingGtFollowers: false, hideUnverifiedLowFollowers: false,
    hideBioHashtag: false, hideWeirdSymbols: false, hideImageWithSymbols: false };
  const cases = [
    [999, 10, "pump.fun", true], [1000, 500, "pump.fun", false],
    [1000, 501, "pump.fun", true], [50000, 30000, "pump.fun", true],
    [50000, 1000, "pump.fun", false], [5000, 0, "pump.fun", false],
    [10, 100, "example.com", false], [null, 100, "pump.fun", false],
    [999, null, "pump.fun", false], [undefined, 10, "pump.fun", false],
    [999, undefined, "pump.fun", false], [-1, 10, "pump.fun", false],
    [999, Infinity, "pump.fun", false],
  ];
  for (const [followersCount, followingCount, domain, expected] of cases) {
    const result = evaluateTweet({ authorHandle: "test", profile: {
      followersCount, followingCount, bioUrls: [`https://${domain}`] } }, { settings });
    assert.equal(result.hide, expected, JSON.stringify([followersCount, followingCount, domain]));
    if (expected) assert.equal(result.reason, FILTER_REASONS.BIO_LINK);
  }
});

test("All matching filters are reported while first reason remains the counting reason", () => {
  const result = evaluateTweet({ authorHandle: "blocked", profile: {
    followersCount: 999, followingCount: 10, bio: "hello #crypto",
    bioUrls: ["https://pump.fun"] } }, makeConfig({ blockedHandles: ["blocked"] }));
  assert.equal(result.reason, FILTER_REASONS.BLOCKLIST);
  assert.deepEqual(result.reasons, [FILTER_REASONS.BLOCKLIST, FILTER_REASONS.BIO_HASHTAG, FILTER_REASONS.BIO_LINK]);
});


test("whitelisted authors override every matching filter, including blocklisted quotes", () => {
  const tweet = { authorHandle: "@TRUSTED", quotedHandles: ["blocked"], text: "🔥🔥🔥", hasMedia: true,
    profile: { followersCount: 1, followingCount: 5000, bio: "#crypto pump.fun", bioUrls: ["https://pump.fun"] } };
  const config = { settings: DEFAULT_SETTINGS, blockedHandles: ["trusted", "blocked"] };
  const decision = evaluateTweet(tweet, config);
  assert.deepEqual(new Set(decision.reasons), new Set(Object.values(FILTER_REASONS)));
  assert.deepEqual(evaluateTweet(tweet, {...config, whitelistedHandles: ["@Trusted"]}), {hide: false, reason: null, detail: null});
});
