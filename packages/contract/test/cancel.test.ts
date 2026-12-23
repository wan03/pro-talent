import { describe, expect, it } from 'vitest';
import { CANCEL_POLICIES, cancelTermsText, REFUND_FEE_ON_CLIENT_CANCEL } from '../src/cancel.ts';

describe('cancellation terms in words', () => {
  it('English is the default', () => {
    expect(cancelTermsText(CANCEL_POLICIES.moderate)).toBe(cancelTermsText(CANCEL_POLICIES.moderate, 'en'));
    expect(cancelTermsText(CANCEL_POLICIES.moderate)).toMatch(/^Cancel more than 7 days before the date/);
  });

  it('Spanish carries the same numbers as English', () => {
    for (const p of Object.values(CANCEL_POLICIES)) {
      const en = cancelTermsText(p, 'en'); const es = cancelTermsText(p, 'es');
      expect(es).not.toBe(en);
      expect(es.match(/\d+/g)).toEqual(en.match(/\d+/g));
      expect(es).toContain(`${p.fullRefundDays} días`);
    }
  });

  it('Spanish says what is kept late, or that nothing comes back', () => {
    expect(cancelTermsText(CANCEL_POLICIES.flexible, 'es')).toContain('después, se devuelve el 50% del precio.');
    expect(cancelTermsText(CANCEL_POLICIES.strict, 'es')).toContain('después, no hay reembolso.');
  });

  it('one day is singular in both languages', () => {
    const t = { code: 'flexible', fullRefundDays: 1, lateKeepPct: 50 } as const;
    expect(cancelTermsText(t, 'en')).toContain('more than 1 day before');
    expect(cancelTermsText(t, 'es')).toContain('más de 1 día antes');
  });

  it('both say the service fee is not refunded when the client cancels, and everything comes back when the pro does', () => {
    for (const p of Object.values(CANCEL_POLICIES)) {
      expect(cancelTermsText(p, 'en').includes('The service fee is not refunded.')).toBe(!REFUND_FEE_ON_CLIENT_CANCEL);
      expect(cancelTermsText(p, 'es').includes('La tarifa de servicio no se reembolsa.')).toBe(!REFUND_FEE_ON_CLIENT_CANCEL);
      expect(cancelTermsText(p, 'es')).toContain('Si el profesional cancela, se te devuelve todo.');
    }
  });
});
