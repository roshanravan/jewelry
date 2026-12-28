/**
 * Rayan Gems Inc. — Unified Mode-Aware Lab OCR Field Mapper
 *
 * Maps canonical shared-brain certificate fields (both snake_case and camelCase)
 * into the exact rendered form inputs & <select> options across ALL Concierge modes:
 *   - trade-sell, trade-buy (47th St Rapid Sheet & Guided)
 *   - retail-sell, estate
 *   - appraisal
 *   - retail-buy
 *
 * Guarantees:
 *   1. Sanitizes literal "null", "undefined", "n/a" strings (preserving "None" ONLY
 *      for fluorescence and culet).
 *   2. Matches <select> option values case-insensitively with smart aliases
 *      (e.g., "Square Emerald Cut" -> "ASS / SQEM" on trade modes while appending
 *      verbatim shape to Notes).
 *   3. Counts ONLY non-empty values that actually wrote into visible rendered fields
 *      for the active mode (`appliedFieldCount`) so the CERTIFICATE_STATED banner
 *      NEVER renders on 0-field results.
 */

const VALID_LAB_CODES = new Set(['GIA', 'AGL', 'GRS', 'SSEF', 'GUBELIN', 'LOTUS', 'CDC', 'HRD', 'IGI', 'OTHER']);

const MONTH_NUM = {
  january: '01', february: '02', march: '03', april: '04',
  may: '05', june: '06', july: '07', august: '08',
  september: '09', october: '10', november: '11', december: '12',
};

export function sanitizeFieldValue(val, { allowNone = false } = {}) {
  if (val === null || val === undefined || typeof val === 'object') return '';
  const s = String(val).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (['null', 'undefined', 'n/a', 'na', 'nil', 'unknown', 'not stated', 'not reported', '-', '—', '--'].includes(lower)) {
    return '';
  }
  if (!allowNone && lower === 'none') return '';
  return s;
}

function pick(obj, keys, { allowNone = false } = {}) {
  if (!obj || typeof obj !== 'object') return '';
  for (const k of keys) {
    const v = sanitizeFieldValue(obj[k], { allowNone });
    if (v) return v;
  }
  return '';
}

function normalizeDateIso(raw) {
  const s = sanitizeFieldValue(raw);
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const named = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (named && MONTH_NUM[named[1].toLowerCase()]) {
    return `${named[3]}-${MONTH_NUM[named[1].toLowerCase()]}-${named[2].padStart(2, '0')}`;
  }
  return s;
}

/**
 * Resolves a lab issuer string to an exact dropdown <option> code.
 * If the issuer is non-empty and not in the known registry, selects 'OTHER'
 * ("Other / Unlisted Lab") and returns `unlistedName` verbatim so it is
 * preserved in Item Notes / Digital Case Dossier rather than silently discarded.
 */
export function normalizeLabSelectValue(rawLab) {
  const s = sanitizeFieldValue(rawLab);
  if (!s) return { code: '', unlistedName: '' };
  const u = s.toUpperCase().replace(/Ü/g, 'U');
  if (u === 'GIA' || u.includes('GEMOLOGICAL INSTITUTE')) return { code: 'GIA', unlistedName: '' };
  if (u === 'GRS' || u.includes('GEMRESEARCH')) return { code: 'GRS', unlistedName: '' };
  if (u === 'SSEF' || u.includes('SWISS GEMMOLOGICAL')) return { code: 'SSEF', unlistedName: '' };
  if (u === 'AGL' || u.includes('AMERICAN GEMOLOGICAL')) return { code: 'AGL', unlistedName: '' };
  if (u === 'GUBELIN' || u.includes('GUBELIN')) return { code: 'GUBELIN', unlistedName: '' };
  if (u === 'LOTUS' || u.includes('LOTUS GEMOLOGY')) return { code: 'LOTUS', unlistedName: '' };
  if (
    u === 'CDC' ||
    u.includes('DUNAIGRE') ||
    u.includes('CDC GEM LAB') ||
    u.includes('CDGEMTESTINGLAB')
  ) {
    return { code: 'CDC', unlistedName: '' };
  }
  if (u === 'HRD' || u.includes('HRD ANTWERP')) return { code: 'HRD', unlistedName: '' };
  if (u === 'IGI' || u.includes('INTERNATIONAL GEMOLOGICAL')) return { code: 'IGI', unlistedName: '' };
  if (u === 'OTHER' || u.startsWith('OTHER / UNLISTED')) return { code: 'OTHER', unlistedName: '' };
  if (VALID_LAB_CODES.has(u)) return { code: u, unlistedName: '' };
  return { code: 'OTHER', unlistedName: s };
}

