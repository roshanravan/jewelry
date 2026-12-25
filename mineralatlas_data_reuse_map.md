# MineralAtlas R&D Reuse & Data Extraction Map
**Instructions for Antigravity**

Do **not** reinvent gemological taxonomies, lab lists, treatment disclosures, or case record schemas from scratch. Extract clean, stripped-down, static JSON modules from the existing **MineralAtlas** repository and place them in `frontend/data/`.

---

## 1. Reusable Modules to Extract

| MineralAtlas Source | Target File in Concierge Repo | Purpose in Concierge Website |
| :--- | :--- | :--- |
| **Gemstone & Diamond Database** | `frontend/data/gemstones.json` | Powers structured dropdowns for species, varieties, diamond shapes/cuts, 4Cs (Carat, Color, Clarity, Cut), and fancy color grades. |
| **Multi-Lab Comparator** | `frontend/data/labs.json` | Standardizes laboratory report inputs (GIA, GRS, AGL, SSEF, Gübelin, HRD, IGI) and report number formatting/verification hints. |
| **Disclosure Checker** | `frontend/data/disclosures.json` | Drives conditional follow-up questions and "Concierge Insight" tooltips based on stone type (e.g., Emerald → oil/clarity enhancement & origin; Ruby/Sapphire → heat treatment & origin; Diamond → natural vs. lab-grown, HPHT/clarity enhancement). |
| **Appraisal Companion & Shared Jewelry Record** | `frontend/data/case_schema.json` | Defines the unified **Digital Case Dossier** JSON structure so Retail, Trade, and Appraisal inquiries all share a consistent data format. |

---

## 2. Extraction Rules for Antigravity
1. **Keep It Lightweight:** Only export the fields needed for client intake and dropdowns (names, categories, lab codes, treatment flags, brief client-friendly hints). Do **not** copy heavy internal MineralAtlas assets, proprietary pricing formulas, or unrelated modules.
2. **Dual Terminology Support:** Where applicable, support a `retail_label` (clear, educational wording for private clients) and a `trade_label` (concise industry terminology for dealers/wholesalers).
3. **Standalone Independence:** The Concierge website must have **zero runtime dependency** on the MineralAtlas repository. Once exported into `frontend/data/*.json`, the site must run completely independently.
4. **AI Brain Sync:** Copy a compact summary of `labs.json` and `disclosures.json` into `concierge-brain/gemology_context.json` so the optional AI concierge uses the exact same gemological standards as the web forms.