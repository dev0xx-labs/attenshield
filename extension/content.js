(function () {
  "use strict";

  const {
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    CACHE_LIMITS,
    createEmptyStats,
    normalizeSettings,
  } = globalThis.AttenshieldDefaults;

  const { evaluateTweet, normalizeHandle } = globalThis.AttenshieldFilters;

  const {
    normalizeHandleList,
    mergeUsersIntoCache,
  } = globalThis.AttenshieldStorage;

  const SELECTORS = {
    TWEET: 'article[data-testid="tweet"], [data-testid="tweet"]',
    USER_NAME: '[data-testid="User-Name"]',
    TWEET_TEXT: '[data-testid="tweetText"]',
    SOCIAL_CONTEXT: '[data-testid="socialContext"]',
    CELL_INNER: '[data-testid="cellInnerDiv"]',
    VERIFIED_ICON: 'svg[data-testid="icon-verified"]',
    MEDIA_PHOTO: '[data-testid="tweetPhoto"]',
    MEDIA_CARD: '[data-testid="card.wrapper"]',
    MEDIA_IMG: 'img[src*="pbs.twimg.com/media"]',
  };

  const ATTRS = {
    HIDDEN: "data-xs-hidden",
    REASON: "data-xs-reason",
    BTN_INJECTED: "data-xs-btn",
    DEBUG_HANDLE: "data-attenshield-handle",
    DEBUG_PROFILE: "data-attenshield-profile",
    DEBUG_DECISION: "data-attenshield-decision",
  };

  const RESERVED_PATHS = new Set([
    "i",
    "home",
    "explore",
    "search",
    "notifications",
    "messages",
    "settings",
    "compose",
    "hashtag",
    "intent",
    "tos",
    "privacy",
    "login",
    "signup",
    "logout",
    "jobs",
    "lists",
    "bookmarks",
    "communities",
  ]);

  const MESSAGE_SOURCE = "attenshield-interceptor";
  const MESSAGE_TYPE = "ATTENSHIELD_USERS";
  const REQUEST_SOURCE = "attenshield-content";
  const REQUEST_TYPE = "ATTENSHIELD_SYNC_REQUEST";

  const SHIELD_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3z"/>' +
    '<line x1="9.5" y1="9.5" x2="14.5" y2="14.5"/>' +
    '<line x1="14.5" y1="9.5" x2="9.5" y2="14.5"/>' +
    "</svg>";

  let settings = normalizeSettings(DEFAULT_SETTINGS);
  let handleSet = new Set();
  let whitelistSet = new Set();
  let userCache = {};
  let scanScheduled = false;
  let scanFrame = null;
  let initialized = false;
  let lastUrl = location.href;

  // Suppress repeated reports from MutationObserver scans in this document.
  // The worker owns persistent deduplication across tabs and reloads.
  const reported = new Set();
  const peeked = new WeakMap();

  function extractTextWithEmojis(node) {
    if (!node) return "";
    let out = "";
    const stack = [node];
    // Recursive helper preserves exact document order
    function walk(el) {
      for (let child = el.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === Node.TEXT_NODE) {
          out += child.nodeValue || "";
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const tag = child.tagName;
          if (tag === "BR") {
            out += "\n";
          } else if (
            child.classList &&
            (child.classList.contains("xs-block-btn") || child.classList.contains("xs-whitelist-btn"))
          ) {
            continue;
          } else if (tag === "IMG") {
            const alt = child.getAttribute("alt");
            if (alt) out += alt;
          } else {
            walk(child);
          }
        }
      }
    }
    walk(stack[0]);
    return out;
  }

  function parseProfileHrefHandle(href) {
    if (typeof href !== "string" || !href.startsWith("/")) return null;
    const pathOnly = href.split(/[?#]/)[0];
    const parts = pathOnly.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length === 0) return null;
    const seg = parts[0];
    if (!/^[A-Za-z0-9_]{1,32}$/.test(seg)) return null;
    const lower = seg.toLowerCase();
    if (RESERVED_PATHS.has(lower)) return null;
    return { handle: lower, segments: parts.length, second: parts[1] || "" };
  }

  function extractHandleFromUserName(userNameEl, tweetEl) {
    if (userNameEl) {
      const links = userNameEl.querySelectorAll('a[href^="/"]');

      // 1. Exact @handle link inside User-Name (immune to Ethos links and "@foo" in display names)
      for (const link of links) {
        const parsed = parseProfileHrefHandle(link.getAttribute("href") || "");
        if (!parsed || parsed.segments !== 1) continue;
        const txt = (link.textContent || "").trim();
        const exact = txt.match(/^@([A-Za-z0-9_]{1,32})$/);
        if (exact && exact[1].toLowerCase() === parsed.handle) {
          return parsed.handle;
        }
      }

      // 2. Exact @handle span/leaf element (e.g. non-linked @handle)
      const spans = userNameEl.querySelectorAll("span");
      for (const sp of spans) {
        const txt = (sp.textContent || "").trim();
        const exact = txt.match(/^@([A-Za-z0-9_]{1,32})$/);
        if (exact) {
          const candidate = exact[1].toLowerCase();
          const parentLink = sp.closest('a[href^="/"]');
          if (parentLink) {
            const parsed = parseProfileHrefHandle(
              parentLink.getAttribute("href") || ""
            );
            if (parsed && parsed.segments === 1 && parsed.handle !== candidate) {
              continue;
            }
          }
          return candidate;
        }
      }

      // 3. Single-segment profile link href="/handle" inside User-Name
      for (const link of links) {
        const parsed = parseProfileHrefHandle(link.getAttribute("href") || "");
        if (parsed && parsed.segments === 1) {
          return parsed.handle;
        }
      }

      // 4. Status permalink inside User-Name: /<handle>/status/<id>
      for (const link of links) {
        const parsed = parseProfileHrefHandle(link.getAttribute("href") || "");
        if (parsed && parsed.second === "status") {
          return parsed.handle;
        }
      }
    }

    // 5. Fallback to primary tweet's avatar link or status link (excluding nested quoted tweets)
    if (tweetEl) {
      const avatarLink = tweetEl.querySelector(
        '[data-testid="Tweet-User-Avatar"] a[href^="/"]'
      );
      if (avatarLink && avatarLink.closest(SELECTORS.TWEET) === tweetEl) {
        const parsed = parseProfileHrefHandle(
          avatarLink.getAttribute("href") || ""
        );
        if (parsed && parsed.segments === 1) return parsed.handle;
      }

      const statusLinks = tweetEl.querySelectorAll('a[href*="/status/"]');
      for (const link of statusLinks) {
        if (link.closest(SELECTORS.TWEET) !== tweetEl) continue;
        const parsed = parseProfileHrefHandle(link.getAttribute("href") || "");
        if (parsed && parsed.second === "status") return parsed.handle;
      }
    }

    // 6. Last resort: last @handle occurrence in User-Name text (after display name)
    if (userNameEl) {
      const text = userNameEl.textContent || "";
      const matches = text.match(/@([A-Za-z0-9_]{1,32})/g);
      if (matches && matches.length > 0) {
        return matches[matches.length - 1].slice(1).toLowerCase();
      }
    }

    return null;
  }

  function extractDisplayNameFromUserName(userNameEl) {
    if (!userNameEl) return "";
    // Clone-free extraction: on X, the first single-segment profile link holds the display name
    const links = userNameEl.querySelectorAll('a[href^="/"]');
    for (const link of links) {
      const parsed = parseProfileHrefHandle(link.getAttribute("href") || "");
      if (!parsed || parsed.segments !== 1) continue;
      const raw = extractTextWithEmojis(link).trim();
      if (raw && !raw.startsWith("@")) {
        return raw;
      }
    }
    // Fallback: take full text with emojis before @handle
    const full = extractTextWithEmojis(userNameEl);
    const atIdx = full.lastIndexOf("@");
    return (atIdx > 0 ? full.slice(0, atIdx) : full).trim();
  }

  function extractRetweeterHandle(tweetEl) {
    const ctx = tweetEl.querySelector(SELECTORS.SOCIAL_CONTEXT);
    if (!ctx) return null;
    const link = ctx.querySelector('a[href^="/"]');
    if (!link) return null;
    const href = link.getAttribute("href") || "";
    const seg = href.replace(/^\//, "").split("/")[0].toLowerCase();
    return seg && /^[a-z0-9_]{1,32}$/.test(seg) ? seg : null;
  }

  function getTweetKey(tweetEl, authorHandle, tweetText) {
    // Prefer the author's timestamp, skipping quoted articles and inline links.
    let candidate;
    for (const link of tweetEl.querySelectorAll('a[href*="/status/"]')) {
      if (link.closest(SELECTORS.TWEET) !== tweetEl || link.closest(SELECTORS.TWEET_TEXT)) continue;
      const match = link.pathname?.match(/^\/(?:i\/web\/|(\w+)\/)?status\/(\d+)(?:\/|$)/);
      if (!match || (authorHandle && match[1] && match[1].toLowerCase() !== authorHandle)) continue;
      if (link.querySelector("time")) return match[2];
      candidate ||= match[2];
    }
    if (candidate) return candidate;
    const datetime = tweetEl.querySelector("time[datetime]")?.dateTime || "";
    const prefix = tweetText.replace(/\s+/g, " ").trim().slice(0, 64);
    return `${authorHandle || ""}|${datetime}|${prefix}`;
  }

  function parseTweetDom(tweetEl) {
    const userNameEls = tweetEl.querySelectorAll(SELECTORS.USER_NAME);
    const primaryUserEl = userNameEls[0] || null;
    const authorHandle = extractHandleFromUserName(primaryUserEl, tweetEl);
    const authorName = extractDisplayNameFromUserName(primaryUserEl);

    const quotedHandles = [];
    for (let i = 1; i < userNameEls.length; i++) {
      const qh = extractHandleFromUserName(userNameEls[i], null);
      if (qh) quotedHandles.push(qh);
    }

    const retweeterHandle = extractRetweeterHandle(tweetEl);

    const textEls = tweetEl.querySelectorAll(SELECTORS.TWEET_TEXT);
    const textParts = [];
    for (const el of textEls) {
      const t = extractTextWithEmojis(el).trim();
      if (t) textParts.push(t);
    }
    const text = textParts.join("\n");

    const domVerified = Boolean(
      primaryUserEl && primaryUserEl.querySelector(SELECTORS.VERIFIED_ICON)
    );

    const photoEls = tweetEl.querySelectorAll(SELECTORS.MEDIA_PHOTO);
    const cardEls = tweetEl.querySelectorAll(SELECTORS.MEDIA_CARD);
    const mediaImgs = tweetEl.querySelectorAll(SELECTORS.MEDIA_IMG);
    const hasMedia =
      photoEls.length > 0 || cardEls.length > 0 || mediaImgs.length > 0;

    const mediaAltTexts = [];
    if (hasMedia) {
      const altSeen = new Set();
      const collectAlt = (img) => {
        const alt = (img.getAttribute("alt") || "").trim();
        if (alt && alt.toLowerCase() !== "image" && !altSeen.has(alt)) {
          altSeen.add(alt);
          mediaAltTexts.push(alt);
        }
      };
      for (const photo of photoEls) {
        photo.querySelectorAll("img[alt]").forEach(collectAlt);
      }
      mediaImgs.forEach(collectAlt);
      for (const card of cardEls) {
        card.querySelectorAll("img[alt]").forEach(collectAlt);
        const cardText = extractTextWithEmojis(card).trim();
        if (cardText && !altSeen.has(cardText)) {
          altSeen.add(cardText);
          mediaAltTexts.push(cardText);
        }
      }
    }

    const profile = authorHandle ? userCache[authorHandle] || null : null;

    return {
      authorHandle,
      authorName,
      retweeterHandle,
      quotedHandles,
      text,
      hasMedia,
      mediaAltTexts,
      domVerified,
      profile,
    };
  }

  function formatDebugProfile(profile, domVerified) {
    const domPart = `domVer=${domVerified ? "true" : "false"}`;
    if (!profile) return `none;${domPart}`;
    const flw =
      typeof profile.followersCount === "number" ? profile.followersCount : "?";
    const ing =
      typeof profile.followingCount === "number" ? profile.followingCount : "?";
    const ver =
      typeof profile.isVerified === "boolean" ? String(profile.isVerified) : "?";
    const bioTag =
      typeof profile.hasBioHashtag === "boolean"
        ? `;bioTag=${profile.hasBioHashtag}`
        : "";
    return `flw=${flw};ing=${ing};ver=${ver};${domPart}${bioTag}`;
  }

  function stampDebugAttributes(tweetEl, parsed, decisionText) {
    tweetEl.setAttribute(
      ATTRS.DEBUG_HANDLE,
      parsed.authorHandle || "unknown"
    );
    tweetEl.setAttribute(
      ATTRS.DEBUG_PROFILE,
      formatDebugProfile(parsed.profile, parsed.domVerified)
    );
    tweetEl.setAttribute(ATTRS.DEBUG_DECISION, decisionText);
  }

  const REASON_LABELS = {
    blocklist: "Blocklist", bot_ratio: "Bot ratio", ratio: "Bad ratio",
    follow_farm: "Follow farm", low_followers: "Low followers",
    bio_hashtag: "Bio tags", bio_link: "Bio link",
    image_symbols: "Image symbols", weird_symbols: "Weird symbols",
  };

  function applyHiddenState(tweetEl, decision, key) {
    if (peeked.get(tweetEl) === key) return;
    peeked.delete(tweetEl);
    tweetEl.setAttribute(ATTRS.HIDDEN, "placeholder");
    tweetEl.setAttribute(ATTRS.REASON, decision.reason || "filtered");
    let bar = tweetEl.querySelector(":scope > .xs-placeholder-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "xs-placeholder-bar";
      const reasons = document.createElement("span");
      reasons.className = "xs-placeholder-reasons";
      const icon = document.createElement("span");
      icon.className = "xs-placeholder-icon";
      icon.innerHTML = SHIELD_SVG;
      reasons.append(icon);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "xs-peek-btn";
      button.textContent = "Peek";
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        peeked.set(tweetEl, bar.tweetKey);
        tweetEl.removeAttribute(ATTRS.HIDDEN);
        tweetEl.removeAttribute(ATTRS.REASON);
        bar.remove();
        tweetEl.querySelector(".xs-block-btn")?.remove();
        tweetEl.removeAttribute(ATTRS.BTN_INJECTED);
        injectWhitelistButton(tweetEl, parseTweetDom(tweetEl).authorHandle);
      });
      bar.append(reasons, button);
      tweetEl.prepend(bar);
    }
    bar.tweetKey = key;
    const reasons = bar.querySelector(".xs-placeholder-reasons");
    const signature = decision.reasons.join(",");
    if (reasons.dataset.signature !== signature) {
      reasons.querySelectorAll(".xs-reason-badge").forEach(badge => badge.remove());
      for (const reason of decision.reasons) {
        const badge = document.createElement("span");
        badge.className = "xs-reason-badge";
        badge.textContent = REASON_LABELS[reason] || reason;
        reasons.append(badge);
      }
      reasons.dataset.signature = signature;
    }
  }

  function unhideTweet(tweetEl) {
    tweetEl.removeAttribute(ATTRS.HIDDEN);
    tweetEl.removeAttribute(ATTRS.REASON);
    peeked.delete(tweetEl);
    tweetEl.querySelector(".xs-whitelist-btn")?.remove();
    tweetEl.querySelector(":scope > .xs-placeholder-bar")?.remove();
  }

  function injectQuickBlockButton(tweetEl, authorHandle) {
    if (!settings.enabled || !authorHandle) return;
    if (tweetEl.getAttribute(ATTRS.BTN_INJECTED) === authorHandle && tweetEl.querySelector(".xs-block-btn")) return;

    const userNameEl = tweetEl.querySelector(SELECTORS.USER_NAME);
    if (!userNameEl) return;

    const existing = userNameEl.querySelector(".xs-block-btn");
    if (existing) existing.remove();

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "xs-block-btn";
    btn.setAttribute("data-xs-handle", authorHandle);
    btn.setAttribute("aria-label", `Block @${authorHandle} with Attenshield`);
    btn.title = `Hide @${authorHandle} with Attenshield`;
    btn.innerHTML = SHIELD_SVG;

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      quickBlockHandle(authorHandle);
    });

    userNameEl.appendChild(btn);
    tweetEl.setAttribute(ATTRS.BTN_INJECTED, authorHandle);
  }

  function injectWhitelistButton(tweetEl, authorHandle) {
    if (!authorHandle || whitelistSet.has(authorHandle)) return;
    const userNameEl = tweetEl.querySelector(SELECTORS.USER_NAME);
    if (!userNameEl || userNameEl.querySelector(".xs-whitelist-btn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "xs-whitelist-btn";
    btn.setAttribute("aria-label", `Whitelist @${authorHandle} with Attenshield`);
    btn.title = `Whitelist @${authorHandle} with Attenshield`;
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3z"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>';
    btn.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      whitelistSet.add(authorHandle);
      handleSet.delete(authorHandle);
      evaluateAllTweets();
      await chrome.storage.local.set({ [STORAGE_KEYS.WHITELISTED_HANDLES]: [...whitelistSet], [STORAGE_KEYS.BLOCKED_HANDLES]: [...handleSet] });
    });
    userNameEl.appendChild(btn);
  }

  function removeAllQuickBlockButtons() {
    document.querySelectorAll(".xs-block-btn").forEach((b) => b.remove());
    document
      .querySelectorAll(`[${ATTRS.BTN_INJECTED}]`)
      .forEach((el) => el.removeAttribute(ATTRS.BTN_INJECTED));
  }

  async function quickBlockHandle(rawHandle) {
    const handle = normalizeHandle(rawHandle);
    if (!handle) return;

    if (!handleSet.has(handle) || whitelistSet.has(handle)) {
      whitelistSet.delete(handle);
      handleSet.add(handle);
      evaluateAllTweets();
      try {
        await chrome.storage.local.set({
          [STORAGE_KEYS.BLOCKED_HANDLES]: [...handleSet],
          [STORAGE_KEYS.WHITELISTED_HANDLES]: [...whitelistSet],
        });
      } catch (_) {}
    } else {
      evaluateAllTweets();
    }
  }

  async function publishHidden(entries, attempt = 0) {
    try {
      const response = await chrome.runtime.sendMessage({ type: "recordHidden", entries });
      if (response?.ok) return;
    } catch (_) {
      // A worker restart may interrupt the reply after the commit. Retrying is safe.
    }
    if (attempt < 3) {
      await new Promise(resolve => setTimeout(resolve, 250 * 2 ** attempt));
      return publishHidden(entries, attempt + 1);
    } else {
      for (const { key } of entries) reported.delete(key);
    }
  }

  function evaluateAllTweets() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      requestInterceptorSync();
    }

    const entries = [];
    const tweets = document.querySelectorAll(SELECTORS.TWEET);

    if (!settings.enabled) {
      for (const tweetEl of tweets) {
        if (
          tweetEl.parentElement &&
          tweetEl.parentElement.closest(SELECTORS.TWEET)
        ) {
          continue;
        }
        unhideTweet(tweetEl);
        const parsed = parseTweetDom(tweetEl);
        stampDebugAttributes(tweetEl, parsed, "disabled");
      }
      removeAllQuickBlockButtons();
      return;
    }

    for (const tweetEl of tweets) {
      // Skip nested quoted articles that are inside a parent tweet article
      if (
        tweetEl.parentElement &&
        tweetEl.parentElement.closest(SELECTORS.TWEET)
      ) {
        continue;
      }

      const parsed = parseTweetDom(tweetEl);
      const key = getTweetKey(tweetEl, parsed.authorHandle, parsed.text);
      const isPeeked = peeked.get(tweetEl) === key;
      if (isPeeked) {
        tweetEl.querySelector(".xs-block-btn")?.remove();
        tweetEl.removeAttribute(ATTRS.BTN_INJECTED);
        injectWhitelistButton(tweetEl, parsed.authorHandle);
      } else {
        tweetEl.querySelector(".xs-whitelist-btn")?.remove();
        injectQuickBlockButton(tweetEl, parsed.authorHandle);
      }

      const decision = evaluateTweet(parsed, { settings, handleSet, whitelistSet });

      stampDebugAttributes(
        tweetEl,
        parsed,
        decision.hide ? `hide:${decision.reason || "filtered"}` : "allow"
      );

      if (decision.hide) {
        applyHiddenState(tweetEl, decision, key);
        if (!reported.has(key)) {
          reported.add(key);
          entries.push({ key, reason: decision.reason });
          if (reported.size > CACHE_LIMITS.MAX_COUNTED_TWEETS) {
            reported.delete(reported.values().next().value);
          }
        }
      } else {
        unhideTweet(tweetEl);
      }
    }

    if (entries.length) return publishHidden(entries);
  }

  function requestInterceptorSync() {
    try {
      window.postMessage(
        { source: REQUEST_SOURCE, type: REQUEST_TYPE },
        "*"
      );
    } catch (_) {}
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    const runScan = () => {
      scanScheduled = false;
      scanFrame = null;
      evaluateAllTweets();
    };
    if (document.hidden) {
      setTimeout(runScan, 50);
    } else {
      scanFrame = requestAnimationFrame(runScan);
    }
  }

  // Receive passive user metadata from MAIN-world interceptor
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (
      !data ||
      data.source !== MESSAGE_SOURCE ||
      data.type !== MESSAGE_TYPE ||
      !Array.isArray(data.users) ||
      data.users.length === 0
    ) {
      return;
    }

    userCache = mergeUsersIntoCache(userCache, data.users, Date.now());
    if (initialized) scheduleScan();
  });

  async function loadState() {
    const data = await chrome.storage.local.get([
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.BLOCKED_HANDLES,
      STORAGE_KEYS.WHITELISTED_HANDLES,
    ]);

    settings = normalizeSettings(data[STORAGE_KEYS.SETTINGS]);
    handleSet = new Set(normalizeHandleList(data[STORAGE_KEYS.BLOCKED_HANDLES]));
    whitelistSet = new Set(normalizeHandleList(data[STORAGE_KEYS.WHITELISTED_HANDLES]));
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    let shouldReevaluate = false;

    if (changes[STORAGE_KEYS.SETTINGS]) {
      settings = normalizeSettings(changes[STORAGE_KEYS.SETTINGS].newValue);
      shouldReevaluate = true;
    }
    if (changes[STORAGE_KEYS.BLOCKED_HANDLES]) {
      handleSet = new Set(normalizeHandleList(changes[STORAGE_KEYS.BLOCKED_HANDLES].newValue));
      shouldReevaluate = true;
    }

    if (changes[STORAGE_KEYS.WHITELISTED_HANDLES]) {
      whitelistSet = new Set(normalizeHandleList(changes[STORAGE_KEYS.WHITELISTED_HANDLES].newValue));
      shouldReevaluate = true;
    }

    if (shouldReevaluate && initialized) {
      evaluateAllTweets();
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "getStats" && msg?.type !== "rescan") return false;
    (async () => {
      if (msg.type === "rescan") await evaluateAllTweets();
      const data = await chrome.storage.local.get(STORAGE_KEYS.CUMULATIVE_STATS);
      sendResponse({ ok: true, stats: data[STORAGE_KEYS.CUMULATIVE_STATS] || createEmptyStats() });
    })().catch(() => sendResponse({ ok: false }));
    return true;
  });

  async function init() {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", init, { once: true });
      return;
    }
    await loadState();
    initialized = true;
    // Replay any GraphQL users intercepted before this content script attached
    requestInterceptorSync();
    evaluateAllTweets();

    window.addEventListener("popstate", () => {
      scheduleScan();
    });

    // A tab can be backgrounded after scheduling a frame. Chromium suspends
    // that frame, so transfer the pending scan to the hidden-tab timer.
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden || scanFrame === null) return;
      cancelAnimationFrame(scanFrame);
      scanFrame = null;
      scanScheduled = false;
      scheduleScan();
    });

    const observer = new MutationObserver(() => {
      scheduleScan();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  init();
})();
