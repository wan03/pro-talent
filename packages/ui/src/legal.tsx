// The legal pages: terms, privacy, cancellation, payment terms and the agreement for pros. The words live in
// legal/*.md; every number in them comes from the code ({{FEE_PCT}} and friends), so the pages can't drift from
// what the site does. Business details nobody has decided yet show as a visible "to be set" mark.
import type { ComponentChildren } from 'preact';
import { CANCEL_POLICIES, CANCEL_POLICY_CODES, DEFAULT_CANCEL_POLICY, LESSON_CANCEL_HOURS, PLATFORM_FEE_PCT, RELEASE_HOURS, TRIP_FEE_PCT } from '@tt/contract/core';
import { useSession } from './app.tsx';
import { Empty } from './parts.tsx';
import terms from './legal/terms.md?raw';
import privacy from './legal/privacy.md?raw';
import cancellation from './legal/cancellation.md?raw';
import payments from './legal/payments.md?raw';
import talent from './legal/talent.md?raw';

export const LEGAL_UPDATED = 'December 22, 2026';
export const LEGAL_PAGES = [
  { slug: 'terms', title: 'Terms', text: terms },
  { slug: 'privacy', title: 'Privacy', text: privacy },
  { slug: 'cancellation', title: 'Cancellations', text: cancellation },
  { slug: 'payments', title: 'Payments', text: payments },
  { slug: 'talent', title: 'For pros', text: talent },
] as const;

/** Business details that wait on decisions; the page shows these as marks until they're filled in. */
const UNSET: Record<string, string> = {
  COMPANY: 'company name',
  ADDRESS: 'business address',
  CONTACT: 'contact email',
  DMCA_CONTACT: 'copyright agent',
};

const presets = () => CANCEL_POLICY_CODES.map((c) => {
  const p = CANCEL_POLICIES[c];
  const late = p.lateKeepPct >= 100 ? 'no refund' : `${100 - p.lateKeepPct}% of the price back`;
  return `- **${p.name}${c === DEFAULT_CANCEL_POLICY ? ' (the default)' : ''}:** cancel more than ${p.fullRefundDays} days before the date for the full price back; after that, ${late}.`;
}).join('\n');

export function fillLegal(text: string, site: string): string {
  const vars: Record<string, string> = {
    SITE: site, UPDATED: LEGAL_UPDATED, PROCESSOR: 'Stripe',
    FEE_PCT: String(PLATFORM_FEE_PCT), TRIP_FEE_PCT: String(TRIP_FEE_PCT),
    RELEASE_HOURS: String(RELEASE_HOURS), LESSON_CANCEL_HOURS: String(LESSON_CANCEL_HOURS),
    CANCEL_PRESETS: presets(), PLANS_NOTE: 'Both plans are free while the service launches; we tell you before charging starts.',
  };
  return text.replace(/\{\{(\w+)\}\}/g, (all, k: string) => vars[k] ?? (UNSET[k] ? `[[${UNSET[k]}]]` : all));
}

// A small markdown reader for the text above: headings, paragraphs, lists, **bold**, *italic*, [links](#/…) and
// [[to be set]] marks. It builds elements, never HTML strings.
function inline(s: string): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|\[\[(.+?)\]\]|\[(.+?)\]\((#\/[^)\s]+)\)/g;
  let at = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > at) out.push(s.slice(at, m.index));
    if (m[1]) out.push(<strong>{m[1]}</strong>);
    else if (m[2]) out.push(<em>{m[2]}</em>);
    else if (m[3]) out.push(<mark class="unset" title="Not decided yet">{m[3]}: to be set</mark>);
    else out.push(<a href={m[5]}>{m[4]}</a>);
    at = re.lastIndex;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks: ComponentChildren[] = [];
  let para: string[] = []; let list: string[] = [];
  const flush = () => {
    if (para.length) blocks.push(<p>{inline(para.join(' '))}</p>);
    if (list.length) blocks.push(<ul>{list.map((x) => <li>{inline(x)}</li>)}</ul>);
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
  if (!doc) return <Empty title="Page not found"><a href="#/legal/terms">Read the terms</a></Empty>;
  return (
    <article class="legal">
      <nav class="legal-nav" aria-label="Policies">
        {LEGAL_PAGES.map((x) => <a href={`#/legal/${x.slug}`} aria-current={x.slug === doc.slug ? 'page' : undefined}>{x.title}</a>)}
      </nav>
      <Markdown text={fillLegal(doc.text, brand.name)} />
    </article>
  );
}
