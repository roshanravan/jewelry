import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseModelJsonResponse,
  normalizeLabExtraction,
  normalizeLabCode,
  extractDeterministicFromText,
  runWorkersAiWithFallback,
  loadSharedScannerRules,
  resetRulesCacheForTests,
  getBundledScannerRules,
} from '../backend/lib/lab-scanner.js';
import { sortPdfTextItems } from '../frontend/js/pdf-hybrid.js';
import { applyLabOcrToItem, normalizeLabSelectValue, sanitizeFieldValue } from '../frontend/js/ocr-mapper.js';
import { createInitialState } from '../frontend/js/state.js';
import { renderActiveStep } from '../frontend/js/flows.js';
import { renderDossierCard, formatDossierText } from '../frontend/js/dossier.js';
import GEMSTONES_DATA from '../frontend/data/gemstones.json' with { type: 'json' };
import LABS_DATA from '../frontend/data/labs.json' with { type: 'json' };
import DISCLOSURES_DATA from '../frontend/data/disclosures.json' with { type: 'json' };
import CASE_SCHEMA_DATA from '../frontend/data/case_schema.json' with { type: 'json' };

const FRONTEND_DATA = {
  gemstones: GEMSTONES_DATA,
  labs: LABS_DATA,
  disclosures: DISCLOSURES_DATA,
  caseSchema: CASE_SCHEMA_DATA,
};

test('parseModelJsonResponse extracts JSON from fenced and noisy prose output', () => {
  const noisy = `Sure, here is the certificate data you asked for:
\`\`\`json
{
  "isLabCertificate": true,
  "refusalReason": "",
  "extracted": {
    "lab": "GIA",
    "reportNumber": "2141438171",
    "clarity": "VVS1",
    "table_pct": "65%",
    "depth_pct": "70.0%"
  }
}
\`\`\`
Hope that helps!`;

  const res = parseModelJsonResponse(noisy);
  assert.equal(res.ok, true);
  assert.equal(res.parsed.isLabCertificate, true);
  assert.equal(res.parsed.extracted.lab, 'GIA');
  assert.equal(res.parsed.extracted.clarity, 'VVS1');
  assert.equal(res.parsed.extracted.table_pct, '65%');
  assert.equal(res.parsed.extracted.depth_pct, '70.0%');
});

test('parseModelJsonResponse accepts pre-parsed object response & OpenAI choices envelope', () => {
  const workersObj = {
    response: {
      isLabCertificate: true,
      refusalReason: '',
      extracted: { lab: 'SSEF', caratWeight: '4.12 ct', origin: 'Kashmir' },
    },
  };
  const r1 = parseModelJsonResponse(workersObj);
  assert.equal(r1.ok, true);
  assert.equal(r1.parsed.extracted.lab, 'SSEF');

  const openaiObj = {
    choices: [
      {
        message: {
          content: '```json\n{"isLabCertificate":true,"extracted":{"lab":"GRS","clarity":"VVS2"}}\n```',
        },
      },
    ],
  };
  const r2 = parseModelJsonResponse(openaiObj);
  assert.equal(r2.ok, true);
  assert.equal(r2.parsed.extracted.lab, 'GRS');
  assert.equal(r2.parsed.extracted.clarity, 'VVS2');
});

test('parseModelJsonResponse returns diagnostic error & preview on unparsed prose', () => {
  const res = parseModelJsonResponse('I cannot read this image clearly because it is blurry.');
  assert.equal(res.ok, false);
  assert.match(res.parseError, /No JSON object delimiters/i);
  assert.match(res.preview, /I cannot read this image clearly/);
});

test('0-field extraction produces warning status with diagnostic reason (never green success)', () => {
  const emptyParsed = parseModelJsonResponse(
    JSON.stringify({ isLabCertificate: true, refusalReason: '', extracted: { lab: '', reportNumber: '' } })
  );
  const out = normalizeLabExtraction(emptyParsed, '');
  assert.equal(out.status, 'warning');
  assert.equal(out.populatedCount, 0);
  assert.ok(out.diagnosticReason.length > 10);

  const failedParse = parseModelJsonResponse('truncated output without closing brace {"lab": "GIA"');
  const out2 = normalizeLabExtraction(failedParse, '');
  assert.equal(out2.status, 'warning');
  assert.equal(out2.populatedCount, 0);
  assert.ok(out2.diagnosticReason.length > 5);
  assert.ok(out2.rawPreview.includes('truncated output'));
});

