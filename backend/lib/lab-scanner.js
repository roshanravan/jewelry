/**
 * Rayan Gems Inc. — Shared Lab Certificate Scanner Engine
 *
 * Implements:
 *   1. Remote Shared Knowledge fetching with short-TTL edge cache + bundled local fallback.
 *   2. Hardened JSON response extraction (handles string/object outputs, strips fences,
 *      slices first '{' to last '}').
 *   3. Hybrid digital-PDF embedded text + Vision diagram normalization:
 *      - Strips repeating GIA security microprint noise before extraction/LLM calls.
 *      - Parses GIA dotted leader lines ("GIA Report Number ........... 15881577")
 *        and standalone report dates ("November 26, 2025" -> "2025-11-26").
 *      - Accepts both canonical snake_case (lab_issuer, cert_number, shape_cut, ...)
 *        and camelCase (lab, reportNumber, cutShape, ...) AI response keys.
 *      - Sanitizes literal "null", "undefined", "n/a" placeholders (preserving "None"
 *        strictly for fluorescence and culet).
 *      - Preserves clarity verbatim (FL..I3) — NEVER shortens VVS1/VVS2 to VS1/VS2.
 *      - Preserves full shape strings ("Square Emerald Cut"), full girdle strings
 *        ("Thick - Very Thick (polished)"), and maps "none" culet to "None".
 *   4. Cloudflare Workers AI execution:
 *      - Primary: @cf/google/gemma-4-26b-a4b-it (max_completion_tokens >= 1024)
 *      - Fallback: @cf/meta/llama-3.2-11b-vision-instruct (max_tokens >= 1024) with
 *        automatic one-shot { prompt: 'agree' } retry on Cloudflare error 5016.
 *   5. Zero-field diagnostic warnings (never claims green success when populatedCount === 0).
 */

import BUNDLED_SCANNER_RULES from '../../frontend/shared-gem-brain/lab-scanner-rules.json' with { type: 'json' };
import CONCIERGE_MANIFEST from '../../concierge-brain/concierge_manifest.json' with { type: 'json' };

export const EXTRACTED_FIELD_KEYS = [
  'lab',
  'reportNumber',
  'reportDate',
  'stoneType',
  'caratWeight',
  'color',
  'clarity',
  'cutShape',
  'cutGrade',
  'measurements',
  'table_pct',
  'depth_pct',
  'polish',
  'symmetry',
  'fluorescence',
  'girdle',
  'culet',
  'origin',
  'treatment',
  'comments',
];

/** Maps each canonical camelCase key to all accepted snake_case / model alias keys */
const FIELD_ALIASES = {
  lab: ['lab', 'lab_issuer', 'laboratory', 'issuer'],
  reportNumber: ['reportNumber', 'cert_number', 'report_number', 'certificate_number', 'report_no'],
  reportDate: ['reportDate', 'report_date', 'date', 'issue_date'],
  stoneType: ['stoneType', 'stone_type', 'species', 'variety', 'identification', 'gemstone'],
  caratWeight: ['caratWeight', 'carat_weight', 'carat', 'weight'],
  color: ['color', 'color_grade', 'colour', 'fancy_color'],
  clarity: ['clarity', 'clarity_grade'],
  cutShape: ['cutShape', 'shape_cut', 'shape', 'shape_and_cutting_style', 'cut_shape'],
  cutGrade: ['cutGrade', 'cut_grade'],
  measurements: ['measurements', 'measurements_mm', 'dimensions', 'dimensions_mm'],
  table_pct: ['table_pct', 'tablePct', 'table', 'table_percent'],
  depth_pct: ['depth_pct', 'depthPct', 'depth', 'total_depth_pct', 'depth_percent'],
  polish: ['polish'],
  symmetry: ['symmetry'],
  fluorescence: ['fluorescence', 'fluor'],
  girdle: ['girdle'],
  culet: ['culet'],
  origin: ['origin', 'geographic_origin'],
  treatment: ['treatment', 'treatment_status', 'enhancement'],
  comments: ['comments', 'inscriptions', 'inscription', 'notes'],
};

const ALL_RECOGNIZED_KEYS = Array.from(new Set(Object.values(FIELD_ALIASES).flat()));

