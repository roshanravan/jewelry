/**
 * Optional Cloudflare Turnstile Invisible/Managed Anti-Bot Helper.
 * When CONCIERGE_CONFIG.TURNSTILE_SITE_KEY is blank (''), loads ZERO external scripts
 * and resolves '' immediately so the platform falls back seamlessly to honeypot + rate limits.
 */

import { CONCIERGE_CONFIG } from '../config.js';

let scriptPromise = null;
let widgetId = null;
let pendingResolve = null;

export function isTurnstileConfigured() {
  return Boolean((CONCIERGE_CONFIG.TURNSTILE_SITE_KEY || '').trim());
}

function loadTurnstileScript() {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    if (window.turnstile) {
      resolve(window.turnstile);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = () => reject(new Error('Turnstile script failed to load.'));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function initTurnstile() {
  if (!isTurnstileConfigured()) return;
  loadTurnstileScript().catch(() => {
    // Graceful degradation if blocked by network/adblocker
  });
}

/**
 * Obtains a fresh single-use Turnstile token for /api/chat, /api/ocr-lab, or /api/submit.
 * Returns '' immediately when Turnstile is unconfigured.
 */
export async function getTurnstileToken(action = 'submit') {
  const siteKey = (CONCIERGE_CONFIG.TURNSTILE_SITE_KEY || '').trim();
  if (!siteKey) return '';

  try {
    const turnstile = await loadTurnstileScript();
    if (!turnstile) return '';

    const mount = document.getElementById('turnstileMount');
    if (!mount) return '';

    return await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        pendingResolve = null;
        resolve('');
      }, 9000);

      const finish = (token) => {
        clearTimeout(timeout);
        pendingResolve = null;
        resolve(token || '');
      };

      pendingResolve = finish;

      if (widgetId !== null) {
        try {
          turnstile.remove(widgetId);
        } catch {
          // Ignore stale widget ID
        }
        widgetId = null;
      }

      widgetId = turnstile.render(mount, {
        sitekey: siteKey,
        action,
        execution: 'execute',
        appearance: 'interaction-only',
        callback: (token) => finish(token),
        'error-callback': () => finish(''),
        'expired-callback': () => finish(''),
      });

      turnstile.execute(widgetId);
    });
  } catch {
    return '';
  }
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
