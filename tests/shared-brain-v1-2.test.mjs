import test from 'node:test';
import assert from 'node:assert/strict';

import MANIFEST from '../frontend/shared-gem-brain/manifest.json' with { type: 'json' };
import SIGNED_HOUSES from '../frontend/shared-gem-brain/signed-houses.json' with { type: 'json' };
import WATCH_BRANDS from '../frontend/shared-gem-brain/watch-brands.json' with { type: 'json' };
import WATCH_TAXONOMY from '../frontend/shared-gem-brain/watch-taxonomy.json' with { type: 'json' };
import PLAQUE_TAGS from '../frontend/shared-gem-brain/plaque-tags.json' with { type: 'json' };
import CONCIERGE_MANIFEST from '../concierge-brain/concierge_manifest.json' with { type: 'json' };

import GEMSTONES_DATA from '../frontend/data/gemstones.json' with { type: 'json' };
import LABS_DATA from '../frontend/data/labs.json' with { type: 'json' };
import DISCLOSURES_DATA from '../frontend/data/disclosures.json' with { type: 'json' };
import CASE_SCHEMA_DATA from '../frontend/data/case_schema.json' with { type: 'json' };

import {
  getBundledSharedBrainCatalog,
  loadSharedBrainArtifact,
  resetSharedBrainCacheForTests,
} from '../backend/lib/shared-brain.js';
import { createInitialState } from '../frontend/js/state.js';
import { renderActiveStep, isWatchItem, getStepsForMode } from '../frontend/js/flows.js';
import { renderDossierCard, formatDossierText, buildDossierPayload } from '../frontend/js/dossier.js';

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

test('v1.2.0 manifest indexes all 7 public-safe shared-gem-brain artifacts with zero pricing/secrets/PII', () => {
  assert.equal(MANIFEST.schema_version, '1.2.0');
  assert.equal(MANIFEST.public_safe, true);
  assert.equal(MANIFEST.contains_secrets_or_pii, false);
  assert.equal(MANIFEST.contains_pricing, false);
  assert.equal(CONCIERGE_MANIFEST.mode, 'public-concierge');
  assert.equal(CONCIERGE_MANIFEST.shared_brain.schema_version, '1.2.0');

  const expectedKeys = [
    'lab_scanner_rules',
    'gem_taxonomy',
    'ftc_disclosures',
    'signed_houses',
    'watch_brands',
    'watch_taxonomy',
    'plaque_tags',
  ];
  for (const key of expectedKeys) {
    assert.ok(MANIFEST.files[key], `manifest.files.${key} must exist`);
    assert.ok(MANIFEST.files[key].path.endsWith('.json'));
  }

  assert.equal(SIGNED_HOUSES.schema_version, '1.2.0');
  assert.equal(WATCH_BRANDS.schema_version, '1.2.0');
  assert.equal(WATCH_TAXONOMY.schema_version, '1.2.0');
  assert.equal(PLAQUE_TAGS.schema_version, '1.2.0');
  assert.equal(PLAQUE_TAGS.contains_pricing, false);
});

