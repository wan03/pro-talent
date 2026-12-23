// Bookings (both sides), messages, and the booking steps: request → quote → accept → confirm → done → review.
import { LOCALE } from './i18n.tsx';
import { moment, useWhere } from './feedback.tsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { REFUND_FEE_ON_CLIENT_CANCEL, cancelPolicy, cancelTermsText, type Booking, type BookingStatus } from '@tt/contract/core';
import { act, get, say, type Msg } from './api.ts';
import { go, href, useRoute, useSession } from './app.tsx';
import { PriceLines } from './book.tsx';
import { Avatar, Badge, Empty, Loading, Problem, date, money, useLoad } from './parts.tsx';
import { PAYOUT_STATUS, PayDialog } from './pay.tsx';
import { LessonProgressBox } from './lessons.tsx';
import { BlockButton, ReportDialog } from './report.tsx';
import type { CancelPreview } from './api.ts';

/** Today: 3:40 PM · this year: Nov 12 · older: 11/12/25 */
const shortWhen = (at: string) => { const d = new Date(at); const now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' }) : d.getFullYear() === now.getFullYear() ? d.toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' }) : d.toLocaleDateString(LOCALE); };
/** 20:00 → 8:00 PM */
const clock = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h! + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`; };

const STATUS: Record<BookingStatus, [string, 'plain' | 'good' | 'accent' | 'warn']> = {
  requested: ['Waiting for them', 'accent'], quoted: ['Quote received', 'accent'], accepted: ['Accepted, pay to lock it', 'accent'],
  confirmed: ['Paid and confirmed', 'good'], completed: ['Done', 'plain'], declined: ['Declined', 'warn'], cancelled: ['Cancelled', 'plain'], expired: ['Expired', 'plain'],
};
const PROVIDER_STATUS: Partial<Record<BookingStatus, string>> = { requested: 'New request', quoted: 'Waiting on their answer', accepted: 'Waiting for them to pay' };

function NeedSignIn() {
  return <div class="narrow"><h1>Sign in</h1><p class="muted">Your bookings and messages are here once you sign in.</p><a class="btn" href="#/signin">Sign in</a></div>;
}

export function BookingsScreen() {
  const s = useSession();
  const list = useLoad(get.bookings, [s.me.account?.id]);
  if (!s.me.account) return <NeedSignIn />;
  if (list.loading) return <Loading />;
  if (list.error) return <Problem error={list.error} retry={list.reload} />;
  const mine = new Set(s.me.account.profiles.map((p) => p.id));
  const offering = list.data!.filter((b) => mine.has(b.providerProfileId));
  const hiring = list.data!.filter((b) => !mine.has(b.providerProfileId));
  return (
    <div>
      <h1>Bookings</h1>
      {s.me.account.profiles.length > 0 && (
        <section><h2>For your profiles</h2>
          {offering.length ? <div class="list">{offering.map((b) => <BookingRow b={b} side="provider" />)}</div> : <Empty title="No requests yet">Share your profile link to get your first one.</Empty>}
        </section>
      )}
      <section><h2>You hired</h2>
        {hiring.length ? <div class="list">{hiring.map((b) => <BookingRow b={b} side="requester" />)}</div> : <Empty title="Nothing booked yet"><a href="#/search">Find talent</a></Empty>}
      </section>
    </div>
  );
}

function BookingRow({ b, side }: { b: Booking; side: 'provider' | 'requester' }) {
  const [label, tone] = STATUS[b.status];
  return (
    <a class="booking-row" href={href(`/bookings/${b.id}`)}>
      <div><b>{side === 'provider' ? b.requesterName : b.providerName}</b> <span class="muted">· {b.packageName ?? 'Quote'} · {b.serviceTitle}</span></div>
      <div class="muted sm">{date(b.eventDate)}{b.startTime ? ` · ${clock(b.startTime)}` : ''}</div>
      <div class="booking-right">{b.price && <b>{money(side === 'provider' ? b.price.providerCents : b.price.totalCents)}</b>}<Badge tone={tone}>{(side === 'provider' && PROVIDER_STATUS[b.status]) || label}</Badge></div>
    </a>
  );
}

export function BookingDetail({ id }: { id: string }) {
  const s = useSession();
  const { query } = useRoute();
  const bk = useLoad(() => get.booking(id), [id, s.me.account?.id]);
  const [err, setErr] = useState('');
  const [quote, setQuote] = useState('');
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [markBusy, setMarkBusy] = useState(true);
  // A class seat arrives here with ?pay=1: the pay window opens straight away.
  const [paying, setPaying] = useState(query.get('pay') === '1');
  const [paid, setPaid] = useState(false);
  const [cancelling, setCancelling] = useState<null | CancelPreview>(null);
  const [problem, setProblem] = useState<null | string>(null);
  const d = bk.data;
  useWhere(d ? {
    screen: 'booking',
    label: ['Booking page', d.role === 'provider' ? d.requesterName : d.providerName, d.packageName ?? d.serviceTitle, STATUS[d.status][0],
      d.lessons ? `${d.lessons.done} of ${d.lessons.total} lessons done` : '', d.role === 'provider' ? 'viewing as the talent' : `viewing as the ${d.kind === 'lesson' ? 'student' : 'client'}`].filter(Boolean).join(' · '),
    ids: { bookingId: d.id, ...(d.classId ? { classId: d.classId } : {}), profileHandle: d.providerHandle },
    state: { status: d.status, role: d.role, kind: d.kind ?? 'gig', date: d.eventDate, paying, cancelling: !!cancelling, reportingProblem: problem !== null,
      payment: d.money?.payment?.status ?? null, lessonsDone: d.lessons?.done ?? null, lessonsTotal: d.lessons?.total ?? null },
  } : null);
  if (!s.me.account) return <NeedSignIn />;
  if (bk.loading && !bk.data) return <Loading />;
  if (bk.error) return <Problem error={bk.error} retry={bk.reload} />;
  const b = bk.data!;
  const prov = b.role === 'provider';
  const step = async (name: string, json?: unknown) => {
    setBusy(true); setErr('');
    try { await act.step(b.id, name, json); bk.reload(); } catch (e) { setErr(say(e)); }
    setBusy(false);
  };
  const [label, tone] = STATUS[b.status];
  const venue = b.venueId ? s.ref.venues.find((v) => v.id === b.venueId)?.name : null;
  const L = b.lessons;
  const doneLabel = L ? (L.total > 1 ? `Lesson ${L.done + 1} of ${L.total} done` : 'Mark the lesson done') : 'Mark as done';
  return (
    <div class="booking">
      <a class="back" href="#/bookings">← Bookings</a>
      {query.get('sent') && b.status === 'requested' && <div class="good-note">Sent. {b.providerName} gets your request now. You'll see their answer here and in Messages.</div>}
      <div class="booking-head">
        <h1>{prov ? b.requesterName : <a href={href(`/p/${b.providerHandle}`)}>{b.providerName}</a>}</h1>
        <Badge tone={tone}>{(prov && PROVIDER_STATUS[b.status]) || label}</Badge>
      </div>
      <div class="booking-cols">
        <div>
          <ul class="facts">
            <li><b>{b.packageName ?? 'Custom quote'}</b> · {b.serviceTitle}</li>
            {/* Once lessons have started, the progress box below shows what's next. */}
            {!(L && L.done > 0) && <li>{L && L.total > 1 ? 'First lesson ' : ''}{date(b.eventDate)}{b.startTime ? ` at ${clock(b.startTime)}` : ''}{b.hours ? ` · ${b.hours} hours` : ''}</li>}
            <li>{venue ?? b.address ?? (L ? 'Where: agree in the messages' : 'Place to be shared')}</li>
          </ul>
          <Steps status={b.status} lessons={!!L && L.total > 1} />
          {L && b.status !== 'requested' && b.status !== 'declined' && <LessonProgressBox b={b} onChange={bk.reload} />}
          <div class="actions">
            {prov && b.status === 'requested' && b.requestKind === 'package' && <button class="btn" disabled={busy} onClick={() => step('accept')}>Accept</button>}
            {prov && b.status === 'requested' && b.requestKind === 'quote' && (
              <form class="row" onSubmit={(e) => { e.preventDefault(); step('quote', { amountCents: Math.round(Number(quote) * 100) }); }}>
                <span class="muted">$</span><input class="input sm" inputMode="decimal" required value={quote} onInput={(e) => setQuote(e.currentTarget.value.replace(/[^\d.]/g, ''))} placeholder="Your price" />
                <button class="btn" disabled={busy}>Send quote</button>
              </form>
            )}
            {prov && ['requested', 'quoted'].includes(b.status) && !declining && <button class="btn ghost" disabled={busy} onClick={() => setDeclining(true)}>Decline</button>}
            {prov && b.status === 'confirmed' && !b.classId && <button class="btn" disabled={busy} onClick={async () => { await step('complete'); moment(L ? 'lesson-done' : 'job-done', L ? 'Marking a lesson done' : 'Marking the job done'); }}>{doneLabel}</button>}
            {prov && b.status === 'confirmed' && b.classId && <a class="btn ghost" href={href(`/edit/${b.providerHandle}`, { tab: 'services' })}>Your class dates</a>}
            {!prov && b.status === 'quoted' && <button class="btn" disabled={busy} onClick={() => step('accept-quote')}>Accept quote</button>}
            {!prov && b.status === 'accepted' && b.price && <button class="btn" disabled={busy} onClick={() => setPaying(true)}>Pay {money(b.price.totalCents, { exact: true })}</button>}
            {!prov && ['requested', 'quoted', 'accepted'].includes(b.status) && <button class="btn ghost" disabled={busy} onClick={() => step('cancel')}>Cancel</button>}
            {b.status === 'confirmed' && !cancelling && <button class="btn ghost" disabled={busy} onClick={async () => { setErr(''); try { setCancelling(await get.cancelPreview(b.id)); } catch (e) { setErr(say(e)); } }}>Cancel booking</button>}
            {!prov && b.money?.canReportProblem && problem === null && <button class="btn ghost" onClick={() => setProblem('')}>Report a problem</button>}
          </div>
          {paid && b.status === 'confirmed' && <div class="good-note">{b.classId
            ? <>Paid. Your seat is held for {date(b.eventDate)}. We hold the money until the class is done.</>
            : L && L.total > 1
              ? <>Paid for {L.total} lessons. {b.providerName} is paid for each one after it's done.</>
              : <>Paid. {b.providerName} is booked for {date(b.eventDate)}. We hold the money until the job is done.</>}</div>}
          {paying && b.price && !prov && b.status === 'accepted' && (
            <PayDialog title="Pay and confirm" label={`${b.packageName ?? 'Quote'} · ${b.providerName}, ${date(b.eventDate)}`} amountCents={b.price.totalCents}
              pay={(card) => act.pay(b.id, card, true)} onClose={() => setPaying(false)}
              agree={<>I agree to the <a href={href('/legal/cancellation')} target="_blank" rel="noopener">cancellation terms</a>{b.cancelTerms ? ` (${cancelPolicy(b.cancelTerms.code).name})` : ''}.</>}
              onPaid={() => { setPaying(false); setPaid(true); bk.reload(); moment(b.classId ? 'seat-paid' : 'paid', b.classId ? 'Paying for a class seat' : 'Paying for a booking'); }}>
              <p class="muted sm">We hold your payment until the job is done. {b.providerName} is paid after that, unless you report a problem.</p>
              {b.cancelTerms && <p class="muted sm"><b>{cancelPolicy(b.cancelTerms.code).name} cancellation.</b> {cancelTermsText(b.cancelTerms)}</p>}
            </PayDialog>
          )}
          {cancelling && b.status === 'confirmed' && (
            <div class="card decline-box">
              <b>Cancel this booking?</b>
              {!cancelling.paid
                ? <p class="sm">Nothing was paid, so nothing is refunded.</p>
                : cancelling.lessons
                  ? <p class="sm">{prov ? 'The student' : 'You'} get{prov ? 's' : ''} <b>{money(cancelling.refundCents, { exact: true })}</b> back for the {cancelling.lessons.total - cancelling.lessons.done - (cancelling.lateLesson ? 1 : 0)} {cancelling.lessons.total - cancelling.lessons.done - (cancelling.lateLesson ? 1 : 0) === 1 ? 'lesson' : 'lessons'} not given.
                      {cancelling.talentKeepsCents > 0 ? ` ${prov ? 'You keep' : `${b.providerName} keeps`} ${money(cancelling.talentKeepsCents, { exact: true })} for ${cancelling.lateLesson ? `lessons already given and the next one, which is less than ${24} hours away` : 'the lessons already given'}.` : ''}</p>
                  : <p class="sm">{prov ? 'The client' : 'You'} get{prov ? 's' : ''} <b>{money(cancelling.refundCents, { exact: true })}</b> back.{cancelling.talentKeepsCents > 0 ? ` ${prov ? 'You keep' : `${b.providerName} keeps`} ${money(cancelling.talentKeepsCents, { exact: true })} because it's within ${b.cancelTerms?.fullRefundDays ?? 7} days of the date.` : ''}{!prov && !REFUND_FEE_ON_CLIENT_CANCEL && b.price && b.price.platformFeeCents > 0 && cancelling.refundCents < b.price.totalCents ? ' The service fee is not refunded.' : ''}</p>}
              {prov && !b.classId && <p class="muted sm">A pro cancelling a paid booking is counted on their profile for a year.</p>}
              <div class="row"><button class="btn" disabled={busy} onClick={async () => { await step('cancel'); setCancelling(null); moment('cancelled', 'Cancelling a booking'); }}>Cancel booking</button><button class="btn ghost" onClick={() => setCancelling(null)}>Keep it</button></div>
            </div>
          )}
          {b.status === 'confirmed' && !L && !b.classId && b.price && <CancelRequestBox b={b} prov={prov} busy={busy} step={step} />}
          {problem !== null && b.money?.canReportProblem && (
            <form class="card decline-box" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await act.problem(b.id, problem); setProblem(null); bk.reload(); } catch (x) { setErr(say(x)); } setBusy(false); }}>
              <b>What went wrong?</b>
              <textarea class="input" rows={3} required value={problem} onInput={(e) => setProblem(e.currentTarget.value)} placeholder="What happened, and what would make it right." />
              <span class="muted sm">{b.providerName}'s pay waits while the team looks at it. They'll see your note in the messages.</span>
              <div class="row"><button class="btn" disabled={busy}>Send to the team</button><button type="button" class="btn ghost" onClick={() => setProblem(null)}>Never mind</button></div>
            </form>
          )}
          {declining && ['requested', 'quoted'].includes(b.status) && (
            <div class="card decline-box">
              <b>Decline this request?</b>
              <label class="check sm"><input type="checkbox" checked={markBusy} onChange={(e) => setMarkBusy(e.currentTarget.checked)} /> I'm not free on {date(b.eventDate)}: block that day for other requests too</label>
              <div class="row"><button class="btn" disabled={busy} onClick={async () => { await step('decline', { markBusy }); setDeclining(false); }}>Decline</button><button class="btn ghost" onClick={() => setDeclining(false)}>Keep it</button></div>
              <span class="muted sm">Tip: a quick message saying why helps them find someone else.</span>
            </div>
          )}
          {err && <p class="problem">{err}</p>}
          {!prov && b.status === 'completed' && <ReviewForm id={b.id} name={b.providerName} />}
          <h2>Messages</h2>
          <ThreadView id={b.threadId} />
        </div>
        <aside>
          <div class="price-card">
            <b>{prov ? 'You get' : 'Price'}</b>
            {b.price
              ? prov
                ? <><div class="big-money">{money(b.price.providerCents, { exact: true })}</div><p class="muted sm">They pay {money(b.price.totalCents, { exact: true })}, which includes the service fee. Your share is never reduced by it.</p></>
                : <PriceLines price={b.price} />
              : <p class="muted">No price yet: {prov ? 'send a quote' : 'waiting for their quote'}.</p>}
            {b.money && <MoneyState b={b} prov={prov} />}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Where the money is, for this booking, in words. */
