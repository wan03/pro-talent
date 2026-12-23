// Request a booking: details on the left, the live price on the right (what they get, our fee, the trip).
// i18n: done
import { t, tData, tn } from './i18n.tsx';
import { moment, useWhere } from './feedback.tsx';
import { useEffect, useState } from 'preact/hooks';
import type { BookingLine, BookingRequest, ProfileFull } from '@tt/contract/core';
import { act, get, say, track, type Preview } from './api.ts';
import { go, href, useRoute, useSession } from './app.tsx';
import { Avatar, Loading, Problem, date, money, useLoad } from './parts.tsx';
import { Calendar } from './calendar.tsx';
import { INSTANT_HOLD_HOURS, LESSON_WHERE, MAX_ADDON_QTY, MAX_HOURS } from '@tt/contract/core';
import { clockTime, isLesson, optionLine } from './lessons.tsx';

const tomorrowPlus = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
/** The day they searched for ("DJ this Saturday"), if it's still ahead. */
const searchedDay = () => { try { const d = sessionStorage.getItem('tt.date'); return d && d >= tomorrowPlus(0) ? d : null; } catch { return null; } };

export function BookScreen({ handle }: { handle: string }) {
  const s = useSession();
  const { query } = useRoute();
  const p = useLoad(() => get.profile(handle), [handle]);
  if (p.loading) return <Loading />;
  if (p.error) return <Problem error={p.error} />;
  if (p.data!.access === 'preview') { go(`/p/${handle}`); return null; }
  if (!s.me.account) return <SignInFirst handle={handle} />;
  return <BookForm p={p.data as ProfileFull} serviceId={query.get('service')} packageId={query.get('package')} classId={query.get('class')} />;
}

function SignInFirst({ handle }: { handle: string }) {
  return (
    <div class="narrow">
      <h1>{t('Join to send a request')}</h1>
      <p class="muted">{t('Free. One account books talent and, if you want, offers your own work.')}</p>
      <div class="row"><a class="btn" href={href('/join', { next: `/book/${handle}` })}>{t('Join')}</a><a class="btn ghost" href={href('/signin', { next: `/book/${handle}` })}>{t('Sign in')}</a></div>
    </div>
  );
}

