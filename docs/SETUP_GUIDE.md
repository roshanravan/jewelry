# Rayan Gems Inc. — Launch & Cloudflare Setup Guide (v2.2)

## 1. GitHub Pages (`https://roshanravan.omg.lol/jewelry/`)
1. Open `https://github.com/roshanravan/jewelry` → **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions** (`.github/workflows/deploy-pages.yml` publishes `frontend/` automatically on every push to `main`).
3. Verify `https://roshanravan.omg.lol/jewelry/` loads cleanly over HTTPS.

### Recommended `roshanravan.url.lol` PURLs
- `jewelry` → `https://roshanravan.omg.lol/jewelry/`
- `sell` → `https://roshanravan.omg.lol/jewelry/?mode=retail-sell`
- `estate` → `https://roshanravan.omg.lol/jewelry/?mode=estate`
- `trade` → `https://roshanravan.omg.lol/jewelry/?mode=trade-buy`
- `offer` → `https://roshanravan.omg.lol/jewelry/?mode=trade-sell`
- `appraisal` → `https://roshanravan.omg.lol/jewelry/?mode=appraisal`

---

## 2. Cloudflare Worker (`rayan-gems-concierge.roshanravan.workers.dev`)
1. Connect `roshanravan/jewelry` (root directory `backend`) in **Cloudflare Dashboard → Workers & Pages**.
2. Add **Encrypted Secrets** under **Settings → Variables and Secrets** (never commit to Git):
   - `RESEND_API_KEY` — from [resend.com](https://resend.com) (relays HTML/text dossier + attachments + `dossier_${caseId}.json` MineralAtlas bridge)
   - `GEMINI_API_KEY` — from Google AI Studio *(powers `/api/chat`, Smart Parse, and `/api/ocr-lab` PDF+image OCR when `AI_PROVIDER = gemini`)*
   - `OPENAI_API_KEY` — from OpenAI *(optional fallback when `AI_PROVIDER = openai`)*
   - `TURNSTILE_SECRET_KEY` — *(optional)* from Cloudflare Turnstile; when blank, Worker gracefully falls back to honeypot + rate limiting
3. Plaintext variables (defaulted in `backend/wrangler.toml`, override in Dashboard anytime):
   - `AI_PROVIDER` = `gemini` *(or `openai`, or `off`)*
   - `ALLOWED_ORIGIN` = `https://roshanravan.omg.lol`
   - `ALLOW_LOCALHOST` = `false` *(recommended once production QA is complete)*
   - `RECIPIENT_EMAIL` = `rayan.gems.inc@gmail.com`
   - `SENDER_EMAIL` = `Rayan Gems Concierge <onboarding@resend.dev>` *(replace once a custom Resend sending domain is verified)*

---

## 3. Optional Frontend Public Keys (`frontend/config.js`)
Paste these **public** (non-secret) tokens into `frontend/config.js` whenever you want to activate them (leaving them `''` disables them cleanly with zero errors):
- `TURNSTILE_SITE_KEY`: Public Cloudflare Turnstile Site Key (pair with `TURNSTILE_SECRET_KEY` in Cloudflare Worker).
- `CF_WEB_ANALYTICS_TOKEN`: Public Cloudflare Web Analytics token (cookieless, zero-PII deep-link conversion tracking).

---

## 4. Prompt Red-Team Regression Suite
Run the automated adversarial AI guardrail test suite anytime after editing `concierge-brain/*.md`:
```bash
node scripts/redteam_ai_guardrails.mjs
# Or against a custom/local Wrangler URL:
WORKER_URL=http://127.0.0.1:8787 node scripts/redteam_ai_guardrails.mjs
```
