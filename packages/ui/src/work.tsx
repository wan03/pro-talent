// Bookings (both sides), messages, and the booking steps: request → quote → accept → confirm → done → review.
// i18n: done
import type { ComponentChildren } from 'preact';
import { LOCALE, lang, t, tData, tn } from './i18n.tsx';
import { moment, useWhere } from './feedback.tsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { REFUND_FEE_ON_CLIENT_CANCEL, TALENT_LATE_CANCEL_DAYS, cancelPolicy, cancelTermsText, type Booking, type BookingStatus } from '@tt/contract/core';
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

/** A translated sentence with one piece set in markup: withPart(t('You get {amount} back.'), 'amount', <b>$40</b>). */
const withPart = (s: string, key: string, part: ComponentChildren) => {
  const i = s.indexOf(`{${key}}`);
  return i < 0 ? s : <>{s.slice(0, i)}{part}{s.slice(i + key.length + 2)}</>;
};

const STATUS: Record<BookingStatus, [string, 'plain' | 'good' | 'accent' | 'warn']> = {
  requested: [t('Waiting for them'), 'accent'], quoted: [t('Quote received'), 'accent'], accepted: [t('Accepted, pay to lock it'), 'accent'],
  confirmed: [t('Paid and confirmed'), 'good'], completed: [t('Done'), 'plain'], declined: [t('Declined'), 'warn'], cancelled: [t('Cancelled'), 'plain'], expired: [t('Expired'), 'plain'],
};
const PROVIDER_STATUS: Partial<Record<BookingStatus, string>> = { requested: t('New request'), quoted: t('Waiting on their answer'), accepted: t('Waiting for them to pay') };

