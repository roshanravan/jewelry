/**
 * Rayan Gems Inc. — Smart Jewelry Concierge Cloudflare Worker Gateway (v2.2)
 *
 * Endpoints:
 *   GET  /api/health   -> Public capability status (never exposes secrets)
 *   POST /api/chat     -> Dual-API AI Concierge (Gemini / OpenAI) + Smart Parse + action:"ocr_lab"
 *   POST /api/ocr-lab  -> Opt-in Multimodal Gemological Lab Report OCR (GIA/AGL/GRS/SSEF/Gübelin/HRD/IGI)
 *   POST /api/submit   -> Hardened Resend email + attachments + MineralAtlas dossier_${caseId}.json bridge
 *
 * Security Invariants:
 *   - All secrets (RESEND_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, TURNSTILE_SECRET_KEY)
 *     live ONLY in Cloudflare encrypted Worker Secrets.
 *   - Zero client PII, photos, or certificates are stored in KV, R2, or GitHub.
 *   - Strict CORS Origin check, optional Turnstile verification (graceful fallback when unset),
 *     honeypot guard, per-IP rate limiting, file size/count caps, and binary magic-byte validation.
 */

import PERSONA_AND_RULES from '../concierge-brain/persona_and_rules.md';
import CLIENT_GUIDANCE from '../concierge-brain/client_guidance.md';
import LAB_OCR_RULES from '../concierge-brain/lab_ocr_rules.md';
import GEMOLOGY_CONTEXT from '../concierge-brain/gemology_context.json';
import {
  loadSharedScannerRules,
  parseModelJsonResponse,
  normalizeLabExtraction,
  runWorkersAiWithFallback,
  getConciergeManifest,
} from './lib/lab-scanner.js';
import { getBundledSharedBrainCatalog } from './lib/shared-brain.js';
import { resolveResendFromAddress } from './lib/resend-sender.js';

const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB safely under Resend's 40 MB email limit
const MAX_OCR_BYTES = 6 * 1024 * 1024;    // 6 MB cap per Lab Report OCR scan
const RATE_WINDOW_MS = 10 * 60 * 1000;    // 10-minute sliding window
const RATE_LIMIT_CHAT = 30;               // 30 AI turns per IP / 10 min
const RATE_LIMIT_OCR = 12;                // 12 OCR scans per IP / 10 min
const RATE_LIMIT_SUBMIT = 8;              // 8 dossier submissions per IP / 10 min
const CHAT_SESSION_TTL_SEC = 20 * 60;     // 20-minute HMAC chat session pass TTL
const CHAT_SESSION_MAX_TURNS = 25;        // Strict per-session turn cap

const OCR_PROVENANCE_DISCLAIMER =
  'Preliminary AI extraction — please verify every field against the original report. Physical inspection and independent laboratory verification by Rayan Gems Inc. are always required; zero binding online valuations.';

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
  if (rateBuckets.size > 2000) {
    for (const [k, v] of rateBuckets) {
      if (!v.length || now - v[v.length - 1] > RATE_WINDOW_MS) rateBuckets.delete(k);
    }
  }
  return true;
}

/* ---------- CORS & Origin Validation ---------- */

function getAllowedOrigins(env) {
  return (env.ALLOWED_ORIGIN || 'https://roshanravan.omg.lol')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function isOriginAllowed(origin, env) {
  if (!origin) return false;
  const clean = origin.replace(/\/+$/, '');
  if (getAllowedOrigins(env).includes(clean)) return true;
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

/* ---------- Optional Cloudflare Turnstile Verification ---------- */

async function verifyTurnstile(token, clientIp, env) {
  const secret = String(env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret) {
    // Graceful fallback to honeypot + rate limiting when Turnstile secret is not configured
    return { ok: true, bypassed: true };
  }
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      code: 'TURNSTILE_MISSING',
      turnstileErrors: ['missing-input-response'],
      error: 'Anti-bot verification token is missing. Please retry or refresh.',
    };
  }
  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', cleanToken);
    if (clientIp && clientIp !== '0.0.0.0') form.set('remoteip', clientIp);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      const codes = Array.isArray(data['error-codes']) ? data['error-codes'].slice(0, 4) : ['verification-failed'];
      const isExpired = codes.includes('timeout-or-duplicate');
      return {
        ok: false,
        code: isExpired ? 'TURNSTILE_EXPIRED' : 'TURNSTILE_FAILED',
        turnstileErrors: codes,
        error: isExpired
          ? 'Verification token expired—refreshing automatically.'
          : 'Anti-bot verification failed. Please retry or use WhatsApp Concierge.',
      };
    }
    return { ok: true, bypassed: false };
  } catch {
    return {
      ok: false,
      code: 'TURNSTILE_UNAVAILABLE',
      turnstileErrors: ['siteverify-network-error'],
      error: 'Unable to complete anti-bot verification right now.',
    };
  }
}

/* ---------- Short-Lived HMAC-SHA256 Origin + IP-Bound Chat Session Pass ---------- */

const sessionTurnCounts = new Map();

function toBase64Url(bytes) {
  return uint8ToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return base64ToUint8(`${padded}${'='.repeat(padLen)}`);
}

