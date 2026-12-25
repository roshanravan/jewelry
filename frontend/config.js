/**
 * Rayan Gems Inc. — Smart Jewelry Concierge Platform
 * PUBLIC NON-SECRET CONFIGURATION ONLY
 *
 * SECURITY RULE: Never place Gemini, OpenAI, Resend, or any private API key in this file.
 * All secrets live exclusively in Cloudflare Worker encrypted environment variables.
 */
export const CONCIERGE_CONFIG = {
  brand: {
    name: 'Rayan Gems Inc.',
    established: '2006',
    address: '50 West 47th Street, #1101, New York, NY 10036',
    hours: 'Mon – Fri, 9:00 AM – 5:00 PM ET (Sat–Sun Closed)',
    phoneDisplay: '+1 (646) 709-7217',
    credentials: 'Member, DDC & WFDB · Gemologist & Independent Appraiser',
    shortCredentials: 'NYC Diamond District · DDC & WFDB',
  },

  // Public-facing configuration (all values here are non-secret)
  BUSINESS_EMAIL: 'rayan.gems.inc@gmail.com',
  WHATSAPP_NUMBER: '16467097217', // E.164 digits only
  WORKER_ENDPOINT: 'https://rayan-gems-concierge.roshanravan.workers.dev',
  STORE_URL: 'https://rayangemsinc.square.site/',

  // Verified external & social channels (from rgi.carrd.co)
  LINKS: {
    store: 'https://rayangemsinc.square.site/',
    maps: 'https://g.page/rayan.gems.inc',
    whatsapp: 'https://wa.me/16467097217',
    telegram: 'https://t.me/rayangemsinc',
    messenger: 'https://m.me/rayan.gems.inc',
    instagram: 'https://www.instagram.com/rayan.gems.inc/',
    linkedin: 'https://www.linkedin.com/in/farshid-roshanravan/',
    facebook: 'https://www.facebook.com/rayan.gems.inc',
    twitter: 'https://twitter.com/Roshanravan',
    tiktok: 'https://www.tiktok.com/@rayangemsinc',
    keybase: 'https://keybase.io/roshanravan',
    vcard: 'https://roshanravan.omg.lol/vcard.vcf',
    privacy:
      'https://s3.privyr.com/privacy/privacy-policy.html?d=eyJlbWFpbCI6InJheWFuLmdlbXMuaW5jQGdtYWlsLmNvbSIsImNvbXBhbnkiOiJSYXlhbiBHZW1zIEluYyIsImdlbl9hdCI6IjIwMjItMDctMjZUMDA6NDk6MjMuNzM3WiJ9',
  },

  // Public site base URL (GitHub Pages under omg.lol custom domain)
  SITE_URL: 'https://roshanravan.omg.lol/jewelry/',

  // UI defaults
  DEFAULT_THEME: 'dark', // 'dark' (Dark Salon) or 'light' (Light Editorial)

  // Public Cloudflare Turnstile (invisible/managed anti-bot) & cookieless Web Analytics
  // Both values below are public client-side keys (never place TURNSTILE_SECRET_KEY here)
  TURNSTILE_SITE_KEY: '0x4AAAAAAHBUp0QdivoWPQFp',
  CF_WEB_ANALYTICS_TOKEN: '5c1f1ba8a6b846e8add7775b3e11bf0d',

  // Client-side upload guardrails (aligned with Worker & Resend 40 MB ceiling)
  UPLOAD_LIMITS: {
    maxFiles: 5,
    maxTotalBytes: 25 * 1024 * 1024, // 25 MB total across attachments
    ocrMaxBytes: 6 * 1024 * 1024,    // 6 MB max for opt-in Lab Report OCR scan
    maxImageDimensionPx: 2048,       // Auto-compress oversized mobile photos to preserve clarity + speed
    jpegQuality: 0.84,
    allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp', '.pdf'],
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  },

  // Feature flags (AI & Lab OCR gracefully auto-hide when Worker reports disabled or is unreachable)
  FEATURES: {
    enableAiDesk: true,
    enableSmartParse: true,
    enableLabOcr: true,
    enableDraftAutosave: true,
  },
};
