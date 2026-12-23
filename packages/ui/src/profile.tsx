// A profile: who, what they offer (packages or quote), work, verified reviews, recommendations, travel, rentals.
// i18n: done
import { moment, useWhere } from './feedback.tsx';
import { useEffect, useState } from 'preact/hooks';
import { cancelPolicy, cancelTermsText, type PortfolioItem, type ProfileFull, type ProfilePreview, type Service } from '@tt/contract/core';
import { act, get, say, track } from './api.ts';
import { SaveToList } from './business.tsx';
import { editHref } from './edit-links.ts';
import { BookableSteps, isBookable } from './setup.tsx';
import { go, href, useRoute, useSession, useTitle } from './app.tsx';
import { Avatar, Badge, Distance, Loading, Modal, PortfolioTile, Problem, Stars, date, money, shareUrl, useLoad } from './parts.tsx';
import { languageList } from './languages.tsx';
import { lang, t, tData, tn } from './i18n.tsx';
import { Calendar } from './calendar.tsx';
import { ClassList, LessonFacts, clockTime, isLesson, optionLine } from './lessons.tsx';
import { ReportButton } from './report.tsx';

export function ProfileScreen({ handle }: { handle: string }) {
  const s = useSession();
  const p = useLoad(() => get.profile(handle), [handle, s.me.account?.id]);
  const rv = useLoad(() => get.reviews(handle), [handle]);
  useEffect(() => { track(s.brand.frontend, 'profile_view', { handle }); }, [handle]);
  useTitle(p.data ? `${p.data.name}: ${p.data.headline}` : null);
  const own = !!s.me.account?.profiles.some((x) => x.handle === handle);
  useWhere(p.data ? {
    screen: 'profile',
    label: `Profile · ${p.data.name}${p.data.access === 'preview' ? ' · preview only (not local)' : ''}${own ? ' · their own profile' : ''}`, // i18n-ok: for the team
    ids: { profileHandle: handle },
    state: { access: p.data.access, own, teaches: !!(p.data as ProfileFull).services?.some((x) => x.kind === 'lesson') },
  } : null);
  if (p.loading && !p.data) return <Loading />;
  if (p.error) return <Problem error={p.error} retry={p.reload} />;
  const prof = p.data!;
  return prof.access === 'preview'
    ? <Locked p={prof as ProfilePreview} />
    : <Full p={prof as ProfileFull} reviews={rv.data} reloadReviews={rv.reload} />;
}

function Header({ p }: { p: ProfileFull | ProfilePreview }) {
  const s = useSession();
  return (
    <div class="prof-head">
      <Avatar name={p.name} url={p.avatarUrl} size={112} square={p.kind === 'business'} />
      <div>
        <h1>{p.name}{p.verified && <span class="verified big" title={p.kind === 'business' ? t('Verified: registered Florida business, phone checked') : t('Verified: ID, selfie and phone checked')}>✓</span>}</h1>
        {p.verified && <p class="muted sm verified-line">{p.kind === 'business' ? t('Verified · registered Florida business, phone checked by the team') : t('Verified · ID, selfie and phone checked')}</p>}
        <div class="prof-headline">{p.headline}</div>
        <div class="prof-meta">
          <Stars rating={p.rating} count={p.reviewCount} />
          {p.recommendationCount > 0 && <span>{tn(p.recommendationCount, '{n} recommendation', '{n} recommendations')}</span>}
          <Distance p={p} />
          <span>{t('Speaks {languages}', { languages: languageList(p.languages) })}</span>
          {'proCancels' in p && (p.proCancels ?? 0) > 0 && <span class="warn-text">{tn(p.proCancels ?? 0, 'Cancelled {n} paid booking in the last year', 'Cancelled {n} paid bookings in the last year')}</span>}
          {p.categoryIds.map((id) => <a class="chip" href={href('/search', { category: s.cat(id)?.slug })}>{tData(s.cat(id)?.name ?? '')}</a>)}
        </div>
        {p.seed && <div class="seed-note">{t('Sample profile for the prototype. This person is fictional.')}</div>}
      </div>
    </div>
  );
}