function getChatSigningSecret(env) {
  const base = String(env.CHAT_SESSION_SECRET || env.TURNSTILE_SECRET_KEY || '').trim();
  return base ? `rg-chat-session-v1:${base}` : '';
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function computeIpHash(clientIp, secret) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${secret}|ip|${clientIp || '0.0.0.0'}`)
  );
  return Array.from(new Uint8Array(digest).subarray(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function issueChatSessionPass(origin, clientIp, env) {
  const secret = getChatSigningSecret(env);
  if (!secret) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + CHAT_SESSION_TTL_SEC;
  const nonceBytes = new Uint8Array(9);
  crypto.getRandomValues(nonceBytes);

  const payload = {
    v: 1,
    o: String(origin || '').replace(/\/+$/, ''),
    ih: await computeIpHash(clientIp, secret),
    jti: toBase64Url(nonceBytes),
    iat: nowSec,
    exp: expSec,
  };

  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));

  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: expSec * 1000,
    ttlSeconds: CHAT_SESSION_TTL_SEC,
  };
}

async function verifyChatSessionPass(token, origin, clientIp, env) {
  const secret = getChatSigningSecret(env);
  if (!secret || !token || typeof token !== 'string') {
    return { ok: false, reason: 'missing' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 2) return { ok: false, reason: 'malformed' };

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64 || payloadB64.length > 1024 || sigB64.length > 128) {
    return { ok: false, reason: 'malformed' };
  }

  try {
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const validSig = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      new TextEncoder().encode(payloadB64)
    );
    if (!validSig) return { ok: false, reason: 'bad_signature' };

    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload?.v !== 1 || !payload?.exp || nowSec >= payload.exp) {
      return { ok: false, reason: 'expired' };
    }
    const cleanOrigin = String(origin || '').replace(/\/+$/, '');
    if (payload.o !== cleanOrigin) {
      return { ok: false, reason: 'origin_mismatch' };
    }
    const expectedIpHash = await computeIpHash(clientIp, secret);
    if (payload.ih !== expectedIpHash) {
      return { ok: false, reason: 'ip_mismatch' };
    }

    // Enforce per-session turn cap (soft isolate map, zero KV cost)
    const jti = String(payload.jti || sigB64.slice(0, 16));
    const rec = sessionTurnCounts.get(jti) || { count: 0, exp: payload.exp };
    if (rec.count >= CHAT_SESSION_MAX_TURNS) {
      return { ok: false, reason: 'turn_limit' };
    }
    rec.count += 1;
    sessionTurnCounts.set(jti, rec);
    if (sessionTurnCounts.size > 2000) {
      for (const [k, v] of sessionTurnCounts) {
        if (nowSec >= v.exp) sessionTurnCounts.delete(k);
      }
    }

    return { ok: true, expiresAt: payload.exp * 1000, turnsUsed: rec.count };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

async function handleSessionIssue(request, env, origin, clientIp) {
  if (!isOriginAllowed(origin, env)) {
    return jsonResponse({ ok: false, error: 'Origin not permitted.' }, 403, origin, env);
  }
  if (!checkRateLimit(clientIp, 'session', RATE_LIMIT_CHAT)) {
    return jsonResponse({ ok: false, error: 'Rate limit reached.' }, 429, origin, env);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload.' }, 400, origin, env);
  }
  const tsCheck = await verifyTurnstile(body?.cf_turnstile_token, clientIp, env);
  if (!tsCheck.ok) {
    return jsonResponse(
      { ok: false, code: tsCheck.code, turnstileErrors: tsCheck.turnstileErrors, error: tsCheck.error },
      403,
      origin,
      env
    );
  }
  const issued = await issueChatSessionPass(origin, clientIp, env);
  return jsonResponse(
    {
      ok: true,
      chatSessionToken: issued?.token || null,
      chatSessionExpiresAt: issued?.expiresAt || null,
      ttlSeconds: issued?.ttlSeconds || 0,
    },
    200,
    origin,
    env
  );
}

/* ---------- Magic-Byte File Validation & Safe Base64 Encoding ---------- */

function detectFileSignature(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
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

function base64ToUint8(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function utf8ToBase64(str) {
  return uint8ToBase64(new TextEncoder().encode(str));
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

let cachedDiscoveredGeminiModel = null;

async function discoverActiveGeminiModel(apiKey) {
  if (cachedDiscoveredGeminiModel) return cachedDiscoveredGeminiModel;
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const candidates = (data?.models || []).filter(
      (m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /flash/i.test(m.name || '') &&
        !/audio|tts|image|exp|thinking|embedding/i.test(m.name || '')
    );
    // Prefer latest stable 2.5 / 3.x flash model
    candidates.sort((a, b) => String(b.name).localeCompare(String(a.name)));
    const picked = candidates[0]?.name?.replace(/^models\//, '') || null;
    if (picked) cachedDiscoveredGeminiModel = picked;
    return picked;
  } catch {
    return null;
  }
}

async function getGeminiCandidateModels(env, apiKey) {
  const primary = String(env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const list = [
    primary,
    cachedDiscoveredGeminiModel,
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-flash-latest',
    'gemini-2.0-flash',
  ].filter(Boolean);
  return [...new Set(list)];
}

async function callGemini({ env, systemPrompt, history, message, expectJson }) {
  const apiKey = String(env.GEMINI_API_KEY || '').trim();
  const modelsToTry = await getGeminiCandidateModels(env, apiKey);

  const contents = [];
  for (const h of (history || []).slice(-6)) {
    if (!h?.content) continue;
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.content).slice(0, 1500) }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: String(message).slice(0, 2000) }] });

  const tryModel = async (model) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const payload = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: expectJson ? 0.15 : 0.4,
        maxOutputTokens: expectJson ? 1024 : 900,
        ...(expectJson ? { responseMimeType: 'application/json' } : {}),
        ...(model.startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    const text = (data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '').trim();
    return text ? { ok: true, text } : { ok: false, status: 500, empty: true };
  };

  let lastStatus = 502;
  for (const model of modelsToTry) {
    let r;
    try {
      r = await tryModel(model);
    } catch {
      r = { ok: false, status: 504 };
    }
    if (r.ok) {
      cachedDiscoveredGeminiModel = model;
      return r.text;
    }
    lastStatus = r.status;
    if (![400, 404, 429, 500, 503, 504].includes(r.status) && !r.empty) {
      throw new Error(`GEMINI_HTTP_${r.status}`);
    }
  }

  // Self-healing discovery fallback if all static model names returned 404
  const discovered = await discoverActiveGeminiModel(apiKey);
  if (discovered && !modelsToTry.includes(discovered)) {
    const r = await tryModel(discovered);
    if (r.ok) return r.text;
    lastStatus = r.status;
  }
  throw new Error(`GEMINI_HTTP_${lastStatus}`);
}

async function callOpenAI({ env, systemPrompt, history, message, expectJson }) {
  const apiKey = String(env.OPENAI_API_KEY || '').trim();
  const model = String(env.OPENAI_MODEL || 'gpt-4o-mini').trim();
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
    temperature: expectJson ? 0.15 : 0.4,
    max_tokens: expectJson ? 1024 : 900,
    ...(expectJson ? { response_format: { type: 'json_object' } } : {}),
  };

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`OPENAI_HTTP_${res.status}`);
  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

/* ---------- Opt-In Lab Report OCR (Shared Rules + Workers AI / Gemini / OpenAI) ---------- */

async function callGeminiLabOcr({ env, mimeType, base64Data, extractedText = '', systemPrompt = LAB_OCR_RULES }) {
  const apiKey = String(env.GEMINI_API_KEY || '').trim();
  const modelsToTry = await getGeminiCandidateModels(env, apiKey);
  const hasText = String(extractedText || '').trim().length >= 40;
  const userText = hasText
    ? `Embedded PDF certificate text (verbatim source of truth for strings/clarity):\n${String(extractedText).slice(0, 6000)}\n\nUse the attached Page 1 image to verify diagram-only values (GIA crown horizontal bar = table_pct, vertical table-to-culet line = depth_pct, girdle, culet) and confirm this is a lab certificate. Return ONLY strict JSON.`
    : 'Inspect this uploaded file. If it is an official gemological laboratory certificate, transcribe ONLY visibly printed certificate fields into strict JSON. If it is a jewelry or gemstone photo, refuse OCR and set isLabCertificate to false.';

  const tryOcrModel = async (model) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const payload = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            { text: userText },
            {
              inlineData: {
                mimeType,
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.05,
        maxOutputTokens: 1280,
        responseMimeType: 'application/json',
        ...(model.startsWith('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    const text = (data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '').trim();
    return text ? { ok: true, text } : { ok: false, status: 500, empty: true };
  };

  let lastStatus = 502;
  for (const model of modelsToTry) {
    let r;
    try {
      r = await tryOcrModel(model);
    } catch {
      r = { ok: false, status: 504 };
    }
    if (r.ok) {
      cachedDiscoveredGeminiModel = model;
      return r.text;
    }
    lastStatus = r.status;
    if (![400, 404, 429, 500, 503, 504].includes(r.status) && !r.empty) {
      throw new Error(`GEMINI_OCR_HTTP_${r.status}`);
    }
  }
  const discovered = await discoverActiveGeminiModel(apiKey);
  if (discovered && !modelsToTry.includes(discovered)) {
    const r = await tryOcrModel(discovered);
    if (r.ok) return r.text;
    lastStatus = r.status;
  }
  throw new Error(`GEMINI_OCR_HTTP_${lastStatus}`);
}

async function callOpenAILabOcr({ env, mimeType, base64Data, extractedText = '', systemPrompt = LAB_OCR_RULES }) {
  if (mimeType === 'application/pdf') {
    throw new Error('PDF_UNSUPPORTED_ON_OPENAI');
  }
  const model = env.OPENAI_MODEL || 'gpt-4o-mini';
  const hasText = String(extractedText || '').trim().length >= 40;
  const userText = hasText
    ? `Embedded PDF certificate text (verbatim source of truth for strings/clarity):\n${String(extractedText).slice(0, 6000)}\n\nUse the attached Page 1 image to verify diagram-only values (GIA crown horizontal bar = table_pct, vertical table-to-culet line = depth_pct, girdle, culet). Return ONLY strict JSON.`
    : 'Inspect this uploaded file. If it is an official gemological laboratory certificate, transcribe ONLY visibly printed fields into strict JSON. If it is a jewelry or gemstone photo, set isLabCertificate to false.';

  const payload = {
    model,
    temperature: 0.05,
    max_tokens: 1280,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userText },
          {
            type: 'image_url',
            image_url: {
              url: `data:${mimeType};base64,${base64Data}`,
            },
          },
        ],
      },
    ],
  };

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`OPENAI_OCR_HTTP_${res.status}`);
  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

async function runLabOcrFlow({
  bytes,
  extractedText = '',
  extractionMode = '',
  env,
  origin,
  provider,
}) {
  if (!bytes || bytes.length === 0) {
    return jsonResponse({ ok: false, code: 'OCR_EMPTY_FILE', error: 'Empty file uploaded for Lab Report scan.' }, 400, origin, env);
  }
  if (bytes.length > MAX_OCR_BYTES) {
    return jsonResponse(
      {
        ok: false,
        code: 'OCR_PAYLOAD_TOO_LARGE',
        payloadBytes: bytes.length,
        error: `Lab report scan image (${(bytes.length / (1024 * 1024)).toFixed(1)} MB) exceeds the 6 MB OCR scan limit. You can still attach the original file normally.`,
      },
      413,
      origin,
      env
    );
  }
  const detectedMime = detectFileSignature(bytes);
  if (!detectedMime) {
    return jsonResponse(
      { ok: false, code: 'OCR_UNSUPPORTED_FORMAT', error: 'Unsupported file format. Upload a JPG, PNG, WEBP, or PDF lab report.' },
      400,
      origin,
      env
    );
  }

  const { rules, source: rulesSource } = await loadSharedScannerRules(env);
  const systemPrompt = String(rules?.extraction_prompt || LAB_OCR_RULES);
  const base64Data = uint8ToBase64(bytes);
  const cleanText = String(extractedText || '').trim().slice(0, 12000);
  const resolvedMode =
    extractionMode || (cleanText.length >= 40 ? 'hybrid_text_plus_vision' : 'vision_only');

  let usedProvider = '';
  let usedModel = '';
  let parseResult = null;
  const attemptErrors = [];

  // Tier 1: Cloudflare Workers AI (Gemma 4 26B primary -> Llama 3.2 11B Vision with 5016 auto-agree fallback)
  if (env.AI && typeof env.AI.run === 'function' && detectedMime !== 'application/pdf') {
    try {
      const cfOut = await runWorkersAiWithFallback({
        aiBinding: env.AI,
        rules,
        extractedText: cleanText,
        imageBase64: base64Data,
        imageBytes: bytes,
        mimeType: detectedMime,
      });
      usedProvider = cfOut.provider;
      usedModel = cfOut.model;
      parseResult = cfOut.parseResult;
    } catch (cfErr) {
      attemptErrors.push(`workers-ai: ${cfErr?.message || 'failed'}`);
    }
  }

  // Tier 2: Gemini / OpenAI failover when Workers AI is unbound, failed, or raw PDF arrived
  if (!parseResult || !parseResult.ok) {
    const canGemini = Boolean(String(env.GEMINI_API_KEY || '').trim());
    const canOpenAI = detectedMime !== 'application/pdf' && Boolean(String(env.OPENAI_API_KEY || '').trim());
    const order = provider === 'openai' ? ['openai', 'gemini'] : ['gemini', 'openai'];

    for (const p of order) {
      if (p === 'gemini' && canGemini) {
        try {
          const raw = await callGeminiLabOcr({
            env,
            mimeType: detectedMime,
            base64Data,
            extractedText: cleanText,
            systemPrompt,
          });
          const pr = parseModelJsonResponse(raw);
          usedProvider = 'gemini';
          usedModel = cachedDiscoveredGeminiModel || env.GEMINI_MODEL || 'gemini-2.5-flash';
          parseResult = pr;
          if (pr.ok) break;
          attemptErrors.push(`gemini-parse: ${pr.parseError}`);
        } catch (gErr) {
          attemptErrors.push(`gemini: ${gErr?.message || 'failed'}`);
        }
      } else if (p === 'openai' && canOpenAI) {
        try {
          const raw = await callOpenAILabOcr({
            env,
            mimeType: detectedMime,
            base64Data,
            extractedText: cleanText,
            systemPrompt,
          });
          const pr = parseModelJsonResponse(raw);
          usedProvider = 'openai';
          usedModel = env.OPENAI_MODEL || 'gpt-4o-mini';
          parseResult = pr;
          if (pr.ok) break;
          attemptErrors.push(`openai-parse: ${pr.parseError}`);
        } catch (oErr) {
          attemptErrors.push(`openai: ${oErr?.message || 'failed'}`);
        }
      }
    }
  }

  // Normalize (also merges deterministic embedded PDF text safeguards when present)
  const normalized = normalizeLabExtraction(
    parseResult || { ok: false, parseError: attemptErrors.join(' | ') || 'All OCR providers failed', preview: '' },
    cleanText,
    rules
  );

  // If zero fields extracted and all providers errored with no text fallback, return clean warning payload
  if (normalized.status === 'warning' && !normalized.diagnosticReason && attemptErrors.length) {
    normalized.diagnosticReason = attemptErrors.join(' | ').slice(0, 260);
  }

  return jsonResponse(
    {
      ok: true,
      provider: usedProvider || (cleanText ? 'deterministic-text' : 'none'),
      model: usedModel || '',
      rulesSource,
      schemaVersion: rules?.schema_version || '1.0.0',
      extractionMode: resolvedMode,
      payloadBytes: bytes.length,
      provenance: 'certificate_stated',
      disclaimer: rules?.human_authority_notice || OCR_PROVENANCE_DISCLAIMER,
      ...normalized,
    },
    200,
    origin,
    env
  );
}

async function handleOcrLabMultipart(request, env, origin, clientIp) {
  if (!isOriginAllowed(origin, env)) {
    return jsonResponse({ ok: false, error: 'Origin not permitted.' }, 403, origin, env);
  }
  const provider = getActiveAiProvider(env);
  const hasWorkersAi = Boolean(env.AI && typeof env.AI.run === 'function');
  if (provider === 'off' && !hasWorkersAi) {
    return jsonResponse({ ok: false, ocrEnabled: false, error: 'Lab OCR is disabled.' }, 503, origin, env);
  }
  if (!checkRateLimit(clientIp, 'ocr', RATE_LIMIT_OCR)) {
    return jsonResponse({ ok: false, error: 'OCR rate limit reached. Please enter specs manually or attach the report.' }, 429, origin, env);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ ok: false, error: 'Expected multipart/form-data payload.' }, 400, origin, env);
  }

  const tsCheck = await verifyTurnstile(formData.get('cf_turnstile_token'), clientIp, env);
  if (!tsCheck.ok) {
    return jsonResponse(
      { ok: false, code: tsCheck.code, turnstileErrors: tsCheck.turnstileErrors, error: tsCheck.error },
      403,
      origin,
      env
    );
  }

  const file = formData.get('file');
  if (!file || typeof file !== 'object' || typeof file.arrayBuffer !== 'function') {
    return jsonResponse({ ok: false, error: 'Please select a lab report PDF or image to scan.' }, 400, origin, env);
  }

  const extractedText = String(formData.get('extracted_text') || '').slice(0, 12000);
  const extractionMode = String(formData.get('extraction_mode') || '').slice(0, 40);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return runLabOcrFlow({ bytes, extractedText, extractionMode, env, origin, provider });
}

/* ---------- Strict Smart-Parse Allowlist & Spec Detection ---------- */

const PARSE_ITEM_ALLOWLIST = [
  'category',
  'itemType',
  'speciesOrVariety',
  'shapeOrCut',
  'caratOrDimensions',
  'color',
  'clarity',
  'fancyIntensity',
  'fancyHue',
  'originPreferenceOrClaim',
  'treatmentStatus',
  'metal',
  'hallmarks',
  'signedHouse',
  'eraOrPeriod',
  'condition',
  'laboratory',
  'reportNumber',
  'notes',
];

const PARSE_COMMERCIAL_ALLOWLIST = [
  'budgetOrTarget',
  'askingTerms',
  'timelineOrUrgency',
  'occasionOrGoal',
  'sellingGoal',
  'submissionType',
  'requestType',
  'offerType',
];

const PARSE_APPRAISAL_ALLOWLIST = ['function', 'purpose', 'desiredValue', 'hasInsurance'];

function sanitizeParsedDossier(rawParsed) {
  const safe = { item: {}, commercial: {}, appraisal: {} };
  if (!rawParsed || typeof rawParsed !== 'object') return safe;

  const copyAllowed = (src, allowlist, dst) => {
    if (!src || typeof src !== 'object') return;
    for (const key of allowlist) {
      const val = src[key];
      if (typeof val === 'string' && val.trim()) {
        dst[key] = val.trim().slice(0, 260);
      }
    }
  };

  copyAllowed(rawParsed.item, PARSE_ITEM_ALLOWLIST, safe.item);
  copyAllowed(rawParsed.commercial, PARSE_COMMERCIAL_ALLOWLIST, safe.commercial);
  copyAllowed(rawParsed.appraisal, PARSE_APPRAISAL_ALLOWLIST, safe.appraisal);

  // Normalize laboratory code strictly to supported enum
  if (safe.item.laboratory) {
    const norm = safe.item.laboratory.toUpperCase().replace('Ü', 'U').trim();
    const validLabs = new Set(['GIA', 'AGL', 'GRS', 'SSEF', 'GUBELIN', 'HRD', 'IGI', 'OTHER', 'NONE']);
    safe.item.laboratory = validLabs.has(norm) ? norm : '';
  }

  return safe;
}

/**
 * Lightweight deterministic check for whether a client's chat turn contains
 * structured jewelry/gem specs that can be offered for one-click "Apply to Dossier".
 */
function messageContainsStructuredSpecs(message, mode) {
  if (!mode || mode === 'landing') return false;
  const text = String(message || '');
  if (text.length < 18) return false;
  const signals = [
    /\b\d+(?:\.\d+)?\s*(?:ct|carat|carats|mm|grams?|g)\b/i,
    /\b(?:gia|agl|grs|ssef|g[uü]belin|hrd|igi)\b/i,
    /\b(?:platinum|pt950|pt900|18k|14k|22k|750|585|cartier|tiffany|van\s+cleef|bulgari|harry\s+winston|david\s+webb|art\s+deco|victorian|edwardian)\b/i,
    /\b(?:vvs1|vvs2|vs1|vs2|si1|if|fl|oval|cushion|emerald\s+cut|round\s+brilliant|old\s+european|old\s+mine|radiant|asscher|pear|marquise)\b/i,
    /\b(?:colombian|burmese|kashmir|ceylon|para[ií]ba|padparadscha|unheated|no\s+heat|minor\s+oil|pigeon'?s?\s+blood|royal\s+blue)\b/i,
    /\b(?:insurance\s+appraisal|estate\s+appraisal|divorce|probate|inherited|grandmother'?s?|rap\s?%|memo)\b/i,
  ];
  let hits = 0;
  for (const rx of signals) {
    if (rx.test(text)) hits++;
  }
  return hits >= 2;
}

/* ---------- Chat & Smart Parse Handler (/api/chat) ---------- */

async function handleChat(request, env, origin, clientIp) {
  if (!isOriginAllowed(origin, env)) {
    return jsonResponse({ ok: false, error: 'Origin not permitted.' }, 403, origin, env);
  }
  const provider = getActiveAiProvider(env);
  if (provider === 'off') {
    return jsonResponse({ ok: false, aiEnabled: false, error: 'AI concierge is disabled.' }, 503, origin, env);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload.' }, 400, origin, env);
  }

  // Optional JSON-mode action: "ocr_lab" ALWAYS enforces strict single-use Turnstile (never uses chat session pass)
  if (body?.action === 'ocr_lab') {
    const tsCheck = await verifyTurnstile(body?.cf_turnstile_token, clientIp, env);
    if (!tsCheck.ok) {
      return jsonResponse(
        { ok: false, code: tsCheck.code, turnstileErrors: tsCheck.turnstileErrors, error: tsCheck.error },
        403,
        origin,
        env
      );
    }
    if (!checkRateLimit(clientIp, 'ocr', RATE_LIMIT_OCR)) {
      return jsonResponse({ ok: false, error: 'OCR rate limit reached.' }, 429, origin, env);
    }
    const b64 = String(body?.base64Data || '').replace(/^data:[^;]+;base64,/i, '').trim();
    if (!b64 || b64.length > Math.ceil(MAX_OCR_BYTES * 1.4)) {
      return jsonResponse({ ok: false, error: 'Invalid or oversized OCR payload.' }, 400, origin, env);
    }
    let bytes;
    try {
      bytes = base64ToUint8(b64);
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid base64 data.' }, 400, origin, env);
    }
    return runLabOcrFlow({
      bytes,
      extractedText: String(body?.extractedText || '').slice(0, 12000),
      extractionMode: String(body?.extractionMode || '').slice(0, 40),
      env,
      origin,
      provider,
    });
  }

  // For chat / parse: accept a valid short-lived HMAC chat_session_token to avoid repeated Turnstile prompts
  let issuedSession = null;
  const hasTurnstileSecret = Boolean(String(env.TURNSTILE_SECRET_KEY || '').trim());
  if (hasTurnstileSecret) {
    const sessionCheck = await verifyChatSessionPass(body?.chat_session_token, origin, clientIp, env);
    if (!sessionCheck.ok) {
      const tsCheck = await verifyTurnstile(body?.cf_turnstile_token, clientIp, env);
      if (!tsCheck.ok) {
        const hadStaleSession = Boolean(body?.chat_session_token) && sessionCheck.reason !== 'missing';
        return jsonResponse(
          {
            ok: false,
            code: hadStaleSession ? 'CHAT_SESSION_EXPIRED' : tsCheck.code,
            turnstileErrors: tsCheck.turnstileErrors,
            error: tsCheck.error,
          },
          403,
          origin,
          env
        );
      }
      // Fresh Turnstile verification succeeded -> issue a 20-minute origin+IP-bound chat session pass
      issuedSession = await issueChatSessionPass(origin, clientIp, env);
    }
  }

  if (!checkRateLimit(clientIp, 'chat', RATE_LIMIT_CHAT)) {
    return jsonResponse({ ok: false, error: 'Rate limit reached. Please continue using the guided dossier.' }, 429, origin, env);
  }

  const message = String(body?.message || '').trim();
  if (!message || message.length > 2500) {
    return jsonResponse({ ok: false, error: 'Message must be between 1 and 2500 characters.' }, 400, origin, env);
  }

  const action = body?.action === 'parse' ? 'parse' : 'chat';
  const mode = String(body?.mode || 'landing');
  const systemPrompt = buildSystemPrompt(mode, action, body?.dossierSummary || null);

  try {
    let usedProvider = provider;
    let raw;
    try {
      raw =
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
    } catch (primaryErr) {
      // Automatic secondary provider failover if both keys are configured in Cloudflare Secrets
      if (provider === 'gemini' && String(env.OPENAI_API_KEY || '').trim()) {
        usedProvider = 'openai';
        raw = await callOpenAI({
          env,
          systemPrompt,
          history: body?.history,
          message,
          expectJson: action === 'parse',
        });
      } else if (provider === 'openai' && String(env.GEMINI_API_KEY || '').trim()) {
        usedProvider = 'gemini';
        raw = await callGemini({
          env,
          systemPrompt,
          history: body?.history,
          message,
          expectJson: action === 'parse',
        });
      } else {
        throw primaryErr;
      }
    }

    if (action === 'parse') {
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const obj = JSON.parse(cleaned);
      const safeParsed = sanitizeParsedDossier(obj.parsed);
      return jsonResponse(
        {
          ok: true,
          provider: usedProvider,
          provenance: 'ai_assisted',
          ...(issuedSession
            ? { chatSessionToken: issuedSession.token, chatSessionExpiresAt: issuedSession.expiresAt }
            : {}),
          reply:
            obj.reply ||
            'I organized those details into your Case Dossier. Please review every field carefully—all AI-assisted entries are preliminary until reviewed by Rayan Gems Inc.',
          parsed: safeParsed,
        },
        200,
        origin,
        env
      );
    }

    const suggestApplyToDossier = messageContainsStructuredSpecs(message, mode);
    return jsonResponse(
      {
        ok: true,
        provider: usedProvider,
        reply: raw,
        suggestApplyToDossier,
        ...(issuedSession
          ? { chatSessionToken: issuedSession.token, chatSessionExpiresAt: issuedSession.expiresAt }
          : {}),
      },
      200,
      origin,
      env
    );
  } catch (err) {
    const code = /^(GEMINI|OPENAI)_[A-Z0-9_]+$/.test(err?.message || '') ? err.message : 'UPSTREAM_ERROR';
    return jsonResponse(
      {
        ok: false,
        code,
        error: 'AI assistant is temporarily unavailable. Your guided intake dossier remains active.',
      },
      502,
      origin,
      env
    );
  }
}

/* ---------- Luxury HTML Email Builder & Resend Relay (/api/submit) ---------- */

const VALID_APPRAISAL_DELIVERY_PREFS = new Set([
  'insurance_direct_quote',
  'rayan_indepth_appraisal',
  'both',
]);

const APPRAISAL_DELIVERY_LABELS = {
  insurance_direct_quote: 'Insurance Company (Primary Track)',
  rayan_indepth_appraisal: 'Rayan Gems Inc. In-Depth Appraisal',
  both: 'Both — Insurance Company + In-Depth Appraisal',
};

function buildEmailHtml(dossier, attachmentSummaries, jsonFilename) {
  const meta = dossier?.meta || {};
  const client = dossier?.client || {};
  const appraisal = dossier?.appraisal || null;
  const commercial = dossier?.commercial || {};
  const items = Array.isArray(dossier?.items) ? dossier.items : [];
  const deliveryPref = dossier?.appraisalDeliveryPreference || appraisal?.appraisalDeliveryPreference || appraisal?.deliveryPreference;
  const feeConfirmed = Boolean(dossier?.feeConfirmationAcknowledged ?? appraisal?.feeConfirmationAcknowledged);
  const refDocsCount = Number(dossier?.referenceDocsCount || 0);
  const refDocProv = dossier?.referenceDocProvenance || (refDocsCount > 0 ? 'client_supplied_unverified' : '');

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

  const tradeAffiliationText =
    Array.isArray(client.tradeAffiliations) && client.tradeAffiliations.length > 0
      ? client.tradeAffiliations
          .map((x) => (typeof x === 'string' ? x : x?.label || x?.name || ''))
          .filter(Boolean)
          .join(', ')
      : client.tradeAffiliation;

  const clientBlock = renderRows([
    ['Client Name', client.fullName],
    ['Company', client.company],
    ['Trade Affiliation', tradeAffiliationText],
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
        [
          'Documentation Track',
          APPRAISAL_DELIVERY_LABELS[deliveryPref] || APPRAISAL_DELIVERY_LABELS.insurance_direct_quote,
        ],
        [
          'Scope & Fee Confirmation',
          ['rayan_indepth_appraisal', 'both'].includes(deliveryPref)
            ? feeConfirmed
              ? 'Acknowledged (scope, turnaround & potential additional fees confirmed after desk review)'
              : 'Not acknowledged'
            : '',
        ],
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
      const t = it.timepiece || {};
      const l = it.labReport || {};
      const flags = Array.isArray(it.disclosureFlags) ? it.disclosureFlags : [];
      const rows = renderRows([
        ['Category', it.category],
        ['Item Type', it.itemType],
        ['Gemstone / Species', g.speciesOrVariety],
        ['Shape / Cut', g.shapeOrCut],
        ['Carat / Dimensions', g.caratOrDimensions],
        ['Measurements (Report)', g.measurements],
        ['Proportions (Table / Depth)', [g.tablePct ? `Table ${g.tablePct}` : '', g.depthPct ? `Depth ${g.depthPct}` : ''].filter(Boolean).join(' · ')],
        ['Finish / Girdle / Culet', [g.polish ? `Polish: ${g.polish}` : '', g.symmetry ? `Sym: ${g.symmetry}` : '', g.girdle ? `Girdle: ${g.girdle}` : '', g.culet ? `Culet: ${g.culet}` : ''].filter(Boolean).join(' · ')],
        ['Color / Clarity / Cut', [g.color, g.clarity, g.cutGrade].filter(Boolean).join(' · ')],
        ['Fancy Diamond', [g.fancyIntensity, g.fancyHue].filter(Boolean).join(' ')],
        ['Origin / Nat-LG', [g.naturalOrLab, g.originPreferenceOrClaim].filter(Boolean).join(' · ')],
        ['Treatment / Disclosure', g.treatmentStatus],
        ['Observation Basis', g.observationBasis === 'certificate_stated' ? 'certificate_stated (pending physical lab verification)' : g.observationBasis],
        ['Metal', j.metal],
        ['Hallmarks / Signed House', [j.hallmarks, j.signedHouse, j.attributionStatus ? `(${j.attributionStatus})` : ''].filter(Boolean).join(' · ')],
        ['Double-Signed / Sub-Line', [j.retailerDoubleSigned ? `Retailer: ${j.retailerDoubleSigned}` : '', j.designerSubLine].filter(Boolean).join(' · ')],
        ['Era / Provenance', j.eraOrPeriod],
        ['Timepiece Type / Brand / Model', [t.timepieceType, t.brand, t.model].filter(Boolean).join(' · ')],
        ['Watch Ref. / Serial / Year', [t.referenceNumber ? `Ref. ${t.referenceNumber}` : '', t.caseSerial ? `Serial: ${t.caseSerial}` : '', t.yearCirca].filter(Boolean).join(' · ')],
        ['Watch Case / Size / Caliber', [t.caseMaterial, t.diameterMm, t.movementCaliber].filter(Boolean).join(' · ')],
        ['Watch Dial Finish', t.dialFinish],
        ['Watch Complications / Maker', [t.complications, t.caseBraceletMaker ? `Maker: ${t.caseBraceletMaker}` : ''].filter(Boolean).join(' · ')],
        ['Watch Gem-Setting Status', t.gemSettingStatus],
        ['Watch Box / Papers / Running', [t.boxStatus, t.papersStatus ? `${t.papersStatus} (client_supplied_unverified)` : '', t.runningStatus].filter(Boolean).join(' · ')],
        ['Purchase Date / Price', [j.dateOfPurchase, j.purchasePrice].filter(Boolean).join(' · ')],
        ['Condition', j.condition],
        ['Piece Count / Gross Wt', j.pieceCountOrGrossWeight],
        ['Lab Report', [l.laboratory, l.reportNumber ? `#${l.reportNumber}` : '', l.reportDate ? `(${l.reportDate})` : ''].filter(Boolean).join(' ')],
        ['Report Comments', l.reportComments],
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
    ? `<h3 style="margin:20px 0 8px; color:#8f6f36; font-size:12px; letter-spacing:1.4px; text-transform:uppercase;">Attached Files (${attachmentSummaries.length}${
        refDocsCount > 0 ? ` · ${refDocsCount} Unverified Reference Doc${refDocsCount === 1 ? '' : 's'}` : ''
      })</h3>
       ${
         refDocsCount > 0
           ? `<div style="margin:0 0 10px; padding:8px 10px; background:#fff8eb; border:1px solid #e6d2aa; border-left:3px solid #8f6f36; font-size:12px; color:#4f4330;">
                <strong>Provenance (${escapeHtml(refDocProv)}):</strong> Uploaded prior appraisals, invoices, estate schedules, or supporting files are unverified client-supplied reference documents—never Rayan Gems Inc. verified findings.
              </div>`
           : ''
       }
       <ul style="margin:0 0 16px; padding-left:18px; font-size:13px; color:#333;">
         ${attachmentSummaries
           .map(
             (a) =>
               `<li>${escapeHtml(a.filename)} (${escapeHtml(a.mimeType)}, ${(a.sizeBytes / 1024).toFixed(1)} KB${
                 a.documentRole === 'reference_document' ? ' · <em>client_supplied_unverified reference doc</em>' : ''
               })</li>`
           )
           .join('')}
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
        <strong>MineralAtlas Bridge:</strong> Structured JSON record attached as <code>${escapeHtml(jsonFilename)}</code> for direct import.<br />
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
    return jsonResponse({ ok: true, caseId: 'RG-FILTERED' }, 200, origin, env);
  }

  // Optional Turnstile verification (gracefully skipped if TURNSTILE_SECRET_KEY is unset)
  const tsCheck = await verifyTurnstile(formData.get('cf_turnstile_token'), clientIp, env);
  if (!tsCheck.ok) {
    return jsonResponse(
      { ok: false, code: tsCheck.code, turnstileErrors: tsCheck.turnstileErrors, error: tsCheck.error },
      403,
      origin,
      env
    );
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
  const mode = String(dossier?.meta?.mode || '').trim().toLowerCase();

  // Enforce canonical Appraisal delivery preference & mandatory confirmation gate
  if (mode === 'appraisal' || dossier?.appraisal) {
    const rawPref =
      dossier?.appraisalDeliveryPreference ||
      dossier?.appraisal?.appraisalDeliveryPreference ||
      dossier?.appraisal?.deliveryPreference ||
      'insurance_direct_quote';
    const canonicalPref = VALID_APPRAISAL_DELIVERY_PREFS.has(rawPref)
      ? rawPref
      : 'insurance_direct_quote';
    const feeConfirmed = Boolean(
      dossier?.feeConfirmationAcknowledged ?? dossier?.appraisal?.feeConfirmationAcknowledged
    );
    if (['rayan_indepth_appraisal', 'both'].includes(canonicalPref) && !feeConfirmed) {
      return jsonResponse(
        {
          ok: false,
          code: 'FEE_CONFIRMATION_REQUIRED',
          error:
            'Confirmation of desk-reviewed scope, turnaround, and potential additional fees is required for In-Depth Appraisal or Both.',
        },
        400,
        origin,
        env
      );
    }
    dossier.appraisalDeliveryPreference = canonicalPref;
    dossier.feeConfirmationAcknowledged = feeConfirmed;
    if (dossier.appraisal && typeof dossier.appraisal === 'object') {
      dossier.appraisal.deliveryPreference = canonicalPref;
      dossier.appraisal.appraisalDeliveryPreference = canonicalPref;
      dossier.appraisal.feeConfirmationAcknowledged = feeConfirmed;
    }
  }

  // Validate and encode client file attachments
  const rawFiles = formData
    .getAll('files[]')
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.arrayBuffer === 'function');
  if (rawFiles.length > MAX_FILES) {
    return jsonResponse({ ok: false, error: `Maximum of ${MAX_FILES} attachments allowed.` }, 400, origin, env);
  }

  const declaredAttachments = Array.isArray(dossier?.attachments) ? dossier.attachments : [];
  let totalBytes = 0;
  const resendAttachments = [];
  const attachmentSummaries = [];
  const normalizedDossierAttachments = [];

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
        {
          ok: false,
          error: `Unsupported or invalid file format for "${sanitizeFilename(f.name, i + 1)}". Only JPG, PNG, WEBP, and PDF files are accepted.`,
        },
        400,
        origin,
        env
      );
    }

    const safeName = sanitizeFilename(f.name, i + 1);
    const declared = declaredAttachments[i] || declaredAttachments.find((a) => a?.filename === f.name);
    const isRefDoc =
      declared?.documentRole === 'reference_document' ||
      detectedMime === 'application/pdf' ||
      mode === 'retail-buy' ||
      mode === 'trade-buy';
    const documentRole = isRefDoc ? 'reference_document' : 'item_photo';

    resendAttachments.push({
      filename: safeName,
      content: uint8ToBase64(bytes),
      content_type: detectedMime,
    });
    attachmentSummaries.push({
      filename: safeName,
      mimeType: detectedMime,
      sizeBytes: bytes.length,
      documentRole,
      provenance: 'client_supplied_unverified',
    });
    normalizedDossierAttachments.push({
      filename: safeName,
      mimeType: detectedMime,
      sizeBytes: bytes.length,
      documentRole,
      provenance: 'client_supplied_unverified',
    });
  }

  const referenceDocsCount = normalizedDossierAttachments.filter(
    (a) => a.documentRole === 'reference_document'
  ).length;
  dossier.attachments = normalizedDossierAttachments;
  dossier.referenceDocsCount = referenceDocsCount;
  if (referenceDocsCount > 0) {
    dossier.referenceDocProvenance = 'client_supplied_unverified';
  } else {
    delete dossier.referenceDocProvenance;
  }

  // Milestone v2.1: Always attach canonical MineralAtlas-aligned dossier_${caseId}.json
  const jsonFilename = `dossier_${caseId}.json`;
  const canonicalJsonStr = `${JSON.stringify(dossier, null, 2)}\n`;
  const jsonByteLen = new TextEncoder().encode(canonicalJsonStr).length;
  resendAttachments.push({
    filename: jsonFilename,
    content: utf8ToBase64(canonicalJsonStr),
    content_type: 'application/json',
  });
  attachmentSummaries.push({
    filename: jsonFilename,
    mimeType: 'application/json',
    sizeBytes: jsonByteLen,
  });

  const recipient = env.RECIPIENT_EMAIL || 'rayan.gems.inc@gmail.com';
  const sender = resolveResendFromAddress(env);

  const resendPayload = {
    from: sender,
    to: [recipient],
    subject: `${waHeader} ${title}`,
    html: buildEmailHtml(dossier, attachmentSummaries, jsonFilename),
    text: dossierText || canonicalJsonStr,
    ...(clientEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail) ? { reply_to: clientEmail } : {}),
    attachments: resendAttachments,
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

    return jsonResponse(
      { ok: true, caseId, emailId: resendJson?.id || null, jsonAttachment: jsonFilename },
      200,
      origin,
      env
    );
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
      const workersAiBound = Boolean(env.AI && typeof env.AI.run === 'function');
      const manifest = getConciergeManifest();
      const catalog = getBundledSharedBrainCatalog();
      return jsonResponse(
        {
          ok: true,
          service: 'rayan-gems-concierge',
          version: '2.4',
          mode: manifest?.mode || 'public-concierge',
          sharedBrainVersion: manifest?.shared_brain?.schema_version || catalog?.manifest?.schema_version || '1.2.0',
          aiEnabled: provider !== 'off',
          ocrEnabled: workersAiBound || provider !== 'off',
          workersAiBound,
          provider,
          submitEnabled: Boolean(env.RESEND_API_KEY),
          resendFromConfigured: Boolean(resolveResendFromAddress(env)),
          turnstileRequired: Boolean(String(env.TURNSTILE_SECRET_KEY || '').trim()),
        },
        200,
        origin,
        env
      );
    }

    if (url.pathname === '/api/session' && request.method === 'POST') {
      return handleSessionIssue(request, env, origin, clientIp);
    }

    if (url.pathname === '/api/chat' && request.method === 'POST') {
      return handleChat(request, env, origin, clientIp);
    }

    if (url.pathname === '/api/ocr-lab' && request.method === 'POST') {
      return handleOcrLabMultipart(request, env, origin, clientIp);
    }

    if (url.pathname === '/api/submit' && request.method === 'POST') {
      return handleSubmit(request, env, origin, clientIp);
    }

    return jsonResponse({ ok: false, error: 'Not found.' }, 404, origin, env);
  },
};
