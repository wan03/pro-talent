// Trust and safety: verification steps, reports, and the team queues that act on them.
import {
  type Blocked, BlockSchema, ContentReportSchema, REPORT_REASONS_FOR, type Report, type ReportKind, type ReportReason, ReportSchema, ReportActionSchema, type Verification, type VerificationQueueItem, PhoneSchema, PhoneCodeSchema,
  SunbizSchema, VerifyDecisionSchema,
} from '@tt/contract';
import { countStars, nextId, type ProfileRec, type ReportRec } from '../store.ts';
import { type App, type Ctx } from '../context.ts';
import { reqLang, tr, type Lang } from '../i18n.ts';

export function register(app: App, ctx: Ctx) {
  const { s, byHandle, body, needAccount, owned, notify, needAdmin, tables } = ctx;
  // ---------- reports and the team's tools ----------
  // Anyone signed in can report a profile, a review or a photo; the two people in a conversation can report its messages.
  // Three different people reporting the same thing hide it until the team looks. One decision settles every open
  // report on that thing.
  type Target = {
    kind: ReportKind; targetId: string; profileId: string | null; accountId: string | null;
    what: string; excerpt: string | null; mediaUrl: string | null; hidden: boolean;
    /** Hide it, or put it back. byTeam: the team decided (rather than three reports hiding it for now). */
    show(on: boolean, byTeam: boolean): Promise<void>;
    /** Who may not report it (its owner), and whether this person can see it at all. */
    canReport(accountId: string): boolean;
  };
  const nameOf = (id: string | null, l: Lang = 'en') => (id && s.accounts.get(id)?.displayName) || tr(l, 'Someone');
  /** `l`: the language the team member reads the queue in (its "what" line). */
  const targetOf = async (kind: ReportKind, id: string, l: Lang = 'en'): Promise<Target | null> => {
    if (kind === 'profile') {
      const p = s.profiles.get(id); if (!p) return null;
      return { kind, targetId: p.id, profileId: p.id, accountId: p.ownerAccountId, what: p.name, excerpt: p.headline, mediaUrl: null, hidden: p.status === 'hidden',
        show: async (on, byTeam) => {
          p.status = on ? 'active' : 'hidden';
          notify(p.ownerAccountId, null, 'review', (x) => (on ? tr(x, "{name} is visible again. The team looked and it's fine.", { name: p.name })
            : byTeam ? tr(x, '{name} was hidden for going against the profile guidelines. Reply to the team to ask for a review.', { name: p.name })
            : tr(x, "{name} is hidden while the team looks at reports about it. You'll hear back.", { name: p.name })), on ? `/p/${p.handle}` : '/me');
        },
        canReport: (a) => a !== p.ownerAccountId };
    }
    if (kind === 'message') {
      const m = await tables.messages.get(id); if (!m || m.kind !== 'text') return null;
      const t = s.threads.get(m.threadId); if (!t) return null;
      return { kind, targetId: m.id, profileId: t.profileId, accountId: m.authorAccountId, what: tr(l, 'Message from {name}', { name: nameOf(m.authorAccountId, l) }), excerpt: m.body.slice(0, 500), mediaUrl: null, hidden: !!m.hidden,
        show: async (on, byTeam) => { await tables.messages.setHidden(m.id, !on); if (!on && byTeam && m.authorAccountId) notify(m.authorAccountId, null, 'review', (x) => tr(x, 'The team removed a message you sent for going against the guidelines.'), `/inbox/${t.id}`); },
        canReport: (a) => t.participantIds.includes(a) && a !== m.authorAccountId };
    }
    if (kind === 'review') {
      const r = s.reviews.get(id); if (!r) return null;
      const author = s.bookings.get(r.bookingId)?.requesterAccountId ?? null;
      const p = s.profiles.get(r.profileId);
      return { kind, targetId: r.id, profileId: r.profileId, accountId: author, what: tr(l, 'Review of {name} by {author}', { name: p?.name ?? tr(l, 'a profile'), author: r.authorName }), excerpt: `${r.stars}★ ${r.body}`.slice(0, 500), mediaUrl: null, hidden: !!r.hidden,
        show: async (on, byTeam) => {
          if (on === !r.hidden) return;
          if (on) { delete r.hidden; countStars(s, r, 1); } else { r.hidden = true; countStars(s, r, -1); if (author && byTeam) notify(author, null, 'review', (x) => tr(x, 'The team removed your review of {name} for going against the guidelines.', { name: p?.name ?? tr(x, 'a profile') }), '/me'); }
        },
        canReport: (a) => a !== author };
    }
    const it = s.portfolio.find((x) => x.id === id); if (!it) return null;
    const p = s.profiles.get(it.profileId); if (!p) return null;
    return { kind, targetId: it.id, profileId: p.id, accountId: p.ownerAccountId, what: tr(l, 'Photo on {name}', { name: p.name }), excerpt: it.caption || null, mediaUrl: it.mediaUrl, hidden: !!it.hidden,
      show: async (on, byTeam) => { if (on) delete it.hidden; else { it.hidden = true; if (byTeam) notify(p.ownerAccountId, null, 'review', (x) => tr(x, 'The team took down a photo on {name} for going against the guidelines.', { name: p.name }), `/me/profiles/${p.handle}`); } },
      canReport: (a) => a !== p.ownerAccountId };
  };
  const openOn = (kind: ReportKind, targetId: string) => s.reports.where('target', `${kind}:${targetId}`).filter((r) => r.status === 'open');
  const fileReport = async (c: Parameters<typeof needAccount>[0], kind: ReportKind, id: string, b: { reason: ReportReason; note: string }) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const t = await targetOf(kind, id); if (!t || t.hidden && kind !== 'profile') return c.json({ error: 'not_found' }, 404);
    if (!t.canReport(a.id)) return t.accountId === a.id ? c.json({ error: kind === 'profile' ? 'own_profile' : 'yours' }, 400) : c.json({ error: 'not_found' }, 404);
    if (!REPORT_REASONS_FOR[kind].includes(b.reason)) return c.json({ error: 'invalid', message: tr(reqLang(c), 'That reason is not one for this.') }, 400);
    if (openOn(kind, t.targetId).some((r) => r.reporterAccountId === a.id)) return c.json({ error: 'already_reported' }, 409);
    const limited = await ctx.accountLimited(c, a, 'report'); if (limited) return limited;
    const r: ReportRec = { id: nextId(s, 'rpt'), kind, targetId: t.targetId, profileId: t.profileId, accountId: t.accountId, reporterAccountId: a.id, reason: b.reason, note: b.note, at: new Date().toISOString(), status: 'open' };
    s.reports.set(r.id, r);
    if (!t.hidden && new Set(openOn(kind, t.targetId).map((x) => x.reporterAccountId)).size >= 3) await t.show(false, false);
    return c.json({ ok: true }, 201);
  };
  app.post('/api/profiles/:handle/report', async (c) => {
    const p = byHandle(c.req.param('handle'));
    const b = await body(c, ReportSchema); if (b instanceof Response) return b;
    if (!needAccount(c)) return c.json({ error: 'login_required' }, 401);
    if (!p) return c.json({ error: 'not_found' }, 404);
    return fileReport(c, 'profile', p.id, b);
  });
  app.post('/api/reports', async (c) => {
    const b = await body(c, ContentReportSchema); if (b instanceof Response) return b;
    return fileReport(c, b.kind, b.id, b);
  });
  const reportOut = async (r: ReportRec, l: Lang): Promise<Report> => {
    const t = await targetOf(r.kind, r.targetId, l);
    return { id: r.id, kind: r.kind, what: t?.what ?? tr(l, 'Something since deleted'), excerpt: t?.excerpt ?? null, mediaUrl: t?.mediaUrl ?? null,
      profileHandle: r.kind !== 'message' && r.profileId ? s.profiles.get(r.profileId)?.handle ?? null : null,
      reason: r.reason, note: r.note, reporterName: nameOf(r.reporterAccountId, l), at: r.at, status: r.status,
      openOnTarget: new Set(openOn(r.kind, r.targetId).map((x) => x.reporterAccountId)).size, targetHidden: t?.hidden ?? false };
  };
  app.get('/api/admin/reports', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const open = s.reports.where('status', 'open').sort((x, y) => y.at.localeCompare(x.at));
    // Settled ones: the newest 50 are enough to see what was decided.
    const settled = [...s.reports.where('status', 'hidden'), ...s.reports.where('status', 'dismissed')].sort((x, y) => y.at.localeCompare(x.at)).slice(0, 50);
    return c.json(await Promise.all([...open, ...settled].map((r) => reportOut(r, reqLang(c)))));
  });
  app.post('/api/admin/reports/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const r = s.reports.get(c.req.param('id')); if (!r) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, ReportActionSchema); if (b instanceof Response) return b;
    const t = await targetOf(r.kind, r.targetId);
    for (const x of openOn(r.kind, r.targetId)) x.status = b.action === 'hide' ? 'hidden' : 'dismissed';
    // Hiding something three reports already hid still tells its owner the team decided.
    if (t && b.action === 'hide') await t.show(false, true);
    if (t && b.action === 'dismiss' && t.hidden) await t.show(true, true);
    return c.json(await reportOut(r, reqLang(c)));
  });

  // ---------- blocking ----------
  app.get('/api/me/blocks', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const out: Blocked[] = s.blocks.where('blocker_account_id', a.id).sort((x, y) => y.at.localeCompare(x.at))
      .map((x) => ({ id: x.id, name: nameOf(x.blockedAccountId, reqLang(c)), at: x.at }));
    return c.json(out);
  });
  app.post('/api/me/blocks', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, BlockSchema); if (b instanceof Response) return b;
    let other: string | undefined;
    if ('threadId' in b) { const t = s.threads.get(b.threadId); if (t?.participantIds.includes(a.id)) other = t.participantIds.find((x) => x !== a.id); }
    else other = byHandle(b.handle)?.ownerAccountId;
    if (!other) return c.json({ error: 'not_found' }, 404);
    if (other === a.id) return c.json({ error: 'invalid', message: tr(reqLang(c), "You can't block yourself.") }, 400);
    if (!s.blocks.where('blocker_account_id', a.id).some((x) => x.blockedAccountId === other)) {
      const blk = { id: nextId(s, 'blk'), blockerAccountId: a.id, blockedAccountId: other, at: new Date().toISOString() };
      s.blocks.set(blk.id, blk);
    }
    return c.json({ ok: true }, 201);
  });
  app.delete('/api/me/blocks/:id', (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const x = s.blocks.get(c.req.param('id'));
    if (!x || x.blockerAccountId !== a.id) return c.json({ error: 'not_found' }, 404);
    s.blocks.delete(x.id);
    return c.json({ ok: true });
  });
  app.post('/api/admin/profiles/:handle/unhide', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const p = [...s.profiles.values()].find((x) => x.handle === c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    p.status = 'active';
    return c.json({ ok: true });
  });

  // ---------- verification ----------
  const verRec = (p: ProfileRec) => {
    let v = s.verifications.get(p.id);
    if (!v) {
      // Seeded profiles that already show the badge count as checked.
      v = { profileId: p.id, phone: null, phoneCode: null, phoneConfirmed: p.verified, idChecked: p.verified && p.kind === 'person', sunbiz: null, businessChecked: p.verified && p.kind === 'business', status: p.verified ? 'verified' : 'none', note: null, submittedAt: null };
      s.verifications.set(p.id, v);
    }
    return v;
  };
  const verOut = (v: ReturnType<typeof verRec>): Verification => ({
    status: v.status, phoneConfirmed: v.phoneConfirmed, idChecked: v.idChecked, businessChecked: v.businessChecked,
    phoneLast4: v.phone ? v.phone.slice(-4) : null, sunbizNumber: v.sunbiz, note: v.note, submittedAt: v.submittedAt,
    phoneCheck: sms ? 'code' : 'team', idCheck: sms ? 'demo' : 'off',
  });
  // No SMS service is connected: the demo shows its code on screen, and the live site has the team call the number
  // when they review the request (J, 2026-12-23: R3). A texted code needs a random code and a real SMS service.
  const sms = !!(__TT_DEMO__ && ctx.demo);
  const phoneText = (d: string) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  const vpath = '/api/me/profiles/:handle/verification';
  app.get(vpath, (c) => { const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p; return c.json(verOut(verRec(p))); });
  app.post(`${vpath}/phone`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, PhoneSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    v.phone = b.phone.replace(/\D/g, '').slice(-10); v.phoneConfirmed = false;
    if (!sms) { v.phoneCode = null; return c.json(verOut(v)); } // the team calls it when they review the request
    v.phoneCode = String(100000 + (Number(v.phone.slice(-6)) * 7919) % 900000); // the real backend texts a random code
    return c.json({ ...verOut(v), demoCode: v.phoneCode });
  });
  app.post(`${vpath}/phone/confirm`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, PhoneCodeSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    if (!sms) return c.json({ error: 'team_confirms', message: tr(reqLang(c), 'The team confirms your phone when they review your request.') }, 409);
    if (!v.phoneCode || b.code !== v.phoneCode) return c.json({ error: 'wrong_code' }, 400);
    v.phoneConfirmed = true; v.phoneCode = null;
    return c.json(verOut(v));
  });
  app.post(`${vpath}/id`, (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    if (p.kind !== 'person') return c.json({ error: 'not_for_business' }, 400);
    // Stripe Identity isn't connected: the demo passes the check, the live site says it isn't on yet (never a free pass).
    if (!sms) return c.json({ error: 'id_not_connected', message: tr(reqLang(c), "ID checks aren't on yet. We'll let you know when they start.") }, 503);
    const v = verRec(p); v.idChecked = true; // demo: Stripe Identity's ID + selfie check is simulated as passed
    return c.json({ ...verOut(v), simulated: true });
  });
  app.post(`${vpath}/business`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    if (p.kind !== 'business') return c.json({ error: 'not_for_person' }, 400);
    const b = await body(c, SunbizSchema); if (b instanceof Response) return b;
    const v = verRec(p); v.sunbiz = b.number.toUpperCase(); v.businessChecked = false; // the team looks it up on Sunbiz
    return c.json(verOut(v));
  });
  app.post(`${vpath}/submit`, (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const v = verRec(p);
    const ready = (v.phoneConfirmed || (!sms && !!v.phone)) && (p.kind === 'person' ? v.idChecked : !!v.sunbiz);
    if (!ready) return c.json({ error: 'steps_missing' }, 409);
    if (v.status === 'verified') return c.json(verOut(v));
    v.status = 'pending'; v.submittedAt = new Date().toISOString(); v.note = null;
    return c.json(verOut(v));
  });
  app.get('/api/admin/verifications', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const items: VerificationQueueItem[] = [...s.verifications.values()].filter((v) => v.status === 'pending').map((v) => {
      const p = s.profiles.get(v.profileId)!;
      return { ...verOut(v), profile: { handle: p.handle, name: p.name, kind: p.kind, headline: p.headline }, phone: v.phone ? phoneText(v.phone) : null };
    });
    return c.json(items);
  });
  app.post('/api/admin/verifications/:handle', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const p = [...s.profiles.values()].find((x) => x.handle === c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, VerifyDecisionSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    if (v.status !== 'pending') return c.json({ error: 'bad_state' }, 409);
    if (b.action === 'phone') {
      // The team called or texted the number and the person answered.
      if (!v.phone) return c.json({ error: 'no_phone' }, 409);
      v.phoneConfirmed = true; v.phoneCode = null;
      return c.json(verOut(v));
    }
    if (b.action === 'approve' && !v.phoneConfirmed) return c.json({ error: 'phone_not_confirmed', message: tr(reqLang(c), 'Confirm their phone first: call or text the number and check they answer.') }, 409);
    if (b.action === 'approve') {
      v.status = 'verified'; if (p.kind === 'business') v.businessChecked = true; p.verified = true;
      notify(p.ownerAccountId, null, 'review', (l) => tr(l, '{name} is verified. The badge now shows on your profile and in search.', { name: p.name }), `/p/${p.handle}`);
    } else {
      v.status = 'rejected'; v.note = b.note ?? null;
      const note = b.note;
      notify(p.ownerAccountId, null, 'review', (l) => (note ? tr(l, "{name} couldn't be verified yet: {note}. You can fix it and send it again.", { name: p.name, note }) : tr(l, "{name} couldn't be verified yet. You can fix it and send it again.", { name: p.name })), `/edit/${p.handle}?tab=verify`);
    }
    return c.json(verOut(v));
  });
}
