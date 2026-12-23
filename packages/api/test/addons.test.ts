// Add-ons (J, 2026-12-23): priced extras on a service that a client adds to any package; each is the talent's money,
// like the package, with our fee on top.
import { describe, expect, it } from 'vitest';
import { PLATFORM_FEE_PCT, TAMPA, type PriceBreakdown, type ProfileFull } from '@tt/contract';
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
  const svc = store.services.find((x) => x.addOns?.some((a) => a.multi) && x.addOns.some((a) => !a.multi) && !x.packages.some((p) => p.hourly))!;
  const prof = store.profiles.get(svc.profileId)!;
  const pkg = svc.packages[0]!;
  const multi = svc.addOns!.find((a) => a.multi)!;
  const one = svc.addOns!.find((a) => !a.multi)!;
  const req = (x: Record<string, unknown> = {}) => ({ providerHandle: prof.handle, serviceId: svc.id, packageId: pkg.id, eventDate: '2027-05-08', eventPoint: prof.point, ...x });
  const preview = (x?: Record<string, unknown>) => call(`/api/bookings/preview?${near}`, { method: 'POST', json: req(x) });
  return { store, call, hirer, svc, prof, pkg, multi, one, req, preview };
}

describe('add-ons', () => {
  it('each picked add-on is a line; the talent gets it and our fee is on top', async () => {
    const t = setup();
    const base = ((await (await t.preview()).json()) as { price: PriceBreakdown }).price;
    const r = await t.preview({ addOns: [{ id: t.multi.id, qty: 2 }, { id: t.one.id, qty: 5 }] });
    const p = ((await r.json()) as { price: PriceBreakdown }).price;
    const extras = t.multi.priceCents * 2 + t.one.priceCents; // a one-off add-on counts once
    expect(p.lines.filter((x) => x.kind === 'addon').map((x) => [x.label, x.amountCents])).toEqual([[`${t.multi.name} × 2`, t.multi.priceCents * 2], [t.one.name, t.one.priceCents]]);
    expect(p.providerCents).toBe(base.providerCents + extras);
    expect(p.platformFeeCents).toBe(Math.round(((base.providerCents + extras) * PLATFORM_FEE_PCT) / 100));
    expect(lineLabel('es', p.lines.find((x) => x.kind === 'addon')!)).toBe(`${t.multi.name} × 2`);
  });

  it("refuses an add-on that isn't this service's, and quotes take none", async () => {
    const t = setup();
    const r = await t.preview({ addOns: [{ id: 'add-elsewhere-0', qty: 1 }] });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe('addon_not_found');
    if (t.svc.pricingMode === 'both') {
      const q = (await (await t.preview({ packageId: undefined, addOns: [{ id: t.one.id, qty: 1 }] })).json()) as { price: PriceBreakdown | null };
      expect(q.price).toBeNull();
    }
  });

  it('a booking keeps what was added and charges for it', async () => {
    const t = setup();
    const res = await t.call(`/api/bookings?${near}`, { method: 'POST', as: t.hirer, json: t.req({ addOns: [{ id: t.one.id, qty: 1 }] }) });
    expect(res.status).toBe(201);
    const b = (await res.json()) as { price: PriceBreakdown };
    expect(b.price.lines.some((x) => x.kind === 'addon' && x.refId === t.one.id)).toBe(true);
  });

  it('the talent edits add-ons: kept ones keep their id, new ones get a fresh one; lessons have none', async () => {
    const t = setup();
    const owner = t.prof.ownerAccountId;
    const cat = t.store.categories.find((c) => c.id === t.svc.categoryId)!.slug;
    const edit = (addOns: unknown[], extra: Record<string, unknown> = {}) => ({ categorySlug: cat, title: t.svc.title, description: '', pricingMode: 'packages', fromCents: 0, attributes: {},
      packages: t.svc.packages.map((x) => ({ name: x.name, priceCents: x.priceCents, durationMin: x.durationMin, includes: x.includes })), addOns, ...extra });
    const put = (json: unknown) => t.call(`/api/me/profiles/${t.prof.handle}/services/${t.svc.id}`, { method: 'PUT', as: owner, json });
    const res = await put(edit([{ id: t.one.id, name: 'Renamed', priceCents: 9900 }, { id: 'made-up', name: 'Drone shots', priceCents: 20000, multi: false }]));
    expect(res.status).toBe(200);
    const saved = ((await res.json()) as ProfileFull).services.find((x) => x.id === t.svc.id)!.addOns!;
    expect(saved[0]).toEqual({ id: t.one.id, name: 'Renamed', priceCents: 9900 });
    expect(saved[1]!.id).not.toBe('made-up');
    expect(t.svc.addOns!.map((x) => x.id)).not.toContain(saved[1]!.id);
    expect((await put(edit([], { pricingMode: 'packages' }))).status).toBe(200);
    expect(t.store.services.find((x) => x.id === t.svc.id)!.addOns).toBeUndefined();
    expect((await put(edit([{ name: 'x', priceCents: 100 }], { kind: 'lesson', lesson: { level: 'Beginner', ages: 'Adults', where: ['studio'] } }))).status).toBe(400);
  });
});