test('Hybrid GIA text + diagram normalization preserves VVS1, full shape, full girdle, Culet None, and diagram Table/Depth', () => {
  // Simulated pdfjs-dist coordinate-sorted text items (out-of-order inputs verified via sortPdfTextItems)
  const rawPdfItems = [
    { str: 'VVS1', transform: [1, 0, 0, 1, 210, 620] },
    { str: 'Clarity Grade', transform: [1, 0, 0, 1, 50, 620] },
    { str: 'GIA Natural Diamond Grading Report', transform: [1, 0, 0, 1, 50, 740] },
    { str: 'GIA Report Number', transform: [1, 0, 0, 1, 50, 710] },
    { str: '2486190542', transform: [1, 0, 0, 1, 210, 710] },
    { str: 'Shape and Cutting Style', transform: [1, 0, 0, 1, 50, 680] },
    { str: 'Square Emerald Cut', transform: [1, 0, 0, 1, 210, 680] },
    { str: 'Measurements', transform: [1, 0, 0, 1, 50, 665] },
    { str: '5.60 x 5.56 x 3.89 mm', transform: [1, 0, 0, 1, 210, 665] },
    { str: 'Carat Weight', transform: [1, 0, 0, 1, 50, 650] },
    { str: '1.00 carat', transform: [1, 0, 0, 1, 210, 650] },
    { str: 'Color Grade', transform: [1, 0, 0, 1, 50, 635] },
    { str: 'E', transform: [1, 0, 0, 1, 210, 635] },
    { str: 'Polish', transform: [1, 0, 0, 1, 50, 590] },
    { str: 'Excellent', transform: [1, 0, 0, 1, 210, 590] },
    { str: 'Symmetry', transform: [1, 0, 0, 1, 50, 575] },
    { str: 'Very Good', transform: [1, 0, 0, 1, 210, 575] },
    { str: 'Girdle', transform: [1, 0, 0, 1, 50, 560] },
    { str: 'Thick - Very Thick (polished)', transform: [1, 0, 0, 1, 210, 560] },
    { str: 'Culet', transform: [1, 0, 0, 1, 50, 545] },
    { str: 'none', transform: [1, 0, 0, 1, 210, 545] },
    { str: 'Fluorescence', transform: [1, 0, 0, 1, 50, 530] },
    { str: 'None', transform: [1, 0, 0, 1, 210, 530] },
  ];

  const sortedText = sortPdfTextItems(rawPdfItems);
  const det = extractDeterministicFromText(sortedText);
  assert.equal(det.clarity, 'VVS1');
  assert.equal(det.cutShape, 'Square Emerald Cut');
  assert.equal(det.girdle, 'Thick - Very Thick (polished)');
  assert.equal(det.culet, 'None');

  // Simulate Vision AI returning diagram-only Table 65% & Depth 70.0% while mistakenly shortening VVS1 -> VS1
  const visionReply = parseModelJsonResponse({
    response: JSON.stringify({
      isLabCertificate: true,
      refusalReason: '',
      extracted: {
        lab: 'GIA',
        reportNumber: '2486190542',
        stoneType: 'Natural Diamond',
        caratWeight: '1.00 ct',
        color: 'E',
        clarity: 'VS1', // Intentional small-vision-model mistake — hybrid text must preserve VVS1!
        cutShape: 'Emerald',
        measurements: '5.60 x 5.56 x 3.89 mm',
        table_pct: '65%',
        depth_pct: '70.0%',
        girdle: 'Thick',
        culet: 'none',
      },
    }),
  });

  const merged = normalizeLabExtraction(visionReply, sortedText);
  assert.equal(merged.status, 'ok');
  assert.equal(merged.isLabCertificate, true);
  assert.ok(merged.populatedCount >= 11);
  assert.equal(merged.extracted.lab, 'GIA');
  assert.equal(merged.extracted.caratWeight, '1.00 ct');
  assert.equal(merged.extracted.color, 'E');
  assert.equal(merged.extracted.clarity, 'VVS1', 'VVS1 must never be shortened to VS1');
  assert.equal(merged.extracted.cutShape, 'Square Emerald Cut');
  assert.equal(merged.extracted.measurements, '5.60 × 5.56 × 3.89 mm');
  assert.equal(merged.extracted.table_pct, '65%');
  assert.equal(merged.extracted.depth_pct, '70.0%');
  assert.equal(merged.extracted.girdle, 'Thick - Very Thick (polished)');
  assert.equal(merged.extracted.culet, 'None');
});

