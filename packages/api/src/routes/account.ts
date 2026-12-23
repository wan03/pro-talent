// Your data: download everything the app keeps about you, and delete your account.
// What each step keeps or removes follows docs/privacy-data.md.
import { getCookie, setCookie } from 'hono/cookie';
import { AccountDeleteSchema } from '@tt/contract';
import { busyId, setEmail, threadsOf, type BookingRec } from '../store.ts';
import { type App, type Ctx } from '../context.ts';
import { contactsShared, msgOut } from './messages.ts';
import { reqLang, tr, trn, type Lang } from '../i18n.ts';

const OPEN: ReadonlySet<BookingRec['status']> = new Set(['requested', 'quoted', 'accepted']);
const GONE_NAME = 'Deleted account';

export function register(app: App, ctx: Ctx) {
  const { s, tables, body, viewerAccount, bookingFor, notify, sysMsg, money } = ctx;

  const mineOf = (accountId: string) => {
    const profiles = [...s.profiles.values()].filter((p) => p.ownerAccountId === accountId);
    const pids = new Set(profiles.map((p) => p.id));
    const asClient = s.bookings.where('requester_account_id', accountId);
    const asPro = [...pids].flatMap((pid) => s.bookings.where('provider_profile_id', pid));
    return { profiles, pids, asClient, asPro };
  };
  /** A payment that took (or may still take) money. */
  const paidFor = (bookingId: string) => money.store.paymentsFor('booking', bookingId).some((p) => (p.status === 'paid' || p.status === 'needs_bank_check' || p.status === 'partly_refunded'));

  // ---------- download ----------
  app.get('/api/me/export', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const { profiles, pids, asClient, asPro } = mineOf(a.id);
    const threads = [...new Map([...threadsOf(s, a.id), ...[...pids].flatMap((pid) => s.threads.where('profile_id', pid))].map((t) => [t.id, t])).values()];
    const nameOf = (id: string | null) => (id === null ? 'TampaTalent' : id === a.id ? 'You' : s.accounts.get(id)?.displayName ?? GONE_NAME);
    const myBookingIds = new Set(asClient.map((b) => b.id));
    const payments = money.store.paymentsByPayer(a.id);
    const out = {
      exportedAt: new Date().toISOString(),
      about: 'Everything TampaTalent keeps about your account. Card and bank numbers are held by the payment processor, not us.',
      account: { id: a.id, displayName: a.displayName, email: a.email ?? null, homeCityId: a.homeCityId, homePoint: a.homePoint, plans: [...a.plans], emailsTurnedOff: a.emailOff ?? [] },
      profiles: profiles.map((p) => {
        const v = s.verifications.get(p.id);
        return {
          ...p,
          services: s.services.filter((x) => x.profileId === p.id),
          portfolio: s.portfolio.filter((x) => x.profileId === p.id),
          deals: s.deals.filter((x) => x.profileId === p.id),
          rentals: s.rentals.filter((x) => x.profileId === p.id),
          unavailableDays: s.busy.where('profile_id', p.id).map((x) => x.date),
          classes: s.classes.filter((x) => x.profileId === p.id),
          verification: v ? { phone: v.phone, phoneConfirmed: v.phoneConfirmed, idChecked: v.idChecked, businessNumber: v.sunbiz } : null,
          reviewsReceived: s.reviews.where('profile_id', p.id),
          recommendationsReceived: s.recommendations.filter((x) => x.profileId === p.id).map(({ authorAccountId: _, ...r }) => r),
          payouts: money.store.payoutsForProfile(p.id),
          payoutAccount: ((pe) => (pe ? { ready: pe.ready, bankLast4: pe.bankLast4 } : null))(money.store.payee(p.id)),
        };
      }),
      bookingsYouMade: asClient.map((b) => bookingFor(b, 'requester')),
      bookingsOfYourProfiles: asPro.map((b) => bookingFor(b, 'provider')),
      conversations: await Promise.all(threads.map(async (t) => ({
        id: t.id, with: s.profiles.get(t.profileId)?.name ?? null, bookingId: t.bookingId,
        // The other person's contact details stay hidden here too until a paid booking, as in the conversation.
        messages: await (async (shared) => (await tables.messages.forThread(t.id)).map((m) => ({ from: nameOf(m.authorAccountId), body: m.hidden ? m.body : msgOut(m, 'en', a.id, shared).body, at: m.at })))(contactsShared(s, t)),
      }))),
      reviewsYouWrote: [...myBookingIds].flatMap((id) => s.reviews.where('booking_id', id)),
      recommendationsYouWrote: s.recommendations.filter((r) => r.authorAccountId === a.id).map(({ authorAccountId: _, ...r }) => r),
      postsYouWrote: s.posts.filter((x) => x.authorAccountId === a.id).map(({ authorAccountId: _, ...x }) => x),
      repliesYouWrote: s.replies.filter((x) => x.authorAccountId === a.id),
      commentsYouWrote: s.comments.filter((x) => x.authorAccountId === a.id),
      gigApplications: s.applications.filter((x) => pids.has(x.profileId)),
      shortlists: s.shortlists.filter((x) => x.accountId === a.id),
      notifications: (await tables.notes.forAccount(a.id, 10_000)).items,
      uploads: (await tables.uploads.listFor(a.id)).map((u) => ({ ...u, url: `/api/uploads/${u.id}` })),
      payments,
      subscriptions: money.store.subscriptionsFor(a.id),
      reportsYouMade: s.reports.where('reporter_account_id', a.id).map(({ reporterAccountId: _, accountId: _a, ...r }) => r),
      peopleYouBlocked: s.blocks.where('blocker_account_id', a.id).map((x) => ({ name: s.accounts.get(x.blockedAccountId)?.displayName ?? 'Someone', at: x.at })),
    };
    c.header('content-disposition', `attachment; filename="tampatalent-data-${out.exportedAt.slice(0, 10)}.json"`);
    c.header('cache-control', 'no-store');
    return c.json(out);
  });

  // ---------- what stands in the way of deleting ----------
  const blockers = (accountId: string, l: Lang) => {
    const { pids, asClient, asPro } = mineOf(accountId);
    const why: string[] = [];
    const paidOpen = [...asClient, ...asPro].filter((b) => b.status === 'confirmed' || (OPEN.has(b.status) && paidFor(b.id)));
    if (paidOpen.length) why.push(trn(l, paidOpen.length, '{n} paid booking is still open. Finish or cancel it first.', '{n} paid bookings are still open. Finish or cancel them first.'));
    const owed = [...pids].flatMap((id) => money.store.payoutsForProfile(id)).filter((p) => (p.status === 'waiting_for_job' || p.status === 'scheduled' || p.status === 'on_hold'));
    if (owed.length) why.push(trn(l, owed.length, '{n} payout is still on the way to you. Delete after it is paid.', '{n} payouts are still on the way to you. Delete after they are paid.'));
    const mine = [...money.store.paymentsByPayer(accountId), ...[...pids].flatMap((id) => money.store.paymentsToProfile(id))];
    const disputes = mine.flatMap((p) => money.store.disputesForPayment(p.id)).filter((d) => d.status === 'open');
    if (disputes.length) why.push(tr(l, 'A chargeback is open on one of your payments. Delete after it is settled.'));
    return why;
  };
  app.get('/api/me/delete', (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const { profiles, asClient, asPro } = mineOf(a.id);
    const unpaid = [...asClient, ...asPro].filter((b) => OPEN.has(b.status) && !paidFor(b.id)).length;
    return c.json({ blockers: blockers(a.id, reqLang(c)), profiles: profiles.map((p) => p.name), unpaidRequestsToCancel: unpaid });
  });

  // ---------- delete ----------
  app.post('/api/me/delete', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, AccountDeleteSchema); if (b instanceof Response) return b;
    if (a.isAdmin) return c.json({ error: 'team_account', message: tr(reqLang(c), 'Team accounts are removed by the team, not from here.') }, 400);
    const why = blockers(a.id, reqLang(c));
    if (why.length) return c.json({ error: 'cannot_delete_yet', message: why.join(' '), blockers: why }, 409);
    const { profiles, pids, asClient, asPro } = mineOf(a.id);
    const now = new Date().toISOString();

    // Unpaid requests and quotes end; the other side is told.
    for (const bk of [...asClient, ...asPro]) {
      if (!OPEN.has(bk.status)) continue;
      bk.status = 'cancelled';
      const other = bk.requesterAccountId === a.id ? s.profiles.get(bk.providerProfileId)?.ownerAccountId : bk.requesterAccountId;
      if (other && other !== a.id) notify(other, null, 'booking', (l) => tr(l, 'A booking request was cancelled because the other person closed their account.'), `/bookings/${bk.id}`);
      if (bk.threadId) sysMsg(bk.threadId, (l) => tr(l, 'Cancelled: the other person closed their account.'));
    }
    for (const cl of s.classes) if (pids.has(cl.profileId) && cl.status === 'open') cl.status = 'cancelled';
    money.endSubscriptions(a.id);
    a.plans.clear();

    // Profiles: hidden for good, and nothing personal left on them. Bookings and payouts still point at them (tax).
    for (const p of profiles) {
      const oldName = p.name;
      const city = s.cities.find((x) => x.id === p.cityId);
      Object.assign(p, { name: 'Deleted profile', handle: `deleted-${p.id}`, headline: '', about: '', avatarUrl: null, status: 'hidden', areaId: null, verified: false, deletedAt: now });
      if (city) p.point = { ...city.center };
      for (const pay of money.store.paymentsToProfile(p.id)) if (oldName) pay.description = pay.description.split(oldName).join('Deleted profile');
      s.verifications.delete(p.id);
    }
    const itemIds = new Set(s.portfolio.filter((i) => pids.has(i.profileId)).map((i) => i.id));
    s.portfolio = s.portfolio.filter((i) => !pids.has(i.profileId));
    s.comments = s.comments.filter((x) => !itemIds.has(x.itemId));
    s.deals = s.deals.filter((x) => !pids.has(x.profileId));
    s.rentals = s.rentals.filter((x) => !pids.has(x.profileId));
    s.featured = s.featured.filter((x) => !pids.has(x.profileId));
    for (const pid of pids) for (const d of s.busy.where('profile_id', pid)) s.busy.delete(busyId(d.profileId, d.date));
    s.applications = s.applications.filter((x) => !pids.has(x.profileId));
    for (const l of s.shortlists) l.items = l.items.filter((i) => !pids.has(i.profileId));

    // What they wrote in public stays, without their name.
    const mineBookings = new Set(asClient.map((x) => x.id));
    for (const id of mineBookings) for (const r of s.reviews.where('booking_id', id)) r.authorName = GONE_NAME;
    for (const r of s.recommendations) if (r.authorAccountId === a.id) { r.authorName = GONE_NAME; r.authorHandle = null; delete r.authorAccountId; }
    for (const x of s.posts) if (x.authorAccountId === a.id) { x.authorName = GONE_NAME; x.authorHandle = null; }

    // Their own private things go.
    s.shortlists = s.shortlists.filter((x) => x.accountId !== a.id);
    for (const x of [...s.blocks.where('blocker_account_id', a.id), ...s.blocks.where('blocked_account_id', a.id)]) s.blocks.delete(x.id);
    const uploads = await tables.uploads.removeFor(a.id);
    await tables.notes.removeFor(a.id);
    await tables.events.forget(a.id);
    const sessions = await tables.sessions.removeAllFor(a.id);

    // The account stays as a nameless placeholder: bookings, messages and money records point at its id.
    Object.assign(a, { displayName: GONE_NAME, homePoint: null, isAdmin: false, deletedAt: now });
    setEmail(s, a, undefined); delete a.emailOff; delete a.unsubToken;

    if (getCookie(c, 'tt_s')) setCookie(c, 'tt_s', '', { path: '/', maxAge: 0 });
    if (__TT_DEMO__) setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 }); // a leftover demo person
    return c.json({ deleted: true, profiles: profiles.length, uploads, sessions });
  });
}
