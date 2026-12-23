# Universal Locker Bypass

A modular Tampermonkey userscript that bypasses LootLabs and similar client-side ad-link lockers by decoding the `PUBLISHER_LINK` locally in the browser, with a fallback for server-side validation scenarios.

## How It Works

### The Encoding Scheme

LootLabs (loot-reward.com) and similar lockers use a simple but effective client-side encoding for the target URL:

1. **Base64 encode** the target URL
2. **Prepend a 5-byte XOR key** (typically `21913` - the first 5 chars of the base64)
3. **XOR the rest** of the base64 data with the key (cycling)
4. **Base64 encode** the result → this becomes `PUBLISHER_LINK`

### The Decoding Algorithm

```javascript
function decodePublisherLink(encoded, keyOffset = 5) {
  // 1. Base64 decode
  const decoded = atob(encoded);
  const bytes = new Uint8Array([...decoded].map(c => c.charCodeAt(0)));

  // 2. Extract key (first keyOffset bytes)
  const key = bytes.slice(0, keyOffset);

  // 3. XOR the data with key (cycling)
  const data = bytes.slice(keyOffset);
  const result = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    result[i] = data[i] ^ key[i % key.length];
  }

  // 4. Convert to string
  return String.fromCharCode(...result);
}
```

### Example

**Encoded `PUBLISHER_LINK`:** `<example encoded payload>`

**Decoded URL:** `https://example.com/target`

## Files

| File | Description |
|------|-------------|
| `locker-bypass.user.js` | **Main Tampermonkey userscript** (self-contained, ~3KB) |
| `locker-bypass-core.js` | **Core library** (modular, reusable, with TypeScript-style JSDoc) |
| `lootlab-bypass.user.js` | Simplified single-provider version |

## Installation

### Tampermonkey (Recommended)

1. Install [Tampermonkey](https://www.tampermonkey.net/) browser extension
2. Click the Tampermonkey icon → "Create a new script"
3. Copy the contents of `locker-bypass.user.js` and paste
4. Save (Ctrl+S)

The main userscript is self-contained and does not use an `@require` directive. `locker-bypass-core.js` is a separate reusable library.

### Manual Installation

The userscript runs on these domains by default:
- `loot-reward.com` and subdomains
- `lootlabs.com` and subdomains
- `unlockr.app` and subdomains
- `web.unlockr.app`

To add more domains, edit the `@match` lines in the userscript header.

## Supported Providers

| Provider | Domains | Key Offset | Status |
|----------|---------|------------|--------|
| LootLabs | `loot-reward.com`, `lootlabs.com` | 5 | ✅ Full support |
| Unlockr | `unlockr.app`, `web.unlockr.app` | 5 | ✅ Full support |
| Generic | Any (fallback) | 5 | ✅ Basic support |

### Adding Custom Providers

Edit the `providers` array in the userscript:

```javascript
providers.push({
  name: 'myprovider',
  urlPatterns: [/my-locker\.com/],
  keyOffset: 5,
  extractConfig() {
    // Return config object with PUBLISHER_LINK
    return window.myConfig || null;
  },
  extractCode() {
    // Optional: extract unlocker code from page
    return document.querySelector('#code')?.value || null;
  },
  setupFallback(onUnlock) {
    // Optional: observe for server-side completion
    const btn = document.getElementById('unlockBtn');
    if (btn) {
      new MutationObserver(() => {
        if (!btn.disabled) onUnlock();
      }).observe(btn, { attributes: true, attributeFilter: ['disabled'] });
    }
  },
});
```

## Configuration

Modify `CONFIG` object in the userscript:

```javascript
const CONFIG = {
  autoRedirect: true,    // Automatically redirect to decoded URL
  notify: true,          // Show desktop notifications
  debug: false,          // Enable console logging
  maxRetries: 10,        // Max retry attempts for SPAs
  retryDelay: 2000,      // Delay between retries (ms)
};
```

## Fallback Mechanism

When client-side decoding fails (e.g., server-side validation required):

1. **Observes unlock button** - Watches for `disabled` attribute removal
2. **Watches "Mission complete" text** - Detects when tasks are done
3. **Listens for postMessage** - Catches URLs sent from iframes
4. **Periodic retry** - Re-attempts decoding every 2 seconds (configurable)

This handles scenarios where:
- The locker requires task completion before revealing the link
- The link is only provided after server-side verification
- The page is a Single Page Application (SPA) with dynamic content

## API Reference (Core Library)

The `locker-bypass-core.js` exports a full-featured API:

```javascript
import { LockerBypass, registerProvider, decodeLootLabsLink } from './locker-bypass-core.js';

// Simple one-liner
const url = decodeLootLabsLink(encodedLink);

// Full control
const bypass = new LockerBypass({
  autoRedirect: true,
  notify: true,
  debug: true,
  onSuccess: (result) => console.log('Success:', result.url),
  onError: (result) => console.error('Failed:', result.error),
});

await bypass.init();
```

### Registering Custom Providers

```javascript
import { registerProvider } from './locker-bypass-core.js';

registerProvider({
  name: 'custom',
  urlPatterns: [/custom-lock\.com/],
  extractConfig: () => window.config,
  decode: (encoded, offset) => decodeXorLink(encoded, offset),
  keyOffset: 5,
  extractCode: () => document.getElementById('code')?.value,
  setupFallback: (onUnlock) => { /* ... */ },
});
```

## Technical Details

### Why This Works

The locker serves the encoded URL in the page's JavaScript config (`window.p.PUBLISHER_LINK`). Since this is client-side, we can:

1. Extract the config before the locker UI fully loads
2. Decode locally without any server requests
3. Redirect immediately, bypassing all tasks/ads

### Limitations

- **Server-side validation**: If the target URL requires a valid session/token from completing tasks, simple decoding won't work. The fallback observer handles this by waiting for the unlock signal.
- **Dynamic keys**: If the key offset changes, update `keyOffset` in the provider config.
- **Obfuscation updates**: If the locker changes encoding, the decoder may need updates.

### Security Notes

- This userscript only reads data already present in the page
- No external requests are made (except optional `GM_notification`)
- No data is collected or transmitted
- Works entirely offline once loaded

## Debugging

Enable debug mode:
```javascript
const CONFIG = { debug: true, ... };
```

Then check console for:
```
[LockerBypass] Provider: lootlabs
[LockerBypass] Config keys: ['CDN_DOMAIN', 'TID', 'PUBLISHER_LINK', ...]
[LockerBypass] Decoded: https://loot-reward.com/t?cc=...
[LockerBypass] Redirecting...
```

## License

MIT License - Feel free to use, modify, and distribute.

## Contributing

1. Fork the repository
2. Add support for new locker providers
3. Submit a pull request

### Provider Contribution Template

```javascript
providers.push({
  name: 'provider-name',
  urlPatterns: [/domain\.com/],
  keyOffset: 5,
  extractConfig() { /* ... */ },
  extractCode() { /* ... */ },
  setupFallback(onUnlock) { /* ... */ },
});
```