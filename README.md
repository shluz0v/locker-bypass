# Locker Bypass

A modular Tampermonkey userscript for bypassing client-side ad-link lockers such as LootLabs and Unlockr. It finds and decodes the destination locally in your browser using Base64 and cycling XOR—without external APIs or server requests.

## How LootLabs Extraction Works

The LootLabs extractor checks these sources in priority order:

1. **Inline script regex:** scans inline `<script>` tags for direct assignments such as `p['PUBLISHER_LINK']`, `p["PUBLISHER_LINK"]`, or `p.PUBLISHER_LINK`. Because it reads the script text, it also works when `p` is declared with block-scoped `let` or `const`.
2. **Full config object:** if no direct assignment is found, parses a `p = { ... }` object to retain `PUBLISHER_LINK` and other config values.
3. **Legacy global:** checks `window.p`, which is available for legacy `var p` declarations.
4. **Body data attributes:** checks `data-*` attributes on `document.body` for a JSON config containing `PUBLISHER_LINK`.

The core library also checks common global config names and, when accessible, the parent frame as additional fallbacks.

## Nested `cc` Destination

LootLabs may expose a `PUBLISHER_LINK` that leads to a locker URL containing a `cc` query parameter rather than directly to the final destination. The scripts decode that parameter as Base64 JSON and use its `link` field, falling back to `url`. Non-HTTP(S) destinations and malformed or incomplete payloads are rejected.

The same handling runs at document start when the current page URL already contains a usable `cc` parameter, so it does not need to wait for page configuration or scan the DOM. The resulting destination still goes through the redirect loop guards below. The core library exports `unwrapCcParam()` for reuse, and the userscripts expose `LockerBypass.peek(url)` as a read-only way to inspect a URL's decoded `cc` destination.

## Features

- Decodes `PUBLISHER_LINK` with client-side Base64 and cycling XOR; decoding works offline and makes no server requests.
- Unwraps LootLabs `cc` query parameters containing a Base64-encoded JSON destination.
- Extracts Unlockr codes from page input fields or URL parameters.
- Watches for server-side completion signals: an enabled unlock button, “Mission complete” text, or a URL received through `postMessage`.
- Retries for single-page applications (SPAs) where page configuration loads later.
- Sends desktop notifications through `GM_notification` or the Web Notifications API when available.
- Supports modular provider registration with `registerProvider()` in `locker-bypass-core.js`.

## Installation

### One-click Raw GitHub install

Open the [main userscript](https://raw.githubusercontent.com/shluz0v/locker-bypass/main/locker-bypass.user.js). Tampermonkey should offer to install it.

### Manual installation

1. Open Tampermonkey and choose **Create a new script**.
2. Copy the contents of `locker-bypass.user.js` into the editor.
3. Save with **Ctrl + S**.

The main userscript is self-contained and does **not** load `locker-bypass-core.js` with `@require`; the core is a separate reusable library.

The default `@match` rules cover the domains listed below. To add a domain, add a matching `// @match` line to the userscript metadata header, for example:

```javascript
// @match        *://example.com/*
// @match        *://*.example.com/*
```

## Supported Domains (Default)

- `loot-reward.com` and subdomains
- `lootlabs.com` and subdomains
- `unlockr.app` and subdomains
- `web.unlockr.app`

## Redirect Loop Guards

Before redirecting, the guard requires all of the following:

1. The target parses with `new URL()` and uses exactly `http://` or `https://`.
2. The target is not a locker domain: `loot-reward.com`, `lootlabs.com`, `unlockr.app`, or `web.unlockr.app` (including subdomains).
3. The target is not the current page URL.
4. The per-session `sessionStorage` counter allows another redirect to that exact target URL.

The guard fails closed if session storage cannot be read or updated. Redirect checks run when the redirect guard is enabled.

## Redirect Configuration

| Option | Default | Description |
|---|---:|---|
| `dryRun` / `DRY_RUN` | `false` | Log the target without redirecting. |
| `redirectGuard` / `REDIRECT_GUARD` | `true` | Enable all redirect loop guards. |
| `maxRedirectsPerUrl` / `MAX_REDIRECTS_PER_URL` | `1` | Maximum redirects to one unique target URL per session. |

Change `dryRun` or `DRY_RUN` directly in the script configuration when testing.

## Debugging

Enable debug logging in the userscript configuration where available, then inspect the browser console. Extraction logs identify the source:

- `[LockerBypass] Found PUBLISHER_LINK in inline script via regex: ...`
- `[LockerBypass] Found full config object in script...`
- `[LockerBypass] Found PUBLISHER_LINK in window.p...`
- `[LockerBypass] Found PUBLISHER_LINK in body data attribute`

If no source matches, the core library logs a diagnostic beginning with `[LockerBypass] PUBLISHER_LINK not found`.

Redirect-related logs include `Decoded target URL: ...`, `[DRY RUN] Would redirect to: ...`, `Redirect blocked by guard`, `Redirect guard: target is a locker domain`, and `Fallback target URL: ...`. Some messages are emitted only when debug logging is enabled; guard warnings are written to the console directly.

## Core Library

`locker-bypass-core.js` exports `LockerBypass`, `registerProvider()`, provider lookup helpers, and the LootLabs decoder. Example:

```javascript
import { LockerBypass, registerProvider, decodeLootLabsLink } from './locker-bypass-core.js';

registerProvider({
  name: 'custom',
  urlPatterns: [/custom-lock\.example/],
  extractConfig: () => window.customConfig,
  decode: (encoded, offset) => decodeLootLabsLink(encoded, offset),
  keyOffset: 5,
});

const bypass = new LockerBypass({ autoRedirect: true, debug: true });
await bypass.init();
```

## Security and Limitations

The userscript reads locker configuration already present in the page and decodes it locally; it does not send data to an external API. Decoding cannot satisfy a destination that requires a session or token created by completing server-side tasks. Changes to the locker’s encoding may also require an update.
