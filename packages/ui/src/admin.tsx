// The team's screens: results (the same funnel on all five front ends, invite links), reports, categories.
// The deciding number is talent sign-ups per 100 visits.
// i18n: done
import { LOCALE, t, tData, tn } from './i18n.tsx';
import { useState } from 'preact/hooks';
import { FRONTENDS, REPORT_REASONS, TALENT_LATE_CANCEL_DAYS, TALENT_LATE_CANCEL_FEE_CENTS, type AdminMoney, type Category, type Frontend, type FunnelRow, type PaymentStatus, type Results } from '@tt/contract/core';
import { act, get, say } from './api.ts';
import { href, useSession } from './app.tsx';
import { Badge, Empty, Loading, Problem, date, money, useLoad } from './parts.tsx';
import { PAYOUT_STATUS } from './pay.tsx';
import type { ComponentChildren } from 'preact';

const withSlot = (text: string, slot: string, node: ComponentChildren) => { const [a, b] = text.split(`{${slot}}`); return <>{a}{node}{b}</>; };

export const FRONTEND_NAMES: Record<Frontend, string> = { pro: 'TampaTalent Pro', artist: 'Tampa Made', nightlife: 'Bay After Dark', local: 'Heard in Tampa', linked: 'Tampa & Beyond' }; // i18n-ok: brand names
const PORTS: Record<Frontend, number> = { pro: 5174, artist: 5175, nightlife: 5176, local: 5177, linked: 5178 };

/**
 * Where each front end lives: the local dev ports; on workers.dev, the sibling Worker of the same environment
 * (tampa-talent-<fe>[-staging|-prod].<account>.workers.dev, read from this page's own address); elsewhere, this site.
 */
export function frontendUrl(fe: Frontend, host = location.hostname, origin = location.origin) {
  if (['127.0.0.1', 'localhost'].includes(host)) return `http://${host}:${PORTS[fe]}/`;
  const m = /^tampa-talent-[a-z]+(-staging|-prod)?\.(.+\.workers\.dev)$/.exec(host);
  return m ? `https://tampa-talent-${fe}${m[1] ?? ''}.${m[2]}/` : `${origin}/`;
}
const inviteUrl = (fe: Frontend, code: string) => `${frontendUrl(fe)}?near=tampa&invite=${encodeURIComponent(code)}`;

const STEPS: [keyof FunnelRow, string][] = [['visits', t('Visits')], ['searches', t('Searched')], ['profileViews', t('Saw a profile')], ['signups', t('Signed up')], ['talentSignups', t('As talent')], ['bookingRequests', t('Asked to book')]];

/** New talent: how long from starting a profile to bookable (the launch goal is under 10 minutes), and where the
 *  ones not there yet stopped. */
function Onboarding({ o }: { o: Results['onboarding'] }) {
  const STEP_NAMES: Record<keyof Results['onboarding']['stuckAt'], string> = { price: t('Price'), area: t('Area'), photo: t('Photo'), payouts: t('Bank for payouts') };
  return (
    <section aria-labelledby="ob-title">
      <h2 id="ob-title">{t('New talent: getting bookable')}</h2>
      {!o.started ? <p class="muted">{t('No profiles started yet.')}</p> : <>
        <div class="stat-row">
          <div class="stat"><b>{o.started}</b><span>{t('started a profile')}</span></div>
          <div class="stat"><b>{o.bookable}</b><span>{t('bookable')}</span></div>
          <div class="stat"><b>{o.medianMinutes == null ? '–' : t('{n} min', { n: o.medianMinutes })}</b><span>{t('typical time to bookable')}</span></div>
          <div class="stat"><b>{t('{n} of {total}', { n: o.under10, total: o.bookable })}</b><span>{t('within 10 minutes')}</span></div>
        </div>
        {o.started > o.bookable && <p class="sm">{t('Not bookable yet, stopped at:')} {Object.entries(o.stuckAt).filter(([, n]) => n).map(([k, n]) => `${STEP_NAMES[k as keyof typeof STEP_NAMES]} ${n}`).join(' · ')}</p>}
      </>}
    </section>
  );
}

