/**
 * Step definitions, adaptive form renderers, Trade 47th St Rapid Sheet,
 * multi-item switcher, and validation for all 6 concierge modes.
 */

import { MODE_META, createEmptyItem } from './state.js';
import { escapeHtml } from './dossier.js';
import { evaluateItemInsights, evaluateAppraisalInsight, getTreatmentOptionsForItem } from './insights.js';
import { renderUploaderHtml } from './uploader.js';
import {
  SEEDED_TRADE_AFFILIATIONS,
  filterSeededAffiliations,
  isAffiliationSelected,
  normalizeTradeAffiliationsList,
} from './trade-affiliations.js';

const RETAIL_CATEGORIES = [
  { value: 'Natural Diamond', sub: 'Loose or mounted colorless diamonds' },
  { value: 'Fancy Color Diamond', sub: 'Yellow, pink, blue, green, Argyle' },
  { value: 'Colored Gemstone', sub: 'Ruby, sapphire, emerald, collector gems' },
  { value: 'Fine / Signed Jewelry', sub: 'Cartier, VCA, Bulgari, bespoke' },
  { value: 'Antique / Vintage', sub: 'Georgian, Victorian, Art Deco, Retro' },
  { value: 'Pearls', sub: 'Natural, South Sea, Akoya, Tahitian' },
  { value: 'Timepieces / Watches', sub: 'Wristwatches, pocket watches, cocktail/secret watches, clocks' },
];

const DEFAULT_ATTRIBUTION_STATUSES = [
  'Signed',
  "Maker's Mark / French Lozenge",
  'Archive Verified',
  'Attributed to',
  'In the Style of',
  'Unsigned / Custom',
];

export function isWatchItem(item) {
  if (!item) return false;
  const cat = String(item.category || '').trim();
  const type = String(item.itemType || '').trim();
  if (cat === 'Timepieces / Watches' || cat === 'Luxury Watch' || cat === 'Watch') return true;
  if (/watch|timepiece|clock/i.test(type)) return true;
  return Boolean(item.watchBrand || item.timepieceType || item.watchRefNumber);
}

function renderSignedJewelryFields(item, data, { idPrefix = 'sg', state = null } = {}) {
  const registry = data?.signedHouses || {};
  const houses =
    Array.isArray(registry.houses) && registry.houses.length
      ? registry.houses
      : (data?.gemstones?.signedHouses || []).map((h) => ({ name: h.name, aliases: [], country: '' }));
  const attributionStatuses =
    Array.isArray(registry.attribution_statuses) && registry.attribution_statuses.length
      ? registry.attribution_statuses
      : DEFAULT_ATTRIBUTION_STATUSES;
  const doubleSignedRetailers = Array.isArray(registry.notable_retailers_double_signed)
    ? registry.notable_retailers_double_signed
    : [];

  const houseListId = `${idPrefix}SignedHousesList`;
  const retailerListId = `${idPrefix}DoubleSignedList`;

  return `
    <div class="field span-2" style="margin-top:0.25rem; padding-top:0.65rem; border-top:1px solid var(--border-subtle, rgba(255,255,255,0.08));">
      <div class="field-label-row">
        <strong style="font-size:0.84rem; letter-spacing:0.04em; text-transform:uppercase; color:var(--accent);">Signed Jewelry Attribution</strong>
        <button type="button" class="btn btn-outline-gold btn-sm" data-open-decoder="houses" style="padding:0.2rem 0.55rem; font-size:0.72rem;">Browse Houses (${houses.length})</button>
      </div>
      <p class="field-hint" style="margin:0.2rem 0 0;">Search auction-grade houses (aliases like <em>Judith Lieber</em>, <em>Georges L'Enfant</em>, <em>Drayson</em>, <em>M.F.C.</em>) or type any unlisted house verbatim.</p>
    </div>
    <div class="field">
      <label>Maker / Signed House</label>
      <input
        type="text"
        class="input"
        list="${houseListId}"
        data-bind="item.signedHouse"
        value="${escapeHtml(item.signedHouse)}"
        placeholder="e.g., Cartier, Suzanne Belperron, JAR, or type unlisted house…"
      />
      <datalist id="${houseListId}">
        ${houses
          .map((h) => {
            const aliasHint = Array.isArray(h.aliases) && h.aliases.length ? ` (${h.aliases.slice(0, 3).join(', ')})` : '';
            return `<option value="${escapeHtml(h.name)}" label="${escapeHtml(`${h.name}${aliasHint}`)}"></option>`;
          })
          .join('')}
      </datalist>
    </div>
    <div class="field">
      <label>Attribution / Mark Status</label>
      ${renderSelectWithOther(
        state,
        'item.attributionStatus',
        attributionStatuses,
        item.attributionStatus,
        'Select attribution status…',
        'Specify custom attribution / mark status verbatim…'
      )}
    </div>
    <div class="field">
      <label>Retailer / Double-Signed (Optional)</label>
      <input
        type="text"
        class="input"
        list="${retailerListId}"
        data-bind="item.retailerDoubleSigned"
        value="${escapeHtml(item.retailerDoubleSigned)}"
        placeholder="e.g., Tiffany & Co., Gübelin, Serpico y Laino, Asprey…"
      />
      <datalist id="${retailerListId}">
        ${doubleSignedRetailers.map((r) => `<option value="${escapeHtml(r)}"></option>`).join('')}
      </datalist>
    </div>
    <div class="field">
      <label>Designer / Period Sub-Line (Optional)</label>
      <input
        type="text"
        class="input"
        data-bind="item.designerSubLine"
        value="${escapeHtml(item.designerSubLine)}"
        placeholder="e.g., Jean Schlumberger for Tiffany & Co., Cartier London, Reflection"
      />
    </div>
  `;
}

function renderWatchFields(item, data, { idPrefix = 'wt', includeCondition = true, state = null } = {}) {
  const wb = data?.watchBrands || {};
  const wt = data?.watchTaxonomy || {};
  const brands = Array.isArray(wb.brands) ? wb.brands : [];
  const doubleSigned = Array.isArray(wb.double_signed_watch_retailers) ? wb.double_signed_watch_retailers : [];
  const casemakers = Array.isArray(wb.notable_case_and_dial_makers)
    ? wb.notable_case_and_dial_makers
    : Array.isArray(wb.notable_casemakers_and_bracelets)
      ? wb.notable_casemakers_and_bracelets
      : [];

  const types = Array.isArray(wt.timepiece_types) ? wt.timepiece_types : [
    'Wristwatch',
    'Pocket Watch',
    'Jeweled / Cocktail / Secret Watch',
    'Pendant / Lapel / Brooch Watch',
    'Desk / Table / Travel Clock',
  ];
  const caseMaterials = Array.isArray(wt.case_materials) ? wt.case_materials : [];
  const dialFinishes = Array.isArray(wt.dial_materials_finishes) ? wt.dial_materials_finishes : [];
  const windingTypes = Array.isArray(wt.winding_types) ? wt.winding_types : [];
  const complications = Array.isArray(wt.complications) ? wt.complications : [];
  const gemSettings = Array.isArray(wt.gem_setting_statuses) ? wt.gem_setting_statuses : [
    'None',
    'Factory Original',
    'Aftermarket / Custom',
    'Bezel Only',
    'Full Pavé / Iced',
    'Unverified',
  ];
  const boxStatuses = Array.isArray(wt.box_statuses) ? wt.box_statuses : [];
  const papersStatuses = Array.isArray(wt.papers_statuses) ? wt.papers_statuses : [];
  const conditionGrades = Array.isArray(wt.condition_grades) ? wt.condition_grades : [];
  const runningStatuses = Array.isArray(wt.running_statuses) ? wt.running_statuses : [];

  const brandListId = `${idPrefix}WatchBrandsList`;
  const retailerListId = `${idPrefix}WatchDoubleSignedList`;
  const windingListId = `${idPrefix}WatchWindingList`;
  const caseMakerListId = `${idPrefix}WatchCasemakerList`;

  return `
    <div class="field span-2" style="margin-top:0.25rem; padding-top:0.65rem; border-top:1px solid var(--border-subtle, rgba(255,255,255,0.08));">
      <strong style="font-size:0.84rem; letter-spacing:0.04em; text-transform:uppercase; color:var(--accent);">Timepiece / Horological Specifications</strong>
      <p class="field-hint" style="margin:0.2rem 0 0;">Search auction-house brands, GPHG/AHCI independents, and pocket watch masters—or select <strong>Other (specify)</strong> on any dropdown to enter an unlisted value verbatim.</p>
    </div>
    <div class="field">
      <label>Timepiece Type</label>
      ${renderSelectWithOther(state, 'item.timepieceType', types, item.timepieceType, 'Select timepiece type…', 'Specify unlisted timepiece type…')}
    </div>
    <div class="field">
      <label>Watch Brand / Manufacture</label>
      <input
        type="text"
        class="input"
        list="${brandListId}"
        data-bind="item.watchBrand"
        value="${escapeHtml(item.watchBrand)}"
        placeholder="e.g., Patek Philippe, F.P. Journe, Louis Cottier, Cartier…"
      />
      <datalist id="${brandListId}">
        ${brands
          .map((b) => {
            const aliasHint = Array.isArray(b.aliases) && b.aliases.length ? ` (${b.aliases.slice(0, 2).join(', ')})` : '';
            return `<option value="${escapeHtml(b.name)}" label="${escapeHtml(`${b.name}${aliasHint}`)}"></option>`;
          })
          .join('')}
      </datalist>
    </div>
    <div class="field">
      <label>Model / Collection</label>
      <input type="text" class="input" data-bind="item.watchModel" value="${escapeHtml(item.watchModel)}" placeholder="e.g., Perpetual Calendar, Chronomètre Bleu, Crash, Cocktail Watch" />
    </div>
    <div class="field">
      <label>Reference #</label>
      <input type="text" class="input" data-bind="item.watchRefNumber" value="${escapeHtml(item.watchRefNumber)}" placeholder="e.g., 3940J, 15202ST, 6263" />
    </div>
    <div class="field">
      <label>Case / Serial # (Optional)</label>
      <input type="text" class="input" data-bind="item.watchCaseSerial" value="${escapeHtml(item.watchCaseSerial)}" placeholder="e.g., Case #2,814,xxx (partial OK)" />
    </div>
    <div class="field">
      <label>Year / Circa</label>
      <input type="text" class="input" data-bind="item.watchYearCirca" value="${escapeHtml(item.watchYearCirca)}" placeholder="e.g., 1989 or Circa 1955" />
    </div>
    <div class="field">
      <label>Double-Signed Dial / Retailer (Optional)</label>
      <input
        type="text"
        class="input"
        list="${retailerListId}"
        data-bind="item.retailerDoubleSigned"
        value="${escapeHtml(item.retailerDoubleSigned)}"
        placeholder="e.g., Tiffany & Co., Gübelin, Beyer, Serpico y Laino…"
      />
      <datalist id="${retailerListId}">
        ${doubleSigned.map((r) => `<option value="${escapeHtml(r)}"></option>`).join('')}
      </datalist>
    </div>
    <div class="field">
      <label>Case Material</label>
      ${renderSelectWithOther(state, 'item.watchCaseMaterial', caseMaterials, item.watchCaseMaterial, 'Select case material…', 'Specify unlisted case material…')}
    </div>
    <div class="field">
      <label>Dial Finish / Material</label>
      ${renderSelectWithOther(state, 'item.watchDialFinish', dialFinishes, item.watchDialFinish, 'Select dial finish…', 'Specify unlisted dial material / finish…')}
    </div>
    <div class="field">
      <label>Diameter / Case Dimensions (mm)</label>
      <input type="text" class="input" data-bind="item.watchDiameterMm" value="${escapeHtml(item.watchDiameterMm)}" placeholder="e.g., 36 mm or 28 × 22 mm" />
    </div>
    <div class="field">
      <label>Movement / Caliber &amp; Winding</label>
      <input
        type="text"
        class="input"
        list="${windingListId}"
        data-bind="item.watchMovementCaliber"
        value="${escapeHtml(item.watchMovementCaliber)}"
        placeholder="e.g., Cal. 240 Q · Micro-Rotor Automatic, Manual-Wind"
      />
      <datalist id="${windingListId}">
        ${windingTypes.map((w) => `<option value="${escapeHtml(w)}"></option>`).join('')}
      </datalist>
    </div>
    <div class="field">
      <label>Complications</label>
      ${renderSelectWithOther(state, 'item.watchComplications', complications, item.watchComplications, 'Select complication…', 'Specify complication(s) verbatim (e.g., Perpetual Calendar + Minute Repeater)…')}
    </div>
    <div class="field">
      <label>Case / Bracelet / Dial Maker (Optional)</label>
      <input
        type="text"
        class="input"
        list="${caseMakerListId}"
        data-bind="item.watchCaseBraceletMaker"
        value="${escapeHtml(item.watchCaseBraceletMaker)}"
        placeholder="e.g., Jean-Pierre Hagmann (JPH), Stern Frères, Gay Frères (GF)…"
      />
      <datalist id="${caseMakerListId}">
        ${casemakers.map((m) => `<option value="${escapeHtml(m)}"></option>`).join('')}
      </datalist>
    </div>
    <div class="field">
      <label>Gem-Setting Status</label>
      ${renderSelectWithOther(state, 'item.watchGemSettingStatus', gemSettings, item.watchGemSettingStatus, 'Select gem-setting status…', 'Specify gem-setting details…')}
    </div>
    <div class="field">
      <label>Box Status</label>
      ${renderSelectWithOther(state, 'item.watchBoxStatus', boxStatuses, item.watchBoxStatus, 'Select box status…', 'Specify box details…')}
    </div>
    <div class="field">
      <label>Papers / Archive Extract</label>
      ${renderSelectWithOther(state, 'item.watchPapersStatus', papersStatuses, item.watchPapersStatus, 'Select papers / extract status…', 'Specify paperwork / provenance details…')}
    </div>
    ${
      includeCondition
        ? `<div class="field">
            <label>Condition Grade</label>
            ${renderSelectWithOther(state, 'item.condition', conditionGrades, item.condition, 'Select condition grade…', 'Specify condition details…')}
          </div>`
        : ''
    }
    <div class="field">
      <label>Running Status</label>
      ${renderSelectWithOther(state, 'item.watchRunningStatus', runningStatuses, item.watchRunningStatus, 'Select running status…', 'Specify running / service status…')}
    </div>
    <div class="field span-2">
      <div class="insight-box is-info">
        <div class="insight-title">
          <span>Horological Provenance &amp; Physical Inspection Notice</span>
          <span style="font-family:var(--font-mono); font-size:0.66rem;">CLIENT_SUPPLIED_UNVERIFIED</span>
        </div>
        <p>
          Watch warranty cards, service receipts, and archive extracts uploaded with this dossier are treated as
          <strong>client-supplied unverified reference documents</strong>. Movement authenticity, originality
          (including Factory Original vs. Aftermarket gem-setting), and valuation always require physical inspection by Rayan Gems Inc.
        </p>
      </div>
    </div>
  `;
}

