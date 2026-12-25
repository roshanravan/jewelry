#!/usr/bin/env python3
"""
MineralAtlas -> Rayan Gems Smart Jewelry Concierge Data Extractor (Dev-Only Utility)

Extracts compact, curated, dual-terminology (retail_label / trade_label) static JSON modules
from the local MineralAtlas v1.5.0 knowledge assets into:
  - frontend/data/gemstones.json
  - frontend/data/labs.json
  - frontend/data/disclosures.json
  - concierge-brain/gemology_context.json

Once generated, the Concierge repository has ZERO runtime or build dependency on MineralAtlas.
No proprietary pricing logic, heavy internal assets, or client PII are ever exported.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MINERAL_ATLAS_ROOT = Path(
    r"C:\Users\rosha\.gemini\antigravity\scratch\MineralAtlas-v1.5.0-Candidate"
)
KNOWLEDGE_DIR = MINERAL_ATLAS_ROOT / "app" / "src" / "main" / "assets" / "knowledge"
KOTLIN_DIR = (
    MINERAL_ATLAS_ROOT / "app" / "src" / "main" / "java" / "com" / "roshanravan" / "mineralatlas"
)

REPO_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DATA_DIR = REPO_ROOT / "frontend" / "data"
BRAIN_DIR = REPO_ROOT / "concierge-brain"


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, payload: Any) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    path.write_text(text, encoding="utf-8")
    return path.stat().st_size


# Curated fine-jewelry & collector gemstones mapped from MineralAtlas gemstone_encyclopedia.json
CURATED_GEM_IDS = [
    ("gem_ruby", "Ruby", "Ruby (Corundum)", "Big Three"),
    ("gem_blue_sapphire", "Blue Sapphire", "Blue Sapphire (Corundum)", "Big Three"),
    ("gem_padparadscha", "Padparadscha Sapphire", "Padparadscha Sapphire", "Big Three"),
    ("gem_fancy_sapphire", "Fancy Sapphire (Pink, Yellow, Teal, Purple)", "Fancy Sapphire (Corundum)", "Big Three"),
    ("gem_emerald", "Emerald", "Emerald (Beryl)", "Big Three"),
    ("gem_alexandrite", "Alexandrite (Color-Change)", "Alexandrite (Chrysoberyl)", "Collector & Rare"),
    ("gem_cats_eye_chrysoberyl", "Cat's Eye Chrysoberyl", "Cymophane / Cat's Eye Chrysoberyl", "Collector & Rare"),
    ("gem_paraiba", "Paraíba Tourmaline", "Paraíba (Cuprian Tourmaline)", "Collector & Rare"),
    ("gem_spinel", "Spinel (Red, Pink, Cobalt, Lavender)", "Spinel (Red / Jedi / Cobalt)", "Collector & Rare"),
    ("gem_spinel_cobalt", "Cobalt-Blue Spinel", "Cobalt-Blue Spinel", "Collector & Rare"),
    ("gem_jadeite", "Jadeite Jade (Imperial, Lavender, Ice)", "Jadeite Jade (Type A/B/C)", "Collector & Rare"),
    ("gem_opal", "Precious Opal (Black, White, Boulder, Fire)", "Precious Opal (AU / Welo / MX)", "Collector & Rare"),
    ("gem_tsavorite", "Tsavorite Garnet (Vivid Green)", "Tsavorite (Green Grossular)", "Fine Colored Stones"),
    ("gem_demantoid", "Demantoid Garnet (Russian / African)", "Demantoid (Andradite)", "Collector & Rare"),
    ("gem_mandarin_spessartine", "Mandarin Garnet (Spessartine)", "Mandarin Spessartine Garnet", "Fine Colored Stones"),
    ("gem_tanzanite", "Tanzanite", "Tanzanite (Blue-Violet Zoisite)", "Fine Colored Stones"),
    ("gem_aquamarine", "Aquamarine", "Aquamarine (Beryl)", "Fine Colored Stones"),
    ("gem_morganite", "Morganite", "Morganite (Pink Beryl)", "Fine Colored Stones"),
    ("gem_rubellite", "Rubellite & Pink Tourmaline", "Rubellite / Pink Tourmaline", "Fine Colored Stones"),
    ("gem_indicolite", "Indicolite, Chrome & Bi-Color Tourmaline", "Indicolite / Chrome Tourmaline", "Fine Colored Stones"),
    ("gem_imperial_topaz", "Imperial Topaz (Sherry, Golden, Pink)", "Imperial Topaz (Precious)", "Fine Colored Stones"),
    ("gem_peridot", "Peridot", "Peridot (Gem Olivine)", "Fine Colored Stones"),
    ("gem_zircon", "Natural Zircon (Blue, Golden, White)", "Natural Zircon", "Fine Colored Stones"),
    ("gem_kunzite", "Kunzite", "Kunzite (Spodumene)", "Fine Colored Stones"),
    ("gem_moonstone", "Moonstone (Blue Sheen / Adularia)", "Adularia Moonstone", "Fine Colored Stones"),
    ("gem_amethyst", "Amethyst", "Amethyst (Quartz)", "Classic & Ornamental"),
    ("gem_citrine", "Citrine & Ametrine", "Citrine / Ametrine (Quartz)", "Classic & Ornamental"),
    ("gem_turquoise", "Turquoise (Persian / Sleeping Beauty)", "Turquoise", "Classic & Ornamental"),
    ("gem_lapis_lazuli", "Lapis Lazuli", "Lapis Lazuli (Badakhshan)", "Classic & Ornamental"),
    ("gem_coral", "Precious Coral (Oxblood, Angel Skin)", "Precious Coral (Corallium)", "Organic"),
    ("gem_pearl_ref", "Natural or Cultured Pearl", "Pearl (Natural / South Sea / Akoya / Tahitian)", "Organic"),
]


def extract_gemstones(generated_utc: str) -> dict[str, Any]:
    encyc = load_json(KNOWLEDGE_DIR / "gemstone_encyclopedia.json")
    diamond = load_json(KNOWLEDGE_DIR / "diamond_grading_screening.json")
    origins_data = load_json(KNOWLEDGE_DIR / "origins_phenomena.json")
    metals_data = load_json(KNOWLEDGE_DIR / "precious_metals_lab.json")
    history_data = load_json(KNOWLEDGE_DIR / "jewelry_history.json")

    by_id = {g["id"]: g for g in encyc["gemstones"]}
    by_name_lower = {g["name"].lower(): g for g in encyc["gemstones"]}

    def find_gem(gem_id: str, fallback_name: str) -> dict[str, Any] | None:
        if gem_id in by_id:
            return by_id[gem_id]
        needle = fallback_name.split("(")[0].strip().lower()
        for name, item in by_name_lower.items():
            if needle in name:
                return item
        return None

    # Build origin lookup per primary gem keyword
    deposits = []
    for dep in origins_data["deposits"]:
        deposits.append(
            {
                "id": dep["id"],
                "name": dep["name"],
                "country": dep["country"],
                "primaryGems": dep["primaryGems"],
            }
        )

    curated_gems = []
    for gem_id, retail_label, trade_label, tier in CURATED_GEM_IDS:
        src = find_gem(gem_id, retail_label)
        if not src:
            continue
        # Match classic deposits mentioning this gem
        gem_key = retail_label.split("(")[0].split("&")[0].strip().lower()
        matched_origins = []
        for dep in deposits:
            if any(gem_key in pg.lower() or pg.lower() in gem_key for pg in dep["primaryGems"]):
                label = f"{dep['country']} ({dep['name'].split('(')[0].strip()})"
                if label not in matched_origins:
                    matched_origins.append(label)
        curated_gems.append(
            {
                "id": src["id"],
                "retail_label": retail_label,
                "trade_label": trade_label,
                "species": src.get("species", ""),
                "tier": tier,
                "clarityType": src.get("clarityType", ""),
                "mohs": f"{src.get('mohsMin', '')}–{src.get('mohsMax', '')}".strip("–"),
                "commonTreatments": src.get("treatments", [])[:4],
                "classicOrigins": matched_origins[:6],
                "careHint": (src.get("careNotes", "") or "")[:180],
            }
        )

    # Diamond 4Cs & Fancy Color taxonomy (distilled from diamond_grading_screening.json + FancyDiamondEngine.kt)
    diamond_shapes = [
        {"id": "round", "retail_label": "Round Brilliant", "trade_label": "RBC / Round"},
        {"id": "oval", "retail_label": "Oval", "trade_label": "OV"},
        {"id": "emerald", "retail_label": "Emerald Cut (Step Cut)", "trade_label": "EM"},
        {"id": "cushion", "retail_label": "Cushion (Modern or Antique)", "trade_label": "CU / OMB"},
        {"id": "radiant", "retail_label": "Radiant", "trade_label": "RAD"},
        {"id": "pear", "retail_label": "Pear", "trade_label": "PS"},
        {"id": "asscher", "retail_label": "Asscher / Square Emerald", "trade_label": "ASS / SQEM"},
        {"id": "princess", "retail_label": "Princess", "trade_label": "PR"},
        {"id": "marquise", "retail_label": "Marquise", "trade_label": "MQ"},
        {"id": "heart", "retail_label": "Heart", "trade_label": "HS"},
        {"id": "old_european", "retail_label": "Old European Cut (Antique)", "trade_label": "OEC"},
        {"id": "old_mine", "retail_label": "Old Mine Cut (Antique)", "trade_label": "OMC"},
        {"id": "rose_step", "retail_label": "Rose / French / Specialty Cut", "trade_label": "Rose / French / Baguette"},
    ]

    color_groups = [
        {
            "id": cg["id"],
            "retail_label": f"{cg['group']} ({cg['grades'][0]}–{cg['grades'][-1]})",
            "trade_label": f"{cg['grades'][0]}–{cg['grades'][-1]}",
            "grades": cg["grades"],
            "visualTintNote": cg["visualTintNote"],
            "mountingNote": cg["mountingNote"],
            "fluorescenceNote": cg["fluorescenceNote"],
        }
        for cg in diamond["colorGroups"]
    ]

    clarity_grades = [
        {
            "grade": cl["grade"],
            "retail_label": f"{cl['grade']} — {cl['name']}",
            "trade_label": cl["grade"],
            "criteria10x": cl["criteria10x"],
        }
        for cl in diamond["clarityGrades"]
    ]

    # GIA Fancy Color Diamond grading tiers (mirrors FancyDiamondEngine.kt GIA nomenclature)
    fancy_diamond = {
        "intensities": [
            {"id": "faint", "retail_label": "Faint", "trade_label": "Faint"},
            {"id": "very_light", "retail_label": "Very Light", "trade_label": "VL"},
            {"id": "light", "retail_label": "Light", "trade_label": "L"},
            {"id": "fancy_light", "retail_label": "Fancy Light", "trade_label": "FL"},
            {"id": "fancy", "retail_label": "Fancy", "trade_label": "F"},
            {"id": "fancy_intense", "retail_label": "Fancy Intense", "trade_label": "FI"},
            {"id": "fancy_vivid", "retail_label": "Fancy Vivid", "trade_label": "FV"},
            {"id": "fancy_deep", "retail_label": "Fancy Deep", "trade_label": "FD"},
            {"id": "fancy_dark", "retail_label": "Fancy Dark", "trade_label": "FDk"},
        ],
        "hues": [
            "Yellow",
            "Pink",
            "Blue",
            "Green",
            "Orange",
            "Purple",
            "Red",
            "Brown / Champagne / Cognac",
            "Gray",
            "Chameleon / Olive",
            "Black / White",
        ],
        "nomenclatureNote": (
            "GIA colored diamond grades are assessed face-up under standardized daylight conditions; "
            "color origin (natural vs. treated/HPHT/irradiated) requires laboratory spectroscopy."
        ),
    }

    # Metals & Purity Stamps (from precious_metals_lab.json)
    metals = [
        {"id": "pt950", "retail_label": "Platinum (Pt950 / Pt900)", "trade_label": "PT950 / PT900"},
        {"id": "18k_yellow", "retail_label": "18K Yellow Gold (750)", "trade_label": "18KY / 750"},
        {"id": "18k_white", "retail_label": "18K White Gold (750)", "trade_label": "18KW / 750"},
        {"id": "18k_rose", "retail_label": "18K Rose Gold (750)", "trade_label": "18KR / 750"},
        {"id": "14k_gold", "retail_label": "14K Gold — Yellow / White / Rose (585)", "trade_label": "14K / 585"},
        {"id": "22k_24k", "retail_label": "22K / 24K High-Karat Gold (916 / 999)", "trade_label": "22K–24K (916/999)"},
        {"id": "two_tone", "retail_label": "Platinum & Gold Two-Tone (Antique / Signed)", "trade_label": "PT / 18K Two-Tone"},
        {"id": "silver_palladium", "retail_label": "Sterling Silver (925) / Palladium", "trade_label": "925 Ag / Pd950"},
        {"id": "unsure", "retail_label": "Unsure / Unmarked", "trade_label": "Unmarked / TBD"},
    ]

    purity_stamps = [
        {
            "stamp": s["stamp"],
            "metal": s["metal"],
            "nominal": s["nominal"],
            "note": s["note"],
        }
        for s in metals_data["purityStamps"]
    ]

    # Optical phenomena (top collector ones from origins_phenomena.json)
    phenomena = [
        {
            "id": ph["id"],
            "name": ph["name"],
            "classicGems": ph["classicGems"][:4],
        }
        for ph in origins_data["opticalPhenomena"][:8]
    ]

    # Periods & Signed Houses (from jewelry_history.json)
    relevant_period_ids = {
        "georgian",
        "early_romantic",
        "grand_high_victorian",
        "late_aesthetic",
        "arts_crafts",
        "art_nouveau",
        "belle_poque_edwardian",
        "art_deco",
        "retro_wwii",
        "mid_century_modern",
        "space_age_pop_bohemian",
        "postmodern_power_jewelry",
        "contemporary",
    }
    periods = [
        {
            "id": p["id"],
            "name": p["name"],
            "dateDisplay": p["dateDisplay"],
        }
        for p in history_data["periods"]
        if p["id"] in relevant_period_ids
    ]

    cut_evolution = [
        {
            "id": c["id"],
            "name": c["name"],
            "dateRange": c["dateRange"],
        }
        for c in history_data["cutEvolution"][5:]  # Old Mine through Modern Round Brilliant
    ]

    signed_houses = [
        {
            "id": h["id"],
            "name": h["name"],
            "activePeriod": h["activePeriod"],
            "hallmarkNotes": h.get("hallmarkNotes", ""),
        }
        for h in history_data["houses"]
    ]

    return {
        "schema": "rayan.concierge.gemstones.v1",
        "source": "Extracted from MineralAtlas v1.5.0 knowledge modules (standalone snapshot)",
        "generatedUtc": generated_utc,
        "diamond": {
            "shapes": diamond_shapes,
            "colorGroups": color_groups,
            "clarityGrades": clarity_grades,
            "cutGrades": ["Excellent / Ideal", "Very Good", "Good", "Antique / Old Cut", "Guide me on best value"],
            "fluorescence": ["None", "Faint", "Medium Blue", "Strong Blue", "Unsure / Open"],
            "fancy": fancy_diamond,
            "antiqueCuts": cut_evolution,
        },
        "gemstones": curated_gems,
        "phenomena": phenomena,
        "metals": metals,
        "purityStamps": purity_stamps,
        "periods": periods,
        "signedHouses": signed_houses,
    }


def extract_labs(generated_utc: str) -> dict[str, Any]:
    tct = load_json(KNOWLEDGE_DIR / "trade_color_terms.json")
    policies_by_name = {lp["lab"]: lp for lp in tct["labPolicies"]}

    gia_pol = policies_by_name.get("GIA", {})
    grs_pol = policies_by_name.get("GRS", {})
    agl_pol = policies_by_name.get("AGL", {})
    ssef_gub_pol = policies_by_name.get("SSEF & Gübelin", {})

    labs = [
        {
            "code": "GIA",
            "retail_label": "GIA — Gemological Institute of America",
            "trade_label": "GIA",
            "specialties": ["Diamonds", "Fancy Color Diamonds", "Colored Gemstones", "Pearls"],
            "reportNumberHint": "Typically 10 digits (e.g., 2141438171 or 6482190345)",
            "reportPattern": r"^\d{8,12}$",
            "preVerifyNote": "Rayan Gems can pre-verify GIA report numbers via GIA Report Check prior to consultation.",
            "tradeColorStance": gia_pol.get("stance", ""),
            "unheatedRule": gia_pol.get("unheatedRequired", ""),
            "originRule": gia_pol.get("originRule", ""),
        },
        {
            "code": "AGL",
            "retail_label": "AGL — American Gemological Laboratories (NYC)",
            "trade_label": "AGL",
            "specialties": ["Colored Gemstones", "Origin Reports", "Emerald Clarity Enhancement"],
            "reportNumberHint": "Often CS / 10xxxxx or Prestige report code (e.g., 1123456 or CS 80123)",
            "reportPattern": r"^[A-Za-z0-9\-\s]{5,18}$",
            "preVerifyNote": "AGL Prestige & GemBrief reports provide highly regarded NY colored-stone origin & treatment stability analysis.",
            "tradeColorStance": agl_pol.get("stance", ""),
            "unheatedRule": agl_pol.get("unheatedRequired", ""),
            "originRule": agl_pol.get("originRule", ""),
        },
        {
            "code": "GRS",
            "retail_label": "GRS — GemResearch Swisslab",
            "trade_label": "GRS",
            "specialties": ["Ruby", "Sapphire", "Emerald", "Paraíba", "Spinel"],
            "reportNumberHint": "Format GRSYYYY-MMXXXX (e.g., GRS2024-081234)",
            "reportPattern": r"^(GRS)?\d{4}[\-\s]?\d{4,8}$",
            "preVerifyNote": "GRS reports distinguish unheated vs. heated stones and issue GRS-type color designations (e.g., Pigeon's Blood, Royal Blue).",
            "tradeColorStance": grs_pol.get("stance", ""),
            "unheatedRule": grs_pol.get("unheatedRequired", ""),
            "originRule": grs_pol.get("originRule", ""),
        },
        {
            "code": "SSEF",
            "retail_label": "SSEF — Swiss Gemmological Institute",
            "trade_label": "SSEF",
            "specialties": ["Important Colored Gemstones", "Natural Pearls", "Historic Provenance"],
            "reportNumberHint": "Typically 5–6 digits (e.g., 128450)",
            "reportPattern": r"^\d{5,8}$",
            "preVerifyNote": "SSEF is a premier Swiss auction-house benchmark; harmonized with Gübelin on strict unheated criteria for top trade color callouts.",
            "tradeColorStance": ssef_gub_pol.get("stance", ""),
            "unheatedRule": ssef_gub_pol.get("unheatedRequired", ""),
            "originRule": ssef_gub_pol.get("originRule", ""),
        },
        {
            "code": "GUBELIN",
            "retail_label": "Gübelin Gem Lab (Switzerland)",
            "trade_label": "Gübelin",
            "specialties": ["Important Colored Gemstones", "Origin & Provenance", "Auction Gems"],
            "reportNumberHint": "Typically 8 digits YYMMXXXX (e.g., 23051042)",
            "reportPattern": r"^\d{7,10}$",
            "preVerifyNote": "Gübelin Gem Lab reports carry top international auction credibility and strict unheated standards for Pigeon's Blood / Royal Blue.",
            "tradeColorStance": ssef_gub_pol.get("stance", ""),
            "unheatedRule": ssef_gub_pol.get("unheatedRequired", ""),
            "originRule": ssef_gub_pol.get("originRule", ""),
        },
        {
            "code": "HRD",
            "retail_label": "HRD Antwerp",
            "trade_label": "HRD",
            "specialties": ["Diamonds", "European Trade"],
            "reportNumberHint": "Typically 11–12 digits (e.g., 220000123456)",
            "reportPattern": r"^\d{8,14}$",
            "preVerifyNote": "HRD Antwerp reports are widely recognized across European diamond bourses (WFDB).",
            "tradeColorStance": "European diamond laboratory standard",
            "unheatedRule": "",
            "originRule": "",
        },
        {
            "code": "IGI",
            "retail_label": "IGI — International Gemological Institute",
            "trade_label": "IGI",
            "specialties": ["Diamonds", "Laboratory-Grown Diamonds", "Mounted Jewelry"],
            "reportNumberHint": "Often LG/F/M prefix + digits (e.g., LG612345678 or 582341092)",
            "reportPattern": r"^[A-Za-z]{0,3}\d{7,12}$",
            "preVerifyNote": "IGI reports clearly note whether a diamond is natural or laboratory-grown; Rayan Gems reviews grading consistency in person.",
            "tradeColorStance": "Broad diamond & jewelry certification",
            "unheatedRule": "",
            "originRule": "",
        },
        {
            "code": "OTHER",
            "retail_label": "Other Laboratory (AGS, EGL, Lotus, C. Dunaigre, etc.)",
            "trade_label": "Other Lab (AGS / Lotus / CDC / EGL)",
            "specialties": ["Varies by lab"],
            "reportNumberHint": "Enter lab name & report number in notes",
            "reportPattern": "",
            "preVerifyNote": "Older or non-tier-1 reports may benefit from re-certification strategy before resale or auction placement.",
            "tradeColorStance": "Evaluated on a case-by-case basis",
            "unheatedRule": "",
            "originRule": "",
        },
        {
            "code": "NONE",
            "retail_label": "No Lab Report / Unsure",
            "trade_label": "No Cert / Uncert",
            "specialties": [],
            "reportNumberHint": "",
            "reportPattern": "",
            "preVerifyNote": "No certificate is required to begin. Rayan Gems advises when submitting to GIA, AGL, or Swiss labs adds meaningful market value.",
            "tradeColorStance": "",
            "unheatedRule": "",
            "originRule": "",
        },
    ]

    # Mirror MultiLabComparatorEngine.kt taxonomy for consistent dossier records
    return {
        "schema": "rayan.concierge.labs.v1",
        "source": "Extracted from MineralAtlas trade_color_terms.json & MultiLabComparatorEngine.kt",
        "generatedUtc": generated_utc,
        "labs": labs,
        "reportKinds": ["original", "revision", "supplement"],
        "observationStates": [
            "client_reported",
            "certificate_stated",
            "unverified",
            "not_reported",
        ],
        "comparatorNote": (
            "Different gemological laboratories maintain independent masterstones and criteria for trade color "
            "callouts and geographic origin opinions. Rayan Gems never assumes automatic equivalence across labs."
        ),
    }


def extract_misnomers_from_kotlin() -> list[dict[str, str]]:
    """Parse MISNOMER_CAUTIONS directly from MineralAtlas TradeDisclosureEngine.kt."""
    kt_path = KOTLIN_DIR / "TradeDisclosureEngine.kt"
    text = kt_path.read_text(encoding="utf-8")
    pattern = re.compile(r'"([^"]+)"\s+to\s+"([^"]+)"')
    block_match = re.search(r"MISNOMER_CAUTIONS.*?listOf\((.*?)\n\s*\)", text, re.S)
    results = []
    if block_match:
        for term, caution in pattern.findall(block_match.group(1)):
            results.append({"phrase": term.lower(), "caution": caution})
    return results


def extract_disclosures(generated_utc: str) -> dict[str, Any]:
    ts = load_json(KNOWLEDGE_DIR / "treatments_synthetics.json")
    tct = load_json(KNOWLEDGE_DIR / "trade_color_terms.json")
    misnomers = extract_misnomers_from_kotlin()

    enhancements = [
        {
            "code": e["code"],
            "name": e["name"],
            "commonGems": e["commonGems"],
            "stability": e["stability"],
            "careWarning": e.get("careWarning", ""),
            "disclosurePhrase": e.get("disclosurePhrase", ""),
        }
        for e in ts["enhancementCodes"]
    ]

    emerald_fillers = [
        {
            "id": f["id"],
            "name": f["name"],
            "category": f["category"],
            "stability": f["stability"],
            "reversibility": f["reversibility"],
        }
        for f in ts["emeraldFillers"]
    ]

    trade_color_terms = [
        {
            "id": t["id"],
            "term": t["term"],
            "species": t["gemstoneSpecies"],
            "standardizationStatus": t["standardizationStatus"],
            "advisoryNote": (t.get("commercialUsage") or t.get("scientificDescription") or "")[:200],
        }
        for t in tct["terms"]
    ]

    # Stone-specific conditional insight rules for intake UX
    stone_insights = {
        "diamond": {
            "retail_insight": (
                "Natural vs. laboratory-grown origin, fluorescence, and cut proportions significantly affect "
                "long-term value. Note if a stone has older paperwork or an antique cut (Old European / Old Mine)."
            ),
            "trade_insight": (
                "Specify natural vs. LG, fluorescence ceiling, BGM/milky restrictions, and whether HPHT/clarity-enhanced "
                "goods are excluded."
            ),
            "treatmentOptions": [
                {"id": "natural_untreated", "retail_label": "Natural & Untreated", "trade_label": "Natural / Untreated"},
                {"id": "natural_open", "retail_label": "Natural (Unsure on Treatment)", "trade_label": "Natural (TBD)"},
                {"id": "lab_grown", "retail_label": "Laboratory-Grown Diamond", "trade_label": "LG (CVD / HPHT)"},
                {"id": "hpht_clarity", "retail_label": "HPHT Color / Clarity Enhanced", "trade_label": "HPHT / CE / Drilled"},
                {"id": "unsure", "retail_label": "Unsure — Need Specialist Review", "trade_label": "Unknown"},
            ],
        },
        "emerald": {
            "retail_insight": (
                "Nearly all natural emeralds have surface-reaching fissures; traditional cedarwood oil (Minor/Insignificant) "
                "is industry-accepted, whereas hardened resin/polymer fillers or dyed oils substantially impact value and care."
            ),
            "trade_insight": (
                "Specify clarity enhancement ceiling (No Oil / Insignificant / Minor Oil only vs. Resin/Opticon) and "
                "origin requirement (Colombia / Zambia / Brazil)."
            ),
            "treatmentOptions": [
                {"id": "no_oil", "retail_label": "No Oil / Untreated (Rare)", "trade_label": "No Oil (None)"},
                {"id": "minor_oil", "retail_label": "Insignificant to Minor Traditional Oil", "trade_label": "Insig / Minor Oil (F1)"},
                {"id": "moderate_oil", "retail_label": "Moderate Oil", "trade_label": "Moderate Oil (F2)"},
                {"id": "resin_polymer", "retail_label": "Resin / Polymer Filled (Opticon / ExCel)", "trade_label": "Resin / Polymer"},
                {"id": "unsure", "retail_label": "Unsure — Check Lab Report or Review", "trade_label": "Unknown / TBD"},
            ],
        },
        "corundum": {
            "retail_insight": (
                "For rubies and sapphires, the distinction between Unheated (No Heat), standard thermal enhancement (H), "
                "flux-healed fractures, beryllium diffusion, or lead-glass composite filling drives dramatic differences in value and durability."
            ),
            "trade_insight": (
                "State No Heat vs. H(a)/H(b) tolerance; explicitly flag exclusion of flux H(c)/H(d), Be-diffusion, "
                "and lead-glass composites (CE). Lab callouts (Pigeon's Blood / Royal Blue) vary by lab."
            ),
            "treatmentOptions": [
                {"id": "unheated", "retail_label": "Unheated / Natural (No Indications of Heating)", "trade_label": "No Heat (N)"},
                {"id": "standard_heat", "retail_label": "Standard Heat Only (Permanent)", "trade_label": "Heat Only (H / H(a))"},
                {"id": "open_heat", "retail_label": "Open to Guidance on Unheated vs. Heated", "trade_label": "Open (No Glass/Be)"},
                {"id": "flux_glass_diff", "retail_label": "Flux-Healed / Diffused / Glass-Filled (Disclose)", "trade_label": "H(c)/U/CE"},
                {"id": "unsure", "retail_label": "Unsure — Need Lab / Specialist Review", "trade_label": "Unknown / TBD"},
            ],
        },
        "colored_general": {
            "retail_insight": (
                "Some treatments (such as routine heating in aquamarine or tanzanite) are permanent and widely accepted; "
                "others (coating, dyeing, resin impregnation, or irradiation) require special care and full disclosure."
            ),
            "trade_insight": (
                "State treatment tolerance (N / E / H), lab origin requirement if applicable, and any species/variety verification needs."
            ),
            "treatmentOptions": [
                {"id": "untreated", "retail_label": "Untreated Preferred", "trade_label": "Untreated (N)"},
                {"id": "routine", "retail_label": "Routine Permanent Treatments Acceptable", "trade_label": "Routine (E / H)"},
                {"id": "disclosed_any", "retail_label": "Open if Properly Disclosed", "trade_label": "Open w/ Disclosure"},
                {"id": "unsure", "retail_label": "Unsure — Guide Me", "trade_label": "Unknown / TBD"},
            ],
        },
        "pearl": {
            "retail_insight": (
                "Natural pearls command dramatically different markets from cultured pearls (South Sea, Akoya, Tahitian, Freshwater). "
                "Determining natural vs. cultured status requires X-ray radiography at a recognized laboratory."
            ),
            "trade_insight": (
                "Specify Natural (X-ray cert required) vs. Cultured (SS / Tahitian / Akoya / FW), mm range, luster, nacre, and overtone."
            ),
            "treatmentOptions": [
                {"id": "natural_pearl", "retail_label": "Natural Pearl (Lab X-Ray Verified)", "trade_label": "Natural Pearl"},
                {"id": "cultured_natural_color", "retail_label": "Cultured Pearl (Natural Color)", "trade_label": "Cultured / Nat Color"},
                {"id": "cultured_treated", "retail_label": "Cultured Pearl (Bleached / Dyed / Irradiated)", "trade_label": "Cultured / Treated"},
                {"id": "unsure", "retail_label": "Unsure (Natural vs. Cultured vs. Imitation)", "trade_label": "Unknown"},
            ],
        },
    }

    # Appraisal Function -> Recommended Purpose pairing (USPAP-aligned educational guidance)
    appraisal_pairings = {
        "Insurance": {
            "recommendedPurpose": "Retail Replacement Value",
            "insight": (
                "Insurance coverage typically pairs with Retail Replacement Value (RRV)—the cost to replace the item "
                "with one of like kind and quality in the primary retail market."
            ),
        },
        "Estate planning": {
            "recommendedPurpose": "Fair Market Value",
            "insight": (
                "IRS-compliant estate planning and probate valuations generally require Fair Market Value (FMV)—the price "
                "agreed between a willing buyer and willing seller, neither under compulsion."
            ),
        },
        "Divorce settlement": {
            "recommendedPurpose": "Fair Market Value",
            "insight": (
                "Equitable distribution typically uses Fair Market Value (FMV) or Marketable Cash Value rather than "
                "inflated retail replacement figures."
            ),
        },
        "Donation": {
            "recommendedPurpose": "Fair Market Value",
            "insight": (
                "Charitable contributions (IRS Form 8283 thresholds) require Fair Market Value (FMV) prepared by a qualified independent appraiser."
            ),
        },
        "Resale": {
            "recommendedPurpose": "Fair Market Value",
            "insight": (
                "Resale planning aligns with Fair Market Value or secondary-market realization estimates—distinct from retail replacement."
            ),
        },
        "Liquidation": {
            "recommendedPurpose": "Liquidation Value",
            "insight": (
                "Time-constrained sales use Orderly or Forced Liquidation Value, reflecting immediate secondary-market liquidity."
            ),
        },
        "Bankruptcy": {
            "recommendedPurpose": "Liquidation Value",
            "insight": (
                "Bankruptcy filings commonly require Liquidation Value or Fair Market Value depending on court directive."
            ),
        },
        "Collateral": {
            "recommendedPurpose": "Liquidation Value",
            "insight": (
                "Lending collateral assessments typically focus on Wholesale or Liquidation Value to reflect recovery security."
            ),
        },
        "Damage": {
            "recommendedPurpose": "Retail Replacement Value",
            "insight": (
                "Damage or loss claims generally compare pre-loss Retail Replacement Value (or repair cost) against post-loss value."
            ),
        },
        "Hypothetical": {
            "recommendedPurpose": "Retail Replacement Value",
            "insight": (
                "Hypothetical appraisals (e.g., lost/stolen items evaluated from prior paperwork/photos) explicitly document assumptions and limitations."
            ),
        },
        "Barter": {
            "recommendedPurpose": "Fair Market Value",
            "insight": (
                "Barter or exchange transactions typically reference Fair Market Value for equitable comparison."
            ),
        },
    }

    return {
        "schema": "rayan.concierge.disclosures.v1",
        "source": "Extracted from MineralAtlas treatments_synthetics.json, trade_color_terms.json & TradeDisclosureEngine.kt",
        "generatedUtc": generated_utc,
        "ftcDisclaimer": (
            "Advisory gemological & FTC 16 CFR Part 23 educational notes only — not legal advice, authentication, "
            "or a formal appraisal. Final identification and valuation are performed solely by Rayan Gems Inc. upon examination."
        ),
        "misnomers": misnomers,
        "contradictionKeywords": [
            "untreated",
            "unheated",
            "no heat",
            "no treatment",
            "no oil",
            "natural unheated",
        ],
        "stoneInsights": stone_insights,
        "enhancementCodes": enhancements,
        "emeraldFillers": emerald_fillers,
        "tradeColorTerms": trade_color_terms,
        "appraisalPairings": appraisal_pairings,
    }


def build_brain_context(
    gemstones: dict[str, Any], labs: dict[str, Any], disclosures: dict[str, Any], generated_utc: str
) -> dict[str, Any]:
    """Create compact LLM-optimized MineralAtlas reference for concierge-brain/gemology_context.json."""
    return {
        "schema": "rayan.concierge.brain_context.v1",
        "generatedUtc": generated_utc,
        "authority": {
            "firm": "Rayan Gems Inc.",
            "established": "2006",
            "location": "50 West 47th Street, #1101, New York, NY 10036",
            "hours": "Monday - Friday, 9:00 AM - 5:00 PM ET (Closed Saturday & Sunday)",
            "storeUrl": "https://rayangemsinc.square.site/",
            "credentials": "Member, Diamond Dealers Club (DDC) & World Federation of Diamond Bourses (WFDB); Gemologist & Independent Appraiser",
            "scopeBoundary": "Advisory intake, gemological education, and dossier preparation only. Never authenticate from photos/chat, never issue binding appraisals, never quote firm buy/sell offers.",
        },
        "majorLabs": [
            {
                "code": l["code"],
                "name": l["retail_label"],
                "specialties": l["specialties"],
                "stance": l["tradeColorStance"],
                "unheatedRule": l["unheatedRule"],
            }
            for l in labs["labs"]
            if l["code"] not in ("OTHER", "NONE")
        ],
        "keyTreatments": [
            {"code": e["code"], "name": e["name"], "stability": e["stability"]}
            for e in disclosures["enhancementCodes"]
            if e["code"] in ("N", "H", "H(a) / H(b)", "H(c) / H(d)", "F", "CE (Composite)", "U", "HPHT", "O", "I", "C")
        ],
        "emeraldFillerSummary": [
            {"name": f["name"], "category": f["category"], "reversibility": f["reversibility"]}
            for f in disclosures["emeraldFillers"]
        ],
        "tradeColorTermCautions": [
            {"term": t["term"], "species": t["species"], "status": t["standardizationStatus"]}
            for t in disclosures["tradeColorTerms"][:10]
        ],
        "commonMisnomers": [
            {"phrase": m["phrase"], "caution": m["caution"]}
            for m in disclosures["misnomers"]
        ],
        "appraisalFunctionPurposeGuide": {
            k: v["recommendedPurpose"] for k, v in disclosures["appraisalPairings"].items()
        },
        "purityStampQuickRef": [
            {"stamp": s["stamp"], "metal": s["metal"], "nominal": s["nominal"]}
            for s in gemstones["purityStamps"]
        ],
    }


def main() -> None:
    if not KNOWLEDGE_DIR.exists():
        raise SystemExit(f"MineralAtlas knowledge directory not found: {KNOWLEDGE_DIR}")

    generated_utc = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    gemstones = extract_gemstones(generated_utc)
    labs = extract_labs(generated_utc)
    disclosures = extract_disclosures(generated_utc)
    brain_ctx = build_brain_context(gemstones, labs, disclosures, generated_utc)

    outputs = [
        (FRONTEND_DATA_DIR / "gemstones.json", gemstones),
        (FRONTEND_DATA_DIR / "labs.json", labs),
        (FRONTEND_DATA_DIR / "disclosures.json", disclosures),
        (BRAIN_DIR / "gemology_context.json", brain_ctx),
    ]

    total_bytes = 0
    for path, data in outputs:
        size = write_json(path, data)
        total_bytes += size
        print(f"Wrote {path.relative_to(REPO_ROOT)} ({size / 1024:.1f} KB)")

    print(f"Total extracted JSON payload: {total_bytes / 1024:.1f} KB")
    print(
        f"Counts -> Gems: {len(gemstones['gemstones'])}, Labs: {len(labs['labs'])}, "
        f"Misnomers: {len(disclosures['misnomers'])}, Stamps: {len(gemstones['purityStamps'])}, "
        f"Signed Houses: {len(gemstones['signedHouses'])}"
    )


if __name__ == "__main__":
    main()
