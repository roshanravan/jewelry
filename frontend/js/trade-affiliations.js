/**
 * Rayan Gems Inc. — Trade Affiliations & Jewelry/Gemology Trade Organizations Registry
 *
 * Includes existing dealer platforms (JBT, RapNet, Polygon, Independent / Private Dealer)
 * plus all 16 core jewelry & gemology trade organizations (DDC & WFDB deduplicated;
 * phone numbers intentionally omitted), with case-insensitive / whitespace-normalized
 * deduplication and inline manual custom entries (`source: 'manual'`).
 */

export const SEEDED_TRADE_AFFILIATIONS = [
  // Existing trade platforms & dealer designations
  {
    id: 'jbt',
    name: 'Jewelers Board of Trade',
    acronym: 'JBT',
    label: 'JBT',
    group: 'Trade Platforms & Networks',
    source: 'seed',
  },
  {
    id: 'rapnet',
    name: 'RapNet',
    acronym: '',
    label: 'RapNet',
    group: 'Trade Platforms & Networks',
    source: 'seed',
  },
  {
    id: 'polygon',
    name: 'Polygon',
    acronym: '',
    label: 'Polygon',
    group: 'Trade Platforms & Networks',
    source: 'seed',
  },
  {
    id: 'independent',
    name: 'Independent / Private Dealer',
    acronym: '',
    label: 'Independent / Private Dealer',
    group: 'Trade Platforms & Networks',
    source: 'seed',
  },

  // 16 Pre-Seeded Jewelry & Gemology Trade Organizations (DDC & WFDB deduplicated, no phone numbers)
  {
    id: 'org_ja',
    name: 'Jewelers of America',
    acronym: 'JA',
    label: 'Jewelers of America (JA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_ags',
    name: 'American Gem Society',
    acronym: 'AGS',
    label: 'American Gem Society (AGS)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_gia',
    name: 'Gemological Institute of America',
    acronym: 'GIA',
    label: 'Gemological Institute of America (GIA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_jvc',
    name: 'Jewelers Vigilance Committee',
    acronym: 'JVC',
    label: 'Jewelers Vigilance Committee (JVC)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_ddc',
    name: 'Diamond Dealers Club',
    acronym: 'DDC',
    label: 'Diamond Dealers Club (DDC)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_wja',
    name: "Women's Jewelry Association",
    acronym: 'WJA',
    label: "Women's Jewelry Association (WJA)",
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_naja',
    name: 'National Association of Jewelry Appraisers',
    acronym: 'NAJA',
    label: 'National Association of Jewelry Appraisers (NAJA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_mjsa',
    name: 'Manufacturing Jewelers & Suppliers of America',
    acronym: 'MJSA',
    label: 'Manufacturing Jewelers & Suppliers of America (MJSA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_igi',
    name: 'International Gemological Institute',
    acronym: 'IGI',
    label: 'International Gemological Institute (IGI)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_dca',
    name: 'Diamond Council of America',
    acronym: 'DCA',
    label: 'Diamond Council of America (DCA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_wfdb',
    name: 'The World Federation of Diamond Bourses',
    acronym: 'WFDB',
    label: 'The World Federation of Diamond Bourses (WFDB)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_agta',
    name: 'American Gem Trade Association',
    acronym: 'AGTA',
    label: 'American Gem Trade Association (AGTA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_cpaa',
    name: 'Cultured Pearl Association of America',
    acronym: 'CPAA',
    label: 'Cultured Pearl Association of America (CPAA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_rjc',
    name: 'Responsible Jewellery Council',
    acronym: 'RJC',
    label: 'Responsible Jewellery Council (RJC)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_ncdia',
    name: 'Natural Color Diamond Association',
    acronym: 'NCDIA',
    label: 'Natural Color Diamond Association (NCDIA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
  {
    id: 'org_dmia',
    name: 'The Diamond Manufacturers & Importers Association of America',
    acronym: 'DMIA',
    label: 'The Diamond Manufacturers & Importers Association of America (DMIA)',
    group: 'Jewelry & Gemology Trade Organizations',
    source: 'seed',
  },
];

/**
 * Canonical normalization for affiliation deduplication:
 * lowercase, trimmed, collapsed whitespace, strips diacritics, normalizes `&` -> `and`,
 * removes apostrophes/punctuation, and strips trailing parenthesized acronyms like `(DDC)`.
 */
export function normalizeAffiliationKey(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s*\([A-Za-z0-9.\-]{2,12}\)\s*$/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^A-Za-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const SEEDED_BY_ID = new Map();
const SEEDED_LOOKUP = new Map();

for (const entry of SEEDED_TRADE_AFFILIATIONS) {
  SEEDED_BY_ID.set(entry.id, entry);
  SEEDED_LOOKUP.set(normalizeAffiliationKey(entry.name), entry);
  SEEDED_LOOKUP.set(normalizeAffiliationKey(entry.label), entry);
  if (entry.acronym) {
    SEEDED_LOOKUP.set(entry.acronym.toLowerCase(), entry);
  }
}

export function matchSeededAffiliation(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (SEEDED_BY_ID.has(s)) return SEEDED_BY_ID.get(s);
  const directLower = s.toLowerCase();
  if (SEEDED_LOOKUP.has(directLower)) return SEEDED_LOOKUP.get(directLower);
  const norm = normalizeAffiliationKey(s);
  if (norm && SEEDED_LOOKUP.has(norm)) return SEEDED_LOOKUP.get(norm);
  return null;
}

function toEntry(rawItem) {
  if (!rawItem) return null;
  if (typeof rawItem === 'object') {
    const rawLabel = String(rawItem.label || rawItem.name || '').replace(/\s+/g, ' ').trim();
    const matched = matchSeededAffiliation(rawItem.id) || matchSeededAffiliation(rawLabel);
    if (matched) {
      return { id: matched.id, label: matched.label, source: 'seed' };
    }
    if (!rawLabel) return null;
    const norm = normalizeAffiliationKey(rawLabel);
    if (!norm) return null;
    return {
      id: rawItem.id || `manual_${norm.replace(/\s+/g, '_')}`,
      label: rawLabel.slice(0, 120),
      source: 'manual',
    };
  }

  const cleaned = String(rawItem).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.toLowerCase() === 'other') return null;
  const matched = matchSeededAffiliation(cleaned);
  if (matched) {
    return { id: matched.id, label: matched.label, source: 'seed' };
  }
  const norm = normalizeAffiliationKey(cleaned);
  if (!norm) return null;
  return {
    id: `manual_${norm.replace(/\s+/g, '_')}`,
    label: cleaned.slice(0, 120),
    source: 'manual',
  };
}

/**
 * Normalizes and deduplicates any combination of structured affiliation arrays and/or
 * a legacy single string (including comma-separated strings) into canonical entries.
 */
export function normalizeTradeAffiliationsList(rawList, legacyString = '') {
  const candidates = [];
  if (Array.isArray(rawList)) {
    candidates.push(...rawList);
  }
  if (typeof legacyString === 'string' && legacyString.trim()) {
    // Support legacy single string OR comma-separated values
    const parts = legacyString.split(',').map((s) => s.trim()).filter(Boolean);
    candidates.push(...parts);
  }

  const out = [];
  const seenKeys = new Set();
  for (const item of candidates) {
    const entry = toEntry(item);
    if (!entry) continue;
    const key = entry.source === 'seed' ? entry.id : normalizeAffiliationKey(entry.label);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    out.push(entry);
  }
  return out;
}

export function isAffiliationSelected(list, idOrLabel) {
  const normalized = normalizeTradeAffiliationsList(list);
  const target = toEntry(idOrLabel);
  if (!target) return false;
  const targetKey = target.source === 'seed' ? target.id : normalizeAffiliationKey(target.label);
  return normalized.some((e) => {
    const key = e.source === 'seed' ? e.id : normalizeAffiliationKey(e.label);
    return key === targetKey;
  });
}

export function toggleTradeAffiliation(currentList, idOrLabel) {
  const normalized = normalizeTradeAffiliationsList(currentList);
  const target = toEntry(idOrLabel);
  if (!target) return normalized;
  const targetKey = target.source === 'seed' ? target.id : normalizeAffiliationKey(target.label);

  const existsIdx = normalized.findIndex((e) => {
    const key = e.source === 'seed' ? e.id : normalizeAffiliationKey(e.label);
    return key === targetKey;
  });

  if (existsIdx >= 0) {
    return normalized.filter((_, i) => i !== existsIdx);
  }
  return [...normalized, target];
}

export function addCustomTradeAffiliation(currentList, rawInput) {
  const normalized = normalizeTradeAffiliationsList(currentList);
  const cleaned = String(rawInput ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return { added: false, reason: 'empty', list: normalized, entry: null };
  }

  const entry = toEntry(cleaned);
  if (!entry) {
    return { added: false, reason: 'invalid', list: normalized, entry: null };
  }

  const targetKey = entry.source === 'seed' ? entry.id : normalizeAffiliationKey(entry.label);
  const existing = normalized.find((e) => {
    const key = e.source === 'seed' ? e.id : normalizeAffiliationKey(e.label);
    return key === targetKey;
  });
  if (existing) {
    return { added: false, reason: 'duplicate', list: normalized, entry: existing };
  }

  return {
    added: true,
    reason: entry.source === 'seed' ? 'matched_seed' : 'added_manual',
    list: [...normalized, entry],
    entry,
  };
}

export function removeTradeAffiliation(currentList, idOrIndex) {
  const normalized = normalizeTradeAffiliationsList(currentList);
  if (typeof idOrIndex === 'number') {
    return normalized.filter((_, i) => i !== idOrIndex);
  }
  const keyStr = String(idOrIndex ?? '');
  return normalized.filter((e) => e.id !== keyStr && e.label !== keyStr);
}

export function filterSeededAffiliations(query = '') {
  const q = String(query ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!q) return SEEDED_TRADE_AFFILIATIONS;
  const normQ = normalizeAffiliationKey(q);
  return SEEDED_TRADE_AFFILIATIONS.filter((opt) => {
    const hay = `${opt.name} ${opt.acronym} ${opt.label} ${opt.group}`.toLowerCase();
    return hay.includes(q) || (normQ && normalizeAffiliationKey(opt.name).includes(normQ));
  });
}

export function extractTradeAffiliationLabels(list, legacyString = '') {
  return normalizeTradeAffiliationsList(list, legacyString).map((e) => e.label);
}

export function formatTradeAffiliationsString(list, legacyString = '') {
  return extractTradeAffiliationLabels(list, legacyString).join(', ');
}
