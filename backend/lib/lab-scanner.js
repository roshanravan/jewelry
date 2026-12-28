/**
 * Rayan Gems Inc. — Shared Lab Certificate Scanner Engine
 *
 * Implements:
 *   1. Remote Shared Knowledge fetching with short-TTL edge cache + bundled local fallback.
 *   2. Hardened JSON response extraction (handles string/object outputs, strips fences,
 *      slices first '{' to last '}').
 *   3. Hybrid digital-PDF embedded text + Vision diagram normalization:
 *      - Preserves clarity verbatim (FL, IF, VVS1, VVS2, VS1, VS2, SI1, SI2, I1, I2, I3)
 *        — NEVER shortens VVS1/VVS2 to VS1/VS2.
 *      - Distinguishes GIA proportion diagram values (top horizontal crown bar = table_pct,
 *        vertical table-to-culet line = depth_pct).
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

let isolateRulesCache = { rules: null, expiresAt: 0, source: 'bundled' };

export function getBundledScannerRules() {
  return BUNDLED_SCANNER_RULES;
}

export function getConciergeManifest() {
  return CONCIERGE_MANIFEST;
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

  // Unwrap nested Workers AI / OpenAI envelope shapes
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
      // Some models return flat extracted keys directly as a pre-parsed object
      const hasAnyField = EXTRACTED_FIELD_KEYS.some((k) => unwrapped[k] !== undefined);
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

  // Strip ```json ... ``` or ``` ... ``` fences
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
    // Support both canonical envelope { isLabCertificate, extracted } and flat field objects
    if (typeof obj.isLabCertificate === 'boolean' || (obj.extracted && typeof obj.extracted === 'object')) {
      return { ok: true, parsed: obj, parseError: '', preview: '' };
    }
    const hasFlat = EXTRACTED_FIELD_KEYS.some((k) => obj[k] !== undefined);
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
  const s = String(rawLab || '').trim();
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
  const s = String(rawClarity || '').trim();
  if (!s) return '';
  const key = s.toLowerCase().replace(/\s+/g, ' ');
  if (CLARITY_VERBATIM_MAP.has(key)) return CLARITY_VERBATIM_MAP.get(key);
  // Match exact token without ever shortening VVS1/VVS2 -> VS1/VS2
  const m = s.match(/\b(VVS[12]|VS[12]|SI[12]|IF|FL|I[123])\b/i);
  if (m) return m[1].toUpperCase();
  return s.slice(0, 60);
}

export function normalizeCulet(rawCulet) {
  const s = String(rawCulet || '').trim();
  if (!s) return '';
  if (/^none(?:\s*\(pointed\))?$/i.test(s) || /^pointed$/i.test(s)) return 'None';
  return s.slice(0, 60);
}

export function normalizePercentage(rawPct) {
  const s = String(rawPct || '').trim();
  if (!s) return '';
  const m = s.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%?/);
  if (!m) return '';
  return `${m[1]}%`;
}

export function normalizeCaratWeight(rawCarat) {
  const s = String(rawCarat || '').trim();
  if (!s) return '';
  const m = s.match(/(\d+(?:\.\d{1,3})?)\s*(?:ct|cts|carat|carats)?\b/i);
  if (m) return `${m[1]} ct`;
  return s.slice(0, 60);
}

export function normalizeMeasurements(rawMeas) {
  const s = String(rawMeas || '').trim();
  if (!s) return '';
  const m = s.match(/(\d+(?:\.\d+)?)\s*[-x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:mm)?/i);
  if (m) return `${m[1]} × ${m[2]} × ${m[3]} mm`;
  return s.slice(0, 80);
}

/**
 * Deterministic extractor for embedded text extracted via pdfjs-dist page.getTextContent().
 * Guarantees exact string fidelity for digital GIA/GRS/SSEF/AGL/IGI/HRD/Gübelin/Lotus PDFs
 * while leaving diagram-only values (like table_pct/depth_pct if not printed in text) for Vision.
 */