export function ResultsScreen() {
  const s = useSession();
  const r = useLoad(() => get.results(), [s.me.account?.id]);
  if (!s.me.account?.isAdmin) return <NotTeam />;
  if (r.loading && !r.data) return <><TeamTabs on="results" /><Loading /></>;
  if (r.error) return <Problem error={r.error} retry={r.reload} />;
  const d = r.data!;
  const best = Math.max(...d.frontends.map((f) => f.talentPer100), 0);
  return (
    <div class="results">
      <TeamTabs on="results" />
      <div class="results-head"><h1>{t('Results')}</h1><button class="btn ghost sm" onClick={r.reload}>{t('Refresh')}</button></div>
      <p class="muted">{t('Which front end gets talent to join. Counted per visit (one person, one front end, one browser tab session), since {date}. The prototype keeps these in memory, so they start over when the server restarts; the real backend keeps them.', { date: date(d.since) })}</p>

      <Onboarding o={d.onboarding} />

      <h2>{t('Talent sign-ups per 100 visits')}</h2>
      <div class="bars">
        {d.frontends.map((f) => (
          <div class="bar-row">
            <span class="bar-name">{FRONTEND_NAMES[f.frontend]}</span>
            <span class="bar"><span style={{ width: `${best ? (f.talentPer100 / best) * 100 : 0}%`, minWidth: f.talentPer100 ? '4px' : 0 }} class={f.talentPer100 && f.talentPer100 === best ? 'top' : ''} /></span>
            <b class="bar-n">{f.talentPer100}</b>
            <span class="muted sm bar-of">{t('{signups} of {visits} visits', { signups: f.talentSignups, visits: f.visits })}</span>
          </div>
        ))}
      </div>

      <h2>{t('The whole funnel')}</h2>
      <div class="table-scroll">
        <table class="table">
          <thead><tr><th>{t('Front end')}</th>{STEPS.map(([, l]) => <th>{l}</th>)}</tr></thead>
          <tbody>{d.frontends.map((f) => <tr><td><a href={frontendUrl(f.frontend)} target="_blank" rel="noopener">{FRONTEND_NAMES[f.frontend]}</a></td>{STEPS.map(([k]) => <td>{f[k]}</td>)}</tr>)}</tbody>
        </table>
      </div>

      <h2>{t('Invite links')}</h2>
      <p class="muted sm">{t("Give each group of people its own link (a WhatsApp group, an Instagram story, a venue's staff) to see which one brings talent in.")}</p>
      <NewInvite done={r.reload} />
      <div class="list">
        {d.invites.map((x) => <InviteRow x={x} />)}
      </div>
    </div>
  );
}

function InviteRow({ x }: { x: FunnelRow & { code: string; frontend: Frontend; label: string } }) {
  const [copied, setCopied] = useState(false);
  const url = inviteUrl(x.frontend, x.code);
  return (
    <div class="card invite">
      <div><b>{x.label}</b> <span class="muted sm">· {FRONTEND_NAMES[x.frontend]}</span>
        <div class="muted sm">{t('{visits} visits · {joined} talent joined · {per100} per 100', { visits: x.visits, joined: x.talentSignups, per100: x.talentPer100 })}</div>
        <code class="sm invite-url">{url}</code></div>
      <button class="btn ghost sm" onClick={async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* */ } }}>{copied ? t('Copied') : t('Copy link')}</button>
    </div>
  );
}

function NewInvite({ done }: { done: () => void }) {
  const [f, setF] = useState<{ frontend: Frontend; label: string }>({ frontend: 'nightlife', label: '' });
  const [err, setErr] = useState('');
  return (
    <form class="row invite-new" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await act.invite(f.frontend, f.label); setF({ ...f, label: '' }); done(); } catch (x) { setErr(say(x)); } }}>
      <input class="input" required minLength={2} maxLength={60} value={f.label} onInput={(e) => setF({ ...f, label: e.currentTarget.value })} placeholder={t("Who it's for, e.g. Ybor DJs WhatsApp")} aria-label={t('Who the link is for')} />
      <select class="input" value={f.frontend} onChange={(e) => setF({ ...f, frontend: e.currentTarget.value as Frontend })} aria-label={t('Front end')}>{FRONTENDS.map((fe) => <option value={fe}>{FRONTEND_NAMES[fe]}</option>)}</select>
      <button class="btn">{t('Make link')}</button>
      {err && <span class="problem sm">{err}</span>}
    </form>
  );
}

