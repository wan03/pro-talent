import { describe, expect, it } from 'vitest';
import { MemoryTables } from '../src/db/tables.ts';
import { buildSeed } from '../src/seed/people.ts';
import { MailError, mailerFor, signInCodeMail } from '../src/mail.ts';
import { createApp } from '../src/app.ts';

type Sent = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
function fakeFetch(fail: Record<string, number | 'network'> = {}) {
  const sent: Sent[] = [];
  const f = async (url: string, init: RequestInit) => {
    const host = new URL(url).host;
    const how = fail[host];
    if (how === 'network') throw new TypeError('fetch failed');
    const headers: Record<string, string> = {}; new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
    sent.push({ url, headers, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ id: 'x' }), { status: how ?? 200 });
  };
  return { f, sent };
}
const live = { MAIL_PROVIDER: 'live' as const, MAIL_FROM: 'TampaTalent <hello@example.com>', RESEND_API_KEY: 're_test', BREVO_API_KEY: 'xkeysib-test' };
const code = signInCodeMail('rosa@example.com', '123456', 'TampaTalent', 10);
const notice = { to: 'rosa@example.com', kind: 'notice' as const, subject: 'Booking accepted', text: 'They said yes.' };

describe('email services', () => {
  it('a sign-in code goes through Resend in its format', async () => {
    const t = new MemoryTables(buildSeed()); const { f, sent } = fakeFetch();
    await mailerFor(live, t, f).send(code);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://api.resend.com/emails');
    expect(sent[0]!.headers.authorization).toBe('Bearer re_test');
    expect(sent[0]!.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[0]!.body).toMatchObject({ from: 'TampaTalent <hello@example.com>', to: ['rosa@example.com'], subject: '123456 is your TampaTalent code' });
    expect(await t.mailCounts.forDay(new Date().toISOString().slice(0, 10))).toEqual({ resend: 1 });
  });

  it('other emails go through Brevo first, in its format', async () => {
    const t = new MemoryTables(buildSeed()); const { f, sent } = fakeFetch();
    await mailerFor(live, t, f).send(notice);
    expect(sent[0]!.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(sent[0]!.headers['api-key']).toBe('xkeysib-test');
    expect(sent[0]!.body).toEqual({ sender: { email: 'hello@example.com', name: 'TampaTalent' }, to: [{ email: 'rosa@example.com' }], subject: 'Booking accepted', textContent: 'They said yes.', tags: ['notice'] });
  });

  it('when one service fails the other sends; when both fail, an error without the email text', async () => {
    const t = new MemoryTables(buildSeed());
    const down = fakeFetch({ 'api.resend.com': 500 });
    await mailerFor(live, t, down.f).send(code);
    expect(down.sent.map((x) => new URL(x.url).host)).toEqual(['api.resend.com', 'api.brevo.com']);
    expect(await t.mailCounts.forDay(new Date().toISOString().slice(0, 10))).toEqual({ brevo: 1 });
    const both = fakeFetch({ 'api.resend.com': 429, 'api.brevo.com': 'network' });
    const e = await mailerFor(live, t, both.f).send(code).catch((x: Error) => x);
    expect(e).toBeInstanceOf(MailError);
    expect((e as Error).message).toBe('no email service could send (resend 429; brevo unreachable)');
    expect((e as Error).message).not.toContain('123456');
  });

  it('one key is enough; none, or no sender, refuses to start', () => {
    const t = new MemoryTables(buildSeed());
    expect(mailerFor({ ...live, RESEND_API_KEY: undefined }, t).name).toBe('brevo');
    expect(() => mailerFor({ ...live, RESEND_API_KEY: undefined, BREVO_API_KEY: undefined }, t)).toThrow(/no service key/);
    expect(() => mailerFor({ ...live, MAIL_FROM: undefined }, t)).toThrow(/MAIL_FROM/);
  });

  it('if no email can go out, asking for a code says so and does not make the person wait', async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => { calls++; return new Response('{}', { status: 503 }); }) as typeof fetch;
    try {
      const app = createApp(buildSeed());
      const ask = () => app.request('/api/auth/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'rosa@example.com' }) }, live);
      const r = await ask();
      expect(r.status).toBe(503);
      expect(((await r.json()) as { error: string }).error).toBe('mail_failed');
      expect((await ask()).status).toBe(503); // not 429: the failed try didn't start the one-a-minute wait
      expect(calls).toBe(4);
    } finally { globalThis.fetch = realFetch; }
  });
});
