/**
 * Locker Bypass Core Library
 * Modular, provider-agnostic client-side ad-link locker bypass
 *
 * @module locker-bypass
 * @version 1.0.0
 */

// ============================================================
// Type Definitions (JSDoc)
// ============================================================
/**
 * @typedef {Object} LockerConfig
 * @property {string} PUBLISHER_LINK - Base64 encoded target URL
 * @property {string} [KEY] - Optional decryption key
 * @property {string} [CDN_DOMAIN] - CDN domain
 * @property {number} [TID] - Task ID
 * @property {string} [INCENTIVE_AVATAR] - Avatar URL
 * @property {string} [PUBLISHER_NAME] - Publisher name
 * @property {string} [PUBLISHER_TITLE] - Publisher title
 * @property {Array} [SOCIAL_LINKS] - Social links
 * @property {boolean} [SHOW_UNLOCKER] - Show unlocker
 * @property {string} [LOCK_TIMER] - Lock timer
 */

/**
 * @typedef {Object} DecodedResult
 * @property {string} url - Decoded target URL
 * @property {string} [code] - Unlocker code if found
 * @property {string} provider - Provider name
 * @property {boolean} success - Whether decoding succeeded
 */

/**
 * @typedef {Object} ProviderConfig
 * @property {string} name - Provider name
 * @property {RegExp[]} urlPatterns - URL patterns to match
 * @property {Function} extractConfig - Function to extract config from page
 * @property {Function} decode - Function to decode the link
 * @property {number} [keyOffset] - XOR key offset (default: 5)
 * @property {Function} [extractCode] - Optional function to extract unlocker code
 * @property {Function} [setupFallback] - Optional fallback setup
 */

// ============================================================
// Utility Functions
// ============================================================

/**
 * Safe base64 decode with URL-safe support
 * @param {string} str - Base64 string
 * @returns {string} Decoded string
 */
function safeAtob(str) {
  try {
    return atob(str);
  } catch {
    const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    return atob(padded);
  }
}

/**
 * XOR decode with cyclic key
 * @param {Uint8Array} data - Data to decode
 * @param {Uint8Array} key - XOR key
 * @returns {string} Decoded string
 */
function xorDecode(data, key) {
  const result = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    result[i] = data[i] ^ key[i % key.length];
  }
  return String.fromCharCode(...result);
}

/**
 * Convert string to Uint8Array
 * @param {string} str - Input string
 * @returns {Uint8Array} Byte array
 */
function stringToBytes(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i);
  }
  return bytes;
}

/**
 * Deep clone object
 * @template T
 * @param {T} obj - Object to clone
 * @returns {T} Cloned object
 */
function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Debounce function
 * @param {Function} fn - Function to debounce
 * @param {number} ms - Milliseconds
 * @returns {Function} Debounced function
 */
function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// ============================================================
// Provider: LootLabs / loot-reward.com
// ============================================================

/**
 * Extract LootLabs config from page
 * @returns {LockerConfig|null}
 */