test('signed-houses.json has unique slugs, required schema fields, jeweler-watchmaker flags, and L\'epoque D\'or aliases', () => {
  assert.ok(Array.isArray(SIGNED_HOUSES.houses) && SIGNED_HOUSES.houses.length >= 130);

  const slugs = new Set();
  for (const h of SIGNED_HOUSES.houses) {
    assert.ok(h.name && typeof h.name === 'string');
    assert.ok(h.slug && typeof h.slug === 'string');
    assert.ok(!slugs.has(h.slug), `Duplicate signed house slug: ${h.slug}`);
    slugs.add(h.slug);
    assert.ok(h.segment && typeof h.segment === 'string');
    assert.ok(h.country && typeof h.country === 'string');
    assert.ok(Array.isArray(h.aliases));
    assert.equal(typeof h.is_jeweler_watchmaker, 'boolean');
  }

  const findByAlias = (alias) =>
    SIGNED_HOUSES.houses.find(
      (h) =>
        h.name.toLowerCase() === alias.toLowerCase() ||
        h.aliases.some((a) => a.toLowerCase() === alias.toLowerCase())
    );

  // 47th Street trade-show / L'epoque D'or aliases
  assert.equal(findByAlias('Judith Lieber')?.name, 'Judith Leiber');
  assert.equal(findByAlias("Georges L'Enfant")?.name, 'Georges Lenfant');
  assert.equal(findByAlias('Cecil Drayson Ltd.')?.name, 'Drayson');
  assert.equal(findByAlias('Drayson, London')?.name, 'Drayson');
  assert.equal(findByAlias('M.F.C.')?.name, 'Marilyn F. Cooperman');
  assert.equal(findByAlias('Marilyn Cooperman')?.name, 'Marilyn F. Cooperman');
  assert.equal(findByAlias('Herz-Belperron')?.name, 'Suzanne Belperron');
  assert.equal(findByAlias('Kieselstein & Cord')?.name, 'Barry Kieselstein-Cord');
  assert.equal(findByAlias('Rubel')?.name, 'John Rubel / Rubel Frères');
  assert.equal(findByAlias('Nardi')?.name, 'G. Nardi');
  assert.equal(findByAlias('Lalaounis')?.name, 'Ilias Lalaounis');
  assert.equal(findByAlias('Gaillard')?.name, 'Lucien Gaillard');
  assert.equal(findByAlias('Gautrait')?.name, 'Lucien Gautrait');
  assert.equal(findByAlias('M. Gerard')?.name, 'M. Gérard');
  assert.equal(findByAlias('Gérard')?.name, 'M. Gérard');
  assert.match(findByAlias('M. Gérard')?.note || '', /André Vassort/i);
  assert.match(findByAlias('M. Gérard')?.note || '', /1991/);

  // Artist Jewelry group
  assert.deepEqual(SIGNED_HOUSES.artist_jewelry, ['Alexander Calder', 'Salvador Dalí', 'Pablo Picasso']);
  for (const artist of ['Alexander Calder', 'Salvador Dalí', 'Pablo Picasso']) {
    const entry = SIGNED_HOUSES.houses.find((h) => h.name === artist);
    assert.ok(entry, `${artist} must exist in signed-houses.json`);
    assert.equal(entry.segment, 'artist_jewelry');
  }

  // Jeweler-watchmaker crossovers
  for (const crossover of ['Cartier', 'Van Cleef & Arpels', 'Bulgari (Bvlgari)', 'Piaget', 'Chopard', 'Gucci', 'Hermès', 'Verger Frères', 'Gübelin']) {
    const found = SIGNED_HOUSES.houses.find((h) => h.name === crossover);
    assert.ok(found, `${crossover} must exist in signed-houses.json`);
    assert.equal(found.is_jeweler_watchmaker, true, `${crossover} must have is_jeweler_watchmaker: true`);
  }

  assert.deepEqual(SIGNED_HOUSES.attribution_statuses, [
    'Signed',
    "Maker's Mark / French Lozenge",
    'Archive Verified',
    'Attributed to',
    'In the Style of',
    'Unsigned / Custom',
  ]);
  assert.ok(SIGNED_HOUSES.notable_retailers_double_signed.includes('Serpico y Laino'));
  assert.ok(SIGNED_HOUSES.notable_retailers_double_signed.includes('Türler'));
});

