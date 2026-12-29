/**
 * Rayan Gems Inc. — Smart Jewelry Concierge Main Entry Point
 * Handles theme switching (Dark Salon default / Light Editorial toggle),
 * URL deep-link routing (?mode=...), MineralAtlas JSON hydration,
 * live state binding, Direct Web Submit (Cloudflare Worker / Resend),
 * and multi-channel zero-loss handoff (WhatsApp, Copy, Print PDF, mailto:).
 */

import { CONCIERGE_CONFIG } from '../config.js';
import {
  MODE_META,
  createInitialState,
  saveDraft,
  loadDraft,
  clearDraft,
} from './state.js';
import {
  renderDossierCard,
  formatDossierText,
  buildWhatsAppUrl,
  buildMailtoUrl,
  buildDossierPayload,
  escapeHtml,
} from './dossier.js';
import {
  getStepsForMode,
  renderActiveStep,
  validateState,
  addNewItemToState,
} from './flows.js';
import { bindUploaderEvents } from './uploader.js';
import { prepareLabScanPayload } from './pdf-hybrid.js';
import { applyLabOcrToItem } from './ocr-mapper.js';
import { createHallmarkDecoder } from './helpers.js';
import { createAiDesk } from './ai-desk.js';
import { initTurnstile, initWebAnalytics, getTurnstileToken, warmTurnstileToken, isTurnstileErrorResponse } from './turnstile.js';
import {
  addCustomTradeAffiliation,
  filterSeededAffiliations,
  formatTradeAffiliationsString,
  removeTradeAffiliation,
  toggleTradeAffiliation,
} from './trade-affiliations.js';

const THEME_STORAGE_KEY = 'rg_concierge_theme';

let DATA = null;
let STATE = createInitialState(null);
let DECODER = null;
let AI_DESK = null;
let OCR_ENABLED = false;
let AFF_MENU_OPEN = false;
let AFF_QUERY = '';

/* ---------- DOM References ---------- */
const els = {
  landingView: document.getElementById('landingView'),
  workspaceView: document.getElementById('workspaceView'),
  draftResumeSlot: document.getElementById('draftResumeSlot'),
  wsPillarBadge: document.getElementById('wsPillarBadge'),
  wsTitle: document.getElementById('wsTitle'),
  rapidModeToggle: document.getElementById('rapidModeToggle'),
  stepRail: document.getElementById('stepRail'),
  intakeMount: document.getElementById('intakeMount'),
  dossierColumn: document.getElementById('dossierColumn'),
  dossierCard: document.getElementById('dossierCard'),
  mobileDossierBar: document.getElementById('mobileDossierBar'),
  btnToggleMobileDossier: document.getElementById('btnToggleMobileDossier'),
  btnHomeLogo: document.getElementById('btnHomeLogo'),
  btnBackHome: document.getElementById('btnBackHome'),
  btnThemeToggle: document.getElementById('btnThemeToggle'),
  themeIcon: document.getElementById('themeIcon'),
  themeLabel: document.getElementById('themeLabel'),
  btnClearSession: document.getElementById('btnClearSession'),
  toastContainer: document.getElementById('toastContainer'),
};

/* ---------- Notifications ---------- */
function showToast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  els.toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 220ms ease';
    setTimeout(() => el.remove(), 240);
  }, 3400);
}

/* ---------- Theme Engine (Dark Salon Default) ---------- */
function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', t === 'dark' ? '#0b0c0f' : '#faf8f4');
  els.themeIcon.textContent = t === 'dark' ? '☀' : '☾';
  els.themeLabel.textContent = t === 'dark' ? 'Light' : 'Dark';

  // Lazy WebP theme logo swap — only fetches the active theme's crests
  const headerCrest = document.getElementById('headerCrestImg');
  const heroCrest = document.getElementById('heroCrestImg');
  if (headerCrest) {
    headerCrest.src = t === 'dark' ? './assets/crest-gold.webp' : './assets/crest-charcoal.webp';
  }
  if (heroCrest) {
    heroCrest.src = t === 'dark' ? './assets/LOGO2019-.webp' : './assets/LOGO2019.webp';
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, t);
  } catch {
    // Ignore
  }
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    // Ignore
  }
  applyTheme(saved || CONCIERGE_CONFIG.DEFAULT_THEME || 'dark');
  els.btnThemeToggle.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });
}

/* ---------- URL Deep-Link Router ---------- */
function getModeFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('mode') || '').trim().toLowerCase();
  return MODE_META[raw] ? raw : null;
}

function setUrlMode(mode, { replace = false } = {}) {
  const url = new URL(window.location.href);
  if (mode) url.searchParams.set('mode', mode);
  else url.searchParams.delete('mode');
  if (replace) window.history.replaceState({ mode }, '', url.toString());
  else window.history.pushState({ mode }, '', url.toString());
}

/* ---------- State Path Helpers ---------- */
function getFieldByPath(path) {
  if (path === 'hpWebsite') return STATE.hpWebsite;
  if (path.startsWith('item.otherValues.')) {
    const subKey = path.slice('item.otherValues.'.length);
    const active = STATE.items[STATE.activeItemIndex];
    return active?.otherValues?.[subKey] || '';
  }
  if (path.startsWith('otherValues.')) {
    const subKey = path.slice('otherValues.'.length);
    return STATE.otherValues?.[subKey] || '';
  }
  const [root, key] = path.split('.');
  if (root === 'item') return STATE.items[STATE.activeItemIndex]?.[key] || '';
  return STATE[root]?.[key] || '';
}

