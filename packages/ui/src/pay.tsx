// Paying on the site, and getting paid. In test mode people pick one of Stripe's test cards from buttons, never typing a
// number; when real payments are on, the processor's own card form takes this place and we never see card numbers.
import { LOCALE } from './i18n.tsx';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { PaymentView, PayoutStatus, PayoutsPage } from '@tt/contract/core';
import { act, get, say, type PayResponse } from './api.ts';
import { href, useSession } from './app.tsx';
import { Badge, Empty, Loading, Modal, Problem, date, money, useLoad } from './parts.tsx';

const exact = (c: number) => money(c, { exact: true });
const when = (iso: string) => new Date(iso).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A strip that says plainly that no real money moves. */
export function TestMoney({ children }: { children?: ComponentChildren }) {
  const mode = useLoad(get.paymentsMode, []);
  if (!mode.data || mode.data.livemode) return null;
  return <div class="test-money" role="note"><b>Test mode</b> · no real money moves{children ? <> · {children}</> : null}</div>;
}

export function PayDialog({ title, label, amountCents, pay, onPaid, onClose, children, agree }: {
  title: string; label: string; amountCents: number;
  pay: (card: string) => Promise<PayResponse>; onPaid: (r: PayResponse) => void; onClose: () => void;
  children?: ComponentChildren;
  /** Terms the payer must tick before paying (a booking's cancellation terms). */
  agree?: ComponentChildren;
}) {
  const [agreed, setAgreed] = useState(false);
  const mode = useLoad(get.paymentsMode, []);
  const [card, setCard] = useState('4242424242424242');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [check, setCheck] = useState<PaymentView | null>(null);
  const run = async (f: () => Promise<PayResponse>) => {
    setBusy(true); setErr('');
    try {
      const r = await f();
      if (r.payment.status === 'needs_bank_check') setCheck(r.payment);
      else { setCheck(null); onPaid(r); }
    } catch (e) { setCheck(null); setErr(say(e)); }
    setBusy(false);
  };
  if (check) return (
    <Modal title="Your bank wants to check it's you" onClose={onClose}>
      <div class="bank-check">
        <p>This is the test bank. With a real card, your bank's app or a text message code shows up here.</p>
        <div class="checkout-line"><span>{label}</span><b>{exact(check.amountCents)}</b></div>
        <div class="row">
          <button class="btn" disabled={busy} onClick={() => run(() => act.bankCheck(check.id, true))}>Pass the check</button>
          <button class="btn ghost" disabled={busy} onClick={() => run(() => act.bankCheck(check.id, false))}>Fail the check</button>
        </div>
      </div>
    </Modal>
  );
  const m = mode.data;
  return (
    <Modal title={title} onClose={onClose}>
      <div class="checkout-line"><span>{label}</span><b>{exact(amountCents)}</b></div>
      {children}
      {mode.error ? <Problem error={mode.error} retry={mode.reload} /> : !m ? <Loading /> : m.livemode
        ? <p class="problem">Real card payments are not switched on in this version.</p>
        : <>
            <div class="test-money" role="note"><b>Test mode</b> · no real money moves</div>
            <fieldset class="test-cards">
              <legend>Pick a test card</legend>
              {m.testCards.map((c) => (
                <label class={`test-card ${card === c.number ? 'on' : ''}`}>
                  <input type="radio" name="test-card" checked={card === c.number} onChange={() => setCard(c.number)} />
                  <span class="mono">{c.brand} ···· {c.number.slice(-4)}</span>
                  <span class="muted sm">{c.label}</span>
                </label>
              ))}
            </fieldset>
            <p class="muted sm">Stripe's own test numbers, so they work the same in a Stripe sandbox. Never enter a real card here.</p>
          </>}
      {agree && <label class="check agree"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.currentTarget.checked)} /> <span>{agree}</span></label>}
      {err && <p class="problem sm" role="alert">{err}</p>}
      <div class="row">
        <button class="btn" disabled={busy || !m || m.livemode || (!!agree && !agreed)} onClick={() => run(() => pay(card))}>{busy ? 'Paying…' : `Pay ${exact(amountCents)}`}</button>
        <button class="btn ghost" onClick={onClose}>Not now</button>
      </div>
    </Modal>
  );
}

const PAY_STATUS: Record<PaymentView['status'], [string, 'plain' | 'good' | 'accent' | 'warn']> = {
  paid: ['Paid', 'good'], needs_bank_check: ['Waiting for the bank', 'accent'], failed: ['Did not go through', 'warn'],
  refunded: ['Refunded', 'plain'], partly_refunded: ['Partly refunded', 'plain'],
};
export const PAYOUT_STATUS: Record<PayoutStatus, [string, 'plain' | 'good' | 'accent' | 'warn']> = {
  waiting_for_job: ['Held until the job is done', 'accent'], scheduled: ['On its way', 'accent'], on_hold: ['On hold', 'warn'],
  paid: ['Paid', 'good'], cancelled: ['Cancelled', 'plain'],
};

