import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ES } from '../src/i18n/es/index.ts';
import { pickLang, tIn } from '../src/i18n.tsx';

const ROOTS = [join(__dirname, '../src'), join(__dirname, '../../../apps/pro/src')];
const sources = ROOTS.flatMap((r) => readdirSync(r).filter((f) => /\.tsx?$/.test(f) && f !== 'i18n.tsx').map((f) => ({ name: f, text: readFileSync(join(r, f), 'utf8') })));

/** Every literal handed to t(), tn() or tIn(). */
function keysIn(text: string): string[] {
  const lit = String.raw`(['"])((?:\\.|(?!\1).)*?)\1`;
  const out: string[] = [];
  const lit2 = String.raw`(['"])((?:\\.|(?!\3).)*?)\3`; // the second literal of tn(): its own quote is group 3
  for (const m of text.matchAll(new RegExp(String.raw`\bt(?:In)?\(\s*(?:[a-z]+,\s*)?` + lit, 'g'))) out.push(m[2]!);
  for (const m of text.matchAll(new RegExp(String.raw`\btn\([^,]+,\s*` + lit + String.raw`\s*,\s*` + lit2, 'g'))) out.push(m[2]!, m[4]!);
  return out.map((k) => k.replace(/\\(['"\\])/g, '$1'));
}

/**
 * Screens whose every word is translated start with the line `// i18n: done`. The test then fails on any English
 * left outside t() in them, so a new English sentence can't slip in unnoticed.
 */
const isDone = (text: string) => /^\/\/ i18n: done\b/m.test(text);

/** Text a person reads that isn't wrapped: JSX text, and the attributes screen readers and tooltips read. */
function bareEnglish(text: string): string[] {
  const out: string[] = [];
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const m of code.matchAll(/>([^<>{}]*[A-Za-z]{2}[^<>{}]*)</g)) { const s = m[1]!.trim(); if (s && !/^[\s&;#\w]*;$/.test(s)) out.push(s); }
  for (const m of code.matchAll(/\b(aria-label|title|placeholder|alt)="([^"]*[A-Za-z]{2}[^"]*)"/g)) out.push(`${m[1]}="${m[2]}"`);
  // Sentences in quotes (a capital, then at least one more word) that aren't handed to t()/tn()/tIn(). A line that
  // must stay English (a log line, a key compared against data) ends with `// i18n-ok`.
  for (const line of text.split('\n')) {
    if (/\/\/ i18n-ok\b|^\s*(import|export \* from|\/\/|\*)|console\./.test(line)) continue;
    for (const m of line.matchAll(/(['"`])([A-Z][a-z']*[,.:!?]? [^'"`\n]*?)\1/g)) {
      if (m[1] === '`' && m[2]!.includes('${')) { out.push(m[2]!); continue; }
      const before = line.slice(0, m.index);
      if (/\bt(?:In)?\(\s*(?:[a-z]+,\s*)?$|\btn\([^()]*$|\btData\($/.test(before)) continue;
      out.push(m[2]!);
    }
  }
  return out;
}

describe('languages', () => {
  it('finds the texts handed to t(), tIn() and tn()', () => {
    const src = `t('Plain') t("Can't stop") tIn(lang, 'Other {x}') tn(n, '{n} booking', "{n} bookings") t(\`skip \${x}\`)`;
    expect(keysIn(src)).toEqual(['Plain', "Can't stop", 'Other {x}', '{n} booking', '{n} bookings']);
  });

  it('picks the saved choice, then the browser, then English', () => {
    expect(pickLang('es', ['en-US'])).toBe('es');
    expect(pickLang(null, ['es-MX', 'en'])).toBe('es');
    expect(pickLang(null, ['fr-FR', 'es'])).toBe('es');
    expect(pickLang('xx', ['de'])).toBe('en');
  });

  it('fills in words in braces, in either language', () => {
    expect(tIn('en', 'Back at {time}', { time: '7pm' })).toBe('Back at 7pm');
  });

  const used = new Set(sources.flatMap((f) => keysIn(f.text)));

  it('every text handed to t() has a Spanish version', () => {
    const missing = [...used].filter((k) => !(k in ES));
    expect(missing, `add these to packages/ui/src/i18n/es/`).toEqual([]);
  });

  it('every Spanish entry is still used (keeps the dictionary honest)', () => {
    const unused = Object.keys(ES).filter((k) => !used.has(k));
    expect(unused, 'remove these from packages/ui/src/i18n/es/, or use them').toEqual([]);
  });

  it('a Spanish version keeps the same {words} as its English', () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    const off = Object.entries(ES).filter(([en, es]) => vars(en) !== vars(es)).map(([en]) => en);
    expect(off).toEqual([]);
  });

  it('t() is never handed a template with ${…} (it could not be looked up)', () => {
    const bad = sources.filter((f) => /\bt\(\s*`[^`]*\$\{/.test(f.text)).map((f) => f.name);
    expect(bad).toEqual([]);
  });

  it('says how far the translation is', () => {
    const done = sources.filter((f) => isDone(f.text)).length;
    console.info(`i18n: ${done} of ${sources.length} source files marked done`);
  });

  it('translated screens have no English left outside t()', () => {
    const left = sources.filter((f) => isDone(f.text)).flatMap((f) => bareEnglish(f.text).map((s) => `${f.name}: ${s}`));
    expect(left).toEqual([]);
  });
});
