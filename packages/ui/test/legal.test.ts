import { describe, expect, it } from 'vitest';
import { CANCEL_POLICIES, LESSON_CANCEL_HOURS, PLATFORM_FEE_PCT, RELEASE_HOURS } from '@tt/contract/core';
import { fillLegal, LEGAL_PAGES } from '../src/legal.tsx';

describe('legal pages', () => {
  const filled = Object.fromEntries(LEGAL_PAGES.map((p) => [p.slug, fillLegal(p.text, 'TestSite')]));

  it('every placeholder is filled from the code or marked as not decided', () => {
    for (const [slug, text] of Object.entries(filled)) expect(text, slug).not.toMatch(/\{\{/);
  });

  it('the numbers are the ones the site uses', () => {
    expect(filled.payments).toContain(`service fee of ${PLATFORM_FEE_PCT}%`);
    for (const slug of ['payments', 'talent', 'cancellation', 'terms']) expect(filled[slug], slug).toMatch(new RegExp(`${RELEASE_HOURS}\\s+hours`));
    expect(filled.cancellation).toContain(`within ${LESSON_CANCEL_HOURS} hours`);
    for (const p of Object.values(CANCEL_POLICIES)) expect(filled.cancellation).toContain(`**${p.name}`);
  });

  it('never uses the word escrow (a restricted business for Stripe)', () => {
    for (const [slug, text] of Object.entries(filled)) expect(text, slug).not.toMatch(/escrow/i);
  });

  it('links only to its own pages', () => {
    for (const text of Object.values(filled)) {
      for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) expect(LEGAL_PAGES.map((p) => `#/legal/${p.slug}`)).toContain(href);
    }
  });
});
