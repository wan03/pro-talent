// Hourly packages (J, 2026-12-23): a rate per hour with a minimum; the client picks the hours, which are the
// booking's quantity, so pricing, deals and payouts work as for any package.
import { describe, expect, it } from 'vitest';
import { MAX_HOURS, TAMPA, type PriceBreakdown, type ProfileFull } from '@tt/contract';
import { createApp } from '../src/app.ts';
import { lineLabel } from '../src/i18n.ts';
import { buildSeed } from '../src/seed/people.ts';

const near = `near=${TAMPA.lat},${TAMPA.lng}`;

function setup() {
  const store = buildSeed();
  const app = createApp(store);
  const call = (path: string, init: RequestInit & { as?: string; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.as) headers.set('x-demo-account', init.as);
    const body = init.json !== undefined ? JSON.stringify(init.json) : init.body;
    if (body) headers.set('content-type', 'application/json');
    return app.request(path, { ...init, body, headers }, { LOCAL_RADIUS_MI: '40' });
  };
  const hirer = [...store.accounts.values()].find((a) => a.displayName.includes('hiring in Tampa'))!.id;
  // A bartender whose first package is by the hour (the seed's).
  const svc = store.services.find((x) => x.packages[0]?.hourly && store.categories.find((c) => c.id === x.categoryId)?.slug === 'bartending')!;
  const prof = store.profiles.get(svc.profileId)!;
  const pkg = svc.packages[0]!;
  const req = (x: Record<string, unknown> = {}) => ({ providerHandle: prof.handle, serviceId: svc.id, packageId: pkg.id, eventDate: '2027-04-10', venueId: 'v-ritz', ...x });
  const preview = (x?: Record<string, unknown>) => call(`/api/bookings/preview?${near}`, { method: 'POST', json: req(x) });
  return { store, call, hirer, svc, prof, pkg, req, preview };
}

describe('hourly packages', () => {
  it('prices the hours picked, starting at the minimum', async () => {
    const t = setup();
    const min = t.pkg.hourly!.minHours;
    const at = async (hours?: number) => ((await (await t.preview(hours === undefined ? {} : { hours })).json()) as { price: PriceBreakdown }).price;
    const first = (await at()).lines[0]!;
    expect(first).toMatchObject({ kind: 'package', amountCents: t.pkg.priceCents * min, of: { n: min, hourly: true } });
    const four = (await at(min + 1)).lines[0]!;
    expect(four.amountCents).toBe(t.pkg.priceCents * (min + 1));
    expect(four.label).toBe(`${t.pkg.name}, ${min + 1} hours`);
    expect(lineLabel('es', four)).toBe(`${t.pkg.name}, ${min + 1} horas`);
  });

  it('refuses fewer than the minimum, part hours and more than the most', async () => {
    const t = setup();
    const min = t.pkg.hourly!.minHours;
    for (const hours of [min - 1, min + 0.5, MAX_HOURS + 1]) {
      const r = await t.preview({ hours });
      expect(r.status, String(hours)).toBe(400);
      expect(((await r.json()) as { error: string }).error).toBe('hours_out_of_range');
    }
  });

  it('a booking keeps the hours, and the price the client pays is for them', async () => {
    const t = setup();
    const min = t.pkg.hourly!.minHours;
    const r = await t.call(`/api/bookings?${near}`, { method: 'POST', as: t.hirer, json: t.req({ hours: min + 2 }) });
    expect(r.status).toBe(201);
    const b = (await r.json()) as { id: string; hours: number; price: PriceBreakdown };
    expect(b.hours).toBe(min + 2);
    expect(b.price.lines[0]!.amountCents).toBe(t.pkg.priceCents * (min + 2));
    expect(t.store.bookings.get(b.id)!.quantity).toBe(min + 2);
  });

  it('the talent sets a rate and a minimum; "from" is the minimum spend; lessons stay per lesson', async () => {
    const t = setup();
    const owner = t.prof.ownerAccountId;
    const edit = (packages: unknown[], kind = 'gig') => ({ categorySlug: 'bartending', title: 'Bartending', description: '', pricingMode: 'packages', fromCents: 0, attributes: {}, packages, kind,
      ...(kind === 'lesson' ? { lesson: { level: 'Beginner', ages: 'Adults', where: ['studio'] } } : {}) });
    const put = (json: unknown) => t.call(`/api/me/profiles/${t.prof.handle}/services/${t.svc.id}`, { method: 'PUT', as: owner, json });
    const res = await put(edit([{ name: 'By the hour', priceCents: 5000, durationMin: 120, includes: [], hourly: { minHours: 4 } }, { name: 'Full bar', priceCents: 15000, durationMin: 300, includes: [] }]));
    expect(res.status).toBe(200);
    const saved = ((await res.json()) as ProfileFull).services.find((x) => x.id === t.svc.id)!;
    expect(saved.packages[0]).toMatchObject({ hourly: { minHours: 4 }, durationMin: null, priceCents: 5000 });
    expect(saved.packages[1]!.hourly).toBeUndefined();
    expect(saved.fromCents).toBe(15000); // 4 hours at $50 is $200; the full bar is $150
    expect((await put(edit([{ name: 'One lesson', priceCents: 5000, durationMin: 60, includes: [], lesson: { type: 'single', count: 1 }, hourly: { minHours: 2 } }], 'lesson'))).status).toBe(400);
    expect((await put(edit([{ name: 'By the hour', priceCents: 5000, durationMin: null, includes: [], hourly: { minHours: MAX_HOURS + 1 } }]))).status).toBe(400);
  });
});