const APPRAISAL_FUNCTIONS = [
  'Insurance',
  'Resale',
  'Estate planning',
  'Divorce settlement',
  'Donation',
  'Bankruptcy',
  'Collateral',
  'Damage',
  'Hypothetical',
  'Barter',
  'Liquidation',
  'Other',
];

const APPRAISAL_PURPOSES = [
  'Retail Replacement Value',
  'Fair Market Value',
  'Liquidation Value',
  'Wholesale Value',
  'Other',
];

export function getStepsForMode(mode) {
  switch (mode) {
    case 'retail-buy':
      return [
        { id: 'category', title: 'Category' },
        { id: 'specs', title: 'Preferences' },
        { id: 'budget', title: 'Budget & Timeline' },
        { id: 'media', title: 'Inspiration' },
        { id: 'contact', title: 'Contact & Dispatch' },
      ];
    case 'retail-sell':
    case 'estate':
      return [
        { id: 'submission', title: 'Scope' },
        { id: 'item', title: 'Item Details' },
        { id: 'certs', title: 'Certificates' },
        { id: 'goal', title: 'Strategy' },
        { id: 'media', title: 'Photos & Docs' },
        { id: 'contact', title: 'Contact & Dispatch' },
      ];
    case 'trade-buy':
      return [
        { id: 'request', title: 'Request Type' },
        { id: 'specs', title: 'Technical Specs' },
        { id: 'terms', title: 'Commercial Terms' },
        { id: 'dealer', title: 'Dealer Verification' },
      ];
    case 'trade-sell':
      return [
        { id: 'offer', title: 'Offer Type' },
        { id: 'specs', title: 'Merchandise' },
        { id: 'terms', title: 'Asking Terms' },
        { id: 'media', title: 'Media & Lists' },
        { id: 'dealer', title: 'Dealer Verification' },
      ];
    case 'appraisal':
      return [
        { id: 'client', title: 'Client Info' },
        { id: 'mandate', title: 'Function & Purpose' },
        { id: 'items', title: 'Item Details' },
        { id: 'media', title: 'Photos & Dispatch' },
      ];
    default:
      return [];
  }
}

/* ---------- Small UI Builders ---------- */

function renderChoiceCards(name, options, selectedValue, { compact = false } = {}) {
  return `
    <div class="choice-grid ${compact ? 'compact' : ''}">
      ${options
        .map((opt) => {
          const val = typeof opt === 'string' ? opt : opt.value;
          const label = typeof opt === 'string' ? opt : opt.label || opt.value;
          const sub = typeof opt === 'string' ? '' : opt.sub || '';
          const isSel = selectedValue === val;
          return `
            <button type="button" class="choice-card ${isSel ? 'is-selected' : ''}" data-choice-field="${escapeHtml(name)}" data-choice-value="${escapeHtml(val)}">
              <span class="choice-card-title">${escapeHtml(label)}</span>
              ${sub ? `<span class="choice-card-sub">${escapeHtml(sub)}</span>` : ''}
            </button>
          `;
        })
        .join('')}
    </div>
  `;
}

function getOtherStoragePath(bindPath) {
  if (bindPath === 'item.itemType') return 'item.itemTypeOther';
  if (bindPath === 'item.speciesOrVariety') return 'item.speciesOther';
  if (bindPath.startsWith('item.')) return `item.otherValues.${bindPath.slice(5)}`;
  return `otherValues.${bindPath}`;
}

function getOtherStoredValue(state, bindPath) {
  const active = state?.items?.[state.activeItemIndex] || state?.items?.[0] || {};
  if (bindPath === 'item.itemType') return active.itemTypeOther || '';
  if (bindPath === 'item.speciesOrVariety') return active.speciesOther || '';
  if (bindPath.startsWith('item.')) {
    const key = bindPath.slice(5);
    return (active.otherValues && active.otherValues[key]) || '';
  }
  return (state?.otherValues && state.otherValues[bindPath]) || '';
}

function renderOtherSpecifyInput(
  state,
  bindPath,
  current,
  placeholder = 'Specify verbatim (recorded directly in your Dossier)…'
) {
  if (current !== 'Other' && current !== 'OTHER') return '';
  const otherPath = getOtherStoragePath(bindPath);
  const val = getOtherStoredValue(state, bindPath);
  return `
    <input
      type="text"
      class="input input-other-specify"
      style="margin-top:0.45rem;"
      data-bind="${escapeHtml(otherPath)}"
      value="${escapeHtml(val)}"
      placeholder="${escapeHtml(placeholder)}"
      aria-label="Specify unlisted option"
    />
  `;
}

function renderSelectOptions(options, current, placeholder = 'Select…') {
  const opts = [`<option value="">${escapeHtml(placeholder)}</option>`];
  let hasOtherOpt = false;
  let matchedCurrent = !current || current === 'Other' || current === 'OTHER';

  for (const opt of options) {
    const val = typeof opt === 'string' ? opt : opt.value;
    const label = typeof opt === 'string' ? opt : opt.label;
    if (val === 'Other' || val === 'OTHER') hasOtherOpt = true;
    if (val === current) matchedCurrent = true;
    opts.push(
      `<option value="${escapeHtml(val)}" ${current === val ? 'selected' : ''}>${escapeHtml(label)}</option>`
    );
  }
  if (!matchedCurrent && current) {
    opts.push(`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`);
  }
  if (!hasOtherOpt) {
    opts.push(`<option value="Other" ${current === 'Other' ? 'selected' : ''}>Other (specify)</option>`);
  }
  return opts.join('');
}

function renderSelectWithOther(
  state,
  bindPath,
  options,
  current,
  placeholder = 'Select…',
  otherPlaceholder = 'Specify verbatim (recorded directly in your Dossier)…'
) {
  return `
    <select class="select" data-bind="${escapeHtml(bindPath)}">
      ${renderSelectOptions(options, current, placeholder)}
    </select>
    ${renderOtherSpecifyInput(state, bindPath, current, otherPlaceholder)}
  `;
}

function renderItemTypeGroupedSelect(
  current,
  caseSchema,
  fieldAttr = 'item.itemType',
  includeLoose = false,
  { state = null, includeInlineOther = true } = {}
) {
  const groups = (caseSchema.itemTypeGroups || []).filter(
    (g) => includeLoose || g.group !== 'Loose Stones & Other'
  );
  const optionsHtml = groups
    .map(
      (g) => `
        <optgroup label="${escapeHtml(g.group)}">
          ${g.types
            .map((t) => `<option value="${escapeHtml(t)}" ${current === t ? 'selected' : ''}>${escapeHtml(t)}</option>`)
            .join('')}
        </optgroup>
      `
    )
    .join('');

  return `
    <select class="select" data-bind="${fieldAttr}">
      <option value="">Select item type…</option>
      ${optionsHtml}
      ${!includeLoose ? `<option value="Other" ${current === 'Other' ? 'selected' : ''}>Other (specify)</option>` : ''}
    </select>
    ${includeInlineOther ? renderOtherSpecifyInput(state, fieldAttr, current, 'Specify item type verbatim…') : ''}
  `;
}

function renderMultiItemBar(state) {
  const meta = MODE_META[state.mode];
  if (!meta?.supportsMultiItem) return '';
  return `
    <div class="items-bar" role="region" aria-label="Items in this Case Dossier">
      ${state.items
        .map((it, idx) => {
          const shortTitle =
            it.itemType || it.speciesOrVariety || it.category || `Piece ${idx + 1}`;
          const active = idx === state.activeItemIndex;
          return `
            <div class="item-tab ${active ? 'is-active' : ''}" data-select-item="${idx}" role="button" tabindex="0">
              <span>#${idx + 1} · ${escapeHtml(shortTitle.slice(0, 22))}</span>
              ${
                state.items.length > 1
                  ? `<button type="button" class="item-tab-remove" data-remove-item="${idx}" title="Remove piece" aria-label="Remove piece ${idx + 1}">×</button>`
                  : ''
              }
            </div>
          `;
        })
        .join('')}
      <button type="button" class="btn btn-outline-gold btn-sm" data-add-item="1">+ Add Another Piece</button>
    </div>
  `;
}

