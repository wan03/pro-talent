// Notifications and message threads.
import { MessageSchema, type Notification, NotificationsReadSchema } from '@tt/contract';
import { blockedBetween, nextId, threadsOf, type Message } from '../store.ts';

/** A message the team removed keeps its place in the conversation, without its words. */
const msgOut = (m: Message): Message => (m.hidden ? { ...m, body: '' } : m);
import { type App, type Ctx } from '../context.ts';

export function register(app: App, ctx: Ctx) {
  const { s, tables, accessOf, card, byHandle, body, needAccount, notify } = ctx;
  // ---------- notifications ----------
  app.get('/api/notifications', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const mine = await tables.notes.forAccount(a.id, 50);
    const items: Notification[] = mine.items.map((n) => ({ id: n.id, kind: n.kind, text: n.text, link: n.link, at: n.at, read: n.read }));
    return c.json({ unread: mine.unread, items });
  });
  app.post('/api/notifications/read', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, NotificationsReadSchema); if (b instanceof Response) return b;
    return c.json({ unread: await tables.notes.markRead(a.id, b.ids ?? null) });
  });

  // ---------- threads ----------
  app.get('/api/threads', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const mine = threadsOf(s, a.id);
    const last = await tables.messages.lastOf(mine.map((t) => t.id));
    return c.json(mine.map((t) => {
      const otherId = t.participantIds.find((x) => x !== a.id) ?? a.id;
      const otherProfile = [...s.profiles.values()].find((p) => p.ownerAccountId === otherId && p.status !== 'hidden');
      const other = { name: otherProfile?.name ?? s.accounts.get(otherId)?.displayName ?? 'Someone', handle: otherProfile?.handle ?? null, avatarUrl: otherProfile?.avatarUrl ?? null };
      const l = last.get(t.id);
      return { ...t, profile: card(c, s.profiles.get(t.profileId)!), other, last: l ? msgOut(l) : null,
        // Either side blocking ends the conversation; only the one who blocked is told it was them.
        canSend: !blockedBetween(s, a.id, otherId), blockId: s.blocks.where('blocker_account_id', a.id).find((x) => x.blockedAccountId === otherId)?.id ?? null };
    }));
  });
  app.post('/api/profiles/:handle/threads', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const p = byHandle(c.req.param('handle')); if (!p) return c.json({ error: 'not_found' }, 404);
    if (accessOf(c, p).access !== 'local') return c.json({ error: 'outside_radius' }, 403);
    if (blockedBetween(s, a.id, p.ownerAccountId)) return c.json({ error: 'blocked' }, 403);
    const had = s.threads.where('profile_id', p.id).find((x) => x.participantIds.includes(a.id));
    if (had) return c.json(had, 201);
    const limited = await ctx.accountLimited(c, a, 'thread'); if (limited) return limited; // only new conversations count
    const t = { id: nextId(s, 'th'), profileId: p.id, participantIds: [a.id, p.ownerAccountId], bookingId: null };
    s.threads.set(t.id, t);
    return c.json(t, 201);
  });
  app.get('/api/threads/:id/messages', async (c) => {
    const a = needAccount(c); const t = s.threads.get(c.req.param('id'));
    if (!a || !t || !t.participantIds.includes(a.id)) return c.json({ error: 'not_found' }, 404);
    return c.json((await tables.messages.forThread(t.id)).map(msgOut));
  });
  app.post('/api/threads/:id/messages', async (c) => {
    const a = needAccount(c); const t = s.threads.get(c.req.param('id'));
    if (!a || !t || !t.participantIds.includes(a.id)) return c.json({ error: 'not_found' }, 404);
    if (t.participantIds.some((x) => x !== a.id && blockedBetween(s, a.id, x))) return c.json({ error: 'blocked' }, 403);
    const limited = await ctx.accountLimited(c, a, 'message'); if (limited) return limited;
    const b = await body(c, MessageSchema); if (b instanceof Response) return b;
    const m = { id: nextId(s, 'msg'), threadId: t.id, authorAccountId: a.id, body: b.body, kind: 'text' as const, at: new Date().toISOString() };
    await tables.messages.add(m);
    const prof = s.profiles.get(t.profileId);
    for (const id of t.participantIds) {
      if (id === a.id) continue;
      const open = await tables.notes.openFor(id, 'message', `/inbox/${t.id}`);
      if (open) { await tables.notes.touch(open.id, m.at); continue; } // one unread note per conversation
      notify(id, a.id, 'message', `New message from ${prof && prof.ownerAccountId === a.id ? prof.name : a.displayName}`, `/inbox/${t.id}`);
    }
    return c.json(m, 201);
  });
}
