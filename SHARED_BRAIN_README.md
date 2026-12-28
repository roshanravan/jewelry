# Rayan Gems Inc. — Shared Gem Brain (`shared-gem-brain`) Reference

This repository hosts the **public-safe, read-only Shared Knowledge Layer** for gemological certificate scanning, MineralAtlas trade taxonomies, and FTC 16 CFR Part 23 disclosure references—designed to be consumed by both the **Smart Jewelry Concierge** (`roshanravan/jewelry`) and internal tools such as **`rayan-gems-desk`**.

> **Zero-Leak Invariant:** Every JSON file under `frontend/shared-gem-brain/` is 100% public trade reference material—**zero** API keys, **zero** D1/Drive/Cloudflare IDs, **zero** pricing formulas, and **zero** client PII.

---

## 1. Published Read-Only URLs & Schema Version

- **Current `schema_version`:** `1.2.0`
- **Primary Published Base URL (GitHub Pages · CORS `Access-Control-Allow-Origin: *`):**
  `https://roshanravan.omg.lol/jewelry/shared-gem-brain/`
- **Secondary Mirror (GitHub Raw):**
  `https://raw.githubusercontent.com/roshanravan/jewelry/main/frontend/shared-gem-brain/`

| Artifact | Published GitHub Pages URL | Purpose |
|---|---|---|
| **Manifest** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/manifest.json` | `schema_version` (`1.2.0`), `updated_at`, `cache_ttl_seconds` (`600`), and full file index |
| **Lab Scanner Rules** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/lab-scanner-rules.json` | Lab issuer registry (`GIA`, `GRS`, `SSEF`, `AGL`, `Gübelin`, `Lotus`, `CDC` / C. Dunaigre Consulting GmbH, `IGI`, `HRD` + graceful `Other / Unlisted Lab` verbatim fallback), hybrid `pdfjs-dist` + capped-JPEG defaults (`≤1560px`, quality `0.88`), lean strict-JSON prompt, Workers AI model defaults (`@cf/google/gemma-4-26b-a4b-it` → `@cf/meta/llama-3.2-11b-vision-instruct`), and parser/normalizer spec |
| **Gem Taxonomy** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/gem-taxonomy.json` | Public trade scales: shapes & cuts (incl. `Square Emerald Cut`), diamond color/fancy/clarity (`FL`–`I3`), finish, fluorescence, girdle, culet, pearls, metals/stamps, origins, eras, signed houses |
| **FTC Disclosures** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/ftc-disclosures.json` | FTC 16 CFR Part 23 misnomers (`Brazilian emerald`, `smoky topaz`, `Herkimer diamond`, `Majorca cultured`, etc.), contradiction keywords, AGTA/CIBJO enhancement codes, and trade color callout cautions |
| **Signed Houses** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/signed-houses.json` | Auction-grade Signed Jewelry Houses registry (Place Vendôme, Fifth Ave, French Art Deco/Retro incl. `M. Gérard` / `André Vassort`, American heritage/modern, British, Italian/Mediterranean, German/Austrian/Swiss/Russian, Asian/museum contemporary, plus `artist_jewelry` — `Alexander Calder`, `Salvador Dalí`, `Pablo Picasso`), 47th St trade-show ID plate aliases, `attribution_statuses`, `notable_retailers_double_signed`, and `is_jeweler_watchmaker` crossover flags |
| **Watch Brands** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/watch-brands.json` | Auction-house Watches & Timepieces brand registry (Holy Trinity, blue-chip luxury/sport/dress, vintage chronographs/military, jeweler-watchmakers, GPHG/AHCI independents, historic pocket watch & chronometer masters incl. `Louis Cottier` & `David Ramsay`), `double_signed_watch_retailers`, and `notable_case_and_dial_makers` (`JPH`, `FB`, `GF`, `Antoine Gerlach (Key #4)`, `Georges Croisier (Key #5)`, `Markowski (Key #8)`, `Edouard Wenger`, `Stern Frères (Dial Maker)`) |
| **Watch Taxonomy** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/watch-taxonomy.json` | Horological enumerations: `timepiece_types`, `case_materials`, `case_shapes`, `caseback_types`, `winding_types`, `movement_certifications`, `complications`, `dial_materials_finishes`, `marker_lume_types`, `crystal_types`, `bezel_types`, `clasp_types`, `gem_setting_statuses`, `box_statuses`, `papers_statuses`, `condition_grades`, `case_polish_statuses`, `dial_statuses`, `running_statuses`, `recommended_media_slots` |
| **Plaque Tags** | `https://roshanravan.omg.lol/jewelry/shared-gem-brain/plaque-tags.json` | Reusable trade-show display plaque tag groups (`metals`, `eras_and_decades`, `origins`, `cert_and_treatment_tags` — zero pricing) |

