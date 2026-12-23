// Cancellation presets for gigs. Each pro picks one; a booking keeps the terms it was paid under, so changing the
// numbers here only affects bookings paid after the change. Lessons follow their own rule (lessonCancelHours).

export type CancelPolicyCode = 'flexible' | 'moderate' | 'strict';

/** The terms a booking is paid under. */
export interface CancelTerms {
  code: CancelPolicyCode;
  /** The client gets the pro's price back in full when cancelling more than this many days before the date. */
  fullRefundDays: number;
  /** Inside that window, the pro keeps this share of their price; the rest goes back to the client. */
  lateKeepPct: number;
}

export interface CancelPolicy extends CancelTerms { name: string }

export const CANCEL_POLICIES: Record<CancelPolicyCode, CancelPolicy> = {
  flexible: { code: 'flexible', name: 'Flexible', fullRefundDays: 2, lateKeepPct: 50 },
  moderate: { code: 'moderate', name: 'Moderate', fullRefundDays: 7, lateKeepPct: 50 },
  strict: { code: 'strict', name: 'Strict', fullRefundDays: 14, lateKeepPct: 100 },
};
/** After the pro marks a job done, the client has this long to report a problem before the pro is paid. */
export const RELEASE_HOURS = 72;
/** A request to cancel on other terms: the other side has this long to answer; no answer counts as yes. */
export const CANCEL_ANSWER_HOURS = 48;
/** A talent who cancels a paid gig this close to the date (days) owes a flat fee (J, 2026-12-23: P2), taken from their
 * next payouts; the team can waive it. The client gets everything back either way. */
export const TALENT_LATE_CANCEL_DAYS = 7;
export const TALENT_LATE_CANCEL_FEE_CENTS = 2500;
/** Pro cancellations of paid gigs in this many days are shown on their profile. */
export const PRO_CANCEL_WINDOW_DAYS = 365;
/** Which version of the cancellation page a client agreed to (bump when its terms change). */
export const CANCEL_TERMS_VERSION = '2026-12-22';
/** Lessons: a student cancelling within this many hours of the next lesson pays for that lesson. */
export const LESSON_CANCEL_HOURS = 24;

export const CANCEL_POLICY_CODES = Object.keys(CANCEL_POLICIES) as CancelPolicyCode[];
export const DEFAULT_CANCEL_POLICY: CancelPolicyCode = 'moderate';

/**
 * Our service fee when the client cancels a paid booking. false: kept, like Upwork's marketplace fee (Stripe keeps
 * its own fee on a refund too). When the pro cancels, the client always gets everything back, our fee included.
 */
export const REFUND_FEE_ON_CLIENT_CANCEL = false;

export const cancelPolicy = (code: CancelPolicyCode | null | undefined): CancelPolicy => CANCEL_POLICIES[code ?? DEFAULT_CANCEL_POLICY] ?? CANCEL_POLICIES[DEFAULT_CANCEL_POLICY];

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/** One sentence a client reads before paying, in English or Spanish (the server's emails and the app share it). */
export function cancelTermsText(t: CancelTerms, lang: 'en' | 'es' = 'en'): string {
  if (lang === 'es') return cancelTermsTextEs(t);
  const late = t.lateKeepPct >= 100 ? 'no refund' : `${100 - t.lateKeepPct}% of the price back`;
  const fee = REFUND_FEE_ON_CLIENT_CANCEL ? '' : ' The service fee is not refunded.';
  return `Cancel more than ${days(t.fullRefundDays)} before the date for the full price back; after that, ${late}.${fee} If the pro cancels, you get everything back.`;
}

const dias = (n: number) => (n === 1 ? '1 día' : `${n} días`);

/** Spanish for cancelTermsText: the same numbers and the same rule about the service fee. */
function cancelTermsTextEs(t: CancelTerms): string {
  const late = t.lateKeepPct >= 100 ? 'no hay reembolso' : `se devuelve el ${100 - t.lateKeepPct}% del precio`;
  const fee = REFUND_FEE_ON_CLIENT_CANCEL ? '' : ' La tarifa de servicio no se reembolsa.';
  return `Cancela más de ${dias(t.fullRefundDays)} antes de la fecha y se te devuelve el precio completo; después, ${late}.${fee} Si el profesional cancela, se te devuelve todo.`;
}