function MoneyState({ b, prov }: { b: Booking; prov: boolean }) {
  const { payment: p, payout: po } = b.money!;
  const at = (iso: string) => new Date(iso).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const parts = b.money!.payouts ?? [];
  // A pack paid lesson by lesson: one line per part.
  if (parts.length > 1 || parts.some((x) => x.label)) {
    const paidOut = parts.filter((x) => x.status === 'paid').reduce((a, x) => a + x.amountCents - x.reversedCents, 0);
    return (
      <div class="money-state">
        {p && p.status !== 'failed' && <div class="sm">{prov ? 'Student paid' : 'You paid'} <b>{money(p.amountCents, { exact: true })}</b>{p.card ? ` with ${p.card.brand} ···· ${p.card.last4}` : ''}{p.refundedCents > 0 ? `, ${money(p.refundedCents, { exact: true })} refunded` : ''}.</div>}
        <div class="sm">{prov ? 'Paid to you so far' : `Paid to ${b.providerName} so far`}: <b>{money(paidOut, { exact: true })}</b></div>
        <ul class="payout-parts">{parts.filter((x) => x.status !== 'cancelled').map((x) => (
          <li><span>{x.label ?? (x.status === 'waiting_for_job' ? 'Lessons to come' : 'The rest')}</span><span>{money(x.amountCents, { exact: true })}</span>
            <Badge tone={PAYOUT_STATUS[x.status][1]}>{x.status === 'waiting_for_job' ? 'Held until each lesson' : PAYOUT_STATUS[x.status][0]}</Badge>
            {x.status === 'scheduled' && x.releaseAt && <span class="muted sm">{at(x.releaseAt)}</span>}</li>
        ))}</ul>
        {prov && <a class="sm" href={href(`/edit/${b.providerHandle}`, { tab: 'payouts' })}>Your payouts</a>}
      </div>
    );
  }
  return (
    <div class="money-state">
      {p && p.status !== 'failed' && <div class="sm">{prov ? 'Client paid' : 'You paid'} <b>{money(p.amountCents, { exact: true })}</b>{p.card ? ` with ${p.card.brand} ···· ${p.card.last4}` : ''}{p.refundedCents > 0 ? `, ${money(p.refundedCents, { exact: true })} refunded` : ''}.</div>}
      {po && <div class="sm">
        <Badge tone={PAYOUT_STATUS[po.status][1]}>{PAYOUT_STATUS[po.status][0]}</Badge>{' '}
        {po.status === 'waiting_for_job' && (prov ? `You get ${money(po.amountCents, { exact: true })} after you mark it done.` : `${b.providerName} is paid after the job.`)}
        {po.status === 'scheduled' && po.releaseAt && (prov ? `${money(po.amountCents, { exact: true })} pays out ${at(po.releaseAt)}.` : `${b.providerName} is paid ${at(po.releaseAt)} unless you report a problem.`)}
        {po.status === 'on_hold' && (po.holdReason === 'dispute' ? 'The card’s bank reversed the payment; the team is answering it.' : 'A problem was reported; the team is looking at it.')}
        {po.status === 'paid' && po.paidAt && `${prov ? 'Paid to you' : `Paid to ${b.providerName}`} ${at(po.paidAt)}.`}
      </div>}
      {prov && po && po.status !== 'paid' && po.status !== 'cancelled' && <a class="sm" href={href(`/edit/${b.providerHandle}`, { tab: 'payouts' })}>Your payouts</a>}
    </div>
  );
}

