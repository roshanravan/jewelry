# Rayan Gems Inc. — Smart Jewelry Concierge Platform
**Master Specification & Antigravity Handover Directive**

## 1. Executive Vision & Positioning
Build a discreet, quiet-luxury **Private Jewelry Advisory, Appraisal & Trade Matchmaking Platform** operating under **Rayan Gems Inc.** (West 47th St, NYC Diamond District · Member, DDC & WFDB).

* **What It Is:** An intelligent, human-led concierge intake and advisory hub. Technology (adaptive questionnaires + optional AI concierge) handles client intake, education, and case organization; Farshid and the Rayan Gems team remain the sole decision-makers.
* **What It Is NOT:** Never position or build this as a public e-commerce store, a cash-for-gold scrap buyer, or an automated appraisal/valuation engine.

---

## 2. Three Top-Level Pillars (Site Architecture)
The homepage opens with a refined credential bar and **three equal, clearly separated doors**:

1. **Private Clients**
   * **Buy / Source:** Guided acquisition of natural/fancy color diamonds, colored gemstones, pearls, signed vintage/antique jewelry, and luxury watches.
   * **Sell / Consign:** Strategic exit advisory (private sale, direct offer, re-certification, or auction placement), including a dedicated **Inherited / Estate Collection** path.
2. **Trade & Dealers (B2B / Wholesale)**
   * **Buy / RFQ & Memo:** Professional-terminology intake for specific stone/jewelry requests, wanted lists, and memo/consignment inquiries.
   * **Sell / Offer Merchandise:** Fast intake for single important pieces, diamond/gemstone parcels, or estate lots—with an option for confidential brokerage.
3. **Appraisals (Standalone Pillar)**
   * Serves Private Clients, Estate Attorneys, Insurance Holders, and Trade Professionals alike.
   * Native, luxury-styled upgrade of the Rayan Gems **Jewelry Appraisal Take-In Form**.

---

## 3. Domain & `url.lol` Deep-Link Routing
* **Primary URL:** `https://roshanravan.omg.lol/jewelry/` (hosted via GitHub Pages).
* **URL Parameter Routing:** The frontend must inspect URL query parameters on load and immediately open the corresponding pillar and flow so short links (`roshanravan.url.lol`) land clients on the exact form they need:
  * `?mode=retail-buy` → Private Clients: Buy / Source
  * `?mode=retail-sell` → Private Clients: Sell / Consign
  * `?mode=estate` → Private Clients: Sell (pre-selected to *Inherited / Estate Collection*, with discreet estate/attorney copy)
  * `?mode=trade-buy` → Trade & Dealers: Buy / RFQ & Memo
  * `?mode=trade-sell` → Trade & Dealers: Sell / Offer Merchandise
  * `?mode=appraisal` → Standalone Appraisals Take-In Flow

---

## 4. Visual Identity & UI/UX Standards
* **Aesthetic:** Quiet luxury, museum-grade restraint, high trust. Clean typography (editorial serif headings paired with crisp sans-serif body), generous whitespace, subtle gold/champagne accents, and a **Dark / Light theme toggle** (defaulting to system preference or refined dark mode).
* **Authority & Credentials Anchoring:** Display a subtle, persistent credential header/footer:
  > *Rayan Gems Inc. · New York Diamond District · Member, DDC & WFDB · Gemologist & Independent Appraiser*
* **Conversational Multi-Step UX:** Never show a long, intimidating wall of form fields. Present one focused step at a time with smooth progress indicators.
* **Live "Digital Case Dossier" Preview:** As the user progresses, render a live, structured preview card with an auto-generated Case ID (format: `RG-YYMM-XXXX`) so the client feels their file is being formally prepared for specialist review.
* **Smart Concierge Insights:** Display subtle contextual guidance cards next to key selections (e.g., explaining why Insurance appraisals pair with Retail Replacement Value, or why emerald origin/oil disclosures matter).

---

## 5. Multi-Channel Dispatch & WhatsApp AutoResponder Spec
At the final step of every flow, the client can submit their **Digital Case Dossier** via:
1. **Direct Web Submit (Primary — Includes File Uploads):** Sends structured dossier + attached photos/PDFs securely through the Cloudflare Worker email relay (Resend) directly to Rayan Gems. No WhatsApp or account required.
2. **WhatsApp Concierge (Optional):** Opens a pre-filled `wa.me` link containing the structured summary and a prompt to attach 2–3 daylight photos.
3. **Copy Dossier:** One-click copy to clipboard for dealers or attorneys who prefer their own email client.

### WhatsApp AutoResponder Header Tag
Every pre-filled WhatsApp message **must** begin with a machine-readable first line so Farshid's **AutoResponder for WA** app can optionally trigger tailored replies:
* `[RG-WEB | RETAIL-BUY | ID: RG-YYMM-XXXX]`
* `[RG-WEB | RETAIL-SELL | ID: RG-YYMM-XXXX]`
* `[RG-WEB | ESTATE | ID: RG-YYMM-XXXX]`
* `[RG-WEB | TRADE-RFQ | ID: RG-YYMM-XXXX]`
* `[RG-WEB | TRADE-OFFER | ID: RG-YYMM-XXXX]`
* `[RG-WEB | APPRAISAL | ID: RG-YYMM-XXXX]`

---

## 6. Strict Security, Privacy & Compliance Guardrails
* **Zero Secrets in Frontend:** Never place Gemini, OpenAI, or Resend API keys in HTML, JS, CSS, or public GitHub files.
* **Zero Client Data in Git:** Never commit client photos, certificates, names, or inquiry logs to any repository.
* **No Automated Valuations:** Neither the rule-based engine nor the AI concierge may ever issue binding appraisals, authenticate items from photos, guarantee prices, or commit to transactions. Every output must include a clear disclaimer that final evaluation is performed exclusively by Rayan Gems Inc.
* **Graceful Degradation:** The entire website must work 100% as a static site even if the AI API or Cloudflare Worker is offline or disabled.

---

## 7. Placeholders to Configure Before Launch
Replace these values in `frontend/config.js` (non-secret public config):
* `BUSINESS_EMAIL`: `{{RAYAN_GEMS_EMAIL}}`
* `WHATSAPP_NUMBER`: `{{WHATSAPP_E164_NUMBER}}` (e.g., `12125550199`)
* `WORKER_ENDPOINT`: `https://concierge-api.{{YOUR_SUBDOMAIN}}.workers.dev`