test('Workers AI fallback auto-submits { prompt: "agree" } on Llama 5016 error and retries', async () => {
  const calls = [];
  let llamaAgreed = false;

  const mockAi = {
    async run(model, input) {
      calls.push({ model, input });
      if (model === '@cf/google/gemma-4-26b-a4b-it') {
        assert.ok(input.max_completion_tokens >= 1024, 'Gemma must set max_completion_tokens >= 1024');
        throw new Error('Model temporarily busy');
      }
      if (model === '@cf/meta/llama-3.2-11b-vision-instruct') {
        if (input?.prompt === 'agree') {
          llamaAgreed = true;
          return { response: 'License accepted.' };
        }
        assert.ok(input.max_tokens >= 1024, 'Llama must set max_tokens >= 1024');
        if (!llamaAgreed) {
          throw new Error('AiError: 5016: Thank you for your interest in Llama 3.2. Please submit prompt "agree".');
        }
        return {
          response: JSON.stringify({
            isLabCertificate: true,
            refusalReason: '',
            extracted: { lab: 'Lotus', reportNumber: '4218-9012', stoneType: 'Natural Ruby' },
          }),
        };
      }
      throw new Error(`Unexpected model: ${model}`);
    },
  };

  const out = await runWorkersAiWithFallback({
    aiBinding: mockAi,
    rules: getBundledScannerRules(),
    extractedText: '',
    imageBase64: 'AAAA',
    mimeType: 'image/jpeg',
  });

  assert.equal(llamaAgreed, true);
  assert.equal(out.model, '@cf/meta/llama-3.2-11b-vision-instruct');
  assert.equal(out.parseResult.ok, true);
  assert.equal(out.parseResult.parsed.extracted.lab, 'Lotus');
  assert.equal(calls.length, 4); // Gemma fail -> Llama 5016 -> Llama agree -> Llama retry success
});

test('Shared rules loader uses remote URL with cache and falls back cleanly when unreachable', async () => {
  resetRulesCacheForTests();
  const offlineRes = await loadSharedScannerRules(
    { SHARED_BRAIN_BASE_URL: 'https://example.invalid/shared-gem-brain' },
    {
      fetcher: async () => {
        throw new Error('network down');
      },
    }
  );
  assert.equal(offlineRes.source, 'bundled-fallback');
  assert.equal(offlineRes.rules.schema_version, '1.1.0');
  assert.ok(offlineRes.rules.lab_issuers.some((l) => l.code === 'LOTUS'));
  const cdcEntry = offlineRes.rules.lab_issuers.find((l) => l.code === 'CDC');
  assert.ok(cdcEntry, 'CDC issuer must exist in shared-gem-brain v1.1.0');
  assert.equal(cdcEntry.name, 'C. Dunaigre Consulting GmbH');
  assert.equal(cdcEntry.verification_url, 'https://cdgemtestinglab.com/report-verification/');
  assert.deepEqual(cdcEntry.report_types, ['colored_gemstone', 'jewelry', 'addendum']);

  resetRulesCacheForTests();
  let fetchHits = 0;
  const fakeRemote = { ...getBundledScannerRules(), schema_version: '1.1.0-remote' };
  const onlineRes = await loadSharedScannerRules(
    { SHARED_BRAIN_BASE_URL: 'https://roshanravan.omg.lol/jewelry/shared-gem-brain' },
    {
      fetcher: async () => {
        fetchHits++;
        return { ok: true, json: async () => fakeRemote };
      },
    }
  );
  assert.equal(onlineRes.source, 'remote');
  assert.equal(onlineRes.rules.schema_version, '1.1.0-remote');
  assert.equal(fetchHits, 1);
});

