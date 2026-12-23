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

  function checkRedirectGuard(targetUrl) {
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

  let currentProvider = null;
  let config = null;
  let decodedUrl = null;
  let isProcessing = false;
  let retryCount = 0;
  let retryTimer = null;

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
    if (decodedUrl) {
      log('Decoded:', decodedUrl);
      if (currentProvider.extractCode) {
        const code = currentProvider.extractCode();
        if (code) {
          log('Code:', code);
          decodedUrl += (decodedUrl.includes('?') ? '&' : '?') + 'code=' + encodeURIComponent(code);
        }
      }
      return true;
    }
    return false;
  }

  async function execute() {
    if (isProcessing) return false;
    isProcessing = true;

    try {
      if (!detectProvider()) return false;
      if (!extractConfig()) return false;
      if (!decodeLink()) return false;

      log('Decoded target URL:', decodedUrl);
      notify('Locker Bypass', 'Redirecting to: ' + decodedUrl);
      if (CONFIG.autoRedirect) {
        if (CONFIG.dryRun) {
          log('[DRY RUN] Would redirect to:', decodedUrl);
        } else if (checkRedirectGuard(decodedUrl)) {
          log('Redirecting...');
          window.location.href = decodedUrl;
        } else {
          log('Redirect blocked by guard');
        }
      }
      return true;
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
        log('Fallback: unlock detected', fallbackUrl ? 'with URL' : '');
        notify('Locker Bypass', 'Tasks complete! Redirecting...');
        const targetUrl = fallbackUrl || decodedUrl;
        if (targetUrl && CONFIG.autoRedirect) {
          log('Fallback target URL:', targetUrl);
          if (CONFIG.dryRun) {
            log('[DRY RUN] Would redirect to:', targetUrl);
          } else if (checkRedirectGuard(targetUrl)) {
            log('Redirecting...');
            window.location.href = targetUrl;
          } else {
            log('Fallback redirect blocked by guard');
          }
        }
      });
    }
  }

  function startRetry() {
    stopRetry();
    retryCount = 0;
    retryTimer = setInterval(() => {
      if (retryCount >= CONFIG.maxRetries) { stopRetry(); return; }
      retryCount++;
      execute().then(ok => { if (ok) stopRetry(); });
    }, CONFIG.retryDelay);
  }

  function stopRetry() {
    if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
  }

  function init() {
    log('Init');
    execute().then(ok => {
      if (!ok) { log('Retry + fallback'); setupFallback(); startRetry(); }
    });
  }

  // Run
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Also retry on DOMContentLoaded for SPAs
  document.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => execute().then(ok => { if (!ok && !retryTimer) startRetry(); }), 500);
  });

  // Expose for debugging
  window.LockerBypass = { execute, decodeXorLink, providers, CONFIG };
})();