/** When an instant hold ends, in the reader's words: "6:40 PM" today, or with the day when it isn't today. */
const holdTime = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(LOCALE, { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`;
};

function NeedSignIn() {
  return <div class="narrow"><h1>{t('Sign in')}</h1><p class="muted">{t('Your bookings and messages are here once you sign in.')}</p><a class="btn" href="#/signin">{t('Sign in')}</a></div>;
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
      <h1>{t('Bookings')}</h1>
      {s.me.account.profiles.length > 0 && (
        <section><h2>{t('For your profiles')}</h2>
          {offering.length ? <div class="list">{offering.map((b) => <BookingRow b={b} side="provider" />)}</div> : <Empty title={t('No requests yet')}>{t('Share your profile link to get your first one.')}</Empty>}
        </section>
      )}
      <section><h2>{t('You hired')}</h2>
        {hiring.length ? <div class="list">{hiring.map((b) => <BookingRow b={b} side="requester" />)}</div> : <Empty title={t('Nothing booked yet')}><a href="#/search">{t('Find talent')}</a></Empty>}
      </section>
    </div>
  );
}

function BookingRow({ b, side }: { b: Booking; side: 'provider' | 'requester' }) {
  const [label, tone] = STATUS[b.status];
  return (
    <a class="booking-row" href={href(`/bookings/${b.id}`)}>
      <div><b>{side === 'provider' ? b.requesterName : b.providerName}</b> <span class="muted">· {b.packageName ?? t('Quote')} · {b.serviceTitle}</span></div>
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
    label: [t('Booking page'), d.role === 'provider' ? d.requesterName : d.providerName, d.packageName ?? d.serviceTitle, STATUS[d.status][0],
      d.lessons ? t('{done} of {total} lessons done', { done: d.lessons.done, total: d.lessons.total }) : '', d.role === 'provider' ? t('viewing as the talent') : d.kind === 'lesson' ? t('viewing as the student') : t('viewing as the client')].filter(Boolean).join(' · '),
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
  const doneLabel = L ? (L.total > 1 ? t('Lesson {n} of {total} done', { n: L.done + 1, total: L.total }) : t('Mark the lesson done')) : t('Mark as done');
  const lessonsBack = cancelling?.lessons ? cancelling.lessons.total - cancelling.lessons.done - (cancelling.lateLesson ? 1 : 0) : 0;
  return (
    <div class="booking">
      <a class="back" href="#/bookings">← {t('Bookings')}</a>
      {query.get('sent') && b.status === 'requested' && <div class="good-note">{t("Sent. {name} gets your request now. You'll see their answer here and in Messages.", { name: b.providerName })}</div>}
      <div class="booking-head">
        <h1>{prov ? b.requesterName : <a href={href(`/p/${b.providerHandle}`)}>{b.providerName}</a>}</h1>
        <Badge tone={tone}>{(prov && PROVIDER_STATUS[b.status]) || label}</Badge>
      </div>
      <div class="booking-cols">
        <div>
          <ul class="facts">
            <li><b>{b.packageName ?? t('Custom quote')}</b> · {b.serviceTitle}</li>
            {/* Once lessons have started, the progress box below shows what's next. */}
            {!(L && L.done > 0) && <li>{L && L.total > 1 ? `${t('First lesson')} ` : ''}{date(b.eventDate)}{b.startTime ? ` ${t('at {time}', { time: clock(b.startTime) })}` : ''}{b.hours ? ` · ${tn(b.hours, '{n} hour', '{n} hours')}` : ''}</li>}
            <li>{venue ?? b.address ?? (L ? t('Where: agree in the messages') : t('Place to be shared'))}</li>
          </ul>
          <Steps status={b.status} lessons={!!L && L.total > 1} />
          {prov && b.lateCancelFee && <p class="note sm">{b.lateCancelFee.waived
            ? t('The team waived the {fee} late-cancel fee.', { fee: money(b.lateCancelFee.cents, { exact: true }) })
            : t('Cancelled within {days} days of the date: a {fee} fee comes out of your next payout.', { days: TALENT_LATE_CANCEL_DAYS, fee: money(b.lateCancelFee.cents, { exact: true }) })}</p>}
          {b.instant && b.status === 'accepted' && b.payBy && <p class="note sm">{prov
            ? t("Booked with instant book. If they don't pay by {time}, the day is free again.", { time: holdTime(b.payBy) })
            : t('Booked with instant book. Pay by {time} to keep the day.', { time: holdTime(b.payBy) })}</p>}
          {L && b.status !== 'requested' && b.status !== 'declined' && <LessonProgressBox b={b} onChange={bk.reload} />}
          <div class="actions">
            {prov && b.status === 'requested' && b.requestKind === 'package' && <button class="btn" disabled={busy} onClick={() => step('accept')}>{t('Accept')}</button>}
            {prov && b.status === 'requested' && b.requestKind === 'quote' && (
              <form class="row" onSubmit={(e) => { e.preventDefault(); step('quote', { amountCents: Math.round(Number(quote) * 100) }); }}>
                <span class="muted">$</span><input class="input sm" inputMode="decimal" required value={quote} onInput={(e) => setQuote(e.currentTarget.value.replace(/[^\d.]/g, ''))} placeholder={t('Your price')} />
                <button class="btn" disabled={busy}>{t('Send quote')}</button>
              </form>
            )}
            {prov && ['requested', 'quoted'].includes(b.status) && !declining && <button class="btn ghost" disabled={busy} onClick={() => setDeclining(true)}>{t('Decline')}</button>}
            {prov && b.status === 'confirmed' && !b.classId && <button class="btn" disabled={busy} onClick={async () => { await step('complete'); moment(L ? 'lesson-done' : 'job-done', L ? t('Marking a lesson done') : t('Marking the job done')); }}>{doneLabel}</button>}
            {prov && b.status === 'confirmed' && b.classId && <a class="btn ghost" href={href(`/edit/${b.providerHandle}`, { tab: 'services' })}>{t('Your class dates')}</a>}
            {!prov && b.status === 'quoted' && <button class="btn" disabled={busy} onClick={() => step('accept-quote')}>{t('Accept quote')}</button>}
            {!prov && b.status === 'accepted' && b.price && <button class="btn" disabled={busy} onClick={() => setPaying(true)}>{t('Pay {amount}', { amount: money(b.price.totalCents, { exact: true }) })}</button>}
            {!prov && ['requested', 'quoted', 'accepted'].includes(b.status) && <button class="btn ghost" disabled={busy} onClick={() => step('cancel')}>{t('Cancel')}</button>}
            {b.status === 'confirmed' && !cancelling && <button class="btn ghost" disabled={busy} onClick={async () => { setErr(''); try { setCancelling(await get.cancelPreview(b.id)); } catch (e) { setErr(say(e)); } }}>{t('Cancel booking')}</button>}
            {!prov && b.money?.canReportProblem && problem === null && <button class="btn ghost" onClick={() => setProblem('')}>{t('Report a problem')}</button>}
          </div>
          {paid && b.status === 'confirmed' && <div class="good-note">{b.classId
            ? t('Paid. Your seat is held for {date}. We hold the money until the class is done.', { date: date(b.eventDate) })
            : L && L.total > 1
              ? t("Paid for {n} lessons. {name} is paid for each one after it's done.", { n: L.total, name: b.providerName })
              : t('Paid. {name} is booked for {date}. We hold the money until the job is done.', { name: b.providerName, date: date(b.eventDate) })}</div>}
          {paying && b.price && !prov && b.status === 'accepted' && (
            <PayDialog title={t('Pay and confirm')} label={`${b.packageName ?? t('Quote')} · ${b.providerName}, ${date(b.eventDate)}`} amountCents={b.price.totalCents}
              pay={(card) => act.pay(b.id, card, true)} onClose={() => setPaying(false)}
              agree={withPart(b.cancelTerms ? t('I agree to the {terms} ({policy}).', { policy: tData(cancelPolicy(b.cancelTerms.code).name) }) : t('I agree to the {terms}.'), 'terms',
                <a href={href('/legal/cancellation')} target="_blank" rel="noopener">{t('cancellation terms')}</a>)}
              onPaid={() => { setPaying(false); setPaid(true); bk.reload(); moment(b.classId ? 'seat-paid' : 'paid', b.classId ? t('Paying for a class seat') : t('Paying for a booking')); }}>
              <p class="muted sm">{t('We hold your payment until the job is done. {name} is paid after that, unless you report a problem.', { name: b.providerName })}</p>
              {b.cancelTerms && <p class="muted sm"><b>{t('{policy} cancellation.', { policy: tData(cancelPolicy(b.cancelTerms.code).name) })}</b> {cancelTermsText(b.cancelTerms, lang)}</p>}
            </PayDialog>
          )}
          {cancelling && b.status === 'confirmed' && (
            <div class="card decline-box">
              <b>{t('Cancel this booking?')}</b>
              {!cancelling.paid
                ? <p class="sm">{t('Nothing was paid, so nothing is refunded.')}</p>
                : cancelling.lessons
                  ? <p class="sm">{withPart(prov
                      ? tn(lessonsBack, 'The student gets {amount} back for the {n} lesson not given.', 'The student gets {amount} back for the {n} lessons not given.')
                      : tn(lessonsBack, 'You get {amount} back for the {n} lesson not given.', 'You get {amount} back for the {n} lessons not given.'), 'amount', <b>{money(cancelling.refundCents, { exact: true })}</b>)}
                      {cancelling.talentKeepsCents > 0 ? ` ${cancelling.lateLesson
                        ? (prov ? t('You keep {amount} for lessons already given and the next one, which is less than 24 hours away.', { amount: money(cancelling.talentKeepsCents, { exact: true }) })
                          : t('{name} keeps {amount} for lessons already given and the next one, which is less than 24 hours away.', { name: b.providerName, amount: money(cancelling.talentKeepsCents, { exact: true }) }))
                        : (prov ? t('You keep {amount} for the lessons already given.', { amount: money(cancelling.talentKeepsCents, { exact: true }) })
                          : t('{name} keeps {amount} for the lessons already given.', { name: b.providerName, amount: money(cancelling.talentKeepsCents, { exact: true }) }))}` : ''}</p>
                  : <p class="sm">{withPart(prov ? t('The client gets {amount} back.') : t('You get {amount} back.'), 'amount', <b>{money(cancelling.refundCents, { exact: true })}</b>)}{cancelling.talentKeepsCents > 0 ? ` ${prov
                      ? t("You keep {amount} because it's within {days} days of the date.", { amount: money(cancelling.talentKeepsCents, { exact: true }), days: b.cancelTerms?.fullRefundDays ?? 7 })
                      : t("{name} keeps {amount} because it's within {days} days of the date.", { name: b.providerName, amount: money(cancelling.talentKeepsCents, { exact: true }), days: b.cancelTerms?.fullRefundDays ?? 7 })}` : ''}{!prov && !REFUND_FEE_ON_CLIENT_CANCEL && b.price && b.price.platformFeeCents > 0 && cancelling.refundCents < b.price.totalCents ? ` ${t('The service fee is not refunded.')}` : ''}</p>}
              {prov && !!cancelling.lateFeeCents && <p class="problem sm">{t("It's within {days} days of the date, so a {fee} fee comes out of your next payout. If something serious happened, write to the team: they can waive it.", { days: TALENT_LATE_CANCEL_DAYS, fee: money(cancelling.lateFeeCents, { exact: true }) })}</p>}
              {prov && !b.classId && <p class="muted sm">{t('A pro cancelling a paid booking is counted on their profile for a year.')}</p>}
              <div class="row"><button class="btn" disabled={busy} onClick={async () => { await step('cancel'); setCancelling(null); moment('cancelled', t('Cancelling a booking')); }}>{t('Cancel booking')}</button><button class="btn ghost" onClick={() => setCancelling(null)}>{t('Keep it')}</button></div>
            </div>
          )}
          {b.status === 'confirmed' && !L && !b.classId && b.price && <CancelRequestBox b={b} prov={prov} busy={busy} step={step} />}
          {problem !== null && b.money?.canReportProblem && (
            <form class="card decline-box" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await act.problem(b.id, problem); setProblem(null); bk.reload(); } catch (x) { setErr(say(x)); } setBusy(false); }}>
              <b>{t('What went wrong?')}</b>
              <textarea class="input" rows={3} required value={problem} onInput={(e) => setProblem(e.currentTarget.value)} placeholder={t('What happened, and what would make it right.')} />
              <span class="muted sm">{t("{name}'s pay waits while the team looks at it. They'll see your note in the messages.", { name: b.providerName })}</span>
              <div class="row"><button class="btn" disabled={busy}>{t('Send to the team')}</button><button type="button" class="btn ghost" onClick={() => setProblem(null)}>{t('Never mind')}</button></div>
            </form>
          )}
          {declining && ['requested', 'quoted'].includes(b.status) && (
            <div class="card decline-box">
              <b>{t('Decline this request?')}</b>
              <label class="check sm"><input type="checkbox" checked={markBusy} onChange={(e) => setMarkBusy(e.currentTarget.checked)} /> {t("I'm not free on {date}: block that day for other requests too", { date: date(b.eventDate) })}</label>
              <div class="row"><button class="btn" disabled={busy} onClick={async () => { await step('decline', { markBusy }); setDeclining(false); }}>{t('Decline')}</button><button class="btn ghost" onClick={() => setDeclining(false)}>{t('Keep it')}</button></div>
              <span class="muted sm">{t('Tip: a quick message saying why helps them find someone else.')}</span>
            </div>
          )}
          {err && <p class="problem">{err}</p>}
          {!prov && b.status === 'completed' && <ReviewForm id={b.id} name={b.providerName} />}
          <h2>{t('Messages')}</h2>
          <ThreadView id={b.threadId} />
        </div>
        <aside>
          <div class="price-card">
            <b>{prov ? t('You get') : t('Price')}</b>
            {b.price
              ? prov
                ? <><div class="big-money">{money(b.price.providerCents, { exact: true })}</div><p class="muted sm">{t('They pay {amount}, which includes the service fee. Your share is never reduced by it.', { amount: money(b.price.totalCents, { exact: true }) })}</p></>
                : <PriceLines price={b.price} />
              : <p class="muted">{prov ? t('No price yet: send a quote.') : t('No price yet: waiting for their quote.')}</p>}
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
  /** One line: who paid how much, with which card, and what came back. */
  const paidLine = (who: string) => p && p.status !== 'failed' && <div class="sm">{withPart(who, 'amount', <b>{money(p.amountCents, { exact: true })}</b>)}{p.card ? ` ${t('with {card}', { card: `${p.card.brand} ···· ${p.card.last4}` })}` : ''}{p.refundedCents > 0 ? `, ${t('{amount} refunded', { amount: money(p.refundedCents, { exact: true }) })}` : ''}.</div>;
  // A pack paid lesson by lesson: one line per part.
  if (parts.length > 1 || parts.some((x) => x.label)) {
    const paidOut = parts.filter((x) => x.status === 'paid').reduce((a, x) => a + x.amountCents - x.reversedCents, 0);
    return (
      <div class="money-state">
        {paidLine(prov ? t('Student paid {amount}') : t('You paid {amount}'))}
        <div class="sm">{prov ? t('Paid to you so far') : t('Paid to {name} so far', { name: b.providerName })}: <b>{money(paidOut, { exact: true })}</b></div>
        <ul class="payout-parts">{parts.filter((x) => x.status !== 'cancelled').map((x) => (
          <li><span>{x.label ?? (x.status === 'waiting_for_job' ? t('Lessons to come') : t('The rest'))}</span><span>{money(x.amountCents, { exact: true })}</span>
            <Badge tone={PAYOUT_STATUS[x.status][1]}>{x.status === 'waiting_for_job' ? t('Held until each lesson') : PAYOUT_STATUS[x.status][0]}</Badge>
            {x.status === 'scheduled' && x.releaseAt && <span class="muted sm">{at(x.releaseAt)}</span>}</li>
        ))}</ul>
        {prov && <a class="sm" href={href(`/edit/${b.providerHandle}`, { tab: 'payouts' })}>{t('Your payouts')}</a>}
      </div>
    );
  }
  return (
    <div class="money-state">
      {paidLine(prov ? t('Client paid {amount}') : t('You paid {amount}'))}
      {po && <div class="sm">
        <Badge tone={PAYOUT_STATUS[po.status][1]}>{PAYOUT_STATUS[po.status][0]}</Badge>{' '}
        {po.status === 'waiting_for_job' && (prov ? t('You get {amount} after you mark it done.', { amount: money(po.amountCents, { exact: true }) }) : t('{name} is paid after the job.', { name: b.providerName }))}
        {po.status === 'scheduled' && po.releaseAt && (prov ? t('{amount} pays out {when}.', { amount: money(po.amountCents, { exact: true }), when: at(po.releaseAt) }) : t('{name} is paid {when} unless you report a problem.', { name: b.providerName, when: at(po.releaseAt) }))}
        {po.status === 'on_hold' && (po.holdReason === 'dispute' ? t('The card’s bank reversed the payment; the team is answering it.') : t('A problem was reported; the team is looking at it.'))}
        {po.status === 'paid' && po.paidAt && (prov ? t('Paid to you {when}.', { when: at(po.paidAt) }) : t('Paid to {name} {when}.', { name: b.providerName, when: at(po.paidAt) }))}
        {prov && !!po.deductedCents && ` ${t('{amount} of it went to a late-cancel fee you owed.', { amount: money(po.deductedCents, { exact: true }) })}`}
      </div>}
      {prov && po && po.status !== 'paid' && po.status !== 'cancelled' && <a class="sm" href={href(`/edit/${b.providerHandle}`, { tab: 'payouts' })}>{t('Your payouts')}</a>}
    </div>
  );
}

const FLOW: BookingStatus[] = ['requested', 'accepted', 'confirmed', 'completed'];
function Steps({ status, lessons }: { status: BookingStatus; lessons?: boolean }) {
  const at = status === 'quoted' ? 0.5 : FLOW.indexOf(status);
  if (at < 0) return null;
  const names = [t('Requested'), t('Accepted'), lessons ? t('Paid, lessons going') : t('Paid'), lessons ? t('All done') : t('Done')];
  return <ol class="steps">{names.map((n, i) => <li class={i <= at ? 'on' : ''}>{n}</li>)}</ol>;
}

function ReviewForm({ id, name }: { id: string; name: string }) {
  const [stars, setStars] = useState(5);
  const [body, setBody] = useState('');
  const [state, setState] = useState<'open' | 'done'>('open');
  const [err, setErr] = useState('');
  if (state === 'done') return <div class="good-note">{t("Thanks. Your review is on {name}'s profile, marked as a verified booking.", { name })}</div>;
  return (
    <form class="review-form" onSubmit={async (e) => { e.preventDefault(); try { await act.review(id, stars, body); setState('done'); moment('reviewed', t('Leaving a review')); } catch (x) { setErr(say(x)); } }}>
      <b>{t('How was {name}?', { name })}</b>
      <div class="star-pick">{[1, 2, 3, 4, 5].map((n) => <button type="button" class={n <= stars ? 'on' : ''} onClick={() => setStars(n)} aria-label={tn(n, '{n} star', '{n} stars')}>★</button>)}</div>
      <textarea class="input" rows={3} required value={body} onInput={(e) => setBody(e.currentTarget.value)} placeholder={t('What went well, what to know before booking.')} />
      {err && <p class="problem sm">{err}</p>}
      <button class="btn sm">{t('Post review')}</button>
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
        <h1>{t('Messages')}</h1>
        {list.length === 0 && <Empty title={t('No messages yet')}>{t('Message someone from their profile.')}</Empty>}
        {list.map((th) => (
          <a class={`thread-row ${th.id === id ? 'on' : ''}`} href={href(`/inbox/${th.id}`)}>
            {mine.has(th.profileId) ? <Avatar name={th.other.name} url={th.other.avatarUrl} size={40} /> : <Avatar name={th.profile.name} url={th.profile.avatarUrl} size={40} />}
            <div class="thread-text">
              <div class="thread-top"><b>{mine.has(th.profileId) ? th.other.name : th.profile.name}</b>{th.last && <span class="muted sm">{shortWhen(th.last.at)}</span>}</div>
              {mine.has(th.profileId) && s.me.account!.profiles.length > 1 && <div class="muted sm">{t('to {name}', { name: th.profile.name })}</div>}
              <div class="muted sm clip">{th.last ? (th.last.authorAccountId === s.me.account!.id ? t('You: {text}', { text: th.last.hidden ? t('Removed by the team') : th.last.body }) : th.last.hidden ? t('Removed by the team') : th.last.body) : t('Say hello')}</div>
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
                {cur.bookingId && <a class="btn ghost sm" href={href(`/bookings/${cur.bookingId}`)}>{t('See booking')}</a>}
                <span class="thread-tools"><BlockButton threadId={cur.id} name={cur.other.name} blockId={cur.blockId} onChange={threads.reload} /></span>
              </div>
              <ThreadView id={cur.id} onSent={threads.reload} canSend={cur.canSend} youBlocked={!!cur.blockId} />
            </>
          : id ? <Loading /> : <Empty title={t('Pick a conversation')} />}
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
      <div class="msgs" tabIndex={0} role="log" aria-label={t('Messages')}>
        {msgs.loading && !msgs.data && <Loading />}
        {all.map((m) => {
          if (m.kind === 'system') return <div class="msg sys">{m.body}</div>;
          const mine = m.authorAccountId === s.me.account?.id;
          const when = new Date(m.at).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          if (m.hidden) return <div class={`msg removed ${mine ? 'me' : ''}`}>{t('Removed by the team')}<span class="at">{when}</span></div>;
          return (
            <div class={`msg ${mine ? 'me' : ''}`} data-private>{m.body}
              {m.contactHidden && <span class="contact-note">{m.contactHidden === 'from_them'
                ? t("They won't see the phone number or email until a booking is paid. Paying through the site is what protects you both.")
                : t('Phone numbers and emails show once a booking is paid. Paying through the site is what protects you both.')}</span>}
              <span class="at">{when}{!mine && <> · <button type="button" class="link report-btn" onClick={() => setReporting(m.id)}>{t('Report')}</button></>}</span>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {reporting && <ReportDialog kind="message" id={reporting} title={t('Report this message')} onClose={() => setReporting(null)} />}
      {!canSend
        ? <p class="composer-off muted sm">{youBlocked ? t('You blocked this person. Unblock them to write again.') : t("You can't message this person.")}</p>
        : <form class="composer" onSubmit={async (e) => {
            e.preventDefault(); if (!text.trim()) return; setErr('');
            try { const m = await act.send(id, text.trim()); setExtra((x) => [...x, m]); setText(''); onSent?.(); } catch (x) { setErr(say(x)); }
          }}>
            <input class="input" value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder={t('Write a message')} aria-label={t('Message')} />
            <button class="btn">{t('Send')}</button>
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
    const by = new Date(r.answerBy).toLocaleString(LOCALE, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const amount = money(r.refundCents, { exact: true });
    return (
      <div class="card cancel-request" role="region" aria-label={t('Request to cancel')}>
        <b>{mine ? t('You asked to cancel') : t('{name} asked to cancel', { name: r.by === 'talent' ? b.providerName : b.requesterName })}</b>
        <p class="sm">{prov ? t('{amount} of your price back to the client', { amount }) : mine ? t("{amount} of {name}'s price back to you", { amount, name: b.providerName }) : t('{amount} of the price back to you', { amount })}{b.price!.tripCents > 0 ? t(', and the trip fee') : ''}. “{r.reason}”</p>
        <p class="muted sm">{mine ? t('Waiting for an answer by {when}.', { when: by }) : t('Answer by {when}.', { when: by })} {t('No answer counts as yes.')}{r.by === 'talent' ? ` ${t('It counts as a cancellation by the pro.')}` : ''}</p>
        <div class="row">
          {mine
            ? <button class="btn ghost" disabled={busy} onClick={() => step('cancel-request/withdraw')}>{t('Take it back')}</button>
            : <><button class="btn" disabled={busy} onClick={() => step('cancel-request/accept')}>{t('Agree and cancel')}</button><button class="btn ghost" disabled={busy} onClick={() => step('cancel-request/decline')}>{t('Say no')}</button></>}
        </div>
      </div>
    );
  }
  if (!open) return <p class="sm"><button type="button" class="link" onClick={() => setOpen(true)}>{t('Ask to cancel on other terms')}</button></p>;
  return (
    <form class="card cancel-request" onSubmit={async (e) => { e.preventDefault(); await step('cancel-request', { refundCents: Math.round(Number(amount) * 100), reason }); setOpen(false); }}>
      <b>{t('Ask to cancel on other terms')}</b>
      <p class="muted sm">{t('Agree on how much of the {amount} price goes back.', { amount: money(price, { exact: true }) })} {prov ? t('The client has 48 hours to answer; no answer counts as yes.') : t('{name} has 48 hours to answer; no answer counts as yes.', { name: b.providerName })} {prov ? t('It counts as a cancellation by you.') : t('The service fee is not refunded.')}</p>
      <label class="field"><span>{t('Back to the client ($)')}</span>
        <input class="input sm" inputMode="decimal" required value={amount} onInput={(e) => setAmount(e.currentTarget.value.replace(/[^\d.]/g, ''))} /></label>
      <label class="field"><span>{t('Why')}</span>
        <textarea class="input" rows={2} required maxLength={500} value={reason} onInput={(e) => setReason(e.currentTarget.value)} /></label>
      <div class="row"><button class="btn" disabled={busy}>{t('Send request')}</button><button type="button" class="btn ghost" onClick={() => setOpen(false)}>{t('Never mind')}</button></div>
    </form>
  );
}
