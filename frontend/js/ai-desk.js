/**
 * Optional AI Concierge Desk Assistant + "Smart Parse into Dossier".
 * Features context-aware quick-reply starter chips per intake mode,
 * live Missing-Field Coach context, and one-click "Apply Specs to Dossier" affordances.
 *
 * Probes WORKER_ENDPOINT/api/health with a short timeout; if the Worker is offline,
 * rate-limited, or has AI_PROVIDER=off, all AI UI remains cleanly hidden and the
 * platform operates 100% via the built-in Rule-Based Concierge Engine.
 */

import { CONCIERGE_CONFIG } from '../config.js';
import { escapeHtml } from './dossier.js';
import {
  getTurnstileToken,
  warmTurnstileToken,
  dockTurnstileSlot,
  setTurnstileRequired,
  hideAndResetTurnstileWidget,
  isTurnstileErrorResponse,
} from './turnstile.js';

const STARTER_CHIPS_BY_MODE = {
  landing: [
    { label: 'Which desk fits my inquiry?', prompt: 'Help me choose the right Rayan Gems desk for my situation.' },
    { label: 'NYC office hours & visits', prompt: 'Where is your NYC office located, what are your hours, and how do appointments work?' },
    { label: 'Why lab reports matter', prompt: 'Why do GIA, AGL, GRS, SSEF, or Gübelin reports matter when buying or selling?' },
    { label: 'Store & 7-day return policy', prompt: 'Where can I browse available jewelry and what is your return policy?' },
  ],
  'retail-buy': [
    { label: 'Natural vs. lab-grown', prompt: 'How should I weigh natural vs. laboratory-grown diamonds for long-term value?' },
    { label: 'Emerald oil vs. resin', prompt: 'Can you explain traditional cedarwood oil vs. resin fillers in emeralds?' },
    { label: 'What should I prepare?', prompt: 'What details help Rayan Gems curate the strongest acquisition options?' },
    { label: "What's missing in my file?", prompt: "What's missing in my current dossier, and how should I proceed?" },
  ],
  'retail-sell': [
    { label: 'Sale vs. consignment vs. auction', prompt: 'How do direct sale, private consignment, and auction placement compare?' },
    { label: 'How to read hallmarks', prompt: 'How do I read metal purity stamps like 750, 585, Pt950, or 1/20 14K GF?' },
    { label: 'Daylight photo tips', prompt: 'What photos and paperwork should I gather before submitting my dossier?' },
    { label: "What's missing in my file?", prompt: "What's missing in my current dossier before I submit?" },
  ],
  estate: [
    { label: 'Estate prep checklist', prompt: 'We have an inherited estate jewelry collection—what should we gather first?' },
    { label: 'For executors & attorneys', prompt: 'How does Rayan Gems work with estate attorneys and executors on multi-piece estates?' },
    { label: 'Signed vs. unmarked pieces', prompt: 'How should we sort signed vintage pieces vs. unmarked heirlooms before consultation?' },
    { label: "What's missing in my file?", prompt: "What's missing in my current estate dossier before submitting?" },
  ],
  'trade-buy': [
    { label: 'RFQ spec checklist', prompt: 'What exact technical specs and exclusions make a 47th St RFQ fastest to fill?' },
    { label: 'GIA / GRS / SSEF callouts', prompt: 'Remind me how GIA, GRS, AGL, and SSEF/Gübelin differ on Pigeon Blood and Royal Blue.' },
    { label: '47th St memo & logistics', prompt: 'How should I specify memo terms and NYC 47th St vs. armored logistics?' },
    { label: "What's missing in my RFQ?", prompt: "What's missing in my current Trade RFQ dossier?" },
  ],
  'trade-sell': [
    { label: 'Confidential matching rules', prompt: 'How does confidential off-market private matching work at Rayan Gems?' },
    { label: 'Parcel submission tips', prompt: 'What details should I include when offering a diamond/gemstone parcel or estate lot?' },
    { label: 'Treatment disclosure check', prompt: 'What treatment disclosures (H/F/CE/U) should be clear before offering corundum or emerald?' },
    { label: "What's missing in my offer?", prompt: "What's missing in my current Trade Offer dossier?" },
  ],
  appraisal: [
    { label: 'Insurance vs. In-Depth Appraisal', prompt: 'Should I use the Insurance Company track, Rayan Gems Inc. In-Depth Appraisal, or Both?' },
    { label: 'Insurance (RRV) vs. Estate (FMV)', prompt: 'When should an appraisal use Retail Replacement Value vs. Fair Market Value?' },
    { label: 'Prior appraisals & Lab OCR', prompt: 'Can I upload a prior third-party appraisal or scan a lab report, and how are they treated?' },
    { label: "What's missing in my take-in?", prompt: "What's missing in my current appraisal take-in dossier?" },
  ],
};