function Locked({ p }: { p: ProfilePreview }) {
  const s = useSession();
  return (
    <div class="prof">
      <Header p={p} />
      <div class="locked">
        <b>{t('{name} is outside your area', { name: p.name })}</b>
        <p>{t('You see and book talent within {miles} miles of where you are. Passport opens every city, so you can message and book {name} too.', { miles: s.me.viewer.radiusMi, name: p.name })}</p>
        <div class="row">
          <a class="btn" href="#/plans">{t('See Passport')}</a>
          <a class="btn ghost" href={href('/search', { category: s.cat(p.categoryIds[0] ?? '')?.slug })}>{t('Find someone local')}</a>
        </div>
      </div>
      <h2>{t('Work')}</h2>
      <div class="pf-grid">{p.portfolio.map((i) => <PortfolioTile item={i} />)}</div>
    </div>
  );
}

function Full({ p, reviews, reloadReviews }: { p: ProfileFull; reviews?: Awaited<ReturnType<typeof get.reviews>>; reloadReviews: () => void }) {
  const s = useSession();
  const mine = s.me.account?.profiles.some((x) => x.id === p.id);
  const [svc, setSvc] = useState<Service | undefined>(p.services[0]);
  const [open, setOpen] = useState<PortfolioItem | null>(null);
  const [msgErr, setMsgErr] = useState('');
  // The phone bar steps aside while the booking card itself is on screen.
  const [cardVisible, setCardVisible] = useState(false);
  useEffect(() => {
    const el = document.querySelector('.prof-side');
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const o = new IntersectionObserver(([e]) => setCardVisible(!!e?.isIntersecting), { threshold: 0.15 });
    o.observe(el);
    return () => o.disconnect();
  }, [p.id]);
  const message = async () => {
    if (!s.me.account) return go('/join', { next: `/p/${p.handle}` });
    try { const th = await act.openThread(p.handle); go(`/inbox/${th.id}`); } catch (e) { setMsgErr(say(e)); }
  };
  const travelCities = p.travel.willTravelCityIds.map(s.cityName);
  const workFirst = s.brand.profileLayout === 'work';
  const work = (p.portfolio.length > 0 || !mine) && (
    <section>
      <h2>{t('Work')}</h2>
      {p.portfolio.length ? <div class={`pf-grid ${workFirst ? 'big' : ''}`}>{p.portfolio.map((i) => <PortfolioTile item={i} onOpen={() => setOpen(i)} />)}</div> : <p class="muted">{t('No work posted yet.')}</p>}
    </section>
  );
  return (
    <div class="prof">
      <Header p={p} />
      <div class="prof-cols">
        <div class="prof-main">
          {workFirst && work}
          {p.about && <section><h2>{t('About')}</h2><p class="about">{p.about}</p></section>}

          {p.services.filter(isLesson).map((ls) => {
            const next = p.classes.find((c) => c.serviceId === ls.id && c.seatsTaken < c.seats);
            return (
              <section class="lessons-sec">
                <h2>{ls.title}</h2>
                <LessonFacts svc={ls} />
                {ls.description && <p>{ls.description}</p>}
                <div class="lesson-opts">{ls.packages.map((x) => <div class="lesson-opt"><b>{x.name}</b><b class="price">{money(x.priceCents)}</b><span class="muted sm">{optionLine(x)}</span></div>)}</div>
                {next && <p class="sm">{t('Next class:')} <b>{t('{date} at {time}', { date: date(next.date), time: clockTime(next.startTime) })}</b> · {tn(next.seats - next.seatsTaken, '{n} seat left', '{n} seats left')}</p>}
                {!mine && <button class="btn ghost sm" onClick={() => { setSvc(ls); document.querySelector('.prof-side')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{t('Book a lesson')}</button>}
              </section>
            );
          })}

          {p.deals.length > 0 && (
            <section class="deals">
              {p.deals.map((d) => <div class="deal"><Badge tone="good">{t('Deal')}</Badge> <b>{d.title}</b>{d.endsOn && <span class="muted sm"> · {t('until {date}', { date: date(d.endsOn) })}</span>}</div>)}
            </section>
          )}

          {mine && (
            <section class="owner card">
              <OwnerChecklist p={p} />
            </section>
          )}

          {!workFirst && work}

          <section>
            <h2>{t('Reviews')} <span class="muted">· {t('from verified bookings only')}</span></h2>
            {!reviews ? <Loading /> : reviews.reviews.length === 0
              ? <p class="muted">{t('No reviews yet. Reviews appear after a booking made here is done.')}</p>
              : <ReviewList reviews={reviews.reviews} next={`/p/${p.handle}`} />}
          </section>

          <section>
            <h2>{t('Recommendations')} <span class="muted">· {t('from people who worked with them')}</span></h2>
            {reviews?.recommendations.map((r) => (
              <div class="rec"><p>“{r.body}”</p><span class="muted sm">{r.authorName}{r.venueId ? ` · ${s.ref.venues.find((v) => v.id === r.venueId)?.name}` : ''}</span></div>
            ))}
            {reviews && reviews.recommendations.length === 0 && <p class="muted">{t('None yet.')}</p>}
            {s.me.account && !mine && <Recommend handle={p.handle} name={p.name} done={reloadReviews} />}
            {!s.me.account && <a class="btn ghost sm" href={href('/join', { as: 'hire', next: `/p/${p.handle}?recommend=1` })}>{t('Worked with {name}? Recommend them', { name: p.name })}</a>}
            {mine && reviews && reviews.recommendations.length === 0 && <p class="muted sm">{t("Recommendations are how people here pick someone new. Send your link to people you've worked with (see the list above).")}</p>}
          </section>

          <Availability p={p} mine={!!mine} />
          {p.rentals.length > 0 && (
            <section>
              <h2>{t('Gear for rent')}</h2>
              <table class="table">
                <thead><tr><th>{t('Item')}</th><th>{t('Per day')}</th><th>{t('Deposit')}</th><th>{t('Available')}</th></tr></thead>
                <tbody>{p.rentals.map((r) => <tr><td>{r.name}</td><td>{money(r.dayPriceCents)}</td><td>{money(r.depositCents)}</td><td>{r.quantity}</td></tr>)}</tbody>
              </table>
            </section>
          )}

          <section>
            <h2>{t('Travel')}</h2>
            <ul class="facts">
              <li>{t('Free within {miles} miles.', { miles: p.travel.freeRadiusMi })}</li>
              {p.travel.travelMode === 'client_covers'
                ? <li>{t('Further out: {fee} per mile, shown in the price before you request.', { fee: `${p.travel.flatFeeCents ? `${money(p.travel.flatFeeCents)} + ` : ''}${money(p.travel.feePerMiCents, { exact: true })}` })}</li>
                : <li>{t('Covers their own travel; prices outside {miles} miles are {pct}% higher.', { miles: p.travel.freeRadiusMi, pct: p.travel.selfCoveredUpliftPct })}</li>}
              {travelCities.length > 0 && p.hasPassport && <li>{t('Counts as local in {cities} (Passport).', { cities: travelCities.join(', ') })}</li>}
              {travelCities.length > 0 && !p.hasPassport && mine && <li class="muted">{t('You chose {cities}; that counts once you have', { cities: travelCities.join(', ') })} <a href="#/plans">{'Passport'}</a>.</li>}
            </ul>
          </section>
          {!mine && <ReportLink p={p} />}
        </div>

        {!mine && svc && (
          <div class={`book-bar ${cardVisible ? 'away' : ''}`}>
            <span><span class="muted sm">{svc.packages.length ? t('From') : t('Quote')}</span> <b>{money(isLesson(svc) ? svc.fromCents : svc.packages.length ? Math.min(...svc.packages.map((x) => x.priceCents)) : svc.fromCents)}</b></span>
            <button class="btn" onClick={() => document.querySelector('.prof-side')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{isLesson(svc) ? t('See lessons and book') : svc.packages.length ? t('See packages and book') : t('Ask for a quote')}</button>
          </div>
        )}
        <aside class="prof-side">
          {mine ? <div class="book-card"><b>{t('How people see your offer')}</b><p class="muted sm">{t('They can request a booking or a quote here. Requests show up in Bookings.')}</p><a class="btn wide" href={editHref(p.handle, 'services')}>{t('Edit services and prices')}</a><a class="btn ghost wide" href="#/bookings">{t('Your bookings')}</a></div> :
          <div class="book-card">
            {p.services.length > 1 && (
              <div class="tabs">{p.services.map((x) => <button class={x.id === svc?.id ? 'on' : ''} onClick={() => setSvc(x)}>{x.title}</button>)}</div>
            )}
            {svc && <ServiceBox p={p} svc={svc} mine={!!mine} />}
            {svc && !isLesson(svc) && <p class="muted sm cancel-terms"><b>{t('{policy} cancellation.', { policy: tData(cancelPolicy(p.cancelPolicy).name) })}</b> {cancelTermsText(cancelPolicy(p.cancelPolicy), lang)}</p>}
            <button class="btn ghost wide" onClick={message} disabled={mine}>{t('Message')}</button>
            {msgErr && <p class="problem sm">{msgErr}</p>}
            <SaveToList p={p} />
            <ShareButton p={p} />
            <p class="muted sm center">{t('You pay nothing until they accept.')}</p>
          </div>}
        </aside>
      </div>
      {open && (
        <Modal title={open.caption} onClose={() => setOpen(null)}>
          <div class="pf-big"><PortfolioTile item={open} /></div>
          <p class="muted sm row between"><span>{open.takenOn && date(open.takenOn)}</span>{!mine && <ReportButton kind="photo" id={open.id} title={t('Report this photo')} label={t('Report photo')} next={`/p/${p.handle}`} />}</p>
          {open.hidden && <p class="note warn sm">{t("The team took this down after a report. Only you see it. Delete it, or reply to the team if you think it's fine.")}</p>}
          <WorkComments item={open} ownsWork={!!mine} back={`/p/${p.handle}`} />
        </Modal>
      )}
    </div>
  );
}

function ServiceBox({ p, svc, mine }: { p: ProfileFull; svc: Service; mine: boolean }) {
  const [tier, setTier] = useState(0);
  useEffect(() => setTier(Math.min(1, svc.packages.length - 1)), [svc.id]);
  const pkg = svc.packages[tier];
  const book = (packageId?: string) => go(`/book/${p.handle}`, { service: svc.id, package: packageId });
  const lesson = isLesson(svc);
  const tierName = (x: (typeof svc.packages)[number]) => (lesson
    ? x.lesson?.type === 'pack' ? tn(x.lesson.count, '{n} lesson', '{n} lessons') : x.lesson?.type === 'group' ? t('Class') : tn(1, '{n} lesson', '{n} lessons')
    : { basic: t('Basic'), standard: t('Standard'), premium: t('Premium') }[x.tier]);
  return (
    <>
      {lesson && <LessonFacts svc={svc} />}
      {svc.packages.length > 0 && (
        <>
          <div class="tiers">{svc.packages.map((x, i) => <button class={i === tier ? 'on' : ''} onClick={() => setTier(i)}>{tierName(x)}</button>)}</div>
          {pkg && (
            <div class="pkg">
              <div class="pkg-top"><b>{pkg.name}</b><b class="price">{pkg.hourly ? t('{price}/hour', { price: money(pkg.priceCents) }) : money(pkg.priceCents)}</b></div>
              {lesson ? <div class="muted sm">{optionLine(pkg)}</div>
                : pkg.hourly ? <div class="muted sm">{tn(pkg.hourly.minHours, '{n} hour minimum, you pick how many', '{n} hours minimum, you pick how many')}</div>
                : pkg.durationMin && <div class="muted sm">{pkg.durationMin >= 60 ? tn(pkg.durationMin / 60, '{n} hour', '{n} hours') : `${pkg.durationMin} min`}</div>}
              <ul class="ticks">{pkg.includes.map((x) => <li>{x}</li>)}</ul>
            </div>
          )}
          {!lesson && svc.addOns && svc.addOns.length > 0 && (
            <div class="addons"><span class="muted sm">{t('Add-ons')}</span>
              <ul class="addon-list">{svc.addOns.map((x) => <li><span>{x.name}</span><span class="muted">{x.multi ? t('+{price} each', { price: money(x.priceCents) }) : `+${money(x.priceCents)}`}</span></li>)}</ul></div>
          )}
        </>
      )}
      {pkg?.lesson?.type === 'group'
        ? <ClassList p={p} svc={svc} mine={mine} />
        : svc.pricingMode !== 'quote' && pkg && (
          <>
            <button class="btn wide" disabled={mine} onClick={() => book(pkg.id)}>{svc.instantBook ? t('Book now') : lesson ? (pkg.lesson?.type === 'pack' ? t('Request this pack') : t('Request a lesson')) : t('Request booking')}</button>
            {svc.instantBook && <p class="muted sm instant-note">⚡ {t('Instant book: a free day is yours as soon as you pay, with no wait for an answer.')}</p>}
          </>
        )}
      {svc.pricingMode !== 'packages' && (
        <>
          {svc.pricingMode === 'quote' && <p class="muted">{svc.fromCents ? t('Priced per event, usually from {price}. Tell them what you need and they send a price.', { price: money(svc.fromCents) }) : t('Priced per event. Tell them what you need and they send a price.')}</p>}
          <button class={`btn wide ${svc.pricingMode === 'both' ? 'ghost' : ''}`} disabled={mine} onClick={() => book()}>{svc.pricingMode === 'both' ? t('Ask for a custom quote') : t('Request a quote')}</button>
        </>
      )}
    </>
  );
}

function ReviewList({ reviews, next }: { reviews: { id: string; authorName: string; stars: number; body: string; createdAt: string; serviceTitle: string }[]; next: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? reviews : reviews.slice(0, 4);
  return (
    <>
      {shown.map((r) => (
        <div class="review">
          <div class="review-top"><span class="star-row" aria-label={tn(r.stars, '{n} star', '{n} stars')}>{'★'.repeat(r.stars)}<span class="dim">{'★'.repeat(5 - r.stars)}</span></span><b>{r.authorName}</b><span class="muted sm">{date(r.createdAt)} · {r.serviceTitle}</span></div>
          <p>{r.body}</p>
          <ReportButton kind="review" id={r.id} title={t('Report this review')} next={next} />
        </div>
      ))}
      {reviews.length > 4 && !all && <button class="link" onClick={() => setAll(true)}>{t('Show all {n}', { n: reviews.length })}</button>}
    </>
  );
}

function Recommend({ handle, name, done }: { handle: string; name: string; done: () => void }) {
  const { query } = useRoute();
  const [open, setOpen] = useState(query.get('recommend') === '1');
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  if (!open) return <button class="btn ghost sm" onClick={() => setOpen(true)}>{t('Recommend {name}', { name })}</button>;
  return (
    <form class="rec-form" onSubmit={async (e) => {
      e.preventDefault();
      try { await act.recommend(handle, body); setOpen(false); setBody(''); done(); } catch (x) { setErr(say(x)); }
    }}>
      <textarea class="input" rows={3} value={body} onInput={(e) => setBody(e.currentTarget.value)} placeholder={t('Where you worked together and what they are like. No stars: stars come from bookings.')} required />
      {err && <p class="problem sm">{err}</p>}
      <div class="row"><button class="btn sm">{t('Post recommendation')}</button><button type="button" class="btn ghost sm" onClick={() => setOpen(false)}>{t('Cancel')}</button></div>
    </form>
  );
}

/** Comments under a work piece: read by anyone, written when signed in; the work's owner can remove any. */
export function WorkComments({ item, ownsWork, back }: { item: PortfolioItem; ownsWork: boolean; back: string }) {
  const s = useSession();
  const list = useLoad(() => get.comments(item.id), [item.id]);
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const n = list.data?.length ?? item.commentCount;
  return (
    <section class="comments" aria-label={t('Comments')}>
      <b class="sm">{n ? tn(n, '{n} comment', '{n} comments') : t('Comments')}</b>
      {list.loading && <Loading />}
      {list.data?.map((x) => (
        <div class="comment">
          {x.authorHandle ? <a href={href(`/p/${x.authorHandle}`)}><b>{x.authorName}</b></a> : <b>{x.authorName}</b>}
          <span class="muted sm"> · {date(x.at)}</span>
          {(x.mine || ownsWork) && <button class="link sm" onClick={async () => { try { await act.uncomment(x.id); item.commentCount = Math.max(0, item.commentCount - 1); list.reload(); } catch (e) { setErr(say(e)); } }}>{t('Remove')}</button>}
          <p>{x.body}</p>
        </div>
      ))}
      {list.data?.length === 0 && <p class="muted sm">{t('No comments yet.')}</p>}
      {s.me.account
        ? <form class="comment-form" onSubmit={async (e) => {
            e.preventDefault(); if (!body.trim()) return; setBusy(true); setErr('');
            try { await act.comment(item.id, body); item.commentCount++; setBody(''); list.reload(); } catch (x) { setErr(say(x)); } finally { setBusy(false); }
          }}>
            <input class="input" maxLength={600} value={body} onInput={(e) => setBody(e.currentTarget.value)} placeholder={t('Add a comment')} aria-label={t('Add a comment')} />
            <button class="btn sm" disabled={busy || !body.trim()}>{t('Post')}</button>
          </form>
        : <a class="btn ghost sm" href={href('/join', { next: back })}>{t('Join to comment')}</a>}
      {err && <p class="problem sm">{err}</p>}
    </section>
  );
}

function Availability({ p, mine }: { p: ProfileFull; mine: boolean }) {
  const av = useLoad(() => get.availability(p.handle), [p.handle]);
  if (!av.data) return null;
  return (
    <section class="prof-avail">
      <div class="results-head"><h2>{mine ? t("When you're free") : t("When they're free")}</h2>{mine && <a class="sm" href={editHref(p.handle, 'calendar')}>{t('Mark busy days')}</a>}</div>
      <Calendar busy={new Set(av.data.busy)} months={typeof matchMedia !== 'undefined' && matchMedia('(max-width: 600px)').matches ? 1 : 2} label={t('When {name} is free', { name: p.name })} />
      <p class="muted sm">{mine ? t('Crossed-out days are ones you marked busy or already booked. People can only request free days.') : t('Pick a free day when you send a request. Crossed-out days are taken.')}</p>
    </section>
  );
}

function ReportLink({ p }: { p: ProfileFull }) {
  return <p class="report-link"><ReportButton kind="profile" id={p.handle} title={t('Report {name}', { name: p.name })} label={t('Report this profile')} next={`/p/${p.handle}`} /></p>;
}

/** What a new profile still needs, in the order that gets bookings, with progress and links straight to each step. */
function OwnerChecklist({ p }: { p: ProfileFull }) {
  const [copied, setCopied] = useState('');
  const base = shareUrl(p.handle);
  const copy = async (what: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 2000); } catch { /* */ } };
  // Once bookable: what gets more bookings.
  const steps: [boolean, string, string][] = [
    [p.portfolio.length >= 3, t('Add 3 to 6 pieces of work ({n} so far)', { n: p.portfolio.length }), editHref(p.handle, 'work')],
    [p.services.some((x) => x.packages.length), t('Set packages so people can book without waiting for a quote'), editHref(p.handle, 'services')],
    [!!p.about, t('Write a few lines about you'), editHref(p.handle, 'basics')],
    [p.recommendationCount >= 3, t("Ask 3 people you've worked with to recommend you ({n} so far)", { n: p.recommendationCount }), ''],
    [p.verified, t('Get the verified badge'), editHref(p.handle, 'verify')],
  ];
  const done = steps.filter(([ok]) => ok).length;
  return (
    <>
      <BookableSteps p={p} />
      {isBookable(p) && <>
        <div class="row between"><b>{t('Get more bookings')}</b><span class="muted sm">{t('{done} of {total} done', { done, total: steps.length })}</span></div>
        <div class="progress" aria-hidden><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
        <ul class="ticks todo">
          {steps.map(([ok, label, to]) => <li class={ok ? 'done' : ''}>{to ? <a href={to}>{label}</a> : <span>{label} <button class="link sm" onClick={() => copy('rec', `${location.origin}${location.pathname}#/p/${p.handle}?recommend=1`)}>{copied === 'rec' ? t('Link copied') : t('Copy the link to send them')}</button></span>}</li>)}
        </ul>
      </>}
      <div class="row"><a class="btn" href={editHref(p.handle)}>{t('Edit profile')}</a><button class="btn ghost" onClick={() => copy('share', base)}>{copied === 'share' ? t('Copied') : t('Copy your profile link')}</button></div>
    </>
  );
}

function ShareButton({ p }: { p: ProfileFull }) {
  const [done, setDone] = useState(false);
  const share = async () => {
    const url = shareUrl(p.handle);
    try {
      if (navigator.share) await navigator.share({ title: p.name, text: p.headline, url });
      else { await navigator.clipboard.writeText(url); setDone(true); setTimeout(() => setDone(false), 2000); }
    } catch { /* closed the share sheet */ }
  };
  return <button class="link sm share-link" onClick={share}>{done ? t('Link copied') : t('Share {name}', { name: p.name })}</button>;
}
