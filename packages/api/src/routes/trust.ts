// Trust and safety: verification steps, reports, and the team queues that act on them.
import {
  type Report, ReportSchema, ReportActionSchema, type Verification, type VerificationQueueItem, PhoneSchema, PhoneCodeSchema,
  SunbizSchema, VerifyDecisionSchema,
} from '@tt/contract';
import { nextId, type ProfileRec, type Store } from '../store.ts';
import { type App, type Ctx } from '../context.ts';

export function register(app: App, ctx: Ctx) {
  const { s, byHandle, body, needAccount, owned, notify, needAdmin } = ctx;
  // ---------- reports and the team's tools ----------
  app.post('/api/profiles/:handle/report', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    if (p.ownerAccountId === a.id) return c.json({ error: 'own_profile' }, 400);
    const b = await body(c, ReportSchema); if (b instanceof Response) return b;
    if (s.reports.some((r) => r.profileId === p.id && r.reporterAccountId === a.id && r.status === 'open')) return c.json({ error: 'already_reported' }, 409);
    s.reports.push({ id: nextId(s, 'rpt'), profileId: p.id, reporterAccountId: a.id, reason: b.reason, note: b.note, at: new Date().toISOString(), status: 'open' });
    // Three people reporting the same profile hides it until the team looks.
    const people = new Set(s.reports.filter((r) => r.profileId === p.id && r.status === 'open').map((r) => r.reporterAccountId));
    if (people.size >= 3 && p.status !== 'hidden') { p.status = 'hidden'; notify(p.ownerAccountId, null, 'review', `${p.name} is hidden while the team looks at reports about it. You'll hear back.`, `/me`); }
    return c.json({ ok: true }, 201);
  });
  const reportOut = (r: Store['reports'][number]): Report => {
    const p = s.profiles.get(r.profileId)!;
    return { id: r.id, profileHandle: p.handle, profileName: p.name, reason: r.reason, note: r.note, reporterName: s.accounts.get(r.reporterAccountId)?.displayName ?? 'Someone',
      at: r.at, status: r.status, openOnProfile: new Set(s.reports.filter((x) => x.profileId === p.id && x.status === 'open').map((x) => x.reporterAccountId)).size, profileHidden: p.status === 'hidden' };
  };
  app.get('/api/admin/reports', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    return c.json([...s.reports].sort((x, y) => (x.status === 'open' ? 0 : 1) - (y.status === 'open' ? 0 : 1) || y.at.localeCompare(x.at)).map(reportOut));
  });
  app.post('/api/admin/reports/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const r = s.reports.find((x) => x.id === c.req.param('id')); if (!r) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, ReportActionSchema); if (b instanceof Response) return b;
    const p = s.profiles.get(r.profileId)!;
    // One decision settles every open report on the profile.
    for (const x of s.reports) if (x.profileId === p.id && x.status === 'open') x.status = b.action === 'hide' ? 'hidden' : 'dismissed';
    if (b.action === 'hide' && p.status !== 'hidden') { p.status = 'hidden'; notify(p.ownerAccountId, null, 'review', `${p.name} was hidden for going against the profile guidelines. Reply to the team to ask for a review.`, '/me'); }
    if (b.action === 'dismiss' && p.status === 'hidden') { p.status = 'active'; notify(p.ownerAccountId, null, 'review', `${p.name} is visible again. The team looked and it's fine.`, `/p/${p.handle}`); }
    return c.json(reportOut(r));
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
  });
  const vpath = '/api/me/profiles/:handle/verification';
  app.get(vpath, (c) => { const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p; return c.json(verOut(verRec(p))); });
  app.post(`${vpath}/phone`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    // The demo shows its code on screen. A real check needs a texted, random code: until an SMS service is connected,
    // production says so instead of pretending.
    if (!(__TT_DEMO__ && ctx.demo)) return c.json({ error: 'sms_not_connected', message: "Phone checks by text aren't on yet. The team can confirm your phone when they review you." }, 503);
    const b = await body(c, PhoneSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    v.phone = b.phone.replace(/\D/g, '').slice(-10); v.phoneConfirmed = false;
    v.phoneCode = String(100000 + (Number(v.phone.slice(-6)) * 7919) % 900000); // the real backend texts a random code
    return c.json({ ...verOut(v), demoCode: v.phoneCode });
  });
  app.post(`${vpath}/phone/confirm`, async (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    const b = await body(c, PhoneCodeSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    if (!v.phoneCode || b.code !== v.phoneCode) return c.json({ error: 'wrong_code' }, 400);
    v.phoneConfirmed = true; v.phoneCode = null;
    return c.json(verOut(v));
  });
  app.post(`${vpath}/id`, (c) => {
    const p = owned(c, c.req.param('handle')); if (p instanceof Response) return p;
    if (p.kind !== 'person') return c.json({ error: 'not_for_business' }, 400);
    const v = verRec(p); v.idChecked = true; // prototype: Stripe Identity's ID + selfie check is simulated as passed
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
    const ready = v.phoneConfirmed && (p.kind === 'person' ? v.idChecked : !!v.sunbiz);
    if (!ready) return c.json({ error: 'steps_missing' }, 409);
    if (v.status === 'verified') return c.json(verOut(v));
    v.status = 'pending'; v.submittedAt = new Date().toISOString(); v.note = null;
    return c.json(verOut(v));
  });
  app.get('/api/admin/verifications', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const items: VerificationQueueItem[] = [...s.verifications.values()].filter((v) => v.status === 'pending').map((v) => {
      const p = s.profiles.get(v.profileId)!;
      return { ...verOut(v), profile: { handle: p.handle, name: p.name, kind: p.kind, headline: p.headline } };
    });
    return c.json(items);
  });
  app.post('/api/admin/verifications/:handle', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const p = [...s.profiles.values()].find((x) => x.handle === c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, VerifyDecisionSchema); if (b instanceof Response) return b;
    const v = verRec(p);
    if (v.status !== 'pending') return c.json({ error: 'bad_state' }, 409);
    if (b.action === 'approve') {
      v.status = 'verified'; if (p.kind === 'business') v.businessChecked = true; p.verified = true;
      notify(p.ownerAccountId, null, 'review', `${p.name} is verified. The badge now shows on your profile and in search.`, `/p/${p.handle}`);
    } else {
      v.status = 'rejected'; v.note = b.note ?? null;
      notify(p.ownerAccountId, null, 'review', `${p.name} couldn't be verified yet${b.note ? `: ${b.note}` : ''}. You can fix it and send it again.`, `/edit/${p.handle}?tab=verify`);
    }
    return c.json(verOut(v));
  });
}