function computeMissingFields(state) {
  if (!state || !state.mode) return [];
  const missing = [];
  const item0 = state.items?.[0] || {};
  const name =
    state.mode === 'appraisal'
      ? [state.client?.firstName, state.client?.lastName].filter(Boolean).join(' ').trim()
      : (state.client?.fullName || '').trim();

  if (state.mode === 'appraisal') {
    if (!name) missing.push('Client first and last name');
    if (!state.client?.email?.trim()) missing.push('Email address');
    if (!state.client?.mobile?.trim()) missing.push('Mobile # (with country code)');
    if (!state.client?.address?.trim()) missing.push('Full mailing address');
    if (!state.appraisal?.function) missing.push('Function of Appraisal (e.g., Insurance, Estate planning)');
    if (!state.appraisal?.purpose) missing.push('Purpose of Appraisal (e.g., Retail Replacement Value, Fair Market Value)');
    if (!state.appraisal?.desiredValue?.trim()) missing.push('Desired Value / reference figure');
    if (!state.appraisal?.hasInsurance) missing.push('Insurance Company (Yes/No/Maybe)');
    if (
      ['rayan_indepth_appraisal', 'both'].includes(state.appraisal?.deliveryPreference) &&
      !state.appraisal?.feeConfirmationAcknowledged
    ) {
      missing.push('Scope, turnaround & potential additional fee confirmation checkbox');
    }
    if (!item0.itemType) missing.push('Type of Item');
    if (!item0.condition) missing.push('Condition of Item');
  } else if (state.mode === 'retail-buy') {
    if (!item0.category) missing.push('Primary category (Diamond, Colored Stone, Jewelry, Watch)');
    if (!item0.speciesOrVariety && !item0.shapeOrCut && !item0.itemType) missing.push('Stone/piece preferences (or "Guide me")');
    if (!state.commercial?.budgetOrTarget) missing.push('Target budget range');
    if (!name) missing.push('Your name');
    if (!state.client?.email?.trim()) missing.push('Email address');
  } else if (state.mode === 'retail-sell' || state.mode === 'estate') {
    if (!state.commercial?.submissionType) missing.push('Submission scope (Single, Multiple, or Estate)');
    if (!item0.category && !item0.itemType) missing.push('Item category & type');
    if (!item0.laboratory) missing.push('Lab certificate status (or None)');
    if (!state.commercial?.sellingGoal) missing.push('Selling goal / strategy');
    if (!name) missing.push('Your name');
    if (!state.client?.email?.trim()) missing.push('Email address');
  } else if (state.mode === 'trade-buy') {
    if (!state.commercial?.requestType && !state.commercial?.rapidPasteText?.trim()) missing.push('Request type (RFQ / Memo / Wanted List)');
    if (!item0.category && !item0.caratOrDimensions && !state.commercial?.rapidPasteText?.trim()) missing.push('Technical specs (stone, ct/mm, grades, lab)');
    if (!state.commercial?.budgetOrTarget) missing.push('Target price / Rap % ceiling');
    if (!state.client?.company?.trim()) missing.push('Company name');
    if (!name) missing.push('Dealer contact name');
    if (!state.client?.email?.trim()) missing.push('Business email');
  } else if (state.mode === 'trade-sell') {
    if (!state.commercial?.offerType && !state.commercial?.rapidPasteText?.trim()) missing.push('Offer type');
    if (!item0.category && !item0.pieceCountOrGrossWeight && !state.commercial?.rapidPasteText?.trim()) missing.push('Merchandise specs (weight/count, lab, disclosure)');
    if (!state.commercial?.askingTerms) missing.push('Asking price / terms');
    if (!state.client?.company?.trim()) missing.push('Company name');
    if (!name) missing.push('Dealer contact name');
    if (!state.client?.email?.trim()) missing.push('Business email');
  }
  return missing;
}

