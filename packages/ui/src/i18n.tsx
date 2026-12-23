// The app's languages. Every piece of text goes through t(), keyed by its English wording, so text without a
// translation still reads (in English) and a test (test/i18n.test.ts) lists any that is missing one.
//
//   t('Bookings')                                → "Reservas" in Spanish
//   t('Back at {time}', { time })                → words in braces are filled in
//   tn(n, '{n} booking', '{n} bookings')         → one or many
//
// The language is fixed for the life of the page: changing it saves the choice and reloads, so text computed once
// (lists of options, labels in constants) is always in the right language too.
import { ES, ES_DATA } from './i18n/es/index.ts';

export const LANGS = ['en', 'es'] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_NAMES: Record<Lang, string> = { en: 'English', es: 'Español' };

const KEY = 'tt.lang';
const isLang = (x: unknown): x is Lang => typeof x === 'string' && (LANGS as readonly string[]).includes(x);

/** The saved choice, else the browser's first language we speak, else English. */
export function pickLang(saved: string | null, browser: readonly string[]): Lang {
  if (isLang(saved)) return saved;
  for (const b of browser) { const l = b.toLowerCase().slice(0, 2); if (isLang(l)) return l; }
  return 'en';
}

const saved = (() => { try { return localStorage.getItem(KEY); } catch { return null; } })();
const browser = typeof navigator === 'undefined' ? [] : (navigator.languages?.length ? navigator.languages : [navigator.language ?? 'en']);
export const lang: Lang = pickLang(saved, browser);
/** For Intl formatting: dates, times, numbers. US Spanish keeps US date order and dollars. */
export const LOCALE = lang === 'es' ? 'es-US' : 'en-US';
if (typeof document !== 'undefined') document.documentElement.lang = lang;

const DICTS: Record<Lang, Record<string, string>> = { en: {}, es: ES };

const fill = (s: string, vars?: Record<string, string | number>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

/** Text in the page's language. */
export function t(en: string, vars?: Record<string, string | number>): string {
  return fill(DICTS[lang][en] ?? en, vars);
}
/**
 * The same English meaning something else in one place: tc('profile heading', 'About'). English shows the text; the
 * dictionaries key it as "profile heading|About", so each part can say it its own way.
 */
export function tc(context: string, en: string, vars?: Record<string, string | number>): string {
  return fill(DICTS[lang][`${context}|${en}`] ?? en, vars);
}
/** One or many: tn(3, '{n} booking', '{n} bookings') → "3 bookings"; {n} is filled in. */
export function tn(n: number, one: string, other: string, vars?: Record<string, string | number>): string {
  return t(n === 1 ? one : other, { n, ...vars });
}
/** A name that comes from data (a category, plan or preset), in the page's language; unknown names stay as they are. */
export function tData(name: string): string {
  return lang === 'es' ? ES_DATA[name] ?? name : name;
}
/** Text in a given language, for the rare place that shows both. */
export function tIn(l: Lang, en: string, vars?: Record<string, string | number>): string {
  return fill(DICTS[l][en] ?? en, vars);
}

/** Save the choice and reload into it. `remember` also stores it on the account (emails follow it). */
export function setLang(l: Lang, remember?: (l: Lang) => Promise<unknown>) {
  try { localStorage.setItem(KEY, l); } catch { /* private mode: this page only */ }
  void Promise.resolve(remember?.(l)).catch(() => undefined).finally(() => location.reload());
}