function extractLootLabsConfig() {
  // 1. Scan inline scripts for PUBLISHER_LINK assignment
  // Works regardless of variable name: p, t, config, data, etc.
  // Matches: ANY_VAR['PUBLISHER_LINK'] = '...', ANY_VAR["PUBLISHER_LINK"] = "...", ANY_VAR.PUBLISHER_LINK = '...'
  const linkPatterns = [
    // Bracket notation with any variable name
    /\b(\w+)\s*\[\s*['"]PUBLISHER_LINK['"]\s*\]\s*=\s*['"]([^'"]+)['"]/,
    // Dot notation with any variable name
    /\b(\w+)\s*\.\s*PUBLISHER_LINK\s*=\s*['"]([^'"]+)['"]/,
  ];

  // Also look for full object assignments with any variable name
  const objectPatterns = [
    /let\s+(\w+)\s*=\s*(\{[\s\S]*?\});/,
    /var\s+(\w+)\s*=\s*(\{[\s\S]*?\});/,
    /const\s+(\w+)\s*=\s*(\{[\s\S]*?\});/,
    /(\w+)\s*=\s*(\{[\s\S]*?\});/,
  ];

  const scripts = document.querySelectorAll('script');
  for (const script of scripts) {
    const content = script.textContent || '';
    if (!content.includes('PUBLISHER_LINK')) continue;

    // 2a. Try direct assignment patterns first (most reliable)
    for (const pattern of linkPatterns) {
      const match = content.match(pattern);
      if (match) {
        const varName = match[1];
        const link = match[2];
        console.log(`[LockerBypass] Found PUBLISHER_LINK in inline script via ${varName}['PUBLISHER_LINK'] assignment`);
        return { PUBLISHER_LINK: link };
      }
    }

    // 2b. Try to extract full config object (for other config values)
    for (const pattern of objectPatterns) {
      const match = content.match(pattern);
      if (match) try {
        const varName = match[1];
        const obj = new Function('return ' + match[2])();
        if (obj.PUBLISHER_LINK) {
          console.log(`[LockerBypass] Found full config object in script (variable: ${varName})`);
          return obj;
        }
      } catch {}
    }
  }

  // 3. Check window.p for legacy var declarations
  if (window.p && window.p.PUBLISHER_LINK) {
    console.log('[LockerBypass] Found PUBLISHER_LINK in window.p (global var)');
    return window.p;
  }

  // 4. Check data attributes on body
  const body = document.body;
  if (body) {
    for (const attr of body.attributes) {
      if (attr.name.startsWith('data-') && attr.value.includes('PUBLISHER_LINK')) {
        try {
          const config = JSON.parse(attr.value);
          if (config.PUBLISHER_LINK) {
            console.log('[LockerBypass] Found PUBLISHER_LINK in body data attribute');
            return config;
          }
        } catch {}
      }
    }
  }

  // Additional fallback: common global variable names
  const commonGlobals = ['p', 'pageConfig', 'lockerConfig', 'llConfig', 'data', 'config', 't', 'settings'];
  for (const name of commonGlobals) {
    if (window[name] && window[name].PUBLISHER_LINK) {
      console.log(`[LockerBypass] Found PUBLISHER_LINK in window.${name} (global)`);
      return window[name];
    }
  }

  // 4. Check if we're in an iframe/embedded page (like t.htm) and try parent
  try {
    if (window.parent && window.parent !== window) {
      if (window.parent.p && window.parent.p.PUBLISHER_LINK) {
        console.log('[LockerBypass] Found PUBLISHER_LINK in parent window.p');
        return window.parent.p;
      }
      // Also scan parent scripts
      const parentScripts = window.parent.document.querySelectorAll('script');
      for (const script of parentScripts) {
        const content = script.textContent || '';
        if (!content.includes('PUBLISHER_LINK')) continue;
        for (const pattern of linkPatterns) {
          const match = content.match(pattern);
          if (match) {
            console.log('[LockerBypass] Found PUBLISHER_LINK in parent window script');
            return { PUBLISHER_LINK: match[2] };
          }
        }
      }
    }
  } catch {}

  // 5. Final diagnostic log (only once, not on every retry)
  if (!window._lockerBypassLogged) {
    window._lockerBypassLogged = true;
    console.warn('[LockerBypass] PUBLISHER_LINK not found. Checked: window.p, inline scripts (direct assignment & full object), common globals (p, pageConfig, lockerConfig, llConfig, data, config, t, settings), parent window. Page may use a different variable name or load config dynamically.');
  }
  return null;
}

/**
 * Decode LootLabs PUBLISHER_LINK
 * @param {string} encoded - Encoded link
 * @param {number} keyOffset - Key offset
 * @returns {string|null} Decoded URL
 */
function decodeLootLabsLink(encoded, keyOffset = 5) {
  try {
    const decoded = safeAtob(encoded);
    const bytes = stringToBytes(decoded);
    if (bytes.length <= keyOffset) return null;

    const key = bytes.slice(0, keyOffset);
    const data = bytes.slice(keyOffset);
    const url = xorDecode(data, key);

    if (!url.startsWith('http://') && !url.startsWith('https://')) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Unwrap a Base64-encoded `?cc=` JSON parameter.
 *
 * LootLabs' XOR-decoded PUBLISHER_LINK frequently points straight back at the
 * locker itself (https://loot-reward.com/t?cc=...). The real destination lives
 * in the `cc` query param: base64(JSON) with a `link` (or `url`) field, e.g.
 *   { title, tid, cd, domain, link: 'https://hosters.online-fix.me:2053/...' }
 *
 * @param {string} urlStr - URL that may carry a `cc` parameter
 * @param {Function} [logger] - Optional debug logger
 * @returns {string|null} Final http(s) destination, or null if there is no
 *                        usable `cc` parameter
 */
function unwrapCcParam(urlStr, logger) {
  const log = typeof logger === 'function' ? logger : () => {};
  if (!urlStr || typeof urlStr !== 'string') return null;

  // Accept protocol-relative and absolute forms; resolve against the page
  let parsed;
  try {
    parsed = new URL(urlStr, typeof window !== 'undefined' ? window.location.href : undefined);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  // URLSearchParams already URL-decodes the value
  const cc = parsed.searchParams.get('cc');
  if (!cc) return null;

  let raw;
  try {
    // Strip whitespace/newlines that some encodings smuggle in
    raw = safeAtob(cc.replace(/\s+/g, ''));
  } catch {
    log('cc param is not valid Base64');
    return null;
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    log('cc param decoded but is not JSON');
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  // Prefer `link`, fall back to `url`. `domain` is only a CDN host, not a target.
  const link = data.link || data.url;
  if (!link || typeof link !== 'string') {
    log('cc param JSON has no link/url field. Keys:', Object.keys(data));
    return null;
  }
  if (!/^https?:\/\//i.test(link)) {
    log('cc param link is not http(s):', link);
    return null;
  }
  return link;
}

/**
 * Extract unlocker code from page
 * @returns {string|null}
 */
function extractLootLabsCode() {
  const inputs = document.querySelectorAll('input[id^="unlockerCode"], input[name*="code" i], .code-box');
  if (inputs.length > 0) {
    return Array.from(inputs).map(i => i.value).join('');
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('code') || params.get('unlock_code') || null;
}

/**
 * Setup fallback observer for LootLabs
 * @param {Function} onUnlock - Callback when unlocked
 */
function setupLootLabsFallback(onUnlock) {
  const unlockBtn = document.getElementById('unlockBtn');
  if (unlockBtn) {
    const observer = new MutationObserver(() => {
      if (!unlockBtn.disabled) {
        observer.disconnect();
        onUnlock();
      }
    });
    observer.observe(unlockBtn, { attributes: true, attributeFilter: ['disabled'] });
  }

  const readyText = document.getElementById('readyText');
  if (readyText) {
    const observer = new MutationObserver(() => {
      if (readyText.classList.contains('show') || readyText.style.display !== 'none') {
        observer.disconnect();
        onUnlock();
      }
    });
    observer.observe(readyText, { attributes: true, attributeFilter: ['class', 'style'] });
  }

  window.addEventListener('message', (event) => {
    if (event.data?.url && event.data.url.startsWith('http')) {
      onUnlock(event.data.url);
    }
  });
}

// ============================================================
// Provider: Generic Base64+XOR (for similar lockers)
// ============================================================

/**
 * Generic config extractor - looks for common patterns
 * @returns {LockerConfig|null}
 */
function extractGenericConfig() {
  const candidates = ['p', 'pageConfig', 'lockerConfig', 'llConfig', 'data', 'config'];
  for (const name of candidates) {
    if (window[name] && window[name].PUBLISHER_LINK) return window[name];
    if (window[name] && window[name].publisherLink) return window[name];
    if (window[name] && window[name].targetUrl) return { PUBLISHER_LINK: window[name].targetUrl };
  }
  return null;
}

/**
 * Generic decoder - tries multiple key offsets
 * @param {string} encoded - Encoded link
 * @param {number} keyOffset - Key offset
 * @returns {string|null}
 */
function decodeGenericLink(encoded, keyOffset = 5) {
  return decodeLootLabsLink(encoded, keyOffset);
}

// ============================================================
// Provider Registry
// ============================================================

/** @type {Map<string, ProviderConfig>} */
const providers = new Map();

/**
 * Register a provider
 * @param {ProviderConfig} provider
 */
function registerProvider(provider) {
  providers.set(provider.name, provider);
}

/**
 * Get provider by name
 * @param {string} name
 * @returns {ProviderConfig|undefined}
 */
function getProvider(name) {
  return providers.get(name);
}

/**
 * Detect provider from URL
 * @returns {ProviderConfig|null}
 */
function detectProvider() {
  const href = window.location.href;
  for (const [, provider] of providers) {
    if (provider.urlPatterns.some(p => p.test(href))) {
      return provider;
    }
  }
  return null;
}

// Register built-in providers
registerProvider({
  name: 'lootlabs',
  urlPatterns: [/loot-reward\.com\/t/, /lootlabs/],
  extractConfig: extractLootLabsConfig,
  decode: decodeLootLabsLink,
  keyOffset: 5,
  extractCode: extractLootLabsCode,
  setupFallback: setupLootLabsFallback,
});

registerProvider({
  name: 'unlockr',
  urlPatterns: [/unlockr\.app/, /web\.unlockr/],
  extractConfig: extractGenericConfig,
  decode: decodeGenericLink,
  keyOffset: 5,
  extractCode: extractLootLabsCode,
});

registerProvider({
  name: 'generic',
  urlPatterns: [/.*/], // Match all as fallback
  extractConfig: extractGenericConfig,
  decode: decodeGenericLink,
  keyOffset: 5,
});

// ============================================================
// Main Bypass Class
// ============================================================

/**
 * Main bypass controller
 */
class LockerBypass {
  /**
   * @param {Object} options
   * @param {boolean} [options.autoRedirect=true]
   * @param {boolean} [options.notify=true]
   * @param {boolean} [options.debug=false]
   * @param {Function} [options.onSuccess] - Callback on successful bypass
   * @param {Function} [options.onError] - Callback on error
   */
  constructor(options = {}) {
    this.options = {
      autoRedirect: true,
      notify: true,
      debug: false,
      onSuccess: null,
      onError: null,
      dryRun: false,              // Log-only mode, don't redirect
      redirectGuard: true,        // Enable redirect loop guards
      maxRedirectsPerUrl: 1,      // Max redirects per unique target URL per session
      ...options,
    };

    // Known locker domains - never redirect to these
    this.LOCKER_DOMAINS = [
      'loot-reward.com',
      'lootlabs.com',
      'unlockr.app',
      'web.unlockr.app',
    ];

    this.provider = null;
    this.config = null;
    this.decodedUrl = null;
    this.isProcessing = false;
    this.retryCount = 0;
    this.maxRetries = 10;
    this.retryInterval = null;
    // Set once we have a final target URL (redirected, dry-run logged, or
    // blocked). Stops retries and late observer callbacks so we never loop.
    this.resolved = false;
  }

  /**
   * Log debug message
   * @param {...any} args
   */
  log(...args) {
    if (this.options.debug) console.log('[LockerBypass]', ...args);
  }

  /**
   * Log warning
   * @param {...any} args
   */
  warn(...args) {
    console.warn('[LockerBypass]', ...args);
  }

  /**
   * Log error
   * @param {...any} args
   */
  error(...args) {
    console.error('[LockerBypass]', ...args);
  }

  /**
   * Check if a hostname is a known locker domain
   * @param {string} url - URL to check
   * @returns {boolean}
   */
  isLockerDomain(url) {
    try {
      const hostname = new URL(url).hostname.replace(/^www\./, '');
      return this.LOCKER_DOMAINS.some(d => hostname === d || hostname.endsWith('.' + d));
    } catch {
      return false;
    }
  }

  /**
   * Check redirect guard conditions
   * @param {string} targetUrl - Target URL to validate
   * @param {boolean} [record=true] - Count this attempt against the per-URL
   *                                 session budget. Pass false in dry-run so a
   *                                 test doesn't burn the real redirect.
   * @returns {boolean} True if redirect is allowed
   */
  checkRedirectGuard(targetUrl, record = true) {
    if (!this.options.redirectGuard) return true;

    // 1. Must be valid HTTP/HTTPS URL
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      this.warn('Redirect guard: invalid URL:', targetUrl);
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      this.warn('Redirect guard: not http(s):', targetUrl);
      return false;
    }

    // 2. Must not be a locker domain
    if (this.isLockerDomain(targetUrl)) {
      this.warn('Redirect guard: target is a locker domain:', targetUrl);
      return false;
    }

    // 3. Must not equal current page URL
    if (targetUrl === window.location.href) {
      this.warn('Redirect guard: target equals current URL (loop):', targetUrl);
      return false;
    }

    // 4. SessionStorage loop guard - max redirects per URL
    const key = 'lockerBypassRedirects';
    let counts;
    try {
      const stored = sessionStorage.getItem(key);
      counts = stored ? JSON.parse(stored) : {};
      if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
        throw new Error('Invalid redirect counter');
      }
    } catch {
      this.warn('Redirect guard: session storage unavailable');
      return false;
    }

    const count = counts[targetUrl] || 0;
    if (count >= this.options.maxRedirectsPerUrl) {
      this.warn('Redirect guard: max redirects reached for:', targetUrl);
      return false;
    }

    // Increment and store (skip in dry-run so a test doesn't burn the real redirect)
    if (record) {
      counts[targetUrl] = count + 1;
      try {
        sessionStorage.setItem(key, JSON.stringify(counts));
      } catch {
        this.warn('Redirect guard: could not save session redirect count');
        return false;
      }
    }

    return true;
  }

  /**
   * Send notification
   * @param {string} title
   * @param {string} text
   */
  notify(title, text) {
    if (!this.options.notify) return;
    if (typeof GM_notification === 'function') {
      GM_notification({ title, text, timeout: 3000 });
    } else if (typeof window.Notification !== 'undefined' && window.Notification.permission === 'granted') {
      new window.Notification(title, { body: text });
    }
  }

  /**
   * Detect and set provider
   * @returns {boolean}
   */
  detectProvider() {
    this.provider = detectProvider();
    if (this.provider) {
      this.log('Detected provider:', this.provider.name);
      return true;
    }
    this.warn('No provider detected for:', window.location.href);
    return false;
  }

  /**
   * Extract config using provider
   * @returns {LockerConfig|null}
   */
  extractConfig() {
    if (!this.provider) return null;
    this.config = this.provider.extractConfig();
    if (this.config) {
      this.log('Config extracted:', Object.keys(this.config));
    }
    return this.config;
  }

  /**
   * Decode the publisher link
   * @returns {string|null}
   */
  decodeLink() {
    if (!this.config || !this.config.PUBLISHER_LINK) {
      this.warn('No PUBLISHER_LINK in config');
      return null;
    }

    const keyOffset = this.provider.keyOffset || 5;
    this.decodedUrl = this.provider.decode(this.config.PUBLISHER_LINK, keyOffset);

    if (this.decodedUrl) {
      this.log('XOR-decoded:', this.decodedUrl);

      // The decoded link often points back at the locker itself
      // (https://loot-reward.com/t?cc=...). Unwrap the nested cc= param to get
      // the real destination instead of redirecting into a loop.
      const unwrapped = unwrapCcParam(this.decodedUrl, (...a) => this.log(...a));
      if (unwrapped) {
        this.log('PUBLISHER_LINK nested a ?cc= param; unwrapped to:', unwrapped);
        this.decodedUrl = unwrapped;
      }

      // Check for unlocker code
      if (this.provider.extractCode) {
        const code = this.provider.extractCode();
        if (code) {
          this.log('Found unlocker code:', code);
          const sep = this.decodedUrl.includes('?') ? '&' : '?';
          this.decodedUrl += `${sep}code=${encodeURIComponent(code)}`;
        }
      }
    }

    return this.decodedUrl;
  }

  /**
   * Single funnel for every redirect decision. Runs the guard FIRST so dry-run
   * shows blocked URLs, then marks us resolved so retries/observers stop.
   *
   * @param {string} targetUrl
   * @param {string} source - Where the URL came from (for console logs)
   * @returns {boolean} True if a redirect was performed or dry-run logged it
   */
  handleTargetUrl(targetUrl, source = 'unknown') {
    if (!targetUrl) return false;

    this.log('Target URL (%s):', source, targetUrl);

    // Guard first, so [DRY RUN] never claims a URL we would actually block.
    const allowed = this.checkRedirectGuard(targetUrl, !this.options.dryRun);
    if (!allowed) {
      this.warn('Blocked by redirect guard (%s) - stopping retries to avoid a loop', source);
      this.resolved = true;
      this.stopPeriodicRetry();
      return false;
    }

    if (this.options.dryRun) {
      this.log('[DRY RUN] Would redirect to:', targetUrl);
      this.resolved = true;
      this.stopPeriodicRetry();
      return true;
    }

    if (!this.options.autoRedirect) {
      this.log('autoRedirect off - leaving page on', targetUrl);
      this.resolved = true;
      this.stopPeriodicRetry();
      return true;
    }

    this.notify('Locker Bypass', `Redirecting to: ${targetUrl}`);
    this.resolved = true;
    this.stopPeriodicRetry();
    this.log('Redirecting...');
    window.location.href = targetUrl;
    return true;
  }

  /**
   * Execute the bypass
   * @returns {Promise<DecodedResult>}
   */
  async execute() {
    // Already resolved (redirected, dry-run logged, or blocked) - do nothing.
    if (this.resolved) {
      return { success: false, url: null, provider: null, error: 'Already resolved' };
    }
    if (this.isProcessing) return { success: false, url: null, provider: null, error: 'Already processing' };
    this.isProcessing = true;

    try {
      // Instant bypass: a ?cc= param on the current URL needs no DOM and no
      // <script> scanning, so check it before anything else.
      const instant = unwrapCcParam(window.location.href, (...a) => this.log(...a));
      if (instant) {
        this.log('Unwrapped ?cc= from current URL');
        const ok = this.handleTargetUrl(instant, 'cc= current URL');
        return {
          success: ok,
          url: instant,
          provider: this.provider?.name || null,
          error: ok ? null : 'Blocked by redirect guard',
        };
      }

      // Detect provider
      if (!this.detectProvider()) {
        return { success: false, url: null, provider: null, error: 'No provider detected' };
      }

      // Extract config
      if (!this.extractConfig()) {
        return { success: false, url: null, provider: this.provider.name, error: 'Config extraction failed' };
      }

      // Decode link
      const url = this.decodeLink();
      if (!url) {
        return { success: false, url: null, provider: this.provider.name, error: 'Decoding failed' };
      }

      const ok = this.handleTargetUrl(url, 'PUBLISHER_LINK');

      const result = {
        success: ok,
        url,
        provider: this.provider.name,
        code: this.provider.extractCode?.() || null,
        error: ok ? null : 'Blocked by redirect guard',
      };

      if (ok && this.options.onSuccess) this.options.onSuccess(result);
      if (!ok && this.options.onError) this.options.onError(result);
      return result;

    } catch (err) {
      this.error('Bypass failed:', err);
      const result = { success: false, url: null, provider: this.provider?.name || null, error: err.message };
      if (this.options.onError) this.options.onError(result);
      return result;
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Setup fallback observer for server-side validation
   */
  setupFallback() {
    if (this.provider?.setupFallback) {
      this.provider.setupFallback((fallbackUrl) => {
        if (this.resolved) return; // terminal state - ignore late observer callbacks
        this.log('Fallback triggered, got URL:', fallbackUrl);
        const targetUrl = fallbackUrl || this.decodedUrl;
        if (!targetUrl) return;
        this.handleTargetUrl(targetUrl, 'fallback observer');
      });
    }
  }

  /**
   * Start periodic retry for SPAs
   */
  startPeriodicRetry() {
    this.stopPeriodicRetry();
    this.retryCount = 0;

    this.retryInterval = setInterval(() => {
      if (this.resolved) { this.stopPeriodicRetry(); return; }
      if (this.retryCount >= this.maxRetries) {
        this.stopPeriodicRetry();
        return;
      }
      this.retryCount++;
      this.execute();
    }, 2000);
  }

  /**
   * Stop periodic retry
   */
  stopPeriodicRetry() {
    if (this.retryInterval) {
      clearInterval(this.retryInterval);
      this.retryInterval = null;
    }
  }

  /**
   * Initialize and start bypass
   */
  async init() {
    this.log('Initializing...');

    // Instant bypass first: a ?cc= param on the current URL needs no DOM, so
    // don't wait for DOMContentLoaded or <script> scanning.
    const instant = unwrapCcParam(window.location.href, (...a) => this.log(...a));
    if (instant) {
      this.log('Unwrapped ?cc= from current URL at document-start');
      this.handleTargetUrl(instant, 'cc= current URL (document-start)');
      if (this.resolved) return;
    }

    // Try immediate
    const result = await this.execute();

    if (!result.success && !this.resolved) {
      this.log('Immediate bypass failed, setting up fallback and retry');
      this.setupFallback();
      this.startPeriodicRetry();
    }

    // Also try on DOMContentLoaded
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        setTimeout(() => {
          if (this.resolved) return;
          this.execute().then(r => {
            if (!r.success && !this.resolved && !this.retryInterval) this.startPeriodicRetry();
          });
        }, 500);
      });
    }
  }
}

// ============================================================
// Tampermonkey Userscript Wrapper
// ============================================================

/**
 * Create a Tampermonkey-compatible userscript
 * @param {Object} options - LockerBypass options
 * @returns {Function} Initialization function
 */
function createUserscript(options = {}) {
  return function() {
    'use strict';

    const bypass = new LockerBypass({
      autoRedirect: options.autoRedirect ?? true,
      notify: options.notify ?? true,
      debug: options.debug ?? false,
      dryRun: options.dryRun ?? false,
      onSuccess: options.onSuccess,
      onError: options.onError,
    });

    // Wait for page load
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => bypass.init());
    } else {
      bypass.init();
    }

    // Expose for debugging
    window.LockerBypass = bypass;
    window.LockerBypassCore = { LockerBypass, registerProvider, getProvider, decodeLootLabsLink };
  };
}

// ============================================================
// Export (for module systems)
// ============================================================

// CommonJS
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    LockerBypass,
    registerProvider,
    getProvider,
    detectProvider,
    decodeLootLabsLink,
    unwrapCcParam,
    extractLootLabsConfig,
    extractLootLabsCode,
    createUserscript,
    providers,
  };
}

// ES Module
if (typeof exports !== 'undefined') {
  exports.LockerBypass = LockerBypass;
  exports.registerProvider = registerProvider;
  exports.getProvider = getProvider;
  exports.detectProvider = detectProvider;
  exports.decodeLootLabsLink = decodeLootLabsLink;
  exports.unwrapCcParam = unwrapCcParam;
  exports.extractLootLabsConfig = extractLootLabsConfig;
  exports.extractLootLabsCode = extractLootLabsCode;
  exports.createUserscript = createUserscript;
  exports.providers = providers;
}

// Global for browser
if (typeof window !== 'undefined') {
  window.LockerBypassCore = {
    LockerBypass,
    registerProvider,
    getProvider,
    detectProvider,
    decodeLootLabsLink,
    unwrapCcParam,
    extractLootLabsConfig,
    extractLootLabsCode,
    createUserscript,
    providers,
  };
}