export function extractDeterministicFromText(embeddedText, rules = BUNDLED_SCANNER_RULES) {
  const text = String(embeddedText || '');
  if (text.trim().length < 25) return {};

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

  // Report number
  const repMatch = text.match(
    /(?:GIA\s+)?Report\s*(?:Number|No\.?|#)\s*[:.]?\s*([A-Z0-9-]{5,20})/i
  );
  if (repMatch) out.reportNumber = repMatch[1].trim();

  // Report date
  const dateMatch = text.match(
    /(?:Report\s+Date|Date)\s*[:.]?\s*([A-Z][a-z]+\s+\d{1,2},\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})/i
  );
  if (dateMatch) out.reportDate = dateMatch[1].trim();

  // Stone type
  if (/Natural\s+Diamond|GIA\s+Natural\s+Diamond/i.test(text)) out.stoneType = 'Natural Diamond';
  else if (/Laboratory[- ]Grown\s+Diamond/i.test(text)) out.stoneType = 'Laboratory-Grown Diamond';
  else {
    const speciesMatch = text.match(/(?:Species|Identification|Variety)\s*[:.]?\s*([^\n]{3,60})/i);
    if (speciesMatch) out.stoneType = speciesMatch[1].trim();
  }

  // Shape and Cutting Style (keep full string, e.g. "Square Emerald Cut")
  const shapeMatch = text.match(
    /Shape\s*(?:and|&)\s*Cutting\s*Style\s*[:.]?\s*([^\n]{3,64})/i
  ) || text.match(/(?:^|\n)\s*Shape\s*[:.]?\s*([^\n]{3,64})/i);
  if (shapeMatch) {
    out.cutShape = shapeMatch[1].replace(/\s{2,}.*$/, '').trim();
  }

  // Measurements
  const measMatch = text.match(
    /Measurements\s*[:.]?\s*(\d+(?:\.\d+)?\s*[-x×]\s*\d+(?:\.\d+)?\s*[x×]\s*\d+(?:\.\d+)?\s*mm)/i
  );
  if (measMatch) out.measurements = normalizeMeasurements(measMatch[1]);

  // Carat Weight
  const ctMatch = text.match(/Carat\s*Weight\s*[:.]?\s*(\d+(?:\.\d{1,3})?\s*(?:carat|carats|ct)?)/i);
  if (ctMatch) out.caratWeight = normalizeCaratWeight(ctMatch[1]);

  // Color Grade
  const colorMatch = text.match(/Color\s*Grade\s*[:.]?\s*([A-Z](?:\s*[-–]\s*[A-Z])?|Fancy[^\n]{2,40})/i);
  if (colorMatch) out.color = colorMatch[1].trim();

  // Clarity Grade — verbatim! Match VVS1/VVS2 BEFORE VS1/VS2
  const clarMatch = text.match(/Clarity\s*Grade\s*[:.]?\s*(VVS[12]|VS[12]|SI[12]|IF|FL|I[123])\b/i);
  if (clarMatch) out.clarity = normalizeClarityVerbatim(clarMatch[1]);

  // Proportions (Table & Depth if present in text)
  const tableMatch = text.match(/\bTable\s*[:.]?\s*(\d{2}(?:\.\d)?\s*%)/i);
  if (tableMatch) out.table_pct = normalizePercentage(tableMatch[1]);

  const depthMatch = text.match(/\b(?:Total\s+)?Depth\s*[:.]?\s*(\d{2}(?:\.\d)?\s*%)/i);
  if (depthMatch) out.depth_pct = normalizePercentage(depthMatch[1]);

  // Polish, Symmetry, Fluorescence
  const polMatch = text.match(/\bPolish\s*[:.]?\s*(Excellent|Very Good|Good|Fair|Poor)\b/i);
  if (polMatch) out.polish = polMatch[1].trim();

  const symMatch = text.match(/\bSymmetry\s*[:.]?\s*(Excellent|Very Good|Good|Fair|Poor)\b/i);
  if (symMatch) out.symmetry = symMatch[1].trim();

  const flMatch = text.match(/\bFluorescence\s*[:.]?\s*([^\n]{3,40})/i);
  if (flMatch) out.fluorescence = flMatch[1].replace(/\s{2,}.*$/, '').trim();

  // Girdle (preserve full string, e.g., "Thick - Very Thick (polished)")
  const girdleMatch = text.match(/\bGirdle\s*[:.]?\s*([^\n]{3,70})/i);
  if (girdleMatch) out.girdle = girdleMatch[1].replace(/\s{2,}.*$/, '').trim();

  // Culet ("none" -> "None")
  const culetMatch = text.match(/\bCulet\s*[:.]?\s*([^\n]{3,40})/i);
  if (culetMatch) out.culet = normalizeCulet(culetMatch[1].replace(/\s{2,}.*$/, '').trim());

  // Origin & Treatment
  const origMatch = text.match(/\b(?:Geographic\s+)?Origin\s*[:.]?\s*([^\n]{3,50})/i);
  if (origMatch) out.origin = origMatch[1].replace(/\s{2,}.*$/, '').trim();

  const trMatch = text.match(/\b(?:Treatment|Enhancement)\s*[:.]?\s*([^\n]{3,90})/i);
  if (trMatch) out.treatment = trMatch[1].replace(/\s{2,}.*$/, '').trim();

  const commMatch = text.match(/\bComments\s*[:.]?\s*([^\n]{4,180})/i);
  if (commMatch) out.comments = commMatch[1].trim();

  if (out.lab) out.lab = normalizeLabCode(out.lab, rules);
  return out;
}