function setFieldByPath(path, value) {
  if (path === 'hpWebsite') {
    STATE.hpWebsite = value;
    return;
  }
  if (path.startsWith('item.otherValues.')) {
    const subKey = path.slice('item.otherValues.'.length);
    const active = STATE.items[STATE.activeItemIndex];
    if (active) {
      if (!active.otherValues || typeof active.otherValues !== 'object') active.otherValues = {};
      active.otherValues[subKey] = value;
    }
    if (CONCIERGE_CONFIG.FEATURES.enableDraftAutosave) saveDraft(STATE);
    return;
  }
  if (path.startsWith('otherValues.')) {
    const subKey = path.slice('otherValues.'.length);
    if (!STATE.otherValues || typeof STATE.otherValues !== 'object') STATE.otherValues = {};
    STATE.otherValues[subKey] = value;
    if (CONCIERGE_CONFIG.FEATURES.enableDraftAutosave) saveDraft(STATE);
    return;
  }
  const [root, key] = path.split('.');
  if (root === 'item') {
    const active = STATE.items[STATE.activeItemIndex];
    if (active) active[key] = value;
  } else if (STATE[root] && key) {
    STATE[root][key] = value;
  }
  if (CONCIERGE_CONFIG.FEATURES.enableDraftAutosave) saveDraft(STATE);
}

/* ---------- Rendering ---------- */
function renderStepRail() {
  if (STATE.submitted || STATE.layout === 'rapid') {
    els.stepRail.innerHTML = '';
    return;
  }
  const steps = getStepsForMode(STATE.mode);
  const pct = Math.round(((STATE.stepIndex + 1) / steps.length) * 100);
  els.stepRail.innerHTML = `
    <div class="step-rail-meta">
      <span>Step ${STATE.stepIndex + 1} of ${steps.length} · <strong>${escapeHtml(steps[STATE.stepIndex].title)}</strong></span>
      <span style="font-family:var(--font-mono);">${pct}%</span>
    </div>
    <div class="step-rail-bar"><div class="step-rail-fill" style="width:${pct}%"></div></div>
    <div class="step-pills" role="tablist">
      ${steps
        .map(
          (s, idx) => `
            <button
              type="button"
              class="step-pill ${idx === STATE.stepIndex ? 'is-active' : idx < STATE.stepIndex ? 'is-done' : ''}"
              data-jump-step="${idx}"
              role="tab"
              aria-selected="${idx === STATE.stepIndex}"
            >
              ${idx + 1}. ${escapeHtml(s.title)}
            </button>
          `
        )
        .join('')}
    </div>
  `;

  els.stepRail.querySelectorAll('[data-jump-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = Number(btn.dataset.jumpStep);
      if (target > STATE.stepIndex) {
        const errs = validateState(STATE);
        if (errs.length) {
          showToast(errs[0]);
          return;
        }
      }
      STATE.stepIndex = target;
      renderWorkspace();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function renderLanding() {
  els.landingView.hidden = false;
  els.workspaceView.hidden = true;
  els.mobileDossierBar.hidden = true;
  els.dossierColumn.classList.remove('is-mobile-open');

  const draft = loadDraft();
  els.btnClearSession.hidden = !draft;
  if (draft && MODE_META[draft.mode]) {
    els.draftResumeSlot.innerHTML = `
      <div class="draft-resume-banner">
        <span>Unfinished <strong>${escapeHtml(MODE_META[draft.mode].title)}</strong> dossier (<span style="font-family:var(--font-mono);">${escapeHtml(draft.caseId)}</span>) saved in this session.</span>
        <button type="button" class="btn btn-outline-gold btn-sm" id="btnResumeDraft">Resume Dossier</button>
        <button type="button" class="btn btn-ghost btn-sm" id="btnDiscardDraft">Discard</button>
      </div>
    `;
    els.draftResumeSlot.querySelector('#btnResumeDraft')?.addEventListener('click', () => {
      STATE = draft;
      setUrlMode(STATE.mode);
      renderWorkspace();
    });
    els.draftResumeSlot.querySelector('#btnDiscardDraft')?.addEventListener('click', () => {
      clearDraft();
      renderLanding();
      showToast('Saved session draft cleared.');
    });
  } else {
    els.draftResumeSlot.innerHTML = '';
  }

  if (AI_DESK) AI_DESK.updateVisibility();
}

function refreshLiveDossier() {
  renderDossierCard(els.dossierCard, STATE, DATA);
  bindDossierActions();
}

function bindDossierActions() {
  els.dossierCard.querySelectorAll('[data-dossier-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.dossierAction;
      if (act === 'copy') handleCopyDossier();
      else if (act === 'print') handlePrintDossier();
      else if (act === 'whatsapp') handleWhatsAppDispatch();
      else if (act === 'close-mobile') {
        els.dossierColumn.classList.remove('is-mobile-open');
        els.btnToggleMobileDossier.textContent = 'View Dossier';
      }
    });
  });
}

