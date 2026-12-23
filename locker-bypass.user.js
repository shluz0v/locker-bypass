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
      // 1. Scan inline scripts for direct PUBLISHER_LINK assignment
      // Matches: p['PUBLISHER_LINK'] = '...', p["PUBLISHER_LINK"] = "...", p.PUBLISHER_LINK = '...'
      const linkPatterns = [
        /p\s*\[\s*['"]PUBLISHER_LINK['"]\s*\]\s*=\s*['"]([^'"]+)['"]/,
        /p\s*\.\s*PUBLISHER_LINK\s*=\s*['"]([^'"]+)['"]/,
      ];

      const scripts = document.querySelectorAll('script');
      for (const s of scripts) {
        const c = s.textContent || '';
        if (!c.includes('PUBLISHER_LINK')) continue;

        for (const pattern of linkPatterns) {
          const m = c.match(pattern);
          if (m) {
            log('Found PUBLISHER_LINK in inline script via regex:', m[1].slice(0, 50) + '...');
            return { PUBLISHER_LINK: m[1] };
          }
        }

        // Fallback: try to extract full p object (for other config values)
        for (const pattern of [
          /let\s+p\s*=\s*(\{[\s\S]*?\});/,
          /var\s+p\s*=\s*(\{[\s\S]*?\});/,
          /const\s+p\s*=\s*(\{[\s\S]*?\});/,
          /p\s*=\s*(\{[\s\S]*?\});/,
          /window\.p\s*=\s*(\{[\s\S]*?\});/,
        ]) {
          const m = c.match(pattern);
          if (m) try {
            const obj = new Function('return ' + m[1])();
            if (obj.PUBLISHER_LINK) {
              log('Found full config object in script');
              return obj;
            }
          } catch {}
        }
      }

      // 3. Check window.p for legacy var declarations
      if (window.p && window.p.PUBLISHER_LINK) {
        log('Found PUBLISHER_LINK in window.p');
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
                log('Found PUBLISHER_LINK in body data attribute');
                return config;
              }
            } catch {}
          }
        }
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
  };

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

      notify('Locker Bypass', 'Redirecting to: ' + decodedUrl);
      if (CONFIG.autoRedirect) { log('Redirecting...'); window.location.href = decodedUrl; }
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
      currentProvider.setupFallback(() => {
        log('Fallback: unlock detected');
        notify('Locker Bypass', 'Tasks complete! Redirecting...');
        if (decodedUrl && CONFIG.autoRedirect) window.location.href = decodedUrl;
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