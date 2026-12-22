import { setEmail } from '../src/store.ts';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';

const near = 'near=27.9506,-82.4572';
function setup() {
  const store = buildSeed();
  const app = createApp(store);
  const admin = [...store.accounts.values()].find((a) => a.isAdmin)!;
  const env = { LOCAL_RADIUS_MI: '40', PUBLIC_URL: 'https://tt.example.com' };
  const call = (path: string, init: RequestInit & { as?: string; cookie?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    if (init.cookie) headers.set('cookie', init.cookie);
    if (init.body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, headers }, env);
  };
  const post = (path: string, as: string, body: unknown = {}) => call(path, { method: 'POST', as, body: JSON.stringify(body) });
  const inbox = async (email: string) => ((await (await call('/api/admin/outbox', { as: admin.id })).json()) as { to: string; subject: string; body: string }[]).filter((m) => m.to === email);
  const codeFor = async (email: string) => /\b(\d{6})\b/.exec((await inbox(email))[0]!.subject)![1]!;
  /** Join with the email-code flow and return the session cookie. */
  const join = async (email: string, offer?: unknown) => {
    await call('/api/auth/code', { method: 'POST', body: JSON.stringify({ email }) });
    const r = await call('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email, code: await codeFor(email), signup: { displayName: 'Rosa Test', frontend: 'pro', adult: true, ...(offer ? { offer } : {}) } }) });
    const made = await r.json() as { id: string; profile: { handle: string } | null };
    return { ...made, cookie: /tt_s=[^;]+/.exec(r.headers.get('set-cookie')!)![0] };
  };
  const client = [...store.accounts.values()].find((a) => a.displayName.includes('hiring in Tampa'))!;
  const prof = [...store.profiles.values()].find((p) => p.ownerAccountId !== client.id && store.services.some((x) => x.profileId === p.id && x.packages.length && x.kind !== 'lesson'))!;
  const svc = store.services.find((x) => x.profileId === prof.id && x.packages.length && x.kind !== 'lesson')!;
  const pro = store.accounts.get(prof.ownerAccountId)!;
  const book = async (date: string) => (await (await post(`/api/bookings?${near}`, client.id, { providerHandle: prof.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: date, venueId: 'v-ritz' })).json()) as { id: string };
  return { store, call, post, inbox, codeFor, join, client, pro, prof, svc, book };
}

describe('your data', () => {
  it('download has your things and nobody else\'s email or secrets', async () => {
    const t = setup();
    setEmail(t.store, t.client, 'client@example.com'); setEmail(t.store, t.pro, 'pro@example.com');
    const bk = await t.book('2027-08-17');
    const th = await (await t.post(`/api/profiles/${t.prof.handle}/threads`, t.client.id)).json() as { id: string };
    await t.post(`/api/threads/${th.id}/messages`, t.client.id, { body: 'Do you do sunsets?' });
    await t.post(`/api/profiles/${t.prof.handle}/recommendations`, t.client.id, { body: 'Lovely to work with.' });
    const r = await t.call('/api/me/export', { as: t.client.id });
    expect(r.headers.get('content-disposition')).toMatch(/attachment; filename="tampatalent-data-\d{4}-\d{2}-\d{2}\.json"/);
    const text = await r.text(); const d = JSON.parse(text);
    expect(d.account.email).toBe('client@example.com');
    expect(d.bookingsYouMade.map((b: { id: string }) => b.id)).toContain(bk.id);
    expect(d.conversations.find((c: { id: string }) => c.id === th.id).messages).toContainEqual(expect.objectContaining({ from: 'You', body: 'Do you do sunsets?' }));
    expect(d.recommendationsYouWrote[0].body).toBe('Lovely to work with.');
    expect(text).not.toContain('pro@example.com');
    expect(text).not.toMatch(/authorAccountId|unsubToken|codeHash|tokenHash/);
    expect((await t.call('/api/me/export')).status).toBe(401);
  });

  it('delete waits while money is open, and says why', async () => {
    const t = setup();
    const bk = await t.book('2027-08-17');
    await t.post(`/api/bookings/${bk.id}/accept`, t.pro.id);
    await t.post(`/api/bookings/${bk.id}/pay`, t.client.id, { agreeTerms: true, card: '4242424242424242' });
    const r = await t.post('/api/me/delete', t.client.id, { confirm: 'DELETE' });
    expect(r.status).toBe(409);
    expect((await r.json() as { message: string }).message).toMatch(/1 paid booking is still open/);
    expect((await (await t.call('/api/me/delete', { as: t.pro.id })).json() as { blockers: string[] }).blockers.join(' ')).toMatch(/paid booking/);
    expect((await t.post('/api/me/delete', t.client.id, { confirm: 'yes' })).status).toBe(400);
    expect(t.client.deletedAt).toBeUndefined();
  });

  it('delete removes the person, keeps what others need without their name, and frees the email', async () => {
    const t = setup();
    const rosa = await t.join('rosa@example.com', { kind: 'person', name: 'Rosa Lens', categorySlug: 'club-dj', headline: 'Open format' });
    const mine = t.store.accounts.get(rosa.id)!;
    const myProf = [...t.store.profiles.values()].find((p) => p.ownerAccountId === rosa.id)!;
    const svc = t.store.services.find((x) => x.profileId === myProf.id)!;
    // Someone asks Rosa for a quote; Rosa recommends someone and keeps a shortlist.
    setEmail(t.store, t.client, 'client@example.com');
    const req = await (await t.post(`/api/bookings?${near}`, t.client.id, { providerHandle: myProf.handle, serviceId: svc.id, packageId: svc.packages[0]?.id, eventDate: '2027-09-03', venueId: 'v-ritz', note: 'Quote please' })).json() as { id: string };
    await t.call(`/api/profiles/${t.prof.handle}/recommendations`, { method: 'POST', cookie: rosa.cookie, body: JSON.stringify({ body: 'Great sound.' }) });
    const before = (await t.call(`/api/profiles/${myProf.handle}`)).status;
    expect(before).toBe(200);

    const r = await t.call('/api/me/delete', { method: 'POST', cookie: rosa.cookie, body: JSON.stringify({ confirm: 'DELETE' }) });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/tt_s=;/);
    // Signed out everywhere, and the account can't be named any more.
    expect((await (await t.call('/api/me', { cookie: rosa.cookie })).json() as { account: unknown }).account).toBeNull();
    expect((await (await t.call('/api/me', { as: rosa.id })).json() as { account: unknown }).account).toBeNull();
    // Nothing personal left.
    expect(mine).toMatchObject({ displayName: 'Deleted account', homePoint: null });
    expect(mine.email).toBeUndefined();
    expect(myProf).toMatchObject({ name: 'Deleted profile', headline: '', about: '', status: 'hidden', avatarUrl: null });
    expect((await t.call(`/api/profiles/rosa-lens`)).status).toBe(404);
    // The open request ended and the client was told.
    expect(t.store.bookings.get(req.id)!.status).toBe('cancelled');
    expect((await t.inbox('client@example.com')).some((m) => /closed their account/.test(m.subject))).toBe(true);
    // What Rosa wrote in public stays, without a name.
    const recs = (await (await t.call(`/api/profiles/${t.prof.handle}/reviews`)).json() as { recommendations: { authorName: string; body: string }[] }).recommendations;
    expect(recs.find((x) => x.body === 'Great sound.')!.authorName).toBe('Deleted account');
    // The email can make a new account.
    const again = await t.join('rosa@example.com');
    expect(again.id).not.toBe(rosa.id);
  });

  it('team accounts are not deleted from here', async () => {
    const t = setup();
    const admin = [...t.store.accounts.values()].find((a) => a.isAdmin)!;
    expect((await t.post('/api/me/delete', admin.id, { confirm: 'DELETE' })).status).toBe(400);
  });

  it('changing email needs a code from the new inbox, and tells the old one', async () => {
    const t = setup();
    const rosa = await t.join('rosa@example.com');
    const as = { cookie: rosa.cookie };
    const ask = (email: string) => t.call('/api/me/email/change', { method: 'POST', ...as, body: JSON.stringify({ email }) });
    const verify = (email: string, code: string) => t.call('/api/me/email/verify', { method: 'POST', ...as, body: JSON.stringify({ email, code }) });
    expect((await ask('rosa@example.com')).status).toBe(400);
    expect((await ask('Rosa.New@example.com')).status).toBe(200);
    expect((await t.inbox('rosa.new@example.com'))[0]!.body).toMatch(/use this email for their TampaTalent account/);
    expect((await verify('rosa.new@example.com', '000000')).status).toBe(400);
    const code = await t.codeFor('rosa.new@example.com');
    expect(await (await verify('rosa.new@example.com', code)).json()).toEqual({ email: 'rosa.new@example.com' });
    expect((await verify('rosa.new@example.com', code)).status).toBe(400); // a code works once
    expect((await t.inbox('rosa@example.com')).some((m) => /email was changed/.test(m.subject) && m.body.includes('rosa.new@example.com'))).toBe(true);
    // Signing in now uses the new email.
    expect((await (await t.call('/api/me/email', as)).json() as { email: string }).email).toBe('rosa.new@example.com');
    // An email another account uses is refused, but only after the code (asking says nothing).
    await t.join('taken@example.com');
    expect((await ask('taken@example.com')).status).toBe(200);
    const taken = /\b(\d{6})\b/.exec((await t.inbox("taken@example.com"))[0]!.subject)![1]!;
    expect((await verify('taken@example.com', taken)).status).toBe(409);
  });
});
