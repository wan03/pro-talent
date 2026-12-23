// The legal pages: terms, privacy, cancellation, payment terms and the agreement for pros. The words live in
// legal/*.md; every number in them comes from the code ({{FEE_PCT}} and friends), so the pages can't drift from
// what the site does. Business details nobody has decided yet show as a visible "to be set" mark. The Spanish pages
// (legal/es/*.md) are courtesy translations of the English ones, with the same placeholders.
// i18n: done
import type { ComponentChildren } from 'preact';
import { CANCEL_POLICIES, CANCEL_POLICY_CODES, DEFAULT_CANCEL_POLICY, LESSON_CANCEL_HOURS, PLATFORM_FEE_PCT, RELEASE_HOURS, TALENT_LATE_CANCEL_DAYS, TALENT_LATE_CANCEL_FEE_CENTS, TRIP_FEE_PCT } from '@tt/contract/core';
import { useSession } from './app.tsx';
import { Empty } from './parts.tsx';
import { lang, t, tIn, type Lang } from './i18n.tsx';
import { DATA } from './i18n/es/data.ts';
import terms from './legal/terms.md?raw';
import privacy from './legal/privacy.md?raw';
import cancellation from './legal/cancellation.md?raw';
import payments from './legal/payments.md?raw';
import talent from './legal/talent.md?raw';
import termsEs from './legal/es/terms.md?raw';
import privacyEs from './legal/es/privacy.md?raw';
import cancellationEs from './legal/es/cancellation.md?raw';
import paymentsEs from './legal/es/payments.md?raw';
import talentEs from './legal/es/talent.md?raw';

/** When the pages last changed (YYYY-MM-DD); shown as a date in the page's language. */
export const LEGAL_UPDATED = '2026-12-22';
const SLUGS = ['terms', 'privacy', 'cancellation', 'payments', 'talent'] as const;
export type LegalSlug = (typeof SLUGS)[number];
/** Every page in every language. The Spanish ones are courtesy translations: the English governs. */
export const LEGAL_TEXTS: Record<Lang, Record<LegalSlug, string>> = {
  en: { terms, privacy, cancellation, payments, talent },
  es: { terms: termsEs, privacy: privacyEs, cancellation: cancellationEs, payments: paymentsEs, talent: talentEs },
};
const TITLES: Record<LegalSlug, string> = {
  terms: t('Terms'), privacy: t('Privacy'), cancellation: t('Cancellations'), payments: t('Payments'), talent: t('For pros'),
};
export const LEGAL_PAGES = SLUGS.map((slug) => ({ slug, title: TITLES[slug], text: LEGAL_TEXTS[lang][slug] }));

/** Business details that wait on decisions; the page shows these as marks until they're filled in. */
const UNSET = (l: Lang): Record<string, string> => ({
  COMPANY: tIn(l, 'company name'),
  ADDRESS: tIn(l, 'business address'),
  CONTACT: tIn(l, 'contact email'),
  DMCA_CONTACT: tIn(l, 'copyright agent'),
});

const presets = (l: Lang) => CANCEL_POLICY_CODES.map((c) => {
  const p = CANCEL_POLICIES[c];
  const name = l === 'es' ? DATA[p.name] ?? p.name : p.name;
  const late = p.lateKeepPct >= 100 ? tIn(l, 'no refund') : tIn(l, '{pct}% of the price back', { pct: 100 - p.lateKeepPct });
  const shown = c === DEFAULT_CANCEL_POLICY ? tIn(l, '{name} (the default)', { name }) : name;
  return `- ${tIn(l, '**{name}:** cancel more than {days} days before the date for the full price back; after that, {late}.', { name: shown, days: p.fullRefundDays, late })}`;
}).join('\n');

const longDate = (iso: string, l: Lang) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(l === 'es' ? 'es-US' : 'en-US', { dateStyle: 'long', timeZone: 'UTC' });

/** A page's text with every {{PLACEHOLDER}} filled in, in the language the text is written in. */
export function fillLegal(text: string, site: string, l: Lang = lang): string {
  const unset = UNSET(l);
  const vars: Record<string, string> = {
    SITE: site, UPDATED: longDate(LEGAL_UPDATED, l), PROCESSOR: 'Stripe',
    FEE_PCT: String(PLATFORM_FEE_PCT), TRIP_FEE_PCT: String(TRIP_FEE_PCT),
    RELEASE_HOURS: String(RELEASE_HOURS), LESSON_CANCEL_HOURS: String(LESSON_CANCEL_HOURS),
    LATE_CANCEL_DAYS: String(TALENT_LATE_CANCEL_DAYS), LATE_CANCEL_FEE: `$${TALENT_LATE_CANCEL_FEE_CENTS / 100}`,
    CANCEL_PRESETS: presets(l), PLANS_NOTE: tIn(l, 'Both plans are free while the service launches; we tell you before charging starts.'),
  };
  return text.replace(/\{\{(\w+)\}\}/g, (all, k: string) => vars[k] ?? (unset[k] ? `[[${unset[k]}]]` : all));
}

// A small markdown reader for the text above: headings, paragraphs, lists, **bold**, *italic*, [links](#/…) and
// [[to be set]] marks. It builds elements, never HTML strings.
function inline(s: string): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|\[\[(.+?)\]\]|\[(.+?)\]\((#\/[^)\s]+)\)/g;
  let at = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > at) { out.push(s.slice(at, m.index)); }
    if (m[1]) { out.push(<strong>{m[1]}</strong>); }
    else if (m[2]) { out.push(<em>{m[2]}</em>); }
    else if (m[3]) { out.push(<mark class="unset" title={t('Not decided yet')}>{t('{what}: to be set', { what: m[3] })}</mark>); }
    else { out.push(<a href={m[5]}>{m[4]}</a>); }
    at = re.lastIndex;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks: ComponentChildren[] = [];
  let para: string[] = []; let list: string[] = [];
  const flush = () => {
    if (para.length) { blocks.push(<p>{inline(para.join(' '))}</p>); }
    if (list.length) { blocks.push(<ul>{list.map((x) => <li>{inline(x)}</li>)}</ul>); }
    para = []; list = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { flush(); continue; }
    if (line.startsWith('# ')) { flush(); blocks.push(<h1>{inline(line.slice(2))}</h1>); continue; }
    if (line.startsWith('## ')) { flush(); blocks.push(<h2>{inline(line.slice(3))}</h2>); continue; }
    if (line.startsWith('- ')) { if (para.length) flush(); list.push(line.slice(2)); continue; }
    if (list.length && raw.startsWith('  ')) { list[list.length - 1] += ` ${line.trim()}`; continue; }
    para.push(line.trim());
  }
  flush();
  return <>{blocks}</>;
}

export function LegalScreen({ page }: { page?: string }) {
  const { brand } = useSession();
  const doc = LEGAL_PAGES.find((x) => x.slug === page);
  if (!doc) { return <Empty title={t('Page not found')}><a href="#/legal/terms">{t('Read the terms')}</a></Empty>; }
  return (
    <article class="legal">
      <nav class="legal-nav" aria-label={t('Policies')}>
        {LEGAL_PAGES.map((x) => <a href={`#/legal/${x.slug}`} aria-current={x.slug === doc.slug ? 'page' : undefined}>{x.title}</a>)}
      </nav>
      <Markdown text={fillLegal(doc.text, brand.name)} />
    </article>
  );
}
