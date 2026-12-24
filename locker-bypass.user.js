// ==UserScript==
// @name         Universal Locker Bypass
// @namespace    https://github.com/shluz0v/locker-bypass
// @version      1.0.0
// @description  Bypass LootLabs, Unlockr, and similar client-side ad-link lockers by decoding PUBLISHER_LINK locally. Falls back to server-side flow when needed.
// @author       You
// @match        *://loot-reward.com/*
// @match        *://*.loot-reward.com/*
// @match        *://lootlabs.com/*
// @match        *://*.lootlabs.com/*
// @match        *://unlockr.app/*
// @match        *://*.unlockr.app/*
// @match        *://web.unlockr.app/*
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @grant        unsafeWindow
// @connect      *
// @run-at       document-start
// @noframes
// ==/UserScript==

/*
  Universal Locker Bypass - Core Library
  Modular, provider-agnostic client-side ad-link locker bypass
*/

(function() {
  'use strict';

  // ============================================================
  // Utility Functions
  // ============================================================

  function safeAtob(str) {
    try {
      return atob(str);
    } catch {
      const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
      return atob(padded);
    }
  }

  function stringToBytes(str) {
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i);
    return bytes;
  }

  function xorDecode(data, key) {
    const result = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) result[i] = data[i] ^ key[i % key.length];
    return String.fromCharCode(...result);
  }

  function decodeXorLink(encoded, keyOffset = 5) {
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
   * @returns {string|null} Final http(s) destination, or null if there is no
   *                        usable `cc` parameter
   */
  function unwrapCcParam(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return null;

    // Accept protocol-relative and absolute forms; resolve against the page
    let parsed;
    try {
      parsed = new URL(urlStr, window.location.href);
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

  // ============================================================
  // Provider Definitions
  // ============================================================

  const providers = [];

  // LootLabs / loot-reward.com
  providers.push({
    name: 'lootlabs',
    urlPatterns: [/loot-reward\.com\/t/, /lootlabs/],
    keyOffset: 5,
    extractConfig() {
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
      for (const s of scripts) {
        const c = s.textContent || '';
        if (!c.includes('PUBLISHER_LINK')) continue;

        // 2a. Try direct assignment patterns first (most reliable)
        for (const pattern of linkPatterns) {
          const m = c.match(pattern);
          if (m) {
            const varName = m[1];
            const link = m[2];
            log(`Found PUBLISHER_LINK in inline script via ${varName}['PUBLISHER_LINK'] assignment`);
            return { PUBLISHER_LINK: link };
          }
        }

        // 2b. Try to extract full config object (for other config values)
        for (const pattern of objectPatterns) {
          const m = c.match(pattern);
          if (m) try {
            const varName = m[1];
            const obj = new Function('return ' + m[2])();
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
            const content = script.textContent || '';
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

      // 5. Check data attributes on body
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
    },
    extractCode() {
      const inputs = document.querySelectorAll('input[id^="unlockerCode"], input[name*="code" i], .code-box');
      if (inputs.length) return Array.from(inputs).map(i => i.value).join('');
      const p = new URLSearchParams(window.location.search);
      return p.get('code') || p.get('unlock_code') || null;
    },
    setupFallback(onUnlock) {
      const btn = document.getElementById('unlockBtn');
      if (btn) {
        const obs = new MutationObserver(() => {
          if (!btn.disabled) { obs.disconnect(); onUnlock(); }
        });
        obs.observe(btn, { attributes: true, attributeFilter: ['disabled'] });
      }
      const ready = document.getElementById('readyText');
      if (ready) {
        const obs = new MutationObserver(() => {
          if (ready.classList.contains('show') || ready.style.display !== 'none') { obs.disconnect(); onUnlock(); }
        });
        obs.observe(ready, { attributes: true, attributeFilter: ['class', 'style'] });
      }
      window.addEventListener('message', e => {
        if (e.data?.url?.startsWith('http')) onUnlock(e.data.url);
      });
    },
  });

  // Unlockr / web.unlockr.app
  providers.push({
    name: 'unlockr',
    urlPatterns: [/unlockr\.app/, /web\.unlockr/],
    keyOffset: 5,
    extractConfig() {
      for (const n of ['p', 'pageConfig', 'lockerConfig', 'llConfig', 'data', 'config']) {
        if (window[n] && (window[n].PUBLISHER_LINK || window[n].publisherLink)) return window[n];
      }
      return null;
    },
    extractCode() {
      const inputs = document.querySelectorAll('input[id*="code" i], input[name*="code" i], .code-input');
      if (inputs.length) return Array.from(inputs).map(i => i.value).join('');
      const p = new URLSearchParams(window.location.search);
      return p.get('code') || p.get('unlock_code') || null;
    },
  });

  // Generic fallback
  providers.push({
    name: 'generic',
    urlPatterns: [/.*/],
    keyOffset: 5,
    extractConfig() {
      for (const n of ['p', 'pageConfig', 'lockerConfig', 'llConfig', 'data', 'config']) {
        if (window[n] && (window[n].PUBLISHER_LINK || window[n].publisherLink || window[n].targetUrl)) {
          const c = window[n];
          if (c.targetUrl) return { PUBLISHER_LINK: c.targetUrl };
          return c;
        }
      }
      return null;
    },
  });

  // ============================================================
  // Main Controller
  // ============================================================

  const CONFIG = {
    autoRedirect: true,
    notify: true,
    debug: false,
    maxRetries: 10,
    retryDelay: 2000,
    dryRun: false,              // Log-only mode, don't redirect
    redirectGuard: true,        // Enable redirect loop guards
    maxRedirectsPerUrl: 1,      // Max redirects per unique target URL per session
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

  /**
   * @param {string} targetUrl
   * @param {boolean} [record=true] - Count this attempt against the per-URL
   *                                 session budget. Pass false in dry-run so a
   *                                 test doesn't burn the real redirect.
   */
  function checkRedirectGuard(targetUrl, record = true) {
    if (!CONFIG.redirectGuard) return true;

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
    if (count >= CONFIG.maxRedirectsPerUrl) {
      warn('Redirect guard: max redirects reached for:', targetUrl);
      return false;
    }

    // Increment and store (skip in dry-run so a test doesn't burn the real redirect)
    if (record) {
      counts[targetUrl] = count + 1;
      try {
        sessionStorage.setItem(key, JSON.stringify(counts));
      } catch {
        warn('Redirect guard: could not save session redirect count');
        return false;
      }
    }

    return true;
  }

  let currentProvider = null;
  let config = null;
  let decodedUrl = null;
  let isProcessing = false;
  let retryCount = 0;
  let retryTimer = null;
  // Set once we have a final target URL (redirected, dry-run logged, or blocked).
  // Stops the retry timer and fallback observers so we never loop/spam again.
  let resolved = false;

  function log(...args) { if (CONFIG.debug) console.log('[LockerBypass]', ...args); }
  function warn(...args) { console.warn('[LockerBypass]', ...args); }
  function error(...args) { console.error('[LockerBypass]', ...args); }

  function notify(title, text) {
    if (!CONFIG.notify) return;
    if (typeof GM_notification === 'function') GM_notification({ title, text, timeout: 3000 });
    else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body: text });
  }

  function detectProvider() {
    const href = window.location.href;
    for (const p of providers) {
      if (p.urlPatterns.some(r => r.test(href))) {
        currentProvider = p;
        log('Provider:', p.name);
        return true;
      }
    }
    warn('No provider for:', href);
    return false;
  }

  function extractConfig() {
    if (!currentProvider) return false;
    config = currentProvider.extractConfig();
    if (config) log('Config keys:', Object.keys(config));
    return !!config;
  }

  function decodeLink() {
    if (!config || !config.PUBLISHER_LINK) { warn('No PUBLISHER_LINK'); return false; }
    const ko = currentProvider.keyOffset || 5;
    decodedUrl = decodeXorLink(config.PUBLISHER_LINK, ko);
    if (!decodedUrl) return false;

    log('XOR-decoded:', decodedUrl);

    // The decoded link often points back at the locker itself
    // (https://loot-reward.com/t?cc=...). Unwrap the nested cc= param to get
    // the real destination instead of redirecting into a loop.
    const unwrapped = unwrapCcParam(decodedUrl);
    if (unwrapped) {
      log('PUBLISHER_LINK nested a ?cc= param; unwrapped to:', unwrapped);
      decodedUrl = unwrapped;
    }

    if (currentProvider.extractCode) {
      const code = currentProvider.extractCode();
      if (code) {
        log('Code:', code);
        decodedUrl += (decodedUrl.includes('?') ? '&' : '?') + 'code=' + encodeURIComponent(code);
      }
    }
    return true;
  }

  /**
   * Single funnel for every redirect decision. Runs the guard FIRST so dry-run
   * shows blocked URLs, then marks us resolved so retries/observers stop.
   *
   * @param {string} targetUrl
   * @param {string} source - Where the URL came from (for console logs)
   * @returns {boolean} True if a redirect was performed or dry-run logged it
   */
  function handleTargetUrl(targetUrl, source) {
    if (!targetUrl) return false;

    log('Target URL (%s):', source, targetUrl);

    // Guard first, so [DRY RUN] never claims a URL we would actually block.
    const allowed = checkRedirectGuard(targetUrl, !CONFIG.dryRun);
    if (!allowed) {
      warn('Blocked by redirect guard (%s) - stopping retries to avoid a loop', source);
      resolved = true;
      stopRetry();
      return false;
    }

    if (CONFIG.dryRun) {
      log('[DRY RUN] Would redirect to:', targetUrl);
      resolved = true;
      stopRetry();
      return true;
    }

    if (!CONFIG.autoRedirect) {
      log('autoRedirect off - leaving page on', targetUrl);
      resolved = true;
      stopRetry();
      return true;
    }

    notify('Locker Bypass', 'Redirecting to: ' + targetUrl);
    resolved = true;
    stopRetry();
    log('Redirecting...');
    window.location.href = targetUrl;
    return true;
  }

  async function execute() {
    // Already resolved (redirected, dry-run logged, or blocked) - do nothing.
    if (isProcessing || resolved) return false;
    isProcessing = true;

    try {
      // Instant bypass: a ?cc= param on the current URL needs no DOM and no
      // <script> scanning, so check it before anything else.
      const instant = unwrapCcParam(window.location.href);
      if (instant) {
        log('Unwrapped ?cc= from current URL');
        return handleTargetUrl(instant, 'cc= current URL');
      }

      if (!detectProvider()) return false;
      if (!extractConfig()) return false;
      if (!decodeLink()) return false;

      return handleTargetUrl(decodedUrl, 'PUBLISHER_LINK');
    } catch (e) {
      error('Failed:', e);
      return false;
    } finally {
      isProcessing = false;
    }
  }

  function setupFallback() {
    if (currentProvider?.setupFallback) {
      currentProvider.setupFallback((fallbackUrl) => {
        if (resolved) return; // terminal state - ignore late observer callbacks
        log('Fallback: unlock detected', fallbackUrl ? 'with URL' : '');
        const targetUrl = fallbackUrl || decodedUrl;
        if (!targetUrl) return;
        handleTargetUrl(targetUrl, 'fallback observer');
      });
    }
  }

  function startRetry() {
    stopRetry();
    retryCount = 0;
    retryTimer = setInterval(() => {
      if (resolved) { stopRetry(); return; }
      if (retryCount >= CONFIG.maxRetries) { stopRetry(); return; }
      retryCount++;
      execute();
    }, CONFIG.retryDelay);
  }

  function stopRetry() {
    if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
  }

  function init() {
    log('Init');
    execute().then(ok => {
      if (ok) { stopRetry(); return; }
      if (resolved) return;
      log('Retry + fallback');
      setupFallback();
      startRetry();
    });
  }

  // Run. The cc= unwrap needs no DOM, so try immediately at document-start
  // rather than waiting for DOMContentLoaded.
  const instantBypass = unwrapCcParam(window.location.href);
  if (instantBypass) {
    log('Unwrapped ?cc= from current URL at document-start');
    handleTargetUrl(instantBypass, 'cc= current URL (document-start)');
  }

  if (!resolved) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }

    // One delayed re-attempt for SPAs / late-injected config
    document.addEventListener('DOMContentLoaded', () => {
      setTimeout(() => {
        if (resolved) return;
        execute();
      }, 500);
    });
  }

  // Expose for debugging
  window.LockerBypass = {
    execute,
    decodeXorLink,
    unwrapCcParam,
    checkRedirectGuard,
    providers,
    CONFIG,
    isResolved: () => resolved,
    // Convenience: LockerBypass.peek() shows what we'd do, without acting
    peek(url = window.location.href) {
      const cc = unwrapCcParam(url);
      console.log('[LockerBypass] peek:', url, '-> cc-unwrapped:', cc);
      return cc;
    },
  };
})();