const CLARITY_VERBATIM_MAP = new Map([
  ['fl', 'FL'],
  ['flawless', 'FL'],
  ['if', 'IF'],
  ['internally flawless', 'IF'],
  ['vvs1', 'VVS1'],
  ['vvs 1', 'VVS1'],
  ['vvs-1', 'VVS1'],
  ['vvs2', 'VVS2'],
  ['vvs 2', 'VVS2'],
  ['vvs-2', 'VVS2'],
  ['vs1', 'VS1'],
  ['vs 1', 'VS1'],
  ['vs-1', 'VS1'],
  ['vs2', 'VS2'],
  ['vs 2', 'VS2'],
  ['vs-2', 'VS2'],
  ['si1', 'SI1'],
  ['si 1', 'SI1'],
  ['si-1', 'SI1'],
  ['si2', 'SI2'],
  ['si 2', 'SI2'],
  ['si-2', 'SI2'],
  ['i1', 'I1'],
  ['i 1', 'I1'],
  ['i2', 'I2'],
  ['i 2', 'I2'],
  ['i3', 'I3'],
  ['i 3', 'I3'],
]);

const MONTHS = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

let isolateRulesCache = { rules: null, expiresAt: 0, source: 'bundled' };

export function getBundledScannerRules() {
  return BUNDLED_SCANNER_RULES;
}

export function getConciergeManifest() {
  return CONCIERGE_MANIFEST;
}

/**
 * Strips literal "null", "undefined", "n/a", and empty placeholders.
 * Preserves "None" strictly when allowNone is true (fluorescence & culet).
 */
export function sanitizeOcrValue(val, { allowNone = false } = {}) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') return '';
  const s = String(val).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (['null', 'undefined', 'n/a', 'na', 'nil', 'unknown', 'not stated', 'not reported', '-', '—', '--'].includes(lower)) {
    return '';
  }
  if (!allowNone && lower === 'none') {
    return '';
  }
  return s;
}

/**
 * Strips repeating GIA / lab security microprint blocks (which can consume 2,000+ chars
 * at the top of digital GIA PDFs) so both deterministic regexes and Vision/LLM models
 * receive crisp, high-signal grading text.
 */
export function stripMicroprintNoise(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    const clean = line.trim();
    if (!clean) continue;
    // Drop microprint lines repeating "GEMOLOGICAL INSTITUTE OF AMERICA" 2+ times
    const giaRepeats = (clean.match(/GEMOLOGICAL\s+INSTITUTE\s+OF\s+AMERICA/gi) || []).length;
    if (giaRepeats >= 2) continue;
    kept.push(clean);
  }
  return kept.join('\n');
}

export function normalizeReportDate(rawDate) {
  const s = sanitizeOcrValue(rawDate);
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const named = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (named) {
    const mm = MONTHS[named[1].toLowerCase()];
    if (mm) return `${named[3]}-${mm}-${named[2].padStart(2, '0')}`;
  }
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) {
    return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  return s.slice(0, 40);
}

/**
 * Fetches shared lab-scanner-rules.json with short-TTL Cloudflare edge caching
 * (default 10 min) and falls back seamlessly to the bundled local copy.
 */
export async function loadSharedScannerRules(env = {}, { fetcher = globalThis.fetch, cache = null } = {}) {
  const ttlSec = Math.max(
    60,
    Number(env?.SHARED_BRAIN_TTL_SEC || CONCIERGE_MANIFEST?.shared_brain?.edge_cache_ttl_seconds || 600)
  );
  const now = Date.now();
  if (isolateRulesCache.rules && now < isolateRulesCache.expiresAt) {
    return { rules: isolateRulesCache.rules, source: isolateRulesCache.source };
  }

  const baseUrl = String(
    env?.SHARED_BRAIN_BASE_URL || CONCIERGE_MANIFEST?.shared_brain?.base_url || ''
  )
    .trim()
    .replace(/\/+$/, '');

  if (!baseUrl || typeof fetcher !== 'function') {
    return { rules: BUNDLED_SCANNER_RULES, source: 'bundled' };
  }

  const rulesUrl = `${baseUrl}/lab-scanner-rules.json`;
  const edgeCache = cache || (typeof caches !== 'undefined' ? caches.default : null);

  try {
    if (edgeCache && typeof Request !== 'undefined') {
      const cacheKey = new Request(rulesUrl, { method: 'GET' });
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        const cachedJson = await hit.json();
        if (cachedJson?.extraction_prompt && Array.isArray(cachedJson?.lab_issuers)) {
          isolateRulesCache = { rules: cachedJson, expiresAt: now + ttlSec * 1000, source: 'edge-cache' };
          return { rules: cachedJson, source: 'edge-cache' };
        }
      }
    }

    const res = await fetcher(rulesUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
    });
    if (res && res.ok) {
      const json = await res.json();
      if (json?.extraction_prompt && Array.isArray(json?.lab_issuers)) {
        isolateRulesCache = { rules: json, expiresAt: now + ttlSec * 1000, source: 'remote' };
        if (edgeCache && typeof Request !== 'undefined' && typeof Response !== 'undefined') {
          const cacheKey = new Request(rulesUrl, { method: 'GET' });
          const toStore = new Response(JSON.stringify(json), {
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': `public, max-age=${ttlSec}`,
            },
          });
          await edgeCache.put(cacheKey, toStore).catch(() => {});
        }
        return { rules: json, source: 'remote' };
      }
    }
  } catch {
    // Fall back cleanly to bundled local copy
  }

  isolateRulesCache = { rules: BUNDLED_SCANNER_RULES, expiresAt: now + 60_000, source: 'bundled-fallback' };
  return { rules: BUNDLED_SCANNER_RULES, source: 'bundled-fallback' };
}

