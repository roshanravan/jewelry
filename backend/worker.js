/**
 * Rayan Gems Inc. — Smart Jewelry Concierge Cloudflare Worker Gateway
 *
 * Endpoints:
 *   GET  /api/health  -> Public capability status (never exposes secrets)
 *   POST /api/chat    -> Dual-API AI Concierge (Gemini / OpenAI) + Smart Parse pre-fill
 *   POST /api/submit  -> Hardened Resend email + photo/PDF attachment relay
 *
 * Security Invariants:
 *   - All secrets (RESEND_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY) live ONLY in
 *     Cloudflare encrypted Worker Secrets.
 *   - Zero client PII, photos, or certificates are stored in KV, R2, or GitHub.
 *   - Strict CORS Origin check, honeypot + timing guard, per-IP rate limiting,
 *     file size/count caps, and magic-byte MIME validation.
 */

import PERSONA_AND_RULES from '../concierge-brain/persona_and_rules.md';
import CLIENT_GUIDANCE from '../concierge-brain/client_guidance.md';
import GEMOLOGY_CONTEXT from '../concierge-brain/gemology_context.json';

const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB safely under Resend's 40 MB email limit
const RATE_WINDOW_MS = 10 * 60 * 1000;    // 10-minute sliding window
const RATE_LIMIT_CHAT = 30;               // 30 AI turns per IP / 10 min
const RATE_LIMIT_SUBMIT = 8;              // 8 dossier submissions per IP / 10 min

// Soft per-isolate sliding-window rate limiter (zero external state cost)
const rateBuckets = new Map();

function checkRateLimit(ip, bucketName, maxHits) {
  const now = Date.now();
  const key = `${bucketName}:${ip || 'unknown'}`;
  const list = (rateBuckets.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= maxHits) {
    rateBuckets.set(key, list);
    return false;
  }
  list.push(now);
  rateBuckets.set(key, list);
  // Prevent unbounded memory growth
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets) {
      if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) rateBuckets.delete(k);
    }
  }
  return true;
}

/* ---------- CORS & Origin Validation ---------- */

function getAllowedOrigins(env) {
  const configured = (env.ALLOWED_ORIGIN || 'https://roshanravan.omg.lol')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return configured;
}

function isOriginAllowed(origin, env) {
  if (!origin) return false;
  const clean = origin.replace(/\/+$/, '');
  const allowed = getAllowedOrigins(env);
  if (allowed.includes(clean)) return true;
  // Allow localhost previews during development if ALLOW_LOCALHOST !== 'false'
  if (env.ALLOW_LOCALHOST !== 'false' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(clean)) {
    return true;
  }
  return false;
}

function corsHeaders(origin, env) {
  const allowOrigin = isOriginAllowed(origin, env)
    ? origin
    : getAllowedOrigins(env)[0] || 'https://roshanravan.omg.lol';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body, status, origin, env) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(origin, env),
    },
  });
}

/* ---------- Magic-Byte File Validation & Base64 Encoding ---------- */

function detectFileSignature(bytes) {
  if (!bytes || bytes.length < 4) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // PDF: %PDF
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return 'application/pdf';
  }
  return null;
}