const DEMO_TEAM = 'Demo: team (admin)'; // i18n-ok: the demo persona's name, as Switch person lists it
export const NotTeam = () => {
  const s = useSession();
  return <Empty title={t("This is the team's screen")}>{s.me.demo === false ? t('Sign in with a team account to see it.') : t('Switch to “{who}” with Switch person, at the top.', { who: DEMO_TEAM })}</Empty>;
};
export function TeamTabs({ on }: { on: 'results' | 'reports' | 'people' | 'verify' | 'categories' | 'money' | 'feedback' | 'health' | 'log' }) {
  return (
    <div class="tabs edit-tabs team-tabs" role="tablist">
      {([['results', t('Results')], ['reports', t('Reports')], ['people', t('People')], ['verify', t('Verification')], ['categories', t('Categories')], ['money', t('Money')], ['feedback', t('Feedback')], ['health', t('Health')], ['log', t('Team log')]] as const).map(([k, l]) => <a role="tab" aria-selected={on === k} class={on === k ? 'on' : ''} href={`#/${k}`}>{l}</a>)}
    </div>
  );
}

const KIND_WORD = { profile: t('Profile'), message: t('Message'), review: t('Review'), photo: t('Photo') } as const;
const HIDE_WORD = { profile: t('Hide the profile'), message: t('Remove the message'), review: t('Remove the review'), photo: t('Take the photo down') } as const;

export function ReportsScreen() {
  const s = useSession();
  const r = useLoad(() => get.reports(), [s.me.account?.id]);
  const [err, setErr] = useState('');
  if (!s.me.account?.isAdmin) return <NotTeam />;
  const settle = async (id: string, action: 'hide' | 'dismiss') => { setErr(''); try { await act.settleReport(id, action); r.reload(); } catch (x) { setErr(say(x)); } };
  const open = r.data?.filter((x) => x.status === 'open') ?? [];
  const done = r.data?.filter((x) => x.status !== 'open') ?? [];
  return (
    <div>
      <TeamTabs on="reports" />
      <h1>{t('Reports')}</h1>
      <p class="muted">{t('People report profiles, reviews, photos and messages sent to them. Three different people reporting the same thing hide it until you look. Your decision settles every open report on that thing, and its owner is told.')}</p>
      {err && <p class="problem">{err}</p>}
      {r.loading && !r.data && <Loading />}
      {r.data && open.length === 0 && <Empty title={t('Nothing to look at')}>{t('New reports show up here.')}</Empty>}
      <div class="list">
        {open.map((x) => (
          <div class="card report">
            <div><Badge>{KIND_WORD[x.kind]}</Badge> {x.profileHandle ? <a href={`#/p/${x.profileHandle}`}><b>{x.what}</b></a> : <b>{x.what}</b>} {x.targetHidden && <Badge tone="warn">{t('Hidden until you decide')}</Badge>} <span class="muted sm">· {tn(x.openOnTarget, '{n} person', '{n} people')}</span></div>
            {(x.excerpt || x.mediaUrl) && <blockquote class="report-excerpt" data-private>{x.mediaUrl && <img src={x.mediaUrl} alt={t('The reported photo')} />}{x.excerpt}</blockquote>}
            <div>{tData(REPORT_REASONS[x.reason])}{x.note && <span class="muted"> · “{x.note}”</span>}</div>
            <div class="muted sm">{x.reporterName} · {date(x.at)}</div>
            <div class="row"><button class="btn" onClick={() => settle(x.id, 'hide')}>{HIDE_WORD[x.kind]}</button><button class="btn ghost" onClick={() => settle(x.id, 'dismiss')}>{x.targetHidden ? t("It's fine: put it back") : t("It's fine")}</button></div>
          </div>
        ))}
      </div>
      {done.length > 0 && <><h2>{t('Settled')}</h2><div class="list">{done.map((x) => <div class="card report done"><div><Badge>{KIND_WORD[x.kind]}</Badge> <b>{x.what}</b> · {tData(REPORT_REASONS[x.reason])}</div><div class="muted sm">{x.status === 'hidden' ? t('Taken down') : t('Cleared')} · {t('reported by {name}, {date}', { name: x.reporterName, date: date(x.at) })}</div></div>)}</div></>}
    </div>
  );
}

