import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  DEFAULT_VERIFIED_RESEND_FROM,
  resolveResendFromAddress,
  sanitizeResendFromHeader,
} from '../backend/lib/resend-sender.js';
import { createInitialState } from '../frontend/js/state.js';
import { renderActiveStep } from '../frontend/js/flows.js';
import {
  MAX_MAILTO_BODY_CHARS,
  buildDossierPayload,
  buildMailtoUrl,
  formatDossierText,
} from '../frontend/js/dossier.js';

import GEMSTONES_DATA from '../frontend/data/gemstones.json' with { type: 'json' };
import LABS_DATA from '../frontend/data/labs.json' with { type: 'json' };
import DISCLOSURES_DATA from '../frontend/data/disclosures.json' with { type: 'json' };
import CASE_SCHEMA_DATA from '../frontend/data/case_schema.json' with { type: 'json' };
import SIGNED_HOUSES from '../frontend/shared-gem-brain/signed-houses.json' with { type: 'json' };
import WATCH_BRANDS from '../frontend/shared-gem-brain/watch-brands.json' with { type: 'json' };
import WATCH_TAXONOMY from '../frontend/shared-gem-brain/watch-taxonomy.json' with { type: 'json' };
import PLAQUE_TAGS from '../frontend/shared-gem-brain/plaque-tags.json' with { type: 'json' };

const FRONTEND_DATA = {
  gemstones: GEMSTONES_DATA,
  labs: LABS_DATA,
  disclosures: DISCLOSURES_DATA,
  caseSchema: CASE_SCHEMA_DATA,
  signedHouses: SIGNED_HOUSES,
  watchBrands: WATCH_BRANDS,
  watchTaxonomy: WATCH_TAXONOMY,
  plaqueTags: PLAQUE_TAGS,
};

test('Trade Offer dispatch panel promotes Send via Email alongside Send via WhatsApp and hides error banner until failed submit', () => {
  const st = createInitialState('trade-sell');
  st.stepIndex = 4; // Dealer Verification & Dispatch
  st.client.fullName = 'Alex Dealer';
  st.client.company = '47th St Gems LLC';
  st.client.email = 'desk@example.com';

  // Before any submit attempt: primary Send via Email + Send via WhatsApp + Copy Formatted Dossier + Print/Save PDF, ZERO error banner
  const initialHtml = renderActiveStep(st, FRONTEND_DATA);
  assert.ok(initialHtml.includes('Send via Email'), 'Primary Send via Email button rendered');
  assert.ok(initialHtml.includes('Send via WhatsApp'), 'Send via WhatsApp button rendered alongside');
  assert.ok(initialHtml.includes('Copy Formatted Dossier'), 'Copy Formatted Dossier zero-loss fallback rendered');
  assert.ok(initialHtml.includes('Print / Save PDF'), 'Print / Save PDF zero-loss fallback rendered');
  assert.ok(!initialHtml.includes('class="fallback-box"'), 'Relay error banner MUST NOT render before failed submit');

  // Even if submissionWarning text exists without submitAttemptedFailed=true, banner stays hidden
  st.submissionWarning = 'Stale warning text';
  st.submitAttemptedFailed = false;
  const staleHtml = renderActiveStep(st, FRONTEND_DATA);
  assert.ok(!staleHtml.includes('class="fallback-box"'), 'Banner must stay hidden unless submitAttemptedFailed is true');

  // After an explicit failed submit attempt: banner renders with Compact mailto + zero-loss fallbacks
  st.submitAttemptedFailed = true;
  st.submissionWarning = 'Anti-bot verification expired';
  const failedHtml = renderActiveStep(st, FRONTEND_DATA);
  assert.ok(failedHtml.includes('class="fallback-box"'), 'Banner renders after failed submit attempt');
  assert.ok(failedHtml.includes('Open Compact Email (mailto:)'), 'Compact mailto fallback offered after failure');
  assert.ok(failedHtml.includes('Copy Formatted Dossier'));
  assert.ok(failedHtml.includes('Print / Save PDF'));
});

