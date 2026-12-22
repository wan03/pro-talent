// Product analytics: tracked events and the funnel.
import { FRONTENDS, TrackSchema } from '@tt/contract';
import { type App, type Ctx } from '../context.ts';

export function register(app: App, ctx: Ctx) {
  const { tables, viewerAccount, body, funnel, needAdmin } = ctx;
  // ---------- measurement ----------
  app.post('/api/events', async (c) => {
    const b = await body(c, TrackSchema); if (b instanceof Response) return b;
    await tables.events.add({ ...b, accountId: viewerAccount(c)?.id, at: new Date().toISOString() });
    return c.body(null, 204);
  });
  // Team only: it reads every event.
  app.get('/api/events/funnel', async (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    const ev = await tables.events.all();
    return c.json(Object.fromEntries(FRONTENDS.map((f) => [f, funnel(ev, (e) => e.frontend === f)])));
  });
}
