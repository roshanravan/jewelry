/**
 * Optional Cloudflare Turnstile Invisible/Managed Anti-Bot Helper (v2.3.1 — Inline Docked).
 * - Never floats over the page/footer.
 * - Docked neatly inside #aiDrawer just above .ai-composer (and relocates inline inside
 *   .dispatch-panel / .ocr-panel only if an interactive check is needed while the drawer is closed).
 * - Stays collapsed (0px visual footprint) during normal invisible verification, reveals ONLY
 *   when turnstileRequired is true AND an interactive challenge or 403 retry is active, and
 *   auto-collapses immediately once a verified token is issued.
 */

import { CONCIERGE_CONFIG } from '../config.js';

const TOKEN_MAX_AGE_MS = 240_000; // Refresh before Turnstile's 300s expiry window
const TOKEN_TIMEOUT_MS = 15_000;

let scriptPromise = null;
let widgetId = null;
let inflightTokenPromise = null;
let cachedToken = '';
let cachedTokenAt = 0;
let turnstileRequired = false;

export function isTurnstileConfigured() {
  return Boolean((CONCIERGE_CONFIG.TURNSTILE_SITE_KEY || '').trim());
}

export function setTurnstileRequired(required) {
  turnstileRequired = Boolean(required);
  if (!turnstileRequired) setSlotVisible(false);
}

export function isTurnstileErrorResponse(status, json) {
  if (status !== 403) return false;
  const code = String(json?.code || '');
  if (code.startsWith('TURNSTILE_') || code === 'CHAT_SESSION_EXPIRED') return true;
  return /anti-bot|turnstile|session/i.test(String(json?.error || ''));
}

/**
 * Cleanly collapses the docked slot and tears down any idle Turnstile iframe
 * (e.g., once a short-lived multi-turn chat session pass is active).
 */
export function hideAndResetTurnstileWidget() {
  setSlotVisible(false);
  if (widgetId !== null && window.turnstile && typeof window.turnstile.remove === 'function') {
    try {
      window.turnstile.remove(widgetId);
    } catch {
      // Ignore
    }
    widgetId = null;
  }
  const mount = document.getElementById('turnstileMount');
  if (mount) mount.innerHTML = '';
}

function getSlotEl() {
  return document.getElementById('turnstileSlot');
}

function setSlotVisible(visible) {
  const slot = getSlotEl();
  if (!slot) return;
  const shouldShow = Boolean(visible && turnstileRequired);
  slot.classList.toggle('is-visible', shouldShow);
}

/**
 * Keeps #turnstileSlot docked inside #aiDrawer just above .ai-composer by default.
 * If a submit/OCR flow runs while #aiDrawer is closed, docks inline inside .dispatch-panel
 * or .ocr-panel so the widget never floats over the viewport and stays visible if interactive.
 */
export function dockTurnstileSlot(target = 'drawer') {
  const slot = getSlotEl();
  if (!slot) return;

  if (target === 'drawer') {
    const drawer = document.getElementById('aiDrawer');
    const composer = drawer?.querySelector('.ai-composer');
    if (drawer && composer && slot.parentElement !== drawer) {
      drawer.insertBefore(slot, composer);
    }
    return;
  }

  const drawerHidden = document.getElementById('aiDrawer')?.hidden !== false;
  if (!drawerHidden) {
    dockTurnstileSlot('drawer');
    return;
  }

  if (target === 'submit') {
    const panel = document.querySelector('.dispatch-panel');
    const buttons = panel?.querySelector('.dispatch-buttons');
    if (panel && buttons && slot.parentElement !== panel) {
      panel.insertBefore(slot, buttons);
    }
  } else if (target === 'ocr_lab') {
    const ocrPanel = document.querySelector('.ocr-panel');
    if (ocrPanel && ocrPanel.parentElement && slot.parentElement !== ocrPanel.parentElement) {
      ocrPanel.insertAdjacentElement('afterend', slot);
    }
  }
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
        // Fall through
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

function mintFreshToken(action = 'submit', { revealOnStart = false } = {}) {
  if (inflightTokenPromise) return inflightTokenPromise;

  inflightTokenPromise = (async () => {
    const siteKey = (CONCIERGE_CONFIG.TURNSTILE_SITE_KEY || '').trim();
    if (!siteKey) return '';

    const dockTarget = action === 'submit' ? 'submit' : action === 'ocr_lab' ? 'ocr_lab' : 'drawer';
    dockTurnstileSlot(dockTarget);

    if (revealOnStart && turnstileRequired) {
      setSlotVisible(true);
    }

    try {
      const turnstile = await loadTurnstileScript();
      if (!turnstile || typeof turnstile.render !== 'function') {
        console.warn('[Turnstile] API unavailable after script load.');
        setSlotVisible(false);
        return '';
      }

      const mount = document.getElementById('turnstileMount');
      if (!mount) {
        console.warn('[Turnstile] Missing #turnstileMount container.');
        return '';
      }

      const activeTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';

      return await new Promise((resolve) => {
        let settled = false;
        const finish = (token, reason = '') => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (token) {
            setSlotVisible(false);
          } else if (reason) {
            console.warn(`[Turnstile] Token unavailable (${reason}) for action "${action}".`);
            setSlotVisible(false);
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
            theme: activeTheme,
            size: 'normal',
            execution: 'render',
            appearance: 'interaction-only',
            retry: 'auto',
            'refresh-expired': 'auto',
            'before-interactive-callback': () => {
              if (turnstileRequired) setSlotVisible(true);
            },
            'after-interactive-callback': () => {
              setSlotVisible(false);
            },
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
      setSlotVisible(false);
      return '';
    } finally {
      inflightTokenPromise = null;
    }
  })();

  return inflightTokenPromise;
}

/**
 * Pre-warms a fresh single-use token silently while collapsed (zero visual footprint)
 * whenever Turnstile is required and configured.
 */
export function warmTurnstileToken(action = 'chat') {
  if (!isTurnstileConfigured() || !turnstileRequired) return;
  if (cachedToken && Date.now() - cachedTokenAt < TOKEN_MAX_AGE_MS) return;
  mintFreshToken(action, { revealOnStart: false }).then((tok) => {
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
 * - On forceRefresh (e.g., 403 retry), reveals the docked inline slot while verifying,
 *   then auto-collapses immediately upon verification.
 */
export async function getTurnstileToken(action = 'submit', { forceRefresh = false } = {}) {
  if (!isTurnstileConfigured()) return '';

  if (!forceRefresh && cachedToken && Date.now() - cachedTokenAt < TOKEN_MAX_AGE_MS) {
    const tok = cachedToken;
    clearCachedTurnstileToken();
    return tok;
  }

  clearCachedTurnstileToken();
  return mintFreshToken(action, { revealOnStart: forceRefresh });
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
