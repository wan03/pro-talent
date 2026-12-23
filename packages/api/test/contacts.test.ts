// Contact details in messages (J, 2026-12-23: P6): hidden from the other person until the two have a paid booking,
// with a note saying why; the words are kept as written, so they show once it's paid.
import { describe, expect, it } from 'vitest';
import { maskContacts, TAMPA } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { buildSeed } from '../src/seed/people.ts';

const near = `near=${TAMPA.lat},${TAMPA.lng}`;
const words = { phone: '[p]', email: '[e]' };

describe('finding contact details', () => {
  it('hides US phone numbers written the usual ways, and emails', () => {
    for (const s of ['813-555-0142', '(813) 555 0142', '813.555.0142', '+1 813 555 0142', '8135550142', 'me@example.com', 'first.last+gigs@example.com'])
      expect(maskContacts(`call ${s} please`, words), s).toEqual({ text: `call ${s.includes('@') ? '[e]' : '[p]'} please`, found: true });
  });
  it('leaves prices, dates, times, zip codes and counts alone', () => {
    for (const s of ['$1,500 for 4 hours', '12/31/2026 at 8:00-11:00', 'zip 33602', 'order 1234567', '20261231', '$2000000000', '300 guests in 2027'])
      expect(maskContacts(s, words), s).toEqual({ text: s, found: false });
  });
});

describe('contact details in a conversation', () => {
  it('the other side sees them hidden until a booking is paid; the writer is told; then everyone sees them', async () => {
    const store = buildSeed();
    const app = createApp(store);
    const call = (path: string, init: RequestInit & { as?: string; json?: unknown; lang?: string } = {}) => {
      const headers = new Headers(init.headers);
      if (init.as) headers.set('x-demo-account', init.as);
      if (init.lang) headers.set('x-lang', init.lang);
      const body = init.json !== undefined ? JSON.stringify(init.json) : init.body;
      if (body) headers.set('content-type', 'application/json');
      return app.request(path, { ...init, body, headers }, { LOCAL_RADIUS_MI: '40' });
    };
    const hirer = [...store.accounts.values()].find((a) => a.displayName.includes('hiring in Tampa'))!.id;
    // Someone the hirer has never booked.
    const svc = store.services.find((x) => x.packages.length && x.kind !== 'lesson' && !x.packages.some((p) => p.hourly)
      && !store.bookings.where('provider_profile_id', x.profileId).some((b) => b.requesterAccountId === hirer))!;
    const prof = store.profiles.get(svc.profileId)!;
    const pro = prof.ownerAccountId;
    const th = (await (await call(`/api/profiles/${prof.handle}/threads?${near}`, { method: 'POST', as: hirer })).json()) as { id: string };
    const sent = (await (await call(`/api/threads/${th.id}/messages`, { method: 'POST', as: hirer, json: { body: 'Text me at 813-555-0142 or me@example.com' } })).json()) as { body: string; contactHidden?: string };
    expect(sent).toMatchObject({ body: 'Text me at 813-555-0142 or me@example.com', contactHidden: 'from_them' });
    type M = { body: string; contactHidden?: string; kind: string };
    const read = async (as: string, lang = 'en') => ((await (await call(`/api/threads/${th.id}/messages`, { as, lang })).json()) as M[]).filter((m) => m.kind === 'text').at(-1)!;
    expect(await read(pro)).toMatchObject({ body: 'Text me at [number hidden] or [email hidden]', contactHidden: 'from_you' });
    expect((await read(pro, 'es')).body).toBe('Text me at [número oculto] or [correo oculto]');
    expect(await read(hirer)).toMatchObject({ body: 'Text me at 813-555-0142 or me@example.com', contactHidden: 'from_them' });
    const list = (await (await call('/api/threads', { as: pro })).json()) as { id: string; last: M | null }[];
    expect(list.find((x) => x.id === th.id)!.last!.body).not.toContain('555');
    // A paid booking between them shows everything, earlier messages too.
    const b = (await (await call(`/api/bookings?${near}`, { method: 'POST', as: hirer, json: { providerHandle: prof.handle, serviceId: svc.id, packageId: svc.packages[0]!.id, eventDate: '2027-06-12', eventPoint: prof.point } })).json()) as { id: string };
    expect((await read(pro)).contactHidden).toBe('from_you'); // asked, not paid
    expect((await call(`/api/bookings/${b.id}/accept`, { method: 'POST', as: pro })).status).toBe(200);
    expect((await call(`/api/bookings/${b.id}/pay`, { method: 'POST', as: hirer, json: { agreeTerms: true, card: '4242424242424242' } })).status).toBe(200);
    const after = await read(pro);
    expect(after.body).toContain('813-555-0142');
    expect(after.contactHidden).toBeUndefined();
  });
});