function renderWorkspace() {
  const meta = MODE_META[STATE.mode];
  if (!meta) {
    renderLanding();
    return;
  }

  els.landingView.hidden = true;
  els.workspaceView.hidden = false;
  els.mobileDossierBar.hidden = false;
  els.btnClearSession.hidden = false;

  els.wsPillarBadge.textContent = meta.pillarLabel;
  els.wsTitle.textContent = meta.title;

  // Trade Rapid Sheet toggle visibility
  els.rapidModeToggle.hidden = !meta.supportsRapidMode || STATE.submitted;
  els.rapidModeToggle.querySelectorAll('[data-layout]').forEach((btn) => {
    const active = btn.dataset.layout === STATE.layout;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  renderStepRail();
  els.intakeMount.innerHTML = renderActiveStep(STATE, DATA, {
    ocrEnabled: OCR_ENABLED && CONCIERGE_CONFIG.FEATURES.enableLabOcr,
    affMenuOpen: AFF_MENU_OPEN,
    affQuery: AFF_QUERY,
  });
  bindIntakeEvents();
  refreshLiveDossier();

  if (AI_DESK) AI_DESK.updateVisibility();

  // Gently pre-warm a single-use Turnstile token when entering the final dispatch step or Rapid Sheet
  const steps = getStepsForMode(STATE.mode);
  if (!STATE.submitted && (STATE.layout === 'rapid' || STATE.stepIndex === steps.length - 1)) {
    warmTurnstileToken('submit');
  }
}

function bindIntakeEvents() {
  const root = els.intakeMount;

  // Text / Select / Textarea live bindings
  root.querySelectorAll('[data-bind]').forEach((el) => {
    const path = el.dataset.bind;
    const isSelect = el.tagName === 'SELECT';
    el.addEventListener(isSelect ? 'change' : 'input', (e) => {
      const prevVal = getFieldByPath(path);
      const nextVal = e.target.value;
      setFieldByPath(path, nextVal);
      refreshLiveDossier();

      // Re-render current step when a field triggers conditional reveals, dynamic insights,
      // or toggles any dropdown into/out of "Other" / "OTHER" free-text mode
      const structuralFields = new Set([
        'item.itemType',
        'item.speciesOrVariety',
        'item.laboratory',
        'item.treatmentStatus',
        'item.category',
      ]);
      const toggledOther =
        isSelect &&
        (nextVal === 'Other' || nextVal === 'OTHER' || prevVal === 'Other' || prevVal === 'OTHER');
      if (structuralFields.has(path) || toggledOther) {
        renderWorkspace();
      }
    });

    // On blur for notes/reportNumber, re-render to run FTC Misnomer / C08 Sentinel / Lab format checks smoothly
    if (path === 'item.notes' || path === 'item.reportNumber' || path === 'item.hallmarks') {
      el.addEventListener('blur', () => renderWorkspace());
    }
  });

  // Checkbox bindings
  root.querySelectorAll('[data-bind-check]').forEach((el) => {
    el.addEventListener('change', (e) => {
      setFieldByPath(el.dataset.bindCheck, e.target.checked);
      renderWorkspace();
    });
  });

  // Choice cards
  root.querySelectorAll('[data-choice-field]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const field = btn.dataset.choiceField;
      const val = btn.dataset.choiceValue;
      setFieldByPath(field, val);
      if (field === 'appraisal.deliveryPreference') {
        if (val === 'insurance_direct_quote') {
          STATE.appraisal.feeConfirmationAcknowledged = false;
        } else {
          STATE.appraisal.showAdvancedDelivery = true;
        }
        saveDraft(STATE);
      }
      renderWorkspace();
    });
  });

  // Expandable Advanced / Multi-Purpose Documentation disclosure (Appraisal)
  root.querySelectorAll('[data-toggle-advanced-delivery]').forEach((btn) => {
    btn.addEventListener('click', () => {
      STATE.appraisal.showAdvancedDelivery = !STATE.appraisal.showAdvancedDelivery;
      saveDraft(STATE);
      renderWorkspace();
    });
  });

  // Appraisal recommended purpose quick-apply
  root.querySelectorAll('[data-apply-purpose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      STATE.appraisal.purpose = btn.dataset.applyPurpose;
      saveDraft(STATE);
      renderWorkspace();
      showToast(`Applied recommended purpose: ${btn.dataset.applyPurpose}`);
    });
  });

  // Multi-item controls
  root.querySelectorAll('[data-select-item]').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      if (e.target.closest('[data-remove-item]')) return;
      STATE.activeItemIndex = Number(tab.dataset.selectItem);
      renderWorkspace();
    });
  });
  root.querySelectorAll('[data-remove-item]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.removeItem);
      if (STATE.items.length <= 1) return;
      STATE.items.splice(idx, 1);
      STATE.items.forEach((it, i) => {
        it.itemIndex = i + 1;
      });
      STATE.activeItemIndex = Math.max(0, Math.min(STATE.activeItemIndex, STATE.items.length - 1));
      saveDraft(STATE);
      renderWorkspace();
    });
  });
  root.querySelectorAll('[data-add-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      addNewItemToState(STATE);
      saveDraft(STATE);
      renderWorkspace();
      showToast(`Added Piece #${STATE.items.length} to your Case Dossier.`);
    });
  });

  // Searchable Multi-Select Trade Affiliations + Inline "+ Add unlisted affiliation"
  const syncAffiliations = (nextList) => {
    STATE.client.tradeAffiliations = nextList;
    STATE.client.tradeAffiliation = formatTradeAffiliationsString(nextList);
    if (CONCIERGE_CONFIG.FEATURES.enableDraftAutosave) saveDraft(STATE);
  };

  const commitCustomAffiliation = (rawText) => {
    const res = addCustomTradeAffiliation(STATE.client.tradeAffiliations, rawText);
    if (!res.added) {
      if (res.reason === 'duplicate' && res.entry) {
        showToast(`Already selected: ${res.entry.label}`);
      } else {
        showToast('Enter an affiliation or organization name first.');
      }
      return;
    }
    syncAffiliations(res.list);
    AFF_QUERY = '';
    renderWorkspace();
    showToast(
      res.reason === 'matched_seed'
        ? `Selected ${res.entry.label}`
        : `Added custom affiliation: ${res.entry.label}`
    );
  };

  const affSearchEl = root.querySelector('[data-aff-search]');
  if (affSearchEl) {
    affSearchEl.addEventListener('focus', () => {
      if (!AFF_MENU_OPEN) {
        AFF_MENU_OPEN = true;
        const menu = root.querySelector('.affiliation-menu');
        if (menu) menu.hidden = false;
        const toggleBtn = root.querySelector('[data-aff-toggle-menu]');
        if (toggleBtn) toggleBtn.textContent = 'Close ▴';
      }
    });
    affSearchEl.addEventListener('input', (e) => {
      AFF_QUERY = e.target.value;
      AFF_MENU_OPEN = true;
      const pos = e.target.selectionStart;
      renderWorkspace();
      const nextSearch = els.intakeMount.querySelector('[data-aff-search]');
      if (nextSearch) {
        nextSearch.focus();
        if (typeof pos === 'number') nextSearch.setSelectionRange(pos, pos);
      }
    });
    affSearchEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        AFF_MENU_OPEN = false;
        renderWorkspace();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = AFF_QUERY.trim();
        if (!q) return;
        const matches = filterSeededAffiliations(q);
        if (matches.length === 1) {
          syncAffiliations(toggleTradeAffiliation(STATE.client.tradeAffiliations, matches[0].id));
          AFF_QUERY = '';
          renderWorkspace();
        } else if (matches.length === 0) {
          commitCustomAffiliation(q);
        } else {
          // Exact match check or custom add
          commitCustomAffiliation(q);
        }
      }
    });
  }

  root.querySelector('[data-aff-toggle-menu]')?.addEventListener('click', () => {
    AFF_MENU_OPEN = !AFF_MENU_OPEN;
    renderWorkspace();
  });

  root.querySelectorAll('[data-aff-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncAffiliations(toggleTradeAffiliation(STATE.client.tradeAffiliations, btn.dataset.affToggle));
      AFF_MENU_OPEN = true;
      renderWorkspace();
    });
  });

  root.querySelectorAll('[data-aff-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncAffiliations(removeTradeAffiliation(STATE.client.tradeAffiliations, btn.dataset.affRemove));
      renderWorkspace();
    });
  });

  root.querySelector('[data-aff-add-from-query]')?.addEventListener('click', () => {
    commitCustomAffiliation(AFF_QUERY);
  });

  const affCustomInput = root.querySelector('[data-aff-custom-input]');
  root.querySelector('[data-aff-add-custom]')?.addEventListener('click', () => {
    const val = affCustomInput?.value?.trim() || AFF_QUERY.trim();
    commitCustomAffiliation(val);
  });
  affCustomInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCustomAffiliation(affCustomInput.value);
    }
  });

  // Hallmark & Metal Stamp Decoder trigger
  root.querySelectorAll('[data-open-decoder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (DECODER) DECODER.open(btn.dataset.openDecoder || 'stamps');
    });
  });

  // Opt-In Lab Report OCR trigger
  const ocrBtn = root.querySelector('[data-action="trigger-lab-ocr"]');
  const ocrInput = root.querySelector('#labOcrFileInput');
  if (ocrBtn && ocrInput) {
    ocrBtn.addEventListener('click', () => ocrInput.click());
    ocrInput.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      ocrInput.value = '';
      if (f) handleLabOcrScan(f, ocrBtn);
    });
  }

  // File uploader
  bindUploaderEvents(root, STATE, {
    onChange: () => renderWorkspace(),
    onNotify: (msg) => showToast(msg),
  });

  // Step navigation
  root.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dir = btn.dataset.nav;
      const steps = getStepsForMode(STATE.mode);
      if (dir === 'next') {
        const errs = validateState(STATE);
        if (errs.length) {
          showToast(errs[0]);
          return;
        }
        if (STATE.stepIndex < steps.length - 1) {
          STATE.stepIndex += 1;
          saveDraft(STATE);
          renderWorkspace();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } else if (dir === 'prev' && STATE.stepIndex > 0) {
        STATE.stepIndex -= 1;
        renderWorkspace();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });

  // Dispatch & Confirmation actions
  root.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.action;
      if (act === 'submit-web') handleWebSubmit(btn);
      else if (act === 'dispatch-wa') handleWhatsAppDispatch();
      else if (act === 'dispatch-mailto') handleMailtoFallback();
      else if (act === 'copy-dossier') handleCopyDossier();
      else if (act === 'print-dossier') handlePrintDossier();
      else if (act === 'start-new') {
        clearDraft();
        STATE = createInitialState(null);
        setUrlMode(null);
        renderLanding();
      }
    });
  });
}

