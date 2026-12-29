/**
 * RFC 5322 Resend Sender Resolution & Sanitization for Rayan Gems Concierge.
 *
 * Uses `RESEND_FROM_EMAIL` (verified `roshanravan.omg.lol` domain sender), falling back
 * cleanly to `SENDER_EMAIL` (if not legacy `onboarding@resend.dev`) or the default verified
 * `Rayan Gems Concierge <concierge@roshanravan.omg.lol>` address.
 */

export const DEFAULT_VERIFIED_RESEND_FROM =
  'Rayan Gems Concierge <concierge@roshanravan.omg.lol>';

const SIMPLE_EMAIL_RX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export function sanitizeResendFromHeader(rawInput, fallbackDisplayName = 'Rayan Gems Concierge') {
  const cleaned = String(rawInput ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .replace(/^mailto:/i, '')
    .trim();

  if (!cleaned) return null;

  // Case 1: "Display Name <email@domain>"
  const angleMatch = cleaned.match(/^(.*?)<\s*([^<>\s]+)\s*>$/);
  if (angleMatch) {
    const email = angleMatch[2].replace(/^mailto:/i, '').trim().toLowerCase();
    if (!SIMPLE_EMAIL_RX.test(email)) return null;
    const displayName = angleMatch[1]
      .replace(/['"`<>(),;:\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return displayName ? `${displayName} <${email}>` : `${fallbackDisplayName} <${email}>`;
  }

  // Case 2: bare "email@domain"
  const bareEmail = cleaned.toLowerCase();
  if (SIMPLE_EMAIL_RX.test(bareEmail)) {
    return `${fallbackDisplayName} <${bareEmail}>`;
  }

  return null;
}

export function resolveResendFromAddress(env = {}) {
  const fromEnv = sanitizeResendFromHeader(env.RESEND_FROM_EMAIL);
  if (fromEnv) return fromEnv;

  const legacy = sanitizeResendFromHeader(env.SENDER_EMAIL);
  if (legacy && !/@resend\.dev>$/i.test(legacy)) {
    return legacy;
  }

  return DEFAULT_VERIFIED_RESEND_FROM;
}