const FLOW: BookingStatus[] = ['requested', 'accepted', 'confirmed', 'completed'];
function Steps({ status, lessons }: { status: BookingStatus; lessons?: boolean }) {
  const at = status === 'quoted' ? 0.5 : FLOW.indexOf(status);
  if (at < 0) return null;
  const names = ['Requested', 'Accepted', lessons ? 'Paid, lessons going' : 'Paid', lessons ? 'All done' : 'Done'];
  return <ol class="steps">{names.map((n, i) => <li class={i <= at ? 'on' : ''}>{n}</li>)}</ol>;
}

function ReviewForm({ id, name }: { id: string; name: string }) {
  const [stars, setStars] = useState(5);
  const [body, setBody] = useState('');
  const [state, setState] = useState<'open' | 'done'>('open');
  const [err, setErr] = useState('');
  if (state === 'done') return <div class="good-note">Thanks. Your review is on {name}'s profile, marked as a verified booking.</div>;
  return (
    <form class="review-form" onSubmit={async (e) => { e.preventDefault(); try { await act.review(id, stars, body); setState('done'); moment('reviewed', 'Leaving a review'); } catch (x) { setErr(say(x)); } }}>
      <b>How was {name}?</b>
      <div class="star-pick">{[1, 2, 3, 4, 5].map((n) => <button type="button" class={n <= stars ? 'on' : ''} onClick={() => setStars(n)} aria-label={`${n} stars`}>★</button>)}</div>
      <textarea class="input" rows={3} required value={body} onInput={(e) => setBody(e.currentTarget.value)} placeholder="What went well, what to know before booking." />
      {err && <p class="problem sm">{err}</p>}
      <button class="btn sm">Post review</button>
    </form>
  );
}