test('Sanitizes literal "null", "undefined", and "n/a" while preserving "None" only for fluorescence & culet', () => {
  assert.equal(sanitizeFieldValue('null'), '');
  assert.equal(sanitizeFieldValue('undefined'), '');
  assert.equal(sanitizeFieldValue('N/A'), '');
  assert.equal(sanitizeFieldValue('None'), '');
  assert.equal(sanitizeFieldValue('None', { allowNone: true }), 'None');
  assert.equal(sanitizeFieldValue(null, { allowNone: true }), '');
});

test('End-to-end ?mode=trade-sell auto-fill with 15881577.pdf populates EVERY Step 2 input/select & Live Dossier', () => {
  // Exact real-world GIA 15881577.pdf embedded text (with repeating microprint + multi-dot leaders)
  const gia15881577Text = [
    'GEMOLOGICAL INSTITUTE OF AMERICA '.repeat(35),
    'GIA NATURAL DIAMOND GRADING REPORT',
    'November 26, 2025',
    'GIA Report Number .............................................  15881577',
    'Shape and Cutting Style ...................  Square Emerald Cut',
    'Measurements ................................  5.60 x 5.56 x 3.89 mm',
    'Carat Weight .........................................................  1.00 carat',
    'Color Grade ..........................................................................  E',
    'Clarity Grade .................................................................. VVS1',
    'Polish ......................................................................  Excellent',
    'Symmetry ......................................................................  Good',
    'Fluorescence ................................................................  None',
    'Inscription(s): GIA 15881577',
  ].join('\n');

  // Simulated Vision AI returning canonical snake_case diagram fields + literal "null" noise
  const visionResponse = parseModelJsonResponse({
    response: JSON.stringify({
      isLabCertificate: true,
      refusalReason: '',
      extracted: {
        lab_issuer: 'GIA',
        cert_number: '15881577',
        species: 'Natural Diamond',
        shape_cut: 'Square Emerald Cut',
        carat_weight: '1.00',
        color_grade: 'E',
        clarity_grade: 'VS1', // Must be overridden by verbatim VVS1 from embedded PDF text!
        table_pct: '65%',
        depth_pct: '70.0%',
        girdle: 'Thick - Very Thick (polished)',
        culet: 'none',
        origin: 'null',
        treatment_status: 'undefined',
      },
    }),
  });

  const normalized = normalizeLabExtraction(visionResponse, gia15881577Text);
  assert.equal(normalized.status, 'ok');
  assert.equal(normalized.extracted.reportNumber, '15881577');
  assert.equal(normalized.extracted.reportDate, '2025-11-26');
  assert.equal(normalized.extracted.clarity, 'VVS1');
  assert.equal(normalized.extracted.origin, '');
  assert.equal(normalized.extracted.treatment, '');
  assert.equal(normalized.canonical.lab_issuer, 'GIA');
  assert.equal(normalized.canonical.cert_number, '15881577');

  // Step 2 of ?mode=trade-sell
  const state = createInitialState('trade-sell');
  state.stepIndex = 1; // Step 2: Merchandise specs
  const item = state.items[0];
  const mergedInput = { ...normalized.canonical, ...normalized.extracted };
  const { appliedFieldCount } = applyLabOcrToItem(item, mergedInput, {
    mode: state.mode,
    data: FRONTEND_DATA,
  });

  assert.ok(appliedFieldCount >= 12, `Expected >= 12 visible fields populated, got ${appliedFieldCount}`);
  item.ocrExtracted = true;
  item.ocrPopulatedCount = appliedFieldCount;
  item.ocrSourceFile = '15881577.pdf';
  item.observationBasis = 'certificate_stated';

  // Render actual Step 2 HTML and verify every visible <select>/<input>/<textarea> is populated!
  const step2Html = renderActiveStep(state, FRONTEND_DATA, { ocrEnabled: true });
  assert.ok(step2Html.includes('<option value="Natural Diamond" selected>Natural Diamond</option>'), 'Category select populated');
  assert.ok(step2Html.includes('<option value="ASS / SQEM" selected>ASS / SQEM — Asscher / Square Emerald</option>'), 'Shape select matched trade option');
  assert.ok(step2Html.includes('value="1.00 ct single"'), 'Total Weight / Piece Count populated');
  assert.ok(step2Html.includes('value="E"'), 'Color populated');
  assert.ok(step2Html.includes('value="VVS1 · Polish: Excellent · Sym: Good · Fluor: None"'), 'Clarity / Cut / Fluor populated');
  assert.ok(step2Html.includes('<option value="GIA" selected>GIA</option>'), 'Gemological Laboratory select populated');
  assert.ok(step2Html.includes('value="15881577"'), 'Report Number populated');
  assert.ok(step2Html.includes('value="2025-11-26"'), 'Report Date populated');
  assert.ok(step2Html.includes('value="5.60 × 5.56 × 3.89 mm"'), 'Measurements populated');
  assert.ok(step2Html.includes('value="65%"'), 'Table % populated');
  assert.ok(step2Html.includes('value="70.0%"'), 'Depth % populated');
  assert.ok(step2Html.includes('value="Thick - Very Thick (polished)"'), 'Girdle populated');
  assert.ok(step2Html.includes('value="None"'), 'Culet populated');
  assert.ok(step2Html.includes('Shape: Square Emerald Cut'), 'Verbatim shape preserved in Trade Notes');
  assert.ok(step2Html.includes('Girdle: Thick - Very Thick (polished)'), 'Girdle preserved in Trade Notes');
  assert.ok(step2Html.includes('Culet: None'), 'Culet preserved in Trade Notes');
  assert.ok(!item.notes.includes('Measurements:') && !item.notes.includes('Table:') && !item.notes.includes('Report Date:') && !item.notes.includes('Inscription(s):'), 'No duplicate Measurements/Table/Depth/Report Date/Inscription(s) in Trade Notes');
  assert.ok(step2Html.includes('preliminary AI extraction — please verify every field against the original report'), 'Updated banner copy present');
  assert.ok(!step2Html.includes('client-verified'), 'Old client-verified wording removed');
  assert.ok(!step2Html.includes('value="null"') && !step2Html.includes('value="undefined"'), 'Zero literal null/undefined strings in inputs');

  // Verify right-hand Live Digital Case Dossier also populates cleanly without duplicate Notes lines
  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=trade-sell' } };
  globalThis.document = { getElementById: () => null };
  const dossierContainer = { innerHTML: '' };
  renderDossierCard(dossierContainer, state, FRONTEND_DATA);
  assert.ok(dossierContainer.innerHTML.includes('Natural Diamond'), 'Dossier shows Category');
  assert.ok(dossierContainer.innerHTML.includes('1.00 ct'), 'Dossier shows Weight');
  assert.ok(dossierContainer.innerHTML.includes('GIA #15881577 (2025-11-26)'), 'Dossier shows Lab Report');
  assert.ok(
    dossierContainer.innerHTML.includes('Table 65% · Depth 70.0% · Girdle: Thick - Very Thick (polished) · Culet: None'),
    'Dossier Proportions row includes Table, Depth, Girdle & Culet'
  );
  assert.ok(
    dossierContainer.innerHTML.includes('<dt>Notes</dt><dd>Shape: Square Emerald Cut | Girdle: Thick - Very Thick (polished) | Culet: None</dd>'),
    'Dossier Notes shows Shape/Girdle/Culet without duplicating Measurements/Table/Depth/Report Date/Inscription(s)'
  );
  assert.ok(!dossierContainer.innerHTML.includes('client-verified'), 'Dossier uses updated preliminary AI extraction copy');

  const dossierText = formatDossierText(state, FRONTEND_DATA);
  assert.ok(dossierText.includes('GIA #15881577'));
  assert.ok(dossierText.includes('Table 65% · Depth 70.0% · Girdle: Thick - Very Thick (polished) · Culet: None'));
  assert.ok(dossierText.includes('Item Notes: Shape: Square Emerald Cut | Girdle: Thick - Very Thick (polished) | Culet: None'));
});

