// The API Worker. Every request goes to the app's one database object (AppDO), which runs the API next to its
// SQLite; feedback has its own (FeedbackDO). Any number of Worker copies, one set of data.
import { AppDO } from './app-do.ts';
import { FeedbackDO } from './do.ts';
import type { Env } from './app.ts';
import { pausedAnswer } from './paused.ts';
import { INTERNAL_HEADER } from './routes/alerts.ts';

export { AppDO, FeedbackDO };

export default {
  async fetch(req: Request, env: Env & { APP: DurableObjectNamespace<AppDO> }): Promise<Response> {
    // A Durable Object doesn't see Cloudflare's guess of where the visitor is; pass it along.
    const cf = (req as unknown as { cf?: { latitude?: string; longitude?: string } }).cf;
    const fwd = new Request(req);
    fwd.headers.delete('x-cf-point');
    fwd.headers.delete(INTERNAL_HEADER); // only the cron trigger below may set it
    if (cf?.latitude && cf.longitude) fwd.headers.set('x-cf-point', `${cf.latitude},${cf.longitude}`);
    try {
      return await (env.APP.get(env.APP.idFromName('app')) as unknown as { fetch(r: Request): Promise<Response> }).fetch(fwd);
    } catch (e) {
      const paused = pausedAnswer(e);
      if (paused) return paused;
      throw e;
    }
  },
  /** The nightly cron trigger (wrangler.jsonc): run the team checks (routes/alerts.ts). */
  async scheduled(_event: unknown, env: Env & { APP: DurableObjectNamespace<AppDO> }): Promise<void> {
    const r = await (env.APP.get(env.APP.idFromName('app')) as unknown as { fetch(r: Request): Promise<Response> })
      .fetch(new Request('https://internal/api/internal/check', { method: 'POST', headers: { [INTERNAL_HEADER]: 'cron' } }));
    console.log('nightly checks:', r.status, await r.text());
  },
};
