# Adaptive Intake Flows & Decision Trees
**Instructions for Antigravity**

All five flows below must be implemented as smooth, step-by-step adaptive questionnaires driven by JSON config files. Each step should update the live **Digital Case Dossier** preview.

---

## Flow 1: Private Clients — Buy / Source (`retail-buy`)
* **Tone:** Warm, discreet, educational, advisor-led.
* **Step 1 — Category:** Natural Diamond · Fancy Color Diamond · Colored Gemstone · Fine / Signed Jewelry · Antique / Vintage · Pearls · Luxury Watch.
* **Step 2 — Adaptive Specs (from `gemstones.json`):**
  * *If Diamond:* Shape, target carat range, color/clarity preference (or "Guide me on best value"), natural vs. open to options.
  * *If Colored Stone:* Species/variety, origin preference, treatment tolerance (from `disclosures.json`).
  * *If Jewelry/Watch:* Item type, era/brand/designer (e.g., Cartier, Van Cleef & Arpels, Art Deco), metal preference.
* **Step 3 — Budget & Timeline:** Target budget range, occasion/goal (Investment, Heirloom, Wear, Gift), desired timeframe.
* **Step 4 — Inspiration & Notes:** Optional upload of inspiration photos/links + free-text notes.
* **Step 5 — Contact & Dispatch:** Name, Email, Mobile # (optional), preferred reply channel (Email / WhatsApp / Phone).

---

## Flow 2: Private Clients — Sell / Consign (`retail-sell` & `estate`)
* **Tone:** Respectful, confidential, objective, strategy-focused.
* **Step 1 — Submission Type:** Single Piece · Multiple Pieces · **Inherited / Estate Collection** *(pre-selected when `?mode=estate`)*.
* **Step 2 — Item Details:** Category, item type, signed/brand/hallmarks (if known), metal, approximate age/provenance.
* **Step 3 — Certificates & Paperwork (`labs.json`):** Lab name (GIA, AGL, GRS, SSEF, Gübelin, Other, None), Report Number, original box/papers/receipts.
  * *Concierge Insight:* If a valid lab is selected, note that Rayan Gems can pre-verify the report number before consultation.
* **Step 4 — Selling Goal & Timeline:** Best overall value (open to auction/consignment) · Fast direct sale · Unsure — need expert strategy · Second opinion only.
* **Step 5 — Photos & Documents:** Drag-and-drop upload for daylight photos, hallmark close-ups, and lab report PDFs (or option to send via WhatsApp).
* **Step 6 — Contact & Dispatch:** Name, Email, Mobile #, Role (Owner / Family Member / Estate Attorney / Executor).

---

## Flow 3: Trade & Dealers — Buy / RFQ & Memo (`trade-buy`)
* **Tone:** Fast, direct, industry-standard terminology (no consumer fluff).
* **Step 1 — Request Type:** Direct Purchase / RFQ · Memo / Consignment Inquiry · Client Wanted List.
* **Step 2 — Technical Specs:** Stone/Item category, exact carat/dimensions, color/clarity/cut grades, lab requirement (e.g., GIA only, GRS Pigeon Blood, etc.), treatment restrictions.
* **Step 3 — Commercial Terms:** Target price / Rap % or budget ceiling, urgency/deadline, shipping/pickup preference (NYC 47th St / Armored / FedEx).
* **Step 4 — Dealer Verification:** Name, Company Name, Trade Affiliation (DDC, WFDB, JBT, RapNet, Polygon, Independent), Email, Mobile/WhatsApp.

---

## Flow 4: Trade & Dealers — Sell / Offer Merchandise (`trade-sell`)
* **Tone:** Direct, confidential, B2B-ready.
* **Step 1 — Offer Type:** Single Important Piece · Diamond / Gemstone Parcel · Complete Estate / Store Inventory · Confidential Brokerage Request.
* **Step 2 — Merchandise Specs:** Category, total weight/piece count, key lab reports (`labs.json`), notable signatures or origins.
* **Step 3 — Asking Terms:** Asking price / terms, memo availability (Yes / No), confidentiality flag ("Do not list publicly — private matching only").
* **Step 4 — Media & Lists:** Upload parcel list (PDF/CSV/image) or item photos.
* **Step 5 — Dealer Verification:** Name, Company Name, Trade Affiliation, Email, Mobile/WhatsApp.

---

## Flow 5: Standalone Appraisals — Native Take-In Form (`appraisal`)
* **Tone:** Authoritative, thorough, USPAP/insurance-ready.
* **Upgraded directly from Rayan Gems' existing Google Form (`Appraisal-Take-In Form`).**

### Step 1 — Client Information
* First Name *(required)*
* Last Name *(required)*
* Email *(required — deduplicated to a single field)*
* Mobile # including country code *(required)*
* Secondary Phone # including country code *(optional)*
* Address: Street, Town/City, State, and Zip Code *(required)*

### Step 2 — Appraisal Function & Purpose
* **Function of Appraisal** *(required, single select)*:
  `Insurance` · `Resale` · `Estate planning` · `Divorce settlement` · `Donation` · `Bankruptcy` · `Collateral` · `Damage` · `Hypothetical` · `Barter` · `Liquidation` · `Other` *(with text input)*
* **Purpose of Appraisal** *(required, single select)*:
  `Retail Replacement Value` · `Fair Market Value` · `Liquidation Value` · `Wholesale Value` · `Other` *(with text input)*
  * *Smart Concierge Insight:* Auto-highlight the standard pairing (e.g., *Insurance → Retail Replacement Value*; *Estate / Donation / Divorce → Fair Market Value*).
* **Desired Value** *(required)*
* **Do you have an Insurance Company?** *(required)*: `Yes` · `No` · `Maybe`
  * *Conditional Field:* **Policy Number** — reveal **only** when `Yes` is selected.

### Step 3 — Item Information & Optional Gemological Specs
* **Type of Item** *(required, grouped clean selector)*:
  * *Fine Jewelry:* Rings, Necklaces, Pendant Necklaces, Pendants, Bracelets, Earrings, Brooches, Chokers, Lockets
  * *Timepieces:* Watches (including jewelry elements)
  * *Accessories:* Cufflinks, Tie pins, Hair accessories (barrettes, hairpins, tiaras), Charms, Anklets
  * *Body Jewelry:* Body chains, Nose rings, Toe rings, Belly chains, Body piercings
  * *Other* *(with text input)*
* **Date of Purchase** *(optional, date picker or approximate text)*
* **Purchase Price** *(optional)*
* **Condition of Item** *(required)*
* **Optional Toggle — "Add Lab Report or Gemstone Details":** Expands MineralAtlas `labs.json` (Lab + Report #) and `gemstones.json` fields.
* **Additional Notes** *(optional)*

### Step 4 — Photos, Prior Appraisals & Dispatch
* Drag-and-drop uploader for photos, receipts, or prior appraisals/lab reports.
* Submit via **Direct Web Submit**, **WhatsApp Concierge** (`[RG-WEB | APPRAISAL | ID: ...]`), or **Copy Dossier**.