test('All other Lab OCR modes (trade-buy, retail-sell, estate, appraisal) share the same working mapper & 0-field guard', () => {
  const canonicalColored = {
    lab_issuer: 'GRS',
    cert_number: 'GRS2025-091234',
    report_date: '2025-09-10',
    species: 'Natural Blue Sapphire',
    carat_weight: '3.42 ct',
    shape_cut: 'Cushion Mixed Cut',
    measurements_mm: '9.10 x 7.45 x 5.20 mm',
    color_grade: 'Royal Blue',
    origin: 'Sri Lanka (Ceylon)',
    treatment_status: 'No indications of heating',
    comments: 'null',
  };

  for (const mode of ['trade-buy', 'retail-sell', 'estate', 'appraisal']) {
    const st = createInitialState(mode);
    const it = st.items[0];
    const { appliedFieldCount } = applyLabOcrToItem(it, canonicalColored, { mode, data: FRONTEND_DATA });
    assert.ok(appliedFieldCount >= 6, `${mode}: expected >=6 visible fields populated, got ${appliedFieldCount}`);
    assert.equal(it.laboratory, 'GRS');
    assert.equal(it.reportNumber, 'GRS2025-091234');
    assert.equal(it.caratOrDimensions, '3.42 ct');
    assert.equal(it.treatmentStatus, 'unheated');
    assert.ok(it.speciesOrVariety.toLowerCase().includes('blue sapphire'), `${mode}: species mapped cleanly`);
  }

  // Verify 0-field guard: if extracted has only null/empty values, appliedFieldCount === 0 and banner NEVER renders
  const stEmpty = createInitialState('trade-sell');
  stEmpty.stepIndex = 1;
  const { appliedFieldCount } = applyLabOcrToItem(
    stEmpty.items[0],
    { lab_issuer: 'null', cert_number: 'undefined', color_grade: 'N/A', origin: 'None' },
    { mode: 'trade-sell', data: FRONTEND_DATA }
  );
  assert.equal(appliedFieldCount, 0);
  stEmpty.items[0].ocrExtracted = false;
  stEmpty.items[0].ocrPopulatedCount = 0;
  stEmpty.items[0].ocrDiagnosticWarning = '0 fields populated (Mode: trade-sell, payload: 210 KB, model: @cf/google/gemma-4-26b-a4b-it).';
  const warnHtml = renderActiveStep(stEmpty, FRONTEND_DATA, { ocrEnabled: true });
  assert.ok(!warnHtml.includes('ocr-provenance-badge'), 'CERTIFICATE_STATED banner MUST NOT show when appliedFieldCount === 0');
  assert.ok(warnHtml.includes('ocr-warning-box'), 'Diagnostic warning MUST show when appliedFieldCount === 0');
});