export function resetRulesCacheForTests() {
  isolateRulesCache = { rules: null, expiresAt: 0, source: 'bundled' };
}

/**
 * Hardened model JSON parser:
 * - Accepts string OR pre-parsed object (including Workers AI { response },
 *   OpenAI { choices: [{ message: { content } }] }, or direct object).
 * - Strips markdown code fences (```json ... ```).
 * - Slices from the first '{' to the last '}' to survive preamble/trailing prose.
 */
export function parseModelJsonResponse(raw) {
  if (raw === null || raw === undefined) {
    return { ok: false, parsed: null, parseError: 'Empty model output', preview: '' };
  }

  let unwrapped = raw;
  if (typeof unwrapped === 'object' && unwrapped !== null) {
    if (typeof unwrapped.isLabCertificate === 'boolean' || (unwrapped.extracted && typeof unwrapped.extracted === 'object')) {
      return { ok: true, parsed: unwrapped, parseError: '', preview: '' };
    }
    if (unwrapped.response !== undefined && unwrapped.response !== null) {
      unwrapped = unwrapped.response;
    } else if (Array.isArray(unwrapped.choices) && unwrapped.choices[0]?.message?.content !== undefined) {
      unwrapped = unwrapped.choices[0].message.content;
    } else if (unwrapped.result?.response !== undefined) {
      unwrapped = unwrapped.result.response;
    }

    if (typeof unwrapped === 'object' && unwrapped !== null) {
      if (typeof unwrapped.isLabCertificate === 'boolean' || (unwrapped.extracted && typeof unwrapped.extracted === 'object')) {
        return { ok: true, parsed: unwrapped, parseError: '', preview: '' };
      }
      const hasAnyField = ALL_RECOGNIZED_KEYS.some((k) => unwrapped[k] !== undefined);
      if (hasAnyField) {
        return {
          ok: true,
          parsed: { isLabCertificate: true, refusalReason: '', extracted: unwrapped },
          parseError: '',
          preview: '',
        };
      }
    }
  }

  const text = String(unwrapped || '').trim();
  if (!text) {
    return { ok: false, parsed: null, parseError: 'Empty response text', preview: '' };
  }

  const preview = text.replace(/\s+/g, ' ').slice(0, 180);
  const fenceStripped = text
    .replace(/```(?:json)?\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  const firstBrace = fenceStripped.indexOf('{');
  const lastBrace = fenceStripped.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return { ok: false, parsed: null, parseError: 'No JSON object delimiters found in model output', preview };
  }

  const candidate = fenceStripped.slice(firstBrace, lastBrace + 1);
  try {
    const obj = JSON.parse(candidate);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { ok: false, parsed: null, parseError: 'Parsed JSON is not an object', preview };
    }
    if (typeof obj.isLabCertificate === 'boolean' || (obj.extracted && typeof obj.extracted === 'object')) {
      return { ok: true, parsed: obj, parseError: '', preview: '' };
    }
    const hasFlat = ALL_RECOGNIZED_KEYS.some((k) => obj[k] !== undefined);
    if (hasFlat) {
      return {
        ok: true,
        parsed: { isLabCertificate: true, refusalReason: '', extracted: obj },
        parseError: '',
        preview: '',
      };
    }
    return { ok: false, parsed: null, parseError: 'JSON object contained no recognized certificate keys', preview };
  } catch (err) {
    return {
      ok: false,
      parsed: null,
      parseError: `Malformed JSON from model (${err?.message || 'syntax error'})`,
      preview,
    };
  }
}

export function normalizeLabCode(rawLab, rules = BUNDLED_SCANNER_RULES) {
  const s = sanitizeOcrValue(rawLab);
  if (!s) return '';
  const lower = s.toLowerCase().replace(/ü/g, 'u');
  const issuers = Array.isArray(rules?.lab_issuers) ? rules.lab_issuers : BUNDLED_SCANNER_RULES.lab_issuers;
  for (const issuer of issuers) {
    const codeLower = String(issuer.code || '').toLowerCase();
    const aliases = (issuer.aliases || []).map((a) => String(a).toLowerCase().replace(/ü/g, 'u'));
    if (lower === codeLower || aliases.some((a) => lower === a || lower.includes(a))) {
      return issuer.code;
    }
  }
  return 'OTHER';
}

export function normalizeClarityVerbatim(rawClarity) {
  const s = sanitizeOcrValue(rawClarity);
  if (!s) return '';
  const key = s.toLowerCase().replace(/\s+/g, ' ');
  if (CLARITY_VERBATIM_MAP.has(key)) return CLARITY_VERBATIM_MAP.get(key);
  const m = s.match(/\b(VVS[12]|VS[12]|SI[12]|IF|FL|I[123])\b/i);
  if (m) return m[1].toUpperCase();
  return s.slice(0, 60);
}

export function normalizeCulet(rawCulet) {
  const s = sanitizeOcrValue(rawCulet, { allowNone: true });
  if (!s) return '';
  if (/^none(?:\s*\(pointed\))?$/i.test(s) || /^pointed$/i.test(s)) return 'None';
  return s.slice(0, 60);
}

export function normalizeFluorescence(rawFluor) {
  const s = sanitizeOcrValue(rawFluor, { allowNone: true });
  if (!s) return '';
  if (/^none$/i.test(s)) return 'None';
  return s.slice(0, 60);
}

export function normalizePercentage(rawPct) {
  const s = sanitizeOcrValue(rawPct);
  if (!s) return '';
  const m = s.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%?/);
  if (!m) return '';
  return `${m[1]}%`;
}

export function normalizeCaratWeight(rawCarat) {
  const s = sanitizeOcrValue(rawCarat);
  if (!s) return '';
  const m = s.match(/(\d+(?:\.\d{1,3})?)\s*(?:ct|cts|carat|carats)?\b/i);
  if (m) return `${m[1]} ct`;
  return s.slice(0, 60);
}

export function normalizeMeasurements(rawMeas) {
  const s = sanitizeOcrValue(rawMeas);
  if (!s) return '';
  const m = s.match(/(\d+(?:\.\d+)?)\s*[-x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:mm)?/i);
  if (m) return `${m[1]} × ${m[2]} × ${m[3]} mm`;
  return s.slice(0, 80);
}

/**
 * Deterministic extractor for embedded text extracted via pdfjs-dist page.getTextContent().
 * Handles GIA dotted leader lines ("GIA Report Number ........ 15881577"), standalone dates
 * ("November 26, 2025"), and repeating microprint noise while preserving verbatim strings.
 */
export function extractDeterministicFromText(embeddedText, rules = BUNDLED_SCANNER_RULES) {
  const text = stripMicroprintNoise(embeddedText);
  if (text.trim().length < 25) return {};

  // Separator pattern supporting colons, spaces, and GIA multi-dot leader lines (e.g. "........")
  const SEP = String.raw`[\s.:·…_-]*[\s.:·…]\s*`;
  const out = {};

  // Lab detection
  if (/\bGIA\b|Gemological Institute of America/i.test(text)) out.lab = 'GIA';
  else if (/\bGRS\b|GemResearch Swisslab/i.test(text)) out.lab = 'GRS';
  else if (/\bSSEF\b|Swiss Gemmological Institute/i.test(text)) out.lab = 'SSEF';
  else if (/\bAGL\b|American Gemological Laboratories/i.test(text)) out.lab = 'AGL';
  else if (/G[uü]belin/i.test(text)) out.lab = 'GUBELIN';
  else if (/Lotus\s+Gemology|\bLotus\b/i.test(text)) out.lab = 'LOTUS';
  else if (/\bIGI\b|International Gemological Institute/i.test(text)) out.lab = 'IGI';
  else if (/\bHRD\b|HRD Antwerp/i.test(text)) out.lab = 'HRD';

  // Report number (supports multi-dot GIA leader lines!)
  const repMatch = text.match(
    new RegExp(`(?:GIA\\s+)?Report\\s*(?:Number|No\\.?|#)${SEP}([A-Z0-9-]{5,20})`, 'i')
  );
  if (repMatch) out.reportNumber = repMatch[1].trim();

  // Report date (labeled OR GIA standalone "November 26, 2025" line)
  const dateMatch =
    text.match(
      new RegExp(
        `(?:Report\\s+Date|Date)${SEP}([A-Z][a-z]+\\s+\\d{1,2},?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{4})`,
        'i'
      )
    ) ||
    text.match(
      /(?:^|\n)\s*((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4})\s*(?:\n|$)/i
    );
  if (dateMatch) out.reportDate = normalizeReportDate(dateMatch[1]);

  // Stone type
  if (/Natural\s+Diamond|GIA\s+Natural\s+Diamond/i.test(text)) out.stoneType = 'Natural Diamond';
  else if (/Laboratory[- ]Grown\s+Diamond/i.test(text)) out.stoneType = 'Laboratory-Grown Diamond';
  else {
    const speciesMatch = text.match(new RegExp(`(?:Species|Identification|Variety)${SEP}([^\\n]{3,60})`, 'i'));
    if (speciesMatch) out.stoneType = speciesMatch[1].replace(/^\.+\s*/, '').trim();
  }

  // Shape and Cutting Style (keep full string, e.g. "Square Emerald Cut")
  const shapeMatch =
    text.match(new RegExp(`Shape\\s*(?:and|&)\\s*Cutting\\s*Style${SEP}([^\\n]{3,64})`, 'i')) ||
    text.match(new RegExp(`(?:^|\\n)\\s*Shape${SEP}([^\\n]{3,64})`, 'i'));
  if (shapeMatch) {
    out.cutShape = shapeMatch[1].replace(/^\.+\s*/, '').replace(/\s{2,}.*$/, '').trim();
  }

  // Measurements
  const measMatch = text.match(
    new RegExp(`Measurements${SEP}(\\d+(?:\\.\\d+)?\\s*[-x×]\\s*\\d+(?:\\.\\d+)?\\s*[x×]\\s*\\d+(?:\\.\\d+)?\\s*mm)`, 'i')
  );
  if (measMatch) out.measurements = normalizeMeasurements(measMatch[1]);

  // Carat Weight
  const ctMatch = text.match(
    new RegExp(`Carat\\s*Weight${SEP}(\\d+(?:\\.\\d{1,3})?\\s*(?:carat|carats|ct)?)`, 'i')
  );
  if (ctMatch) out.caratWeight = normalizeCaratWeight(ctMatch[1]);

  // Color Grade
  const colorMatch = text.match(
    new RegExp(`Color\\s*Grade${SEP}([A-Z](?:\\s*[-–]\\s*[A-Z])?|Fancy[^\\n]{2,40})`, 'i')
  );
  if (colorMatch) out.color = colorMatch[1].trim();

  // Clarity Grade — verbatim! Match VVS1/VVS2 BEFORE VS1/VS2
  const clarMatch = text.match(
    new RegExp(`Clarity\\s*Grade${SEP}(VVS[12]|VS[12]|SI[12]|IF|FL|I[123])\\b`, 'i')
  );
  if (clarMatch) out.clarity = normalizeClarityVerbatim(clarMatch[1]);

  // Cut Grade (Round Brilliants)
  const cutMatch = text.match(
    new RegExp(`Cut\\s*Grade${SEP}(Excellent|Very Good|Good|Fair|Poor)\\b`, 'i')
  );
  if (cutMatch) out.cutGrade = cutMatch[1].trim();

  // Proportions (Table & Depth if present in text)
  const tableMatch = text.match(new RegExp(`\\bTable${SEP}(\\d{2}(?:\\.\\d)?\\s*%)`, 'i'));
  if (tableMatch) out.table_pct = normalizePercentage(tableMatch[1]);

  const depthMatch = text.match(new RegExp(`\\b(?:Total\\s+)?Depth${SEP}(\\d{2}(?:\\.\\d)?\\s*%)`, 'i'));
  if (depthMatch) out.depth_pct = normalizePercentage(depthMatch[1]);

  // Polish, Symmetry, Fluorescence
  const polMatch = text.match(new RegExp(`\\bPolish${SEP}(Excellent|Very Good|Good|Fair|Poor)\\b`, 'i'));
  if (polMatch) out.polish = polMatch[1].trim();

  const symMatch = text.match(new RegExp(`\\bSymmetry${SEP}(Excellent|Very Good|Good|Fair|Poor)\\b`, 'i'));
  if (symMatch) out.symmetry = symMatch[1].trim();

  const flMatch = text.match(new RegExp(`\\bFluorescence${SEP}([^\\n]{3,40})`, 'i'));
  if (flMatch) out.fluorescence = normalizeFluorescence(flMatch[1].replace(/^\.+\s*/, '').replace(/\s{2,}.*$/, '').trim());

  // Girdle (preserve full string, e.g., "Thick - Very Thick (polished)")
  const girdleMatch = text.match(new RegExp(`\\bGirdle${SEP}([^\\n]{3,70})`, 'i'));
  if (girdleMatch) out.girdle = girdleMatch[1].replace(/^\.+\s*/, '').replace(/\s{2,}.*$/, '').trim();

  // Culet ("none" -> "None")
  const culetMatch = text.match(new RegExp(`\\bCulet${SEP}([^\\n]{3,40})`, 'i'));
  if (culetMatch) out.culet = normalizeCulet(culetMatch[1].replace(/^\.+\s*/, '').replace(/\s{2,}.*$/, '').trim());

  // Origin & Treatment
  const origMatch = text.match(new RegExp(`\\b(?:Geographic\\s+)?Origin${SEP}([^\\n]{3,50})`, 'i'));
  if (origMatch) out.origin = origMatch[1].replace(/^\.+\s*/, '').replace(/\s{2,}.*$/, '').trim();

  const trMatch = text.match(new RegExp(`\\b(?:Treatment|Enhancement)${SEP}([^\\n]{3,90})`, 'i'));
  if (trMatch) out.treatment = trMatch[1].replace(/^\.+\s*/, '').replace(/\s{2,}.*$/, '').trim();

  // Comments & Inscriptions
  const commMatch = text.match(new RegExp(`\\bComments${SEP}([^\\n]{4,180})`, 'i'));
  const inscMatch = text.match(/Inscription\(s\)\s*[:.]?\s*([^\n]{3,80})/i);
  const notesBits = [];
  if (inscMatch) notesBits.push(`Inscription(s): ${inscMatch[1].trim()}`);
  if (commMatch) notesBits.push(commMatch[1].trim());
  if (notesBits.length) out.comments = notesBits.join(' | ');

  if (out.lab) out.lab = normalizeLabCode(out.lab, rules);
  return out;
}

function readAiFieldAlias(aiEx, canonicalKey) {
  const aliases = FIELD_ALIASES[canonicalKey] || [canonicalKey];
  const allowNone = canonicalKey === 'fluorescence' || canonicalKey === 'culet';
  for (const alias of aliases) {
    const val = sanitizeOcrValue(aiEx[alias], { allowNone });
    if (val) return val;
  }
  return '';
}

/**
 * Merges and normalizes AI-extracted JSON + deterministic embedded-text fidelity safeguards.
 * Accepts both camelCase and canonical snake_case AI keys; sanitizes literal "null"/"undefined".
 * Never returns green success when populatedCount === 0.
 */
export function normalizeLabExtraction(parseResult, embeddedText = '', rules = BUNDLED_SCANNER_RULES) {
  const det = extractDeterministicFromText(embeddedText, rules);
  const detCount = Object.values(det).filter((v) => String(v || '').trim()).length;

  if (!parseResult?.ok && detCount === 0) {
    const empty = {};
    for (const k of EXTRACTED_FIELD_KEYS) empty[k] = '';
    return {
      isLabCertificate: true,
      refusalReason: '',
      status: 'warning',
      populatedCount: 0,
      diagnosticReason: parseResult?.parseError || 'No structured certificate fields could be parsed from the model response.',
      rawPreview: parseResult?.preview || '',
      extracted: empty,
      canonical: {},
    };
  }

  const aiObj = parseResult?.parsed || {};
  const explicitRefusal = parseResult?.ok && aiObj.isLabCertificate === false && detCount < 3;
  if (explicitRefusal) {
    const empty = {};
    for (const k of EXTRACTED_FIELD_KEYS) empty[k] = '';
    return {
      isLabCertificate: false,
      refusalReason: String(
        aiObj.refusalReason ||
          'This does not appear to be an official gemological laboratory certificate. Rayan Gems Inc. never visually grades or authenticates jewelry from photos—please attach it as a regular reference photo instead.'
      ).slice(0, 400),
      status: 'refused',
      populatedCount: 0,
      diagnosticReason: '',
      rawPreview: '',
      extracted: empty,
      canonical: {},
    };
  }

  const aiEx = aiObj.extracted && typeof aiObj.extracted === 'object' ? aiObj.extracted : {};
  const extracted = {};

  // Text-fidelity priority keys: embedded digital PDF text beats small vision model typos
  const textPriorityKeys = new Set([
    'lab',
    'reportNumber',
    'reportDate',
    'caratWeight',
    'color',
    'clarity',
    'cutShape',
    'cutGrade',
    'measurements',
    'girdle',
    'culet',
    'polish',
    'symmetry',
    'fluorescence',
  ]);

  for (const key of EXTRACTED_FIELD_KEYS) {
    const allowNone = key === 'fluorescence' || key === 'culet';
    const aiVal = readAiFieldAlias(aiEx, key);
    const detVal = sanitizeOcrValue(det[key], { allowNone });
    let val = textPriorityKeys.has(key) && detVal ? detVal : aiVal || detVal;

    if (key === 'lab' && val) val = normalizeLabCode(val, rules);
    else if (key === 'reportDate' && val) val = normalizeReportDate(val);
    else if (key === 'clarity' && val) val = normalizeClarityVerbatim(val);
    else if (key === 'culet' && val) val = normalizeCulet(val);
    else if (key === 'fluorescence' && val) val = normalizeFluorescence(val);
    else if (key === 'table_pct' && val) val = normalizePercentage(val);
    else if (key === 'depth_pct' && val) val = normalizePercentage(val);
    else if (key === 'caratWeight' && val) val = normalizeCaratWeight(val);
    else if (key === 'measurements' && val) val = normalizeMeasurements(val);

    extracted[key] = sanitizeOcrValue(val, { allowNone }).slice(0, 240);
  }

  const canonical = {
    lab_issuer: extracted.lab,
    cert_number: extracted.reportNumber,
    report_date: extracted.reportDate,
    species: extracted.stoneType,
    variety: extracted.stoneType,
    shape_cut: extracted.cutShape,
    carat_weight: extracted.caratWeight,
    measurements_mm: extracted.measurements,
    color_grade: extracted.color,
    clarity_grade: extracted.clarity,
    cut_grade: extracted.cutGrade,
    polish: extracted.polish,
    symmetry: extracted.symmetry,
    fluorescence: extracted.fluorescence,
    depth_pct: extracted.depth_pct,
    table_pct: extracted.table_pct,
    girdle: extracted.girdle,
    culet: extracted.culet,
    origin: extracted.origin,
    treatment_status: extracted.treatment,
    comments: extracted.comments,
  };

  const populatedCount = EXTRACTED_FIELD_KEYS.filter((k) => Boolean(extracted[k])).length;

  if (populatedCount === 0) {
    const rawKeys = Object.keys(aiEx || {}).slice(0, 12).join(', ');
    return {
      isLabCertificate: true,
      refusalReason: '',
      status: 'warning',
      populatedCount: 0,
      diagnosticReason:
        parseResult?.parseError ||
        `Scanner returned 0 readable certificate fields${rawKeys ? ` (raw keys: ${rawKeys})` : ''}. Try a sharper Page 1 scan or enter the report number manually.`,
      rawPreview: parseResult?.preview || '',
      extracted,
      canonical,
    };
  }

  return {
    isLabCertificate: true,
    refusalReason: '',
    status: 'ok',
    populatedCount,
    diagnosticReason: '',
    rawPreview: '',
    extracted,
    canonical,
  };
}

function isError5016(err) {
  const msg = String(err?.message || err || '');
  return /\b5016\b/.test(msg) || /license\s+agreement|prompt.*agree/i.test(msg);
}

/**
 * Executes Cloudflare Workers AI vision/text extraction:
 *   1) Primary: @cf/google/gemma-4-26b-a4b-it (explicit max_completion_tokens >= 1024)
 *   2) Fallback: @cf/meta/llama-3.2-11b-vision-instruct (explicit max_tokens >= 1024)
 *      with automatic one-shot { prompt: 'agree' } submission on Cloudflare error 5016.
 */
export async function runWorkersAiWithFallback({
  aiBinding,
  rules = BUNDLED_SCANNER_RULES,
  extractedText = '',
  imageBase64 = '',
  imageBytes = null,
  mimeType = 'image/jpeg',
}) {
  if (!aiBinding || typeof aiBinding.run !== 'function') {
    throw new Error('WORKERS_AI_UNBOUND');
  }

  const cfg = rules?.workers_ai_defaults || BUNDLED_SCANNER_RULES.workers_ai_defaults;
  const primaryModel = cfg.primary_model || '@cf/google/gemma-4-26b-a4b-it';
  const fallbackModel = cfg.fallback_model || '@cf/meta/llama-3.2-11b-vision-instruct';
  const maxCompTokens = Math.max(1024, Number(cfg.max_completion_tokens || 1280));
  const maxTokens = Math.max(1024, Number(cfg.max_tokens || 1280));
  const systemPrompt = String(rules?.extraction_prompt || BUNDLED_SCANNER_RULES.extraction_prompt);

  const cleanText = stripMicroprintNoise(extractedText);
  const hasText = cleanText.trim().length >= 40;
  const userInstruction = hasText
    ? `Embedded PDF certificate text (verbatim source of truth for strings/clarity):\n${cleanText.slice(0, 6000)}\n\nUse the attached Page 1 image to verify diagram-only values (GIA crown horizontal bar = table_pct, vertical table-to-culet line = depth_pct, girdle, culet) and confirm this is a lab certificate. Return ONLY strict JSON.`
    : 'Inspect the attached Page 1 certificate image. If it is an official gemological lab report, extract ONLY visibly printed fields into strict JSON. If it is a jewelry/gemstone photo, set isLabCertificate to false.';

  const gemmaUserContent = [{ type: 'text', text: userInstruction }];
  if (imageBase64 && mimeType && mimeType.startsWith('image/')) {
    gemmaUserContent.push({
      type: 'image_url',
      image_url: { url: `data:${mimeType};base64,${imageBase64}` },
    });
  }
  const gemmaMessages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: gemmaUserContent },
  ];

  let primaryErr = null;
  try {
    const raw = await aiBinding.run(primaryModel, {
      messages: gemmaMessages,
      max_completion_tokens: maxCompTokens,
      temperature: 0.05,
    });
    const parsed = parseModelJsonResponse(raw);
    if (parsed.ok) {
      return { model: primaryModel, provider: 'workers-ai', parseResult: parsed };
    }
    primaryErr = new Error(parsed.parseError || 'GEMMA_UNPARSED');
  } catch (err) {
    primaryErr = err;
  }

  const llamaInput = {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userInstruction },
    ],
    max_tokens: maxTokens,
    temperature: 0.05,
  };
  if (imageBytes && imageBytes.length > 0) {
    llamaInput.image = Array.from(imageBytes);
  } else if (imageBase64 && mimeType && mimeType.startsWith('image/')) {
    llamaInput.messages = gemmaMessages;
  }

  const runLlama = async () => aiBinding.run(fallbackModel, llamaInput);

  let llamaRaw;
  try {
    llamaRaw = await runLlama();
  } catch (llamaErr) {
    if (isError5016(llamaErr)) {
      await aiBinding.run(fallbackModel, cfg.llama_license_agree_payload || { prompt: 'agree' });
      llamaRaw = await runLlama();
    } else {
      const err = new Error(
        `Workers AI failed (primary=${primaryErr?.message || 'err'}; fallback=${llamaErr?.message || 'err'})`
      );
      err.code = 'WORKERS_AI_FAILED';
      throw err;
    }
  }

  const fallbackParsed = parseModelJsonResponse(llamaRaw);
  return { model: fallbackModel, provider: 'workers-ai', parseResult: fallbackParsed };
}