function matchCategoryOption(stoneType, color, isTrade) {
  const s = `${stoneType} ${color}`.toLowerCase();
  if (!s.trim()) return '';
  if (s.includes('diamond')) {
    if (s.includes('fancy')) return 'Fancy Color Diamond';
    return 'Natural Diamond';
  }
  if (s.includes('pearl')) {
    return isTrade ? 'Natural / Cultured Pearls' : 'Pearls';
  }
  if (s.includes('watch') || s.includes('timepiece')) {
    return 'Timepieces / Watches';
  }
  return 'Colored Gemstone';
}

function matchShapeOption(rawShape, data, isTrade) {
  const s = sanitizeFieldValue(rawShape);
  if (!s) return { optionValue: '', generalized: false };

  const shapes = data?.gemstones?.diamond?.shapes || [];
  const lower = s.toLowerCase();

  // 1. Exact match on trade_label or retail_label
  for (const sh of shapes) {
    const val = isTrade ? sh.trade_label : sh.retail_label;
    if (lower === sh.trade_label.toLowerCase() || lower === sh.retail_label.toLowerCase()) {
      return { optionValue: val, generalized: false };
    }
  }

  // 2. Smart alias matching (preserving exact shape string in notes when generalized)
  const aliasRules = [
    { rx: /square\s+emerald|asscher/i, id: 'asscher' },
    { rx: /\bemerald\b/i, id: 'emerald' },
    { rx: /round\s+brilliant|\bround\b|\brbc\b/i, id: 'round' },
    { rx: /\boval\b/i, id: 'oval' },
    { rx: /\bcushion\b/i, id: 'cushion' },
    { rx: /\bradiant\b|cut-cornered\s+rectangular/i, id: 'radiant' },
    { rx: /\bpear\b/i, id: 'pear' },
    { rx: /\bprincess\b|square\s+modified/i, id: 'princess' },
    { rx: /\bmarquise\b/i, id: 'marquise' },
    { rx: /\bheart\b/i, id: 'heart' },
    { rx: /old\s+european|\boec\b/i, id: 'old_european' },
    { rx: /old\s+mine|\bomc\b/i, id: 'old_mine' },
    { rx: /rose|baguette|french/i, id: 'rose_step' },
  ];

  for (const rule of aliasRules) {
    if (rule.rx.test(lower)) {
      const found = shapes.find((sh) => sh.id === rule.id);
      if (found) {
        const val = isTrade ? found.trade_label : found.retail_label;
        return { optionValue: val, generalized: val.toLowerCase() !== lower };
      }
    }
  }

  return { optionValue: '', generalized: true };
}

function matchGemstoneOption(stoneType, data, isTrade) {
  const s = sanitizeFieldValue(stoneType);
  if (!s || /diamond/i.test(s)) return '';
  const needle = s.toLowerCase();
  const gems = data?.gemstones?.gemstones || [];
  const found = gems.find((g) => {
    const baseRetail = g.retail_label.split('(')[0].trim().toLowerCase();
    const baseTrade = g.trade_label.split('(')[0].trim().toLowerCase();
    return (
      needle.includes(baseRetail) ||
      baseRetail.includes(needle) ||
      needle.includes(baseTrade) ||
      (g.species && needle.includes(g.species.toLowerCase()))
    );
  });
  if (found) return isTrade ? found.trade_label : found.retail_label;
  return 'Other';
}

function mapTreatmentOption(rawTreatment, stoneType) {
  const tr = sanitizeFieldValue(rawTreatment).toLowerCase();
  const st = sanitizeFieldValue(stoneType).toLowerCase();
  if (!tr) {
    if (st.includes('laboratory-grown') || st.includes('lab-grown')) return 'lab_grown';
    return '';
  }
  if (tr.includes('lab-grown') || tr.includes('laboratory-grown') || tr.includes('cvd')) return 'lab_grown';
  if (tr.includes('hpht') || tr.includes('laser') || tr.includes('clarity enhanced')) return 'hpht_clarity';
  if (tr.includes('no indications of heating') || tr.includes('unheated') || tr.includes('no heat')) return 'unheated';
  if (tr.includes('no clarity') || tr.includes('no oil')) return 'no_oil';
  if (tr.includes('insignificant') || tr.includes('minor')) return 'minor_oil';
  if (tr.includes('moderate')) return 'moderate_oil';
  if (tr.includes('resin') || tr.includes('polymer') || tr.includes('opticon')) return 'resin_polymer';
  if (tr.includes('flux') || tr.includes('glass') || tr.includes('diffusion')) return 'flux_glass_diff';
  if (tr.includes('heat')) return 'standard_heat';
  return '';
}

function appendUniqueNote(existingNotes, newLine) {
  const cleanLine = sanitizeFieldValue(newLine);
  if (!cleanLine) return existingNotes || '';
  const current = String(existingNotes || '').trim();
  if (current.includes(cleanLine)) return current;
  return current ? `${current}\n${cleanLine}` : cleanLine;
}

