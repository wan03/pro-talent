// Team alerts (launch plan OPS-2, PAY-4). The team hears, in the app and by email, once per day per alert:
//  - a free daily limit at 50%, at 80%, and used up (the site then pauses until 00:00 UTC; docs/runbooks.md);
//  - our ledger and the processor disagree (checked nightly by the cron trigger, and with traffic);
//  - a run of server errors (10 or more within an hour).
// Checked at most every 10 minutes while requests come in, and by the Worker's cron trigger (worker.ts), which
// reaches this through POST /api/internal/check: the Worker strips that header from every outside request.
import { type App, type Ctx } from '../context.ts';

export interface AlertRec { at: string; key: string; text: string }
export const LIMIT_STEPS = [50, 80, 100] as const;
export const ERROR_SPIKE = { count: 10, withinMs: 60 * 60_000 } as const;
export const INTERNAL_HEADER = 'x-tt-internal';
const NAMES = { requests: 'requests', rowsRead: 'rows read', rowsWritten: 'rows written' } as const;

export function register(app: App, ctx: Ctx) {
  const { s, money, health, admins, notify, needAdmin } = ctx;
  const errors: number[] = [];
  let lastCheck = 0;

  /** Tell every team account (in the app and by email; alerts can't be turned off), unless it already went out today. */
  const raise = (key: string, text: string, link: string) => {
    const day = new Date().toISOString().slice(0, 10);
    const sent = (s.alerts ??= []);
    if (sent.some((x) => x.key === key && x.at.startsWith(day))) return false;
    sent.push({ at: new Date().toISOString(), key, text });
    s.alerts = sent.slice(-200);
    for (const a of admins()) notify(a.id, null, 'alert', text, link);
    return true;
  };

  const check = async () => {
    lastCheck = Date.now();
    const raised: string[] = [];
    const h = health?.();
    if (h) {
      for (const k of Object.keys(NAMES) as (keyof typeof NAMES)[]) {
        const pct = h.today.percent[k];
        const step = [...LIMIT_STEPS].reverse().find((x) => pct >= x);
        const back = new Date(h.resetsAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
        const text = step === 100
          ? `Today's free ${NAMES[k]} are used up: the site is paused until ${back} Eastern. See the runbook "Paused for the day".`
          : `${pct}% of today's free ${NAMES[k]} are used. At 100% the site pauses until ${back} Eastern.`;
        if (step && raise(`limit-${k}-${step}`, text, '/health')) raised.push(`limit-${k}-${step}`);
      }
    }
    const r = await money.reconcile();
    if (!r.matches && raise('reconcile', `The ledger and the payment processor disagree: ours says $${(r.ledgerCents / 100).toFixed(2)}, theirs $${(r.processorCents / 100).toFixed(2)}. Don't move money by hand; see the runbook "Stripe webhooks failing".`, '/money')) raised.push('reconcile');
    const since = Date.now() - ERROR_SPIKE.withinMs;
    while (errors.length && errors[0]! < since) errors.shift();
    if (errors.length >= ERROR_SPIKE.count && raise('errors', `${errors.length} server errors in the last hour. Check the Worker's logs; if it began with a deploy, see the runbook "A bad deploy".`, '/health')) raised.push('errors');
    return raised;
  };

  ctx.noteServerError = () => { errors.push(Date.now()); };
  ctx.ticks.push(async () => { if (Date.now() - lastCheck >= 10 * 60_000) await check(); });

  app.post('/api/internal/check', async (c) => {
    if (c.req.header(INTERNAL_HEADER) !== 'cron') return c.json({ error: 'not_found' }, 404);
    return c.json({ raised: await check() });
  });
  app.get('/api/admin/alerts', (c) => {
    const a = needAdmin(c); if (a instanceof Response) return a;
    return c.json([...(s.alerts ?? [])].reverse().slice(0, 50));
  });
}
