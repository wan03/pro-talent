// The API Worker. Every request goes to the app's one database object (AppDO), which runs the API next to its
// SQLite; feedback has its own (FeedbackDO). Any number of Worker copies, one set of data.
import { AppDO } from './app-do.ts';
import { FeedbackDO } from './do.ts';
import type { Env } from './app.ts';

export { AppDO, FeedbackDO };

export default {
  async fetch(req: Request, env: Env & { APP: DurableObjectNamespace<AppDO> }): Promise<Response> {
    // A Durable Object doesn't see Cloudflare's guess of where the visitor is; pass it along.
    const cf = (req as unknown as { cf?: { latitude?: string; longitude?: string } }).cf;
    const fwd = new Request(req);
    fwd.headers.delete('x-cf-point');
    if (cf?.latitude && cf.longitude) fwd.headers.set('x-cf-point', `${cf.latitude},${cf.longitude}`);
    try {
      return await (env.APP.get(env.APP.idFromName('app')) as unknown as { fetch(r: Request): Promise<Response> }).fetch(fwd);
    } catch (e) {
      // Over one of Cloudflare's free daily limits: say so plainly, and when it comes back (00:00 UTC).
      const msg = String((e as Error)?.message ?? e);
      if (/exceeded allowed|free tier/i.test(msg)) {
        const until = new Date(); until.setUTCHours(24, 0, 0, 0);
        console.error('paused: over a free limit', msg);
        return Response.json({ error: 'paused', until: until.toISOString() }, { status: 503, headers: { 'retry-after': String(Math.ceil((until.getTime() - Date.now()) / 1000)) } });
      }
      throw e;
    }
  },
};