test('watch-brands.json has unique slugs, all 6 segments, jeweler-watchmaker flags, double-signed retailers & casemakers', () => {
  assert.ok(Array.isArray(WATCH_BRANDS.brands) && WATCH_BRANDS.brands.length >= 195);

  const slugs = new Set();
  const segments = new Set();
  for (const b of WATCH_BRANDS.brands) {
    assert.ok(b.name && typeof b.name === 'string');
    assert.ok(b.slug && typeof b.slug === 'string');
    assert.ok(!slugs.has(b.slug), `Duplicate watch brand slug: ${b.slug}`);
    slugs.add(b.slug);
    assert.ok(b.segment && typeof b.segment === 'string');
    segments.add(b.segment);
    assert.ok(b.country && typeof b.country === 'string');
    assert.ok(Array.isArray(b.aliases));
    assert.equal(typeof b.is_jeweler_watchmaker, 'boolean');
  }

  for (const seg of [
    'holy_trinity_haute_horlogerie',
    'blue_chip_luxury_sport_dress',
    'vintage_chronograph_military_cult',
    'jeweler_watchmakers',
    'collectible_gphg_ahci_independents',
    'historic_pocket_watch_enamel_chronometer',
  ]) {
    assert.ok(segments.has(seg), `Missing watch brand segment: ${seg}`);
  }

  // Spot-check key auction & independent watchmakers
  for (const maker of [
    'Patek Philippe',
    'F.P. Journe',
    'Akrivia / Rexhep Rexhepi',
    'Philippe Dufour',
    'Kari Voutilainen',
    'Roger W. Smith',
    'Simon Brette',
    'Berneron',
    'Gallet',
    'Minerva',
    'Verger Frères',
    'Thomas Tompion',
    'Louis Cottier',
    'David Ramsay',
    'Cartier',
  ]) {
    assert.ok(
      WATCH_BRANDS.brands.some((b) => b.name === maker),
      `Missing watch brand: ${maker}`
    );
  }

  // Every jeweler_watchmakers segment member must have is_jeweler_watchmaker: true
  const jw = WATCH_BRANDS.brands.filter((b) => b.segment === 'jeweler_watchmakers');
  assert.ok(jw.length >= 16);
  for (const b of jw) {
    assert.equal(b.is_jeweler_watchmaker, true, `${b.name} must have is_jeweler_watchmaker: true`);
  }

  assert.deepEqual(WATCH_BRANDS.notable_case_and_dial_makers, [
    'Jean-Pierre Hagmann (JPH)',
    'François Borgel (FB)',
    'Gay Frères (GF)',
    'Antoine Gerlach (Key #4)',
    'Georges Croisier (Key #5)',
    'Markowski (Key #8)',
    'Edouard Wenger',
    'Stern Frères (Dial Maker)',
  ]);
  assert.ok(WATCH_BRANDS.double_signed_watch_retailers.includes('Gobbi Milano'));
  assert.ok(WATCH_BRANDS.double_signed_watch_retailers.includes('Gondolo & Labouriau'));
  assert.ok(WATCH_BRANDS.double_signed_watch_retailers.includes('Cuervo y Sobrinos'));
});

test('watch-taxonomy.json and plaque-tags.json expose all required public enumerations', () => {
  const requiredTaxonomyKeys = [
    'timepiece_types',
    'case_materials',
    'case_shapes',
    'caseback_types',
    'winding_types',
    'movement_certifications',
    'complications',
    'dial_materials_finishes',
    'marker_lume_types',
    'crystal_types',
    'bezel_types',
    'clasp_types',
    'gem_setting_statuses',
    'box_statuses',
    'papers_statuses',
    'condition_grades',
    'case_polish_statuses',
    'dial_statuses',
    'running_statuses',
    'recommended_media_slots',
  ];
  for (const k of requiredTaxonomyKeys) {
    assert.ok(Array.isArray(WATCH_TAXONOMY[k]) && WATCH_TAXONOMY[k].length >= 4, `watch-taxonomy.${k} must be populated`);
  }
  assert.deepEqual(WATCH_TAXONOMY.gem_setting_statuses, [
    'None',
    'Factory Original',
    'Aftermarket / Custom',
    'Bezel Only',
    'Full Pavé / Iced',
    'Unverified',
  ]);
  assert.ok(WATCH_TAXONOMY.movement_certifications.includes('Poinçon de Genève'));
  assert.ok(WATCH_TAXONOMY.movement_certifications.includes('Patek Philippe Seal'));

  assert.deepEqual(PLAQUE_TAGS.metals, ['14K', '18K', 'Platinum']);
  assert.ok(PLAQUE_TAGS.eras_and_decades.includes('Art Deco'));
  assert.ok(PLAQUE_TAGS.eras_and_decades.includes("1940's"));
  assert.deepEqual(PLAQUE_TAGS.origins, ['French', 'Burma', 'Ceylon', 'Colombian', 'Kashmir']);
  assert.ok(PLAQUE_TAGS.cert_and_treatment_tags.includes('GIA Certified'));
  assert.ok(PLAQUE_TAGS.cert_and_treatment_tags.includes('Natural Pearls'));
});

