import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DEFAULT_SETTINGS, FILTER_REASONS } = require("../extension/lib/defaults.js");
const {
  evaluateTweet,
  analyzeSymbols,
  findBioHashtag,
} = require("../extension/lib/filters.js");

function makeConfig(overrides = {}) {
  return {
    settings: { ...DEFAULT_SETTINGS, ...(overrides.settings || {}) },
    blockedHandles: overrides.blockedHandles || [],
    blockedNames: overrides.blockedNames || [],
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

test("manual display name blocklist matches substrings case-insensitively on author, profile, and quote", () => {
  const cfg = makeConfig({
    blockedNames: ["AI Alpha", "Crypto Guru"],
  });

  const byDomName = evaluateTweet(
    { authorHandle: "u1", authorName: "John | ai alpha daily", text: "Hi" },
    cfg
  );
  assert.equal(byDomName.hide, true);
  assert.equal(byDomName.reason, FILTER_REASONS.BLOCKLIST);

  const byProfileName = evaluateTweet(
    {
      authorHandle: "u2",
      authorName: "",
      profile: { name: "The CRYPTO GURU Official" },
      text: "Hi",
    },
    cfg
  );
  assert.equal(byProfileName.hide, true);
  assert.equal(byProfileName.reason, FILTER_REASONS.BLOCKLIST);

  const byQuotedName = evaluateTweet(
    {
      authorHandle: "u3",
      authorName: "Normal Person",
      quotedNames: ["AI Alpha Club"],
      text: "Check this",
    },
    cfg
  );
  assert.equal(byQuotedName.hide, true);
  assert.equal(byQuotedName.reason, FILTER_REASONS.BLOCKLIST);
});

test("following > followers rule hides ANY account (verified or unverified) with negative ratio", () => {
  const cfg = makeConfig();

  const badRatioUnverified = evaluateTweet(
    {
      authorHandle: "replyguy",
      text: "Great point!",
      domVerified: false,
      profile: { followersCount: 500, followingCount: 1800, isVerified: false },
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
      profile: { followersCount: 500, followingCount: 2500, isVerified: true },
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
      profile: { followersCount: 200, followingCount: 900, isVerified: true },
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

  // Disabling rule preserves verified and unverified accounts with negative ratio
  const disabledCfg = makeConfig({
    settings: { hideUnverifiedFollowingGtFollowers: false },
  });
  assert.equal(
    evaluateTweet(
      {
        authorHandle: "verified_ratio",
        text: "Hello",
        domVerified: true,
        profile: { followersCount: 500, followingCount: 2500, isVerified: true },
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
