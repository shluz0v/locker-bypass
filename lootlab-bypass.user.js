// ==UserScript==
// @name         LootLabs & Ad-Link Locker Bypass
// @namespace    https://github.com/shluz0v/locker-bypass
// @version      1.0.0
// @description  Bypass LootLabs and similar client-side ad-link lockers by decoding PUBLISHER_LINK locally. Falls back to server-side flow when needed.
// @author       You
// @match        *://loot-reward.com/*
// @match        *://*.loot-reward.com/*
// @match        *://lootlabs.com/*
// @match        *://*.lootlabs.com/*
// @match        *://unlockr.app/*
// @match        *://*.unlockr.app/*
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @grant        unsafeWindow
// @connect      *
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';

  // ============================================================
  // Configuration
  // ============================================================
  const CONFIG = {
    // Key offset for XOR decoding (LootLabs uses 5)
    KEY_OFFSET: 5,

    // Selectors for finding the config object on page
    CONFIG_SELECTORS: [
      // Direct global variable (most common)
      () => window.p,
      // In a script tag
      () => {
        const scripts = document.querySelectorAll('script');
        for (const s of scripts) {
          const match = s.textContent?.match(/let\s+p\s*=\s*(\{[\s\S]*?\});/);
          if (match) {
            try {
              return new Function('return ' + match[1])();
            } catch {}
          }
        }
        return null;
      },
      // Inlined in page as window.p
      () => window.p,
    ],

    // URL patterns that indicate a locker page
    LOCKER_URL_PATTERNS: [
      /loot-reward\.com\/t/,
      /lootlabs/,
      /unlockr/,
    ],

    // Whether to auto-redirect after decode
    AUTO_REDIRECT: true,

    // Show notification on success
    NOTIFY: true,

    // Debug logging
    DEBUG: false,

    // Dry run mode - log only, don't redirect
    DRY_RUN: false,

    // Enable redirect loop guards
    REDIRECT_GUARD: true,

    // Max redirects per unique target URL per session
    MAX_REDIRECTS_PER_URL: 1,
  };

  // Known locker domains - never redirect to these
  const LOCKER_DOMAINS = [
    'loot-reward.com',
    'lootlabs.com',
    'unlockr.app',
    'web.unlockr.app',
  ];

  function isLockerDomain(url) {
    try {
      const hostname = new URL(url).hostname.replace(/^www\./, '');
      return LOCKER_DOMAINS.some(d => hostname === d || hostname.endsWith('.' + d));
    } catch {
      return false;
    }
  }

  function checkRedirectGuard(targetUrl) {
    if (!CONFIG.REDIRECT_GUARD) return true;

    // 1. Must be valid HTTP/HTTPS URL
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      warn('Redirect guard: invalid URL:', targetUrl);
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      warn('Redirect guard: not http(s):', targetUrl);
      return false;
    }

    // 2. Must not be a locker domain
    if (isLockerDomain(targetUrl)) {
      warn('Redirect guard: target is a locker domain:', targetUrl);
      return false;
    }

    // 3. Must not equal current page URL
    if (targetUrl === window.location.href) {
      warn('Redirect guard: target equals current URL (loop):', targetUrl);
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
      warn('Redirect guard: session storage unavailable');
      return false;
    }

    const count = counts[targetUrl] || 0;
    if (count >= CONFIG.MAX_REDIRECTS_PER_URL) {
      warn('Redirect guard: max redirects reached for:', targetUrl);
      return false;
    }

    // Increment and store
    counts[targetUrl] = count + 1;
    try {
      sessionStorage.setItem(key, JSON.stringify(counts));
    } catch {
      warn('Redirect guard: could not save session redirect count');
      return false;
    }

    return true;
  }

  // ============================================================
  // Utility Functions
  // ============================================================
  const log = (...args) => {
    if (CONFIG.DEBUG) console.log('[LockerBypass]', ...args);
  };

  const warn = (...args) => console.warn('[LockerBypass]', ...args);

  const error = (...args) => console.error('[LockerBypass]', ...args);

  const notify = (title, text) => {
    if (!CONFIG.NOTIFY) return;
    if (typeof GM_notification === 'function') {
      GM_notification({ title, text, timeout: 3000 });
    } else if (typeof unsafeWindow !== 'undefined' && unsafeWindow.Notification) {
      new unsafeWindow.Notification(title, { body: text });
    }
  };

  // ============================================================
  // Core Decoding Logic
  // ============================================================
  /**
   * Decodes a LootLabs PUBLISHER_LINK
   * @param {string} encoded - Base64 encoded PUBLISHER_LINK
   * @param {number} keyOffset - Number of bytes to use as XOR key (default: 5)
   * @returns {string|null} Decoded URL or null on failure
   */
  function decodePublisherLink(encoded, keyOffset = CONFIG.KEY_OFFSET) {
    try {
      if (!encoded || typeof encoded !== 'string') {
        log('No encoded string provided');
        return null;
      }

      // Step 1: Base64 decode
      let decoded;
      try {
        decoded = atob(encoded);
      } catch (e) {
        // Try URL-safe base64
        const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
        const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
        decoded = atob(padded);
      }

      // Convert to Uint8Array for byte manipulation
      const bytes = new Uint8Array(decoded.length);
      for (let i = 0; i < decoded.length; i++) {
        bytes[i] = decoded.charCodeAt(i);
      }

      if (bytes.length <= keyOffset) {
        warn('Decoded data too short for key offset');
        return null;
      }

      // Step 2: Extract key (first keyOffset bytes)
      const key = bytes.slice(0, keyOffset);

      // Step 3: XOR the rest with the key (cycling)
      const data = bytes.slice(keyOffset);
      const result = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) {
        result[i] = data[i] ^ key[i % key.length];
      }

      // Step 4: Convert back to string
      let url = '';
      for (const byte of result) {
        url += String.fromCharCode(byte);
      }

      // Validate it's a URL
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        warn('Decoded result does not look like a URL:', url);
        return null;
      }

      log('Successfully decoded URL:', url);
      return url;
    } catch (e) {
      error('Failed to decode PUBLISHER_LINK:', e);
      return null;
    }
  }

  // ============================================================
  // Config Extraction
  // ============================================================
  /**
   * Attempts to extract the config object (p) from the page
   * @returns {Object|null} Config object or null
   */
  function extractConfig() {
    // 1. Check window.p (for var/legacy declarations)
    if (window.p && window.p.PUBLISHER_LINK) {
      log('Found PUBLISHER_LINK in window.p (global var)');
      return window.p;
    }

    // 2. Scan inline scripts for PUBLISHER_LINK assignment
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
      const content = script.textContent || script.innerText || '';
      if (!content.includes('PUBLISHER_LINK')) continue;

      // 2a. Try direct assignment patterns first (most reliable)
      for (const pattern of linkPatterns) {
        const match = content.match(pattern);
        if (match) {
          const varName = match[1];
          const link = match[2];
          log(`Found PUBLISHER_LINK in inline script via ${varName}['PUBLISHER_LINK'] assignment`);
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
            log(`Found full config object in script (variable: ${varName})`);
            return obj;
          }
        } catch {}
      }
    }

    // 3. Fallback: Check for common global variable names that might hold the config
    const commonGlobals = ['p', 'pageConfig', 'lockerConfig', 'llConfig', 'data', 'config', 't', 'settings'];
    for (const name of commonGlobals) {
      if (window[name] && window[name].PUBLISHER_LINK) {
        log(`Found PUBLISHER_LINK in window.${name} (global)`);
        return window[name];
      }
    }

    // 4. Check if we're in an iframe/embedded page (like t.htm) and try parent
    try {
      if (window.parent && window.parent !== window) {
        if (window.parent.p && window.parent.p.PUBLISHER_LINK) {
          log('Found PUBLISHER_LINK in parent window.p');
          return window.parent.p;
        }
        // Also scan parent scripts
        const parentScripts = window.parent.document.querySelectorAll('script');
        for (const script of parentScripts) {
          const content = script.textContent || script.innerText || '';
          if (!content.includes('PUBLISHER_LINK')) continue;
          for (const pattern of linkPatterns) {
            const match = content.match(pattern);
            if (match) {
              log('Found PUBLISHER_LINK in parent window script');
              return { PUBLISHER_LINK: match[2] };
            }
          }
        }
      }
    } catch {}

    // 5. Check data attributes on body or specific elements
    const body = document.body;
    if (body) {
      for (const attr of body.attributes) {
        if (attr.name.startsWith('data-') && attr.value.includes('PUBLISHER_LINK')) {
          try {
            const config = JSON.parse(attr.value);
            if (config.PUBLISHER_LINK) {
              log('Found PUBLISHER_LINK in body data attribute');
              return config;
            }
          } catch {}
        }
      }
    }

    // 6. Final diagnostic log (only once, not on every retry)
    if (!window._lockerBypassLogged) {
      window._lockerBypassLogged = true;
      warn('PUBLISHER_LINK not found. Checked: window.p, inline scripts (direct assignment & full object), common globals (p, pageConfig, lockerConfig, llConfig, data, config, t, settings), parent window, body data attributes. Page may use a different variable name or load config dynamically.');
    }
    return null;
  }

  // ============================================================
  // Unlocker Code Handling (Unlockr.app)
  // ============================================================
  /**
   * Attempts to extract unlocker code from page if present
   * @returns {string|null} Unlocker code or null
   */
  function extractUnlockerCode() {
    // Check for code input fields
    const codeInputs = document.querySelectorAll('input[id^="unlockerCode"], input[name*="code" i], .code-box');
    if (codeInputs.length > 0) {
      const code = Array.from(codeInputs)
        .map(input => input.value)
        .join('');
      if (code.length > 0) return code;
    }

    // Check for code in URL params
    const params = new URLSearchParams(window.location.search);
    if (params.has('code')) return params.get('code');
    if (params.has('unlock_code')) return params.get('unlock_code');

    return null;
  }

  // ============================================================
  // Main Bypass Logic
  // ============================================================
  async function attemptBypass() {
    // Check if we're on a locker page
    const isLockerPage = CONFIG.LOCKER_URL_PATTERNS.some(p => p.test(window.location.href));
    if (!isLockerPage) {
      log('Not a locker page, skipping');
      return false;
    }

    log('Locker page detected, attempting bypass...');

    // Extract config
    const config = extractConfig();
    if (!config) {
      warn('Could not extract config object');
      return false;
    }

    const publisherLink = config.PUBLISHER_LINK;
    if (!publisherLink) {
      warn('No PUBLISHER_LINK found in config');
      return false;
    }

    log('Found PUBLISHER_LINK, decoding...');

    // Decode the link
    const url = decodePublisherLink(publisherLink);
    if (!url) {
      warn('Failed to decode PUBLISHER_LINK');
      return false;
    }

    log('Decoded target URL:', url);

    // Check for unlocker code
    const unlockerCode = extractUnlockerCode();
    if (unlockerCode) {
      log('Found unlocker code:', unlockerCode);
      // Append code to URL if needed
      const separator = url.includes('?') ? '&' : '?';
      url += `${separator}code=${encodeURIComponent(unlockerCode)}`;
    }

    // Notify user
    notify('Locker Bypass', `Redirecting to: ${url}`);

    // Redirect
    if (CONFIG.AUTO_REDIRECT) {
      if (CONFIG.DRY_RUN) {
        log('[DRY RUN] Would redirect to:', url);
      } else if (checkRedirectGuard(url)) {
        log('Redirecting...');
        window.location.href = url;
      } else {
        log('Redirect blocked by guard');
      }
    }

    return true;
  }

  // ============================================================
  // Fallback: Server-side validation handling
  // ============================================================
  /**
   * When client-side decoding fails, we may need to complete tasks
   * or wait for server-side validation. This sets up observers
   * to catch the unlock moment.
   */
  function setupFallbackObserver() {
    // Watch for unlock button becoming enabled
    const unlockBtn = document.getElementById('unlockBtn');
    if (unlockBtn) {
      const observer = new MutationObserver(() => {
        if (!unlockBtn.disabled) {
          log('Unlock button enabled - server-side validation complete');
          notify('Locker Bypass', 'Tasks completed! Click Claim Reward.');
          observer.disconnect();
        }
      });
      observer.observe(unlockBtn, { attributes: true, attributeFilter: ['disabled'] });
    }

    // Watch for URL change via postMessage (some lockers use iframe)
    window.addEventListener('message', (event) => {
      if (event.data?.url && typeof event.data.url === 'string') {
        if (event.data.url.startsWith('http')) {
          log('Received URL via postMessage:', event.data.url);
          notify('Locker Bypass', 'Redirecting...');
          if (CONFIG.AUTO_REDIRECT) {
            if (CONFIG.DRY_RUN) {
              log('[DRY RUN] Would redirect to:', event.data.url);
            } else if (checkRedirectGuard(event.data.url)) {
              log('Redirecting...');
              window.location.href = event.data.url;
            } else {
              log('PostMessage redirect blocked by guard');
            }
          }
        }
      }
    });

    // Watch for successful task completion indicators
    const readyText = document.getElementById('readyText');
    if (readyText) {
      const observer = new MutationObserver(() => {
        if (readyText.classList.contains('show') || readyText.style.display !== 'none') {
          log('Mission complete text shown');
          notify('Locker Bypass', 'Mission complete! Redirecting...');
          observer.disconnect();
        }
      });
      observer.observe(readyText, { attributes: true, attributeFilter: ['class', 'style'] });
    }
  }

  // ============================================================
  // Initialization
  // ============================================================
  function init() {
    log('Initializing Locker Bypass');

    // Try immediate bypass
    attemptBypass().then(success => {
      if (!success) {
        log('Immediate bypass failed, setting up fallback observer');
        setupFallbackObserver();
      }
    });

    // Also try when DOM is ready (for dynamically loaded configs)
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        setTimeout(() => attemptBypass().then(success => {
          if (!success) setupFallbackObserver();
        }), 500);
      });
    } else {
      setTimeout(() => attemptBypass().then(success => {
        if (!success) setupFallbackObserver();
      }), 500);
    }

    // Periodic retry for SPAs
    let retries = 0;
    const maxRetries = 10;
    const interval = setInterval(() => {
      if (retries >= maxRetries) {
        clearInterval(interval);
        return;
      }
      retries++;
      attemptBypass().then(success => {
        if (success) clearInterval(interval);
      });
    }, 2000);
  }

  // Start
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Expose for debugging
  window.LockerBypass = {
    decodePublisherLink,
    extractConfig,
    attemptBypass,
    CONFIG,
  };
})();