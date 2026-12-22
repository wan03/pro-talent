// The API Worker. Every request goes to the app's one database object (AppDO), which runs the API next to its
// SQLite; feedback has its own (FeedbackDO). Any number of Worker copies, one set of data.
import { AppDO } from './app-do.ts';
import { FeedbackDO } from './do.ts';
import type { Env } from './app.ts';
import { pausedAnswer } from './paused.ts';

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
      const paused = pausedAnswer(e);
      if (paused) return paused;
      throw e;
    }
  },
};
