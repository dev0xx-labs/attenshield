(function (root) {
  "use strict";

  const defaultsApi =
    root.XShieldDefaults ||
    (typeof require === "function" ? require("./defaults.js") : null);

  const FILTER_REASONS = defaultsApi.FILTER_REASONS;
  const normalizeSettings = defaultsApi.normalizeSettings;
  const normalizeDomainList = defaultsApi.normalizeDomainList;

  // Mathematical Alphanumeric Symbols (fake bold/italic/script/fraktur/sans/mono fonts)
  const MATH_ALPHA_RE = /[\u{1D400}-\u{1D7FF}]/gu;
  const MATH_ALPHA_RUN_RE = /[\u{1D400}-\u{1D7FF}]{2,}/gu;

  // Fullwidth Latin letters/digits (e.g. ＡＩ ＳＬＯＰ)
  const FULLWIDTH_LATIN_RE = /[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g;

  // Enclosed alphanumerics & enclosed supplement (explicitly excluding Regional Indicator flags U+1F1E6-U+1F1FF)
  const ENCLOSED_ALPHA_RE = /[\u2460-\u24FF\u{1F100}-\u{1F1AF}]/gu;
  // Keycap number/symbol sequences like 1️⃣ 2️⃣ #️⃣
  const KEYCAP_SEQ_RE = /[0-9#*]\uFE0F?\u20E3/gu;

  // Box-drawing, block elements, and Braille art
  const BOX_BLOCK_BRAILLE_RE = /[\u2500-\u257F\u2580-\u259F\u2800-\u28FF]/g;

  // Combining marks used in zalgo / diacritic-stacking spam
  const ZALGO_HEAVY_STACK_RE =
    /[\u0300-\u036F\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]{3,}/g;
  const ZALGO_DOUBLE_STACK_RE =
    /[\u0300-\u036F\u0483-\u0489\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]{2}/g;

  // Arrows, geometric shapes, dingbats, decorative misc symbols, technical glyphs
  // Excludes ordinary punctuation and normal currency symbols.
  const DECORATIVE_GLYPH_RE =
    /[\u2190-\u21FF\u2318\u232C\u2388\u23E9-\u23F3\u25A0-\u25FF\u2600-\u26FF\u2700-\u27BF\u27F0-\u27FF\u2900-\u297F\u2B00-\u2BFF]/g;

  // High-signal AI-slop / engagement-bait emojis (matched after stripping FE0F & skin tone modifiers)
  const SLOP_EMOJIS = new Set([
    "🚀",
    "🔥",
    "👇",
    "👆",
    "👈",
    "👉",
    "🫵",
    "🧵",
    "🚨",
    "💎",
    "🎯",
    "🤖",
    "📌",
    "📍",
    "💡",
    "🧠",
    "📈",
    "📊",
    "💰",
    "💸",
    "🤑",
    "🏆",
    "🥇",
    "🔔",
    "📢",
    "📣",
    "🛑",
    "💥",
    "🌟",
    "🌠",
    "🔑",
    "🔓",
    "🔒",
    "🧲",
    "🧩",
    "🎁",
    "🔹",
    "🔸",
    "🔺",
    "🔻",
    "🔘",
    "🟢",
    "🔴",
    "🟡",
    "🟣",
    "🔵",
    "🟠",
    "⚫",
    "⚪",
    "🟥",
    "🟧",
    "🟨",
    "🟩",
    "🟦",
    "🟪",
    "🧨",
    "🪄",
    "💯",
    "🆕",
    "🆓",
    "🆘",
    "🆙",
    "⚡",
    "✨",
    "⭐",
    "✅",
    "❌",
    "❗",
    "‼️",
    "⁉️",
    "⚠️",
  ]);

  // Line-start bullet spam (non-ASCII symbols or emojis starting lines)
  const SYMBOL_BULLET_LINE_RE =
    /^\s*(?:[\u2190-\u21FF\u2460-\u24FF\u25A0-\u25FF\u2600-\u27BF\u2B00-\u2BFF•▪▸➤↳→⇒➜◆◈★☆✦✧✓✔✅❌]|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic})/u;

  // URL stripper & bio hashtag matcher (requires >= 1 Unicode letter; excludes URL fragments, C#, #1)
  const URL_STRIP_RE =
    /\b(?:https?:\/\/|www\.)[^\s<>"')]+|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\/[^\s<>"')]*|\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+#[^\s<>"')]*/gi;
  const BIO_HASHTAG_RE = /(?<![\p{L}\p{N}_/])#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*/u;

  const TEXT_DOMAIN_TOKEN_RE =
    /(?<![a-z0-9._@-])(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s<>"')\]}]*)?/gi;

  function extractHostname(rawCandidate) {
    if (typeof rawCandidate !== "string") return "";
    const trimmed = rawCandidate.trim().replace(/[.,;:!?)]+$/, "");
    if (!trimmed) return "";
    const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    try {
      const parsed = new URL(withProto);
      return (parsed.hostname || "").toLowerCase().replace(/\.+$/, "");
    } catch (_) {
      return "";
    }
  }

  function matchHostnameToBlockedDomains(hostname, domains) {
    if (!hostname || !domains || domains.length === 0) return null;
    for (const domain of domains) {
      if (hostname === domain || hostname.endsWith("." + domain)) {
        return domain;
      }
    }
    return null;
  }

  function findBlockedBioDomain(bioUrls, bioText, blockedDomains) {
    const domains = normalizeDomainList(blockedDomains, []);
    if (domains.length === 0) return null;

    if (Array.isArray(bioUrls)) {
      for (const candidate of bioUrls) {
        const host = extractHostname(candidate);
        const matched = matchHostnameToBlockedDomains(host, domains);
        if (matched) return matched;
      }
    }

    if (typeof bioText === "string" && bioText.includes(".")) {
      TEXT_DOMAIN_TOKEN_RE.lastIndex = 0;
      let m;
      while ((m = TEXT_DOMAIN_TOKEN_RE.exec(bioText)) !== null) {
        const host = extractHostname(m[0]);
        const matched = matchHostnameToBlockedDomains(host, domains);
        if (matched) return matched;
      }
    }

    return null;
  }

  function findBioHashtag(bio) {
    if (typeof bio !== "string" || !bio.includes("#")) return null;
    const stripped = bio.replace(URL_STRIP_RE, " ");
    const match = stripped.match(BIO_HASHTAG_RE);
    return match ? match[0] : null;
  }

  function stripVariationAndSkinTone(str) {
    return str.replace(/[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, "");
  }

  function countMatches(str, regex) {
    const m = str.match(regex);
    return m ? m.length : 0;
  }

  function countSlopEmojisAndGlyphs(rawText) {
    if (!rawText) return { slopEmojis: 0, decorativeGlyphs: 0 };
    const cleaned = stripVariationAndSkinTone(rawText);

    // Count codepoints in SLOP_EMOJIS and decorative glyphs without double-counting overlap
    // (some chars like ⚡ ✨ ✅ ❌ ⚠️ are in both BMP symbol blocks and SLOP_EMOJIS).
    let slopEmojis = 0;
    let decorativeGlyphs = 0;

    for (const ch of cleaned) {
      if (SLOP_EMOJIS.has(ch)) {
        slopEmojis++;
      } else if (DECORATIVE_GLYPH_RE.test(ch)) {
        decorativeGlyphs++;
      }
      DECORATIVE_GLYPH_RE.lastIndex = 0;
    }

    return { slopEmojis, decorativeGlyphs };
  }

  function analyzeSymbols(text) {
    if (typeof text !== "string" || !text.trim()) {
      return {
        score: 0,
        hasHardSlopFormatting: false,
        signals: [],
      };
    }

    let score = 0;
    let hasHardSlopFormatting = false;
    const signals = [];

    // 1. Mathematical Alphanumeric fancy fonts (U+1D400-U+1D7FF)
    const mathChars = countMatches(text, MATH_ALPHA_RE);
    const mathRuns = countMatches(text, MATH_ALPHA_RUN_RE);
    if (mathChars >= 3 || mathRuns >= 1) {
      const pts = Math.max(3, Math.min(8, Math.ceil(mathChars / 2)));
      score += pts;
      hasHardSlopFormatting = true;
      signals.push("fancy_unicode_font");
    }

    // 2. Fullwidth Latin styling
    const fullwidthCount = countMatches(text, FULLWIDTH_LATIN_RE);
    if (fullwidthCount >= 3) {
      score += 3;
      hasHardSlopFormatting = true;
      signals.push("fullwidth_font");
    }

    // 3. Enclosed alphanumerics & keycap number bullets
    const enclosedCount = countMatches(text, ENCLOSED_ALPHA_RE);
    const keycapCount = countMatches(text, KEYCAP_SEQ_RE);
    const totalEnclosed = enclosedCount + keycapCount;
    if (totalEnclosed > 0) {
      score += totalEnclosed + (totalEnclosed >= 2 ? 1 : 0);
      if (totalEnclosed >= 2) hasHardSlopFormatting = true;
      signals.push("enclosed_alphanumerics");
    }

    // 4. Combining-mark / zalgo spam
    const heavyZalgo = countMatches(text, ZALGO_HEAVY_STACK_RE);
    const doubleZalgo = countMatches(text, ZALGO_DOUBLE_STACK_RE);
    if (heavyZalgo >= 1 || doubleZalgo >= 4) {
      score += 3 + Math.min(4, heavyZalgo);
      hasHardSlopFormatting = true;
      signals.push("zalgo_combining_marks");
    }

    // 5. Box-drawing / block elements / Braille art
    const boxCount = countMatches(text, BOX_BLOCK_BRAILLE_RE);
    if (boxCount >= 3) {
      score += 3;
      hasHardSlopFormatting = true;
      signals.push("box_block_art");
    } else if (boxCount > 0) {
      score += boxCount;
      signals.push("box_block_glyph");
    }

    // 6. Decorative symbols, arrows, sparkles, dingbats, and slop engagement emojis
    const { slopEmojis, decorativeGlyphs } = countSlopEmojisAndGlyphs(text);
    const totalDecor = slopEmojis + decorativeGlyphs;
    if (totalDecor > 0) {
      score += totalDecor;
      if (slopEmojis > 0) signals.push("slop_emojis");
      if (decorativeGlyphs > 0) signals.push("decorative_glyphs");
    }

    // 7. Multi-line emoji/symbol bullet spam
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length >= 3) {
      let bulletLines = 0;
      for (let i = 0; i < lines.length; i++) {
        if (SYMBOL_BULLET_LINE_RE.test(lines[i])) {
          bulletLines++;
        }
      }
      if (bulletLines >= 3) {
        score += 2;
        signals.push("symbol_bullet_list");
      }
    }

    return {
      score,
      hasHardSlopFormatting,
      signals,
    };
  }

  function normalizeHandle(raw) {
    if (typeof raw !== "string") return "";
    return raw.trim().replace(/^@+/, "").toLowerCase();
  }

  function normalizeName(raw) {
    if (typeof raw !== "string") return "";
    return raw.trim().toLowerCase();
  }

  function buildBlocklistMatchers(blockedHandles, blockedNames) {
    const handleSet = new Set();
    for (const h of blockedHandles || []) {
      const norm = normalizeHandle(h);
      if (norm) handleSet.add(norm);
    }
    const nameList = [];
    const seenNames = new Set();
    for (const n of blockedNames || []) {
      const norm = normalizeName(n);
      if (norm && !seenNames.has(norm)) {
        seenNames.add(norm);
        nameList.push(norm);
      }
    }
    return { handleSet, nameList };
  }

  function matchesBlockedHandle(tweet, handleSet) {
    if (!handleSet || handleSet.size === 0) return null;
    const candidates = [
      tweet.authorHandle,
      tweet.retweeterHandle,
      ...(Array.isArray(tweet.quotedHandles) ? tweet.quotedHandles : []),
    ];
    for (const raw of candidates) {
      const h = normalizeHandle(raw);
      if (h && handleSet.has(h)) return h;
    }
    return null;
  }

  function matchesBlockedName(tweet, nameList) {
    if (!nameList || nameList.length === 0) return null;
    const candidates = [
      tweet.authorName,
      tweet.profile && tweet.profile.name,
      ...(Array.isArray(tweet.quotedNames) ? tweet.quotedNames : []),
    ]
      .filter((v) => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.toLowerCase());

    for (const candidate of candidates) {
      for (const blocked of nameList) {
        if (candidate.includes(blocked)) return blocked;
      }
    }
    return null;
  }

  /**
   * Evaluate a single tweet against all active X Shield rules.
   *
   * @param {object} tweet
   * @param {string} [tweet.authorHandle]
   * @param {string} [tweet.authorName]
   * @param {string} [tweet.retweeterHandle]
   * @param {string[]} [tweet.quotedHandles]
   * @param {string[]} [tweet.quotedNames]
   * @param {string} [tweet.text]
   * @param {boolean} [tweet.hasMedia]
   * @param {string[]} [tweet.mediaAltTexts]
   * @param {boolean} [tweet.domVerified]
   * @param {object|null} [tweet.profile] - Cached/intercepted GraphQL user metadata
   * @param {object} config
   * @param {object} config.settings
   * @param {Set<string>|string[]} config.blockedHandles
   * @param {string[]} config.blockedNames
   * @returns {{ hide: boolean, reason: string|null, detail: string|null }}
   */
  function evaluateTweet(tweet, config) {
    const settings = normalizeSettings(config && config.settings);
    if (!settings.enabled) {
      return { hide: false, reason: null, detail: null };
    }

    const handleSet =
      config && config.handleSet instanceof Set
        ? config.handleSet
        : buildBlocklistMatchers(config && config.blockedHandles, []).handleSet;

    const nameList =
      config && Array.isArray(config.nameList)
        ? config.nameList
        : buildBlocklistMatchers([], config && config.blockedNames).nameList;

    // 1. Manual Blocklist: Handle match
    const blockedHandle = matchesBlockedHandle(tweet, handleSet);
    if (blockedHandle) {
      return {
        hide: true,
        reason: FILTER_REASONS.BLOCKLIST,
        detail: `Blocked handle @${blockedHandle}`,
      };
    }

    // 1b. Manual Blocklist: Display name substring match
    const blockedName = matchesBlockedName(tweet, nameList);
    if (blockedName) {
      return {
        hide: true,
        reason: FILTER_REASONS.BLOCKLIST,
        detail: `Blocked name "${blockedName}"`,
      };
    }

    const profile = tweet.profile || null;
    const isVerified = Boolean(
      tweet.domVerified === true || (profile && profile.isVerified === true)
    );

    const followersCount =
      profile && typeof profile.followersCount === "number"
        ? profile.followersCount
        : null;
    const followingCount =
      profile && typeof profile.followingCount === "number"
        ? profile.followingCount
        : null;

    // 2. Bot Ratio: followers/following < threshold (any account, verified or unverified)
    // Evaluated before Bad Ratio so severely inverted accounts report as Bot Ratio.
    if (
      settings.hideBotRatio &&
      followersCount !== null &&
      followingCount !== null &&
      followingCount > 0 &&
      followersCount / followingCount < settings.botRatioThreshold
    ) {
      const ratio = (followersCount / followingCount).toFixed(2);
      return {
        hide: true,
        reason: FILTER_REASONS.BOT_RATIO,
        detail: `Ratio ${ratio}x < ${settings.botRatioThreshold}x (${followersCount}/${followingCount})`,
      };
    }

    // 3. Bad Ratio: Following > Followers (any account, verified or unverified)
    if (
      settings.hideUnverifiedFollowingGtFollowers &&
      followersCount !== null &&
      followingCount !== null &&
      followingCount > followersCount
    ) {
      return {
        hide: true,
        reason: FILTER_REASONS.RATIO,
        detail: `${followingCount} following > ${followersCount} followers`,
      };
    }

    // 4. Follow Farm: high following count + low followers/following ratio (any account)
    if (
      settings.hideFollowFarm &&
      followersCount !== null &&
      followingCount !== null &&
      followingCount > 0 &&
      followingCount > settings.followFarmMinFollowing &&
      followersCount / followingCount < settings.followFarmMaxRatio
    ) {
      const ratio = (followersCount / followingCount).toFixed(2);
      return {
        hide: true,
        reason: FILTER_REASONS.FOLLOW_FARM,
        detail: `${followingCount} following (${ratio}x < ${settings.followFarmMaxRatio}x)`,
      };
    }

    // 5. Low Reach: Unverified + Low Followers (stays unverified-only)
    if (
      settings.hideUnverifiedLowFollowers &&
      !isVerified &&
      followersCount !== null &&
      followersCount < settings.minFollowersUnverified
    ) {
      return {
        hide: true,
        reason: FILTER_REASONS.LOW_FOLLOWERS,
        detail: `Unverified (${followersCount} < ${settings.minFollowersUnverified} followers)`,
      };
    }

    // 6. Bio Tags (applies to any account, verified or unverified)
    const bioText =
      typeof tweet.bio === "string"
        ? tweet.bio
        : profile && typeof profile.bio === "string"
          ? profile.bio
          : "";
    if (settings.hideBioHashtag) {
      const matchedTag = findBioHashtag(bioText);
      const hasCachedBioHashtag = Boolean(
        profile && profile.hasBioHashtag === true
      );
      if (matchedTag || hasCachedBioHashtag) {
        return {
          hide: true,
          reason: FILTER_REASONS.BIO_HASHTAG,
          detail: matchedTag
            ? `Bio contains hashtag ${matchedTag}`
            : "Bio contains hashtag",
        };
      }
    }

    // 7. Bio Links (e.g. pump.fun in bio or profile website link; verified or unverified)
    if (
      settings.hideBioLinks &&
      Array.isArray(settings.blockedBioDomains) &&
      settings.blockedBioDomains.length > 0
    ) {
      const bioUrls = Array.isArray(tweet.bioUrls)
        ? tweet.bioUrls
        : profile && Array.isArray(profile.bioUrls)
          ? profile.bioUrls
          : [];
      const matchedDomain = findBlockedBioDomain(
        bioUrls,
        bioText,
        settings.blockedBioDomains
      );
      if (matchedDomain) {
        return {
          hide: true,
          reason: FILTER_REASONS.BIO_LINK,
          detail: `Bio/profile link matches ${matchedDomain}`,
        };
      }
    }

    // Analyze symbols across tweet text and author display name
    const textAnalysis = analyzeSymbols(tweet.text || "");
    const authorDisplay =
      tweet.authorName || (profile && profile.name) || "";
    const nameAnalysis = analyzeSymbols(authorDisplay);
    const combinedBaseScore = textAnalysis.score + nameAnalysis.score;
    const combinedHardFormat =
      textAnalysis.hasHardSlopFormatting || nameAnalysis.hasHardSlopFormatting;

    // 4. Image Posts with Weird Symbols (stricter sensitivity when media is attached)
    if (settings.hideImageWithSymbols && tweet.hasMedia) {
      const altTexts = Array.isArray(tweet.mediaAltTexts)
        ? tweet.mediaAltTexts.filter(
            (a) =>
              typeof a === "string" &&
              a.trim().length > 0 &&
              a.trim().toLowerCase() !== "image"
          )
        : [];
      const altAnalysis = analyzeSymbols(altTexts.join("\n"));
      const mediaTotalScore = combinedBaseScore + altAnalysis.score;
      const mediaHardFormat =
        combinedHardFormat || altAnalysis.hasHardSlopFormatting;

      if (
        mediaHardFormat ||
        mediaTotalScore >= settings.imageSymbolsThreshold
      ) {
        return {
          hide: true,
          reason: FILTER_REASONS.IMAGE_SYMBOLS,
          detail: `Image post with weird symbols (score ${mediaTotalScore})`,
        };
      }
    }

    // 5. Weird Symbols / Fancy Unicode Slop
    if (settings.hideWeirdSymbols) {
      if (
        combinedHardFormat ||
        combinedBaseScore >= settings.weirdSymbolsThreshold
      ) {
        return {
          hide: true,
          reason: FILTER_REASONS.WEIRD_SYMBOLS,
          detail: `Weird symbols / fancy Unicode (score ${combinedBaseScore})`,
        };
      }
    }

    return { hide: false, reason: null, detail: null };
  }

  const api = {
    analyzeSymbols,
    findBioHashtag,
    findBlockedBioDomain,
    evaluateTweet,
    buildBlocklistMatchers,
    normalizeHandle,
    normalizeName,
    SLOP_EMOJIS,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.XShieldFilters = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
