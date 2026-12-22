// Paused for the day: what the Worker answers when Cloudflare's free daily limit is reached.
import { describe, expect, it } from 'vitest';
import { pausedAnswer } from '../src/paused.ts';

describe('paused for the day', () => {
  it("Cloudflare's limit errors become a plain 503 with the time it comes back (next 00:00 UTC)", async () => {
    const now = new Date('2027-01-10T19:30:00Z');
    for (const msg of ['Exceeded allowed rows read in Durable Objects free tier.', 'Your account has exceeded allowed requests for the free tier']) {
      const r = pausedAnswer(new Error(msg), now)!;
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: 'paused', until: '2027-01-11T00:00:00.000Z' });
      expect(r.headers.get('retry-after')).toBe(String(4.5 * 3600));
    }
  });
  it('any other error is not a pause', () => {
    expect(pausedAnswer(new Error('Network connection lost.'))).toBeNull();
    expect(pausedAnswer('boom')).toBeNull();
  });
});
