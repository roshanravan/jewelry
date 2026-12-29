import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SEEDED_TRADE_AFFILIATIONS,
  addCustomTradeAffiliation,
  extractTradeAffiliationLabels,
  filterSeededAffiliations,
  formatTradeAffiliationsString,
  matchSeededAffiliation,
  normalizeAffiliationKey,
  normalizeTradeAffiliationsList,
  removeTradeAffiliation,
  toggleTradeAffiliation,
} from '../frontend/js/trade-affiliations.js';
import {
  clearDraft,
  createInitialState,
  loadDraft,
  saveDraft,
} from '../frontend/js/state.js';
import { renderActiveStep, renderTradeAffiliationPicker } from '../frontend/js/flows.js';
import {
  MAX_MAILTO_BODY_CHARS,
  buildDossierPayload,
  buildMailtoUrl,
  buildWhatsAppUrl,
  formatDossierText,
  renderDossierCard,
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

function installMockSessionStorage() {
  const store = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

test('Seeds JBT, RapNet, Polygon, Independent + all 16 trade orgs with DDC & WFDB deduplicated and zero phone numbers', () => {
  assert.equal(SEEDED_TRADE_AFFILIATIONS.length, 20, '4 trade platforms + 16 trade organizations');

  const ids = new Set(SEEDED_TRADE_AFFILIATIONS.map((o) => o.id));
  assert.equal(ids.size, 20, 'All 20 seeded affiliation IDs must be unique');

  // Verify DDC and WFDB each appear exactly once (deduplicated)
  const ddcMatches = SEEDED_TRADE_AFFILIATIONS.filter((o) => o.acronym === 'DDC' || /\bDDC\b/.test(o.label));
  const wfdbMatches = SEEDED_TRADE_AFFILIATIONS.filter((o) => o.acronym === 'WFDB' || /\bWFDB\b/.test(o.label));
  assert.equal(ddcMatches.length, 1);
  assert.equal(wfdbMatches.length, 1);
  assert.equal(ddcMatches[0].label, 'Diamond Dealers Club (DDC)');
  assert.equal(wfdbMatches[0].label, 'The World Federation of Diamond Bourses (WFDB)');

  // Verify all 4 legacy platforms + all 16 organizations are present
  const labels = new Set(SEEDED_TRADE_AFFILIATIONS.map((o) => o.label));
  for (const expected of [
    'JBT',
    'RapNet',
    'Polygon',
    'Independent / Private Dealer',
    'Jewelers of America (JA)',
    'American Gem Society (AGS)',
    'Gemological Institute of America (GIA)',
    'Jewelers Vigilance Committee (JVC)',
    'Diamond Dealers Club (DDC)',
    "Women's Jewelry Association (WJA)",
    'National Association of Jewelry Appraisers (NAJA)',
    'Manufacturing Jewelers & Suppliers of America (MJSA)',
    'International Gemological Institute (IGI)',
    'Diamond Council of America (DCA)',
    'The World Federation of Diamond Bourses (WFDB)',
    'American Gem Trade Association (AGTA)',
    'Cultured Pearl Association of America (CPAA)',
    'Responsible Jewellery Council (RJC)',
    'Natural Color Diamond Association (NCDIA)',
    'The Diamond Manufacturers & Importers Association of America (DMIA)',
  ]) {
    assert.ok(labels.has(expected), `Missing seeded affiliation: ${expected}`);
  }

  // Zero phone numbers anywhere in seeded objects
  for (const entry of SEEDED_TRADE_AFFILIATIONS) {
    assert.equal('phone' in entry, false);
  }
});

test('Multi-select toggling, custom "+ Add" (source: manual), and case-insensitive / whitespace deduplication work cleanly', () => {
  let list = [];

  // Toggle seeded affiliations
  list = toggleTradeAffiliation(list, 'org_ddc');
  list = toggleTradeAffiliation(list, 'org_gia');
  list = toggleTradeAffiliation(list, 'rapnet');
  assert.equal(list.length, 3);
  assert.deepEqual(
    list.map((e) => e.label),
    ['Diamond Dealers Club (DDC)', 'Gemological Institute of America (GIA)', 'RapNet']
  );

  // Attempting to add a duplicate of a seeded org via acronym or messy casing/whitespace is blocked
  const dupDdc1 = addCustomTradeAffiliation(list, '  ddc  ');
  assert.equal(dupDdc1.added, false);
  assert.equal(dupDdc1.reason, 'duplicate');
  assert.equal(dupDdc1.list.length, 3);

  const dupDdc2 = addCustomTradeAffiliation(list, 'diamond   dealers club (DDC)');
  assert.equal(dupDdc2.added, false);
  assert.equal(dupDdc2.reason, 'duplicate');

  // Typing a non-selected seeded org via "+ Add" selects the canonical seeded entry
  const matchAgta = addCustomTradeAffiliation(list, '  american gem trade association ');
  assert.equal(matchAgta.added, true);
  assert.equal(matchAgta.reason, 'matched_seed');
  assert.equal(matchAgta.entry.source, 'seed');
  assert.equal(matchAgta.entry.label, 'American Gem Trade Association (AGTA)');
  list = matchAgta.list;

  // Adding custom unlisted affiliations marks source = 'manual'
  const custom1 = addCustomTradeAffiliation(list, '  Antwerp   Diamond Bourse  ');
  assert.equal(custom1.added, true);
  assert.equal(custom1.reason, 'added_manual');
  assert.equal(custom1.entry.source, 'manual');
  assert.equal(custom1.entry.label, 'Antwerp Diamond Bourse');
  list = custom1.list;

  // Duplicate custom entry (different casing / extra whitespace) cannot be added twice
  const dupCustom = addCustomTradeAffiliation(list, 'antwerp diamond   bourse');
  assert.equal(dupCustom.added, false);
  assert.equal(dupCustom.reason, 'duplicate');
  assert.equal(dupCustom.list.length, 5);

  // Add a second custom entry & remove one chip
  const custom2 = addCustomTradeAffiliation(list, 'ICA Colored Stone Guild');
  assert.equal(custom2.added, true);
  assert.equal(custom2.entry.source, 'manual');
  list = removeTradeAffiliation(custom2.list, 'rapnet');
  assert.equal(list.length, 5);
  assert.ok(!list.some((e) => e.id === 'rapnet'));

  // Search filtering matches by acronym, name, and group
  assert.ok(filterSeededAffiliations('agta').some((o) => o.id === 'org_agta'));
  assert.ok(filterSeededAffiliations('pearl').some((o) => o.id === 'org_cpaa'));
  assert.equal(filterSeededAffiliations('NonExistentBourseXYZ').length, 0);
  assert.equal(normalizeAffiliationKey('  Women\'s  Jewelry  Association (WJA) '), 'womens jewelry association');
  assert.equal(matchSeededAffiliation('WFDB')?.id, 'org_wfdb');
});

test('Persists multi-select affiliations in sessionStorage, migrates legacy single string, and clears on Clear Session', () => {
  installMockSessionStorage();

  // 1. Save & restore multi-select array including manual entry
  const st = createInitialState('trade-sell');
  st.client.tradeAffiliations = normalizeTradeAffiliationsList([
    { id: 'org_ddc', label: 'Diamond Dealers Club (DDC)', source: 'seed' },
    { id: 'manual_antwerp', label: 'Antwerp Diamond Bourse', source: 'manual' },
  ]);
  st.client.tradeAffiliation = formatTradeAffiliationsString(st.client.tradeAffiliations);
  saveDraft(st);

  const restored = loadDraft();
  assert.ok(restored);
  assert.equal(restored.client.tradeAffiliations.length, 2);
  assert.equal(restored.client.tradeAffiliations[0].id, 'org_ddc');
  assert.equal(restored.client.tradeAffiliations[1].source, 'manual');
  assert.equal(
    restored.client.tradeAffiliation,
    'Diamond Dealers Club (DDC), Antwerp Diamond Bourse'
  );

  // 2. Clear Session wipes draft cleanly
  clearDraft();
  assert.equal(loadDraft(), null);

  // 3. Backward compatibility: legacy draft with single string "DDC" or "WFDB" migrates cleanly
  const legacy = createInitialState('trade-sell');
  delete legacy.client.tradeAffiliations;
  legacy.client.tradeAffiliation = 'WFDB';
  globalThis.sessionStorage.setItem('rg_concierge_draft_v1', JSON.stringify(legacy));

  const migrated = loadDraft();
  assert.ok(migrated);
  assert.equal(migrated.client.tradeAffiliations.length, 1);
  assert.equal(migrated.client.tradeAffiliations[0].label, 'The World Federation of Diamond Bourses (WFDB)');
  assert.equal(migrated.client.tradeAffiliations[0].source, 'seed');
});

test('Trade Offer DOM renders searchable multi-select chips & inline "+ Add unlisted affiliation" and flows into Dossier, mailto (<1800) & WhatsApp', () => {
  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=trade-sell' } };
  globalThis.document = { getElementById: () => null };

  const st = createInitialState('trade-sell');
  st.stepIndex = 4; // Dealer Verification & Dispatch
  st.client.fullName = 'Jordan Weiss';
  st.client.company = 'Weiss 47th St Diamonds';
  st.client.email = 'jordan@example.com';

  let list = toggleTradeAffiliation([], 'org_ddc');
  list = toggleTradeAffiliation(list, 'org_wfdb');
  list = toggleTradeAffiliation(list, 'jbt');
  list = addCustomTradeAffiliation(list, 'Antwerp Beurs voor Diamanthandel').list;
  st.client.tradeAffiliations = list;
  st.client.tradeAffiliation = formatTradeAffiliationsString(list);

  const html = renderActiveStep(st, FRONTEND_DATA, { affMenuOpen: true, affQuery: '' });
  assert.ok(html.includes('class="affiliation-picker"'), 'Multi-select affiliation picker rendered');
  assert.ok(!html.includes('data-bind="client.tradeAffiliation"'), 'Legacy single <select> replaced');
  assert.ok(html.includes('Diamond Dealers Club (DDC)'), 'DDC chip rendered');
  assert.ok(html.includes('The World Federation of Diamond Bourses (WFDB)'), 'WFDB chip rendered');
  assert.ok(html.includes('Antwerp Beurs voor Diamanthandel'), 'Manual custom chip rendered');
  assert.ok(html.includes('data-aff-source="manual"'), 'Manual source attribute tagged');
  assert.ok(html.includes('+ Add unlisted affiliation'), 'Inline add custom button rendered');
  assert.ok(html.includes('National Association of Jewelry Appraisers (NAJA)'), '16 seeded orgs present in dropdown');

  // Empty search query state renders quick add prompt
  const noMatchHtml = renderTradeAffiliationPicker(st, { affMenuOpen: true, affQuery: 'Geneva Gem Club' });
  assert.ok(noMatchHtml.includes('+ Add “Geneva Gem Club”'));

  // Dossier JSON payload includes array client.tradeAffiliations + comma-separated client.tradeAffiliation
  const payload = buildDossierPayload(st, FRONTEND_DATA);
  assert.deepEqual(payload.client.tradeAffiliations, [
    'Diamond Dealers Club (DDC)',
    'The World Federation of Diamond Bourses (WFDB)',
    'JBT',
    'Antwerp Beurs voor Diamanthandel',
  ]);
  assert.equal(
    payload.client.tradeAffiliation,
    'Diamond Dealers Club (DDC), The World Federation of Diamond Bourses (WFDB), JBT, Antwerp Beurs voor Diamanthandel'
  );
  assert.equal(payload.client.tradeAffiliationEntries[3].source, 'manual');

  // Plain-text dossier, live Dossier HTML, WhatsApp & compact mailto (<1,800 chars)
  const text = formatDossierText(st, FRONTEND_DATA);
  assert.ok(
    text.includes(
      'Affiliation: Diamond Dealers Club (DDC), The World Federation of Diamond Bourses (WFDB), JBT, Antwerp Beurs voor Diamanthandel'
    )
  );

  const dossierEl = { innerHTML: '' };
  renderDossierCard(dossierEl, st, FRONTEND_DATA);
  assert.ok(dossierEl.innerHTML.includes('Diamond Dealers Club (DDC)'));
  assert.ok(dossierEl.innerHTML.includes('Antwerp Beurs voor Diamanthandel'));

  const waUrl = buildWhatsAppUrl(st, FRONTEND_DATA);
  assert.ok(decodeURIComponent(waUrl).includes('Antwerp Beurs voor Diamanthandel'));

  const mailtoUrl = buildMailtoUrl(st, FRONTEND_DATA);
  const mailtoBody = decodeURIComponent(mailtoUrl.split('&body=')[1] || '');
  assert.ok(mailtoBody.length < 1800 && mailtoBody.length <= MAX_MAILTO_BODY_CHARS);
  assert.ok(mailtoBody.includes('Antwerp Beurs voor Diamanthandel'));

  // Backward-compatible dossier serialization when an older payload only supplies a single string
  const legacyState = createInitialState('trade-sell');
  legacyState.client.tradeAffiliations = [];
  legacyState.client.tradeAffiliation = 'DDC';
  assert.deepEqual(extractTradeAffiliationLabels([], 'DDC'), ['Diamond Dealers Club (DDC)']);
  const legacyPayload = buildDossierPayload(legacyState, FRONTEND_DATA);
  assert.deepEqual(legacyPayload.client.tradeAffiliations, ['Diamond Dealers Club (DDC)']);
  assert.equal(legacyPayload.client.tradeAffiliation, 'Diamond Dealers Club (DDC)');
});