test('Bundled Worker shared-brain fallback loader serves v1.2.0 registries cleanly offline', async () => {
  const catalog = getBundledSharedBrainCatalog();
  assert.equal(catalog.manifest.schema_version, '1.2.0');
  assert.ok(catalog.signedHouses.houses.length >= 130);
  assert.ok(catalog.watchBrands.brands.length >= 195);

  resetSharedBrainCacheForTests();
  const offlineRes = await loadSharedBrainArtifact(
    'watch-brands.json',
    { SHARED_BRAIN_BASE_URL: 'https://example.invalid/shared-gem-brain' },
    {
      fetcher: async () => {
        throw new Error('offline');
      },
    }
  );
  assert.equal(offlineRes.source, 'bundled-fallback');
  assert.equal(offlineRes.data.schema_version, '1.2.0');
});

test('Signed Jewelry attribution renders searchable house picker, double-signed retailer, and preserves unlisted houses verbatim', () => {
  const st = createInitialState('retail-sell');
  st.stepIndex = 1; // Step 2: Item Details
  const item = st.items[0];
  item.category = 'Fine / Signed Jewelry';
  item.itemType = 'Brooches';
  item.signedHouse = 'Atelier Vermeer Antwerp (Unlisted)';
  item.attributionStatus = "Maker's Mark / French Lozenge";
  item.retailerDoubleSigned = 'Tiffany & Co.';
  item.designerSubLine = 'Jean Schlumberger';

  const html = renderActiveStep(st, FRONTEND_DATA);
  assert.ok(html.includes('Signed Jewelry Attribution'), 'Signed Jewelry Attribution block rendered');
  assert.ok(html.includes('Judith Leiber (Judith Lieber'), 'Searchable datalist includes L\'epoque D\'or aliases');
  assert.ok(html.includes('value="Atelier Vermeer Antwerp (Unlisted)"'), 'Unlisted house preserved verbatim in input');
  assert.ok(html.includes("selected>Maker&#39;s Mark / French Lozenge</option>"), 'Attribution status selected');
  assert.ok(html.includes('value="Tiffany &amp; Co."'), 'Double-signed retailer rendered');
  assert.ok(html.includes('value="Jean Schlumberger"'), 'Designer sub-line rendered');

  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=retail-sell' } };
  globalThis.document = { getElementById: () => null };
  const dossierEl = { innerHTML: '' };
  renderDossierCard(dossierEl, st, FRONTEND_DATA);
  assert.ok(dossierEl.innerHTML.includes("Atelier Vermeer Antwerp (Unlisted) (Maker&#39;s Mark / French Lozenge)"));
  assert.ok(dossierEl.innerHTML.includes('Retailer: Tiffany &amp; Co. · Jean Schlumberger'));

  const text = formatDossierText(st, FRONTEND_DATA);
  assert.ok(text.includes('Signed House / Maker: Atelier Vermeer Antwerp (Unlisted)'));
  assert.ok(text.includes("Attribution / Mark Status: Maker's Mark / French Lozenge"));
  assert.ok(text.includes('Retailer / Double-Signed: Tiffany & Co.'));
});

