/**
 * Optional AI Concierge Desk Assistant + "Smart Parse into Dossier".
 * Probes WORKER_ENDPOINT/api/health with a short timeout; if the Worker is offline,
 * rate-limited, or has AI_PROVIDER=off, all AI UI remains cleanly hidden and the
 * platform operates 100% via the built-in Rule-Based Concierge Engine.
 */

import { CONCIERGE_CONFIG } from '../config.js';
import { escapeHtml } from './dossier.js';
import { getTurnstileToken } from './turnstile.js';

export function createAiDesk({
  openBtn,
  smartParseBtn,
  drawerEl,
  backdropEl,
  closeBtn,
  messagesEl,
  inputEl,
  sendBtn,
  parseActionBtn,
  getState,
  onApplyParsed,
  onHealthUpdate,
  onNotify,
}) {
  let available = false;
  let busy = false;
  let history = [
    {
      role: 'assistant',
      content:
        'Welcome to the Rayan Gems Concierge Desk. Ask any gemological question (certificates, treatments, appraisal types, hallmarks) or describe your piece in plain English and click "Pre-Fill Current Dossier" to organize your file.',
    },
  ];

  function renderMessages() {
    messagesEl.innerHTML = history
      .map(
        (m) => `
          <div class="ai-msg ${m.role === 'user' ? 'user' : 'assistant'}">${escapeHtml(m.content)}</div>
        `
      )
      .join('');
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function updateVisibility() {
    const state = getState();
    openBtn.hidden = !available;
    const inWorkspace = Boolean(state && state.mode && !state.submitted);
    smartParseBtn.hidden = !(available && CONCIERGE_CONFIG.FEATURES.enableSmartParse && inWorkspace);
    parseActionBtn.hidden = !(available && CONCIERGE_CONFIG.FEATURES.enableSmartParse && inWorkspace);
  }

  function open({ focusForParse = false } = {}) {
    if (!available) return;
    updateVisibility();
    renderMessages();
    drawerEl.hidden = false;
    backdropEl.hidden = false;
    if (focusForParse) {
      inputEl.placeholder =
        'Example: "Inherited 1930s platinum ring, ~2.2ct emerald-cut green stone, GIA #2141438171, seeking estate appraisal"…';
    } else {
      inputEl.placeholder = 'Ask a gemological question or describe your piece in your own words…';
    }
    inputEl.focus();
  }

  function close() {
    drawerEl.hidden = true;
    backdropEl.hidden = true;
  }

  async function probeHealth() {
    if (!CONCIERGE_CONFIG.FEATURES.enableAiDesk) return;
    const endpoint = (CONCIERGE_CONFIG.WORKER_ENDPOINT || '').replace(/\/+$/, '');
    if (!endpoint || endpoint.includes('{{')) return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const res = await fetch(`${endpoint}/api/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json && json.ok) {
        available = Boolean(json.aiEnabled);
        updateVisibility();
        if (onHealthUpdate) {
          onHealthUpdate({
            aiEnabled: Boolean(json.aiEnabled),
            ocrEnabled: Boolean(json.ocrEnabled ?? json.aiEnabled),
            provider: json.provider || 'off',
            turnstileRequired: Boolean(json.turnstileRequired),
          });
        }
      }
    } catch {
      // Silent graceful degradation: Worker not deployed yet or offline
      available = false;
      updateVisibility();
      if (onHealthUpdate) onHealthUpdate({ aiEnabled: false, ocrEnabled: false, provider: 'off' });
    } finally {
      clearTimeout(timer);
    }
  }

  async function sendRequest(action = 'chat') {
    const text = inputEl.value.trim();
    if (!text || busy) return;
    const state = getState();
    const endpoint = (CONCIERGE_CONFIG.WORKER_ENDPOINT || '').replace(/\/+$/, '');

    busy = true;
    sendBtn.disabled = true;
    parseActionBtn.disabled = true;
    inputEl.value = '';

    history.push({ role: 'user', content: action === 'parse' ? `[Pre-Fill Dossier] ${text}` : text });
    history.push({
      role: 'assistant',
      content: action === 'parse' ? 'Organizing details into your Case Dossier…' : 'Reviewing with the Concierge Desk…',
    });
    renderMessages();

    try {
      const turnstileToken = await getTurnstileToken(action === 'parse' ? 'parse' : 'chat');
      const res = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          mode: state?.mode || 'landing',
          message: text,
          history: history.slice(-7, -2),
          cf_turnstile_token: turnstileToken || undefined,
          dossierSummary: state?.mode
            ? {
                caseId: state.caseId,
                mode: state.mode,
                activeItem: state.items[state.activeItemIndex] || {},
                appraisal: state.mode === 'appraisal' ? state.appraisal : undefined,
              }
            : null,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Concierge AI is temporarily unavailable.');
      }

      history.pop(); // remove placeholder
      if (action === 'parse' && data.parsed && typeof data.parsed === 'object') {
        const appliedCount = onApplyParsed(data.parsed);
        history.push({
          role: 'assistant',
          content:
            data.reply ||
            `I have pre-filled ${appliedCount} field(s) in your active Dossier for your review. Please verify every detail—only Rayan Gems Inc. performs final identification and evaluation.`,
        });
        onNotify(`Pre-filled ${appliedCount} dossier field(s) for review.`);
      } else {
        history.push({
          role: 'assistant',
          content: data.reply || 'Please continue completing your Digital Case Dossier for specialist review.',
        });
      }
      renderMessages();
    } catch (err) {
      history.pop();
      history.push({
        role: 'assistant',
        content:
          'The live AI assistant is currently resting or rate-limited. All guided intake flows, gemological insights, and dossier submissions remain 100% active.',
      });
      renderMessages();
      if (err?.message) onNotify('AI Desk unavailable — continuing with built-in concierge guidance.');
    } finally {
      busy = false;
      sendBtn.disabled = false;
      parseActionBtn.disabled = false;
    }
  }

  openBtn.addEventListener('click', () => open({ focusForParse: false }));
  smartParseBtn.addEventListener('click', () => open({ focusForParse: true }));
  closeBtn.addEventListener('click', close);
  backdropEl.addEventListener('click', close);
  sendBtn.addEventListener('click', () => sendRequest('chat'));
  parseActionBtn.addEventListener('click', () => sendRequest('parse'));
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendRequest('chat');
    }
  });

  return {
    probeHealth,
    updateVisibility,
    open,
    close,
  };
}