/* ---------- Dispatch Handlers ---------- */

async function handleCopyDossier() {
  const text = formatDossierText(STATE, DATA, { forWhatsApp: false });
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Copied Digital Case Dossier (${STATE.caseId}) to clipboard.`);
  } catch {
    // Fallback textarea copy
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(`Copied Digital Case Dossier (${STATE.caseId}) to clipboard.`);
  }
}

function handlePrintDossier() {
  window.print();
}

function handleWhatsAppDispatch() {
  const url = buildWhatsAppUrl(STATE, DATA);
  window.open(url, '_blank', 'noopener,noreferrer');
}

function handleMailtoFallback() {
  window.location.href = buildMailtoUrl(STATE, DATA);
}

async function handleWebSubmit(btnEl) {
  const errors = validateState(STATE, { fullSubmit: true });
  if (errors.length) {
    showToast(errors[0]);
    return;
  }

  const endpoint = (CONCIERGE_CONFIG.WORKER_ENDPOINT || '').replace(/\/+$/, '');
  if (!endpoint || endpoint.includes('{{')) {
    STATE.submitAttemptedFailed = true;
    STATE.submissionWarning =
      'Direct email relay is not configured yet. Use one of the zero-loss handoff buttons below so your Case Dossier reaches Rayan Gems immediately.';
    renderWorkspace();
    return;
  }

  const originalText = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = 'Sending via Email…';
  STATE.submitAttemptedFailed = false;
  STATE.submissionWarning = '';

  try {
    const payload = buildDossierPayload(STATE, DATA);
    const formattedText = formatDossierText(STATE, DATA, { forWhatsApp: false });

    const submitWithToken = async (forceRefresh = false) => {
      const turnstileToken = await getTurnstileToken('submit', { forceRefresh });
      const formData = new FormData();
      formData.append('dossier_json', JSON.stringify(payload));
      formData.append('dossier_text', formattedText);
      formData.append('hp_website', STATE.hpWebsite || '');
      formData.append('elapsed_ms', String(Date.now() - STATE.startedAtMs));
      if (turnstileToken) formData.append('cf_turnstile_token', turnstileToken);

      for (const att of STATE.attachments) {
        formData.append('files[]', att.file, att.name);
      }

      const res = await fetch(`${endpoint}/api/submit`, {
        method: 'POST',
        body: formData,
      });
      const json = await res.json().catch(() => ({}));
      return { res, json };
    };

    let { res, json } = await submitWithToken(false);

    if (!res.ok && isTurnstileErrorResponse(res.status, json)) {
      console.warn('[Dossier Submit] Turnstile 403 — refreshing token and retrying once', {
        status: res.status,
        code: json.code || 'TURNSTILE_403',
        turnstileErrors: json.turnstileErrors || [],
      });
      ({ res, json } = await submitWithToken(true));
    }

    if (!res.ok || !json.ok) {
      console.warn('[Dossier Submit] Relay rejected submission', {
        status: res.status,
        code: json.code || `HTTP_${res.status}`,
        turnstileErrors: json.turnstileErrors || [],
      });
      throw new Error(json.error || `Relay returned status ${res.status}`);
    }

    STATE.submitted = true;
    STATE.submissionMethod = 'web';
    STATE.submitAttemptedFailed = false;
    STATE.submissionWarning = '';
    clearDraft();
    renderWorkspace();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(`Case ${STATE.caseId} transmitted privately to Rayan Gems Inc.`);
  } catch (err) {
    STATE.submitAttemptedFailed = true;
    STATE.submissionWarning =
      `We could not complete direct email relay (${err?.message || 'network or anti-bot verification unavailable'}). Your dossier is completely intact—use Compact Email (mailto:), WhatsApp, Copy Formatted Dossier, or Print / Save PDF below.`;
    renderWorkspace();
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = originalText;
  }
}

/* ---------- Opt-In Lab Report OCR Handler (/api/ocr-lab, Hybrid PDF-Text + Capped JPEG) ---------- */
async function handleLabOcrScan(file, btnEl) {
  const maxOcrBytes = CONCIERGE_CONFIG.UPLOAD_LIMITS.ocrMaxBytes || 6 * 1024 * 1024;
  const endpoint = (CONCIERGE_CONFIG.WORKER_ENDPOINT || '').replace(/\/+$/, '');
  const item = STATE.items[STATE.activeItemIndex] || STATE.items[0];
  if (!endpoint || !item) return;

  const originalLabel = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = 'Preparing Certificate…';
  item.ocrRefusalNotice = '';
  item.ocrDiagnosticWarning = '';

  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');

  try {
    // 1) Hybrid client preprocessor: for PDFs extracts (y,x)-sorted text via pdfjs-dist
    //    AND renders Page 1 to capped JPEG (<=1560px, q=0.88), leaving original PDF untouched.
    const prepared = await prepareLabScanPayload(file);
    const scanFile = prepared.scanFile;

    if (scanFile.size > maxOcrBytes) {
      item.ocrExtracted = false;
      item.ocrPopulatedCount = 0;
      item.ocrDiagnosticWarning = `Prepared scan payload (${(scanFile.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 6 MB OCR scan limit. Attach the original file on the Photos & Paperwork step or enter specs manually.`;
      renderWorkspace();
      showToast('Scan payload exceeds 6 MB OCR cap — see diagnostic warning.');
      return;
    }

    // Preserve the original untouched PDF for the Resend intake dossier if room remains
    if (isPdf) {
      const limits = CONCIERGE_CONFIG.UPLOAD_LIMITS;
      const alreadyAttached = STATE.attachments.some((a) => a.name === file.name && a.size === file.size);
      const totalBytes = STATE.attachments.reduce((acc, a) => acc + a.size, 0);
      if (!alreadyAttached && STATE.attachments.length < limits.maxFiles && totalBytes + file.size <= limits.maxTotalBytes) {
        STATE.attachments.push({
          file, // Original untouched PDF
          name: file.name,
          type: 'application/pdf',
          size: file.size,
          originalSize: file.size,
          optimized: false,
          previewUrl: null,
          isReferenceDoc: true,
          documentRole: 'reference_document',
          provenance: 'client_supplied_unverified',
        });
      }
    }

    btnEl.textContent =
      prepared.extractionMode === 'hybrid_text_plus_vision'
        ? 'Scanning PDF Text + Diagram…'
        : 'Scanning Certificate…';

    const ocrWithToken = async (forceRefresh = false) => {
      const turnstileToken = await getTurnstileToken('ocr_lab', { forceRefresh });
      const fd = new FormData();
      fd.append('file', scanFile, scanFile.name);
      if (prepared.extractedText) fd.append('extracted_text', prepared.extractedText);
      fd.append('extraction_mode', prepared.extractionMode);
      fd.append('original_filename', file.name || '');
      if (turnstileToken) fd.append('cf_turnstile_token', turnstileToken);

      const res = await fetch(`${endpoint}/api/ocr-lab`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      return { res, json };
    };

    let { res, json } = await ocrWithToken(false);

    if (!res.ok && isTurnstileErrorResponse(res.status, json)) {
      console.warn('[Lab OCR] Turnstile 403 — refreshing token and retrying once', {
        status: res.status,
        code: json.code || 'TURNSTILE_403',
        turnstileErrors: json.turnstileErrors || [],
      });
      ({ res, json } = await ocrWithToken(true));
    }

    if (!res.ok || !json.ok) {
      const kb = Math.round(scanFile.size / 1024);
      const reason = json.error || `OCR service returned HTTP ${res.status}`;
      console.warn('[Lab OCR] Scan failed', {
        status: res.status,
        code: json.code || `HTTP_${res.status}`,
        payloadKB: kb,
        turnstileErrors: json.turnstileErrors || [],
      });
      item.ocrExtracted = false;
      item.ocrPopulatedCount = 0;
      item.ocrDiagnosticWarning = `${reason} (Payload: ${kb} KB, mode: ${prepared.extractionMode}, status: ${json.code || `HTTP_${res.status}`}). Enter specs manually or attach the original report.`;
      renderWorkspace();
      showToast('Lab report scan returned a diagnostic warning.');
      return;
    }

    if (!json.isLabCertificate) {
      item.ocrExtracted = false;
      item.ocrPopulatedCount = 0;
      item.ocrRefusalNotice =
        json.refusalReason ||
        'This file does not appear to be an official gemological lab certificate. Please attach jewelry photos in the regular Reference Photos uploader instead.';
      renderWorkspace();
      showToast('OCR declined — jewelry photos are never graded visually.');
      return;
    }

    const ex = { ...(json.canonical || {}), ...(json.extracted || {}) };
    const { appliedFieldCount } = applyLabOcrToItem(item, ex, {
      mode: STATE.mode,
      data: DATA,
    });

    // Strict Zero-Field Guardrail: count ONLY non-empty values that actually wrote
    // into visible rendered fields (`appliedFieldCount`). NEVER show CERTIFICATE_STATED when 0!
    if (appliedFieldCount === 0 || json.status === 'warning') {
      const kb = Math.round(scanFile.size / 1024);
      const rawKeys = Object.keys(json.extracted || {})
        .filter((k) => String(json.extracted[k] ?? '').trim() !== '')
        .slice(0, 8)
        .join(', ');
      const previewBit = json.rawPreview
        ? ` · Preview: "${String(json.rawPreview).slice(0, 120)}"`
        : rawKeys
          ? ` · Raw keys: ${rawKeys}`
          : '';
      const diag =
        json.diagnosticReason ||
        'No visible form fields could be populated from this report. Try a clearer Page 1 scan or enter the report number manually.';
      item.ocrExtracted = false;
      item.ocrPopulatedCount = 0;
      item.ocrDiagnosticWarning = `${diag} (Mode: ${STATE.mode}, payload: ${kb} KB${prepared.renderDims ? `, ${prepared.renderDims}` : ''}, extraction: ${prepared.extractionMode}${json.model ? `, model: ${json.model}` : ''}${previewBit})`;
      saveDraft(STATE);
      renderWorkspace();
      showToast('0 fields populated — check the diagnostic warning below.');
      return;
    }

    item.ocrExtracted = true;
    item.ocrPopulatedCount = appliedFieldCount;
    item.ocrSourceFile = file.name;
    item.ocrExtractionMode = prepared.extractionMode;
    item.ocrDiagnosticWarning = '';
    item.observationBasis = 'certificate_stated';
    if (STATE.mode === 'appraisal') item.includeGemLabDetails = true;

    saveDraft(STATE);
    renderWorkspace();
    showToast(`Populated ${appliedFieldCount} preliminary field(s) — please verify against the original report.`);
  } catch (err) {
    const kb = Math.round((file?.size || 0) / 1024);
    item.ocrExtracted = false;
    item.ocrPopulatedCount = 0;
    item.ocrDiagnosticWarning = `${err?.message || 'Unable to scan certificate right now.'} (File: ${kb} KB). Enter specs manually or attach the original report.`;
    renderWorkspace();
    showToast('Unable to scan certificate — see diagnostic warning.');
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = originalLabel;
  }
}

/* ---------- AI Smart-Parse Field Applier ---------- */
function applyAiParsedFields(parsed) {
  if (!parsed || typeof parsed !== 'object') return 0;
  let count = 0;
  const item = STATE.items[STATE.activeItemIndex] || STATE.items[0];

  const itemKeys = [
    'category',
    'itemType',
    'speciesOrVariety',
    'shapeOrCut',
    'caratOrDimensions',
    'color',
    'clarity',
    'fancyIntensity',
    'fancyHue',
    'originPreferenceOrClaim',
    'treatmentStatus',
    'metal',
    'hallmarks',
    'signedHouse',
    'eraOrPeriod',
    'condition',
    'laboratory',
    'reportNumber',
    'notes',
  ];
  if (parsed.item && typeof parsed.item === 'object') {
    for (const k of itemKeys) {
      if (parsed.item[k] && String(parsed.item[k]).trim()) {
        item[k] = String(parsed.item[k]).trim();
        count++;
      }
    }
    if (STATE.mode === 'appraisal' && (item.laboratory || item.speciesOrVariety || item.metal)) {
      item.includeGemLabDetails = true;
    }
  }
  if (parsed.commercial && typeof parsed.commercial === 'object') {
    for (const k of ['budgetOrTarget', 'askingTerms', 'timelineOrUrgency', 'occasionOrGoal', 'sellingGoal', 'submissionType', 'requestType', 'offerType']) {
      if (parsed.commercial[k] && String(parsed.commercial[k]).trim()) {
        STATE.commercial[k] = String(parsed.commercial[k]).trim();
        count++;
      }
    }
  }
  if (STATE.mode === 'appraisal' && parsed.appraisal && typeof parsed.appraisal === 'object') {
    for (const k of ['function', 'purpose', 'desiredValue', 'hasInsurance']) {
      if (parsed.appraisal[k] && String(parsed.appraisal[k]).trim()) {
        STATE.appraisal[k] = String(parsed.appraisal[k]).trim();
        count++;
      }
    }
  }

  if (count > 0) {
    STATE.intakeEntry = 'ai_assisted';
    saveDraft(STATE);
    renderWorkspace();
  }
  return count;
}

/* ---------- Mode Entry ---------- */
function openMode(mode, { pushHistory = true } = {}) {
  if (!MODE_META[mode]) {
    renderLanding();
    return;
  }
  AFF_MENU_OPEN = false;
  AFF_QUERY = '';
  // Reuse saved draft if it matches the requested mode
  const draft = loadDraft();
  if (draft && draft.mode === mode && !draft.submitted) {
    STATE = draft;
  } else {
    STATE = createInitialState(mode);
  }
  if (pushHistory) setUrlMode(mode);
  renderWorkspace();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- Bootstrap ---------- */
async function loadJsonModules() {
  const safeFetchJson = (url, fallback) =>
    fetch(url)
      .then((r) => (r.ok ? r.json() : fallback))
      .catch(() => fallback);

  const [
    gemstones,
    labs,
    disclosures,
    caseSchema,
    signedHouses,
    watchBrands,
    watchTaxonomy,
    plaqueTags,
  ] = await Promise.all([
    fetch('./data/gemstones.json').then((r) => r.json()),
    fetch('./data/labs.json').then((r) => r.json()),
    fetch('./data/disclosures.json').then((r) => r.json()),
    fetch('./data/case_schema.json').then((r) => r.json()),
    safeFetchJson('./shared-gem-brain/signed-houses.json', {
      houses: [],
      attribution_statuses: [],
      notable_retailers_double_signed: [],
    }),
    safeFetchJson('./shared-gem-brain/watch-brands.json', {
      brands: [],
      double_signed_watch_retailers: [],
      notable_casemakers_and_bracelets: [],
    }),
    safeFetchJson('./shared-gem-brain/watch-taxonomy.json', {}),
    safeFetchJson('./shared-gem-brain/plaque-tags.json', {}),
  ]);
  return {
    gemstones,
    labs,
    disclosures,
    caseSchema,
    signedHouses,
    watchBrands,
    watchTaxonomy,
    plaqueTags,
  };
}

async function init() {
  initTheme();
  initTurnstile();
  initWebAnalytics();

  try {
    DATA = await loadJsonModules();
  } catch (err) {
    els.landingView.innerHTML = `
      <div class="intake-card" style="max-width:640px; margin:2rem auto; text-align:center;">
        <h2 class="step-heading">Unable to Load Gemological Reference Data</h2>
        <p class="step-subcopy">Please serve this site via HTTP/HTTPS (GitHub Pages or local web server) so static JSON modules can load cleanly.</p>
      </div>
    `;
    console.error('Data load failed:', err);
    return;
  }

  // Initialize Hallmark & Stamp Decoder Modal
  DECODER = createHallmarkDecoder({
    modalEl: document.getElementById('decoderModal'),
    bodyEl: document.getElementById('decoderBody'),
    closeBtn: document.getElementById('btnCloseDecoder'),
    data: DATA,
    onSelect: ({ kind, value }) => {
      const item = STATE.items[STATE.activeItemIndex] || STATE.items[0];
      if (!item) return;
      if (kind === 'house') {
        item.signedHouse = value;
        item.hallmarks = item.hallmarks ? `${item.hallmarks}; ${value}` : value;
      } else {
        item.hallmarks = item.hallmarks ? `${item.hallmarks}; ${value}` : value;
      }
      saveDraft(STATE);
      renderWorkspace();
      showToast(`Added "${value}" to Piece #${STATE.activeItemIndex + 1}.`);
    },
  });

  // Initialize Optional AI Desk (gracefully stays hidden if Worker AI is off/offline)
  AI_DESK = createAiDesk({
    openBtn: document.getElementById('btnOpenAiDesk'),
    smartParseBtn: document.getElementById('btnSmartParse'),
    drawerEl: document.getElementById('aiDrawer'),
    backdropEl: document.getElementById('aiBackdrop'),
    closeBtn: document.getElementById('btnCloseAiDrawer'),
    messagesEl: document.getElementById('aiMessages'),
    chipsEl: document.getElementById('aiStarterChips'),
    inputEl: document.getElementById('aiInput'),
    sendBtn: document.getElementById('btnAiSend'),
    parseActionBtn: document.getElementById('btnAiParseAction'),
    getState: () => STATE,
    onApplyParsed: applyAiParsedFields,
    onHealthUpdate: ({ ocrEnabled }) => {
      const next = Boolean(ocrEnabled);
      if (next !== OCR_ENABLED) {
        OCR_ENABLED = next;
        if (STATE.mode && !STATE.submitted) renderWorkspace();
      }
    },
    onNotify: showToast,
  });

  // Wire Pillar Door Buttons
  document.querySelectorAll('[data-open-mode]').forEach((btn) => {
    btn.addEventListener('click', () => openMode(btn.dataset.openMode));
  });

  // Home / Back buttons
  const goHome = () => {
    STATE = createInitialState(null);
    setUrlMode(null);
    renderLanding();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  els.btnHomeLogo.addEventListener('click', goHome);
  els.btnBackHome.addEventListener('click', goHome);

  // Maison Heritage, Hours & Policies modal
  const salonModal = document.getElementById('salonModal');
  const openSalonModal = () => {
    if (salonModal) salonModal.hidden = false;
  };
  const closeSalonModal = () => {
    if (salonModal) salonModal.hidden = true;
  };
  document.getElementById('btnOpenSalonInfo')?.addEventListener('click', openSalonModal);
  document.getElementById('btnCloseSalonModal')?.addEventListener('click', closeSalonModal);
  document.querySelectorAll('[data-open-salon-modal]').forEach((btn) => {
    btn.addEventListener('click', openSalonModal);
  });
  salonModal?.addEventListener('click', (e) => {
    if (e.target === salonModal) closeSalonModal();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && salonModal && !salonModal.hidden) closeSalonModal();
  });

  // Clear private session button
  els.btnClearSession.addEventListener('click', () => {
    clearDraft();
    AFF_MENU_OPEN = false;
    AFF_QUERY = '';
    if (AI_DESK?.clearSession) AI_DESK.clearSession();
    showToast('Private session draft cleared.');
    if (STATE.mode) {
      STATE = createInitialState(STATE.mode);
      renderWorkspace();
    } else {
      renderLanding();
    }
  });

  // Trade Rapid Sheet toggle
  els.rapidModeToggle.querySelectorAll('[data-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      STATE.layout = btn.dataset.layout;
      STATE.intakeEntry = STATE.layout;
      saveDraft(STATE);
      renderWorkspace();
    });
  });

  // Mobile sticky Dossier Drawer toggle
  els.btnToggleMobileDossier.addEventListener('click', () => {
    const isOpen = els.dossierColumn.classList.toggle('is-mobile-open');
    els.btnToggleMobileDossier.textContent = isOpen ? 'Hide Dossier' : 'View Dossier';
  });

  // Close Trade Affiliation dropdown popover when clicking outside
  document.addEventListener('click', (e) => {
    if (AFF_MENU_OPEN && !e.target.closest('[data-aff-picker]')) {
      AFF_MENU_OPEN = false;
      const menu = els.intakeMount?.querySelector('.affiliation-menu');
      if (menu) menu.hidden = true;
      const toggleBtn = els.intakeMount?.querySelector('[data-aff-toggle-menu]');
      if (toggleBtn) toggleBtn.textContent = 'Browse (20) ▾';
    }
  });

  // Browser back/forward routing
  window.addEventListener('popstate', () => {
    const mode = getModeFromUrl();
    if (mode) openMode(mode, { pushHistory: false });
    else renderLanding();
  });

  // Deep-link entry on initial load
  const initialMode = getModeFromUrl();
  if (initialMode) {
    openMode(initialMode, { pushHistory: false });
  } else {
    renderLanding();
  }

  // Non-blocking health check for optional Cloudflare Worker AI
  AI_DESK.probeHealth();
}

init();
