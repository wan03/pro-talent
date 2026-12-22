import { setEmail } from '../src/store.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';
import { noticeMail } from '../src/mail.ts';

const near = 'near=27.9506,-82.4572';
function setup() {
  const store = buildSeed();
  const app = createApp(store);
  const admin = [...store.accounts.values()].find((a) => a.isAdmin)!;
  const call = (path: string, init: RequestInit & { as?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, { LOCAL_RADIUS_MI: '40', PUBLIC_URL: 'https://tt.example.com' });
  };
  const post = (path: string, as: string, body: unknown = {}) => call(path, { method: 'POST', as, body: JSON.stringify(body) });
  const inbox = async (email: string) => ((await (await call('/api/admin/outbox', { as: admin.id })).json()) as { to: string; subject: string; body: string }[]).filter((m) => m.to === email);
  // A client and a pro with emails, and a package to book.
  const client = [...store.accounts.values()].find((a) => a.displayName.includes('hiring in Tampa'))!;
  setEmail(store, client, 'client@example.com');
  const prof = [...store.profiles.values()].find((p) => p.ownerAccountId !== client.id && store.services.some((x) => x.profileId === p.id && x.packages.length && x.kind !== 'lesson'))!;
  const svc = store.services.find((x) => x.profileId === prof.id && x.packages.length && x.kind !== 'lesson')!;
  const pro = store.accounts.get(prof.ownerAccountId)!; setEmail(store, pro, 'pro@example.com');
  return { store, call, post, inbox, client, pro, prof, svc };
}
afterEach(() => { vi.useRealTimers(); });