---

## 2. Shared Knowledge + Thin Per-Project Manifest Architecture

| Layer | Location | What Belongs Here |
|---|---|---|
| **Shared Gem Brain** *(public read-only)* | `frontend/shared-gem-brain/*.json` | Lab issuer registry, lean extraction prompt, hybrid PDF-text + capped-JPEG parameters, response parser rules, MineralAtlas taxonomies, FTC 16 CFR Part 23 disclosures |
| **Thin Concierge Manifest** *(public site policy)* | `concierge-brain/concierge_manifest.json` | `mode: "public-concierge"`, allowed UI fields, Turnstile verification, rate limits, zero public storage, mandatory physical inspection notice, Resend dossier relay |
| **Thin Desk Manifest** *(Step 3 in `rayan-gems-desk`)* | Local to `rayan-gems-desk` | `mode: "internal-desk"`, D1/R2/Drive bindings, internal auth, private invoicing/appraisal fields (never published here) |

---

## 3. Hybrid Document Extraction Pipeline (No `3.0x` PNG Render)

1. **Digital PDFs (`pdfjs-dist` client-side):**
   - Extract embedded text via `page.getTextContent()` sorted by `(y descending, x ascending)` (`row_y_tolerance_pt: 3.0`) for verbatim string fidelity (`VVS1` never shortened to `VS1`, full `Square Emerald Cut`, full `Thick - Very Thick (polished)`, `Culet: None`).
   - Render Page 1 to a **dimension-capped JPEG** (`max_longest_edge_px: 1560`, `jpeg_quality: 0.88`) so Vision AI verifies diagram-only values (GIA crown horizontal bar = `table_pct`, vertical table-to-culet line = `depth_pct`).
   - Preserve the **original `.pdf` untouched** for Resend / archive storage.
2. **Scanned / Photo PDFs & Images:**
   - When embedded text `< 40` chars, automatically fall back to Vision AI using the capped JPEG (`≤1560px`, `q=0.88`).
3. **Workers AI Execution & Guardrails:**
   - Primary: `@cf/google/gemma-4-26b-a4b-it` (`max_completion_tokens: 1280`).
   - Fallback: `@cf/meta/llama-3.2-11b-vision-instruct` (`max_tokens: 1280`) with automatic one-shot `{ prompt: "agree" }` retry on Cloudflare error `5016`.
   - Zero-field guardrail: never display a green success badge when `populatedCount === 0`; show an amber/red diagnostic warning with payload size, mode, error, or raw response preview.

---

## 4. Plugging Into `rayan-gems-desk` (Step 3 Quick Start)

Fetch `lab-scanner-rules.json` at the edge with a 10-minute `caches.default` TTL and keep a bundled local JSON fallback copy so your Worker never fails if GitHub Pages is briefly unreachable:

```js
const SHARED_BRAIN_URL = 'https://roshanravan.omg.lol/jewelry/shared-gem-brain/lab-scanner-rules.json';

async function loadSharedRules(bundledFallback) {
  const cacheKey = new Request(SHARED_BRAIN_URL);
  const hit = await caches.default.match(cacheKey);
  if (hit) return hit.json();
  try {
    const res = await fetch(SHARED_BRAIN_URL, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      const json = await res.json();
      await caches.default.put(
        cacheKey,
        new Response(JSON.stringify(json), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' },
        })
      );
      return json;
    }
  } catch {}
  return bundledFallback;
}
```
