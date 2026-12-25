# Rayan Gems Inc. — Smart Jewelry Concierge Platform

Discreet, quiet-luxury **Private Jewelry Advisory, Independent Appraisal & Trade Matchmaking Platform** for **Rayan Gems Inc.** (*Est. 2006 · 50 West 47th Street, #1101, New York, NY 10036 · Member, DDC & WFDB*).

- **Frontend:** Zero-build modular HTML/CSS/ES6 hosted on GitHub Pages (`https://roshanravan.omg.lol/jewelry/`).
- **Online Store & Appointments:** [rayangemsinc.square.site](https://rayangemsinc.square.site/)
- **Backend Gateway:** Optional single Cloudflare Worker (`backend/worker.js` → `rayan-gems-concierge.roshanravan.workers.dev`) for dual-API AI concierge (Gemini / OpenAI) and secure Resend email + attachment relay.
- **Security Guarantee:** Zero API keys and zero client PII/photos ever live in this repository. See [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) for Cloudflare Secrets and GitHub Pages setup.

## Deep-Link Routes (`roshanravan.url.lol` Compatible)
| Query Route | Pillar & Flow | WhatsApp AutoResponder Tag |
| :--- | :--- | :--- |
| `?mode=retail-buy` | Private Clients — Buy / Source | `[RG-WEB \| RETAIL-BUY \| ID: ...]` |
| `?mode=retail-sell` | Private Clients — Sell / Consign | `[RG-WEB \| RETAIL-SELL \| ID: ...]` |
| `?mode=estate` | Private Clients — Inherited / Estate Collection | `[RG-WEB \| ESTATE \| ID: ...]` |
| `?mode=trade-buy` | Trade & Dealers — Buy / RFQ & Memo | `[RG-WEB \| TRADE-RFQ \| ID: ...]` |
| `?mode=trade-sell` | Trade & Dealers — Sell / Offer Merchandise | `[RG-WEB \| TRADE-OFFER \| ID: ...]` |
| `?mode=appraisal` | Standalone Appraisals — Native Take-In Form | `[RG-WEB \| APPRAISAL \| ID: ...]` |

## Repository Layout
```text
jewelry/
├── .github/workflows/deploy-pages.yml  # GitHub Pages auto-deployment (frontend/)
├── frontend/                           # Static site (GitHub Pages root)
│   ├── config.js                       # Public non-secret config ONLY
│   ├── data/                           # Curated static JSON extracted from MineralAtlas
│   ├── js/                             # Zero-build ES6 modules
│   └── styles/                         # Dark Salon + Light Editorial + Print CSS
├── concierge-brain/                    # Editable AI persona, guidance & gemology context
├── backend/                            # Cloudflare Worker (AI + Resend upload relay)
├── scripts/                            # Dev-only MineralAtlas data extractor
└── docs/                               # Specification & setup guides
```

## Updating MineralAtlas Gemology Data (Optional, Local Only)
If MineralAtlas datasets are updated locally, regenerate the standalone JSON snapshots with:
```bash
python scripts/extract_mineralatlas_data.py
```
The Concierge frontend and Worker have **zero runtime dependency** on MineralAtlas.