/**
 * Merges and normalizes AI-extracted JSON + deterministic embedded-text fidelity safeguards.
 * Never returns green success when populatedCount === 0.
 */
export function normalizeLabExtraction(parseResult, embeddedText = '', rules = BUNDLED_SCANNER_RULES) {
  const det = extractDeterministicFromText(embeddedText, rules);
  const detCount = Object.values(det).filter((v) => String(v || '').trim()).length;

  // If AI output failed to parse AND we have no deterministic text fallback -> diagnostic warning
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
    };
  }

  const aiEx = aiObj.extracted && typeof aiObj.extracted === 'object' ? aiObj.extracted : {};
  const extracted = {};

  // Text-fidelity priority keys: embedded digital PDF text beats small vision model typos
  // (e.g. prevents VVS1 -> VS1 truncation or clipped shape/girdle strings)
  const textPriorityKeys = new Set([
    'lab',
    'reportNumber',
    'reportDate',
    'caratWeight',
    'color',
    'clarity',
    'cutShape',
    'measurements',
    'girdle',
    'culet',
    'polish',
    'symmetry',
    'fluorescence',
  ]);

  for (const key of EXTRACTED_FIELD_KEYS) {
    const aiVal = String(aiEx[key] ?? '').trim();
    const detVal = String(det[key] ?? '').trim();
    let val = textPriorityKeys.has(key) && detVal ? detVal : aiVal || detVal;

    if (key === 'lab' && val) val = normalizeLabCode(val, rules);
    else if (key === 'clarity' && val) val = normalizeClarityVerbatim(val);
    else if (key === 'culet' && val) val = normalizeCulet(val);
    else if (key === 'table_pct' && val) val = normalizePercentage(val);
    else if (key === 'depth_pct' && val) val = normalizePercentage(val);
    else if (key === 'caratWeight' && val) val = normalizeCaratWeight(val);
    else if (key === 'measurements' && val) val = normalizeMeasurements(val);

    extracted[key] = val.slice(0, 240);
  }

  const populatedCount = EXTRACTED_FIELD_KEYS.filter((k) => Boolean(extracted[k])).length;

  if (populatedCount === 0) {
    return {
      isLabCertificate: true,
      refusalReason: '',
      status: 'warning',
      populatedCount: 0,
      diagnosticReason:
        parseResult?.parseError ||
        'Scanner returned 0 readable certificate fields. Try a sharper Page 1 scan, check file clarity, or enter the report number manually.',
      rawPreview: parseResult?.preview || '',
      extracted,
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

  const hasText = String(extractedText || '').trim().length >= 40;
  const userInstruction = hasText
    ? `Embedded PDF certificate text (verbatim source of truth for strings/clarity):\n${String(extractedText).slice(0, 6000)}\n\nUse the attached Page 1 image to verify diagram-only values (GIA crown horizontal bar = table_pct, vertical table-to-culet line = depth_pct) and confirm this is a lab certificate. Return ONLY strict JSON.`
    : 'Inspect the attached Page 1 certificate image. If it is an official gemological lab report, extract ONLY visibly printed fields into strict JSON. If it is a jewelry/gemstone photo, set isLabCertificate to false.';

  // Gemma 4 uses OpenAI-compatible multimodal content array + max_completion_tokens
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

  // Attempt 1: Primary Gemma 4 26B vision-reasoning model (max_completion_tokens)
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

  // Attempt 2: Fallback Llama 3.2 11B Vision Instruct with native top-level `image` + `max_tokens`
  // and automatic one-shot `{ prompt: 'agree' }` retry on Cloudflare error 5016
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
