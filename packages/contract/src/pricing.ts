import type { AddOn, BookingLine, Cents, Deal, Package, PriceBreakdown, RentalItem, TravelOffer, TravelPolicy } from './types.ts';

/** The least a package costs, for "from" prices and budget filters: the minimum hours of an hourly one, one lesson
 * of a pack. */
export const packageFrom = (p: Pick<Package, 'priceCents' | 'hourly' | 'lesson'>): Cents =>
  p.hourly ? p.priceCents * p.hourly.minHours : p.lesson ? Math.round(p.priceCents / p.lesson.count) : p.priceCents;

/** Fiverr-style service fee paid by the requester on top of the talent's price. */
export const PLATFORM_FEE_PCT = 10;
/** Our cut on flight + hotel booked through us. Placeholder until the Concourse rates are known. */
export const TRIP_FEE_PCT = 5;

const pct = (amount: Cents, p: number): Cents => Math.round((amount * p) / 100);

export interface PriceInput {
  /** The package chosen, or a quoted amount for quote requests. */
  pkg?: Pick<Package, 'id' | 'name' | 'priceCents' | 'hourly'>;
  quoteCents?: Cents;
  quantity?: number;
  travel?: {
    policy: TravelPolicy;
    distanceMi: number;
    choice: 'client_covers' | 'self_covered' | 'none';
  };
  rentals?: { item: Pick<RentalItem, 'id' | 'name' | 'dayPriceCents'>; days: number }[];
  /** Extras picked from the service's add-ons; each is the talent's, like the package. */
  addOns?: { addOn: AddOn; qty: number }[];
  deal?: Pick<Deal, 'id' | 'kind' | 'title' | 'terms'>;
  requesterIsMember?: boolean;
  trip?: TravelOffer;
}

/**
 * One function every front end and both backends use, so a price never differs between screens.
 * Order: service (x quantity, with the self-covered uplift) → add-ons → deal → travel fee → rentals → our fee → trip.
 */
export function priceBooking(i: PriceInput): PriceBreakdown {
  const lines: BookingLine[] = [];
  const qty = Math.max(1, Math.floor(i.quantity ?? 1));

  let unit: Cents;
  if (i.pkg) unit = i.pkg.priceCents;
  else if (i.quoteCents != null) unit = i.quoteCents;
  else throw new Error('priceBooking needs a package or a quote');

  const selfCovered = i.travel?.choice === 'self_covered' && i.travel.distanceMi > i.travel.policy.freeRadiusMi;
  if (selfCovered) unit += pct(unit, i.travel!.policy.selfCoveredUpliftPct);

  const service = unit * qty;
  lines.push({
    kind: i.pkg ? 'package' : 'quote',
    label: `${i.pkg ? i.pkg.name : 'Quoted price'}${i.pkg?.hourly ? `, ${qty} hour${qty > 1 ? 's' : ''}` : qty > 1 ? ` × ${qty}` : ''}${selfCovered ? ' (travel included)' : ''}`,
    amountCents: service,
    refId: i.pkg?.id,
    of: { n: qty, ...(i.pkg ? { name: i.pkg.name } : {}), ...(i.pkg?.hourly ? { hourly: true } : {}), ...(selfCovered ? { travelIncluded: true } : {}) },
  });

  let extras: Cents = 0;
  for (const x of i.addOns ?? []) {
    const n = x.addOn.multi ? Math.max(1, Math.floor(x.qty)) : 1;
    const amt = x.addOn.priceCents * n;
    extras += amt;
    lines.push({ kind: 'addon', label: n > 1 ? `${x.addOn.name} × ${n}` : x.addOn.name, amountCents: amt, refId: x.addOn.id, of: { n, name: x.addOn.name } });
  }

  let discount: Cents = 0;
  if (i.deal) {
    const t = i.deal.terms;
    if (i.deal.kind === 'bundle' && t.buy && t.pay != null && qty >= t.buy) {
      discount = unit * (t.buy - t.pay) * Math.floor(qty / t.buy);
    } else if (i.deal.kind === 'percent_off' && t.pct) {
      discount = pct(service, t.pct);
    } else if (i.deal.kind === 'member_only' && t.pct && i.requesterIsMember) {
      discount = pct(service, t.pct);
    }
    if (discount > 0) lines.push({ kind: 'deal_discount', label: i.deal.title, amountCents: -discount, refId: i.deal.id });
  }

  let travelFee: Cents = 0;
  if (i.travel?.choice === 'client_covers') {
    const extra = Math.max(0, i.travel.distanceMi - i.travel.policy.freeRadiusMi);
    if (extra > 0) {
      travelFee = i.travel.policy.flatFeeCents + Math.round(extra * i.travel.policy.feePerMiCents);
      lines.push({ kind: 'travel_fee', label: `Travel (${Math.round(i.travel.distanceMi)} mi)`, amountCents: travelFee, of: { n: Math.round(i.travel.distanceMi) } });
    }
  }

  let rentals: Cents = 0;
  for (const r of i.rentals ?? []) {
    const days = Math.max(1, Math.floor(r.days));
    const amt = r.item.dayPriceCents * days;
    rentals += amt;
    lines.push({ kind: 'rental', label: `${r.item.name} × ${days} day${days > 1 ? 's' : ''}`, amountCents: amt, refId: r.item.id, of: { n: days, name: r.item.name } });
  }

  const providerCents = service + extras - discount + travelFee + rentals;
  let platformFeeCents = pct(providerCents, PLATFORM_FEE_PCT);
  lines.push({ kind: 'platform_fee', label: `Service fee (${PLATFORM_FEE_PCT}%)`, amountCents: platformFeeCents, of: { n: PLATFORM_FEE_PCT } });

  let tripCents: Cents = 0;
  if (i.trip && i.travel?.choice === 'client_covers') {
    const hotel = i.trip.hotelCents * i.trip.nights;
    tripCents = i.trip.flightCents + hotel;
    lines.push({ kind: 'flight', label: 'Flight (round trip)', amountCents: i.trip.flightCents, of: {} });
    lines.push({ kind: 'hotel', label: `Hotel × ${i.trip.nights} night${i.trip.nights > 1 ? 's' : ''}`, amountCents: hotel, of: { n: i.trip.nights } });
    const cut = pct(tripCents, TRIP_FEE_PCT);
    platformFeeCents += cut;
    lines.push({ kind: 'platform_fee', label: `Trip booking fee (${TRIP_FEE_PCT}%)`, amountCents: cut, of: { n: TRIP_FEE_PCT, trip: true } });
  }

  return { lines, providerCents, platformFeeCents, tripCents, totalCents: providerCents + platformFeeCents + tripCents };
}

export const dollars = (c: Cents): string =>
  (c < 0 ? '−' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: Math.abs(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