/** Give back part of a held payment (a job half done). The rest stays held: then pay the talent or refund the rest. */
function PartRefund({ bookingId, busy, run }: { bookingId: string; busy: boolean; run: (fn: () => Promise<AdminMoney>) => void }) {
  const [open, setOpen] = useState(false);
  const [amt, setAmt] = useState('');
  const cents = Math.round(Number(amt) * 100);
  if (!open) return <button class="btn ghost sm" disabled={busy} onClick={() => setOpen(true)}>{t('Refund part…')}</button>;
  return (
    <form class="row" onSubmit={(e) => { e.preventDefault(); if (cents > 0) run(async () => { const m = await act.payoutAction(bookingId, 'refund', cents); setOpen(false); setAmt(''); return m; }); }}>
      <label class="field inline"><span class="sr-only">{t('Amount to refund, in dollars')}</span><input class="input sm" inputMode="decimal" placeholder={t('$ amount')} value={amt} onInput={(e) => setAmt(e.currentTarget.value.replace(/[^0-9.]/g, ''))} aria-label={t('Amount to refund, in dollars')} /></label>
      <button class="btn sm" disabled={busy || !(cents > 0)}>{cents > 0 ? t('Refund {amount}', { amount: money(cents) }) : t('Refund')}</button>
      <button type="button" class="link sm" onClick={() => setOpen(false)}>{t('Cancel')}</button>
    </form>
  );
}