test('buildMailtoUrl keeps body strictly compact (< 1,800 chars) on large multi-item Trade Offers while preserving client_supplied_unverified tags', () => {
  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=trade-sell' } };
  const st = createInitialState('trade-sell');
  st.client.fullName = 'Alex Dealer';
  st.client.company = '47th St Gems LLC';
  st.client.email = 'desk@example.com';
  st.commercial.offerType = 'Complete Estate / Store Inventory';
  st.commercial.askingTerms = '$185,000 net wire';
  st.items[0].category = 'Timepieces / Watches';
  st.items[0].watchBrand = 'Patek Philippe';
  st.items[0].watchModel = 'Perpetual Calendar';
  st.items[0].watchRefNumber = '3940J';
  st.items[0].watchPapersStatus = 'Extract from the Archives';
  st.items[0].notes = 'Detailed provenance & condition notes. '.repeat(90); // > 3,400 chars
  st.attachments = [
    {
      name: 'prior_appraisal.pdf',
      type: 'application/pdf',
      size: 128000,
      isReferenceDoc: true,
      documentRole: 'reference_document',
    },
  ];

  const payload = buildDossierPayload(st, FRONTEND_DATA);
  assert.equal(payload.referenceDocsCount, 1);
  assert.equal(payload.referenceDocProvenance, 'client_supplied_unverified');
  assert.equal(payload.attachments[0].provenance, 'client_supplied_unverified');
  assert.equal(payload.items[0].timepiece.documentationProvenance, 'client_supplied_unverified');

  const fullText = formatDossierText(st, FRONTEND_DATA);
  assert.ok(fullText.length > 2500, 'Full dossier text exceeds 2500 chars to exercise truncation');
  assert.ok(fullText.includes('client_supplied_unverified'), 'Full text preserves client_supplied_unverified tag');

  const mailtoUrl = buildMailtoUrl(st, FRONTEND_DATA);
  assert.ok(mailtoUrl.startsWith('mailto:'));
  const bodyParam = mailtoUrl.split('&body=')[1] || '';
  const decodedBody = decodeURIComponent(bodyParam);
  assert.ok(
    decodedBody.length < 1800 && decodedBody.length <= MAX_MAILTO_BODY_CHARS,
    `Decoded mailto body must be < 1800 chars, got ${decodedBody.length}`,
  );
  assert.ok(decodedBody.includes(`[RG-WEB | TRADE-OFFER | ID: ${st.caseId}]`), 'Preserves WA/Case header');
  assert.ok(decodedBody.includes('Copy Formatted Dossier'), 'Includes concise truncation note');
});

test('resolveResendFromAddress uses verified roshanravan.omg.lol RESEND_FROM_EMAIL and sanitizes malformed headers', () => {
  assert.equal(
    resolveResendFromAddress({ RESEND_FROM_EMAIL: 'concierge@roshanravan.omg.lol' }),
    'Rayan Gems Concierge <concierge@roshanravan.omg.lol>',
  );
  assert.equal(
    resolveResendFromAddress({ RESEND_FROM_EMAIL: '"mailto:concierge@roshanravan.omg.lol"\n' }),
    'Rayan Gems Concierge <concierge@roshanravan.omg.lol>',
  );
  assert.equal(
    resolveResendFromAddress({
      RESEND_FROM_EMAIL: 'Rayan Gems, Inc. <desk@roshanravan.omg.lol>',
    }),
    'Rayan Gems Inc. <desk@roshanravan.omg.lol>',
  );
  // Legacy onboarding@resend.dev is rejected in favor of verified roshanravan.omg.lol sender
  assert.equal(
    resolveResendFromAddress({ SENDER_EMAIL: 'Rayan Gems Concierge <onboarding@resend.dev>' }),
    DEFAULT_VERIFIED_RESEND_FROM,
  );
  assert.equal(sanitizeResendFromHeader('not-an-email'), null);
  assert.match(DEFAULT_VERIFIED_RESEND_FROM, /@roshanravan\.omg\.lol>$/);
});

test('Legacy EST. 2006 top-bar strings are removed from frontend/index.html and flows.js kickers', () => {
  const indexHtml = readFileSync(resolve(process.cwd(), 'frontend/index.html'), 'utf8');
  const flowsJs = readFileSync(resolve(process.cwd(), 'frontend/js/flows.js'), 'utf8');
  const wranglerToml = readFileSync(resolve(process.cwd(), 'backend/wrangler.toml'), 'utf8');

  assert.ok(!/Est\.?\s*2006/i.test(indexHtml), 'frontend/index.html must not contain legacy Est. 2006 top-bar strings');
  assert.ok(!/Est\.?\s*2006/i.test(flowsJs), 'frontend/js/flows.js kickers must not contain legacy Est. 2006 strings');
  assert.ok(wranglerToml.includes('RESEND_FROM_EMAIL'), 'wrangler.toml configures RESEND_FROM_EMAIL');
  assert.ok(wranglerToml.includes('roshanravan.omg.lol'), 'wrangler.toml uses verified roshanravan.omg.lol sender');
  assert.ok(!wranglerToml.includes('onboarding@resend.dev'), 'wrangler.toml no longer uses onboarding@resend.dev');
});
