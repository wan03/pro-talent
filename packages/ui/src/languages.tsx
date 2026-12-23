// Languages a profile works in: the picker (join, profile editor) and how they read on a profile (PRD-4).
import { useState } from 'preact/hooks';
import { LANGUAGES, LANGUAGE_CODES, type LanguageCode } from '@tt/contract/core';

/** The ones most asked for in Tampa Bay come first; the rest open with "More languages". */
const FIRST: LanguageCode[] = ['en', 'es', 'pt', 'ht', 'fr'];

/** "Spanish (Español)", or just "English" where both names are the same. */
export const languageLabel = (x: LanguageCode) => (LANGUAGES[x].own === LANGUAGES[x].name ? LANGUAGES[x].name : `${LANGUAGES[x].name} (${LANGUAGES[x].own})`);

/** "English and Spanish", "English, Spanish and Portuguese". */
export function languageList(codes: readonly LanguageCode[]) {
  const n = LANGUAGE_CODES.filter((x) => codes.includes(x)).map((x) => LANGUAGES[x].name);
  return n.length < 2 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

export function LanguagePicker({ value, onChange, legend = 'Languages you work in' }: { value: LanguageCode[]; onChange: (x: LanguageCode[]) => void; legend?: string }) {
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
          {LANGUAGES[x].name}{LANGUAGES[x].own !== LANGUAGES[x].name && <span class="muted" lang={x}> · {LANGUAGES[x].own}</span>}
        </label>
      ))}
      {!more && <button type="button" class="link sm" onClick={() => setMore(true)}>More languages</button>}
    </fieldset>
  );
}
