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
  client.email = 'client@example.com';
  const prof = [...store.profiles.values()].find((p) => p.ownerAccountId !== client.id && store.services.some((x) => x.profileId === p.id && x.packages.length && x.kind !== 'lesson'))!;
  const svc = store.services.find((x) => x.profileId === prof.id && x.packages.length && x.kind !== 'lesson')!;
  const pro = store.accounts.get(prof.ownerAccountId)!; pro.email = 'pro@example.com';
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
    await t.post(`/api/bookings/${bk.id}/pay`, t.client.id, { card: '4242424242424242' });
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
    await t.post(`/api/bookings/${bk.id}/pay`, t.client.id, { card: '4242424242424242' });
    vi.setSystemTime(new Date('2027-05-19T13:00:00Z')); // 9 am in Tampa, the day before
    await t.call('/api/meta');
    vi.setSystemTime(new Date('2027-05-19T14:00:00Z'));
    await t.call('/api/meta');
    expect((await t.inbox('client@example.com')).filter((m) => m.subject.startsWith('Tomorrow at 6:30 PM:'))).toHaveLength(1);
    expect((await t.inbox('pro@example.com')).filter((m) => m.subject.startsWith('Tomorrow'))).toHaveLength(1);
  });

  it('no email without an address, and none yet for comments', async () => {
    const t = setup();
    t.pro.email = undefined;
    await t.post(`/api/bookings?${near}`, t.client.id, { providerHandle: t.prof.handle, serviceId: t.svc.id, packageId: t.svc.packages[0]!.id, eventDate: '2027-05-21', venueId: 'v-ritz' });
    t.pro.email = 'pro@example.com';
    const item = t.store.portfolio.find((i) => i.profileId === t.prof.id)!;
    await t.post(`/api/portfolio/${item.id}/comments`, t.client.id, { body: 'Great light.' });
    expect(await t.inbox('pro@example.com')).toEqual([]);
  });

  it('the HTML version escapes what people typed', () => {
    const m = noticeMail('x@example.com', 'New message from <script>alert(1)</script>', 'https://tt.example.com/#/inbox/1');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('color-scheme');
  });
});