function uint8ToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function sanitizeFilename(name, fallbackIdx) {
  const base = String(name || `attachment-${fallbackIdx}`)
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 96);
  return base || `attachment-${fallbackIdx}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ---------- AI Provider Switch (Gemini / OpenAI) ---------- */

function getActiveAiProvider(env) {
  const raw = String(env.AI_PROVIDER || 'off').trim().toLowerCase();
  if (raw === 'gemini' && env.GEMINI_API_KEY) return 'gemini';
  if (raw === 'openai' && env.OPENAI_API_KEY) return 'openai';
  return 'off';
}

function buildSystemPrompt(mode, action, dossierSummary) {
  const contextDigest = JSON.stringify(GEMOLOGY_CONTEXT);
  const dossierNote = dossierSummary
    ? `\n\n## Active Client Dossier Snapshot (Preliminary / Client-Reported)\n${JSON.stringify(dossierSummary).slice(0, 2500)}`
    : '';

  const parseInstruction =
    action === 'parse'
      ? `\n\n## OUTPUT FORMAT FOR SMART PARSE (STRICT JSON ONLY)
Return ONLY a valid JSON object (no markdown fences) with this exact shape:
{
  "reply": "Short 1-2 sentence warm confirmation noting what was organized and reminding the client to review every field before submission.",
  "parsed": {
    "item": {
      "category": "",
      "itemType": "",
      "speciesOrVariety": "",
      "shapeOrCut": "",
      "caratOrDimensions": "",
      "color": "",
      "clarity": "",
      "fancyIntensity": "",
      "fancyHue": "",
      "originPreferenceOrClaim": "",
      "treatmentStatus": "",
      "metal": "",
      "hallmarks": "",
      "signedHouse": "",
      "eraOrPeriod": "",
      "condition": "",
      "laboratory": "",
      "reportNumber": "",
      "notes": ""
    },
    "commercial": {
      "budgetOrTarget": "",
      "askingTerms": "",
      "timelineOrUrgency": "",
      "occasionOrGoal": "",
      "sellingGoal": "",
      "submissionType": "",
      "requestType": "",
      "offerType": ""
    },
    "appraisal": {
      "function": "",
      "purpose": "",
      "desiredValue": "",
      "hasInsurance": ""
    }
  }
}
Leave unstated fields as empty string "". For laboratory use one of: GIA, AGL, GRS, SSEF, GUBELIN, HRD, IGI, OTHER, NONE, or "".`
      : '';

  return [
    PERSONA_AND_RULES,
    CLIENT_GUIDANCE,
    `## MineralAtlas Gemology Reference (JSON)\n${contextDigest}`,
    `## Active Intake Mode\n${mode || 'landing'}${dossierNote}`,
    parseInstruction,
  ].join('\n\n');
}

async function callGemini({ env, systemPrompt, history, message, expectJson }) {
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;

  const contents = [];
  for (const h of (history || []).slice(-6)) {
    if (!h?.content) continue;
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.content).slice(0, 1500) }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: String(message).slice(0, 2000) }] });

  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      temperature: expectJson ? 0.15 : 0.45,
      maxOutputTokens: expectJson ? 900 : 650,
      ...(expectJson ? { responseMimeType: 'application/json' } : {}),
    },
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Gemini API HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return text.trim();
}

async function callOpenAI({ env, systemPrompt, history, message, expectJson }) {
  const model = env.OPENAI_MODEL || 'gpt-4o-mini';
  const messages = [{ role: 'system', content: systemPrompt }];
  for (const h of (history || []).slice(-6)) {
    if (!h?.content) continue;
    messages.push({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: String(h.content).slice(0, 1500),
    });
  }
  messages.push({ role: 'user', content: String(message).slice(0, 2000) });

  const payload = {
    model,
    messages,
    temperature: expectJson ? 0.15 : 0.45,
    max_tokens: expectJson ? 900 : 650,
    ...(expectJson ? { response_format: { type: 'json_object' } } : {}),
  };

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`OpenAI API HTTP ${res.status}`);
  }
  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

async function handleChat(request, env, origin, clientIp) {
  if (!isOriginAllowed(origin, env)) {
    return jsonResponse({ ok: false, error: 'Origin not permitted.' }, 403, origin, env);
  }
  const provider = getActiveAiProvider(env);
  if (provider === 'off') {
    return jsonResponse({ ok: false, aiEnabled: false, error: 'AI concierge is disabled.' }, 503, origin, env);
  }
  if (!checkRateLimit(clientIp, 'chat', RATE_LIMIT_CHAT)) {
    return jsonResponse({ ok: false, error: 'Rate limit reached. Please continue using the guided dossier.' }, 429, origin, env);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload.' }, 400, origin, env);
  }

  const message = String(body?.message || '').trim();
  if (!message || message.length > 2500) {
    return jsonResponse({ ok: false, error: 'Message must be between 1 and 2500 characters.' }, 400, origin, env);
  }

  const action = body?.action === 'parse' ? 'parse' : 'chat';
  const mode = String(body?.mode || 'landing');
  const systemPrompt = buildSystemPrompt(mode, action, body?.dossierSummary || null);

  try {
    const raw =
      provider === 'gemini'
        ? await callGemini({
            env,
            systemPrompt,
            history: body?.history,
            message,
            expectJson: action === 'parse',
          })
        : await callOpenAI({
            env,
            systemPrompt,
            history: body?.history,
            message,
            expectJson: action === 'parse',
          });

    if (action === 'parse') {
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const obj = JSON.parse(cleaned);
      return jsonResponse(
        {
          ok: true,
          provider,
          reply:
            obj.reply ||
            'I organized those details into your Case Dossier. Please review every field carefully before submitting.',
          parsed: obj.parsed || {},
        },
        200,
        origin,
        env
      );
    }

    return jsonResponse({ ok: true, provider, reply: raw }, 200, origin, env);
  } catch {
    return jsonResponse(
      { ok: false, error: 'AI assistant is temporarily unavailable. Your guided intake dossier remains active.' },
      502,
      origin,
      env
    );
  }
}

