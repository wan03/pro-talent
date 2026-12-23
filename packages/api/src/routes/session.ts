// Who the viewer is and what the site offers: meta, places, me, demo login and logout, sign-up.
import { type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { ProfileDraftSchema, SignupSchema, FRONTENDS, PLATFORM_FEE_PCT, distanceMi, type Meta, type Point } from '@tt/contract';
import type { z } from 'zod';
import { nextId, type Account, type ProfileRec } from '../store.ts';
import { type App, type Ctx, type Env, sha256Hex, randomToken } from '../context.ts';

export function register(app: App, ctx: Ctx) {
  const { s, tables, radius, teamLocked, teamKeyOk, viewerAccount, viewerPoint, hasPassport, card, byHandle, visible, body,
    needAccount, nearestCity, createProfile } = ctx;
  // ---------- meta, places, categories ----------
  app.get('/api/meta', (c) => c.json({ radiusMi: radius(c), platformFeePct: PLATFORM_FEE_PCT, plans: s.plans, frontends: FRONTENDS } satisfies Meta));
  app.get('/api/categories', (c) => c.json(s.categories));
  app.get('/api/cities', (c) => c.json(s.cities));
  app.get('/api/areas', (c) => c.json(s.areas));
  app.get('/api/venues', (c) => c.json(s.venues));
  app.get('/api/me', (c) => {
    const a = viewerAccount(c);
    const v = viewerPoint(c);
    return c.json({
      account: a && { id: a.id, displayName: a.displayName, plans: [...a.plans], isAdmin: a.isAdmin, lang: a.lang ?? 'en', profiles: visible().filter((p) => p.ownerAccountId === a.id).map((p) => card(c, p)) },
      viewer: { ...v, radiusMi: radius(c), hasPassport: hasPassport(a) },
      demo: ctx.demo,
    });
  });

  app.post('/api/me/profiles', async (c) => {
    const a = needAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, ProfileDraftSchema); if (b instanceof Response) return b;
    const made = createProfile(c, a, b);
    return 'error' in made ? c.json({ error: made.error }, 404) : c.json(made.profile, 201);
  });


  // ---------- the demo's person switcher: never in the production build ----------
  if (__TT_DEMO__ && ctx.demo) {
    // ---------- demo login ----------
    app.get('/api/demo/accounts', (c) => c.json([...s.accounts.values()].filter((a) => a.seed && (a.displayName.startsWith('Demo:') || visible().some((p) => p.ownerAccountId === a.id))).slice(0, 80).map((a) => ({
      id: a.id, displayName: a.displayName, plans: [...a.plans],
      profiles: visible().filter((p) => p.ownerAccountId === a.id).map((p) => p.handle),
    }))));
    const endSession = async (c: Context) => {
      const token = getCookie(c, 'tt_s');
      if (token) { await tables.sessions.remove(await sha256Hex(token)); setCookie(c, 'tt_s', '', { path: '/', maxAge: 0 }); }
    };
    app.post('/api/demo/login/:id', async (c) => {
      const a = s.accounts.get(c.req.param('id'));
      // Demo people only (see namedAccount): a real account can't be entered by its id.
      if (!a || !a.seed || a.deletedAt) return c.json({ error: 'not_found' }, 404);
      await endSession(c);
      if (a.isAdmin && teamLocked(c)) {
        // The team is entered with the key, into a real session; the account id alone never works.
        let key = c.req.header('x-team-key');
        if (!key) { try { key = ((await c.req.json()) as { key?: string })?.key; } catch { /* no body */ } }
        if (!key) return c.json({ error: 'team_key_required' }, 403);
        if (!(await teamKeyOk(c, key))) return c.json({ error: 'team_key_wrong' }, 403);
        const token = randomToken();
        const days = 30;
        await tables.sessions.create(await sha256Hex(token), a.id, new Date(Date.now() + days * 864e5).toISOString());
        setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 });
        setCookie(c, 'tt_s', token, { path: '/', sameSite: 'Lax', httpOnly: true, secure: true, maxAge: days * 86400 });
        return c.json({ ok: true, id: a.id });
      }
      setCookie(c, 'tt_demo', a.id, { path: '/', sameSite: 'Lax', httpOnly: true });
      return c.json({ ok: true, id: a.id });
    });
    app.post('/api/demo/logout', async (c) => { await endSession(c); setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 }); return c.json({ ok: true }); });
  }
}
