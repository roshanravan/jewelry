/**
 * State management, Case ID generation (RG-YYMM-XXXX), multi-item dossier model,
 * and privacy-safe sessionStorage draft persistence.
 */

import {
  formatTradeAffiliationsString,
  normalizeTradeAffiliationsList,
} from './trade-affiliations.js';

const DRAFT_STORAGE_KEY = 'rg_concierge_draft_v1';

export const MODE_META = {
  'retail-buy': {
    pillar: 'private',
    pillarLabel: 'Private Advisory',
    waTag: 'RETAIL-BUY',
    tone: 'retail',
    title: 'Private Acquisition & Sourcing',
    subtitle: 'Confidential, advisor-led search for diamonds, colored stones, signed jewelry, and watches.',
    supportsMultiItem: false,
    supportsRapidMode: false,
  },
  'retail-sell': {
    pillar: 'private',
    pillarLabel: 'Private Advisory',
    waTag: 'RETAIL-SELL',
    tone: 'retail',
    title: 'Private Sale & Consignment Advisory',
    subtitle: 'Sell with advisory, not guesswork—outright purchase, consignment, or confidential placement across our global buyer network.',
    supportsMultiItem: true,
    supportsRapidMode: false,
  },
  estate: {
    pillar: 'private',
    pillarLabel: 'Estate & Fiduciary Advisory',
    waTag: 'ESTATE',
    tone: 'retail',
    title: 'Inherited & Estate Collection Advisory',
    subtitle: 'Discreet, advisory-first triage and global private placement for families, executors, and estate attorneys.',
    supportsMultiItem: true,
    supportsRapidMode: false,
  },
  'trade-buy': {
    pillar: 'trade',
    pillarLabel: 'Trade & Dealers · B2B',
    waTag: 'TRADE-RFQ',
    tone: 'trade',
    title: 'Trade RFQ & Memo Desk',
    subtitle: 'Direct 47th Street intake for specific stone/jewelry RFQs, client wanted lists, and memo requests.',
    supportsMultiItem: true,
    supportsRapidMode: true,
  },
  'trade-sell': {
    pillar: 'trade',
    pillarLabel: 'Trade & Dealers · B2B',
    waTag: 'TRADE-OFFER',
    tone: 'trade',
    title: 'Trade Offer & Confidential Brokerage',
    subtitle: 'Submit single important pieces, parcels, or estate lots—with optional off-market private matching.',
    supportsMultiItem: true,
    supportsRapidMode: true,
  },
  appraisal: {
    pillar: 'appraisal',
    pillarLabel: 'Independent Appraisals',
    waTag: 'APPRAISAL',
    tone: 'appraisal',
    title: 'Jewelry Appraisal Take-In',
    subtitle: 'USPAP-aligned intake for insurance, estate planning, divorce, donation, resale, and liquidation.',
    supportsMultiItem: true,
    supportsRapidMode: false,
  },
};

export function generateCaseId(date = new Date()) {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const randomValues = new Uint32Array(4);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(randomValues);
    for (let i = 0; i < 4; i++) suffix += chars[randomValues[i] % chars.length];
  } else {
    for (let i = 0; i < 4; i++) suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `RG-${yy}${mm}-${suffix}`;
}

export function createEmptyItem(index = 1) {
  return {
    itemIndex: index,
    kind: 'jewelry',
    category: '',
    itemType: '',
    itemTypeOther: '',
    // Gemstone / Diamond fields
    speciesOrVariety: '',
    speciesOther: '',
    shapeOrCut: '',
    caratOrDimensions: '',
    color: '',
    clarity: '',
    cutGrade: '',
    fluorescence: '',
    naturalOrLab: '',
    fancyIntensity: '',
    fancyHue: '',
    originPreferenceOrClaim: '',
    treatmentStatus: '',
    // Jewelry / Signed Attribution fields
    metal: '',
    hallmarks: '',
    signedHouse: '',
    attributionStatus: '',
    retailerDoubleSigned: '',
    designerSubLine: '',
    eraOrPeriod: '',
    dateOfPurchase: '',
    purchasePrice: '',
    condition: '',
    pieceCountOrGrossWeight: '',
    // Timepieces / Watches fields
    timepieceType: '',
    watchBrand: '',
    watchModel: '',
    watchRefNumber: '',
    watchCaseSerial: '',
    watchYearCirca: '',
    watchCaseMaterial: '',
    watchDialFinish: '',
    watchDiameterMm: '',
    watchMovementCaliber: '',
    watchComplications: '',
    watchCaseBraceletMaker: '',
    watchGemSettingStatus: '',
    watchBoxStatus: '',
    watchPapersStatus: '',
    watchRunningStatus: '',
    // Verbatim free-text values for any dropdown set to "Other" / "OTHER"
    otherValues: {},
    // Appraisal optional expander
    includeGemLabDetails: false,
    // Lab Report fields
    laboratory: '',
    reportNumber: '',
    reportDate: '',
    originalBoxPapers: '',
    ocrMeasurements: '',
    ocrTablePct: '',
    ocrDepthPct: '',
    ocrPolish: '',
    ocrSymmetry: '',
    ocrGirdle: '',
    ocrCulet: '',
    ocrComments: '',
    ocrExtracted: false,
    ocrPopulatedCount: 0,
    ocrSourceFile: '',
    ocrExtractionMode: '',
    ocrRefusalNotice: '',
    ocrDiagnosticWarning: '',
    observationBasis: 'client_reported',
    // Notes
    notes: '',
  };
}