test('CDC (C. Dunaigre Consulting GmbH) colored-stone emerald specimen + /1&2 suffix parses and populates UI & Dossier', () => {
  const cdcEmeraldText = [
    'C. Dunaigre Consulting GmbH',
    'Gemstone Report',
    'Report No.: CDC 2502182',
    'Date: 14 February 2025',
    'Object: Platinum ring set with one emerald',
    'Variety: Natural Emerald',
    'Weight: 7.91 ct',
    'Shape: Octagonal step cut',
    'Measurements: 12.84 x 11.12 x 7.65 mm',
    'Color: Vivid Green',
    'Origin: Colombia',
    'Comment: Indications of minor clarity enhancement',
    'Addendum: Classic Muzo-type vivid green color saturation',
  ].join('\n');

  const det = extractDeterministicFromText(cdcEmeraldText);
  assert.equal(det.lab, 'CDC');
  assert.equal(det.reportNumber, 'CDC 2502182');
  assert.equal(det.reportDate, '2025-02-14');
  assert.equal(det.stoneType, 'Natural Emerald');
  assert.equal(det.caratWeight, '7.91 ct');
  assert.equal(det.color, 'Vivid Green');
  assert.equal(det.origin, 'Colombia');
  assert.equal(det.treatment, 'Indications of minor clarity enhancement');
  assert.ok(det.comments.includes('Jewelry: Platinum ring set with one emerald'));
  assert.ok(det.comments.includes('Addendum: Classic Muzo-type vivid green color saturation'));

  // Also test suffixed CDC pair/multi-stone report number (/1&2)
  const cdcPairText = [
    'C. Dunaigre Consulting GmbH — Jewelry Report',
    'Report Number: CDC 2502182/1&2',
    'Variety: Natural Emerald',
    'Weight: 7.91 ct',
    'Origin: Colombia',
  ].join('\n');
  const detPair = extractDeterministicFromText(cdcPairText);
  assert.equal(detPair.lab, 'CDC');
  assert.equal(detPair.reportNumber, 'CDC 2502182/1&2');

  // Full normalizeLabExtraction + ?mode=trade-sell form & Dossier rendering
  const aiRes = parseModelJsonResponse({
    response: JSON.stringify({
      isLabCertificate: true,
      refusalReason: '',
      extracted: {
        lab_issuer: 'C. Dunaigre Consulting',
        cert_number: 'CDC 2502182',
        report_date: '2025-02-14',
        species: 'Natural Emerald',
        carat_weight: '7.91 ct',
        color_grade: 'Vivid Green',
        origin: 'Colombia',
        treatment_status: 'Indications of minor clarity enhancement',
        comments: 'Jewelry: Platinum ring set with one emerald | Addendum: Classic Muzo-type vivid green color saturation',
      },
    }),
  });
  const normalized = normalizeLabExtraction(aiRes, cdcEmeraldText);
  assert.equal(normalized.status, 'ok');
  assert.equal(normalized.extracted.lab, 'CDC');
  assert.equal(normalized.canonical.lab_issuer, 'CDC');
  assert.equal(normalized.extracted.reportNumber, 'CDC 2502182');
  assert.equal(normalized.extracted.caratWeight, '7.91 ct');
  assert.equal(normalized.extracted.color, 'Vivid Green');
  assert.equal(normalized.extracted.origin, 'Colombia');

  const st = createInitialState('trade-sell');
  st.stepIndex = 1;
  const item = st.items[0];
  const { appliedFieldCount } = applyLabOcrToItem(item, { ...normalized.canonical, ...normalized.extracted }, {
    mode: st.mode,
    data: FRONTEND_DATA,
  });
  assert.ok(appliedFieldCount >= 9, `Expected >=9 fields for CDC emerald, got ${appliedFieldCount}`);
  assert.equal(item.laboratory, 'CDC');
  assert.equal(item.reportNumber, 'CDC 2502182');
  assert.equal(item.category, 'Colored Gemstone');
  assert.equal(item.speciesOrVariety, 'Emerald (Beryl)');
  assert.equal(item.color, 'Vivid Green');
  assert.equal(item.originPreferenceOrClaim, 'Colombia');
  assert.equal(item.treatmentStatus, 'minor_oil');
  assert.ok(!String(item.notes || '').includes('Lab (Unlisted):'), 'Known CDC lab must not be marked unlisted');

  item.ocrExtracted = true;
  item.ocrPopulatedCount = appliedFieldCount;
  const html = renderActiveStep(st, FRONTEND_DATA, { ocrEnabled: true });
  assert.ok(html.includes('<option value="CDC" selected>CDC (C. Dunaigre)</option>'), 'CDC dropdown option selected');
  assert.ok(html.includes('value="CDC 2502182"'), 'CDC report number populated');

  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=trade-sell' } };
  globalThis.document = { getElementById: () => null };
  const dossierContainer = { innerHTML: '' };
  renderDossierCard(dossierContainer, st, FRONTEND_DATA);
  assert.ok(dossierContainer.innerHTML.includes('CDC #CDC 2502182 (2025-02-14)'));
});

