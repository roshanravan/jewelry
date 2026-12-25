/**
 * Optional Cloudflare Turnstile Invisible/Managed Anti-Bot Helper (v2.3 Hardened).
 * - When CONCIERGE_CONFIG.TURNSTILE_SITE_KEY is blank (''), loads ZERO external scripts
 *   and resolves '' immediately so the platform falls back seamlessly to honeypot + rate limits.
 * - Waits cleanly for `turnstile.ready()`, serializes widget renders, pre-warms a fresh
 *   single-use token on drawer open, and supports forced token refresh on 403 expiry retries.
 */

import { CONCIERGE_CONFIG } from '../config.js';

const TOKEN_MAX_AGE_MS = 240_000; // Refresh before Turnstile's 300s expiry window
const TOKEN_TIMEOUT_MS = 15_000;  // Allow generous time for managed checks on slow mobile links

let scriptPromise = null;
let widgetId = null;
let inflightTokenPromise = null;
let cachedToken = '';
let cachedTokenAt = 0;

export function isTurnstileConfigured() {
  return Boolean((CONCIERGE_CONFIG.TURNSTILE_SITE_KEY || '').trim());
}

export function isTurnstileErrorResponse(status, json) {
  if (status !== 403) return false;
  const code = String(json?.code || '');
  if (code.startsWith('TURNSTILE_')) return true;
  return /anti-bot|turnstile/i.test(String(json?.error || ''));
}

function waitForTurnstileReady() {
  return new Promise((resolve) => {
    if (!window.turnstile) {
      resolve(null);
      return;
    }
    if (typeof window.turnstile.ready === 'function') {
      try {
        window.turnstile.ready(() => resolve(window.turnstile));
        return;
      } catch {
        // Fall through to direct resolve
      }
    }
    resolve(window.turnstile);
  });
}

function loadTurnstileScript() {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    if (window.turnstile) {
      waitForTurnstileReady().then(resolve);
      return;
    }
    const existing = document.querySelector('script[data-rg-turnstile]');
    if (existing) {
      existing.addEventListener('load', () => waitForTurnstileReady().then(resolve), { once: true });
      existing.addEventListener('error', () => reject(new Error('TURNSTILE_SCRIPT_ERROR')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.setAttribute('data-rg-turnstile', '1');
    script.onload = () => waitForTurnstileReady().then(resolve);
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('TURNSTILE_SCRIPT_LOAD_FAILED'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function clearCachedTurnstileToken() {
  cachedToken = '';
  cachedTokenAt = 0;
}

function mintFreshToken(action = 'submit') {
  if (inflightTokenPromise) return inflightTokenPromise;

  inflightTokenPromise = (async () => {
    const siteKey = (CONCIERGE_CONFIG.TURNSTILE_SITE_KEY || '').trim();
    if (!siteKey) return '';

    try {
      const turnstile = await loadTurnstileScript();
      if (!turnstile || typeof turnstile.render !== 'function') {
        console.warn('[Turnstile] API unavailable after script load.');
        return '';
      }

      const mount = document.getElementById('turnstileMount');
      if (!mount) {
        console.warn('[Turnstile] Missing #turnstileMount container.');
        return '';
      }

      return await new Promise((resolve) => {
        let settled = false;
        const finish = (token, reason = '') => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!token && reason) {
            console.warn(`[Turnstile] Token unavailable (${reason}) for action "${action}".`);
          }
          resolve(token || '');
        };

        const timer = setTimeout(() => finish('', 'timeout'), TOKEN_TIMEOUT_MS);

        if (widgetId !== null) {
          try {
            turnstile.remove(widgetId);
          } catch {
            // Ignore stale widget ID
          }
          widgetId = null;
        }
        mount.innerHTML = '';

        try {
          widgetId = turnstile.render(mount, {
            sitekey: siteKey,
            action: String(action || 'submit').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32),
            execution: 'render',
            appearance: 'interaction-only',
            retry: 'auto',
            'refresh-expired': 'auto',
            callback: (token) => finish(token),
            'error-callback': (errCode) => finish('', `widget_error:${errCode || 'unknown'}`),
            'expired-callback': () => {
              clearCachedTurnstileToken();
              finish('', 'expired');
            },
            'timeout-callback': () => finish('', 'challenge_timeout'),
          });
        } catch (err) {
          finish('', `render_exception:${err?.message || 'unknown'}`);
        }
      });
    } catch (err) {
      console.warn(`[Turnstile] Script load failed (${err?.message || 'network'}).`);
      return '';
    } finally {
      inflightTokenPromise = null;
    }
  })();

  return inflightTokenPromise;
}

/**
 * Pre-warms a fresh single-use token in the background (e.g., when opening the AI drawer)
 * so the user's first request has zero Turnstile wait latency.
 */
export function warmTurnstileToken(action = 'chat') {
  if (!isTurnstileConfigured()) return;
  if (cachedToken && Date.now() - cachedTokenAt < TOKEN_MAX_AGE_MS) return;
  mintFreshToken(action).then((tok) => {
    if (tok) {
      cachedToken = tok;
      cachedTokenAt = Date.now();
    }
  });
}

export function initTurnstile() {
  if (!isTurnstileConfigured()) return;
  loadTurnstileScript().catch(() => {
    // Graceful degradation if blocked by network/adblocker
  });
}

/**
 * Obtains a valid single-use Turnstile token for /api/chat, /api/ocr-lab, or /api/submit.
 * - Consumes a fresh pre-warmed token once (unless forceRefresh is true).
 * - Always clears the cached token on consumption so single-use tokens are never replayed.
 * - Returns '' immediately when Turnstile is unconfigured.
 */
export async function getTurnstileToken(action = 'submit', { forceRefresh = false } = {}) {
  if (!isTurnstileConfigured()) return '';

  if (!forceRefresh && cachedToken && Date.now() - cachedTokenAt < TOKEN_MAX_AGE_MS) {
    const tok = cachedToken;
    clearCachedTurnstileToken();
    return tok;
  }

  clearCachedTurnstileToken();
  return mintFreshToken(action);
}

/**
 * Injects Cloudflare's cookieless, zero-PII Web Analytics beacon when configured.
 */
export function initWebAnalytics() {
  const token = (CONCIERGE_CONFIG.CF_WEB_ANALYTICS_TOKEN || '').trim();
  if (!token) return;
  if (document.querySelector('script[data-cf-beacon]')) return;

  const script = document.createElement('script');
  script.defer = true;
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  script.setAttribute('data-cf-beacon', JSON.stringify({ token }));
  document.head.appendChild(script);
}
