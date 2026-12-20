<p align="center">
  <img src="assets/banner.png" alt="Attenshield hides spam and paid shills on X. 827 accounts filtered by default, 100% local, zero tracking." width="100%">
</p>

Attenshield reduces attention waste on X by hiding spam, paid shills, and engagement clutter locally in Chrome. There is no server or tracking.

- Filters for follower ratios, follow farms, low reach, bio hashtags and links, decorative symbols, and media spam.
- An editable [827-account default blocklist](BLOCKLIST.md) hides matching authors, retweeters, and quoted accounts.
- Toggle filters, quick-block accounts, search the blocklist, and import or export settings in the popup or side panel.

## Install with an AI Agent

Give your coding agent this README or the repository URL and paste:

```text
Clone https://github.com/dev0xx-labs/attenshield.git, run npm run build, and help me load the extension into Chrome. The unpacked extension folder is attenshield/extension inside the clone location. Tell me when to enable Developer mode at chrome://extensions and click Load unpacked to select that folder.
```

Node.js 20 or later is needed for validation; the extension itself needs no build. Chrome may require you to perform the Developer mode and Load unpacked steps yourself.

## Install Manually

1. Clone or download this repository and extract it.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** and click **Load unpacked**.
4. Select the `attenshield/extension/` folder in the downloaded repository.

## Default Blocklist

The 827 accounts come from the public crowdsourced [@ZachXBTlist](https://t.me/ZachXBTlist) snapshot of 2026-12-20. It includes reported scammers, shillers, projects, engagement farms and accounts appearing on leaked sheets; the leaks are unverified. Hacked legitimate protocols, questionable reports, general noise and specified false positives are excluded. See [BLOCKLIST.md](BLOCKLIST.md) for sources and details. Search and remove or add accounts in the Blocklist tab; removals persist locally.

## X Terms of Service

[X’s Terms of Service](https://x.com/tos) prohibit crawling or scraping without prior written consent, accessing the service outside its published interfaces, circumventing technical controls, and disrupting or placing an undue burden on the service. X’s [automation rules](https://help.x.com/en/rules-and-policies/x-automation) also restrict automated actions, spam, non-API website automation, and bypassing rate limits; they do not ban every automated action.

- **Display filtering:** Attenshield hides matching posts in the browser DOM, like a client-side content filter. It inspects DOM content and GraphQL responses already loaded during normal browsing; whether that inspection is considered scraping under X’s terms is not established here.
- **Local data:** Profile metadata and post content are processed in memory and are not saved to disk. Hidden-count deduplication keys are stored as SHA-256 hashes; earlier stored profile caches are removed and legacy keys are hashed on upgrade. The optional backup exports settings and blocked handles.
- **Account actions:** Attenshield does not call X block, mute, report, like, follow or other write endpoints, and does not click X’s controls. Its local blocklist does not change your X account’s block or mute lists.
- **Network:** Attenshield makes no extra requests to X and sends no data to an external server; it reads the bundled blocklist from an extension-local URL.

This describes the extension’s technical behavior, not legal advice or a guarantee of compliance; consult [X’s Terms of Service](https://x.com/tos).

## Privacy & License

Filtering is local; no post content or profile metadata is saved to disk, and the extension makes no external network calls. Settings, blocked handles, counts and hashed deduplication keys are stored locally. [MIT license](LICENSE).