test('CDC disambiguation rejects bare non-gemological CDC text while accepting C. Dunaigre Consulting', () => {
  const nonGemText = [
    'Centers for Disease Control and Prevention (CDC)',
    'Public Health Advisory Bulletin #402',
    'Date: 14 February 2025',
    'Department of Health and Human Services — Epidemiology Update',
  ].join('\n');

  const detNonGem = extractDeterministicFromText(nonGemText);
  assert.equal(detNonGem.lab, undefined, 'Non-gemological CDC text must NOT resolve to CDC Gem Lab');
  assert.equal(normalizeLabCode('CDC', getBundledScannerRules(), { contextText: nonGemText }), '');
  assert.equal(normalizeLabCode('CDC', getBundledScannerRules(), { contextText: '' }), '', 'Bare CDC without gemological/Dunaigre context must not blindly resolve');

  // Positive corroboration checks
  assert.equal(normalizeLabCode('C. Dunaigre Consulting', getBundledScannerRules()), 'CDC');
  assert.equal(normalizeLabCode('Christian Dunaigre', getBundledScannerRules()), 'CDC');
  assert.equal(normalizeLabCode('CDC Gem Lab', getBundledScannerRules()), 'CDC');
  assert.equal(
    normalizeLabCode('CDC', getBundledScannerRules(), { contextText: 'CDC 2502182 Natural Emerald 7.91 ct Colombia' }),
    'CDC'
  );
});