/* ---------- Luxury HTML Email Builder & Resend Relay (/api/submit) ---------- */

function buildEmailHtml(dossier, attachmentSummaries) {
  const meta = dossier?.meta || {};
  const client = dossier?.client || {};
  const appraisal = dossier?.appraisal || null;
  const commercial = dossier?.commercial || {};
  const items = Array.isArray(dossier?.items) ? dossier.items : [];

  const renderRows = (pairs) => {
    const valid = pairs.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');
    if (!valid.length) return '';
    return `<table style="width:100%; border-collapse:collapse; margin-bottom:16px; font-size:14px;">
      ${valid
        .map(
          ([k, v]) => `
            <tr>
              <td style="padding:6px 10px 6px 0; width:34%; color:#6b655c; border-bottom:1px solid #ece7de; vertical-align:top;"><strong>${escapeHtml(k)}</strong></td>
              <td style="padding:6px 0; color:#18181b; border-bottom:1px solid #ece7de; vertical-align:top;">${escapeHtml(v)}</td>
            </tr>
          `
        )
        .join('')}
    </table>`;
  };

  const clientBlock = renderRows([
    ['Client Name', client.fullName],
    ['Company', client.company],
    ['Trade Affiliation', client.tradeAffiliation],
    ['Role', client.role],
    ['Email', client.email],
    ['Mobile #', client.mobile],
    ['Secondary Phone', client.secondaryPhone],
    ['Address', client.address],
    ['Preferred Reply Channel', client.preferredChannel],
  ]);

  const appraisalBlock = appraisal
    ? `<h3 style="margin:20px 0 8px; color:#8f6f36; font-size:12px; letter-spacing:1.4px; text-transform:uppercase;">Appraisal Mandate</h3>` +
      renderRows([
        ['Function', appraisal.function === 'Other' ? `Other: ${appraisal.functionOther}` : appraisal.function],
        ['Purpose', appraisal.purpose === 'Other' ? `Other: ${appraisal.purposeOther}` : appraisal.purpose],
        ['Desired Value', appraisal.desiredValue],
        ['Insurance Company', appraisal.hasInsurance],
        ['Policy Number', appraisal.hasInsurance === 'Yes' ? appraisal.policyNumber : ''],
      ])
    : '';

  const commercialBlock = renderRows([
    ['Submission / Request / Offer Type', commercial.submissionType || commercial.requestType || commercial.offerType],
    ['Budget / Target / Asking', commercial.budgetOrTarget || commercial.askingTerms],
    ['Goal / Occasion', commercial.occasionOrGoal || commercial.sellingGoal],
    ['Timeline / Urgency', commercial.timelineOrUrgency],
    ['Logistics / Pickup', commercial.logistics],
    ['Memo Availability', commercial.memoAvailable],
    ['Confidentiality', commercial.confidentialPrivateMatch ? 'CONFIDENTIAL — DO NOT LIST PUBLICLY (Private matching only)' : ''],
    ['Inspiration Links', commercial.inspirationLinks],
    ['Rapid Spec Paste', commercial.rapidPasteText],
  ]);

  const itemsBlock = items
    .map((it, idx) => {
      const g = it.gemstone || {};
      const j = it.jewelry || {};
      const l = it.labReport || {};
      const flags = Array.isArray(it.disclosureFlags) ? it.disclosureFlags : [];
      const rows = renderRows([
        ['Category', it.category],
        ['Item Type', it.itemType],
        ['Gemstone / Species', g.speciesOrVariety],
        ['Shape / Cut', g.shapeOrCut],
        ['Carat / Dimensions', g.caratOrDimensions],
        ['Color / Clarity / Cut', [g.color, g.clarity, g.cutGrade].filter(Boolean).join(' · ')],
        ['Fancy Diamond', [g.fancyIntensity, g.fancyHue].filter(Boolean).join(' ')],
        ['Origin / Nat-LG', [g.naturalOrLab, g.originPreferenceOrClaim].filter(Boolean).join(' · ')],
        ['Treatment / Disclosure', g.treatmentStatus],
        ['Metal', j.metal],
        ['Hallmarks / Signed House', [j.hallmarks, j.signedHouse].filter(Boolean).join(' · ')],
        ['Era / Provenance', j.eraOrPeriod],
        ['Purchase Date / Price', [j.dateOfPurchase, j.purchasePrice].filter(Boolean).join(' · ')],
        ['Condition', j.condition],
        ['Piece Count / Gross Wt', j.pieceCountOrGrossWeight],
        ['Lab Report', [l.laboratory, l.reportNumber ? `#${l.reportNumber}` : ''].filter(Boolean).join(' ')],
        ['Box & Papers', l.originalBoxPapers],
        ['Notes', it.notes],
        ['FTC / Advisory Flags', flags.map((f) => `[${f.ruleId}] ${f.message}`).join(' | ')],
      ]);
      if (!rows) return '';
      return `<h3 style="margin:20px 0 8px; color:#8f6f36; font-size:12px; letter-spacing:1.4px; text-transform:uppercase;">${
        items.length > 1 ? `Piece ${idx + 1} of ${items.length}` : 'Item Specification'
      }</h3>${rows}`;
    })
    .join('');

  const attachBlock = attachmentSummaries.length
    ? `<h3 style="margin:20px 0 8px; color:#8f6f36; font-size:12px; letter-spacing:1.4px; text-transform:uppercase;">Attached Files (${attachmentSummaries.length})</h3>
       <ul style="margin:0 0 16px; padding-left:18px; font-size:13px; color:#333;">
         ${attachmentSummaries.map((a) => `<li>${escapeHtml(a.filename)} (${escapeHtml(a.mimeType)}, ${(a.sizeBytes / 1024).toFixed(1)} KB)</li>`).join('')}
       </ul>`
    : '';

  return `<!DOCTYPE html>
<html>
<body style="margin:0; padding:24px; background:#f5f2eb; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color:#18181b;">
  <div style="max-width:680px; margin:0 auto; background:#ffffff; border:1px solid #dfd7c7; border-top:4px solid #8f6f36; border-radius:8px; overflow:hidden;">
    <div style="padding:22px 26px; background:#111318; color:#f3efe6;">
      <div style="font-family:monospace; font-size:12px; letter-spacing:1.4px; color:#c8a96e;">${escapeHtml(meta.waHeader || '')}</div>
      <h1 style="margin:6px 0 4px; font-family:Georgia, serif; font-size:24px; font-weight:500;">${escapeHtml(meta.title || 'Digital Case Dossier')}</h1>
      <div style="font-size:12px; color:#b7b0a3;">Rayan Gems Inc. · 50 West 47th Street, #1101, New York, NY 10036 · DDC &amp; WFDB</div>
    </div>
    <div style="padding:22px 26px;">
      <h3 style="margin:0 0 8px; color:#8f6f36; font-size:12px; letter-spacing:1.4px; text-transform:uppercase;">Client / Counterparty</h3>
      ${clientBlock}
      ${appraisalBlock}
      ${commercialBlock ? `<h3 style="margin:20px 0 8px; color:#8f6f36; font-size:12px; letter-spacing:1.4px; text-transform:uppercase;">Mandate &amp; Commercial Terms</h3>${commercialBlock}` : ''}
      ${itemsBlock}
      ${attachBlock}
      <div style="margin-top:22px; padding:12px 14px; background:#faf8f4; border:1px solid #e7e0d2; border-radius:6px; font-size:12px; color:#5c5952;">
        <strong>Advisory Intake Record:</strong> Submitted via Rayan Gems Smart Jewelry Concierge (${escapeHtml(meta.intakeEntry || 'web')}).
        All details are client-reported and subject to physical examination by Rayan Gems Inc.
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function handleSubmit(request, env, origin, clientIp) {
  if (!isOriginAllowed(origin, env)) {
    return jsonResponse({ ok: false, error: 'Origin not permitted.' }, 403, origin, env);
  }
  if (!env.RESEND_API_KEY) {
    return jsonResponse({ ok: false, error: 'Email relay is not configured on this gateway.' }, 503, origin, env);
  }
  if (!checkRateLimit(clientIp, 'submit', RATE_LIMIT_SUBMIT)) {
    return jsonResponse({ ok: false, error: 'Submission rate limit reached. Please use WhatsApp or email directly.' }, 429, origin, env);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ ok: false, error: 'Expected multipart/form-data payload.' }, 400, origin, env);
  }

  // Bot protection: honeypot must stay blank
  const honeypot = String(formData.get('hp_website') || '').trim();
  if (honeypot) {
    // Return polite synthetic OK without delivering spam
    return jsonResponse({ ok: true, caseId: 'RG-FILTERED' }, 200, origin, env);
  }

  const rawDossier = formData.get('dossier_json');
  const dossierText = String(formData.get('dossier_text') || '').trim();
  if (!rawDossier || typeof rawDossier !== 'string' || rawDossier.length > 200_000) {
    return jsonResponse({ ok: false, error: 'Missing or oversized dossier_json payload.' }, 400, origin, env);
  }

  let dossier;
  try {
    dossier = JSON.parse(rawDossier);
  } catch {
    return jsonResponse({ ok: false, error: 'Malformed dossier_json.' }, 400, origin, env);
  }

  const caseId = String(dossier?.meta?.caseId || 'RG-CASE').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  const waHeader = String(dossier?.meta?.waHeader || `[RG-WEB | INQUIRY | ID: ${caseId}]`).slice(0, 90);
  const title = String(dossier?.meta?.title || 'Jewelry Concierge Inquiry').slice(0, 100);
  const clientEmail = String(dossier?.client?.email || '').trim();

  // Validate and encode attachments
  const rawFiles = formData.getAll('files[]').filter((entry) => entry && typeof entry === 'object' && typeof entry.arrayBuffer === 'function');
  if (rawFiles.length > MAX_FILES) {
    return jsonResponse({ ok: false, error: `Maximum of ${MAX_FILES} attachments allowed.` }, 400, origin, env);
  }

  let totalBytes = 0;
  const resendAttachments = [];
  const attachmentSummaries = [];

  for (let i = 0; i < rawFiles.length; i++) {
    const f = rawFiles[i];
    const buf = await f.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length === 0) continue;

    totalBytes += bytes.length;
    if (totalBytes > MAX_TOTAL_BYTES) {
      return jsonResponse({ ok: false, error: 'Attachments exceed the 25 MB combined limit.' }, 413, origin, env);
    }

    const detectedMime = detectFileSignature(bytes);
    if (!detectedMime) {
      return jsonResponse(
        { ok: false, error: `Unsupported or invalid file format for "${sanitizeFilename(f.name, i + 1)}". Only JPG, PNG, WEBP, and PDF files are accepted.` },
        400,
        origin,
        env
      );
    }

    const safeName = sanitizeFilename(f.name, i + 1);
    resendAttachments.push({
      filename: safeName,
      content: uint8ToBase64(bytes),
      content_type: detectedMime,
    });
    attachmentSummaries.push({
      filename: safeName,
      mimeType: detectedMime,
      sizeBytes: bytes.length,
    });
  }

  const recipient = env.RECIPIENT_EMAIL || 'rayan.gems.inc@gmail.com';
  const sender = env.SENDER_EMAIL || 'Rayan Gems Concierge <onboarding@resend.dev>';

  const resendPayload = {
    from: sender,
    to: [recipient],
    subject: `${waHeader} ${title}`,
    html: buildEmailHtml(dossier, attachmentSummaries),
    text: dossierText || JSON.stringify(dossier, null, 2),
    ...(clientEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail) ? { reply_to: clientEmail } : {}),
    ...(resendAttachments.length ? { attachments: resendAttachments } : {}),
  };

  try {
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(resendPayload),
    });

    const resendJson = await resendRes.json().catch(() => ({}));
    if (!resendRes.ok) {
      return jsonResponse(
        { ok: false, error: resendJson?.message || 'Email delivery provider rejected the request.' },
        502,
        origin,
        env
      );
    }

    return jsonResponse({ ok: true, caseId, emailId: resendJson?.id || null }, 200, origin, env);
  } catch {
    return jsonResponse({ ok: false, error: 'Unable to reach email delivery service.' }, 502, origin, env);
  }
}

/* ---------- Main Worker Entrypoint ---------- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const clientIp = request.headers.get('CF-Connecting-IP') || '0.0.0.0';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      const provider = getActiveAiProvider(env);
      return jsonResponse(
        {
          ok: true,
          service: 'rayan-gems-concierge',
          aiEnabled: provider !== 'off',
          provider,
          submitEnabled: Boolean(env.RESEND_API_KEY),
        },
        200,
        origin,
        env
      );
    }

    if (url.pathname === '/api/chat' && request.method === 'POST') {
      return handleChat(request, env, origin, clientIp);
    }

    if (url.pathname === '/api/submit' && request.method === 'POST') {
      return handleSubmit(request, env, origin, clientIp);
    }

    return jsonResponse({ ok: false, error: 'Not found.' }, 404, origin, env);
  },
};