export function createInitialState(mode = null) {
  const meta = mode && MODE_META[mode] ? MODE_META[mode] : null;
  const caseId = generateCaseId();
  return {
    mode,
    caseId,
    createdUtc: new Date().toISOString(),
    startedAtMs: Date.now(),
    stepIndex: 0,
    layout: 'guided', // 'guided' | 'rapid' (trade modes)
    intakeEntry: 'guided',
    activeItemIndex: 0,
    submitted: false,
    submissionMethod: null,
    submitAttemptedFailed: false,
    submissionWarning: '',
    client: {
      firstName: '',
      lastName: '',
      fullName: '',
      role: mode === 'estate' ? 'Family Member' : '',
      company: '',
      tradeAffiliation: '',
      tradeAffiliations: [],
      email: '',
      mobile: '',
      secondaryPhone: '',
      address: '',
      preferredChannel: 'Email',
    },
    appraisal: {
      function: '',
      functionOther: '',
      purpose: '',
      purposeOther: '',
      desiredValue: '',
      hasInsurance: '',
      policyNumber: '',
      deliveryPreference: 'insurance_direct_quote', // 'insurance_direct_quote' | 'rayan_indepth_appraisal' | 'both'
      showAdvancedDelivery: false,
      feeConfirmationAcknowledged: false,
    },
    commercial: {
      submissionType: mode === 'estate' ? 'Inherited / Estate Collection' : '',
      requestType: '',
      offerType: '',
      budgetOrTarget: '',
      askingTerms: '',
      occasionOrGoal: '',
      sellingGoal: '',
      timelineOrUrgency: '',
      logistics: '',
      memoAvailable: '',
      confidentialPrivateMatch: false,
      inspirationLinks: '',
      rapidPasteText: '',
    },
    items: [createEmptyItem(1)],
    // Verbatim free-text values for client/commercial dropdowns set to "Other"
    otherValues: {},
    generalNotes: '',
    // Attachments held in memory (File/Blob objects cannot serialize into sessionStorage)
    attachments: [],
    // Honeypot field (must remain empty)
    hpWebsite: '',
    metaSnapshot: meta,
  };
}

export function getWaHeader(state) {
  const meta = MODE_META[state.mode];
  const tag = meta ? meta.waTag : 'INQUIRY';
  return `[RG-WEB | ${tag} | ID: ${state.caseId}]`;
}

export function saveDraft(state) {
  if (!state || !state.mode || state.submitted) return;
  try {
    const serializable = {
      ...state,
      attachments: [], // Never persist binary files in storage
      submitAttemptedFailed: false, // Never show stale error banners before a failed submit
      submissionWarning: '',
    };
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function loadDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.mode || !MODE_META[parsed.mode]) return null;
    parsed.attachments = [];
    parsed.submitAttemptedFailed = false;
    parsed.submissionWarning = '';
    if (!Array.isArray(parsed.items) || parsed.items.length === 0) {
      parsed.items = [createEmptyItem(1)];
    } else {
      parsed.items = parsed.items.map((it) => ({
        ...it,
        otherValues: it && typeof it.otherValues === 'object' && it.otherValues ? it.otherValues : {},
      }));
    }
    if (!parsed.otherValues || typeof parsed.otherValues !== 'object') {
      parsed.otherValues = {};
    }
    if (parsed.client && typeof parsed.client === 'object') {
      const legacyAff =
        parsed.client.tradeAffiliation === 'Other' && parsed.otherValues?.['client.tradeAffiliation']
          ? parsed.otherValues['client.tradeAffiliation']
          : parsed.client.tradeAffiliation || '';
      const normalizedAffs = normalizeTradeAffiliationsList(parsed.client.tradeAffiliations, legacyAff);
      parsed.client.tradeAffiliations = normalizedAffs;
      parsed.client.tradeAffiliation = formatTradeAffiliationsString(normalizedAffs);
    }
    if (!parsed.appraisal || typeof parsed.appraisal !== 'object') {
      parsed.appraisal = {
        function: '',
        functionOther: '',
        purpose: '',
        purposeOther: '',
        desiredValue: '',
        hasInsurance: '',
        policyNumber: '',
        deliveryPreference: 'insurance_direct_quote',
        showAdvancedDelivery: false,
        feeConfirmationAcknowledged: false,
      };
    } else {
      if (
        !['insurance_direct_quote', 'rayan_indepth_appraisal', 'both'].includes(
          parsed.appraisal.deliveryPreference
        )
      ) {
        parsed.appraisal.deliveryPreference = 'insurance_direct_quote';
      }
      if (typeof parsed.appraisal.showAdvancedDelivery !== 'boolean') {
        parsed.appraisal.showAdvancedDelivery =
          parsed.appraisal.deliveryPreference !== 'insurance_direct_quote';
      }
      if (typeof parsed.appraisal.feeConfirmationAcknowledged !== 'boolean') {
        parsed.appraisal.feeConfirmationAcknowledged = false;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearDraft() {
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
