/**
 * Rule-Based Concierge Insights & Client-Side FTC 16 CFR Part 23 Disclosure Sentinel.
 * Ported from MineralAtlas TradeDisclosureEngine.kt, labs.json, and disclosures.json.
 *
 * Strictly advisory & educational — never authenticates items, issues appraisals,
 * or quotes binding commercial offers.
 */

import { MODE_META } from './state.js';

function getStoneBucket(item) {
  const cat = (item.category || '').toLowerCase();
  const sp = (item.speciesOrVariety || '').toLowerCase();
  if (cat.includes('diamond')) return 'diamond';
  if (cat.includes('pearl') || sp.includes('pearl')) return 'pearl';
  if (sp.includes('emerald')) return 'emerald';
  if (sp.includes('ruby') || sp.includes('sapphire') || sp.includes('padparadscha')) return 'corundum';
  if (cat.includes('colored') || sp) return 'colored_general';
  return null;
}

export function getTreatmentOptionsForItem(item, data) {
  const bucket = getStoneBucket(item) || 'colored_general';
  const entry = data.disclosures.stoneInsights[bucket] || data.disclosures.stoneInsights.colored_general;
  return entry ? entry.treatmentOptions : [];
}

/**
 * Evaluates a single item for FTC misnomers, treatment contradictions (C08),
 * trade color term cautions, lab pre-verification notes, and stone insights.
 */
export function evaluateItemInsights(item, mode, data) {
  const insights = [];
  const flags = [];
  const meta = MODE_META[mode] || { tone: 'retail' };
  const isTrade = meta.tone === 'trade';

  const combinedText = [
    item.speciesOrVariety,
    item.speciesOther,
    item.itemTypeOther,
    item.signedHouse,
    item.hallmarks,
    item.originPreferenceOrClaim,
    item.notes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  // 1. MineralAtlas FTC Misnomer Sentinel (13 classic misnomers)
  for (const m of data.disclosures.misnomers || []) {
    if (combinedText.includes(m.phrase)) {
      const msg = `"${m.phrase}" — ${m.caution}`;
      insights.push({
        kind: 'warn',
        badge: 'FTC Nomenclature Note',
        title: `Verify Terminology: "${m.phrase}"`,
        body: m.caution,
      });
      flags.push({ ruleId: 'FTC-MISNOMER', severity: 'review', message: msg });
    }
  }

  // 2. C08 Mandatory Treatment Contradiction Check
  const treatedSelected = ['hpht_clarity', 'moderate_oil', 'resin_polymer', 'standard_heat', 'flux_glass_diff', 'cultured_treated'].includes(
    item.treatmentStatus
  );
  if (treatedSelected && combinedText) {
    const hitKeyword = (data.disclosures.contradictionKeywords || []).find((kw) =>
      combinedText.includes(kw.toLowerCase())
    );
    if (hitKeyword) {
      const msg = `Treatment field indicates an enhanced/treated material, while notes mention "${hitKeyword}". Please clarify before submission so Rayan Gems reviews accurately.`;
      insights.push({
        kind: 'conflict',
        badge: 'Disclosure Contradiction (C08)',
        title: 'Resolve Treatment vs. Notes Mismatch',
        body: msg,
      });
      flags.push({ ruleId: 'C08-CONTRADICTION', severity: 'conflict', message: msg });
    }
  }

  // 3. Trade Color Term Caution (Pigeon's Blood, Royal Blue, Kashmir, Padparadscha, Paraíba, etc.)
  if (combinedText) {
    for (const term of data.disclosures.tradeColorTerms || []) {
      const needle = term.term.toLowerCase().split('/')[0].trim();
      if (needle.length >= 4 && combinedText.includes(needle)) {
        insights.push({
          kind: 'info',
          badge: 'Trade Color Term Reference',
          title: `${term.term} (${term.standardizationStatus})`,
          body: term.advisoryNote,
        });
        break; // Show at most one trade color card per item to keep UX calm
      }
    }
  }

  // 4. Lab Pre-Verification & Report Format Guidance
  if (item.laboratory) {
    const labEntry = (data.labs.labs || []).find((l) => l.code === item.laboratory);
    if (labEntry) {
      let formatWarning = '';
      if (item.reportNumber && labEntry.reportPattern) {
        try {
          const rx = new RegExp(labEntry.reportPattern);
          if (!rx.test(item.reportNumber.trim())) {
            formatWarning = ` Note: ${labEntry.code} numbers are typically formatted as: ${labEntry.reportNumberHint}.`;
          }
        } catch {
          // Ignore invalid regex
        }
      }
      insights.push({
        kind: formatWarning ? 'warn' : 'gold',
        badge: labEntry.code === 'NONE' ? 'Advisory Guidance' : `${labEntry.code} Pre-Verification`,
        title: labEntry.code === 'NONE' ? 'No Certificate Needed to Begin' : `${labEntry.trade_label} Report Insight`,
        body: `${labEntry.preVerifyNote}${formatWarning}`,
      });
    }
  }

  // 5. Stone-Specific Concierge Insight (Dual Retail / Trade Voice)
  const bucket = getStoneBucket(item);
  if (bucket && data.disclosures.stoneInsights[bucket]) {
    const si = data.disclosures.stoneInsights[bucket];
    insights.push({
      kind: 'gold',
      badge: isTrade ? 'Trade Spec Checklist' : 'Concierge Gemology Insight',
      title:
        bucket === 'diamond'
          ? 'Diamond Evaluation Factors'
          : bucket === 'emerald'
            ? 'Emerald Clarity Filler & Origin Note'
            : bucket === 'corundum'
              ? 'Ruby & Sapphire Heat / Origin Note'
              : bucket === 'pearl'
                ? 'Natural vs. Cultured Pearl Note'
                : 'Colored Stone Treatment & Origin Note',
      body: isTrade ? si.trade_insight : si.retail_insight,
    });
  }

  return { insights, flags };
}

/**
 * Evaluates USPAP Function -> Purpose pairing for the Standalone Appraisal flow.
 */
export function evaluateAppraisalInsight(appraisal, data) {
  if (!appraisal || !appraisal.function) return null;
  const pairing = (data.disclosures.appraisalPairings || {})[appraisal.function];
  if (!pairing) return null;
  const matches = appraisal.purpose === pairing.recommendedPurpose;
  return {
    recommendedPurpose: pairing.recommendedPurpose,
    matches,
    title: matches
      ? `Standard Pairing Confirmed: ${appraisal.function} → ${pairing.recommendedPurpose}`
      : `Recommended Pairing: ${appraisal.function} → ${pairing.recommendedPurpose}`,
    body: pairing.insight,
  };
}
