# AI Concierge & Secure File Upload Architecture
**1-Worker Bridge (GitHub-Managed, Free-First, Zero Exposed Keys)**

## 1. System Overview
* **Frontend:** Static HTML/CSS/JS hosted on **GitHub Pages** (`roshanravan.omg.lol/jewelry/`).
* **Backend Gateway:** A single **Cloudflare Worker** (`backend/worker.js`) whose source code lives in the same GitHub repo.
* **Email & Attachment Relay:** **Resend API** (called strictly from the Cloudflare Worker) emails the structured Digital Case Dossier + client photo/PDF attachments directly to Rayan Gems. No client files are ever stored in GitHub or public buckets.

---

## 2. Repository Structure
```text
JewelryConcierge/
├── frontend/                  # Deployed to GitHub Pages
│   ├── index.html
│   ├── styles.css
│   ├── app.js                 # Adaptive intake, URL routing, Dossier preview
│   ├── config.js              # Public non-secret config (Worker URL, WA number)
│   └── data/                  # Static JSON extracted from MineralAtlas
│       ├── gemstones.json
│       ├── labs.json
│       ├── disclosures.json
│       └── case_schema.json
├── concierge-brain/           # Editable AI instructions (loaded by Worker)
│   ├── persona_and_rules.md   # Brand voice, credentials, strict guardrails
│   ├── client_guidance.md     # Retail vs. Trade vs. Appraisal tone & psychology
│   └── gemology_context.json  # Compact MineralAtlas reference
├── backend/                   # Deployed to Cloudflare Workers
│   ├── worker.js              # /api/chat (AI) and /api/submit (Resend upload)
│   └── wrangler.toml
└── docs/                      # This handover package
```

---

## 3. Dual-API AI Concierge (`/api/chat`)
* **Provider Switch:** Controlled via Cloudflare Worker environment variable `AI_PROVIDER` (`gemini` or `openai`).
  * `gemini`: Calls Google Gemini API using `GEMINI_API_KEY` secret.
  * `openai`: Calls OpenAI API using `OPENAI_API_KEY` secret.
* **Editable Brain:** On each request, the Worker injects the contents of `concierge-brain/persona_and_rules.md`, `client_guidance.md`, and `gemology_context.json` as the system prompt. Farshid can refine how the AI behaves anytime simply by editing Markdown files in GitHub.
* **Role of the AI:**
  * Helps uncertain clients clarify what they have or what they are looking for.
  * Explains gemological concepts clearly (e.g., natural vs. lab-grown, appraisal purposes, why lab reports matter).
  * Guides the user back into completing their structured Digital Case Dossier.
  * **Hard Guardrail:** Must never quote binding prices, authenticate items from chat, or issue appraisals.
* **Graceful Fallback:** If `AI_PROVIDER=off`, or if the Worker is unreachable/rate-limited, the frontend hides the live chat widget and seamlessly relies on the built-in Rule-Based Concierge Insights.

---

## 4. Secure Document Upload & Submission (`/api/submit`)
* Accepts `multipart/form-data` containing:
  * `dossier_json` (structured Case ID, pillar, mode, all form answers)
  * `files[]` (up to 5 attachments — JPG, PNG, WEBP, PDF; max 25 MB total to stay safely within Resend's 40 MB email limit)
* **Worker Actions:**
  1. Validates `Origin` header against allowed domain (`https://roshanravan.omg.lol`).
  2. Applies simple IP rate limiting and checks a hidden honeypot field to block spam bots.
  3. Formats a clean HTML + plain-text email containing the Case ID, pillar tag, and all structured answers.
  4. Sends the email + attachments via **Resend API** (`RESEND_API_KEY`) to Farshid's inbox.
  5. Returns `{ ok: true, caseId: "RG-..." }` to the frontend, which then displays a confirmation screen with an optional **"Also Send to WhatsApp"** button.