test('Watch intake & Digital Case Dossier support Patek 3940 double-signed + Cartier cocktail watch across all 6 modes', () => {
  // 1. Patek Philippe 3940J double-signed Tiffany & Co. with JPH case & Archive Extract on trade-sell
  const stPatek = createInitialState('trade-sell');
  stPatek.stepIndex = 1;
  const p = stPatek.items[0];
  p.category = 'Timepieces / Watches';
  p.timepieceType = 'Wristwatch';
  p.watchBrand = 'Patek Philippe';
  p.watchModel = 'Perpetual Calendar';
  p.watchRefNumber = '3940J';
  p.watchCaseSerial = '2,814,xxx';
  p.watchYearCirca = '1989';
  p.retailerDoubleSigned = 'Tiffany & Co.';
  p.watchCaseMaterial = '18K Yellow Gold';
  p.watchDiameterMm = '36 mm';
  p.watchMovementCaliber = 'Cal. 240 Q · Micro-Rotor Automatic';
  p.watchComplications = 'Perpetual Calendar (QP), Moonphase';
  p.watchCaseBraceletMaker = 'Jean-Pierre Hagmann (JPH)';
  p.watchGemSettingStatus = 'None';
  p.watchBoxStatus = 'Original Presentation Box (Inner & Outer)';
  p.watchPapersStatus = 'Extract from the Archives';
  p.condition = 'Excellent (Light Handling)';
  p.watchRunningStatus = 'Running & Keeping Time (Client-Reported)';

  assert.equal(isWatchItem(p), true);
  const patekHtml = renderActiveStep(stPatek, FRONTEND_DATA);
  assert.ok(patekHtml.includes('Timepiece / Horological Specifications'));
  assert.ok(patekHtml.includes('value="Patek Philippe"'));
  assert.ok(patekHtml.includes('value="3940J"'));
  assert.ok(patekHtml.includes('value="Jean-Pierre Hagmann (JPH)"'));
  assert.ok(patekHtml.includes('CLIENT_SUPPLIED_UNVERIFIED'), 'Watch papers unverified reference-doc notice rendered');

  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=trade-sell' } };
  globalThis.document = { getElementById: () => null };
  const dossierPatek = { innerHTML: '' };
  renderDossierCard(dossierPatek, stPatek, FRONTEND_DATA);
  assert.ok(dossierPatek.innerHTML.includes('Wristwatch · Patek Philippe · Perpetual Calendar'));
  assert.ok(dossierPatek.innerHTML.includes('Ref. 3940J · Case #2,814,xxx · 1989'));
  assert.ok(dossierPatek.innerHTML.includes('Jean-Pierre Hagmann (JPH)'));
  assert.ok(dossierPatek.innerHTML.includes('Retailer: Tiffany &amp; Co.'));
  assert.ok(dossierPatek.innerHTML.includes('client_supplied_unverified'));

  const payloadPatek = buildDossierPayload(stPatek, FRONTEND_DATA);
  assert.equal(payloadPatek.items[0].timepiece.brand, 'Patek Philippe');
  assert.equal(payloadPatek.items[0].timepiece.referenceNumber, '3940J');
  assert.equal(payloadPatek.items[0].timepiece.caseBraceletMaker, 'Jean-Pierre Hagmann (JPH)');
  assert.equal(payloadPatek.items[0].timepiece.documentationProvenance, 'client_supplied_unverified');

  // 2. Cartier jeweled cocktail watch with Factory Original diamonds on appraisal
  const stCartier = createInitialState('appraisal');
  stCartier.stepIndex = 2; // Step 3: Item Details
  const c = stCartier.items[0];
  c.category = 'Timepieces / Watches';
  c.itemType = 'Watches (including jewelry elements)';
  c.timepieceType = 'Jeweled / Cocktail / Secret Watch';
  c.watchBrand = 'Cartier';
  c.watchModel = 'Baignoire Cocktail Watch';
  c.watchCaseMaterial = 'Platinum (PT950)';
  c.watchGemSettingStatus = 'Factory Original';
  c.watchPapersStatus = 'Original Warranty Card / Certificate (Dated)';
  c.condition = 'Excellent (Minimal Wear)';

  const cartierHtml = renderActiveStep(stCartier, FRONTEND_DATA);
  assert.ok(cartierHtml.includes('<option value="Jeweled / Cocktail / Secret Watch" selected>Jeweled / Cocktail / Secret Watch</option>'));
  assert.ok(cartierHtml.includes('<option value="Factory Original" selected>Factory Original</option>'));

  const dossierCartier = { innerHTML: '' };
  renderDossierCard(dossierCartier, stCartier, FRONTEND_DATA);
  assert.ok(dossierCartier.innerHTML.includes('Jeweled / Cocktail / Secret Watch · Cartier · Baignoire Cocktail Watch'));
  assert.ok(dossierCartier.innerHTML.includes('Factory Original'));

  // 3. F.P. Journe + unlisted independent watchmaker preserved verbatim across remaining modes
  const modeStepMap = [
    ['trade-buy', 1, 'F.P. Journe'],
    ['retail-buy', 1, 'F.P. Journe'],
    ['retail-sell', 1, 'Atelier Bespoke Horology (Unlisted)'],
    ['estate', 1, 'F.P. Journe'],
  ];
  for (const [mode, stepIdx, brand] of modeStepMap) {
    const st = createInitialState(mode);
    st.stepIndex = stepIdx;
    st.items[0].category = 'Timepieces / Watches';
    st.items[0].watchBrand = brand;
    st.items[0].watchModel = 'Chronomètre Bleu';
    const html = renderActiveStep(st, FRONTEND_DATA);
    assert.ok(html.includes('Timepiece / Horological Specifications'), `${mode}: watch specs panel must render`);
    assert.ok(html.includes(`value="${brand}"`), `${mode}: brand "${brand}" preserved verbatim`);
  }
});