function renderInsightsHtml(insights) {
  if (!insights || !insights.length) return '';
  return `
    <div class="insight-stack">
      ${insights
        .map((ins) => {
          const cls =
            ins.kind === 'conflict'
              ? 'is-conflict'
              : ins.kind === 'warn'
                ? 'is-warn'
                : ins.kind === 'info'
                  ? 'is-info'
                  : '';
          return `
            <div class="insight-box ${cls}">
              <div class="insight-title">
                <span>${escapeHtml(ins.title)}</span>
                <span style="font-family:var(--font-mono); font-size:0.66rem; opacity:0.85;">${escapeHtml(ins.badge || '')}</span>
              </div>
              <p>${escapeHtml(ins.body)}</p>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderLabFields(item, data, isTrade, ocrEnabled = false, state = null) {
  const labs = (data.labs.labs || []).map((l) => ({
    value: l.code,
    label: isTrade ? l.trade_label : l.retail_label,
  }));
  const selectedLab = (data.labs.labs || []).find((l) => l.code === item.laboratory);

  const ocrBlock = ocrEnabled
    ? `
      <div class="field span-2">
        <div class="ocr-panel">
          <div class="ocr-panel-copy">
            <strong>✦ Opt-In Lab Report Auto-Fill (GIA, GRS, SSEF, AGL, Gübelin, Lotus, CDC, IGI, HRD)</strong>
            <small>
              Upload a lab certificate PDF or image (max 6 MB) for hybrid PDF-text + vision extraction. Your original PDF stays untouched for your Resend dossier.
              <em>Certificates only — jewelry photos are never graded or authenticated visually.</em>
            </small>
          </div>
          <div>
            <button type="button" class="btn btn-outline-gold btn-sm" data-action="trigger-lab-ocr" id="btnLabOcrScan">
              ✦ Scan Lab Report (Auto-Fill Specs)
            </button>
            <input
              type="file"
              id="labOcrFileInput"
              accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
              hidden
            />
          </div>
        </div>
      </div>
    `
    : '';

  const provenanceBlock =
    item.ocrExtracted && Number(item.ocrPopulatedCount || 0) > 0
      ? `
        <div class="field span-2">
          <div class="ocr-provenance-badge" role="status">
            <span class="ocr-provenance-tag">certificate_stated</span>
            <span>
              <strong>Extracted from uploaded report${item.ocrSourceFile ? ` (${escapeHtml(item.ocrSourceFile)})` : ''} (${Number(item.ocrPopulatedCount)} fields)</strong> —
              preliminary AI extraction — please verify every field against the original report. Physical inspection and independent lab verification by Rayan Gems Inc. are always required; zero binding online valuations.
            </span>
          </div>
        </div>
      `
      : '';

  const diagnosticWarningBlock = item.ocrDiagnosticWarning
    ? `
      <div class="field span-2">
        <div class="insight-box is-warn ocr-warning-box" role="alert">
          <div class="insight-title">
            <span>Lab Report Scan Warning — 0 Fields Auto-Filled</span>
            <span style="font-family:var(--font-mono); font-size:0.66rem;">DIAGNOSTIC</span>
          </div>
          <p>${escapeHtml(item.ocrDiagnosticWarning)}</p>
        </div>
      </div>
    `
    : '';

  const refusalBlock = item.ocrRefusalNotice
    ? `
      <div class="field span-2">
        <div class="insight-box is-warn">
          <div class="insight-title">
            <span>Lab Report Scan Declined (Not a Certificate)</span>
            <span style="font-family:var(--font-mono); font-size:0.66rem;">GUARDRAIL</span>
          </div>
          <p>${escapeHtml(item.ocrRefusalNotice)}</p>
        </div>
      </div>
    `
    : '';

  const hasExtraOcrMeta = Boolean(
    item.reportDate ||
      item.ocrMeasurements ||
      item.ocrTablePct ||
      item.ocrDepthPct ||
      item.ocrPolish ||
      item.ocrSymmetry ||
      item.ocrGirdle ||
      item.ocrCulet ||
      item.ocrComments
  );

  const extraOcrMeta = hasExtraOcrMeta
    ? `
      <div class="field">
        <label>Report Date (Certificate-Stated)</label>
        <input type="text" class="input" data-bind="item.reportDate" value="${escapeHtml(item.reportDate)}" placeholder="e.g., 2023-05-14" />
      </div>
      <div class="field">
        <label>Measurements (Certificate-Stated)</label>
        <input type="text" class="input" data-bind="item.ocrMeasurements" value="${escapeHtml(item.ocrMeasurements)}" placeholder="e.g., 5.60 × 5.56 × 3.89 mm" />
      </div>
      ${
        item.ocrTablePct || item.ocrDepthPct
          ? `<div class="field">
              <label>Table % (Crown Diagram)</label>
              <input type="text" class="input" data-bind="item.ocrTablePct" value="${escapeHtml(item.ocrTablePct)}" placeholder="e.g., 65%" />
            </div>
            <div class="field">
              <label>Depth % (Table-to-Culet)</label>
              <input type="text" class="input" data-bind="item.ocrDepthPct" value="${escapeHtml(item.ocrDepthPct)}" placeholder="e.g., 70.0%" />
            </div>`
          : ''
      }
      ${
        item.ocrPolish || item.ocrSymmetry
          ? `<div class="field">
              <label>Polish (Certificate-Stated)</label>
              <input type="text" class="input" data-bind="item.ocrPolish" value="${escapeHtml(item.ocrPolish)}" placeholder="e.g., Excellent" />
            </div>
            <div class="field">
              <label>Symmetry (Certificate-Stated)</label>
              <input type="text" class="input" data-bind="item.ocrSymmetry" value="${escapeHtml(item.ocrSymmetry)}" placeholder="e.g., Very Good" />
            </div>`
          : ''
      }
      ${
        item.ocrGirdle || item.ocrCulet
          ? `<div class="field">
              <label>Girdle (Certificate-Stated)</label>
              <input type="text" class="input" data-bind="item.ocrGirdle" value="${escapeHtml(item.ocrGirdle)}" placeholder="e.g., Thick - Very Thick (polished)" />
            </div>
            <div class="field">
              <label>Culet (Certificate-Stated)</label>
              <input type="text" class="input" data-bind="item.ocrCulet" value="${escapeHtml(item.ocrCulet)}" placeholder="e.g., None" />
            </div>`
          : ''
      }
      ${
        item.ocrComments
          ? `<div class="field span-2">
              <label>Certificate Comments (Verbatim)</label>
              <input type="text" class="input" data-bind="item.ocrComments" value="${escapeHtml(item.ocrComments)}" />
            </div>`
          : ''
      }
    `
    : '';

  return `
    ${ocrBlock}
    ${provenanceBlock}
    ${diagnosticWarningBlock}
    ${refusalBlock}
    <div class="field">
      <label>Gemological Laboratory</label>
      <select class="select" data-bind="item.laboratory">
        ${renderSelectOptions(labs, item.laboratory, 'Select laboratory (or None)…')}
      </select>
      ${renderOtherSpecifyInput(
        state || { items: [item], activeItemIndex: 0 },
        'item.laboratory',
        item.laboratory,
        'Specify unlisted laboratory name verbatim (e.g., AIGS Bangkok, Bellerophon Gemlab)…'
      )}
    </div>
    <div class="field">
      <label>Report Number</label>
      <input
        type="text"
        class="input"
        data-bind="item.reportNumber"
        value="${escapeHtml(item.reportNumber)}"
        placeholder="${escapeHtml(selectedLab?.reportNumberHint || 'e.g., 2141438171 or GRS2024-081234')}"
      />
    </div>
    ${extraOcrMeta}
  `;
}

function renderGemstoneSelector(item, data, isTrade, state = null) {
  const tiers = ['Big Three', 'Collector & Rare', 'Fine Colored Stones', 'Classic & Ornamental', 'Organic'];
  const groupsHtml = tiers
    .map((tier) => {
      const subset = (data.gemstones.gemstones || []).filter((g) => g.tier === tier);
      if (!subset.length) return '';
      return `
        <optgroup label="${escapeHtml(tier)}">
          ${subset
            .map((g) => {
              const label = isTrade ? g.trade_label : g.retail_label;
              return `<option value="${escapeHtml(label)}" ${item.speciesOrVariety === label ? 'selected' : ''}>${escapeHtml(label)}</option>`;
            })
            .join('')}
        </optgroup>
      `;
    })
    .join('');

  return `
    <select class="select" data-bind="item.speciesOrVariety">
      <option value="">Select gemstone species / variety…</option>
      ${groupsHtml}
      <option value="Other" ${item.speciesOrVariety === 'Other' ? 'selected' : ''}>Other (specify)</option>
    </select>
    ${renderOtherSpecifyInput(
      state || { items: [item], activeItemIndex: 0 },
      'item.speciesOrVariety',
      item.speciesOrVariety,
      'Specify gemstone species / variety verbatim…'
    )}
  `;
}

function getOriginsForSelectedGem(item, data) {
  const sp = (item.speciesOrVariety || '').toLowerCase();
  if (!sp) return [];
  const found = (data.gemstones.gemstones || []).find(
    (g) => g.retail_label.toLowerCase() === sp || g.trade_label.toLowerCase() === sp
  );
  return found?.classicOrigins || [];
}

function renderDispatchPanel(state, { submitLabel = 'Send via Email' } = {}) {
  const primaryEmailLabel = /^send\s+via\s+email/i.test(submitLabel)
    ? submitLabel
    : `Send via Email · ${submitLabel.replace(/^Submit\s+/i, '')}`;
  const showRelayErrorBanner = Boolean(state.submitAttemptedFailed && state.submissionWarning);

  return `
    <div class="dispatch-panel">
      <h3>Deliver Your Digital Case Dossier</h3>
      <p>
        <strong>Send via Email</strong> dispatches your structured dossier${
          state.attachments.length ? ` and ${state.attachments.length} attachment(s)` : ''
        } privately to Rayan Gems Inc. via our encrypted relay. You may also dispatch via WhatsApp, copy the formatted dossier, or print/save PDF.
      </p>

      <!-- Honeypot field for spam protection (never visible to humans) -->
      <div class="sr-only" aria-hidden="true">
        <label>Leave this field blank</label>
        <input type="text" tabindex="-1" autocomplete="off" data-bind="hpWebsite" value="${escapeHtml(state.hpWebsite)}" />
      </div>

      <div class="dispatch-buttons">
        <button type="button" class="btn btn-primary" data-action="submit-web" id="btnWebSubmit" title="${escapeHtml(primaryEmailLabel)}">
          Send via Email
        </button>
        <button type="button" class="btn btn-wa" data-action="dispatch-wa">
          Send via WhatsApp
        </button>
        <button type="button" class="btn" data-action="copy-dossier">
          Copy Formatted Dossier
        </button>
        <button type="button" class="btn" data-action="print-dossier">
          Print / Save PDF
        </button>
      </div>

      ${
        showRelayErrorBanner
          ? `<div class="fallback-box" role="alert">
              <strong>Direct Relay Unavailable — Zero-Loss Handoff Ready</strong>
              <div>${escapeHtml(state.submissionWarning)}</div>
              <div style="display:flex; flex-wrap:wrap; gap:0.5rem; margin-top:0.65rem;">
                <button type="button" class="btn btn-outline-gold btn-sm" data-action="dispatch-mailto">Open Compact Email (mailto:)</button>
                <button type="button" class="btn btn-wa btn-sm" data-action="dispatch-wa">Open Tagged WhatsApp</button>
                <button type="button" class="btn btn-sm" data-action="copy-dossier">Copy Formatted Dossier</button>
                <button type="button" class="btn btn-sm" data-action="print-dossier">Print / Save PDF</button>
              </div>
            </div>`
          : ''
      }
    </div>
  `;
}

/* ---------- Individual Mode Renderers ---------- */

function renderRetailBuyStep(stepId, state, data) {
  const item = state.items[0];
  const cat = item.category;
  const isDiamond = cat === 'Natural Diamond' || cat === 'Fancy Color Diamond';
  const isFancy = cat === 'Fancy Color Diamond';
  const isColored = cat === 'Colored Gemstone';
  const isPearl = cat === 'Pearls';
  const isWatch = isWatchItem(item);

  if (stepId === 'category') {
    return `
      <div class="seller-advisory-banner" role="region" aria-label="Advisory-First Private Acquisition">
        <div class="seller-advisory-kicker">Private Buyer &amp; Sourcing Desk · 50 W 47th St, #1101 · DDC &amp; WFDB</div>
        <h2 class="seller-advisory-title">Acquire With Advisory, <em>Not Marketplace Guesswork.</em></h2>
        <p class="seller-advisory-body">
          Rayan Gems Inc. sources directly inside the New York Diamond District and across vetted international sightholders,
          collectors, and estate vaults—screening independent lab reports, treatment disclosures, signed hallmarks, and period
          provenance before any stone or jewel is presented to you.
        </p>
        <div class="seller-advisory-paths" aria-label="Buyer advisory pillars">
          <span>Vetted Lab Sourcing</span>
          <span>Provenance &amp; Hallmark Context</span>
          <span>Confidential Matching</span>
        </div>
        <div class="seller-compare-grid" role="region" aria-label="Advisory Sourcing vs. Unvetted Listings">
          <div class="seller-compare-col is-muted">
            <div class="seller-compare-label">Unvetted Feeds &amp; Retail Markups</div>
            <ul>
              <li>Opaque treatment history, ambiguous trade color names, and recycled public listings.</li>
              <li>Little guidance on mounted grading limits, hallmark authenticity, or long-term collectibility.</li>
            </ul>
          </div>
          <div class="seller-compare-col is-advisory">
            <div class="seller-compare-label">Rayan Gems Inc. · Buyer's Advisor</div>
            <ul>
              <li>Curates vetted GIA/AGL/GRS/SSEF/Gübelin candidates and signed vintage pieces to your exact brief.</li>
              <li>Provides candid gemological, hallmark, and provenance context—plus confidential off-market access.</li>
            </ul>
          </div>
        </div>
        <p class="seller-advisory-note">
          Availability, curation options, and pricing are confirmed personally after desk review—no instant online holds, photo-only authentication, or binding quotes.
        </p>
      </div>

      <h3 class="step-subheading">What Are You Looking to Acquire?</h3>
      <p class="step-subcopy">Select a primary category. We will tailor the next questions to the exact gemological criteria that matter most.</p>
      ${renderChoiceCards('item.category', RETAIL_CATEGORIES, item.category)}
    `;
  }

  if (stepId === 'specs') {
    const shapes = data.gemstones.diamond.shapes.map((s) => ({ value: s.retail_label, label: s.retail_label }));
    const colorGroups = [
      ...data.gemstones.diamond.colorGroups.map((c) => ({ value: c.retail_label, label: c.retail_label })),
      { value: 'Guide me on best value', label: 'Guide me on best value' },
    ];
    const clarityOpts = [
      ...data.gemstones.diamond.clarityGrades.map((c) => ({ value: c.retail_label, label: c.retail_label })),
      { value: 'Eye-clean / Guide me', label: 'Eye-clean / Guide me on best value' },
    ];
    const treatments = getTreatmentOptionsForItem(item, data).map((t) => ({ value: t.id, label: t.retail_label }));
    const origins = getOriginsForSelectedGem(item, data);
    const metals = data.gemstones.metals.map((m) => ({ value: m.retail_label, label: m.retail_label }));
    const periods = data.gemstones.periods.map((p) => ({ value: `${p.name} (${p.dateDisplay})`, label: `${p.name} (${p.dateDisplay})` }));

    return `
      <h2 class="step-heading">Refine Your Preferences</h2>
      <p class="step-subcopy">Share as much or as little as you know—selecting "Guide me" is always welcome.</p>
      <div class="form-grid">
        ${
          isDiamond
            ? `
              <div class="field">
                <label>Preferred Shape / Cut</label>
                ${renderSelectWithOther(state, 'item.shapeOrCut', shapes, item.shapeOrCut, 'Select shape or open…', 'Specify shape / cut verbatim…')}
              </div>
              <div class="field">
                <label>Target Carat Weight / Range</label>
                <input type="text" class="input" data-bind="item.caratOrDimensions" value="${escapeHtml(item.caratOrDimensions)}" placeholder="e.g., 2.50 – 3.20 ct" />
              </div>
              ${
                isFancy
                  ? `
                    <div class="field">
                      <label>Fancy Color Intensity (GIA Scale)</label>
                      ${renderSelectWithOther(
                        state,
                        'item.fancyIntensity',
                        data.gemstones.diamond.fancy.intensities.map((x) => ({ value: x.retail_label, label: x.retail_label })),
                        item.fancyIntensity,
                        'Select intensity…',
                        'Specify fancy intensity verbatim…'
                      )}
                    </div>
                    <div class="field">
                      <label>Primary Hue</label>
                      ${renderSelectWithOther(state, 'item.fancyHue', data.gemstones.diamond.fancy.hues, item.fancyHue, 'Select hue…', 'Specify hue / modifier verbatim…')}
                    </div>
                  `
                  : `
                    <div class="field">
                      <label>Color Preference</label>
                      ${renderSelectWithOther(state, 'item.color', colorGroups, item.color, 'Select color range…', 'Specify color preference verbatim…')}
                    </div>
                  `
              }
              <div class="field">
                <label>Clarity Preference</label>
                ${renderSelectWithOther(state, 'item.clarity', clarityOpts, item.clarity, 'Select clarity…', 'Specify clarity preference verbatim…')}
              </div>
              <div class="field">
                <label>Origin Preference</label>
                ${renderSelectWithOther(
                  state,
                  'item.naturalOrLab',
                  ['Strictly Natural Mined Diamond', 'Open to Natural vs. Lab-Grown Guidance', 'Laboratory-Grown Diamond'],
                  item.naturalOrLab,
                  'Select preference…',
                  'Specify origin preference verbatim…'
                )}
              </div>
              <div class="field">
                <label>Setting / Metal Preference (Optional)</label>
                ${renderSelectWithOther(state, 'item.metal', metals, item.metal, 'Loose stone or select metal…', 'Specify metal / alloy verbatim…')}
              </div>
            `
            : isColored
              ? `
                <div class="field">
                  <label>Gemstone Species / Variety</label>
                  ${renderGemstoneSelector(item, data, false, state)}
                </div>
                <div class="field">
                  <label>Target Carat / Size</label>
                  <input type="text" class="input" data-bind="item.caratOrDimensions" value="${escapeHtml(item.caratOrDimensions)}" placeholder="e.g., 3–5 ct or 10×8 mm" />
                </div>
                <div class="field">
                  <label>Origin Preference</label>
                  <input type="text" class="input" list="originSuggestions" data-bind="item.originPreferenceOrClaim" value="${escapeHtml(item.originPreferenceOrClaim)}" placeholder="${escapeHtml(origins.slice(0, 3).join(', ') || 'e.g., Colombia, Burma, Kashmir, Open')}" />
                  <datalist id="originSuggestions">
                    ${origins.map((o) => `<option value="${escapeHtml(o)}"></option>`).join('')}
                    <option value="No origin preference — prioritize color & beauty"></option>
                  </datalist>
                </div>
                <div class="field">
                  <label>Treatment Tolerance</label>
                  ${renderSelectWithOther(state, 'item.treatmentStatus', treatments, item.treatmentStatus, 'Select treatment tolerance…', 'Specify treatment / disclosure preference verbatim…')}
                </div>
                <div class="field">
                  <label>Shape / Setting Preference</label>
                  <input type="text" class="input" data-bind="item.shapeOrCut" value="${escapeHtml(item.shapeOrCut)}" placeholder="e.g., Cushion, Emerald Cut, Ring mounting" />
                </div>
              `
              : isPearl
                ? `
                  <div class="field">
                    <label>Pearl Type</label>
                    ${renderSelectWithOther(
                      state,
                      'item.speciesOrVariety',
                      ['Natural Saltwater Pearl (Rare)', 'South Sea Cultured (White / Golden)', 'Tahitian Black Cultured', 'Akoya Cultured', 'Conch / Melo Pearl', 'Guide me'],
                      item.speciesOrVariety,
                      'Select pearl type…',
                      'Specify pearl variety verbatim…'
                    )}
                  </div>
                  <div class="field">
                    <label>Item Style / Strand Length</label>
                    <input type="text" class="input" data-bind="item.itemType" value="${escapeHtml(item.itemType)}" placeholder="e.g., 18-inch necklace, stud earrings, ring" />
                  </div>
                  <div class="field span-2">
                    <label>Treatment &amp; Color Preference</label>
                    ${renderSelectWithOther(state, 'item.treatmentStatus', treatments, item.treatmentStatus, 'Select preference…', 'Specify treatment / color preference verbatim…')}
                  </div>
                `
                : isWatch
                ? `${renderWatchFields(item, data, { idPrefix: 'rb', includeCondition: false, state })}`
                : `
                  <div class="field">
                    <label>Item Type</label>
                    ${renderItemTypeGroupedSelect(item.itemType, data.caseSchema, 'item.itemType', false, { state })}
                  </div>
                  <div class="field">
                    <label>Era / Style</label>
                    ${renderSelectWithOther(state, 'item.eraOrPeriod', periods, item.eraOrPeriod, 'Any era or select period…', 'Specify era / decade / style verbatim…')}
                  </div>
                  <div class="field span-2">
                    <label>Metal Preference</label>
                    ${renderSelectWithOther(state, 'item.metal', metals, item.metal, 'Select metal…', 'Specify metal / alloy verbatim…')}
                  </div>
                  ${renderSignedJewelryFields(item, data, { idPrefix: 'rb', state })}
                `
        }
      </div>
      ${renderInsightsHtml(evaluateItemInsights(item, state.mode, data).insights)}
    `;
  }

  if (stepId === 'budget') {
    return `
      <h2 class="step-heading">Budget, Occasion &amp; Timeline</h2>
      <p class="step-subcopy">Sharing a comfortable range lets Rayan Gems curate genuinely aligned stones or pieces without noise.</p>
      <div class="form-grid">
        <div class="field span-2">
          <label>Target Budget Range</label>
          ${renderChoiceCards(
            'commercial.budgetOrTarget',
            ['Under $5,000', '$5,000 – $15,000', '$15,000 – $40,000', '$40,000 – $100,000', '$100,000+', 'Flexible — Seeking Value Guidance'],
            state.commercial.budgetOrTarget,
            { compact: true }
          )}
        </div>
        <div class="field">
          <label>Occasion / Goal</label>
          ${renderSelectWithOther(
            state,
            'commercial.occasionOrGoal',
            ['Engagement / Milestone', 'Personal Wear', 'Heirloom / Legacy Acquisition', 'Collector / Investment Focus', 'Gift', 'Other'],
            state.commercial.occasionOrGoal,
            'Select goal…',
            'Specify occasion or goal…'
          )}
        </div>
        <div class="field">
          <label>Desired Timeframe</label>
          ${renderSelectWithOther(
            state,
            'commercial.timelineOrUrgency',
            ['Immediate (Within 2 weeks)', '1 – 2 Months', '3 – 6 Months', 'No Rush — Waiting for the Right Piece'],
            state.commercial.timelineOrUrgency,
            'Select timeframe…',
            'Specify target date or timeframe…'
          )}
        </div>
      </div>
    `;
  }

  if (stepId === 'media') {
    return `
      <h2 class="step-heading">Inspiration, Prior Appraisals &amp; Reference Docs</h2>
      <p class="step-subcopy">Attach inspiration photos, prior third-party appraisals, invoices, estate schedules, or supporting PDFs/images—completely optional.</p>
      <div class="form-grid">
        <div class="field span-2">
          <label>Reference Links (Optional)</label>
          <input type="text" class="input" data-bind="commercial.inspirationLinks" value="${escapeHtml(state.commercial.inspirationLinks)}" placeholder="Paste URLs to auction lots, settings, or styles…" />
        </div>
        <div class="field span-2">
          <label>Notes for Rayan Gems</label>
          <textarea class="textarea" data-bind="item.notes" placeholder="Any must-haves, ring size, wearability needs, or questions…">${escapeHtml(item.notes)}</textarea>
        </div>
        ${renderUploaderHtml(state, {
          label: 'Inspiration Photos, Prior Appraisals, Invoices & Supporting Docs (Optional)',
          referenceDocsSupported: true,
          defaultReferenceDoc: true,
        })}
      </div>
      ${renderInsightsHtml(evaluateItemInsights(item, state.mode, data).insights)}
    `;
  }

  // Contact & Dispatch
  return `
    <h2 class="step-heading">Private Contact &amp; Delivery</h2>
    <p class="step-subcopy">Your details are handled confidentially by Rayan Gems Inc. and are never shared with third parties.</p>
    <div class="form-grid">
      <div class="field">
        <label>Your Name <span class="req-star">*</span></label>
        <input type="text" class="input" data-bind="client.fullName" value="${escapeHtml(state.client.fullName)}" placeholder="Full name" required />
      </div>
      <div class="field">
        <label>Email Address <span class="req-star">*</span></label>
        <input type="email" class="input" data-bind="client.email" value="${escapeHtml(state.client.email)}" placeholder="name@example.com" required />
      </div>
      <div class="field">
        <label>Mobile # (Optional)</label>
        <input type="tel" class="input" data-bind="client.mobile" value="${escapeHtml(state.client.mobile)}" placeholder="+1 (___) ___-____" />
      </div>
      <div class="field">
        <label>Preferred Reply Channel</label>
        ${renderSelectWithOther(state, 'client.preferredChannel', ['Email', 'WhatsApp', 'Phone'], state.client.preferredChannel, 'Select…', 'Specify preferred channel…')}
      </div>
    </div>
    ${renderDispatchPanel(state, { submitLabel: 'Submit Private Acquisition Dossier' })}
  `;
}

function renderRetailSellStep(stepId, state, data, ocrEnabled = false) {
  const isEstate = state.mode === 'estate';
  const item = state.items[state.activeItemIndex] || state.items[0];
  const metals = data.gemstones.metals.map((m) => ({ value: m.retail_label, label: m.retail_label }));
  const periods = data.gemstones.periods.map((p) => ({ value: `${p.name} (${p.dateDisplay})`, label: `${p.name} (${p.dateDisplay})` }));
  const treatments = getTreatmentOptionsForItem(item, data).map((t) => ({ value: t.id, label: t.retail_label }));

  if (stepId === 'submission') {
    return `
      <div class="seller-advisory-banner" role="region" aria-label="Advisory-First Selling Approach">
        <div class="seller-advisory-kicker">Private Seller &amp; Estate Desk · DDC &amp; WFDB</div>
        <h2 class="seller-advisory-title">Sell With Advisory, <em>Not Guesswork.</em></h2>
        <p class="seller-advisory-body">
          ${
            isEstate
              ? 'Navigating an inherited or estate collection calls for calm, impartial counsel. As your private Diamond District advisor, Rayan Gems Inc. draws on direct relationships across thousands of vetted collectors, dealers, and international buyers to help executors, families, and counsel pursue the most competitive outcome—via outright purchase, consignment, or confidential placement.'
              : 'Rayan Gems Inc. works as your private Diamond District advisor rather than a transactional buyer. Drawing on direct relationships across thousands of vetted collectors, dealers, and international buyers, we help evaluate outright purchase, private consignment, or confidential placement to pursue the most competitive outcome for each piece.'
          }
        </p>
        <div class="seller-advisory-paths" aria-label="Advisory exit channels">
          <span>Outright Purchase</span>
          <span>Private Consignment</span>
          <span>Confidential Placement</span>
        </div>
        <div class="seller-compare-grid" role="region" aria-label="Advisory vs. Street Melt and Cash Counters">
          <div class="seller-compare-col is-muted">
            <div class="seller-compare-label">Street Melt &amp; Cash Counters</div>
            <ul>
              <li>Often price fine, antique, or signed jewelry near scrap metal weight or a single hurried bid.</li>
              <li>Rarely weigh lab certification, period craftsmanship, or collector demand for rare stones.</li>
            </ul>
          </div>
          <div class="seller-compare-col is-advisory">
            <div class="seller-compare-label">Rayan Gems Inc. · Seller's Advisor</div>
            <ul>
              <li>Evaluates gemological merit, lab status, signed attribution, and provenance before advising a route.</li>
              <li>Draws on direct reach across thousands of vetted collectors, dealers, and global buyers for outright purchase, consignment, or confidential placement.</li>
            </ul>
          </div>
        </div>
        <p class="seller-advisory-note">
          All recommendations and final offers follow physical gemological examination and desk review—never automated online quotes or guaranteed payouts.
        </p>
      </div>

      <h3 class="step-subheading">${isEstate ? 'Select Your Estate Collection Scope' : 'Select Your Submission Scope'}</h3>
      <p class="step-subcopy">${
        isEstate
          ? 'Group a single heirloom or an entire multi-piece estate schedule under one confidential Case ID—with zero obligation or rush.'
          : 'Tell us whether you are presenting one piece, several items, or a family estate so we can structure your dossier cleanly.'
      }</p>
      ${renderChoiceCards(
        'commercial.submissionType',
        [
          { value: 'Single Piece', sub: 'One diamond, gemstone, jewel, or timepiece' },
          { value: 'Multiple Pieces', sub: 'Several pieces from a personal collection' },
          { value: 'Inherited / Estate Collection', sub: 'Family estate, probate, or fiduciary advisory' },
        ],
        state.commercial.submissionType
      )}
    `;
  }

  if (stepId === 'item') {
    const watchMode = isWatchItem(item);
    return `
      <h2 class="step-heading">Item Details, Attribution &amp; Hallmarks</h2>
      <p class="step-subcopy">Add one or multiple pieces into this Case Dossier. Select <strong>Timepieces / Watches</strong> for horological fields, or tap <strong>Decode Stamp / House</strong> for hallmarks.</p>
      ${renderMultiItemBar(state)}
      <div class="form-grid">
        <div class="field">
          <label>Primary Category</label>
          ${renderSelectWithOther(state, 'item.category', RETAIL_CATEGORIES.map((c) => c.value), item.category, 'Select category…', 'Specify category verbatim…')}
        </div>
        <div class="field">
          <label>Type of Item</label>
          ${renderItemTypeGroupedSelect(item.itemType, data.caseSchema, 'item.itemType', true, { state })}
        </div>
        ${
          watchMode
            ? `${renderWatchFields(item, data, { idPrefix: 'rs', includeCondition: true, state })}`
            : `
              <div class="field">
                <label>Main Stone (If Applicable)</label>
                ${renderGemstoneSelector(item, data, false, state)}
              </div>
              <div class="field">
                <label>Approx. Carat / Weight (If Known)</label>
                <input type="text" class="input" data-bind="item.caratOrDimensions" value="${escapeHtml(item.caratOrDimensions)}" placeholder="e.g., ~2.5 ct center or 18.4 g total" />
              </div>
              <div class="field">
                <label>Metal</label>
                ${renderSelectWithOther(state, 'item.metal', metals, item.metal, 'Select metal or unsure…', 'Specify metal / alloy verbatim…')}
              </div>
              <div class="field">
                <div class="field-label-row">
                  <label>Hallmarks / Metal Stamps</label>
                  <button type="button" class="btn btn-outline-gold btn-sm" data-open-decoder="stamps" style="padding:0.2rem 0.55rem; font-size:0.72rem;">Decode Stamp / House</button>
                </div>
                <input type="text" class="input" data-bind="item.hallmarks" value="${escapeHtml(item.hallmarks)}" placeholder="e.g., 750, PT950, French Eagle's Head, or Unmarked" />
              </div>
              <div class="field">
                <label>Approximate Era / Provenance</label>
                ${renderSelectWithOther(state, 'item.eraOrPeriod', periods, item.eraOrPeriod, 'Select approximate era or unsure…', 'Specify era / period verbatim…')}
              </div>
              <div class="field">
                <label>Known Treatment / Origin Status</label>
                ${renderSelectWithOther(state, 'item.treatmentStatus', treatments, item.treatmentStatus, 'Select if known…', 'Specify treatment / disclosure status verbatim…')}
              </div>
              ${renderSignedJewelryFields(item, data, { idPrefix: 'rs', state })}
            `
        }
        <div class="field span-2">
          <label>Additional Item Notes / History</label>
          <textarea class="textarea" data-bind="item.notes" placeholder="Mention family history, damage, missing stones, service history, or prior receipts…">${escapeHtml(item.notes)}</textarea>
        </div>
      </div>
      ${renderInsightsHtml(evaluateItemInsights(item, state.mode, data).insights)}
    `;
  }

  if (stepId === 'certs') {
    return `
      <h2 class="step-heading">Certificates &amp; Documentation</h2>
      <p class="step-subcopy">Lab certificates and original signed boxes materially affect strategy and realization. If you have no paperwork, simply select "No Lab Report".</p>
      ${renderMultiItemBar(state)}
      <div class="form-grid">
        ${renderLabFields(item, data, false, ocrEnabled, state)}
        <div class="field span-2">
          <label>Original Box, Receipts, or Prior Appraisals</label>
          <input type="text" class="input" data-bind="item.originalBoxPapers" value="${escapeHtml(item.originalBoxPapers)}" placeholder="e.g., Original Cartier red box, 1984 purchase receipt, older appraisal…" />
        </div>
      </div>
      ${renderInsightsHtml(evaluateItemInsights(item, state.mode, data).insights)}
    `;
  }

  if (stepId === 'goal') {
    return `
      <h2 class="step-heading">Advisory Strategy &amp; Timeframe</h2>
      <p class="step-subcopy">Tell us what outcome matters most. Rayan Gems Inc. weighs outright purchase, consignment, confidential placement, and pre-sale certification across our vetted global buyer network.</p>
      <div class="form-grid">
        <div class="field span-2">
          <label>Primary Objective</label>
          ${renderChoiceCards(
            'commercial.sellingGoal',
            [
              { value: 'Best overall value (open to auction / consignment)', sub: 'Pursue competitive realization via consignment, placement, or auction' },
              { value: 'Fast direct sale', sub: 'Clean, discreet outright purchase after physical examination' },
              { value: 'Unsure — need expert strategy', sub: 'Compare outright purchase, consignment, and confidential placement' },
              { value: 'Second opinion only', sub: 'Objective gemological & market counsel before deciding next steps' },
            ],
            state.commercial.sellingGoal
          )}
        </div>
        <div class="field span-2">
          <label>Target Timeline</label>
          ${renderSelectWithOther(
            state,
            'commercial.timelineOrUrgency',
            ['Immediate (Within 2 weeks)', '1 – 2 Months', '3 – 6 Months', 'No Rush / Exploratory'],
            state.commercial.timelineOrUrgency,
            'Select timeframe…',
            'Specify target timeline…'
          )}
        </div>
      </div>
    `;
  }

  if (stepId === 'media') {
    return `
      <h2 class="step-heading">Photos &amp; Lab Paperwork</h2>
      <p class="step-subcopy">Clear window-daylight photos and report scans help Rayan Gems prepare an informed initial consultation. You may also send photos via WhatsApp after submitting.</p>
      <div class="form-grid">
        ${renderUploaderHtml(state, { label: 'Daylight Photos, Hallmarks & Lab Reports (Optional)' })}
      </div>
    `;
  }

  return `
    <h2 class="step-heading">Confidential Contact &amp; Dispatch</h2>
    <p class="step-subcopy">All private and estate files are handled directly by Rayan Gems Inc. under strict discretion.</p>
    <div class="form-grid">
      <div class="field">
        <label>Full Name <span class="req-star">*</span></label>
        <input type="text" class="input" data-bind="client.fullName" value="${escapeHtml(state.client.fullName)}" placeholder="Full name" required />
      </div>
      <div class="field">
        <label>Your Role</label>
        ${renderSelectWithOther(
          state,
          'client.role',
          ['Owner', 'Family Member', 'Estate Attorney', 'Executor / Trustee', 'Family Office Advisor'],
          state.client.role,
          'Select role…',
          'Specify your role…'
        )}
      </div>
      <div class="field">
        <label>Email Address <span class="req-star">*</span></label>
        <input type="email" class="input" data-bind="client.email" value="${escapeHtml(state.client.email)}" placeholder="name@example.com" required />
      </div>
      <div class="field">
        <label>Mobile # (with country code)</label>
        <input type="tel" class="input" data-bind="client.mobile" value="${escapeHtml(state.client.mobile)}" placeholder="+1 (___) ___-____" />
      </div>
    </div>
    ${renderDispatchPanel(state, {
      submitLabel: isEstate ? 'Submit Estate Advisory Dossier' : 'Submit Private Sale Dossier',
    })}
  `;
}

function renderTradeSpecsFields(state, data, ocrEnabled = false) {
  const isBuy = state.mode === 'trade-buy';
  const item = state.items[state.activeItemIndex] || state.items[0];
  const shapes = data.gemstones.diamond.shapes.map((s) => ({ value: s.trade_label, label: `${s.trade_label} — ${s.retail_label}` }));
  const treatments = getTreatmentOptionsForItem(item, data).map((t) => ({ value: t.id, label: t.trade_label }));
  const watchMode = isWatchItem(item);
  const showSignedPanel =
    !watchMode &&
    (item.category === 'Signed / Estate Jewelry' ||
      Boolean(item.signedHouse || item.attributionStatus || item.retailerDoubleSigned || item.designerSubLine));

  return `
    ${renderMultiItemBar(state)}
    <div class="form-grid">
      <div class="field ${watchMode ? 'span-2' : ''}">
        <label>Category</label>
        ${renderSelectWithOther(
          state,
          'item.category',
          ['Natural Diamond', 'Fancy Color Diamond', 'Colored Gemstone', 'Signed / Estate Jewelry', 'Diamond / Gem Parcel', 'Natural / Cultured Pearls', 'Timepieces / Watches'],
          item.category === 'Watch' ? 'Timepieces / Watches' : item.category,
          'Select category…',
          'Specify category verbatim…'
        )}
      </div>
      ${
        watchMode
          ? `${renderWatchFields(item, data, { idPrefix: 'tr', includeCondition: true, state })}`
          : `
            <div class="field">
              <label>Species / Variety (if Colored)</label>
              ${renderGemstoneSelector(item, data, true, state)}
            </div>
            <div class="field">
              <label>Shape / Cut</label>
              ${renderSelectWithOther(state, 'item.shapeOrCut', shapes, item.shapeOrCut, 'Select shape…', 'Specify shape / cut verbatim…')}
            </div>
            <div class="field">
              <label>${isBuy ? 'Exact Carat / Dimensions' : 'Total Weight / Piece Count'}</label>
              <input type="text" class="input" data-bind="${isBuy ? 'item.caratOrDimensions' : 'item.pieceCountOrGrossWeight'}" value="${escapeHtml(isBuy ? item.caratOrDimensions : item.pieceCountOrGrossWeight)}" placeholder="${isBuy ? 'e.g., 3.00–3.50 ct, L/W 1.40+' : 'e.g., 14.20 ct / 8 pcs or 4.18 ct single'}" />
            </div>
            <div class="field">
              <label>Color / Fancy Call</label>
              <input type="text" class="input" data-bind="item.color" value="${escapeHtml(item.color)}" placeholder="e.g., D–F, FIY, Pigeon's Blood, Royal Blue" />
            </div>
            <div class="field">
              <label>Clarity / Cut / Fluor</label>
              <input type="text" class="input" data-bind="item.clarity" value="${escapeHtml(item.clarity)}" placeholder="e.g., VVS2–VS1, 3EX, None–Faint, No BGM" />
            </div>
            ${renderLabFields(item, data, true, ocrEnabled, state)}
            <div class="field">
              <label>${isBuy ? 'Treatment Restrictions' : 'Treatment / Disclosure Status'}</label>
              ${renderSelectWithOther(state, 'item.treatmentStatus', treatments, item.treatmentStatus, 'Select treatment stance…', 'Specify treatment / disclosure verbatim…')}
            </div>
            <div class="field">
              <label>Origin / Signature (If Relevant)</label>
              <input type="text" class="input" data-bind="item.originPreferenceOrClaim" value="${escapeHtml(item.originPreferenceOrClaim)}" placeholder="e.g., Burma, Colombia, Kashmir, Cartier" />
            </div>
            ${showSignedPanel ? renderSignedJewelryFields(item, data, { idPrefix: 'tr', state }) : ''}
          `
      }
      <div class="field span-2">
        <label>Trade Notes / BGM / Proportions</label>
        <textarea class="textarea" data-bind="item.notes" placeholder="Table/depth tolerances, laser inscription, eye-clean notes, parcel breakdown, or service/case notes…">${escapeHtml(item.notes)}</textarea>
      </div>
    </div>
    ${renderInsightsHtml(evaluateItemInsights(item, state.mode, data).insights)}
  `;
}

export function renderTradeAffiliationPicker(state, { affMenuOpen = false, affQuery = '' } = {}) {
  const legacyAff =
    state.client?.tradeAffiliation === 'Other' && state.otherValues?.['client.tradeAffiliation']
      ? state.otherValues['client.tradeAffiliation']
      : state.client?.tradeAffiliation || '';
  const selected = normalizeTradeAffiliationsList(state.client?.tradeAffiliations, legacyAff);
  const filtered = filterSeededAffiliations(affQuery);
  const groups = ['Trade Platforms & Networks', 'Jewelry & Gemology Trade Organizations'];
  const isOpen = Boolean(affMenuOpen || String(affQuery || '').trim());
  const trimmedQuery = String(affQuery || '').trim();

  const chipsHtml = selected.length
    ? `<div class="affiliation-chips" role="list" aria-label="Selected trade affiliations">
        ${selected
          .map(
            (entry) => `
              <span class="affiliation-chip ${entry.source === 'manual' ? 'is-manual' : ''}" role="listitem" data-aff-source="${escapeHtml(entry.source)}">
                <span class="affiliation-chip-label">${escapeHtml(entry.label)}</span>
                ${entry.source === 'manual' ? '<span class="affiliation-chip-manual-tag">Custom</span>' : ''}
                <button
                  type="button"
                  class="affiliation-chip-remove"
                  data-aff-remove="${escapeHtml(entry.id)}"
                  aria-label="Remove ${escapeHtml(entry.label)}"
                  title="Remove ${escapeHtml(entry.label)}"
                >×</button>
              </span>
            `
          )
          .join('')}
      </div>`
    : '';

  const optionsHtml = filtered.length
    ? groups
        .map((groupName) => {
          const subset = filtered.filter((o) => o.group === groupName);
          if (!subset.length) return '';
          return `
            <div class="affiliation-group">
              <div class="affiliation-group-label">${escapeHtml(groupName)}</div>
              ${subset
                .map((opt) => {
                  const active = isAffiliationSelected(selected, opt.id);
                  return `
                    <button
                      type="button"
                      class="affiliation-option ${active ? 'is-selected' : ''}"
                      data-aff-toggle="${escapeHtml(opt.id)}"
                      aria-pressed="${active ? 'true' : 'false'}"
                    >
                      <span class="affiliation-check" aria-hidden="true">${active ? '✓' : ''}</span>
                      <span class="affiliation-option-text">${escapeHtml(opt.label)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          `;
        })
        .join('')
    : `<div class="affiliation-empty">
        <span>No listed affiliation matches “${escapeHtml(trimmedQuery)}”.</span>
        <button type="button" class="btn btn-outline-gold btn-sm" data-aff-add-from-query="1">
          + Add “${escapeHtml(trimmedQuery)}”
        </button>
      </div>`;

  return `
    <div class="affiliation-picker" data-aff-picker="1">
      ${chipsHtml}
      <div class="affiliation-control-row">
        <input
          type="text"
          class="input affiliation-search-input"
          data-aff-search="1"
          value="${escapeHtml(affQuery)}"
          placeholder="Search DDC, GIA, AGTA, RapNet, JBT… or type unlisted &amp; press Enter"
          autocomplete="off"
          aria-expanded="${isOpen ? 'true' : 'false'}"
          aria-label="Search trade affiliations or press Enter to add custom"
        />
        <button
          type="button"
          class="btn btn-outline-gold btn-sm affiliation-toggle-btn"
          data-aff-toggle-menu="1"
          aria-expanded="${isOpen ? 'true' : 'false'}"
        >
          ${isOpen ? 'Close ▴' : `Browse (${SEEDED_TRADE_AFFILIATIONS.length}) ▾`}
        </button>
      </div>
      <div class="affiliation-menu" ${isOpen ? '' : 'hidden'} role="region" aria-label="Trade affiliation options">
        <div class="affiliation-options-scroll">
          ${optionsHtml}
        </div>
        <div class="affiliation-add-row">
          <input
            type="text"
            class="input affiliation-custom-input"
            data-aff-custom-input="1"
            placeholder="Unlisted bourse, guild, or association…"
            aria-label="Add unlisted affiliation"
          />
          <button type="button" class="btn btn-outline-gold btn-sm" data-aff-add-custom="1">
            + Add unlisted affiliation
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderDealerContactFields(state, uiState = {}) {
  const count = normalizeTradeAffiliationsList(
    state.client?.tradeAffiliations,
    state.client?.tradeAffiliation || ''
  ).length;
  return `
    <div class="form-grid">
      <div class="field">
        <label>Contact Name <span class="req-star">*</span></label>
        <input type="text" class="input" data-bind="client.fullName" value="${escapeHtml(state.client.fullName)}" placeholder="Your name" required />
      </div>
      <div class="field">
        <label>Company Name <span class="req-star">*</span></label>
        <input type="text" class="input" data-bind="client.company" value="${escapeHtml(state.client.company)}" placeholder="Firm / Trading entity" required />
      </div>
      <div class="field span-2">
        <label>Trade Affiliations${count ? ` (${count} selected)` : ' (Multi-Select)'}</label>
        ${renderTradeAffiliationPicker(state, uiState)}
      </div>
      <div class="field">
        <label>Email <span class="req-star">*</span></label>
        <input type="email" class="input" data-bind="client.email" value="${escapeHtml(state.client.email)}" placeholder="desk@company.com" required />
      </div>
      <div class="field">
        <label>Mobile / WhatsApp #</label>
        <input type="tel" class="input" data-bind="client.mobile" value="${escapeHtml(state.client.mobile)}" placeholder="+1 (___) ___-____" />
      </div>
    </div>
  `;
}

function renderTradeBuyAdvisoryStrip() {
  return `
    <div class="trade-advisory-strip" role="region" aria-label="47th Street Trade Sourcing Advisory">
      <div class="trade-advisory-head">
        <span class="seller-advisory-kicker" style="margin-bottom:0;">47th St B2B Sourcing Desk · 50 West 47th Street, #1101 · DDC &amp; WFDB</span>
      </div>
      <p class="trade-advisory-copy">
        <strong>Vetted Diamond District Sourcing &amp; Confidential Matching:</strong> Direct access to vetted natural &amp; fancy colored
        diamonds, fine colored stones, and signed estate goods with clear lab, treatment, and hallmark/provenance context.
        <em>No binding online Rap % offers, automated memo holds, or photo-only grading—all commercial terms and memo approvals are confirmed bilaterally after physical inspection.</em>
      </p>
    </div>
  `;
}

function renderTradeRapidSheet(state, data, ocrEnabled = false, uiState = {}) {
  const isBuy = state.mode === 'trade-buy';
  return `
    <h2 class="step-heading">${isBuy ? '47th St Rapid RFQ &amp; Memo Sheet' : '47th St Rapid Trade Offer Sheet'}</h2>
    <p class="step-subcopy">Single-screen B2B desk entry. Paste a raw RapNet / WhatsApp spec or fill structured fields directly.</p>
    ${isBuy ? renderTradeBuyAdvisoryStrip() : ''}

    <div class="rapid-section">
      <h3 class="rapid-section-title">1 · Quick Spec Paste (Optional) &amp; ${isBuy ? 'Request' : 'Offer'} Type</h3>
      <div class="form-grid">
        <div class="field span-2">
          <label>Paste Trade Blurb / Wanted Line (Optional)</label>
          <textarea class="textarea" style="min-height:66px;" data-bind="commercial.rapidPasteText" placeholder="${
            isBuy
              ? 'e.g., Need 3.00–3.30ct OV D-F VVS2-VS1 GIA EX/EX None, no BGM, -36% Rap, 48h memo 47th St'
              : 'e.g., Offering 5.12ct Unheated Burma Ruby GRS Pigeon Blood, asking $XXk/ct, private matching only'
          }">${escapeHtml(state.commercial.rapidPasteText)}</textarea>
        </div>
        <div class="field span-2">
          ${
            isBuy
              ? renderChoiceCards(
                  'commercial.requestType',
                  ['Direct Purchase / RFQ', 'Memo / Consignment Inquiry', 'Client Wanted List'],
                  state.commercial.requestType,
                  { compact: true }
                )
              : renderChoiceCards(
                  'commercial.offerType',
                  ['Single Important Piece', 'Diamond / Gemstone Parcel', 'Complete Estate / Store Inventory', 'Confidential Brokerage Request'],
                  state.commercial.offerType,
                  { compact: true }
                )
          }
        </div>
      </div>
    </div>

    <div class="rapid-section">
      <h3 class="rapid-section-title">2 · Technical Specifications</h3>
      ${renderTradeSpecsFields(state, data, ocrEnabled)}
    </div>

    <div class="rapid-section">
      <h3 class="rapid-section-title">3 · Commercial Terms ${!isBuy ? '&amp; Lists' : ''}</h3>
      <div class="form-grid">
        ${
          isBuy
            ? `
              <div class="field">
                <label>Target Price / Rap % or Ceiling</label>
                <input type="text" class="input" data-bind="commercial.budgetOrTarget" value="${escapeHtml(state.commercial.budgetOrTarget)}" placeholder="e.g., -35% Rap or $18,000/ct max" />
              </div>
              <div class="field">
                <label>Urgency / Deadline</label>
                <input type="text" class="input" data-bind="commercial.timelineOrUrgency" value="${escapeHtml(state.commercial.timelineOrUrgency)}" placeholder="e.g., Today 4pm, 48 hours, This week" />
              </div>
              <div class="field span-2">
                <label>Logistics / Pickup</label>
                ${renderSelectWithOther(
                  state,
                  'commercial.logistics',
                  ['NYC 47th St Counter Pickup', 'Armored (Malca-Amit / Ferrari / Brinks)', 'FedEx Insured Priority', 'TBD'],
                  state.commercial.logistics,
                  'Select logistics…',
                  'Specify logistics / carrier preference…'
                )}
              </div>
              ${renderUploaderHtml(state, {
                label: 'Prior Appraisals, Invoices, Spec Sheets & Supporting Docs (Optional)',
                referenceDocsSupported: true,
                defaultReferenceDoc: true,
              })}
            `
            : `
              <div class="field">
                <label>Asking Price / Terms</label>
                <input type="text" class="input" data-bind="commercial.askingTerms" value="${escapeHtml(state.commercial.askingTerms)}" placeholder="e.g., $42,000 net / -30% Rap / Wire" />
              </div>
              <div class="field">
                <label>Memo Availability</label>
                ${renderSelectWithOther(
                  state,
                  'commercial.memoAvailable',
                  ['Yes — Trade Memo Available', 'No — Outright Sale Only', 'Conditional (Verified DDC/WFDB Only)'],
                  state.commercial.memoAvailable,
                  'Select…',
                  'Specify memo terms…'
                )}
              </div>
              <div class="field span-2">
                <label class="checkbox-row">
                  <input type="checkbox" data-bind-check="commercial.confidentialPrivateMatch" ${state.commercial.confidentialPrivateMatch ? 'checked' : ''} />
                  <span>
                    <strong>Confidentiality Flag: Do not list publicly — private matching only</strong>
                    <small>Keeps this piece strictly off public channels and limited to vetted buyer mandates.</small>
                  </span>
                </label>
              </div>
              ${renderUploaderHtml(state, { label: 'Parcel List (PDF/Image) or Stone Photos (Optional)' })}
            `
        }
      </div>
    </div>

    <div class="rapid-section">
      <h3 class="rapid-section-title">4 · Dealer Verification &amp; Dispatch</h3>
      ${renderDealerContactFields(state, uiState)}
      ${renderDispatchPanel(state, { submitLabel: isBuy ? 'Submit Trade RFQ Dossier' : 'Submit Trade Offer Dossier' })}
    </div>
  `;
}

function renderTradeBuyStep(stepId, state, data, ocrEnabled = false, uiState = {}) {
  if (state.layout === 'rapid') return renderTradeRapidSheet(state, data, ocrEnabled, uiState);

  if (stepId === 'request') {
    return `
      ${renderTradeBuyAdvisoryStrip()}
      <h2 class="step-heading">Trade Inquiry Type</h2>
      <p class="step-subcopy">Select your B2B workflow. You can switch to the single-page <strong>47th St Rapid Sheet</strong> anytime above.</p>
      ${renderChoiceCards(
        'commercial.requestType',
        [
          { value: 'Direct Purchase / RFQ', sub: 'Immediate sourcing for firm trade purchase' },
          { value: 'Memo / Consignment Inquiry', sub: 'Trade memo request for client presentation' },
          { value: 'Client Wanted List', sub: 'Standing specification mandate for active search' },
        ],
        state.commercial.requestType
      )}
    `;
  }
  if (stepId === 'specs') {
    return `
      <h2 class="step-heading">Technical Specifications</h2>
      <p class="step-subcopy">Enter exact grading, lab, and treatment requirements. Add multiple lines for multi-stone RFQs.</p>
      ${renderTradeSpecsFields(state, data, ocrEnabled)}
    `;
  }
  if (stepId === 'terms') {
    return `
      <h2 class="step-heading">Commercial Terms &amp; Logistics</h2>
      <p class="step-subcopy">Define pricing ceiling, urgency, and NYC / armored delivery preference.</p>
      <div class="form-grid">
        <div class="field">
          <label>Target Price / Rap % or Ceiling</label>
          <input type="text" class="input" data-bind="commercial.budgetOrTarget" value="${escapeHtml(state.commercial.budgetOrTarget)}" placeholder="e.g., -35% Rap, $14k/ct, or $85k max" />
        </div>
        <div class="field">
          <label>Urgency / Deadline</label>
          <input type="text" class="input" data-bind="commercial.timelineOrUrgency" value="${escapeHtml(state.commercial.timelineOrUrgency)}" placeholder="e.g., Needed by Thursday 3pm" />
        </div>
        <div class="field span-2">
          <label>Shipping / Pickup Preference</label>
          ${renderChoiceCards(
            'commercial.logistics',
            ['NYC 47th St Counter Pickup', 'Armored (Malca-Amit / Ferrari / Brinks)', 'FedEx Insured Priority', 'TBD'],
            state.commercial.logistics,
            { compact: true }
          )}
        </div>
        ${renderUploaderHtml(state, {
          label: 'Prior Appraisals, Invoices, Spec Sheets & Supporting Docs (Optional)',
          referenceDocsSupported: true,
          defaultReferenceDoc: true,
        })}
      </div>
    `;
  }
  return `
    <h2 class="step-heading">Dealer Verification &amp; Dispatch</h2>
    <p class="step-subcopy">Trade credentials enable direct wholesale response and memo review.</p>
    ${renderDealerContactFields(state, uiState)}
    ${renderDispatchPanel(state, { submitLabel: 'Submit Trade RFQ Dossier' })}
  `;
}

function renderTradeSellStep(stepId, state, data, ocrEnabled = false, uiState = {}) {
  if (state.layout === 'rapid') return renderTradeRapidSheet(state, data, ocrEnabled, uiState);

  if (stepId === 'offer') {
    return `
      <h2 class="step-heading">Merchandise Offer Type</h2>
      <p class="step-subcopy">Direct B2B offering or discreet off-market brokerage through Rayan Gems Inc.</p>
      ${renderChoiceCards(
        'commercial.offerType',
        [
          { value: 'Single Important Piece', sub: 'Important loose stone, signed jewel, or watch' },
          { value: 'Diamond / Gemstone Parcel', sub: 'Matched layouts, melee, or calibrated lots' },
          { value: 'Complete Estate / Store Inventory', sub: 'Bulk estate lot or store liquidation' },
          { value: 'Confidential Brokerage Request', sub: 'Discreet placement with vetted buyers only' },
        ],
        state.commercial.offerType
      )}
    `;
  }
  if (stepId === 'specs') {
    return `
      <h2 class="step-heading">Merchandise Specifications</h2>
      <p class="step-subcopy">Provide exact weights, lab reports, treatment disclosures, and notable signatures or origins.</p>
      ${renderTradeSpecsFields(state, data, ocrEnabled)}
    `;
  }
  if (stepId === 'terms') {
    return `
      <h2 class="step-heading">Asking Terms &amp; Confidentiality</h2>
      <p class="step-subcopy">Specify net asking terms, memo status, and whether this offer must remain strictly off-market.</p>
      <div class="form-grid">
        <div class="field">
          <label>Asking Price / Terms</label>
          <input type="text" class="input" data-bind="commercial.askingTerms" value="${escapeHtml(state.commercial.askingTerms)}" placeholder="e.g., $48,000 net wire / -30% Rap" />
        </div>
        <div class="field">
          <label>Memo Availability</label>
          ${renderSelectWithOther(
            state,
            'commercial.memoAvailable',
            ['Yes', 'No', 'Conditional (DDC / WFDB Only)'],
            state.commercial.memoAvailable,
            'Select…',
            'Specify memo terms…'
          )}
        </div>
        <div class="field span-2">
          <label class="checkbox-row">
            <input type="checkbox" data-bind-check="commercial.confidentialPrivateMatch" ${state.commercial.confidentialPrivateMatch ? 'checked' : ''} />
            <span>
              <strong>Do not list publicly — private matching only</strong>
              <small>Rayan Gems will restrict presentation exclusively to pre-qualified private/trade mandates.</small>
            </span>
          </label>
        </div>
      </div>
    `;
  }
  if (stepId === 'media') {
    return `
      <h2 class="step-heading">Parcel Lists, Certificates &amp; Photos</h2>
      <p class="step-subcopy">Upload stone photos, certificate PDFs, or inventory sheets (JPG, PNG, WEBP, PDF).</p>
      <div class="form-grid">
        ${renderUploaderHtml(state, { label: 'Merchandise Photos, Lab Reports or Lists (Optional)' })}
      </div>
    `;
  }
  return `
    <h2 class="step-heading">Dealer Verification &amp; Dispatch</h2>
    <p class="step-subcopy">Confirm your trade contact details to dispatch this confidential offer dossier.</p>
    ${renderDealerContactFields(state, uiState)}
    ${renderDispatchPanel(state, { submitLabel: 'Submit Trade Offer Dossier' })}
  `;
}

function renderAppraisalStep(stepId, state, data, ocrEnabled = false) {
  const item = state.items[state.activeItemIndex] || state.items[0];
  const metals = data.gemstones.metals.map((m) => ({ value: m.retail_label, label: m.retail_label }));

  if (stepId === 'client') {
    return `
      <h2 class="step-heading">Client Information</h2>
      <p class="step-subcopy">Formal client details for your USPAP-aligned Rayan Gems appraisal take-in file.</p>
      <div class="form-grid">
        <div class="field">
          <label>First Name <span class="req-star">*</span></label>
          <input type="text" class="input" data-bind="client.firstName" value="${escapeHtml(state.client.firstName)}" placeholder="First name" required />
        </div>
        <div class="field">
          <label>Last Name <span class="req-star">*</span></label>
          <input type="text" class="input" data-bind="client.lastName" value="${escapeHtml(state.client.lastName)}" placeholder="Last name" required />
        </div>
        <div class="field span-2">
          <label>Email Address <span class="req-star">*</span></label>
          <input type="email" class="input" data-bind="client.email" value="${escapeHtml(state.client.email)}" placeholder="name@example.com" required />
        </div>
        <div class="field">
          <label>Mobile # (including country code) <span class="req-star">*</span></label>
          <input type="tel" class="input" data-bind="client.mobile" value="${escapeHtml(state.client.mobile)}" placeholder="+1 (212) 555-0199" required />
        </div>
        <div class="field">
          <label>Secondary Phone # (Optional)</label>
          <input type="tel" class="input" data-bind="client.secondaryPhone" value="${escapeHtml(state.client.secondaryPhone)}" placeholder="+1 (___) ___-____" />
        </div>
        <div class="field span-2">
          <label>Address (Street, Town/City, State, Zip Code) <span class="req-star">*</span></label>
          <textarea class="textarea" style="min-height:70px;" data-bind="client.address" placeholder="Street address, Apt/Suite, City, State, ZIP" required>${escapeHtml(state.client.address)}</textarea>
        </div>
      </div>
    `;
  }

  if (stepId === 'mandate') {
    const pairing = evaluateAppraisalInsight(state.appraisal, data);
    const deliveryPref = state.appraisal.deliveryPreference || 'insurance_direct_quote';
    const isAdvancedTrack =
      deliveryPref === 'rayan_indepth_appraisal' || deliveryPref === 'both';
    const showAdvanced = Boolean(state.appraisal.showAdvancedDelivery || isAdvancedTrack);
    return `
      <h2 class="step-heading">Appraisal Function &amp; Purpose</h2>
      <p class="step-subcopy">Selecting the intended use and documentation track ensures our desk prepares the right workflow before physical review.</p>
      <div class="form-grid">
        <div class="field span-2">
          <label>Documentation Track <span class="req-star">*</span></label>
          <div class="delivery-primary-wrap">
            <button
              type="button"
              class="choice-card delivery-primary-card ${deliveryPref === 'insurance_direct_quote' ? 'is-selected' : ''}"
              data-choice-field="appraisal.deliveryPreference"
              data-choice-value="insurance_direct_quote"
            >
              <span class="delivery-card-head">
                <span class="choice-card-title">Insurance Company</span>
                <span class="delivery-default-pill">Primary / Default</span>
              </span>
              <span class="choice-card-sub">
                Streamlined documentation track for standard insurance-quote &amp; coverage requests reviewed by Rayan Gems Inc.
              </span>
            </button>
          </div>

          <div class="advanced-delivery-box ${showAdvanced ? 'is-open' : ''}">
            <button
              type="button"
              class="advanced-delivery-toggle"
              data-toggle-advanced-delivery="1"
              aria-expanded="${showAdvanced ? 'true' : 'false'}"
            >
              <span>
                <strong>Advanced / Multi-Purpose Documentation</strong>
                <small>High-value, signed, antique, estate, probate, charitable/tax, legal, or dual-delivery files</small>
              </span>
              <span class="advanced-delivery-chevron" aria-hidden="true">${showAdvanced ? '▾' : '▸'}</span>
            </button>

            ${
              showAdvanced
                ? `<div class="advanced-delivery-body">
                    ${renderChoiceCards(
                      'appraisal.deliveryPreference',
                      [
                        {
                          value: 'rayan_indepth_appraisal',
                          label: 'Rayan Gems Inc. In-Depth Appraisal',
                          sub: 'Comprehensive independent USPAP narrative report for estate, probate, legal, charitable/tax, or important signed/antique pieces.',
                        },
                        {
                          value: 'both',
                          label: 'Both — Insurance Company + In-Depth Appraisal',
                          sub: 'Dual documentation track pairing Insurance Company readiness with a full Rayan Gems Inc. In-Depth Appraisal.',
                        },
                      ],
                      deliveryPref
                    )}
                    <p class="field-hint" style="margin-top:0.55rem;">
                      Standard insurance coverage only? Select <strong>Insurance Company</strong> above to return to the primary track.
                    </p>
                  </div>`
                : ''
            }
          </div>

          ${
            isAdvancedTrack
              ? `<label class="checkbox-row fee-gate-row ${state.appraisal.feeConfirmationAcknowledged ? 'is-checked' : ''}" style="margin-top:0.75rem;">
                  <input
                    type="checkbox"
                    data-bind-check="appraisal.feeConfirmationAcknowledged"
                    ${state.appraisal.feeConfirmationAcknowledged ? 'checked' : ''}
                    required
                  />
                  <span>
                    <strong>Confirmation Required — Scope, Turnaround &amp; Potential Additional Fees <span class="req-star">*</span></strong>
                    <small>
                      I confirm my request for ${
                        deliveryPref === 'both'
                          ? 'Both (Insurance Company + Rayan Gems Inc. In-Depth Appraisal)'
                          : 'Rayan Gems Inc. In-Depth Appraisal'
                      } and understand that exact scope, turnaround, and any potential additional appraisal fees are confirmed only after desk review by Rayan Gems Inc. (no fixed online pricing or instant approval).
                    </small>
                  </span>
                </label>`
              : ''
          }
        </div>

        <div class="field span-2">
          <label>Function of Appraisal <span class="req-star">*</span></label>
          ${renderChoiceCards('appraisal.function', APPRAISAL_FUNCTIONS, state.appraisal.function, { compact: true })}
        </div>
        ${
          state.appraisal.function === 'Other'
            ? `<div class="field span-2">
                <label>Specify Function <span class="req-star">*</span></label>
                <input type="text" class="input" data-bind="appraisal.functionOther" value="${escapeHtml(state.appraisal.functionOther)}" placeholder="Describe intended function…" />
              </div>`
            : ''
        }

        ${
          pairing
            ? `<div class="field span-2">
                <div class="insight-box">
                  <div class="insight-title">
                    <span>${escapeHtml(pairing.title)}</span>
                    <span style="font-family:var(--font-mono); font-size:0.66rem;">USPAP GUIDANCE</span>
                  </div>
                  <p>${escapeHtml(pairing.body)}</p>
                  ${
                    !pairing.matches
                      ? `<div class="insight-action">
                          <button type="button" class="btn btn-outline-gold btn-sm" data-apply-purpose="${escapeHtml(pairing.recommendedPurpose)}">
                            Apply "${escapeHtml(pairing.recommendedPurpose)}"
                          </button>
                        </div>`
                      : ''
                  }
                </div>
              </div>`
            : ''
        }

        <div class="field span-2">
          <label>Purpose of Appraisal <span class="req-star">*</span></label>
          ${renderChoiceCards('appraisal.purpose', APPRAISAL_PURPOSES, state.appraisal.purpose, { compact: true })}
        </div>
        ${
          state.appraisal.purpose === 'Other'
            ? `<div class="field span-2">
                <label>Specify Purpose <span class="req-star">*</span></label>
                <input type="text" class="input" data-bind="appraisal.purposeOther" value="${escapeHtml(state.appraisal.purposeOther)}" placeholder="Describe valuation basis…" />
              </div>`
            : ''
        }

        <div class="field">
          <label>Desired Value / Reference Figure <span class="req-star">*</span></label>
          <input type="text" class="input" data-bind="appraisal.desiredValue" value="${escapeHtml(state.appraisal.desiredValue)}" placeholder="e.g., Prior value, purchase price, or 'Unsure — determine'" required />
          <p class="field-hint">Note: Final appraised value is determined independently by Rayan Gems Inc. upon examination.</p>
        </div>

        <div class="field">
          <label>Do you have an Insurance Company? <span class="req-star">*</span></label>
          ${renderChoiceCards('appraisal.hasInsurance', ['Yes', 'No', 'Maybe'], state.appraisal.hasInsurance, { compact: true })}
        </div>

        ${
          state.appraisal.hasInsurance === 'Yes'
            ? `<div class="field span-2">
                <label>Insurance Policy Number (and Carrier, if handy)</label>
                <input type="text" class="input" data-bind="appraisal.policyNumber" value="${escapeHtml(state.appraisal.policyNumber)}" placeholder="e.g., Carrier name & policy number (optional)" />
              </div>`
            : ''
        }
      </div>
    `;
  }

  if (stepId === 'items') {
    const watchMode = isWatchItem(item);
    const showSignedOnAppraisal =
      !watchMode &&
      (item.category === 'Fine / Signed Jewelry' ||
        item.category === 'Antique / Vintage' ||
        item.includeGemLabDetails ||
        Boolean(item.signedHouse || item.attributionStatus));
    return `
      <h2 class="step-heading">Item Information &amp; Gemological / Horological Specs</h2>
      <p class="step-subcopy">Describe each item to be appraised. Use <strong>+ Add Another Piece</strong> to include multiple pieces under one client take-in file.</p>
      ${renderMultiItemBar(state)}
      <div class="form-grid">
        <div class="field">
          <label>Category (Optional)</label>
          ${renderSelectWithOther(
            state,
            'item.category',
            RETAIL_CATEGORIES.map((c) => c.value),
            item.category,
            'Select category (e.g., Fine / Signed Jewelry, Timepieces / Watches)…',
            'Specify category verbatim…'
          )}
        </div>
        <div class="field">
          <label>Type of Item <span class="req-star">*</span></label>
          ${renderItemTypeGroupedSelect(item.itemType, data.caseSchema, 'item.itemType', false, { state, includeInlineOther: false })}
        </div>
        ${
          item.itemType === 'Other'
            ? `<div class="field">
                <label>Specify Item Type <span class="req-star">*</span></label>
                <input type="text" class="input" data-bind="item.itemTypeOther" value="${escapeHtml(item.itemTypeOther)}" placeholder="e.g., Loose stone, pair of cufflinks…" />
              </div>`
            : `<div class="field">
                <label>Condition of Item <span class="req-star">*</span></label>
                ${renderSelectWithOther(
                  state,
                  'item.condition',
                  ['New / Unworn', 'Excellent (Minimal Wear)', 'Very Good (Light Surface Wear)', 'Good (Visible Wear / Vintage Patina)', 'Fair (Needs Prong / Repair Attention)', 'Damaged / Incomplete'],
                  item.condition,
                  'Select condition…',
                  'Specify condition details…'
                )}
              </div>`
        }
        ${
          item.itemType === 'Other'
            ? `<div class="field">
                <label>Condition of Item <span class="req-star">*</span></label>
                ${renderSelectWithOther(
                  state,
                  'item.condition',
                  ['New / Unworn', 'Excellent (Minimal Wear)', 'Very Good (Light Surface Wear)', 'Good (Visible Wear / Vintage Patina)', 'Fair (Needs Prong / Repair Attention)', 'Damaged / Incomplete'],
                  item.condition,
                  'Select condition…',
                  'Specify condition details…'
                )}
              </div>`
            : ''
        }
        <div class="field">
          <label>Date of Purchase (Optional)</label>
          <input type="text" class="input" data-bind="item.dateOfPurchase" value="${escapeHtml(item.dateOfPurchase)}" placeholder="e.g., 2021-06-15 or 'Approx. 1990s'" />
        </div>
        <div class="field">
          <label>Purchase Price (Optional)</label>
          <input type="text" class="input" data-bind="item.purchasePrice" value="${escapeHtml(item.purchasePrice)}" placeholder="e.g., $14,500" />
        </div>

        ${watchMode ? renderWatchFields(item, data, { idPrefix: 'ap', includeCondition: false, state }) : ''}

        <div class="field span-2">
          <label class="checkbox-row">
            <input type="checkbox" data-bind-check="item.includeGemLabDetails" ${item.includeGemLabDetails ? 'checked' : ''} />
            <span>
              <strong>Add Lab Report, Signed Attribution or Gemstone Details (Optional)</strong>
              <small>Expand laboratory report numbers, Signed Jewelry attribution, gemstone species, metal, and hallmark decoder.</small>
            </span>
          </label>
        </div>

        ${
          showSignedOnAppraisal && !item.includeGemLabDetails
            ? renderSignedJewelryFields(item, data, { idPrefix: 'ap', state })
            : ''
        }

        ${
          item.includeGemLabDetails
            ? `
              ${renderLabFields(item, data, false, ocrEnabled, state)}
              ${!watchMode ? renderSignedJewelryFields(item, data, { idPrefix: 'ap', state }) : ''}
              <div class="field">
                <label>Primary Gemstone / Diamond</label>
                ${renderGemstoneSelector(item, data, false, state)}
              </div>
              <div class="field">
                <label>Carat / Measurements</label>
                <input type="text" class="input" data-bind="item.caratOrDimensions" value="${escapeHtml(item.caratOrDimensions)}" placeholder="e.g., 2.04 ct round, G/VS1" />
              </div>
              <div class="field">
                <label>Metal</label>
                ${renderSelectWithOther(state, 'item.metal', metals, item.metal, 'Select metal…', 'Specify metal / alloy verbatim…')}
              </div>
              <div class="field">
                <div class="field-label-row">
                  <label>Hallmarks / Signatures</label>
                  <button type="button" class="btn btn-outline-gold btn-sm" data-open-decoder="stamps" style="padding:0.2rem 0.55rem; font-size:0.72rem;">Decode Stamp / House</button>
                </div>
                <input type="text" class="input" data-bind="item.hallmarks" value="${escapeHtml(item.hallmarks)}" placeholder="e.g., PT950, Tiffany & Co." />
              </div>
            `
            : ''
        }

        <div class="field span-2">
          <label>Additional Notes (Optional)</label>
          <textarea class="textarea" data-bind="item.notes" placeholder="Engravings, provenance, prior repairs, or special appointment requests…">${escapeHtml(item.notes)}</textarea>
        </div>
      </div>
      ${renderInsightsHtml(evaluateItemInsights(item, state.mode, data).insights)}
    `;
  }

  // Step 4: Photos, Prior Appraisals & Dispatch
  return `
    <h2 class="step-heading">Photos, Prior Appraisals &amp; Dispatch</h2>
    <p class="step-subcopy">Attach daylight photos, prior third-party appraisals, purchase invoices, estate schedules, or lab certificates, then submit your formal take-in dossier.</p>
    <div class="form-grid">
      ${renderUploaderHtml(state, {
        label: 'Item Photos, Prior Appraisals, Invoices & Supporting Docs (Optional)',
        referenceDocsSupported: true,
        defaultReferenceDoc: false,
      })}
    </div>
    ${renderDispatchPanel(state, { submitLabel: 'Submit Appraisal Take-In Dossier' })}
  `;
}

export function renderActiveStep(
  state,
  data,
  { ocrEnabled = false, affMenuOpen = false, affQuery = '' } = {}
) {
  if (state.submitted) {
    const meta = MODE_META[state.mode] || { title: 'Concierge Dossier' };
    return `
      <div class="confirmation-card">
        <div class="confirmation-seal" aria-hidden="true">✓</div>
        <h2>Digital Case Dossier Received</h2>
        <div class="confirmation-case-id">${escapeHtml(state.caseId)}</div>
        <p style="color:var(--ink-secondary); max-width:520px; margin:0 auto;">
          Your <strong>${escapeHtml(meta.title)}</strong> file has been delivered privately to Rayan Gems Inc.
          Our specialist desk will review your dossier and follow up via your preferred channel.
        </p>
        <div class="confirmation-actions">
          <button type="button" class="btn btn-wa" data-action="dispatch-wa">Also Send to WhatsApp</button>
          <button type="button" class="btn btn-outline-gold" data-action="print-dossier">Print / Save PDF Copy</button>
          <button type="button" class="btn" data-action="copy-dossier">Copy Dossier</button>
          <button type="button" class="btn btn-ghost" data-action="start-new">Start Another Inquiry</button>
        </div>
      </div>
    `;
  }

  const steps = getStepsForMode(state.mode);
  const currentStep = steps[state.stepIndex] || steps[0];
  let body = '';

  const uiState = { affMenuOpen, affQuery };
  if (state.mode === 'retail-buy') body = renderRetailBuyStep(currentStep.id, state, data);
  else if (state.mode === 'retail-sell' || state.mode === 'estate') body = renderRetailSellStep(currentStep.id, state, data, ocrEnabled);
  else if (state.mode === 'trade-buy') body = renderTradeBuyStep(currentStep.id, state, data, ocrEnabled, uiState);
  else if (state.mode === 'trade-sell') body = renderTradeSellStep(currentStep.id, state, data, ocrEnabled, uiState);
  else if (state.mode === 'appraisal') body = renderAppraisalStep(currentStep.id, state, data, ocrEnabled);

  const isRapid = state.layout === 'rapid';
  const isFirst = state.stepIndex === 0;
  const isLast = state.stepIndex === steps.length - 1;

  const navFooter = isRapid
    ? ''
    : `
      <div class="step-footer">
        <button type="button" class="btn ${isFirst ? 'btn-ghost' : ''}" data-nav="prev" ${isFirst ? 'disabled' : ''}>
          ← Previous
        </button>
        <span style="font-size:0.78rem; color:var(--ink-muted); font-family:var(--font-mono);">
          Step ${state.stepIndex + 1} of ${steps.length}
        </span>
        ${
          !isLast
            ? `<button type="button" class="btn btn-primary" data-nav="next">Continue →</button>`
            : `<span style="font-size:0.78rem; color:var(--accent);">Ready to dispatch ↑</span>`
        }
      </div>
    `;

  return `${body}${navFooter}`;
}

/**
 * Validates required fields for the current step (or entire form before submission).
 */
export function validateState(state, { fullSubmit = false } = {}) {
  const errors = [];
  const steps = getStepsForMode(state.mode);
  const stepId = steps[state.stepIndex]?.id;
  const checkStep = (id) => fullSubmit || state.layout === 'rapid' || stepId === id;

  const emailRx = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (state.mode === 'appraisal') {
    if (checkStep('client')) {
      if (!state.client.firstName.trim()) errors.push('First Name is required.');
      if (!state.client.lastName.trim()) errors.push('Last Name is required.');
      if (!emailRx.test(state.client.email.trim())) errors.push('A valid Email Address is required.');
      if (!state.client.mobile.trim()) errors.push('Mobile # (including country code) is required.');
      if (!state.client.address.trim()) errors.push('Full Address is required for appraisal records.');
    }
    if (checkStep('mandate')) {
      if (!state.appraisal.function) errors.push('Please select the Function of Appraisal.');
      if (state.appraisal.function === 'Other' && !state.appraisal.functionOther.trim()) {
        errors.push('Please specify the Function of Appraisal.');
      }
      if (!state.appraisal.purpose) errors.push('Please select the Purpose of Appraisal.');
      if (state.appraisal.purpose === 'Other' && !state.appraisal.purposeOther.trim()) {
        errors.push('Please specify the Purpose of Appraisal.');
      }
      if (!state.appraisal.desiredValue.trim()) errors.push('Please enter a Desired Value or note "Unsure — determine".');
      if (!state.appraisal.hasInsurance) errors.push('Please indicate whether you have an Insurance Company.');
      if (
        ['rayan_indepth_appraisal', 'both'].includes(state.appraisal.deliveryPreference) &&
        !state.appraisal.feeConfirmationAcknowledged
      ) {
        errors.push(
          'Please confirm that scope, turnaround, and any potential additional fees for In-Depth Appraisal are confirmed after desk review.'
        );
      }
    }
    if (checkStep('items')) {
      state.items.forEach((it, idx) => {
        const prefix = state.items.length > 1 ? `Piece #${idx + 1}: ` : '';
        if (!it.itemType) errors.push(`${prefix}Please select the Type of Item.`);
        if (it.itemType === 'Other' && !it.itemTypeOther.trim()) errors.push(`${prefix}Please specify the item type.`);
        if (!it.condition) errors.push(`${prefix}Please select the Condition of Item.`);
      });
    }
  } else if (state.mode === 'retail-buy') {
    if (checkStep('category') && !state.items[0].category) errors.push('Please select a category to begin.');
    if (checkStep('contact')) {
      if (!state.client.fullName.trim()) errors.push('Your Name is required.');
      if (!emailRx.test(state.client.email.trim())) errors.push('A valid Email Address is required.');
    }
  } else if (state.mode === 'retail-sell' || state.mode === 'estate') {
    if (checkStep('submission') && !state.commercial.submissionType) errors.push('Please select a submission scope.');
    if (checkStep('contact')) {
      if (!state.client.fullName.trim()) errors.push('Your Name is required.');
      if (!emailRx.test(state.client.email.trim())) errors.push('A valid Email Address is required.');
    }
  } else if (state.mode === 'trade-buy') {
    if (checkStep('request') && !state.commercial.requestType && !state.commercial.rapidPasteText.trim()) {
      errors.push('Please select a Trade Request Type.');
    }
    if (checkStep('dealer')) {
      if (!state.client.fullName.trim()) errors.push('Dealer Contact Name is required.');
      if (!state.client.company.trim()) errors.push('Company Name is required for trade inquiries.');
      if (!emailRx.test(state.client.email.trim())) errors.push('A valid Business Email is required.');
    }
  } else if (state.mode === 'trade-sell') {
    if (checkStep('offer') && !state.commercial.offerType && !state.commercial.rapidPasteText.trim()) {
      errors.push('Please select an Offer Type.');
    }
    if (checkStep('dealer')) {
      if (!state.client.fullName.trim()) errors.push('Dealer Contact Name is required.');
      if (!state.client.company.trim()) errors.push('Company Name is required for trade inquiries.');
      if (!emailRx.test(state.client.email.trim())) errors.push('A valid Business Email is required.');
    }
  }

  return errors;
}

export function addNewItemToState(state) {
  const next = createEmptyItem(state.items.length + 1);
  state.items.push(next);
  state.activeItemIndex = state.items.length - 1;
}