describe('emails', () => {
  it('a booking emails each side at each step, and the payer gets a receipt', async () => {
    const t = setup();
    const bk = await (await t.post(`/api/bookings?${near}`, t.client.id, { providerHandle: t.prof.handle, serviceId: t.svc.id, packageId: t.svc.packages[0]!.id, eventDate: '2027-05-20', venueId: 'v-ritz' })).json() as { id: string };
    expect((await t.inbox('pro@example.com')).map((m) => m.subject)).toEqual([expect.stringMatching(/asked to book .* on/)]);
    await t.post(`/api/bookings/${bk.id}/accept`, t.pro.id);
    expect((await t.inbox('client@example.com'))[0]!.subject).toMatch(/accepted your booking/);
    expect((await t.inbox('client@example.com'))[0]!.body).toContain(`https://tt.example.com/#/bookings/${bk.id}`);
    await t.post(`/api/bookings/${bk.id}/pay`, t.client.id, { agreeTerms: true, card: '4242424242424242' });
    const receipt = (await t.inbox('client@example.com')).find((m) => m.subject.startsWith('Receipt:'))!;
    expect(receipt.subject).toBe(`Receipt: ${t.prof.name}, May 20`);
    expect(receipt.body).toMatch(/Service fee \(10%\): \$/);
    expect(receipt.body).toMatch(/Total: \$/);
    expect(receipt.body).toMatch(/Cancel more than \d+ days before the date/);
    expect((await t.inbox('pro@example.com')).some((m) => /paid and confirmed/.test(m.subject))).toBe(true);
  });

  it('a busy conversation sends one email until it is read', async () => {
    const t = setup();
    const th = await (await t.post(`/api/profiles/${t.prof.handle}/threads`, t.client.id)).json() as { id: string };
    for (const body of ['Hi!', 'Are you free in May?', 'Also June?']) await t.post(`/api/threads/${th.id}/messages`, t.client.id, { body });
    expect((await t.inbox('pro@example.com')).filter((m) => /New message/.test(m.subject))).toHaveLength(1);
    await t.post('/api/notifications/read', t.pro.id, {});
    await t.post(`/api/threads/${th.id}/messages`, t.client.id, { body: 'One more thing' });
    expect((await t.inbox('pro@example.com')).filter((m) => /New message/.test(m.subject))).toHaveLength(2);
  });

  it('the day before, both sides are reminded once', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-05-10T15:00:00Z'));
    const t = setup();
    const bk = await (await t.post(`/api/bookings?${near}`, t.client.id, { providerHandle: t.prof.handle, serviceId: t.svc.id, packageId: t.svc.packages[0]!.id, eventDate: '2027-05-20', startTime: '18:30', venueId: 'v-ritz' })).json() as { id: string };
    await t.post(`/api/bookings/${bk.id}/accept`, t.pro.id);
    await t.post(`/api/bookings/${bk.id}/pay`, t.client.id, { agreeTerms: true, card: '4242424242424242' });
    vi.setSystemTime(new Date('2027-05-19T13:00:00Z')); // 9 am in Tampa, the day before
    await t.call('/api/meta');
    vi.setSystemTime(new Date('2027-05-19T14:00:00Z'));
    await t.call('/api/meta');
    expect((await t.inbox('client@example.com')).filter((m) => m.subject.startsWith('Tomorrow at 6:30 PM:'))).toHaveLength(1);
    expect((await t.inbox('pro@example.com')).filter((m) => m.subject.startsWith('Tomorrow'))).toHaveLength(1);
  });

  it('no email without an address', async () => {
    const t = setup();
    setEmail(t.store, t.pro, undefined);
    await t.post(`/api/bookings?${near}`, t.client.id, { providerHandle: t.prof.handle, serviceId: t.svc.id, packageId: t.svc.packages[0]!.id, eventDate: '2027-05-21', venueId: 'v-ritz' });
    setEmail(t.store, t.pro, 'pro@example.com');
    expect(await t.inbox('pro@example.com')).toEqual([]);
  });

  it('optional emails can be turned off in settings; booking emails always go', async () => {
    const t = setup();
    const item = t.store.portfolio.find((i) => i.profileId === t.prof.id)!;
    await t.post(`/api/portfolio/${item.id}/comments`, t.client.id, { body: 'Great light.' });
    const comment = (await t.inbox('pro@example.com')).find((m) => /commented/.test(m.subject))!;
    expect(comment.body).toMatch(/Turn them off: https:\/\/tt\.example\.com\/#\/email-off\?a=.*&t=[0-9a-f]{32}&topic=activity/);
    expect((await (await t.call('/api/me/email', { as: t.pro.id })).json())).toEqual({ email: 'pro@example.com', messages: true, activity: true });
    await t.call('/api/me/email', { method: 'PUT', as: t.pro.id, body: JSON.stringify({ messages: false, activity: false }) });
    await t.post(`/api/portfolio/${item.id}/comments`, t.client.id, { body: 'Again.' });
    const th = await (await t.post(`/api/profiles/${t.prof.handle}/threads`, t.client.id)).json() as { id: string };
    await t.post(`/api/threads/${th.id}/messages`, t.client.id, { body: 'Hi' });
    const bk = await (await t.post(`/api/bookings?${near}`, t.client.id, { providerHandle: t.prof.handle, serviceId: t.svc.id, packageId: t.svc.packages[0]!.id, eventDate: '2027-08-17', venueId: 'v-ritz' })).json() as { id: string };
    const subjects = (await t.inbox('pro@example.com')).map((m) => m.subject);
    expect(subjects.filter((x) => /commented|New message/.test(x))).toHaveLength(1); // only the first comment
    const booking = (await t.inbox('pro@example.com')).find((m) => /asked to book/.test(m.subject))!;
    expect(booking.body).not.toMatch(/Turn them off/);
    expect(bk.id).toBeTruthy();
  });

  it('the turn-off link works with its token only, without signing in', async () => {
    const t = setup();
    const item = t.store.portfolio.find((i) => i.profileId === t.prof.id)!;
    await t.post(`/api/portfolio/${item.id}/comments`, t.client.id, { body: 'Nice.' });
    const link = new URL(/Turn them off: (\S+)/.exec((await t.inbox('pro@example.com'))[0]!.body)![1]!.replace('/#/', '/'));
    const q: Record<string, string> = {}; link.searchParams.forEach((v, k) => { q[k] = v; });
    const off = (body: unknown) => t.call('/api/email/off', { method: 'POST', body: JSON.stringify(body) });
    expect((await off({ ...q, t: '0'.repeat(32) })).status).toBe(400);
    expect((await off({ ...q, a: t.client.id })).status).toBe(400);
    expect(t.pro.emailOff ?? []).toEqual([]);
    expect((await off(q)).status).toBe(200);
    expect(t.pro.emailOff).toEqual(['activity']);
  });

  it('the HTML version escapes what people typed', () => {
    const m = noticeMail('x@example.com', 'New message from <script>alert(1)</script>', 'https://tt.example.com/#/inbox/1');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('color-scheme');
  });
});
