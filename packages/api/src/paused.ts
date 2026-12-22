// Over one of Cloudflare's free daily limits (Durable Object requests, rows read or written, storage), the platform
// refuses the call until 00:00 UTC. The Worker answers that in plain words, with when it comes back; the app shows a
// "paused for today" page that reloads itself then (docs/runbooks.md, "Paused for the day").

/** The answer for an error the database call threw, or null if it isn't the daily limit. */
export function pausedAnswer(e: unknown, now = new Date()): Response | null {
  const msg = String((e as Error)?.message ?? e);
  if (!/exceeded allowed|free tier/i.test(msg)) return null;
  const until = new Date(now); until.setUTCHours(24, 0, 0, 0);
  console.error('paused: over a free limit', msg);
  return Response.json({ error: 'paused', until: until.toISOString() }, {
    status: 503, headers: { 'retry-after': String(Math.ceil((until.getTime() - now.getTime()) / 1000)) },
  });
}