function BookForm({ p, serviceId, packageId, classId }: { p: ProfileFull; serviceId: string | null; packageId: string | null; classId: string | null }) {
  const s = useSession();
  const cls = classId ? p.classes.find((x) => x.id === classId) : undefined;
  const svc = p.services.find((x) => x.id === (cls?.serviceId ?? serviceId)) ?? p.services[0]!;
  const lesson = isLesson(svc);
  // A lesson request picks a one-to-one option; group classes are booked from a class date.
  const options = lesson && !cls ? svc.packages.filter((x) => x.lesson?.type !== 'group') : svc.packages;
  const asQuote = !lesson && (svc.pricingMode === 'quote' || (svc.pricingMode === 'both' && !packageId));
  const firstPkg = asQuote ? undefined : (options.find((x) => x.id === packageId) ?? options[0]);
  const [r, setR] = useState<BookingRequest>(cls
    ? { providerHandle: p.handle, serviceId: svc.id, classId: cls.id, packageId: cls.packageId, eventDate: cls.date, startTime: cls.startTime, quantity: 1 }
    : {
      providerHandle: p.handle, serviceId: svc.id,
      packageId: firstPkg?.id, ...(firstPkg?.hourly ? { hours: firstPkg.hourly.minHours } : {}),
      eventDate: searchedDay() ?? tomorrowPlus(lesson ? 3 : 14), startTime: lesson ? '18:00' : '20:00', quantity: 1,
    });
  const upd = (x: Partial<BookingRequest>) => setR((o) => ({ ...o, ...x }));
  const pkgName = svc.packages.find((x) => x.id === r.packageId)?.name;
  useWhere({
    screen: 'book',
    label: [cls ? t('Taking a seat') : lesson ? t('Requesting a lesson') : t('Booking request'), p.name, svc.title, cls?.title ?? pkgName ?? (asQuote ? t('custom quote') : '')].filter(Boolean).join(' · '),
    ids: { profileHandle: p.handle, serviceId: svc.id, ...(r.packageId ? { packageId: r.packageId } : {}), ...(cls ? { classId: cls.id } : {}) },
    state: { kind: cls ? 'class seat' : lesson ? 'lesson' : asQuote ? 'quote' : 'package', date: r.eventDate ?? null, seats: r.quantity ?? null, travel: r.travelChoice ?? null },
  });
  const [pv, setPv] = useState<Preview | null>(null);
  const [pvErr, setPvErr] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const av = useLoad(() => get.availability(p.handle), [p.handle]);
  const busyDays = av.data ? new Set(av.data.busy) : null;
  useEffect(() => {
    if (cls || !busyDays || !busyDays.has(r.eventDate)) return;
    let d = r.eventDate; for (let k = 0; k < 60 && busyDays.has(d); k++) d = new Date(new Date(`${d}T12:00:00Z`).getTime() + 864e5).toISOString().slice(0, 10);
    upd({ eventDate: d });
  }, [av.data]);

  useEffect(() => {
    const t = setTimeout(() => act.preview(r).then((x) => { setPv(x); setPvErr(null); }, setPvErr), 200);
    return () => clearTimeout(t);
  }, [JSON.stringify(r)]);

  const submit = async (e: Event) => {
    e.preventDefault();
    setSending(true); setErr('');
    try {
      const b = await act.book(r);
      track(s.brand.frontend, 'booking_request', { handle: p.handle, kind: b.requestKind, lesson: lesson || undefined, seat: !!cls || undefined });
      // A seat or an instant booking needs no accept: straight to paying for it.
      go(`/bookings/${b.id}`, cls || b.instant ? { pay: '1' } : { sent: '1' });
      if (!cls && !b.instant) moment(lesson ? 'lesson-requested' : 'booking-requested', lesson ? t('Sending a lesson request') : t('Sending a booking request'));
    } catch (x) { setErr(say(x)); setSending(false); }
  };

  const pkg = svc.packages.find((x) => x.id === r.packageId);
  const seatsLeft = pv?.seatsLeft ?? (cls ? cls.seats - cls.seatsTaken : null);
  const tampaVenues = s.ref.venues;
  const travelling = pv && pv.distanceMi > p.travel.freeRadiusMi;
  const instant = !cls && !asQuote && !!svc.instantBook;

  return (
    <form class="book" onSubmit={submit}>
      <div class="book-main">
        <a class="back" href={href(`/p/${p.handle}`)}>← {p.name}</a>
        <h1>{cls ? t('Take a seat') : instant ? t('Book now') : lesson ? t('Request a lesson') : asQuote ? t('Ask for a quote') : t('Request booking')}</h1>
        <div class="who"><Avatar name={p.name} url={p.avatarUrl} size={40} /> <b>{p.name}</b> · {svc.title}</div>

        {cls && (
          <fieldset><legend>{t('The class')}</legend>
            <ul class="facts">
              <li><b>{cls.title}</b> · {t('{price} a seat', { price: money(cls.priceCents) })}</li>
              <li>{t('{date} at {time}', { date: date(cls.date), time: clockTime(cls.startTime) })}</li>
              <li>{cls.place}</li>
              {seatsLeft != null && <li>{seatsLeft > 0 ? t('{n} of {total} seats left', { n: seatsLeft, total: cls.seats }) : t('Full')}</li>}
            </ul>
            {pv?.inClass && <p class="good-note">{t('You already have a seat in this class.')} <a href={href(`/bookings/${pv.inClass}`)}>{t('See it')}</a></p>}
            <label class="field"><span>{t('How many seats')}</span><input class="input sm" type="number" min={1} max={Math.max(1, seatsLeft ?? 1)} value={r.quantity} onInput={(e) => upd({ quantity: Math.max(1, Math.min(seatsLeft ?? 1, Number(e.currentTarget.value) || 1)) })} />
              <span class="muted sm">{t('Bringing someone? Take a seat for them too.')}</span></label>
          </fieldset>
        )}

        {!cls && !asQuote && options.length > 0 && (
          <fieldset><legend>{lesson ? t('Lessons') : t('Package')}</legend>
            <div class="pkg-pick">{options.map((x) => (
              <label class={`pkg-opt ${x.id === r.packageId ? 'on' : ''}`}>
                <input type="radio" name="pkg" checked={x.id === r.packageId} onChange={() => upd({ packageId: x.id, hours: x.hourly ? Math.max(x.hourly.minHours, r.hours ?? 0) : undefined })} />
                <b>{x.name}</b><span>{x.hourly ? t('{price}/hour', { price: money(x.priceCents) }) : money(x.priceCents)}</span><span class="muted sm">{lesson ? optionLine(x) : x.includes.slice(0, 2).join(' · ')}</span>
              </label>
            ))}</div>
            {lesson && svc.packages.some((x) => x.lesson?.type === 'group') && <p class="muted sm">{t('Group classes are booked from a class date on')} <a href={href(`/p/${p.handle}`)}>{t('their profile')}</a>.</p>}
            {!lesson && pkg?.hourly && (
              <label class="field"><span>{t('Hours')}</span><input class="input sm" type="number" min={pkg.hourly.minHours} max={MAX_HOURS} required value={r.hours ?? pkg.hourly.minHours}
                onInput={(e) => upd({ hours: Math.max(pkg.hourly!.minHours, Math.min(MAX_HOURS, Math.round(Number(e.currentTarget.value) || pkg.hourly!.minHours))) })} />
                <span class="muted sm">{tn(pkg.hourly.minHours, 'At least {n} hour.', 'At least {n} hours.')}</span></label>
            )}
            {!lesson && pkg && !pkg.hourly && (pkg.durationMin == null || p.deals.some((d) => d.kind === 'bundle')) && (
              <label class="field"><span>{t('How many')}</span><input class="input sm" type="number" min={1} max={50} value={r.quantity} onInput={(e) => upd({ quantity: Math.max(1, Number(e.currentTarget.value) || 1) })} /></label>
            )}
          </fieldset>
        )}

        {!cls && <fieldset><legend>{lesson && pkg?.lesson?.type === 'pack' ? t('First lesson') : t('When')}</legend>
          {lesson && pkg?.lesson?.type === 'pack' && <p class="muted sm">{t('Pick the first lesson. You set the rest together, one at a time, on the booking.')}</p>}
          <div class="row">
            <label class="field"><span>{t('Date')}</span><input class="input" type="date" required min={tomorrowPlus(1)} value={r.eventDate} onInput={(e) => upd({ eventDate: e.currentTarget.value })} /></label>
            {busyDays && <Calendar busy={busyDays} selected={r.eventDate} min={tomorrowPlus(1)} onPick={(d) => upd({ eventDate: d })} label={t('When {name} is free', { name: p.name })} />}
            {pv?.dateBusy && <p class="problem sm">{t("{name} isn't available on that day. Pick a day that isn't crossed out.", { name: p.name })}</p>}
            <label class="field"><span>{t('Start')}</span><input class="input" type="time" value={r.startTime} onInput={(e) => upd({ startTime: e.currentTarget.value || undefined })} /></label>
            {asQuote && <label class="field"><span>{t('Hours')}</span><input class="input sm" type="number" min={1} max={48} value={r.hours ?? ''} onInput={(e) => upd({ hours: Number(e.currentTarget.value) || undefined })} /></label>}
          </div>
        </fieldset>}

        {lesson && !cls && svc.lesson && (
          <fieldset><legend>{t('Where')}</legend>
            <p class="sm">{svc.lesson.where.map((w) => tData(LESSON_WHERE[w])).join(', ')}. {t('Say which in the note below.')}</p>
            {svc.lesson.where.includes('student') && <label class="field"><span>{t('Your address, if they come to you')}</span><input class="input" value={r.address ?? ''} onInput={(e) => upd({ address: e.currentTarget.value || undefined })} placeholder={t('Shared only with them once they accept')} /></label>}
          </fieldset>
        )}

        {!lesson && <fieldset><legend>{t('Where')}</legend>
          <label class="field"><span>{t('Venue')}</span>
            <select class="input" value={r.venueId ?? ''} onChange={(e) => upd({ venueId: e.currentTarget.value || undefined, eventPoint: undefined })}>
              <option value="">{t('Somewhere else / private')}</option>
              {tampaVenues.map((v) => <option value={v.id}>{v.name}{v.areaId ? ` · ${s.areaName(v.areaId)}` : ''}</option>)}
            </select>
          </label>
          {!r.venueId && (
            <>
              <label class="field"><span>{t('Address or area')}</span><input class="input" value={r.address ?? ''} onInput={(e) => upd({ address: e.currentTarget.value || undefined })} placeholder={t('Shared only with them once they accept')} /></label>
              <label class="field"><span>{t('Which area (for travel)')}</span>
                <select class="input" onChange={(e) => { const a = s.ref.areas.find((x) => x.id === e.currentTarget.value); upd({ eventPoint: a?.center }); }}>
                  <option value="">{t('Near me')}</option>
                  {s.ref.areas.map((a) => <option value={a.id}>{a.name} · {s.cityName(a.cityId)}</option>)}
                </select>
              </label>
            </>
          )}
          {travelling && p.travel.travelMode === 'client_covers' && pv && (
            <div class="note">
              {t('{n} miles from {name}. Their travel fee is in the price.', { n: Math.round(pv.distanceMi), name: p.name })}
              {pv.distanceMi >= 150 && <label class="check"><input type="checkbox" checked={!!r.bookTrip} onChange={(e) => upd({ bookTrip: e.currentTarget.checked, travelChoice: 'client_covers' })} /> {t('Book their flight and hotel here too')}</label>}
            </div>
          )}
        </fieldset>}

        {!lesson && !asQuote && !cls && svc.addOns && svc.addOns.length > 0 && (
          <fieldset><legend>{t('Add-ons')}</legend>
            {svc.addOns.map((x) => {
              const picked = r.addOns?.find((y) => y.id === x.id);
              const set = (qty: number | null) => upd({ addOns: [...(r.addOns ?? []).filter((y) => y.id !== x.id), ...(qty ? [{ id: x.id, qty }] : [])] });
              return (
                <div class="row addon-pick">
                  <label class="check"><input type="checkbox" checked={!!picked} onChange={(e) => set(e.currentTarget.checked ? 1 : null)} /> {x.name} · {x.multi ? t('{price} each', { price: money(x.priceCents) }) : money(x.priceCents)}</label>
                  {picked && x.multi && <label class="field inline"><span class="sr-only">{t('How many of {name}', { name: x.name })}</span><input class="input sm" type="number" min={1} max={MAX_ADDON_QTY} value={picked.qty}
                    onInput={(e) => set(Math.max(1, Math.min(MAX_ADDON_QTY, Math.round(Number(e.currentTarget.value) || 1))))} /></label>}
                </div>
              );
            })}
          </fieldset>
        )}

        {!lesson && p.rentals.length > 0 && (
          <fieldset><legend>{t('Add their gear')}</legend>
            {p.rentals.map((x) => (
              <label class="check"><input type="checkbox" checked={r.rentalItemIds?.includes(x.id)} onChange={(e) => upd({ rentalItemIds: e.currentTarget.checked ? [...(r.rentalItemIds ?? []), x.id] : r.rentalItemIds?.filter((i) => i !== x.id) })} /> {x.name} · {t('{price}/day', { price: money(x.dayPriceCents) })}</label>
            ))}
          </fieldset>
        )}

        {p.deals.length > 0 && !asQuote && !cls && (
          <fieldset><legend>{t('Deal')}</legend>
            <label class="check"><input type="radio" name="deal" checked={!r.dealId} onChange={() => upd({ dealId: undefined })} /> {t('No deal')}</label>
            {p.deals.map((d) => <label class="check"><input type="radio" name="deal" checked={r.dealId === d.id} onChange={() => upd({ dealId: d.id })} /> {d.title}{d.kind === 'member_only' && !s.me.viewer.hasPassport ? <span class="muted sm"> · {t('members only')}</span> : null}</label>)}
          </fieldset>
        )}

        <fieldset><legend>{asQuote ? t('What you need') : lesson && !cls ? t('About you') : t('Anything they should know')}</legend>
          <textarea class="input" rows={4} required={asQuote} value={r.notes ?? ''} onInput={(e) => upd({ notes: e.currentTarget.value || undefined })}
            placeholder={asQuote ? t('The event, how many people, the vibe, your budget.') : lesson && !cls ? t('What you want to learn, what you know already, and where you want the lessons.') : t('Optional')} />
        </fieldset>
      </div>

      <aside class="book-side">
        <div class="price-card">
          <b>{asQuote ? t('How a quote works') : t('Price')}</b>
          {pvErr ? <Problem error={pvErr} /> : null}
          {asQuote
            ? <p class="muted">{t('{name} replies with a price. Nothing is charged until you accept it and pay.', { name: p.name })}{svc.fromCents ? ` ${t('Usually from {price}.', { price: money(svc.fromCents) })}` : ''}</p>
            : pv?.price
              ? <PriceLines price={pv.price} />
              : <Loading />}
          {err && <p class="problem">{err}</p>}
          <button class="btn wide" disabled={sending || !!pv?.dateBusy || !!pv?.inClass || (seatsLeft != null && seatsLeft < (r.quantity ?? 1))}>{sending ? t('Sending…') : cls || instant ? t('Continue to pay') : asQuote ? t('Send quote request') : t('Send request')}</button>
          <p class="muted sm">{instant
            ? t('{name} takes bookings on free days without an accept step. You pay now; the day is held for {hours} hours while you do. We hold the money until the job is done, then pay them.', { name: p.name, hours: INSTANT_HOLD_HOURS })
            : cls
            ? t('You pay now to hold the seat. We hold the money until the class is done, then pay {name}. If they call it off, you get it all back.', { name: p.name })
            : lesson && pkg?.lesson?.type === 'pack'
              ? t("They accept or message you first. You pay for the pack after they accept; we hold it and pay {name} one lesson at a time, after each is done. Lessons you don't use come back to you.", { name: p.name })
              : t('They accept, decline or message you first. You pay only after they accept. We hold the money until the job is done, then pay them.')}</p>
        </div>
      </aside>
    </form>
  );
}

