// Phone numbers and emails in messages stay hidden until a booking between the two people is paid (J, 2026-12-23:
// P6). Paying through the site is what protects both sides, so contact details wait for it. The text is kept as
// written; this only changes what the other person sees.

// A US number in the usual ways of writing it: 813-555-0142, (813) 555 0142, 813.555.0142, +1 813 555 0142,
// 8135550142. Ten digits with at most single separators, so prices, dates and times don't match.
const PHONE = /(?<![\w$])(?:\+?1[\s.-]?)?\(?[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\w)/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** The text with each phone number and email replaced by the words given; `found` says whether any was. */
export function maskContacts(text: string, words: { phone: string; email: string }): { text: string; found: boolean } {
  let found = false;
  const out = text
    .replace(EMAIL, () => { found = true; return words.email; })
    .replace(PHONE, () => { found = true; return words.phone; });
  return { text: out, found };
}
