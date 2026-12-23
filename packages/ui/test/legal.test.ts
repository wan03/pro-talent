import { describe, expect, it } from 'vitest';
import { CANCEL_POLICIES, LESSON_CANCEL_HOURS, PLATFORM_FEE_PCT, RELEASE_HOURS } from '@tt/contract/core';
import { fillLegal, LEGAL_PAGES, LEGAL_TEXTS } from '../src/legal.tsx';
import { DATA } from '../src/i18n/es/data.ts';

describe('legal pages', () => {
  const filled = Object.fromEntries(LEGAL_PAGES.map((p) => [p.slug, fillLegal(p.text, 'TestSite')]));
  const filledEs = Object.fromEntries(Object.entries(LEGAL_TEXTS.es).map(([slug, text]) => [slug, fillLegal(text, 'TestSite', 'es')]));
  const both = { ...Object.fromEntries(Object.entries(filled).map(([k, v]) => [`en/${k}`, v])), ...Object.fromEntries(Object.entries(filledEs).map(([k, v]) => [`es/${k}`, v])) };

  it('every placeholder is filled from the code or marked as not decided, in both languages', () => {
    for (const [slug, text] of Object.entries(both)) expect(text, slug).not.toMatch(/\{\{/);
  });

  it('the Spanish pages are the same pages, with the same placeholders, and say the English governs', () => {
    const marks = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
    expect(Object.keys(LEGAL_TEXTS.es).sort()).toEqual(Object.keys(LEGAL_TEXTS.en).sort());
    for (const [slug, en] of Object.entries(LEGAL_TEXTS.en)) {
      const es = LEGAL_TEXTS.es[slug as keyof typeof LEGAL_TEXTS.es];
      expect(marks(es), slug).toEqual(marks(en));
      expect(es, slug).toContain('*Traducción de cortesía. Si hay diferencias, prevalece la versión en inglés.*');
    }
  });

  it('the numbers are the ones the site uses', () => {
    expect(filled.payments).toContain(`service fee of ${PLATFORM_FEE_PCT}%`);
    for (const slug of ['payments', 'talent', 'cancellation', 'terms']) expect(filled[slug], slug).toMatch(new RegExp(`${RELEASE_HOURS}\\s+hours`));
    expect(filled.cancellation).toContain(`within ${LESSON_CANCEL_HOURS} hours`);
    for (const p of Object.values(CANCEL_POLICIES)) expect(filled.cancellation).toContain(`**${p.name}`);
  });

  it('the Spanish numbers are the same ones', () => {
    expect(filledEs.payments).toContain(`tarifa de servicio del ${PLATFORM_FEE_PCT}%`);
    for (const slug of ['payments', 'talent', 'cancellation', 'terms']) expect(filledEs[slug], slug).toMatch(new RegExp(`${RELEASE_HOURS}\\s+horas`));
    expect(filledEs.cancellation).toContain(`dentro de las ${LESSON_CANCEL_HOURS} horas`);
    for (const p of Object.values(CANCEL_POLICIES)) {
      expect(filledEs.cancellation).toContain(`**${DATA[p.name]}`);
      expect(filledEs.cancellation).toContain(`más de ${p.fullRefundDays} días`);
    }
    expect(filledEs.terms).toMatch(/\d{1,2} de diciembre de 2026/);
    expect(filledEs.terms).not.toMatch(/company name|to be set/);
  });

  it('never uses the word escrow (a restricted business for Stripe)', () => {
    for (const [slug, text] of Object.entries(both)) expect(text, slug).not.toMatch(/escrow|dep[oó]sito en garant[ií]a|fideicomiso/i);
  });

  it('links only to its own pages', () => {
    for (const text of Object.values(both)) {
      for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) expect(LEGAL_PAGES.map((p) => `#/legal/${p.slug}`)).toContain(href);
    }
  });
});