/** A price line's words in the reader's language, from its parts; lines priced before they had parts show their label
 * (the service fee then reads from the current percent). The server's lineLabel (packages/api/src/i18n.ts) matches. */
export function lineLabel(x: BookingLine, feePct: number): string {
  const o = x.of;
  if (!o) return x.kind === 'platform_fee' && !/trip/i.test(x.label) ? t('Service fee ({pct}%)', { pct: feePct }) : x.label;
  const n = o.n ?? 1;
  switch (x.kind) {
    case 'package': case 'quote': {
      const name = o.name ?? t('Quoted price');
      const what = o.hourly ? tn(n, '{name}, {n} hour', '{name}, {n} hours', { name }) : n > 1 ? `${name} × ${n}` : name;
      return o.travelIncluded ? t('{what} (travel included)', { what }) : what;
    }
    case 'addon': return n > 1 ? `${o.name ?? ''} × ${n}` : o.name ?? x.label;
    case 'travel_fee': return t('Travel ({mi} mi)', { mi: n });
    case 'rental': return tn(n, '{name} × {n} day', '{name} × {n} days', { name: o.name ?? '' });
    case 'platform_fee': return o.trip ? t('Trip booking fee ({pct}%)', { pct: n }) : t('Service fee ({pct}%)', { pct: n });
    case 'flight': return t('Flight (round trip)');
    case 'hotel': return tn(n, 'Hotel × {n} night', 'Hotel × {n} nights');
    default: return x.label;
  }
}

export function PriceLines({ price }: { price: NonNullable<Preview['price']> }) {
  const s = useSession();
  return (
    <div class="lines">
      {price.lines.map((l) => (
        <div class={`line ${l.kind}`}>
          <span>{lineLabel(l, s.ref.meta.platformFeePct)}</span>
          <span>{l.amountCents < 0 ? '−' : ''}{money(Math.abs(l.amountCents), { exact: true })}</span>
        </div>
      ))}
      <div class="line total"><span>{t('Total')}</span><span>{money(price.totalCents, { exact: true })}</span></div>
      <div class="muted sm">{t('{amount} goes to them. The service fee keeps bookings protected and reviews verified.', { amount: money(price.providerCents, { exact: true }) })}</div>
    </div>
  );
}
