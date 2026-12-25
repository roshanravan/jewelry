# Rayan Gems Inc. — Launch & Cloudflare Setup Guide

## 1. GitHub Pages (`https://roshanravan.omg.lol/jewelry/`)
1. Open `https://github.com/roshanravan/jewelry` → **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions** (the included `.github/workflows/deploy-pages.yml` publishes `frontend/` automatically on every push to `main`).
3. Verify `https://roshanravan.omg.lol/jewelry/` loads cleanly over HTTPS.

### Recommended `roshanravan.url.lol` PURLs
- `jewelry` → `https://roshanravan.omg.lol/jewelry/`
- `trade` → `https://roshanravan.omg.lol/jewelry/?mode=trade-buy`
- `offer` → `https://roshanravan.omg.lol/jewelry/?mode=trade-sell`
- `appraisal` → `https://roshanravan.omg.lol/jewelry/?mode=appraisal`
- `estate` → `https://roshanravan.omg.lol/jewelry/?mode=estate`

---

## 2. Cloudflare Worker (`rayan-gems-concierge.roshanravan.workers.dev`)
1. In **Cloudflare Dashboard → Workers & Pages**, connect your `roshanravan/jewelry` GitHub repository with root directory `backend` (or deploy with `npx wrangler deploy` from `backend/`).
2. Open **Settings → Variables and Secrets** and add your **Encrypted Secrets** (never commit them to Git):
   - `RESEND_API_KEY` — from [resend.com](https://resend.com) (free tier: 100 emails/day, 3,000/month, up to 40 MB/email)
   - `GEMINI_API_KEY` — from Google AI Studio *(optional; used when `AI_PROVIDER = gemini`)*
   - `OPENAI_API_KEY` — from OpenAI *(optional; used when `AI_PROVIDER = openai`)*
3. Plaintext variables already defaulted in `backend/wrangler.toml` (override in Cloudflare anytime):
   - `AI_PROVIDER` = `gemini` *(set to `openai` or `off` to switch instantly)*
   - `ALLOWED_ORIGIN` = `https://roshanravan.omg.lol`
   - `RECIPIENT_EMAIL` = `rayan.gems.inc@gmail.com`
   - `SENDER_EMAIL` = `Rayan Gems Concierge <onboarding@resend.dev>` *(replace with a verified sender domain in Resend for production branding)*

---

## 3. Refining the AI Concierge Brain
Edit `concierge-brain/persona_and_rules.md` or `concierge-brain/client_guidance.md` directly in GitHub and push to `main`. Cloudflare Workers automatically bundles the updated Markdown on deploy.