test('Every <select> across all intake modes offers Other (specify) and records verbatim values into the Digital Case Dossier without mutating shared-gem-brain', () => {
  const snapshots = [];

  // Render every step across all 6 modes (plus category sub-views & Rapid Sheet)
  for (const mode of ['retail-buy', 'retail-sell', 'estate', 'trade-buy', 'trade-sell', 'appraisal']) {
    const steps = getStepsForMode(mode);
    for (let s = 0; s < steps.length; s++) {
      const st = createInitialState(mode);
      st.stepIndex = s;
      if (mode === 'appraisal') st.items[0].includeGemLabDetails = true;
      snapshots.push({ label: `${mode}:step${s}`, html: renderActiveStep(st, FRONTEND_DATA, { ocrEnabled: true }) });
    }
  }
  for (const cat of ['Natural Diamond', 'Fancy Color Diamond', 'Colored Gemstone', 'Pearls', 'Fine / Signed Jewelry', 'Timepieces / Watches']) {
    const st = createInitialState('retail-buy');
    st.stepIndex = 1;
    st.items[0].category = cat;
    snapshots.push({ label: `retail-buy:${cat}`, html: renderActiveStep(st, FRONTEND_DATA) });
  }
  for (const mode of ['trade-buy', 'trade-sell']) {
    for (const cat of ['Signed / Estate Jewelry', 'Timepieces / Watches']) {
      const st = createInitialState(mode);
      st.layout = 'rapid';
      st.items[0].category = cat;
      snapshots.push({ label: `${mode}:rapid:${cat}`, html: renderActiveStep(st, FRONTEND_DATA, { ocrEnabled: true }) });
    }
  }

  let totalSelectsChecked = 0;
  for (const { label, html } of snapshots) {
    const matches = [...html.matchAll(/<select\b[^>]*>([\s\S]*?)<\/select>/gi)];
    for (const m of matches) {
      totalSelectsChecked++;
      const inner = m[1];
      assert.ok(
        /value="(?:Other|OTHER)"/.test(inner),
        `${label}: every <select> must include an Other / OTHER fallback option. Got: ${m[0].slice(0, 140)}`
      );
    }
  }
  assert.ok(totalSelectsChecked >= 60, `Expected >=60 dropdowns audited across all flows, checked ${totalSelectsChecked}`);

  // Verify free-text "Other (specify)" inputs render & flow verbatim into Dossier for
  // Case Material, Complications, Dial Finish, Era, Attribution, Metal, Treatment, and Laboratory
  const stWatch = createInitialState('trade-sell');
  stWatch.stepIndex = 1;
  const w = stWatch.items[0];
  w.category = 'Timepieces / Watches';
  w.watchBrand = 'Louis Cottier';
  w.watchCaseMaterial = 'Other';
  w.watchDialFinish = 'Other';
  w.watchComplications = 'Other';
  w.watchCaseBraceletMaker = 'Stern Frères (Dial Maker)';
  w.otherValues = {
    watchCaseMaterial: 'Palladium / Enamel Cloisonné',
    watchDialFinish: 'Champlevé World Time Map Enamel',
    watchComplications: 'Heures Universelles + Jump Hour',
  };

  const watchOtherHtml = renderActiveStep(stWatch, FRONTEND_DATA);
  assert.ok(watchOtherHtml.includes('data-bind="item.otherValues.watchCaseMaterial"'));
  assert.ok(watchOtherHtml.includes('data-bind="item.otherValues.watchDialFinish"'));
  assert.ok(watchOtherHtml.includes('data-bind="item.otherValues.watchComplications"'));
  assert.ok(watchOtherHtml.includes('Antoine Gerlach (Key #4)'));
  assert.ok(watchOtherHtml.includes('Stern Frères (Dial Maker)'));

  globalThis.window = { location: { href: 'https://roshanravan.omg.lol/jewelry/?mode=trade-sell' } };
  globalThis.document = { getElementById: () => null };
  const watchDossier = { innerHTML: '' };
  renderDossierCard(watchDossier, stWatch, FRONTEND_DATA);
  assert.ok(watchDossier.innerHTML.includes('Palladium / Enamel Cloisonné'));
  assert.ok(watchDossier.innerHTML.includes('Champlevé World Time Map Enamel'));
  assert.ok(watchDossier.innerHTML.includes('Heures Universelles + Jump Hour'));

  const stJewel = createInitialState('retail-sell');
  stJewel.stepIndex = 1;
  const j = stJewel.items[0];
  j.category = 'Fine / Signed Jewelry';
  j.signedHouse = 'M. Gérard';
  j.metal = 'Other';
  j.eraOrPeriod = 'Other';
  j.attributionStatus = 'Other';
  j.treatmentStatus = 'Other';
  j.laboratory = 'OTHER';
  j.otherValues = {
    metal: '22K High-Karat Granulated Gold',
    eraOrPeriod: 'Belle Époque / 1905 Transitional',
    attributionStatus: 'Workshop Punch — André Vassort',
    treatmentStatus: 'Natural Unheated — Vintage Foil-Back',
    laboratory: 'AIGS Bangkok',
  };

  const jewelHtml = renderActiveStep(stJewel, FRONTEND_DATA);
  assert.ok(jewelHtml.includes('data-bind="item.otherValues.metal"'));
  assert.ok(jewelHtml.includes('data-bind="item.otherValues.eraOrPeriod"'));
  assert.ok(jewelHtml.includes('data-bind="item.otherValues.attributionStatus"'));
  assert.ok(jewelHtml.includes('data-bind="item.otherValues.treatmentStatus"'));

  const jewelPayload = buildDossierPayload(stJewel, FRONTEND_DATA);
  assert.equal(jewelPayload.items[0].jewelry.metal, '22K High-Karat Granulated Gold');
  assert.equal(jewelPayload.items[0].jewelry.eraOrPeriod, 'Belle Époque / 1905 Transitional');
  assert.equal(jewelPayload.items[0].jewelry.attributionStatus, 'Workshop Punch — André Vassort');
  assert.equal(jewelPayload.items[0].gemstone.treatmentStatus, 'Natural Unheated — Vintage Foil-Back');
  assert.equal(jewelPayload.items[0].labReport.laboratory, 'Other / Unlisted Lab: AIGS Bangkok');

  const jewelDossierText = formatDossierText(stJewel, FRONTEND_DATA);
  assert.ok(jewelDossierText.includes('Metal: 22K High-Karat Granulated Gold'));
  assert.ok(jewelDossierText.includes('Attribution / Mark Status: Workshop Punch — André Vassort'));
  assert.ok(jewelDossierText.includes('Other / Unlisted Lab: AIGS Bangkok'));
});