export function createAiDesk({
  openBtn,
  smartParseBtn,
  drawerEl,
  backdropEl,
  closeBtn,
  messagesEl,
  chipsEl,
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
  // Short-lived, HMAC-signed, origin+IP-bound chat session pass (kept in memory only)
  let chatSessionToken = '';
  let chatSessionExpiresAt = 0;

  function hasValidChatSession() {
    // Refresh proactively 30s before TTL expiry
    return Boolean(chatSessionToken && Date.now() < chatSessionExpiresAt - 30_000);
  }

  function clearChatSession() {
    chatSessionToken = '';
    chatSessionExpiresAt = 0;
  }
  let history = [
    {
      role: 'assistant',
      content:
        'Welcome to the Rayan Gems Concierge Desk. Tell me what you have in mind—or pick a quick topic below. I can help you choose the right desk, clarify lab reports or hallmarks, check what is missing in your file, or organize a plain-English description into your Dossier.',
    },
  ];

  function renderStarterChips() {
    if (!chipsEl) return;
    const state = getState();
    const modeKey = state?.mode && STARTER_CHIPS_BY_MODE[state.mode] ? state.mode : 'landing';
    const chips = STARTER_CHIPS_BY_MODE[modeKey];
    chipsEl.innerHTML = chips
      .map(
        (c, i) => `
          <button type="button" class="ai-chip" data-chip-idx="${i}" ${busy ? 'disabled' : ''}>
            ${escapeHtml(c.label)}
          </button>
        `
      )
      .join('');

    chipsEl.querySelectorAll('[data-chip-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = chips[Number(btn.dataset.chipIdx)];
        if (!picked || busy) return;
        inputEl.value = picked.prompt;
        sendRequest('chat');
      });
    });
  }

  function renderMessages() {
    const state = getState();
    const canApply = Boolean(state?.mode && !state?.submitted && CONCIERGE_CONFIG.FEATURES.enableSmartParse);

    messagesEl.innerHTML = history
      .map((m, idx) => {
        const applyBtnHtml =
          m.role === 'assistant' && m.suggestParseSource && canApply && !m.applied
            ? `<div class="ai-msg-actions">
                <button type="button" class="btn btn-outline-gold btn-sm" data-apply-msg="${idx}" ${busy ? 'disabled' : ''}>
                  ✦ Apply Specs to Dossier
                </button>
              </div>`
            : '';
        return `
          <div class="ai-msg ${m.role === 'user' ? 'user' : 'assistant'}">
            <div>${escapeHtml(m.content)}</div>
            ${applyBtnHtml}
          </div>
        `;
      })
      .join('');

    messagesEl.querySelectorAll('[data-apply-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const msg = history[Number(btn.dataset.applyMsg)];
        if (!msg?.suggestParseSource || busy) return;
        msg.applied = true;
        sendRequest('parse', msg.suggestParseSource);
      });
    });

    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function updateVisibility() {
    const state = getState();
    openBtn.hidden = !available;
    const inWorkspace = Boolean(state && state.mode && !state.submitted);
    smartParseBtn.hidden = !(available && CONCIERGE_CONFIG.FEATURES.enableSmartParse && inWorkspace);
    parseActionBtn.hidden = !(available && CONCIERGE_CONFIG.FEATURES.enableSmartParse && inWorkspace);
    if (!drawerEl.hidden) renderStarterChips();
  }

  function open({ focusForParse = false } = {}) {
    if (!available) return;
    updateVisibility();
    renderStarterChips();
    renderMessages();
    dockTurnstileSlot('drawer');
    drawerEl.hidden = false;
    backdropEl.hidden = false;
    // Only pre-warm Turnstile when no active multi-turn chat session pass exists
    if (!hasValidChatSession()) {
      warmTurnstileToken('chat');
    } else {
      hideAndResetTurnstileWidget();
    }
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
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`${endpoint}/api/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json && json.ok) {
        available = Boolean(json.aiEnabled);
        setTurnstileRequired(Boolean(json.turnstileRequired));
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
      available = false;
      updateVisibility();
      if (onHealthUpdate) onHealthUpdate({ aiEnabled: false, ocrEnabled: false, provider: 'off' });
    } finally {
      clearTimeout(timer);
    }
  }

  async function sendRequest(action = 'chat', overrideText = null) {
    const text = String(overrideText !== null ? overrideText : inputEl.value).trim();
    if (!text || busy) return;
    const state = getState();
    const endpoint = (CONCIERGE_CONFIG.WORKER_ENDPOINT || '').replace(/\/+$/, '');

    busy = true;
    sendBtn.disabled = true;
    parseActionBtn.disabled = true;
    if (overrideText === null) inputEl.value = '';

    history.push({ role: 'user', content: action === 'parse' ? `[Apply to Dossier] ${text}` : text });
    history.push({
      role: 'assistant',
      content: action === 'parse' ? 'Organizing those specifications into your Case Dossier…' : 'Reviewing with the Concierge Desk…',
    });
    renderStarterChips();
    renderMessages();

    try {
      const missingFields = computeMissingFields(state);
      const tokenAction = action === 'parse' ? 'parse' : 'chat';

      const postWithAuth = async (forceTurnstileRefresh = false) => {
        let sessionToUse = '';
        let turnstileToken = '';

        if (!forceTurnstileRefresh && hasValidChatSession()) {
          sessionToUse = chatSessionToken;
        } else {
          clearChatSession();
          turnstileToken = await getTurnstileToken(tokenAction, { forceRefresh: forceTurnstileRefresh });
        }

        const res = await fetch(`${endpoint}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            mode: state?.mode || 'landing',
            message: text,
            history: history.slice(-7, -2).map((h) => ({ role: h.role, content: h.content })),
            chat_session_token: sessionToUse || undefined,
            cf_turnstile_token: turnstileToken || undefined,
            dossierSummary: state?.mode
              ? {
                  caseId: state.caseId,
                  mode: state.mode,
                  intakeEntry: state.intakeEntry,
                  pieceCount: state.items?.length || 1,
                  activeItem: state.items[state.activeItemIndex] || {},
                  appraisal: state.mode === 'appraisal' ? state.appraisal : undefined,
                  appraisalDeliveryPreference:
                    state.mode === 'appraisal'
                      ? state.appraisal?.deliveryPreference || 'insurance_direct_quote'
                      : undefined,
                  feeConfirmationAcknowledged:
                    state.mode === 'appraisal'
                      ? Boolean(state.appraisal?.feeConfirmationAcknowledged)
                      : undefined,
                  referenceDocsCount: (state.attachments || []).filter((a) => a.isReferenceDoc).length,
                  missingFields: missingFields.slice(0, 6),
                }
              : null,
          }),
        });
        const json = await res.json().catch(() => ({}));
        return { res, json };
      };

      let { res, json: data } = await postWithAuth(false);

      // Retry once with a freshly minted Turnstile token on 403 session expiry or Turnstile failure
      if (!res.ok && isTurnstileErrorResponse(res.status, data)) {
        console.warn('[Concierge AI] Session/Turnstile 403 — refreshing Turnstile token and retrying once', {
          status: res.status,
          code: data.code || 'TURNSTILE_403',
          turnstileErrors: data.turnstileErrors || [],
        });
        clearChatSession();
        ({ res, json: data } = await postWithAuth(true));
      }

      if (!res.ok || !data.ok) {
        const err = new Error(data.error || `HTTP ${res.status}`);
        err.status = res.status;
        err.code = data.code || `HTTP_${res.status}`;
        err.turnstileErrors = data.turnstileErrors || [];
        err.isTurnstile = isTurnstileErrorResponse(res.status, data);
        throw err;
      }

      // Store newly issued HMAC chat session pass and collapse Turnstile so follow-up turns stay seamless
      if (data.chatSessionToken) {
        chatSessionToken = String(data.chatSessionToken);
        chatSessionExpiresAt = Number(data.chatSessionExpiresAt || Date.now() + 18 * 60 * 1000);
        hideAndResetTurnstileWidget();
      }

      history.pop();
      if (action === 'parse' && data.parsed && typeof data.parsed === 'object') {
        const appliedCount = onApplyParsed(data.parsed);
        history.push({
          role: 'assistant',
          content:
            data.reply ||
            `I have pre-filled ${appliedCount} AI-assisted field(s) in your active Dossier for your review. Please verify every detail—final evaluation is performed solely by Rayan Gems Inc.`,
        });
        onNotify(
          appliedCount > 0
            ? `Applied ${appliedCount} AI-assisted field(s) to your Dossier for review.`
            : 'No structured fields detected to pre-fill—add specs directly in your Dossier.'
        );
      } else {
        history.push({
          role: 'assistant',
          content: data.reply || 'Please continue completing your Digital Case Dossier for specialist review.',
          suggestParseSource: data.suggestApplyToDossier ? text : '',
        });
      }
      renderMessages();
    } catch (err) {
      console.warn('[Concierge AI] Request failed', {
        status: err?.status || 0,
        code: err?.code || 'NETWORK_ERROR',
        turnstileErrors: err?.turnstileErrors || [],
        message: err?.message || 'unknown',
      });
      history.pop();
      const friendlyMsg = err?.isTurnstile
        ? 'Security verification could not complete for this message—please try sending once more or refresh the page. Your guided dossier remains fully active.'
        : err?.status === 429
          ? 'The Concierge Desk is pacing requests right now. Please wait a moment or continue completing your Digital Case Dossier.'
          : 'The live AI assistant is momentarily unavailable. All guided intake flows, gemological insights, and dossier submissions remain 100% active.';
      history.push({ role: 'assistant', content: friendlyMsg });
      renderMessages();
      onNotify(err?.isTurnstile ? 'Security check needed — please retry your message.' : 'AI Desk temporarily unavailable — guided dossier remains active.');
    } finally {
      busy = false;
      sendBtn.disabled = false;
      parseActionBtn.disabled = false;
      renderStarterChips();
      renderMessages();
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
    clearSession: () => {
      clearChatSession();
      hideAndResetTurnstileWidget();
    },
  };
}