// ---------- messages ----------
export function InboxScreen({ id }: { id?: string }) {
  const s = useSession();
  const threads = useLoad(get.threads, [s.me.account?.id]);
  if (!s.me.account) return <NeedSignIn />;
  if (threads.loading && !threads.data) return <Loading />;
  if (threads.error) return <Problem error={threads.error} />;
  const list = [...threads.data!].sort((a, b) => (b.last?.at ?? '').localeCompare(a.last?.at ?? ''));
  const cur = id ? list.find((t) => t.id === id) : undefined;
  const mine = new Set(s.me.account.profiles.map((p) => p.id));
  return (
    <div class={`inbox ${id ? 'has-open' : ''}`}>
      <div class="inbox-list">
        <h1>Messages</h1>
        {list.length === 0 && <Empty title="No messages yet">Message someone from their profile.</Empty>}
        {list.map((t) => (
          <a class={`thread-row ${t.id === id ? 'on' : ''}`} href={href(`/inbox/${t.id}`)}>
            {mine.has(t.profileId) ? <Avatar name={t.other.name} url={t.other.avatarUrl} size={40} /> : <Avatar name={t.profile.name} url={t.profile.avatarUrl} size={40} />}
            <div class="thread-text">
              <div class="thread-top"><b>{mine.has(t.profileId) ? t.other.name : t.profile.name}</b>{t.last && <span class="muted sm">{shortWhen(t.last.at)}</span>}</div>
              {mine.has(t.profileId) && s.me.account!.profiles.length > 1 && <div class="muted sm">to {t.profile.name}</div>}
              <div class="muted sm clip">{t.last ? `${t.last.authorAccountId === s.me.account!.id ? 'You: ' : ''}${t.last.hidden ? 'Removed by the team' : t.last.body}` : 'Say hello'}</div>
            </div>
          </a>
        ))}
      </div>
      <div class="inbox-open">
        {cur
          ? <>
              <div class="thread-head">
                <a class="back only-narrow" href="#/inbox">←</a>
                {mine.has(cur.profileId)
                  ? (cur.other.handle ? <a href={href(`/p/${cur.other.handle}`)}><b>{cur.other.name}</b></a> : <b>{cur.other.name}</b>)
                  : <a href={href(`/p/${cur.profile.handle}`)}><b>{cur.profile.name}</b></a>}
                {cur.bookingId && <a class="btn ghost sm" href={href(`/bookings/${cur.bookingId}`)}>See booking</a>}
                <span class="thread-tools"><BlockButton threadId={cur.id} name={cur.other.name} blockId={cur.blockId} onChange={threads.reload} /></span>
              </div>
              <ThreadView id={cur.id} onSent={threads.reload} canSend={cur.canSend} youBlocked={!!cur.blockId} />
            </>
          : id ? <Loading /> : <Empty title="Pick a conversation" />}
      </div>
    </div>
  );
}

