// Team tools under /api/admin: categories, results, invites, audit log, health, backup points, demo reset.
import { BOOKABLE_STEPS, FRONTENDS, type BackupPointView, type Results, InviteSchema, CategoryNewSchema, CategoryEditSchema, RestoreSchema } from '@tt/contract';
import { type EventRow } from '../store.ts';
import { type App, type Ctx } from '../context.ts';
import { reqLang, tr } from '../i18n.ts';

export function register(app: App, ctx: Ctx) {
  const { onReset, health, backups, s, tables, descendants, bad, body, slugify, funnel, needAdmin, setupOf } = ctx;
  app.post('/api/admin/categories', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, CategoryNewSchema); if (b instanceof Response) return b;
    const parent = b.parentId ? s.categories.find((x) => x.id === b.parentId) : null;
    if (b.parentId && !parent) return c.json({ error: 'not_found' }, 404);
    if (!parent && !b.group) return bad(c, [{ path: ['group'], message: tr(reqLang(c), 'A top category needs a group.') }]);
    let slug = slugify(b.name);
    if (parent && s.categories.some((x) => x.slug === slug)) slug = `${slugify(b.name)}-${parent.slug}`;
    if (!slug || s.categories.some((x) => x.slug === slug)) return c.json({ error: 'already_exists' }, 409);
    const sibs = s.categories.filter((x) => x.parentId === (parent?.id ?? null));
    const cat = { id: `cat-${slug}`, parentId: parent?.id ?? null, slug, name: b.name, group: parent?.group ?? b.group!, sort: Math.max(0, ...sibs.map((x) => x.sort)) + 1, attributes: [], active: true };
    s.categories.push(cat);
    return c.json(cat, 201);
  });
  app.patch('/api/admin/categories/:id', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const cat = s.categories.find((x) => x.id === c.req.param('id')); if (!cat) return c.json({ error: 'not_found' }, 404);
    const b = await body(c, CategoryEditSchema); if (b instanceof Response) return b;
    if (b.name) cat.name = b.name;
    if (b.sort !== undefined) cat.sort = b.sort;
    if (b.active !== undefined) for (const id of descendants(cat.id)) { const x = s.categories.find((y) => y.id === id)!; x.active = b.active; } // a whole branch at once
    return c.json(cat);
  });
  const sessionInvite = (events: EventRow[]) => {
    const m = new Map<string, string>();
    for (const e of events) if (e.invite && !m.has(`${e.frontend}|${e.sessionId}`)) m.set(`${e.frontend}|${e.sessionId}`, e.invite);
    return m;
  };
  app.get('/api/admin/results', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const ev = await tables.events.all();
    const inv = sessionInvite(ev);
    const made = [...s.profiles.values()].filter((p) => p.createdAt && !p.seed && !p.deletedAt);
    const minutes = made.filter((p) => p.bookableAt).map((p) => (Date.parse(p.bookableAt!) - Date.parse(p.createdAt!)) / 60_000).sort((x, y) => x - y);
    const stuckAt = Object.fromEntries(BOOKABLE_STEPS.map((k) => [k, 0])) as Results['onboarding']['stuckAt'];
    for (const p of made) if (!p.bookableAt) { const first = setupOf(p)[0]; if (first) stuckAt[first]++; }
    const out: Results = {
      since: s.startedAt,
      onboarding: {
        started: made.length, bookable: minutes.length, under10: minutes.filter((m) => m <= 10).length, stuckAt,
        medianMinutes: minutes.length ? Math.round(minutes[Math.floor((minutes.length - 1) / 2)]! * 10) / 10 : null,
      },
      frontends: FRONTENDS.map((frontend) => ({ frontend, ...funnel(ev, (e) => e.frontend === frontend) })),
      invites: s.invites.map((x) => ({ ...x, ...funnel(ev, (e) => e.frontend === x.frontend && inv.get(`${e.frontend}|${e.sessionId}`) === x.code) })),
    };
    return c.json(out);
  });
  app.post('/api/admin/invites', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, InviteSchema); if (b instanceof Response) return b;
    let code = `${b.frontend}-${slugify(b.label).slice(0, 40) || 'link'}`;
    for (let k = 2; s.invites.some((x) => x.code === code); k++) code = `${b.frontend}-${slugify(b.label).slice(0, 40)}-${k}`;
    const x = { code, frontend: b.frontend, label: b.label, createdAt: new Date().toISOString() };
    s.invites.push(x);
    return c.json(x, 201);
  });

  app.get('/api/admin/audit', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const rows = await tables.audit.recent(Math.min(500, Math.max(1, Number(c.req.query('limit')) || 100)));
    return c.json(rows.map((r) => ({ ...r, who: s.accounts.get(r.accountId)?.displayName ?? r.accountId })));
  });
  app.get('/api/admin/health', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    if (!health) return c.json({ error: 'not_available' }, 404);
    return c.json(health());
  });

  // Backup points (marked before each start that migrates) and putting the database back to one. Restoring loses
  // everything since that point, so it's typed out; the answer carries a bookmark that undoes it.
  app.get('/api/admin/backups', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    return c.json({ points: (backups?.list() ?? []) satisfies BackupPointView[], canRestore: backups?.canRestore() ?? false });
  });
  app.post('/api/admin/backups/restore', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const b = await body(c, RestoreSchema); if (b instanceof Response) return b;
    if (!backups?.canRestore()) return c.json({ error: 'not_available', message: tr(reqLang(c), 'Only the database on Cloudflare can be restored.') }, 409);
    if (b.at && Date.now() - Date.parse(b.at) > 30 * 864e5) return c.json({ error: 'too_old', message: tr(reqLang(c), 'Cloudflare keeps 30 days of history.') }, 400);
    try { return c.json(await backups.restore({ bookmark: b.bookmark, at: b.at })); } catch (e) {
      console.error('restore failed', String((e as Error)?.message ?? e));
      return c.json({ error: 'restore_failed', message: tr(reqLang(c), 'Cloudflare refused the restore: {why}. Nothing changed.', { why: String((e as Error)?.message ?? e).slice(0, 200) }) }, 502);
    }
  });

  // The team starts the demo over: fresh fictional people, bookings and money. Tester feedback is kept.
  if (__TT_DEMO__ && ctx.demo) app.post('/api/admin/demo/reset', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    if (!onReset) return c.json({ error: 'not_available' }, 404);
    await onReset();
    return c.json({ ok: true });
  });
}
