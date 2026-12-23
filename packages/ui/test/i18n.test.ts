import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ES } from '../src/i18n/es/index.ts';
import { LEGAL } from '../src/i18n/es/data.ts';
import { EDITING } from '../src/i18n/es/editing.ts';
import { PROFILES } from '../src/i18n/es/profiles.ts';
import { SHELL } from '../src/i18n/es/shell.ts';
import { TEAM } from '../src/i18n/es/team.ts';
import { WORK } from '../src/i18n/es/work.ts';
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
  for (const m of text.matchAll(new RegExp(String.raw`\btc\(\s*` + lit + String.raw`\s*,\s*` + lit2, 'g'))) out.push(`${m[2]}|${m[4]}`);
  return out.map((k) => k.replace(/\\(['"\\])/g, '$1'));
}

/**
 * Screens whose every word is translated start with the line `// i18n: done`. The test then fails on any English
 * left outside t() in them, so a new English sentence can't slip in unnoticed.
 */
const isDone = (text: string) => /^\/\/ i18n: done\b/m.test(text);

/**
 * Text a person reads that isn't wrapped, found by parsing (so code like `useState<X>(null)` or `=> x` can't pass for
 * text): JSX text; the aria-label, title, placeholder and alt attributes; and sentences in quotes (a capital, then
 * more words) not handed to t()/tn()/tIn()/tData(). A line that must stay English (a key compared against data, a
 * brand) ends with `// i18n-ok`. Comments never count.
 */
export function bareEnglish(text: string): string[] {
  const out: string[] = [];
  const sf = ts.createSourceFile('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split('\n');
  const okLine = (n: ts.Node) => /\/\/ i18n-ok\b/.test(lines[sf.getLineAndCharacterOfPosition(n.getStart(sf)).line] ?? '');
  const sentence = (s: string) => /^[A-Z][a-z]*(?:'[a-z]+)?[,.:!?]? \S/.test(s);
  const callee = (n: ts.Node) => (ts.isCallExpression(n) ? n.expression.getText(sf) : '');
  const wrapped = (n: ts.Node) => /^(t|tn|tc|tIn|tData)$/.test(callee(n.parent));
  const inConsoleOrImport = (n: ts.Node): boolean => {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return true;
      if (/^console\./.test(callee(p))) return true;
    }
    return false;
  };
  const walk = (n: ts.Node): void => {
    if (ts.isJsxText(n)) { const s = n.text.trim(); if (/[A-Za-z]{2}/.test(s) && !okLine(n)) out.push(s); }
    else if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(sf);
      if (/^(aria-label|title|placeholder|alt)$/.test(name) && n.initializer && ts.isStringLiteral(n.initializer) && /[A-Za-z]{2}/.test(n.initializer.text) && !okLine(n)) out.push(`${name}="${n.initializer.text}"`);
      if (n.initializer && ts.isStringLiteral(n.initializer)) return; // other attributes (class, href) aren't text
    } else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && sentence(n.text)) {
      if (!wrapped(n) && !okLine(n) && !inConsoleOrImport(n)) out.push(n.text);
    } else if (ts.isTemplateExpression(n) && sentence(n.head.text)) {
      if (!okLine(n) && !inConsoleOrImport(n)) out.push(n.getText(sf).slice(1, -1));
      return;
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

describe('languages', () => {
  it('reads JSX text and quoted sentences, not TypeScript or comments', () => {
    const code = [
      'const x = useLoad(() => (biz ? get.shortlists() : Promise.resolve(null)), [biz]);',
      'const [data, setData] = useState<Row[] | null>(null); type P = { booked?: Set<string> };',
      'if (a > b && c < d) go();',
      '/** "Spanish (Español)", or just the name */',
      '// "A comment" stays a comment',
      "<p>{t('Use \"Switch person\" at the top')}</p>",
      "if (e.key === 'Escape' && !open) close();",
      'const icons = { auto: <svg />,\n  light: <svg />, dark: <b /> };',
      '{busy ? <Spin /> : !r.data ? null : <List />}',
      "<i>{tn(names.length, '({n}) Name here', '({n}) Names here')}</i>",
      "const k = row.kind === 'Speaks Spanish'; // i18n-ok",
      'const ok = <p class="x">{t(\'Fine\')}</p>;',
    ].join('\n');
    expect(bareEnglish(code)).toEqual([]);
    const bad = ['<p class="x">Book now</p>', "<b>{mine ? 'Waiting for an answer' : t('Answer')}</b>", '<img alt="A photo" />'].join('\n');
    expect(bareEnglish(bad).sort()).toEqual(['Book now', 'Waiting for an answer', 'alt="A photo"']);
  });

  it('says the same thing the same way in every part', () => {
    const parts = { SHELL, PROFILES, EDITING, WORK, TEAM, LEGAL } as Record<string, Record<string, string>>;
    const seen = new Map<string, [string, string]>();
    const clashes: string[] = [];
    for (const [part, dict] of Object.entries(parts)) for (const [en, es] of Object.entries(dict)) {
      const was = seen.get(en);
      if (was && was[1] !== es) clashes.push(`"${en}": ${was[0]} "${was[1]}" vs ${part} "${es}"`);
      else seen.set(en, [part, es]);
    }
    expect(clashes).toEqual([]);
  });

  it('finds the texts handed to t(), tIn() and tn()', () => {
    const src = `t('Plain') t("Can't stop") tIn(lang, 'Other {x}') tn(n, '{n} booking', "{n} bookings") t(\`skip \${x}\`) tc('tab', 'About')`;
    expect(keysIn(src)).toEqual(['Plain', "Can't stop", 'Other {x}', '{n} booking', '{n} bookings', 'tab|About']);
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
