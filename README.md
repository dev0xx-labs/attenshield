# X Shield

A zero-auth, zero-backend, local-storage **Attention Protection Layer for X (Twitter)** built as a Manifest V3 Chrome extension.

Revived from `TellrBot/tellr-shield` with all authentication, remote APIs, encryption keys, and external branding removed. Everything runs 100% locally in your browser via `chrome.storage.local`.

## Features

- **Manual Blocklist (Accounts & Display Names)**
  - Block handles (`@username`, case-insensitive, `@` stripped) across tweet authors, retweeters, and quoted tweets.
  - Block display names / substrings (case-insensitive) across authors and quoted tweets.
  - Subtle in-feed quick-block shield button on every tweet for one-click blocking & hiding.
  - Searchable popup UI with batch add, remove, and JSON backup import/export.
- **Configurable AI-Slop Filters** (all enabled by default, toggleable in popup)
  - **Following > Followers**: Hides tweets from any account (verified or unverified) with a negative follow ratio.
  - **Unverified + Low Followers**: Hides tweets from unverified accounts below a configurable follower threshold (default `400`).
  - **Bio Hashtags**: Hides tweets from any account (verified or unverified) whose profile bio contains a `#hashtag` (excluding URL fragments, `C#`, and pure numeric tags like `#1`).
  - **Weird Symbols & Fancy Unicode**: Detects Mathematical Alphanumeric fancy fonts (`U+1D400–U+1D7FF`), enclosed alphanumerics & keycap bullets, combining-mark/zalgo spam, box-drawing/block art, decorative arrow/dingbat/emoji-bullet spam in tweet text or author display names (with configurable threshold).
  - **Image Posts + Weird Symbols**: Stricter symbol sensitivity on tweets with attached media/cards (`tweetPhoto`, `card.wrapper`, `pbs.twimg.com/media`) and image alt-text while preserving normal human photos and casual emojis.
- **Zero-Backend Follower & Verification Extraction**
  - A passive, read-only `MAIN`-world content script (`document_start`) inspects X's own GraphQL `fetch`/`XHR` responses without modifying requests or responses.
  - Extracts both modern `user_results.result.core` and legacy `user_results.result.legacy` shapes plus verification flags (`is_blue_verified`, `verification.verified`, `legacy.verified`, `legacy.verified_type`) into a bounded LRU + TTL cache in `chrome.storage.local`.
  - Reads DOM verified badges (`svg[data-testid="icon-verified"]`) directly for instant verification fallback.
- **Safe Timeline Hiding & Live Controls**
  - **Hard Hide** (default): Collapses matching tweets completely without detaching React's virtualized DOM nodes.
  - **Collapsed Peek** (optional): Replaces hidden tweets with a subtle one-line reason bar and temporary `Peek` button.
  - **Live Stats**: Per-tab hidden counter on the toolbar badge + breakdown by reason (`Blocklist`, `Ratio`, `Low Followers`, `Bio Hashtag`, `Symbols`, `Image+Symbols`).
  - **Instant Reactivity**: All toggle, threshold, mode, and blocklist changes apply immediately to open X tabs without refreshing.
  - Optional Chrome Side Panel mode.

## Install Unpacked Extension

1. Open `chrome://extensions` in Chrome or Chromium.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` directory in this repository.

## Development & Verification

Zero runtime dependencies (Node.js >= 20 required for tests and scripts):

```sh
# Validate manifest, JS syntax, and zero legacy/backend strings
npm run build

# Regenerate 16/48/128 PNG icons
npm run icons

# Run unit tests (filters, GraphQL extractor, storage/cache)
npm run test:unit

# Run Chromium mock-DOM extension E2E verification (runs strictly on 127.0.0.1, never opens X)
npm run test:browser

# Run all tests
npm test
```

## Project Layout

```text
extension/
├── manifest.json       # MV3 manifest (permissions: storage, sidePanel)
├── background.js       # Service worker: per-tab badge & sidePanel preference
├── interceptor.js      # MAIN-world passive fetch/XHR GraphQL interceptor
├── content.js          # Isolated content script: DOM parsing, filtering, quick-block UI
├── styles.css          # Hard-hide, optional peek bar, and quick-block button styles
├── popup.html/css/js   # Minimal dark-mode popup & side panel UI
├── icons/              # Generated 16/48/128 PNG icons
└── lib/
    ├── defaults.js     # Settings schema & normalization
    ├── filters.js      # Blocklist, ratio, follower, weird-symbol, and image+symbol rules
    ├── graphql.js      # Recursive X GraphQL user metadata extractor
    └── storage.js      # Normalization, JSON import/export, bounded LRU+TTL cache
scripts/
├── generate-icons.mjs
└── validate-extension.mjs
tests/
├── filters.test.mjs
├── graphql.test.mjs
├── storage.test.mjs
└── browser.test.mjs
```