/** Everything I paid, and my plans. */
export function PaymentsScreen() {
  const s = useSession();
  const d = useLoad(get.myMoney, [s.me.account?.id]);
  if (!s.me.account) return <div class="narrow"><h1>Payments</h1><a class="btn" href="#/signin">Sign in</a></div>;
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <Problem error={d.error} retry={d.reload} />;
  const { payments, subscriptions } = d.data!;
  return (
    <div class="narrow">
      <h1>Payments</h1>
      <TestMoney />
      {subscriptions.length > 0 && <section><h2>Plans</h2>
        <div class="list">{subscriptions.map((x) => (
          <div class="pay-row">
            <div><b>{s.ref.meta.plans.find((p) => p.code === x.plan)?.name ?? x.plan}</b> <span class="muted">· {exact(x.priceCents)}/month{x.card ? ` · ${x.card.brand} ···· ${x.card.last4}` : ''}</span></div>
            <div class="muted sm">{x.status === 'active' ? (x.cancelAtPeriodEnd ? `Ends ${date(x.periodEnd)}` : `Renews ${date(x.periodEnd)}`) : x.status === 'past_due' ? 'Renewal did not go through' : 'Ended'}</div>
          </div>
        ))}</div>
        <a href="#/plans">Change plans</a>
      </section>}
      <section><h2>Receipts</h2>
        {payments.length ? <div class="list">{payments.map((p) => {
          const [l, tone] = PAY_STATUS[p.status];
          return (
            <div class="pay-row">
              <div><b>{p.description}</b></div>
              <div class="muted sm">{when(p.createdAt)}{p.card ? ` · ${p.card.brand} ···· ${p.card.last4}` : ''}{p.failure ? ` · ${p.failure}` : ''}</div>
              <div class="booking-right"><b>{exact(p.amountCents)}</b>{p.refundedCents > 0 && <span class="muted sm">{exact(p.refundedCents)} back</span>}<Badge tone={tone}>{l}</Badge></div>
            </div>
          );
        })}</div> : <Empty title="Nothing paid yet">Bookings, plans and featured spots you pay for show up here.</Empty>}
      </section>
    </div>
  );
}

/** Talent: where your money is, and the (test) bank account it goes to. */
export function PayoutsPanel({ handle, onBank }: { handle: string; onBank?: () => void }) {
  const d = useLoad(() => get.payouts(handle), [handle]);
  const mode = useLoad(get.paymentsMode, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [page, setPage] = useState<PayoutsPage | null>(null);
  if (d.loading && !d.data) return <Loading />;
  if (d.error) return <Problem error={d.error} retry={d.reload} />;
  const p = page ?? d.data!;
  const bank = mode.data?.testBank;
  const setup = async () => {
    if (!bank) return;
    setBusy(true); setErr('');
    try { setPage(await act.setupBank(handle, bank.routing, bank.account)); onBank?.(); } catch (e) { setErr(say(e)); }
    setBusy(false);
  };
  const hours = mode.data?.releaseHours ?? 72;
  return (
    <div>
      <p class="muted">Clients pay when they confirm. We hold the money until the job is done, then pay you {hours} hours later unless they report a problem. Your share is never reduced by our service fee.</p>
      <div class="money-totals">
        <div><span class="muted sm">Held until jobs are done</span><b>{exact(p.totals.waiting)}</b></div>
        <div><span class="muted sm">On its way</span><b>{exact(p.totals.scheduled)}</b></div>
        {p.totals.onHold > 0 && <div><span class="muted sm">On hold</span><b>{exact(p.totals.onHold)}</b></div>}
        <div><span class="muted sm">Paid to you</span><b>{exact(p.totals.paid)}</b></div>
      </div>
      <h3>Where we send it</h3>
      {p.payee?.ready
        ? <p><Badge tone="good">Ready</Badge> Bank account ending {p.payee.bankLast4}.</p>
        : <div class="card">
            <p>Add a bank account so we can pay you. {p.totals.scheduled > 0 && <b>{exact(p.totals.scheduled)} is waiting for it.</b>}</p>
            {bank
              ? <>
                  <TestMoney>Stripe's test bank details</TestMoney>
                  <ul class="facts sm"><li>Routing number <span class="mono">{bank.routing}</span></li><li>Account number <span class="mono">{bank.account}</span></li></ul>
                  <button class="btn" disabled={busy} onClick={setup}>Use the test bank account</button>
                  <p class="muted sm">With real payments you'll fill in your details on Stripe's secure page instead, once.</p>
                </>
              : <p class="muted">Real payouts are not switched on in this version.</p>}
            {err && <p class="problem sm">{err}</p>}
          </div>}
      <h3>Your payouts</h3>
      {p.payouts.length ? <div class="list">{p.payouts.map((x) => {
        const [l, tone] = PAYOUT_STATUS[x.status];
        return (
          <a class="pay-row" href={href(`/bookings/${x.bookingId}`)}>
            <div><b>{x.clientName}</b> <span class="muted">· {x.serviceTitle}{x.label ? ` (${x.label})` : ''} · {x.eventDate && date(x.eventDate)}</span></div>
            <div class="muted sm">{x.status === 'paid' && x.paidAt ? `Paid ${when(x.paidAt)}` : x.status === 'scheduled' && x.releaseAt ? `Pays ${when(x.releaseAt)}` : x.status === 'on_hold' ? (x.holdReason === 'dispute' ? 'The client’s bank reversed the payment; the team is answering it' : 'The client reported a problem; the team is looking') : ''}</div>
            <div class="booking-right"><b>{exact(x.amountCents)}</b><Badge tone={tone}>{l}</Badge></div>
          </a>
        );
      })}</div> : <Empty title="No payouts yet">When a client pays for a booking, it shows up here.</Empty>}
    </div>
  );
}
