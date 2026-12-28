import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseModelJsonResponse,
  normalizeLabExtraction,
  extractDeterministicFromText,
  runWorkersAiWithFallback,
  loadSharedScannerRules,
  resetRulesCacheForTests,
  getBundledScannerRules,
} from '../backend/lib/lab-scanner.js';
import { sortPdfTextItems } from '../frontend/js/pdf-hybrid.js';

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
  assert.equal(offlineRes.rules.schema_version, '1.0.0');
  assert.ok(offlineRes.rules.lab_issuers.some((l) => l.code === 'LOTUS'));

  resetRulesCacheForTests();
  let fetchHits = 0;
  const fakeRemote = { ...getBundledScannerRules(), schema_version: '1.0.0-remote' };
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
  assert.equal(onlineRes.rules.schema_version, '1.0.0-remote');
  assert.equal(fetchHits, 1);
});
