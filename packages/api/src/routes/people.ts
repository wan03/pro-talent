// Team → People: finding an account and the few things the team does for its owner. A hacked account: sign it out
// everywhere and pause sign-in, then give it back by setting the owner's email. A profile breaking the rules: hide it.
// Every call here is a team route, so each one lands in the team log.
import { AccountPauseSchema, AdminEmailSchema, ProfileHideSchema, type AdminAccount } from '@tt/contract';
import { accountByEmail, setEmail, type Account } from '../store.ts';
import { simpleMail } from '../mail.ts';
import { type App, type Ctx } from '../context.ts';
import { reqLang, tr } from '../i18n.ts';

export function register(app: App, ctx: Ctx) {
  const { s, tables, body, needAdmin, notify, mailTo, siteUrl, byHandle } = ctx;

  const out = async (a: Account): Promise<AdminAccount> => {
    const profiles = [...s.profiles.values()].filter((p) => p.ownerAccountId === a.id);
    return {
      id: a.id, displayName: a.displayName, email: a.email ?? null, isAdmin: a.isAdmin,
      pausedAt: a.pausedAt ?? null, pausedNote: a.pausedNote ?? null, deletedAt: a.deletedAt ?? null,
      profiles: profiles.map((p) => ({ handle: p.handle, name: p.name, status: p.status })),
      sessions: await tables.sessions.countFor(a.id, new Date().toISOString()),
      bookings: {
        asClient: s.bookings.where('requester_account_id', a.id).length,
        asTalent: profiles.reduce((n, p) => n + s.bookings.where('provider_profile_id', p.id).length, 0),
      },
    };
  };
  const find = (id: string) => s.accounts.get(id);

  // By exact email (the usual case: someone wrote in), or by part of a name or profile handle.
  app.get('/api/admin/accounts', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    if (q.length < 2) return c.json([]);
    const hits = new Map<string, Account>();
    const byMail = q.includes('@') ? accountByEmail(s, q) : undefined;
    if (byMail) hits.set(byMail.id, byMail);
    for (const x of s.accounts.values()) if (hits.size < 20 && !x.deletedAt && x.displayName.toLowerCase().includes(q)) hits.set(x.id, x);
    for (const p of s.profiles.values()) if (hits.size < 20 && (p.handle.includes(q) || p.name.toLowerCase().includes(q))) { const o = find(p.ownerAccountId); if (o) hits.set(o.id, o); }
    return c.json(await Promise.all([...hits.values()].slice(0, 20).map(out)));
  });
  app.get('/api/admin/accounts/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const x = find(c.req.param('id')); if (!x) return c.json({ error: 'not_found' }, 404);
    return c.json(await out(x));
  });
  app.post('/api/admin/accounts/:id/signout', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const x = find(c.req.param('id')); if (!x) return c.json({ error: 'not_found' }, 404);
    const ended = await tables.sessions.removeAllFor(x.id);
    return c.json({ ...(await out(x)), ended });
  });
  // Pausing ends every session and refuses sign-in until the team lifts it. Bookings and profiles carry on.
  app.post('/api/admin/accounts/:id/pause', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const x = find(c.req.param('id')); if (!x) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, AccountPauseSchema); if (b instanceof Response) return b;
    if (x.id === a.id) return c.json({ error: 'invalid', message: tr(reqLang(c), "You can't pause your own account.") }, 400);
    if (b.paused) {
      x.pausedAt = new Date().toISOString(); x.pausedNote = b.note || undefined;
      await tables.sessions.removeAllFor(x.id);
    } else { delete x.pausedAt; delete x.pausedNote; }
    return c.json(await out(x));
  });
  // Giving an account back: the team checked who the owner is, outside the app, and sets their email. The old
  // address is told, and every session ends, so whoever had it is out.
  app.put('/api/admin/accounts/:id/email', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const x = find(c.req.param('id')); if (!x || x.deletedAt) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, AdminEmailSchema); if (b instanceof Response) return b;
    const other = accountByEmail(s, b.email);
    if (other && other.id !== x.id) return c.json({ error: 'email_taken', message: tr(reqLang(c), 'Another account ({name}) uses that email.', { name: other.displayName }) }, 409);
    mailTo(x.id, (to, l) => simpleMail(to, 'notice', tr(l, 'The TampaTalent team changed your email'), [
      tr(l, 'At your request, the team moved your account to {email}. Sign-in codes go there from now on.', { email: b.email }),
      tr(l, "If you didn't ask for this, reply to this email straight away."),
    ], { label: tr(l, 'Open TampaTalent'), url: siteUrl('/me') }, undefined, l));
    setEmail(s, x, b.email);
    await tables.sessions.removeAllFor(x.id);
    return c.json(await out(x));
  });
  // Hiding a profile without a report (a scam seen elsewhere, a no-show pattern). Showing it again is the unhide route.
  app.post('/api/admin/profiles/:handle/hide', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const p = byHandle(c.req.param('handle')) ?? [...s.profiles.values()].find((x) => x.handle === c.req.param('handle'));
    if (!p) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, ProfileHideSchema); if (b instanceof Response) return b;
    p.status = 'hidden';
    notify(p.ownerAccountId, null, 'review', (l) => tr(l, 'The team hid {name}: {note} Reply to the team to ask for a review.', { name: p.name, note: b.note }), '/me');
    return c.json({ ok: true });
  });
}