export function CategoriesScreen() {
  const s = useSession();
  const [cats, setCats] = useState<Category[] | null>(null);
  const [err, setErr] = useState('');
  const all = cats ?? s.ref.allCategories;
  if (!s.me.account?.isAdmin) return <NotTeam />;
  const reload = async () => { await s.refreshRef(); setCats(await get.categories()); };
  const run = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); await reload(); } catch (x) { setErr(say(x)); } };
  const top = all.filter((c) => !c.parentId).sort((a, b) => a.group.localeCompare(b.group) || a.sort - b.sort);
  return (
    <div>
      <TeamTabs on="categories" />
      <h1>{t('Categories')}</h1>
      <p class="muted">{t('The category tree is data: add, rename or turn off categories here, no code change. Turning one off hides it (and everything under it) from browsing and pickers; services already in it keep it.')}</p>
      {err && <p class="problem">{err}</p>}
      <div class="cat-tree">
        {top.map((c) => (
          <div>
            <CatRow c={c} run={run} />
            <div class="cat-kids">
              {all.filter((k) => k.parentId === c.id).sort((a, b) => a.sort - b.sort).map((k) => <CatRow c={k} run={run} />)}
              <AddCat parent={c} run={run} />
            </div>
          </div>
        ))}
        <AddCat parent={null} run={run} />
      </div>
    </div>
  );
}
function CatRow({ c, run }: { c: Category; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [name, setName] = useState(c.name);
  const off = c.active === false;
  return (
    <div class={`cat-row ${off ? 'off' : ''}`}>
      <input class="input sm grow" value={name} onInput={(e) => setName(e.currentTarget.value)} aria-label={t('Category name')} />
      {!c.parentId && <Badge>{c.group}</Badge>}
      {name !== c.name && <button class="btn sm" onClick={() => run(() => act.editCategory(c.id, { name }))}>{t('Rename')}</button>}
      <button class="btn ghost sm" onClick={() => run(() => act.editCategory(c.id, { active: off }))}>{off ? t('Turn on') : t('Turn off')}</button>
      {off && <span class="muted sm">{t('Off')}</span>}
    </div>
  );
}
function AddCat({ parent, run }: { parent: Category | null; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [name, setName] = useState('');
  const [group, setGroup] = useState('creative');
  return (
    <form class="row" onSubmit={(e) => { e.preventDefault(); run(async () => { await act.addCategory({ parentId: parent?.id ?? null, name, group: parent ? undefined : group }); setName(''); }); }}>
      <input class="input sm" required minLength={2} maxLength={60} value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder={parent ? t('New kind of {name}', { name: tData(parent.name).toLowerCase() }) : t('New top category')} aria-label={parent ? t('Add under {name}', { name: tData(parent.name) }) : t('Add a top category')} />
      {!parent && <select class="input sm" value={group} onChange={(e) => setGroup(e.currentTarget.value)} aria-label={t('Group')}><option value="creative">{t('Creative')}</option><option value="nightlife">{t('Nightlife')}</option><option value="vendor">{t('Vendors')}</option></select>}
      <button class="btn ghost sm">{t('Add')}</button>
    </form>
  );
}

export function VerifyQueueScreen() {
  const s = useSession();
  const q = useLoad(() => get.verifications(), [s.me.account?.id]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  if (!s.me.account?.isAdmin) return <NotTeam />;
  const decide = async (h: string, action: 'approve' | 'reject' | 'phone') => { setErr(''); try { await act.decideVerification(h, action, notes[h]); q.reload(); } catch (x) { setErr(say(x)); } };
  return (
    <div>
      <TeamTabs on="verify" />
      <h1>{t('Verification')}</h1>
      <p class="muted">{t('People confirm a phone, then pass the ID and selfie check (Stripe Identity, about $1.50 a check, paid by us); businesses give their Sunbiz number, which you look up at sunbiz.org. Approve to give the badge.')}</p>
      {err && <p class="problem">{err}</p>}
      {q.loading && !q.data && <Loading />}
      {q.data?.length === 0 && <Empty title={t('Nobody waiting')}>{t('Requests show up here when someone sends theirs.')}</Empty>}
      <div class="list">
        {q.data?.map((x) => (
          <div class="card report">
            <div><a href={`#/p/${x.profile.handle}`}><b>{x.profile.name}</b></a> <span class="muted sm">· {x.profile.headline}</span></div>
            <div class="muted sm">{x.phoneConfirmed ? t('Phone confirmed (…{last4})', { last4: x.phoneLast4 ?? '' }) : t('Phone not confirmed')} · {x.profile.kind === 'person' ? (x.idChecked ? t('ID and selfie passed') : t('no ID check')) : x.sunbizNumber ? t('Sunbiz {number}', { number: x.sunbizNumber }) : t('Sunbiz missing')}{x.submittedAt ? ` · ${t('sent {date}', { date: date(x.submittedAt) })}` : ''}</div>
            {!x.phoneConfirmed && x.phone && <div class="row">
              <span class="sm">{withSlot(t('Call or text {phone} and check they answer.'), 'phone', <a href={`tel:${x.phone.replace(/\D/g, '')}`}><b>{x.phone}</b></a>)}</span>
              <button class="btn ghost sm" onClick={() => decide(x.profile.handle, 'phone')}>{t('They answered')}</button>
            </div>}
            <div class="row">
              <button class="btn" disabled={!x.phoneConfirmed} onClick={() => decide(x.profile.handle, 'approve')}>{t('Approve')}</button>
              <input class="input sm" value={notes[x.profile.handle] ?? ''} onInput={(e) => setNotes({ ...notes, [x.profile.handle]: e.currentTarget.value })} placeholder={t('Why not (sent to them)')} aria-label={t('Reason')} />
              <button class="btn ghost" onClick={() => decide(x.profile.handle, 'reject')}>{t('Not yet')}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- money ----------
const exact = (c: number) => money(c, { exact: true });
const ACCOUNT_NAMES: [string, string][] = [
  ['processor:balance', t('At the processor')], ['payable:talent:', t('Owed to talent (held)')], ['payable:trip', t('Owed for trips')],
  ['dispute:held', t('Held by chargebacks')], ['revenue:service_fee', t('Service fees')], ['revenue:subscriptions', t('Plans')], ['revenue:featured', t('Featured')], ['revenue:late_cancel_fees', t('Late-cancel fees')], ['receivable:talent:', t('Owed by talent')],
  ['expense:processor_fees', t('Card fees')], ['expense:payout_fees', t('Payout fees')], ['expense:dispute_fees', t('Chargeback fees')], ['expense:dispute_losses', t('Chargebacks lost')],
];
const PAYMENT_STATUS: Record<PaymentStatus, string> = { needs_bank_check: t('needs bank check'), paid: t('paid'), failed: t('failed'), refunded: t('refunded'), partly_refunded: t('partly refunded') };

/** The team's money view: does the ledger match the processor, what's held, chargebacks, and test mode's clock. */
export function MoneyScreen() {
  const s = useSession();
  const r = useLoad(() => get.adminMoney(), [s.me.account?.id]);
  const [data, setData] = useState<AdminMoney | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!s.me.account?.isAdmin) return <NotTeam />;
  if (r.loading && !r.data) return <><TeamTabs on="money" /><Loading /></>;
  if (r.error) return <><TeamTabs on="money" /><Problem error={r.error} retry={r.reload} /></>;
  const m = data ?? r.data!;
  const run = async (f: () => Promise<AdminMoney>) => { setBusy(true); setErr(''); try { setData(await f()); } catch (x) { setErr(say(x)); } setBusy(false); };
  const sum = (prefix: string) => Object.entries(m.balances).filter(([k]) => k.startsWith(prefix)).reduce((a, [, v]) => a + v, 0);
  const held = m.payouts.filter((x) => x.status === 'on_hold');
  return (
    <div class="results">
      <TeamTabs on="money" />
      <div class="results-head"><h1>{t('Money')}</h1><button class="btn ghost sm" onClick={() => { setData(null); r.reload(); }}>{t('Refresh')}</button></div>
      {!m.livemode && <div class="test-money" role="note"><b>{t('Test mode')}</b> · {t('{provider} processor', { provider: m.provider })} · {t('no real money moves')}</div>}
      {err && <p class="problem">{err}</p>}
      <div class="money-totals">
        <div><span class="muted sm">{t('Ledger vs processor')}</span><b>{m.reconcile.matches ? t('Match') : t('Do not match')}</b><Badge tone={m.reconcile.matches ? 'good' : 'warn'}>{exact(m.reconcile.ledgerCents)} / {exact(m.reconcile.processorCents)}</Badge></div>
        <div><span class="muted sm">{t('Owed to talent')}</span><b>{exact(0 - sum('payable:talent:'))}</b></div>
        <div><span class="muted sm">{t('Our revenue')}</span><b>{exact(0 - sum('revenue:'))}</b></div>
        <div><span class="muted sm">{t('Our costs')}</span><b>{exact(sum('expense:'))}</b></div>
      </div>
      {!m.livemode && <section class="card">
        <b>{t('Test clock')}</b> <span class="muted sm">{new Date(m.clock).toLocaleString(LOCALE)}{m.clockAheadHours ? ` (${t('{n} h ahead', { n: m.clockAheadHours })})` : ''}</span>
        <p class="muted sm">{t('Move time forward to see payouts go out after the 72 h window, chargebacks arrive 3 days after a disputed test card, and plans renew. It moves for everyone testing.')}</p>
        <div class="row">{([[24, t('+1 day')], [72, t('+3 days')], [24 * 7, t('+1 week')], [24 * 31, t('+1 month')]] as const).map(([h, l]) => <button class="btn ghost sm" disabled={busy} onClick={() => run(() => act.clock(h))}>{l}</button>)}</div>
      </section>}
      {!m.livemode && <ResetDemo />}
      <section><h2>{t('On hold')}</h2>
        {held.length ? <div class="list">{held.map((x) => {
          const lost = m.disputes.some((d) => d.bookingId === x.bookingId && d.status === 'lost');
          const open = m.disputes.some((d) => d.bookingId === x.bookingId && d.status === 'open');
          return (
            <div class="pay-row">
              <div><b>{x.talentName}</b> <span class="muted">· {exact(x.amountCents)} · {x.holdReason === 'dispute' ? t('chargeback') : t('client reported a problem')}</span></div>
              <div class="row">
                <button class="btn sm" disabled={busy || open} onClick={() => run(() => act.payoutAction(x.bookingId, 'release'))}>{t('Pay the talent')}</button>
                {x.holdReason === 'problem' && <button class="btn ghost sm" disabled={busy} onClick={() => run(() => act.payoutAction(x.bookingId, 'refund'))}>{t('Refund the client in full')}</button>}
                {x.holdReason === 'problem' && <PartRefund bookingId={x.bookingId} busy={busy} run={run} />}
                {lost && <button class="btn ghost sm" disabled={busy} onClick={() => run(() => act.payoutAction(x.bookingId, 'keep'))}>{t("Keep the talent's share to cover it")}</button>}
              </div>
            </div>
          );
        })}</div> : <p class="muted">{t('Nothing on hold.')}</p>}
      </section>
      <section><h2>{t('Late-cancel fees')}</h2>
        <p class="muted sm">{t('Talent who cancelled a paid gig within {days} days of the date owe {fee}, taken from their next payout. Waive it if something serious happened.', { days: TALENT_LATE_CANCEL_DAYS, fee: exact(TALENT_LATE_CANCEL_FEE_CENTS) })}</p>
        {(m.lateFees ?? []).length ? <div class="list">{m.lateFees.map((f) => (
          <div class="pay-row">
            <div><b>{f.talentName}</b> <span class="muted">· {exact(f.cents)} · {t('the booking for {date}', { date: date(f.eventDate) })} · <a href={href(`/bookings/${f.bookingId}`)}>{t('See it')}</a></span></div>
            <button class="btn ghost sm" disabled={busy} onClick={() => run(() => act.waiveLateFee(f.bookingId))}>{t('Waive')}</button>
          </div>
        ))}</div> : <p class="muted">{t('No one owes a fee.')}</p>}
      </section>
      <section><h2>{t('Chargebacks')}</h2>
        {m.disputes.length ? <div class="list">{m.disputes.map((d) => (
          <div class="pay-row">
            <div><b>{d.payerName}</b> <span class="muted">· {exact(d.amountCents)} · {d.reason.replace(/_/g, ' ')} · {date(d.openedAt)}</span></div>
            <div class="row">{d.status === 'open'
              ? <><span class="muted sm">{t('The bank decides (test: pick):')}</span><button class="btn sm" disabled={busy} onClick={() => run(() => act.decideDispute(d.id, 'won'))}>{t('We won')}</button><button class="btn ghost sm" disabled={busy} onClick={() => run(() => act.decideDispute(d.id, 'lost'))}>{t('We lost')}</button></>
              : <Badge tone={d.status === 'won' ? 'good' : 'warn'}>{d.status === 'won' ? t('Won') : t('Lost')}</Badge>}</div>
          </div>
        ))}</div> : <p class="muted">{t('None.')}</p>}
      </section>
      <section><h2>{t('Payouts')}</h2>
        {m.payouts.length ? <div class="list">{m.payouts.slice(0, 40).map((x) => (
          <div class="pay-row"><div><b>{x.talentName}</b> <span class="muted">· {exact(x.amountCents)}{x.releaseAt && x.status === 'scheduled' ? ` · ${t('pays {when}', { when: new Date(x.releaseAt).toLocaleString(LOCALE) })}` : ''}</span></div><Badge tone={PAYOUT_STATUS[x.status][1]}>{PAYOUT_STATUS[x.status][0]}</Badge></div>
        ))}</div> : <p class="muted">{t('None yet.')}</p>}
      </section>
      <section><h2>{t('Payments')}</h2>
        {m.payments.length ? <div class="list">{m.payments.slice(0, 40).map((p) => (
          <div class="pay-row"><div><b>{p.description}</b> <span class="muted">· {p.payerName}{p.card ? ` · ···· ${p.card.last4}` : ''}{p.failure ? ` · ${p.failure}` : ''}</span></div><div class="booking-right"><b>{exact(p.amountCents)}</b>{p.refundedCents > 0 && <span class="muted sm">{t('{amount} back', { amount: exact(p.refundedCents) })}</span>}<Badge tone={p.status === 'paid' ? 'good' : p.status === 'failed' ? 'warn' : 'plain'}>{PAYMENT_STATUS[p.status] ?? p.status.replace(/_/g, ' ')}</Badge></div></div>
        ))}</div> : <p class="muted">{t('None yet.')}</p>}
      </section>
      <section><h2>{t('Ledger')}</h2>
        <table class="ledger"><thead><tr><th>{t('Account')}</th><th class="num">{t('Balance')}</th></tr></thead><tbody>
          {ACCOUNT_NAMES.map(([k, l]) => { const v = k.endsWith(':') ? sum(k) : m.balances[k] ?? 0; return v ? <tr><td>{l}</td><td class="num">{exact(Math.abs(v))}</td></tr> : null; })}
        </tbody></table>
        <details><summary>{tn(m.entries.length, 'Last {n} entry', 'Last {n} entries')}</summary>
          <table class="ledger"><tbody>{m.entries.map((e) => (
            <tr><td class="sm">{new Date(e.at).toLocaleString(LOCALE)}<br /><b>{e.memo}</b></td><td class="sm mono">{e.lines.map((l) => <div>{l.amountCents > 0 ? t('Dr') : t('Cr')} {l.account} {exact(Math.abs(l.amountCents))}</div>)}</td></tr>
          ))}</tbody></table>
        </details>
      </section>
    </div>
  );
}

/** Start the demo over: fresh fictional people, bookings and test money for everyone testing. Feedback is kept. */
function ResetDemo() {
  const s = useSession();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <section class="card">
      <b>{t('Start the demo over')}</b>
      <p class="muted sm">{t('Everything testers did goes away for everyone: their bookings, messages, sign-ups and test payments. The fictional people come back as new, and the test clock returns to now. Tester feedback is kept.')}</p>
      {err && <p class="problem">{err}</p>}
      {!sure
        ? <button class="btn ghost sm" onClick={() => setSure(true)}>{t('Start over…')}</button>
        : <div class="row"><button class="btn sm danger" disabled={busy} onClick={async () => {
            setBusy(true); setErr('');
            try { await act.resetDemo(); await s.refresh(); location.reload(); } catch (x) { setErr(say(x)); setBusy(false); }
          }}>{busy ? t('Starting over…') : t('Yes, start the demo over')}</button><button class="btn ghost sm" onClick={() => setSure(false)}>{t('Keep it')}</button></div>}
    </section>
  );
}

const ACTION: Record<string, string> = {
  'POST /api/admin/reports/:id': t('Settle a report'), 'POST /api/admin/profiles/:handle/unhide': t('Show a hidden profile again'),
  'POST /api/admin/categories': t('Add a category'), 'PATCH /api/admin/categories/:id': t('Change a category'),
  'POST /api/admin/verifications/:handle': t('Decide a verification'), 'POST /api/admin/money/clock': t('Move the test money clock'),
  'POST /api/admin/money/payouts/:bookingId': t('Act on a held payout'), 'POST /api/admin/money/disputes/:id': t('Decide a chargeback'),
  'POST /api/admin/invites': t('Make an invite link'), 'PATCH /api/admin/feedback/:id': t('Update a feedback note'),
  'POST /api/admin/demo/reset': t('Reset the demo data'),
};
/** Every change the team made, newest first. The database refuses edits and deletes to this log. */
export function TeamLogScreen() {
  const s = useSession();
  const r = useLoad(() => get.audit(), [s.me.account?.id]);
  if (!s.me.account?.isAdmin) return <NotTeam />;
  return (
    <div class="results">
      <TeamTabs on="log" />
      <div class="results-head"><h1>{t('Team log')}</h1><button class="btn ghost sm" onClick={() => r.reload()}>{t('Refresh')}</button></div>
      <p class="muted">{t('Every change made from a team screen: who, what, when, and whether it worked. Nobody can edit or delete these lines.')}</p>
      {r.error ? <Problem error={r.error} /> : !r.data ? <Loading /> : r.data.length === 0 ? <Empty title={t('No team changes yet')} /> : (
        <div class="table-scroll" tabIndex={0} role="region" aria-label={t('Team changes')}>
          <table class="table">
            <thead><tr><th>{t('When')}</th><th>{t('Who')}</th><th>{t('Action')}</th><th>{t('Result')}</th></tr></thead>
            <tbody>{r.data.map((x) => (
              <tr><td>{new Date(x.at).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td>{x.who}</td><td>{ACTION[x.action] ?? x.action} <span class="muted sm">{x.target.replace('/api/admin/', '')}</span></td>
                <td>{x.status < 400 ? <Badge tone="good">{t('Done')}</Badge> : <Badge tone="warn">{t('Refused ({status})', { status: x.status })}</Badge>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
