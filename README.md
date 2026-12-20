<p align="center">
  <img src="extension/icons/icon128.png" alt="X Shield logo" width="128">
</p>

# X Shield

X Shield hides spam, paid shills, and low-signal clutter on X in Chrome. Filtering happens locally, with no server or tracking.

- Filters for follower ratios, follow farms, low reach, bio hashtags and links, decorative symbols, and media spam.
- An editable [827-account default blocklist](BLOCKLIST.md) hides matching authors, retweeters, and quoted accounts.
- Toggle filters, quick-block accounts, search the blocklist, and import or export settings in the popup or side panel.

## Install with an AI Agent

Give your coding agent this README or the repository URL and paste:

```text
Clone https://github.com/dev0xx-labs/x-shield.git, run npm run build, and help me load the extension into Chrome. The unpacked extension folder is <clone directory>/extension. Tell me when to enable Developer mode at chrome://extensions and click Load unpacked to select that folder.
```

Node.js 20 or later is needed for validation; the extension itself needs no build. Chrome may require you to perform the Developer mode and Load unpacked steps yourself.

## Install Manually

1. Clone or download this repository and extract it.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** and click **Load unpacked**.
4. Select the repository's `extension/` folder.

## Default Blocklist

The 827 accounts come from the public crowdsourced [@ZachXBTlist](https://t.me/ZachXBTlist) snapshot of 2026-12-20. It includes reported scammers, shillers, projects, engagement farms and accounts appearing on leaked sheets; the leaks are unverified. Hacked legitimate protocols, questionable reports, general noise and specified false positives are excluded. See [BLOCKLIST.md](BLOCKLIST.md) for sources and details. Search and remove or add accounts in the Blocklist tab; removals persist locally.

## Privacy & License

Filtering and storage are local; the extension makes no network calls. [MIT license](LICENSE).