export function ThreadView({ id, onSent, canSend = true, youBlocked = false }: { id: string; onSent?: () => void; canSend?: boolean; youBlocked?: boolean }) {
  const s = useSession();
  const msgs = useLoad(() => get.messages(id), [id]);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [reporting, setReporting] = useState<string | null>(null);
  const [extra, setExtra] = useState<Msg[]>([]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => setExtra([]), [id, msgs.data]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [msgs.data, extra]);
  const all = [...(msgs.data ?? []), ...extra];
  return (
    <div class="thread">
      {/* Scrolls on its own: focusable so keyboard users can scroll it too. */}
      <div class="msgs" tabIndex={0} role="log" aria-label="Messages">
        {msgs.loading && !msgs.data && <Loading />}
        {all.map((m) => {
          if (m.kind === 'system') return <div class="msg sys">{m.body}</div>;
          const mine = m.authorAccountId === s.me.account?.id;
          const when = new Date(m.at).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          if (m.hidden) return <div class={`msg removed ${mine ? 'me' : ''}`}>Removed by the team<span class="at">{when}</span></div>;
          return (
            <div class={`msg ${mine ? 'me' : ''}`} data-private>{m.body}
              <span class="at">{when}{!mine && <> · <button type="button" class="link report-btn" onClick={() => setReporting(m.id)}>Report</button></>}</span>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {reporting && <ReportDialog kind="message" id={reporting} title="Report this message" onClose={() => setReporting(null)} />}
      {!canSend
        ? <p class="composer-off muted sm">{youBlocked ? 'You blocked this person. Unblock them to write again.' : "You can't message this person."}</p>
        : <form class="composer" onSubmit={async (e) => {
            e.preventDefault(); if (!text.trim()) return; setErr('');
            try { const m = await act.send(id, text.trim()); setExtra((x) => [...x, m]); setText(''); onSent?.(); } catch (x) { setErr(say(x)); }
          }}>
            <input class="input" value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder="Write a message" aria-label="Message" />
            <button class="btn">Send</button>
            {err && <p class="problem sm" role="alert">{err}</p>}
          </form>}
    </div>
  );
}

export const openBooking = (id: string) => go(`/bookings/${id}`);

/** Paid gigs: ask to cancel on other terms, or answer the other side's request (48 hours; no answer counts as yes). */
function CancelRequestBox({ b, prov, busy, step }: { b: Booking & { role: string }; prov: boolean; busy: boolean; step: (name: string, json?: unknown) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const r = b.cancelRequest;
  const price = b.price!.providerCents;
  // From the event day on, a new request isn't offered (a problem report is); one already open can still be answered.
  if (!r && b.eventDate <= new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })) return null;
  if (r) {
    const mine = (prov ? 'talent' : 'client') === r.by;
    const who = r.by === 'talent' ? (prov ? 'You' : b.providerName) : (prov ? b.requesterName : 'You');
    const by = new Date(r.answerBy);
    return (
      <div class="card cancel-request" role="region" aria-label="Request to cancel">
        <b>{who} asked to cancel</b>
        <p class="sm">{money(r.refundCents, { exact: true })} of {mine && !prov ? `${b.providerName}'s` : prov ? 'your' : 'the'} price back to {prov ? 'the client' : 'you'}{b.price!.tripCents > 0 ? ', and the trip fee' : ''}. “{r.reason}”</p>
        <p class="muted sm">{mine ? 'Waiting for an answer' : 'Answer'} by {by.toLocaleString(LOCALE, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. No answer counts as yes.{r.by === 'talent' ? ' It counts as a cancellation by the pro.' : ''}</p>
        <div class="row">
          {mine
            ? <button class="btn ghost" disabled={busy} onClick={() => step('cancel-request/withdraw')}>Take it back</button>
            : <><button class="btn" disabled={busy} onClick={() => step('cancel-request/accept')}>Agree and cancel</button><button class="btn ghost" disabled={busy} onClick={() => step('cancel-request/decline')}>Say no</button></>}
        </div>
      </div>
    );
  }
  if (!open) return <p class="sm"><button type="button" class="link" onClick={() => setOpen(true)}>Ask to cancel on other terms</button></p>;
  return (
    <form class="card cancel-request" onSubmit={async (e) => { e.preventDefault(); await step('cancel-request', { refundCents: Math.round(Number(amount) * 100), reason }); setOpen(false); }}>
      <b>Ask to cancel on other terms</b>
      <p class="muted sm">Agree on how much of the {money(price, { exact: true })} price goes back. {prov ? 'The client' : b.providerName} has 48 hours to answer; no answer counts as yes.{prov ? ' It counts as a cancellation by you.' : ' The service fee is not refunded.'}</p>
      <label class="field"><span>Back to the client ($)</span>
        <input class="input sm" inputMode="decimal" required value={amount} onInput={(e) => setAmount(e.currentTarget.value.replace(/[^\d.]/g, ''))} /></label>
      <label class="field"><span>Why</span>
        <textarea class="input" rows={2} required maxLength={500} value={reason} onInput={(e) => setReason(e.currentTarget.value)} /></label>
      <div class="row"><button class="btn" disabled={busy}>Send request</button><button type="button" class="btn ghost" onClick={() => setOpen(false)}>Never mind</button></div>
    </form>
  );
}
