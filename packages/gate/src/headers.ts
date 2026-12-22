// The security headers every response carries. Kept out of index.ts: a Worker's main module may only export
// handlers, and Workers treats any other named export as a broken entry point.

/**
 * Sent with every response. The page may load scripts, styles, fonts and data only from this site (fonts are
 * served from here, not Google), can't be framed, and keeps the browser from guessing content types.
 * Pictures may also be data:/blob: (previews before upload, feedback screenshots); media blob:/data: (voice notes).
 * When Stripe or Turnstile arrive, their origins are added here and nowhere else.
 */
export const CSP = [
  "default-src 'self'", "script-src 'self'",
  // The feedback screenshot library adds one empty <style> and fills it through the CSSOM; this hash allows only an
  // empty element (sha256 of ""), so no inline CSS text can run.
  "style-src 'self' 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='", "font-src 'self'", "img-src 'self' data: blob:",
  "media-src 'self' blob: data:", "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'",
  "form-action 'self'", "frame-ancestors 'none'", 'upgrade-insecure-requests',
].join('; ');
export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': CSP,
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin',
  // Voice notes need the microphone and "near me" needs location; nothing else does.
  'permissions-policy': 'camera=(), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()',
};