/**
 * Applies normalized or raw OCR certificate fields to `item` in a mode-aware way.
 * Returns { appliedFieldCount, appliedFields, verbatimNotes }.
 * `appliedFieldCount` counts ONLY visible rendered form fields on the active mode
 * that actually received a non-empty value.
 */
export function applyLabOcrToItem(item, rawExtracted, { mode = 'appraisal', data = {} } = {}) {
  const src = rawExtracted && typeof rawExtracted === 'object' ? rawExtracted : {};
  const isTrade = mode === 'trade-buy' || mode === 'trade-sell';
  const isTradeSell = mode === 'trade-sell';
  const isAppraisal = mode === 'appraisal';
  const isRetailSell = mode === 'retail-sell' || mode === 'estate';

  // Read canonical snake_case OR camelCase aliases cleanly with null sanitization
  const labResolved = normalizeLabSelectValue(pick(src, ['lab', 'lab_issuer', 'laboratory']));
  const lab = labResolved.code;
  const unlistedLabName = labResolved.unlistedName;
  const reportNumber = pick(src, ['reportNumber', 'cert_number', 'report_number', 'certificate_number']);
  const reportDate = normalizeDateIso(pick(src, ['reportDate', 'report_date', 'date']));
  const stoneType = pick(src, ['stoneType', 'stone_type', 'species', 'variety', 'identification']);
  const caratWeight = pick(src, ['caratWeight', 'carat_weight', 'carat']);
  const color = pick(src, ['color', 'color_grade', 'colour']);
  const clarity = pick(src, ['clarity', 'clarity_grade']);
  const cutShape = pick(src, ['cutShape', 'shape_cut', 'shape']);
  const cutGrade = pick(src, ['cutGrade', 'cut_grade']);
  const measurements = pick(src, ['measurements', 'measurements_mm', 'dimensions']);
  const tablePct = pick(src, ['table_pct', 'tablePct', 'table']);
  const depthPct = pick(src, ['depth_pct', 'depthPct', 'depth']);
  const polish = pick(src, ['polish']);
  const symmetry = pick(src, ['symmetry']);
  const fluorescence = pick(src, ['fluorescence', 'fluor'], { allowNone: true });
  const girdle = pick(src, ['girdle']);
  const culet = pick(src, ['culet'], { allowNone: true });
  const origin = pick(src, ['origin', 'geographic_origin']);
  const treatment = pick(src, ['treatment', 'treatment_status', 'enhancement']);
  const comments = pick(src, ['comments', 'inscriptions']);

  const appliedFields = [];
  const record = (fieldName, value) => {
    if (value && String(value).trim()) {
      appliedFields.push(fieldName);
    }
  };

  // 1. Gemological Laboratory & Report Number (visible on ALL Lab OCR modes)
  if (lab) {
    item.laboratory = lab;
    record('laboratory', lab);
  }
  if (reportNumber) {
    item.reportNumber = reportNumber;
    record('reportNumber', reportNumber);
  }

  // 2. Category (visible on trade-buy, trade-sell, retail-sell, estate, retail-buy)
  const matchedCat = matchCategoryOption(stoneType, color, isTrade);
  if (matchedCat) {
    item.category = matchedCat;
    if (!isAppraisal) record('category', matchedCat);
  }

  // 3. Species / Variety (colored gemstones — visible on trade, retail-sell, estate, appraisal)
  const matchedGem = matchGemstoneOption(stoneType, data, isTrade);
  if (matchedGem) {
    item.speciesOrVariety = matchedGem;
    if (matchedGem === 'Other' && stoneType) item.speciesOther = stoneType;
    record('speciesOrVariety', matchedGem);
  }

  // 4. Shape / Cut (select on trade-buy/trade-sell/retail-buy; metadata otherwise)
  let shapeGeneralized = false;
  if (cutShape) {
    const matchedShape = matchShapeOption(cutShape, data, isTrade);
    if (matchedShape.optionValue) {
      item.shapeOrCut = matchedShape.optionValue;
      shapeGeneralized = matchedShape.generalized;
      if (isTrade || mode === 'retail-buy') record('shapeOrCut', matchedShape.optionValue);
    } else {
      shapeGeneralized = true;
    }
  }

  // 5. Weight / Carat (trade-sell renders pieceCountOrGrossWeight; all others render caratOrDimensions)
  if (caratWeight) {
    item.caratOrDimensions = caratWeight;
    if (isTradeSell) {
      const weightLabel = /single|pcs|piece|parcel/i.test(caratWeight) ? caratWeight : `${caratWeight} single`;
      item.pieceCountOrGrossWeight = weightLabel;
      record('pieceCountOrGrossWeight', weightLabel);
    } else {
      record('caratOrDimensions', caratWeight);
    }
  }

  // 6. Color (visible input on trade-buy/trade-sell & retail-buy)
  if (color) {
    item.color = color;
    if (isTrade || mode === 'retail-buy') record('color', color);
  }

  // 7. Clarity / Cut / Fluor (trade modes render a single combined input bound to item.clarity)
  if (cutGrade) item.cutGrade = cutGrade;
  if (fluorescence) item.fluorescence = fluorescence;

  if (isTrade) {
    const clarityParts = [];
    if (clarity) clarityParts.push(clarity);
    if (cutGrade) clarityParts.push(`Cut: ${cutGrade}`);
    if (polish) clarityParts.push(`Polish: ${polish}`);
    if (symmetry) clarityParts.push(`Sym: ${symmetry}`);
    if (fluorescence) clarityParts.push(`Fluor: ${fluorescence}`);
    const combinedClarity = clarityParts.join(' · ');
    if (combinedClarity) {
      item.clarity = combinedClarity;
      record('clarity', combinedClarity);
    }
  } else if (clarity) {
    item.clarity = clarity;
    if (mode === 'retail-buy') record('clarity', clarity);
  }

  // 8. Treatment / Disclosure Status (visible on trade-buy, trade-sell, retail-sell, estate)
  const mappedTreatment = mapTreatmentOption(treatment, stoneType);
  if (mappedTreatment) {
    item.treatmentStatus = mappedTreatment;
    if (isTrade || isRetailSell || mode === 'retail-buy') record('treatmentStatus', mappedTreatment);
  }

  // 9. Origin (visible on trade-buy, trade-sell, retail-buy)
  if (origin) {
    item.originPreferenceOrClaim = origin;
    if (isTrade || mode === 'retail-buy') record('originPreferenceOrClaim', origin);
  }

  // 10. Certificate-Stated Proportions & Metadata fields (rendered in renderLabFields)
  if (reportDate) {
    item.reportDate = reportDate;
    record('reportDate', reportDate);
  }
  if (measurements) {
    item.ocrMeasurements = measurements;
    record('ocrMeasurements', measurements);
  }
  if (tablePct) {
    item.ocrTablePct = tablePct;
    record('ocrTablePct', tablePct);
  }
  if (depthPct) {
    item.ocrDepthPct = depthPct;
    record('ocrDepthPct', depthPct);
  }
  if (polish) {
    item.ocrPolish = polish;
    record('ocrPolish', polish);
  }
  if (symmetry) {
    item.ocrSymmetry = symmetry;
    record('ocrSymmetry', symmetry);
  }
  if (girdle) {
    item.ocrGirdle = girdle;
    record('ocrGirdle', girdle);
  }
  if (culet) {
    item.ocrCulet = culet;
    record('ocrCulet', culet);
  }
  if (comments) {
    item.ocrComments = comments;
    record('ocrComments', comments);
  }
  if (treatment && !String(item.ocrComments || '').toLowerCase().includes(treatment.toLowerCase())) {
    item.ocrComments = item.ocrComments
      ? `${item.ocrComments} | Treatment: ${treatment}`
      : `Treatment: ${treatment}`;
  }

  // 11. Verbatim Trade / Item Notes summary (visible textarea on trade-buy, trade-sell, retail-sell, estate, appraisal)
  // Always include generalized Shape, Girdle, and Culet whenever returned by the scanner,
  // while avoiding duplicate Measurements / Table / Depth / Report Date / Inscription(s)
  // lines that already render in their dedicated certificate-stated fields & Dossier rows.
  const noteParts = [];
  if (unlistedLabName) noteParts.push(`Lab (Unlisted): ${unlistedLabName}`);
  if (shapeGeneralized && cutShape) noteParts.push(`Shape: ${cutShape}`);
  if (girdle) noteParts.push(`Girdle: ${girdle}`);
  if (culet) noteParts.push(`Culet: ${culet}`);
  if (!isTrade) {
    if (color) noteParts.push(`Color: ${color}`);
    if (clarity) noteParts.push(`Clarity: ${clarity}`);
    if (polish) noteParts.push(`Polish: ${polish}`);
    if (symmetry) noteParts.push(`Symmetry: ${symmetry}`);
    if (fluorescence) noteParts.push(`Fluorescence: ${fluorescence}`);
  }
  if (comments && !/^inscription\(s\)\s*:/i.test(comments) && !item.ocrComments) {
    noteParts.push(comments);
  }

  const verbatimSummary = noteParts.join(' | ');
  if (verbatimSummary) {
    item.notes = appendUniqueNote(item.notes, verbatimSummary);
    record('notes', verbatimSummary);
  }

  if (isAppraisal && appliedFields.length > 0) {
    item.includeGemLabDetails = true;
  }

  return {
    appliedFieldCount: appliedFields.length,
    appliedFields,
    verbatimNotes: verbatimSummary,
  };
}
