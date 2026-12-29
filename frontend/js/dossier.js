/**
 * Live Digital Case Dossier renderer, completeness meter, WhatsApp AutoResponder
 * formatter ([RG-WEB | TAG | ID: RG-YYMM-XXXX]), Clipboard text formatter,
 * mailto: fallback builder, and structured case_schema.json payload serializer.
 */

import { CONCIERGE_CONFIG } from '../config.js';
import { MODE_META, getWaHeader } from './state.js';
import { evaluateItemInsights } from './insights.js';
import {
  extractTradeAffiliationLabels,
  normalizeTradeAffiliationsList,
} from './trade-affiliations.js';

export const APPRAISAL_DELIVERY_LABELS = {
  insurance_direct_quote: 'Insurance Company (Primary Track)',
  rayan_indepth_appraisal: 'Rayan Gems Inc. In-Depth Appraisal',
  both: 'Both — Insurance Company + In-Depth Appraisal',
};

export function formatDeliveryPreferenceLabel(value) {
  return APPRAISAL_DELIVERY_LABELS[value] || APPRAISAL_DELIVERY_LABELS.insurance_direct_quote;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanEntries(pairs) {
  return pairs.filter(([, val]) => val !== null && val !== undefined && String(val).trim() !== '');
}

/**
 * Resolves any dropdown set to "Other" or "OTHER" using its verbatim user-entered fallback.
 * Never mutates shared-gem-brain; records client-entered text directly into the Case Dossier.
 */
export function resolveOtherValue(value, otherText) {
  const v = String(value ?? '').trim();
  const custom = String(otherText ?? '').trim();
  if ((v === 'Other' || v === 'OTHER') && custom) return custom;
  return v;
}

/**
 * Strips duplicate Measurements / Table / Depth / Report Date / Inscription(s)
 * segments from Dossier Notes when those values already render in dedicated rows,
 * while preserving Girdle, Culet, Shape, and custom user notes.
 */
export function formatDossierNotesDisplay(it) {
  const raw = String(it?.notes || '').trim();
  if (!raw) return '';
  const hasMeas = Boolean(it?.gemstone?.measurements);
  const hasTable = Boolean(it?.gemstone?.tablePct);
  const hasDepth = Boolean(it?.gemstone?.depthPct);
  const hasDate = Boolean(it?.labReport?.reportDate);
  const hasComments = Boolean(it?.labReport?.reportComments);

  const keptLines = [];
  for (const line of raw.split(/\r?\n/)) {
    const parts = line
      .split(/\s*\|\s*/)
      .map((p) => p.trim())
      .filter((p) => {
        if (!p) return false;
        if (hasMeas && /^measurements\s*:/i.test(p)) return false;
        if (hasTable && /^table\s*:/i.test(p)) return false;
        if (hasDepth && /^depth\s*:/i.test(p)) return false;
        if (hasDate && /^report\s+date\s*:/i.test(p)) return false;
        if (hasComments && /^inscription\(s\)\s*:/i.test(p)) return false;
        return true;
      });
    if (parts.length) keptLines.push(parts.join(' | '));
  }
  return keptLines.join('\n').trim();
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getDisplayClientName(state) {
  if (state.mode === 'appraisal') {
    return [state.client.firstName, state.client.lastName].filter(Boolean).join(' ').trim();
  }
  return (state.client.fullName || [state.client.firstName, state.client.lastName].filter(Boolean).join(' ')).trim();
}

export function computeCompleteness(state) {
  if (!state.mode) return 0;
  const checks = [];
  const item0 = state.items[0] || {};

  if (state.mode === 'appraisal') {
    checks.push(
      Boolean(state.client.firstName.trim()),
      Boolean(state.client.lastName.trim()),
      Boolean(state.client.email.trim()),
      Boolean(state.client.mobile.trim()),
      Boolean(state.client.address.trim()),
      Boolean(state.appraisal.function),
      Boolean(state.appraisal.purpose),
      Boolean(state.appraisal.desiredValue.trim()),
      Boolean(state.appraisal.hasInsurance),
      ...(
        ['rayan_indepth_appraisal', 'both'].includes(state.appraisal.deliveryPreference)
          ? [Boolean(state.appraisal.feeConfirmationAcknowledged)]
          : []
      ),
      Boolean(item0.itemType),
      Boolean(item0.condition.trim())
    );
  } else if (state.mode === 'retail-buy') {
    checks.push(
      Boolean(item0.category),
      Boolean(item0.speciesOrVariety || item0.shapeOrCut || item0.itemType || item0.watchBrand || item0.signedHouse || item0.notes),
      Boolean(state.commercial.budgetOrTarget),
      Boolean(state.commercial.timelineOrUrgency || state.commercial.occasionOrGoal),
      Boolean(getDisplayClientName(state)),
      Boolean(state.client.email.trim())
    );
  } else if (state.mode === 'retail-sell' || state.mode === 'estate') {
    checks.push(
      Boolean(state.commercial.submissionType),
      Boolean(item0.category || item0.itemType || item0.watchBrand),
      Boolean(item0.laboratory || item0.originalBoxPapers || item0.watchPapersStatus),
      Boolean(state.commercial.sellingGoal),
      Boolean(getDisplayClientName(state)),
      Boolean(state.client.email.trim())
    );
  } else if (state.mode === 'trade-buy') {
    checks.push(
      Boolean(state.commercial.requestType),
      Boolean(item0.category || item0.caratOrDimensions || item0.watchBrand || state.commercial.rapidPasteText),
      Boolean(state.commercial.budgetOrTarget || state.commercial.timelineOrUrgency),
      Boolean(getDisplayClientName(state)),
      Boolean(state.client.company.trim()),
      Boolean(state.client.email.trim())
    );
  } else if (state.mode === 'trade-sell') {
    checks.push(
      Boolean(state.commercial.offerType),
      Boolean(item0.category || item0.pieceCountOrGrossWeight || item0.watchBrand || state.commercial.rapidPasteText),
      Boolean(state.commercial.askingTerms || state.commercial.memoAvailable),
      Boolean(getDisplayClientName(state)),
      Boolean(state.client.company.trim()),
      Boolean(state.client.email.trim())
    );
  }

  if (!checks.length) return 0;
  const filled = checks.filter(Boolean).length;
  return Math.round((filled / checks.length) * 100);
}

/**
 * Builds the canonical case_schema.json payload for /api/submit or JSON export.
 */
export function buildDossierPayload(state, data) {
  const meta = MODE_META[state.mode] || {};
  const waHeader = getWaHeader(state);

  const items = state.items.map((item, idx) => {
    const evalResult = evaluateItemInsights(item, state.mode, data);
    const ov = item.otherValues || {};
    const r = (key, fallbackKey = null) =>
      resolveOtherValue(item[key], fallbackKey ? item[fallbackKey] : ov[key]);

    const resolvedLab =
      item.laboratory === 'OTHER' && String(ov.laboratory || '').trim()
        ? `Other / Unlisted Lab: ${String(ov.laboratory).trim()}`
        : item.laboratory;

    return {
      itemIndex: idx + 1,
      kind: item.kind || 'jewelry',
      category: r('category'),
      itemType: item.itemType === 'Other' && item.itemTypeOther ? `Other: ${item.itemTypeOther}` : item.itemType,
      gemstone: {
        speciesOrVariety: r('speciesOrVariety', 'speciesOther'),
        shapeOrCut: r('shapeOrCut'),
        caratOrDimensions: item.caratOrDimensions,
        measurements: item.ocrMeasurements || '',
        tablePct: item.ocrTablePct || '',
        depthPct: item.ocrDepthPct || '',
        polish: item.ocrPolish || '',
        symmetry: item.ocrSymmetry || '',
        girdle: item.ocrGirdle || '',
        culet: item.ocrCulet || '',
        color: r('color'),
        clarity: r('clarity'),
        cutGrade: item.cutGrade,
        fluorescence: item.fluorescence,
        naturalOrLab: r('naturalOrLab'),
        fancyIntensity: r('fancyIntensity'),
        fancyHue: r('fancyHue'),
        originPreferenceOrClaim: item.originPreferenceOrClaim,
        treatmentStatus: r('treatmentStatus'),
        observationBasis:
          item.ocrExtracted || (item.laboratory && item.laboratory !== 'NONE')
            ? 'certificate_stated'
            : item.observationBasis || 'client_reported',
        ocrExtracted: Boolean(item.ocrExtracted && Number(item.ocrPopulatedCount || 0) > 0),
        ocrPopulatedCount: Number(item.ocrPopulatedCount || 0),
      },
      jewelry: {
        metal: r('metal'),
        hallmarks: item.hallmarks,
        signedHouse: item.signedHouse,
        attributionStatus: r('attributionStatus'),
        retailerDoubleSigned: item.retailerDoubleSigned || '',
        designerSubLine: item.designerSubLine || '',
        eraOrPeriod: r('eraOrPeriod'),
        dateOfPurchase: item.dateOfPurchase,
        purchasePrice: item.purchasePrice,
        condition: r('condition'),
        pieceCountOrGrossWeight: item.pieceCountOrGrossWeight,
      },
      ...(item.timepieceType ||
      item.watchBrand ||
      item.watchModel ||
      item.watchRefNumber ||
      item.watchCaseSerial ||
      item.watchYearCirca ||
      item.watchCaseMaterial ||
      item.watchDialFinish ||
      item.watchDiameterMm ||
      item.watchMovementCaliber ||
      item.watchComplications ||
      item.watchCaseBraceletMaker ||
      item.watchGemSettingStatus ||
      item.watchBoxStatus ||
      item.watchPapersStatus ||
      item.watchRunningStatus ||
      item.category === 'Timepieces / Watches'
        ? {
            timepiece: {
              timepieceType: r('timepieceType'),
              brand: item.watchBrand || '',
              model: item.watchModel || '',
              referenceNumber: item.watchRefNumber || '',
              caseSerial: item.watchCaseSerial || '',
              yearCirca: item.watchYearCirca || '',
              retailerDoubleSigned: item.retailerDoubleSigned || '',
              caseMaterial: r('watchCaseMaterial'),
              dialFinish: r('watchDialFinish'),
              diameterMm: item.watchDiameterMm || '',
              movementCaliber: item.watchMovementCaliber || '',
              complications: r('watchComplications'),
              caseBraceletMaker: item.watchCaseBraceletMaker || '',
              gemSettingStatus: r('watchGemSettingStatus'),
              boxStatus: r('watchBoxStatus'),
              papersStatus: r('watchPapersStatus'),
              runningStatus: r('watchRunningStatus'),
              documentationProvenance: 'client_supplied_unverified',
            },
          }
        : {}),
      labReport: {
        laboratory: resolvedLab,
        reportNumber: item.reportNumber,
        reportDate: item.reportDate || '',
        reportComments: item.ocrComments || '',
        originalBoxPapers: item.originalBoxPapers,
      },
      disclosureFlags: evalResult.flags,
      notes: item.notes,
    };
  });

  const isAppraisal = state.mode === 'appraisal';
  const appraisalDeliveryPreference = isAppraisal
    ? ['insurance_direct_quote', 'rayan_indepth_appraisal', 'both'].includes(state.appraisal?.deliveryPreference)
      ? state.appraisal.deliveryPreference
      : 'insurance_direct_quote'
    : undefined;
  const feeConfirmationAcknowledged = isAppraisal
    ? Boolean(state.appraisal?.feeConfirmationAcknowledged)
    : undefined;

  const attachments = state.attachments.map((a) => ({
    filename: a.name,
    mimeType: a.type,
    sizeBytes: a.size,
    documentRole: a.isReferenceDoc ? 'reference_document' : a.documentRole || 'item_photo',
    provenance: 'client_supplied_unverified',
  }));
  const referenceDocsCount = attachments.filter((a) => a.documentRole === 'reference_document').length;

  const legacyTradeAff = resolveOtherValue(
    state.client.tradeAffiliation,
    state.otherValues?.['client.tradeAffiliation']
  );
  const normalizedTradeAffs = normalizeTradeAffiliationsList(
    state.client.tradeAffiliations,
    legacyTradeAff
  );
  const tradeAffiliationLabels = extractTradeAffiliationLabels(normalizedTradeAffs);

  return {
    schema: 'rayan.concierge.case_dossier.v1',
    meta: {
      caseId: state.caseId,
      createdUtc: state.createdUtc,
      pillar: meta.pillar || '',
      mode: state.mode,
      title: meta.title || '',
      waHeader,
      intakeEntry: state.intakeEntry || state.layout,
      sourceUrl: window.location.href,
    },
    ...(isAppraisal
      ? {
          appraisalDeliveryPreference,
          feeConfirmationAcknowledged,
        }
      : {}),
    referenceDocsCount,
    ...(referenceDocsCount > 0 ? { referenceDocProvenance: 'client_supplied_unverified' } : {}),
    client: {
      ...state.client,
      fullName: getDisplayClientName(state),
      role: resolveOtherValue(state.client.role, state.otherValues?.['client.role']),
      tradeAffiliation: tradeAffiliationLabels.join(', '),
      tradeAffiliations: tradeAffiliationLabels,
      tradeAffiliationEntries: normalizedTradeAffs.map((e) => ({
        label: e.label,
        source: e.source,
      })),
      preferredChannel: resolveOtherValue(state.client.preferredChannel, state.otherValues?.['client.preferredChannel']),
    },
    appraisal: isAppraisal
      ? {
          ...state.appraisal,
          appraisalDeliveryPreference,
          feeConfirmationAcknowledged,
        }
      : undefined,
    commercial: {
      ...state.commercial,
      occasionOrGoal: resolveOtherValue(state.commercial.occasionOrGoal, state.otherValues?.['commercial.occasionOrGoal']),
      timelineOrUrgency: resolveOtherValue(state.commercial.timelineOrUrgency, state.otherValues?.['commercial.timelineOrUrgency']),
      logistics: resolveOtherValue(state.commercial.logistics, state.otherValues?.['commercial.logistics']),
      memoAvailable: resolveOtherValue(state.commercial.memoAvailable, state.otherValues?.['commercial.memoAvailable']),
    },
    items,
    attachments,
    generalNotes: state.generalNotes,
    disclaimer:
      'Client-reported intake dossier only. Uploaded prior appraisals, invoices, or supporting files are unverified client-supplied reference documents. Final identification, authentication, appraisal, and commercial terms are performed exclusively by Rayan Gems Inc.',
  };
}

/**
 * Formats a clean plain-text dossier suitable for Copy Dossier, mailto:, and WhatsApp.
 */
export function formatDossierText(state, data, { forWhatsApp = false } = {}) {
  const payload = buildDossierPayload(state, data);
  const lines = [];
  lines.push(payload.meta.waHeader);
  lines.push(`Rayan Gems Inc. — ${payload.meta.title}`);
  lines.push(`Case ID: ${payload.meta.caseId} | Date: ${new Date().toLocaleDateString('en-US')}`);
  lines.push('');

  // Client block
  const clientLines = cleanEntries([
    ['Name', payload.client.fullName],
    ['Company', payload.client.company],
    ['Affiliation', payload.client.tradeAffiliation],
    ['Role', payload.client.role],
    ['Email', payload.client.email],
    ['Mobile', payload.client.mobile],
    ['Secondary Phone', payload.client.secondaryPhone],
    ['Address', payload.client.address],
    ['Preferred Contact', payload.client.preferredChannel],
  ]);
  if (clientLines.length) {
    lines.push('— CLIENT / CONTACT —');
    for (const [k, v] of clientLines) lines.push(`${k}: ${v}`);
    lines.push('');
  }

  // Appraisal block
  if (payload.appraisal) {
    const fn =
      payload.appraisal.function === 'Other' && payload.appraisal.functionOther
        ? `Other (${payload.appraisal.functionOther})`
        : payload.appraisal.function;
    const purp =
      payload.appraisal.purpose === 'Other' && payload.appraisal.purposeOther
        ? `Other (${payload.appraisal.purposeOther})`
        : payload.appraisal.purpose;
    const appLines = cleanEntries([
      ['Documentation Track', formatDeliveryPreferenceLabel(payload.appraisalDeliveryPreference)],
      [
        'Scope & Fee Gate',
        ['rayan_indepth_appraisal', 'both'].includes(payload.appraisalDeliveryPreference)
          ? payload.feeConfirmationAcknowledged
            ? 'Acknowledged (scope, turnaround & potential additional fees confirmed after desk review)'
            : 'Pending client confirmation'
          : '',
      ],
      ['Function', fn],
      ['Purpose', purp],
      ['Desired Value', payload.appraisal.desiredValue],
      ['Insurance Co.', payload.appraisal.hasInsurance],
      ['Policy #', payload.appraisal.hasInsurance === 'Yes' ? payload.appraisal.policyNumber : ''],
    ]);
    if (appLines.length) {
      lines.push('— APPRAISAL MANDATE —');
      for (const [k, v] of appLines) lines.push(`${k}: ${v}`);
      lines.push('');
    }
  }

  // Commercial / Strategy block
  const commLines = cleanEntries([
    ['Submission Type', payload.commercial.submissionType],
    ['Request Type', payload.commercial.requestType],
    ['Offer Type', payload.commercial.offerType],
    ['Budget / Target', payload.commercial.budgetOrTarget],
    ['Asking Terms', payload.commercial.askingTerms],
    ['Goal / Occasion', payload.commercial.occasionOrGoal || payload.commercial.sellingGoal],
    ['Timeline / Urgency', payload.commercial.timelineOrUrgency],
    ['Shipping / Pickup', payload.commercial.logistics],
    ['Memo Availability', payload.commercial.memoAvailable],
    ['Confidentiality', payload.commercial.confidentialPrivateMatch ? 'Private matching only — DO NOT LIST PUBLICLY' : ''],
    ['Inspiration / Links', payload.commercial.inspirationLinks],
    ['Rapid Spec Paste', payload.commercial.rapidPasteText],
  ]);
  if (commLines.length) {
    lines.push('— MANDATE & TERMS —');
    for (const [k, v] of commLines) lines.push(`${k}: ${v}`);
    lines.push('');
  }

  // Items
  payload.items.forEach((it) => {
    const itemPairs = cleanEntries([
      ['Category', it.category],
      ['Item Type', it.itemType],
      ['Gemstone / Species', it.gemstone.speciesOrVariety],
      ['Shape / Cut', it.gemstone.shapeOrCut],
      ['Weight / Size', it.gemstone.caratOrDimensions],
      ['Measurements', it.gemstone.measurements],
      [
        'Proportions',
        [
          it.gemstone.tablePct ? `Table ${it.gemstone.tablePct}` : '',
          it.gemstone.depthPct ? `Depth ${it.gemstone.depthPct}` : '',
          it.gemstone.girdle ? `Girdle: ${it.gemstone.girdle}` : '',
          it.gemstone.culet ? `Culet: ${it.gemstone.culet}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ],
      [
        'Finish',
        [
          it.gemstone.polish ? `Polish: ${it.gemstone.polish}` : '',
          it.gemstone.symmetry ? `Sym: ${it.gemstone.symmetry}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ],
      ['Color', it.gemstone.color],
      ['Fancy Color', [it.gemstone.fancyIntensity, it.gemstone.fancyHue].filter(Boolean).join(' ')],
      ['Clarity', it.gemstone.clarity],
      ['Cut Grade', it.gemstone.cutGrade],
      ['Fluorescence', it.gemstone.fluorescence],
      ['Origin / Nat-LG', [it.gemstone.naturalOrLab, it.gemstone.originPreferenceOrClaim].filter(Boolean).join(' · ')],
      ['Treatment / Disclosure', it.gemstone.treatmentStatus],
      ['Metal', it.jewelry.metal],
      ['Hallmarks / Stamps', it.jewelry.hallmarks],
      ['Signed House / Maker', it.jewelry.signedHouse],
      ['Attribution / Mark Status', it.jewelry.attributionStatus],
      ['Retailer / Double-Signed', it.jewelry.retailerDoubleSigned],
      ['Designer / Sub-Line', it.jewelry.designerSubLine],
      ['Era / Provenance', it.jewelry.eraOrPeriod],
      ['Timepiece Type', it.timepiece?.timepieceType],
      ['Watch Brand / Model', [it.timepiece?.brand, it.timepiece?.model].filter(Boolean).join(' · ')],
      ['Ref. / Case Serial', [it.timepiece?.referenceNumber ? `Ref. ${it.timepiece.referenceNumber}` : '', it.timepiece?.caseSerial ? `Serial: ${it.timepiece.caseSerial}` : ''].filter(Boolean).join(' · ')],
      ['Year / Circa', it.timepiece?.yearCirca],
      ['Case Material / Size', [it.timepiece?.caseMaterial, it.timepiece?.diameterMm].filter(Boolean).join(' · ')],
      ['Dial Finish', it.timepiece?.dialFinish],
      ['Movement / Caliber', it.timepiece?.movementCaliber],
      ['Complications', it.timepiece?.complications],
      ['Case / Bracelet Maker', it.timepiece?.caseBraceletMaker],
      ['Gem-Setting Status', it.timepiece?.gemSettingStatus],
      ['Watch Box / Papers', [it.timepiece?.boxStatus, it.timepiece?.papersStatus ? `${it.timepiece.papersStatus} (client-supplied unverified)` : ''].filter(Boolean).join(' · ')],
      ['Running Status', it.timepiece?.runningStatus],
      ['Purchase Date', it.jewelry.dateOfPurchase],
      ['Purchase Price', it.jewelry.purchasePrice],
      ['Condition', it.jewelry.condition],
      ['Piece Count / Gross Wt', it.jewelry.pieceCountOrGrossWeight],
      [
        'Lab Report',
        [
          it.labReport.laboratory === 'OTHER' ? 'Other / Unlisted Lab' : it.labReport.laboratory,
          it.labReport.reportNumber ? `#${it.labReport.reportNumber}` : '',
        ]
          .filter(Boolean)
          .join(' '),
      ],
      ['Box & Papers', it.labReport.originalBoxPapers],
      ['Item Notes', formatDossierNotesDisplay(it)],
    ]);
    if (itemPairs.length) {
      lines.push(payload.items.length > 1 ? `— ITEM ${it.itemIndex} OF ${payload.items.length} —` : '— ITEM DETAILS —');
      for (const [k, v] of itemPairs) lines.push(`${k}: ${v}`);
      if (it.disclosureFlags.length) {
        lines.push(`Advisory Flags: ${it.disclosureFlags.map((f) => f.ruleId).join(', ')}`);
      }
      lines.push('');
    }
  });

  if (payload.generalNotes) {
    lines.push('— ADDITIONAL NOTES —');
    lines.push(payload.generalNotes);
    lines.push('');
  }

  if (payload.attachments.length) {
    lines.push(
      `Attachments (${payload.attachments.length}): ${payload.attachments
        .map(
          (a) =>
            `${a.filename} (${formatBytes(a.sizeBytes)}${
              a.documentRole === 'reference_document' ? ', unverified client-supplied reference doc' : ''
            })`
        )
        .join(', ')}`
    );
    if (payload.referenceDocsCount > 0) {
      lines.push(
        `Reference Documents: ${payload.referenceDocsCount} (${payload.referenceDocProvenance} — not Rayan Gems Inc. verified findings)`
      );
    }
    lines.push('');
  }

  if (forWhatsApp) {
    lines.push('📸 Next step: Please attach 2–3 clear daylight photos (plus any lab report or hallmark close-up) directly in this WhatsApp chat.');
  } else {
    lines.push('Note: Preliminary client-reported intake dossier. Final examination and valuation are performed exclusively by Rayan Gems Inc.');
  }

  return lines.join('\n');
}

export function buildWhatsAppUrl(state, data) {
  const number = (CONCIERGE_CONFIG.WHATSAPP_NUMBER || '').replace(/\D/g, '');
  const text = formatDossierText(state, data, { forWhatsApp: true });
  // Keep URL well within safe cross-browser length limits (~3200 chars)
  const safeText = text.length > 3000 ? `${text.slice(0, 2950)}\n…[Truncated — full dossier copied/submitted]` : text;
  return `https://wa.me/${number}?text=${encodeURIComponent(safeText)}`;
}

export const MAX_MAILTO_BODY_CHARS = 1750;

export function buildMailtoUrl(state, data) {
  const to = CONCIERGE_CONFIG.BUSINESS_EMAIL || '';
  const meta = MODE_META[state.mode] || { title: 'Jewelry Concierge Inquiry' };
  const subject = `${getWaHeader(state)} ${meta.title}`;
  const fullBody = formatDossierText(state, data, { forWhatsApp: false });

  // Keep mailto: body strictly compact (< 1,800 chars) for cross-browser / desktop mail client safety
  let compactBody = fullBody;
  if (compactBody.length > MAX_MAILTO_BODY_CHARS) {
    const suffix = '\n…[Compact summary — paste full dossier via Copy Formatted Dossier]';
    const budget = Math.max(200, MAX_MAILTO_BODY_CHARS - suffix.length);
    const sliced = compactBody.slice(0, budget);
    const lastNl = sliced.lastIndexOf('\n');
    compactBody = `${(lastNl > budget * 0.6 ? sliced.slice(0, lastNl) : sliced).trimEnd()}${suffix}`;
  }

  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(compactBody)}`;
}

/**
 * Renders the pinned Live Digital Case Dossier panel (and archival print markup).
 */
export function renderDossierCard(containerEl, state, data) {
  const meta = MODE_META[state.mode];
  if (!meta) return;

  const pct = computeCompleteness(state);
  const waHeader = getWaHeader(state);
  const payload = buildDossierPayload(state, data);
  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const renderKv = (entries) => {
    const valid = cleanEntries(entries);
    if (!valid.length) return '';
    return `<dl class="dossier-kv">${valid
      .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`)
      .join('')}</dl>`;
  };

  const clientHtml = renderKv([
    ['Name', payload.client.fullName],
    ['Company', payload.client.company],
    ['Affiliation', payload.client.tradeAffiliation],
    ['Role', payload.client.role],
    ['Email', payload.client.email],
    ['Mobile', payload.client.mobile],
    ['Address', payload.client.address],
    ['Reply Via', payload.client.preferredChannel],
  ]);

  const appraisalHtml = payload.appraisal
    ? renderKv([
        ['Track', formatDeliveryPreferenceLabel(payload.appraisalDeliveryPreference)],
        [
          'Fee Confirmation',
          ['rayan_indepth_appraisal', 'both'].includes(payload.appraisalDeliveryPreference)
            ? payload.feeConfirmationAcknowledged
              ? 'Confirmed (post-review scope & fees)'
              : 'Confirmation required'
            : '',
        ],
        [
          'Function',
          payload.appraisal.function === 'Other' && payload.appraisal.functionOther
            ? `Other: ${payload.appraisal.functionOther}`
            : payload.appraisal.function,
        ],
        [
          'Purpose',
          payload.appraisal.purpose === 'Other' && payload.appraisal.purposeOther
            ? `Other: ${payload.appraisal.purposeOther}`
            : payload.appraisal.purpose,
        ],
        ['Desired Value', payload.appraisal.desiredValue],
        ['Insurance', payload.appraisal.hasInsurance],
        ['Policy #', payload.appraisal.hasInsurance === 'Yes' ? payload.appraisal.policyNumber : ''],
      ])
    : '';

  const commercialHtml = renderKv([
    ['Type', payload.commercial.submissionType || payload.commercial.requestType || payload.commercial.offerType],
    ['Budget / Target', payload.commercial.budgetOrTarget || payload.commercial.askingTerms],
    ['Goal', payload.commercial.occasionOrGoal || payload.commercial.sellingGoal],
    ['Timeline', payload.commercial.timelineOrUrgency],
    ['Logistics', payload.commercial.logistics],
    ['Memo', payload.commercial.memoAvailable],
    ['Privacy', payload.commercial.confidentialPrivateMatch ? 'Private matching only' : ''],
  ]);

  const itemsHtml = payload.items
    .map((it) => {
      const kv = renderKv([
        ['Category', it.category],
        ['Item Type', it.itemType],
        ['Stone', it.gemstone.speciesOrVariety],
        ['Shape / Cut', it.gemstone.shapeOrCut],
        ['Weight / Size', it.gemstone.caratOrDimensions || it.jewelry.pieceCountOrGrossWeight],
        ['Measurements', it.gemstone.measurements],
        [
          'Proportions',
          [
            it.gemstone.tablePct ? `Table ${it.gemstone.tablePct}` : '',
            it.gemstone.depthPct ? `Depth ${it.gemstone.depthPct}` : '',
            it.gemstone.girdle ? `Girdle: ${it.gemstone.girdle}` : '',
            it.gemstone.culet ? `Culet: ${it.gemstone.culet}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ],
        ['Color / Clarity', [it.gemstone.color, it.gemstone.clarity].filter(Boolean).join(' · ')],
        ['Fancy', [it.gemstone.fancyIntensity, it.gemstone.fancyHue].filter(Boolean).join(' ')],
        ['Origin', it.gemstone.originPreferenceOrClaim],
        ['Treatment', it.gemstone.treatmentStatus],
        ['Metal', it.jewelry.metal],
        ['Hallmarks', it.jewelry.hallmarks],
        ['Signed House', [it.jewelry.signedHouse, it.jewelry.attributionStatus ? `(${it.jewelry.attributionStatus})` : ''].filter(Boolean).join(' ')],
        ['Double-Signed / Sub-Line', [it.jewelry.retailerDoubleSigned ? `Retailer: ${it.jewelry.retailerDoubleSigned}` : '', it.jewelry.designerSubLine].filter(Boolean).join(' · ')],
        ['Era', it.jewelry.eraOrPeriod],
        ['Timepiece', [it.timepiece?.timepieceType, it.timepiece?.brand, it.timepiece?.model].filter(Boolean).join(' · ')],
        ['Ref. / Serial / Year', [it.timepiece?.referenceNumber ? `Ref. ${it.timepiece.referenceNumber}` : '', it.timepiece?.caseSerial ? `Case #${it.timepiece.caseSerial}` : '', it.timepiece?.yearCirca].filter(Boolean).join(' · ')],
        ['Case / Caliber', [it.timepiece?.caseMaterial, it.timepiece?.diameterMm, it.timepiece?.movementCaliber].filter(Boolean).join(' · ')],
        ['Dial Finish', it.timepiece?.dialFinish],
        ['Complications', it.timepiece?.complications],
        ['Case / Bracelet Maker', it.timepiece?.caseBraceletMaker],
        ['Gem-Setting', it.timepiece?.gemSettingStatus],
        ['Box / Papers', [it.timepiece?.boxStatus, it.timepiece?.papersStatus].filter(Boolean).join(' · ')],
        ['Running', it.timepiece?.runningStatus],
        ['Condition', it.jewelry.condition],
        [
          'Lab Report',
          [
            it.labReport.laboratory === 'OTHER' ? 'Other / Unlisted Lab' : it.labReport.laboratory,
            it.labReport.reportNumber ? `#${it.labReport.reportNumber}` : '',
            it.labReport.reportDate ? `(${it.labReport.reportDate})` : '',
          ]
            .filter(Boolean)
            .join(' '),
        ],
        ['Report Comments', it.labReport.reportComments],
        ['Notes', formatDossierNotesDisplay(it)],
      ]);
      if (!kv) return '';
      const ocrBadge = it.gemstone.ocrExtracted && Number(it.gemstone.ocrPopulatedCount ?? 1) > 0
        ? `<div class="ocr-provenance-badge" style="margin-top:0.55rem;">
            <span class="ocr-provenance-tag">certificate_stated</span>
            <span>Preliminary AI extraction — please verify every field against the original report. Physical inspection and independent lab verification by Rayan Gems Inc. are always required; zero binding online valuations.</span>
          </div>`
        : '';
      const watchDocsBadge = it.timepiece?.papersStatus
        ? `<div class="ocr-provenance-badge" style="margin-top:0.55rem;">
            <span class="ocr-provenance-tag">client_supplied_unverified</span>
            <span>Watch warranty cards, service records, and archive extracts are unverified client-supplied reference documents; authenticity and gem-setting status require physical inspection by Rayan Gems Inc.</span>
          </div>`
        : '';
      return `
        <div class="dossier-section">
          <h4>${payload.items.length > 1 ? `Piece ${it.itemIndex} of ${payload.items.length}` : 'Item Specification'}</h4>
          ${kv}
          ${ocrBadge}
          ${watchDocsBadge}
        </div>
      `;
    })
    .filter(Boolean)
    .join('');

  const attachmentsHtml = payload.attachments.length
    ? `<div class="dossier-section">
        <h4>Attachments (${payload.attachments.length}${
          payload.referenceDocsCount ? ` · ${payload.referenceDocsCount} Unverified Ref Doc${payload.referenceDocsCount === 1 ? '' : 's'}` : ''
        })</h4>
        <dl class="dossier-kv">
          ${payload.attachments
            .map(
              (a, i) =>
                `<dt>File ${i + 1}</dt><dd>${escapeHtml(a.filename)} (${formatBytes(a.sizeBytes)})${
                  a.documentRole === 'reference_document' ? ' · <em>client-supplied unverified</em>' : ''
                }</dd>`
            )
            .join('')}
        </dl>
      </div>`
    : '';

  const hasAnyContent = Boolean(clientHtml || appraisalHtml || commercialHtml || itemsHtml || attachmentsHtml);

  containerEl.innerHTML = `
    <div class="print-letterhead">
      <img src="./assets/rayan-gems-ny-banner.jpg" alt="Rayan Gems Inc. New York — Diamonds &amp; Gemstones" class="print-letterhead-banner" />
      <div class="print-letterhead-meta">
        <div>
          <h1>Digital Case Dossier — ${escapeHtml(meta.title)}</h1>
          <p>50 West 47th Street, #1101, New York, NY 10036 · +1 (646) 709-7217 · Member, DDC &amp; WFDB</p>
        </div>
        <div style="text-align:right; font-family: monospace; font-size: 9pt;">
          <div><strong>${escapeHtml(state.caseId)}</strong></div>
          <div>${escapeHtml(dateStr)}</div>
        </div>
      </div>
    </div>

    <div class="dossier-header">
      <div class="dossier-top-row">
        <span class="dossier-label">Digital Case Dossier</span>
        <div style="display:flex; align-items:center; gap:0.4rem;">
          <span class="dossier-id">${escapeHtml(state.caseId)}</span>
          <button type="button" class="btn btn-ghost btn-sm dossier-mobile-close no-print" data-dossier-action="close-mobile" style="display:none; padding:0.2rem 0.45rem;" aria-label="Close dossier drawer">✕</button>
        </div>
      </div>
      <h3 class="dossier-title">${escapeHtml(meta.title)}</h3>
      <div class="dossier-wa-tag">${escapeHtml(waHeader)}</div>
      <div class="dossier-progress no-print">
        <div class="dossier-progress-track">
          <div class="dossier-progress-fill" style="width:${pct}%"></div>
        </div>
        <span>${pct}% prepared</span>
      </div>
    </div>

    <div class="dossier-body">
      ${
        hasAnyContent
          ? `
            ${clientHtml ? `<div class="dossier-section"><h4>Client / Counterparty</h4>${clientHtml}</div>` : ''}
            ${appraisalHtml ? `<div class="dossier-section"><h4>Appraisal Mandate</h4>${appraisalHtml}</div>` : ''}
            ${commercialHtml ? `<div class="dossier-section"><h4>Advisory &amp; Terms</h4>${commercialHtml}</div>` : ''}
            ${itemsHtml}
            ${attachmentsHtml}
          `
          : `<p class="dossier-empty">As you complete each step, your structured Case Dossier compiles here in real time for Rayan Gems specialist review.</p>`
      }

      <div class="dossier-disclaimer">
        <strong>Human Authority Notice:</strong> Preliminary intake file prepared for Rayan Gems Inc.
        Online tools never authenticate items, issue binding appraisals, or quote firm buy/sell offers.
      </div>
    </div>

    <div class="dossier-actions no-print">
      <button type="button" class="btn btn-sm" data-dossier-action="copy">Copy Dossier</button>
      <button type="button" class="btn btn-sm" data-dossier-action="print">Print / PDF</button>
      <button type="button" class="btn btn-wa btn-sm" data-dossier-action="whatsapp">WhatsApp</button>
    </div>
  `;

  // Sync mobile sticky bar
  const mobileId = document.getElementById('mobileDossierId');
  const mobileStatus = document.getElementById('mobileDossierStatus');
  if (mobileId) mobileId.textContent = state.caseId;
  if (mobileStatus) {
    mobileStatus.textContent = `${meta.title} · ${pct}% prepared`;
  }
}