test('Unrecognized / unlisted lab selects Other / Unlisted Lab and preserves verbatim issuer name in Notes & Dossier', () => {
  const aiUnknown = parseModelJsonResponse({
    response: JSON.stringify({
      isLabCertificate: true,
      refusalReason: '',
      extracted: {
        lab_issuer: 'Bellerophon Gemlab',
        cert_number: 'BG-2025-4418',
        report_date: '2025-06-18',
        species: 'Natural Ruby',
        carat_weight: '2.35 ct',
        color_grade: 'Pigeon Blood Red',
        origin: 'Burma (Myanmar)',
        treatment_status: 'No indications of heating',
      },
    }),
  });

  // Backend scanner must preserve verbatim unrecognized lab name instead of collapsing/dropping it
  const normalized = normalizeLabExtraction(aiUnknown, '');
  assert.equal(normalized.status, 'ok');
  assert.equal(normalized.extracted.lab, 'Bellerophon Gemlab');
  assert.equal(normalized.canonical.lab_issuer, 'Bellerophon Gemlab');

  const resolved = normalizeLabSelectValue('Bellerophon Gemlab');
  assert.deepEqual(resolved, { code: 'OTHER', unlistedName: 'Bellerophon Gemlab' });

  // Frontend mapper selects OTHER ("Other / Unlisted Lab") and records verbatim name in Notes & Dossier
  const st = createInitialState('trade-sell');
  st.stepIndex = 1;
  const item = st.items[0];
  const { appliedFieldCount } = applyLabOcrToItem(item, { ...normalized.canonical, ...normalized.extracted }, {
    mode: st.mode,
    data: FRONTEND_DATA,
  });

  assert.ok(appliedFieldCount >= 8, `Expected >=8 fields for unlisted lab ruby, got ${appliedFieldCount}`);
  assert.equal(item.laboratory, 'OTHER', 'Unlisted lab must select OTHER, never blank or NONE');
  assert.equal(item.reportNumber, 'BG-2025-4418');
  assert.ok(item.notes.includes('Lab (Unlisted): Bellerophon Gemlab'), 'Verbatim unlisted lab name recorded in Notes');

  item.ocrExtracted = true;
  item.ocrPopulatedCount = appliedFieldCount;
  const html = renderActiveStep(st, FRONTEND_DATA, { ocrEnabled: true });
  assert.ok(
    html.includes('<option value="OTHER" selected>Other / Unlisted Lab</option>'),
    'Dropdown selects Other / Unlisted Lab option'
  );
  assert.ok(html.includes('Lab (Unlisted): Bellerophon Gemlab'), 'Rendered Notes field shows verbatim lab name');

  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=trade-sell' } };
  globalThis.document = { getElementById: () => null };
  const dossierContainer = { innerHTML: '' };
  renderDossierCard(dossierContainer, st, FRONTEND_DATA);
  assert.ok(dossierContainer.innerHTML.includes('Other / Unlisted Lab #BG-2025-4418 (2025-06-18)'));
  assert.ok(dossierContainer.innerHTML.includes('Lab (Unlisted): Bellerophon Gemlab'));

  const dossierText = formatDossierText(st, FRONTEND_DATA);
  assert.ok(dossierText.includes('Lab Report: Other / Unlisted Lab #BG-2025-4418'));
  assert.ok(dossierText.includes('Lab (Unlisted): Bellerophon Gemlab'));
});
