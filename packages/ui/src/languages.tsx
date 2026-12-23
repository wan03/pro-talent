// Languages a profile works in: the picker (join, profile editor) and how they read on a profile (PRD-4).
// i18n: done
import { useState } from 'preact/hooks';
import { LANGUAGES, LANGUAGE_CODES, type LanguageCode } from '@tt/contract/core';
import { lang, t } from './i18n.tsx';

/** The ones most asked for in Tampa Bay come first; the rest open with "More languages". */
const FIRST: LanguageCode[] = ['en', 'es', 'pt', 'ht', 'fr'];

/** Each language's name in the page's language ("Spanish", or "Español" on a Spanish page). */
const NAMES: Record<LanguageCode, string> = {
  en: t('English'), es: t('Spanish'), pt: t('Portuguese'), fr: t('French'), ht: t('Haitian Creole'), it: t('Italian'),
  ar: t('Arabic'), zh: t('Chinese'), vi: t('Vietnamese'), ru: t('Russian'), tl: t('Tagalog'), de: t('German'),
};
export const languageName = (x: LanguageCode) => NAMES[x];

/** "Spanish (Español)", or just "English" where both names are the same. */
export const languageLabel = (x: LanguageCode) => (LANGUAGES[x].own === NAMES[x] ? NAMES[x] : `${NAMES[x]} (${LANGUAGES[x].own})`);

/** "English and Spanish", "English, Spanish and Portuguese"; in Spanish "inglés y español" (lower case in a sentence). */
export function languageList(codes: readonly LanguageCode[]) {
  const n = LANGUAGE_CODES.filter((x) => codes.includes(x)).map((x) => (lang === 'es' ? NAMES[x].toLowerCase() : NAMES[x]));
  if (n.length < 2) return n[0] ?? '';
  const last = n[n.length - 1]!;
  // Spanish "y" becomes "e" before an "i" sound: "español e inglés".
  const and = lang === 'es' && /^h?i(?!e)/.test(last) ? 'e' : t('and');
  return `${n.slice(0, -1).join(', ')} ${and} ${last}`;
}

export function LanguagePicker({ value, onChange, legend = t('Languages you work in') }: { value: LanguageCode[]; onChange: (x: LanguageCode[]) => void; legend?: string }) {
  const [more, setMore] = useState(() => value.some((x) => !FIRST.includes(x)));
  const shown = more ? [...FIRST, ...LANGUAGE_CODES.filter((x) => !FIRST.includes(x))] : FIRST;
  const flip = (x: LanguageCode, box: HTMLInputElement) => {
    const next = box.checked ? [...value, x] : value.filter((y) => y !== x);
    // At least one: the last one stays on.
    if (!next.length) { box.checked = true; return; }
    onChange(LANGUAGE_CODES.filter((y) => next.includes(y)));
  };
  return (
    <fieldset class="choice langs">
      <legend>{legend}</legend>
      {shown.map((x) => (
        <label class={value.includes(x) ? 'on' : ''}>
          <input type="checkbox" checked={value.includes(x)} onChange={(e) => flip(x, e.currentTarget)} />
          {NAMES[x]}{LANGUAGES[x].own !== NAMES[x] && <span class="muted" lang={x}> · {LANGUAGES[x].own}</span>}
        </label>
      ))}
      {!more && <button type="button" class="link sm" onClick={() => setMore(true)}>{t('More languages')}</button>}
    </fieldset>
  );
}
