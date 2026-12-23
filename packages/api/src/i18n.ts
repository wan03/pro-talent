// The server's words in the reader's language, the same way the app does it (packages/ui/src/i18n.tsx): every
// sentence goes through tr(), keyed by its English, so text without a translation still reads (in English), and a
// test (test/i18n.test.ts) lists any that is missing one.
//
//   tr(l, 'Booking accepted')                         → "Reserva aceptada" when l is 'es'
//   tr(l, 'Quote sent: {amount}', { amount })         → words in braces are filled in
//   trn(l, n, one, other)                             → one or many, {n} filled in
//
// Who reads what: an answer to a request is in reqLang(c); an email in its recipient's account language. Things
// that are kept (a conversation's system messages, notifications) are written in both languages when they happen,
// so each reader sees their own; records from before this have only the English.
import type { Context } from 'hono';
import { appLangOf, NAMES_ES, type AppLang, type BookingLine } from '@tt/contract';
import { ES } from './i18n/es.ts';

export type Lang = AppLang;
export const LANGS: readonly Lang[] = ['en', 'es'];
/** For Intl formatting: dates and times. US Spanish keeps US date order and dollars. */
export const localeOf = (l: Lang) => (l === 'es' ? 'es-US' : 'en-US');

const DICTS: Record<Lang, Record<string, string>> = { en: {}, es: ES };
const fill = (s: string, vars?: Record<string, string | number>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

/** Text in a language. */
export function tr(l: Lang, en: string, vars?: Record<string, string | number>): string {
  return fill(DICTS[l][en] ?? en, vars);
}
/** A price line's words in a language, from its parts (the app's lineLabel in book.tsx says the same). */
export function lineLabel(l: Lang, x: BookingLine): string {
  const o = x.of;
  if (!o) return x.label;
  const n = o.n ?? 1;
  switch (x.kind) {
    case 'package': case 'quote': {
      const name = o.name ?? tr(l, 'Quoted price');
      const what = o.hourly ? trn(l, n, '{name}, {n} hour', '{name}, {n} hours', { name }) : n > 1 ? `${name} × ${n}` : name;
      return o.travelIncluded ? tr(l, '{what} (travel included)', { what }) : what;
    }
    case 'addon': return n > 1 ? `${o.name ?? ''} × ${n}` : o.name ?? x.label;
    case 'travel_fee': return tr(l, 'Travel ({mi} mi)', { mi: n });
    case 'rental': return trn(l, n, '{name} × {n} day', '{name} × {n} days', { name: o.name ?? '' });
    case 'platform_fee': return o.trip ? tr(l, 'Trip booking fee ({pct}%)', { pct: n }) : tr(l, 'Service fee ({pct}%)', { pct: n });
    case 'flight': return tr(l, 'Flight (round trip)');
    case 'hotel': return trn(l, n, 'Hotel × {n} night', 'Hotel × {n} nights');
    default: return x.label;
  }
}

/** A name that comes from data (a category, a genre, a plan) in a language: the app's tData(). Place names stay. */
export const nameIn = (l: Lang, name: string): string => (l === 'es' ? NAMES_ES[name] ?? name : name);

/** One or many: trn(l, 3, one, other) → the second, with {n} filled in. */
export function trn(l: Lang, n: number, one: string, other: string, vars?: Record<string, string | number>): string {
  return tr(l, n === 1 ? one : other, { n, ...vars });
}
/**
 * Text that came from elsewhere already in English (an error from the payment service): its Spanish if the
 * dictionary has it, else as it is. Only for whole sentences written as literals in packages/payments.
 */
export const trText = (l: Lang, en: string): string => DICTS[l][en] ?? en;

/** Text to keep in both languages: a function of the language, called once for each. */
export type Say = (l: Lang) => string;
/** A plain string reads the same in both (a person's own words, or records from before translation). */
export const sayOf = (x: string | Say): Say => (typeof x === 'string' ? () => x : x);

/** "Dec 22" / "22 dic": a Tampa day (YYYY-MM-DD). */
export const fmtDayIn = (l: Lang, d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(localeOf(l), { month: 'short', day: 'numeric', timeZone: 'UTC' });
/** 18:30 → "6:30 PM" / "6:30 p.m." */
export const fmtTimeIn = (l: Lang, t: string) => {
  const [h, m] = t.split(':').map(Number);
  if (l === 'en') return `${((h! + 11) % 12) + 1}:${String(m ?? 0).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`;
  return new Intl.DateTimeFormat(localeOf(l), { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h!, m ?? 0)));
};

// The signed-in account's language, noted once per request by the sign-in middleware (app.ts).
const accountLang = new WeakMap<Request, Lang | undefined>();
export const noteAccountLang = (req: Request, l: Lang | undefined) => { accountLang.set(req, l); };
/** The language to answer a request in: the signed-in account's, else the app's (the x-lang header), else English. */
export const reqLang = (c: Context): Lang => accountLang.get(c.req.raw) ?? appLangOf(c.req.header('x-lang'));
