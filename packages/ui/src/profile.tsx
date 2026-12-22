// A profile: who, what they offer (packages or quote), work, verified reviews, recommendations, travel, rentals.
import { moment, useWhere } from './feedback.tsx';
import { useEffect, useState } from 'preact/hooks';
import { REPORT_REASONS, cancelPolicy, cancelTermsText, type PortfolioItem, type ProfileFull, type ProfilePreview, type Service } from '@tt/contract/core';
import { act, get, say, track } from './api.ts';
import { SaveToList } from './business.tsx';
import { editHref } from './edit.tsx';
import { go, href, useRoute, useSession } from './app.tsx';
import { Avatar, Badge, Distance, Loading, Modal, PortfolioTile, Problem, Stars, date, money, shareUrl, useLoad } from './parts.tsx';
import { Calendar } from './calendar.tsx';
import { ClassList, LessonFacts, clockTime, isLesson, optionLine } from './lessons.tsx';

export function ProfileScreen({ handle }: { handle: string }) {
  const s = useSession();
  const p = useLoad(() => get.profile(handle), [handle, s.me.account?.id]);
  const rv = useLoad(() => get.reviews(handle), [handle]);
  useEffect(() => { track(s.brand.frontend, 'profile_view', { handle }); }, [handle]);
  const own = !!s.me.account?.profiles.some((x) => x.handle === handle);
  useWhere(p.data ? {
    screen: 'profile',
    label: `Profile · ${p.data.name}${p.data.access === 'preview' ? ' · preview only (not local)' : ''}${own ? ' · their own profile' : ''}`,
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
        <h1>{p.name}{p.verified && <span class="verified big" title={p.kind === 'business' ? 'Verified: registered Florida business, phone checked' : 'Verified: ID, selfie and phone checked'}>✓</span>}</h1>
        {p.verified && <p class="muted sm verified-line">Verified · {p.kind === 'business' ? 'registered Florida business, phone checked by the team' : 'ID, selfie and phone checked'}</p>}
        <div class="prof-headline">{p.headline}</div>
        <div class="prof-meta">
          <Stars rating={p.rating} count={p.reviewCount} />
          {p.recommendationCount > 0 && <span>{p.recommendationCount} recommendation{p.recommendationCount === 1 ? '' : 's'}</span>}
          <Distance p={p} />
          {'proCancels' in p && (p.proCancels ?? 0) > 0 && <span class="warn-text">Cancelled {p.proCancels} paid {p.proCancels === 1 ? 'booking' : 'bookings'} in the last year</span>}
          {p.categoryIds.map((id) => <a class="chip" href={href('/search', { category: s.cat(id)?.slug })}>{s.cat(id)?.name}</a>)}
        </div>
        {p.seed && <div class="seed-note">Sample profile for the prototype. This person is fictional.</div>}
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
        <b>{p.name} is outside your area</b>
        <p>You see and book talent within {s.me.viewer.radiusMi} miles of where you are. Passport opens every city, so you can message and book {p.name} too.</p>
        <div class="row">
          <a class="btn" href="#/plans">See Passport</a>
          <a class="btn ghost" href={href('/search', { category: s.cat(p.categoryIds[0] ?? '')?.slug })}>Find someone local</a>
        </div>
      </div>
      <h2>Work</h2>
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
    try { const t = await act.openThread(p.handle); go(`/inbox/${t.id}`); } catch (e) { setMsgErr(say(e)); }
  };
  const travelCities = p.travel.willTravelCityIds.map(s.cityName);
  const workFirst = s.brand.profileLayout === 'work';
  const work = (p.portfolio.length > 0 || !mine) && (
    <section>
      <h2>Work</h2>
      {p.portfolio.length ? <div class={`pf-grid ${workFirst ? 'big' : ''}`}>{p.portfolio.map((i) => <PortfolioTile item={i} onOpen={() => setOpen(i)} />)}</div> : <p class="muted">No work posted yet.</p>}
    </section>
  );
  return (
    <div class="prof">
      <Header p={p} />
      <div class="prof-cols">
        <div class="prof-main">
          {workFirst && work}
          {p.about && <section><h2>About</h2><p class="about">{p.about}</p></section>}

          {p.services.filter(isLesson).map((ls) => {
            const next = p.classes.find((c) => c.serviceId === ls.id && c.seatsTaken < c.seats);
            return (
              <section class="lessons-sec">
                <h2>{ls.title}</h2>
                <LessonFacts svc={ls} />
                {ls.description && <p>{ls.description}</p>}
                <div class="lesson-opts">{ls.packages.map((x) => <div class="lesson-opt"><b>{x.name}</b><b class="price">{money(x.priceCents)}</b><span class="muted sm">{optionLine(x)}</span></div>)}</div>
                {next && <p class="sm">Next class: <b>{date(next.date)} at {clockTime(next.startTime)}</b> · {next.seats - next.seatsTaken} seats left</p>}
                {!mine && <button class="btn ghost sm" onClick={() => { setSvc(ls); document.querySelector('.prof-side')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>Book a lesson</button>}
              </section>
            );
          })}

          {p.deals.length > 0 && (
            <section class="deals">
              {p.deals.map((d) => <div class="deal"><Badge tone="good">Deal</Badge> <b>{d.title}</b>{d.endsOn && <span class="muted sm"> · until {date(d.endsOn)}</span>}</div>)}
            </section>
          )}

          {mine && (
            <section class="owner card">
              <OwnerChecklist p={p} />
            </section>
          )}

          {!workFirst && work}

          <section>
            <h2>Reviews <span class="muted">· from verified bookings only</span></h2>
            {!reviews ? <Loading /> : reviews.reviews.length === 0
              ? <p class="muted">No reviews yet. Reviews appear after a booking made here is done.</p>
              : <ReviewList reviews={reviews.reviews} />}
          </section>

          <section>
            <h2>Recommendations <span class="muted">· from people who worked with them</span></h2>
            {reviews?.recommendations.map((r) => (
              <div class="rec"><p>“{r.body}”</p><span class="muted sm">{r.authorName}{r.venueId ? ` · ${s.ref.venues.find((v) => v.id === r.venueId)?.name}` : ''}</span></div>
            ))}
            {reviews && reviews.recommendations.length === 0 && <p class="muted">None yet.</p>}
            {s.me.account && !mine && <Recommend handle={p.handle} name={p.name} done={reloadReviews} />}
            {!s.me.account && <a class="btn ghost sm" href={href('/join', { as: 'hire', next: `/p/${p.handle}?recommend=1` })}>Worked with {p.name}? Recommend them</a>}
            {mine && reviews && reviews.recommendations.length === 0 && <p class="muted sm">Recommendations are how people here pick someone new. Send your link to people you've worked with (see the list above).</p>}
          </section>

          <Availability p={p} mine={!!mine} />
          {p.rentals.length > 0 && (
            <section>
              <h2>Gear for rent</h2>
              <table class="table">
                <thead><tr><th>Item</th><th>Per day</th><th>Deposit</th><th>Available</th></tr></thead>
                <tbody>{p.rentals.map((r) => <tr><td>{r.name}</td><td>{money(r.dayPriceCents)}</td><td>{money(r.depositCents)}</td><td>{r.quantity}</td></tr>)}</tbody>
              </table>
            </section>
          )}

          <section>
            <h2>Travel</h2>
            <ul class="facts">
              <li>Free within {p.travel.freeRadiusMi} miles.</li>
              {p.travel.travelMode === 'client_covers'
                ? <li>Further out: {p.travel.flatFeeCents ? `${money(p.travel.flatFeeCents)} + ` : ''}{money(p.travel.feePerMiCents, { exact: true })} per mile, shown in the price before you request.</li>
                : <li>Covers their own travel; prices outside {p.travel.freeRadiusMi} miles are {p.travel.selfCoveredUpliftPct}% higher.</li>}
              {travelCities.length > 0 && p.hasPassport && <li>Counts as local in {travelCities.join(', ')} (Passport).</li>}
              {travelCities.length > 0 && !p.hasPassport && mine && <li class="muted">You chose {travelCities.join(', ')}; that counts once you have <a href="#/plans">Passport</a>.</li>}
            </ul>
          </section>
          {!mine && <ReportLink p={p} />}
        </div>

        {!mine && svc && (
          <div class={`book-bar ${cardVisible ? 'away' : ''}`}>
            <span><span class="muted sm">{svc.packages.length ? 'From' : 'Quote'}</span> <b>{money(isLesson(svc) ? svc.fromCents : svc.packages.length ? Math.min(...svc.packages.map((x) => x.priceCents)) : svc.fromCents)}</b></span>
            <button class="btn" onClick={() => document.querySelector('.prof-side')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{isLesson(svc) ? 'See lessons and book' : svc.packages.length ? 'See packages and book' : 'Ask for a quote'}</button>
          </div>
        )}
        <aside class="prof-side">
          {mine ? <div class="book-card"><b>How people see your offer</b><p class="muted sm">They can request a booking or a quote here. Requests show up in Bookings.</p><a class="btn wide" href={editHref(p.handle, 'services')}>Edit services and prices</a><a class="btn ghost wide" href="#/bookings">Your bookings</a></div> :
          <div class="book-card">
            {p.services.length > 1 && (
              <div class="tabs">{p.services.map((x) => <button class={x.id === svc?.id ? 'on' : ''} onClick={() => setSvc(x)}>{x.title}</button>)}</div>
            )}
            {svc && <ServiceBox p={p} svc={svc} mine={!!mine} />}
            {svc && !isLesson(svc) && <p class="muted sm cancel-terms"><b>{cancelPolicy(p.cancelPolicy).name} cancellation.</b> {cancelTermsText(cancelPolicy(p.cancelPolicy))}</p>}
            <button class="btn ghost wide" onClick={message} disabled={mine}>Message</button>
            {msgErr && <p class="problem sm">{msgErr}</p>}
            <SaveToList p={p} />
            <ShareButton p={p} />
            <p class="muted sm center">You pay nothing until they accept.</p>
          </div>}
        </aside>
      </div>
      {open && (
        <Modal title={open.caption} onClose={() => setOpen(null)}>
          <div class="pf-big"><PortfolioTile item={open} /></div>
          <p class="muted sm">{open.takenOn && date(open.takenOn)}</p>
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
    ? x.lesson?.type === 'pack' ? `${x.lesson.count} lessons` : x.lesson?.type === 'group' ? 'Class' : '1 lesson'
    : x.tier[0]!.toUpperCase() + x.tier.slice(1));
  return (
    <>
      {lesson && <LessonFacts svc={svc} />}
      {svc.packages.length > 0 && (
        <>
          <div class="tiers">{svc.packages.map((x, i) => <button class={i === tier ? 'on' : ''} onClick={() => setTier(i)}>{tierName(x)}</button>)}</div>
          {pkg && (
            <div class="pkg">
              <div class="pkg-top"><b>{pkg.name}</b><b class="price">{money(pkg.priceCents)}</b></div>
              {lesson ? <div class="muted sm">{optionLine(pkg)}</div> : pkg.durationMin && <div class="muted sm">{pkg.durationMin >= 60 ? `${pkg.durationMin / 60} hours` : `${pkg.durationMin} min`}</div>}
              <ul class="ticks">{pkg.includes.map((x) => <li>{x}</li>)}</ul>
            </div>
          )}
        </>
      )}
      {pkg?.lesson?.type === 'group'
        ? <ClassList p={p} svc={svc} mine={mine} />
        : svc.pricingMode !== 'quote' && pkg && <button class="btn wide" disabled={mine} onClick={() => book(pkg.id)}>{lesson ? (pkg.lesson?.type === 'pack' ? 'Request this pack' : 'Request a lesson') : 'Request booking'}</button>}
      {svc.pricingMode !== 'packages' && (
        <>
          {svc.pricingMode === 'quote' && <p class="muted">Priced per event{svc.fromCents ? `, usually from ${money(svc.fromCents)}` : ''}. Tell them what you need and they send a price.</p>}
          <button class={`btn wide ${svc.pricingMode === 'both' ? 'ghost' : ''}`} disabled={mine} onClick={() => book()}>{svc.pricingMode === 'both' ? 'Ask for a custom quote' : 'Request a quote'}</button>
        </>
      )}
    </>
  );
}

function ReviewList({ reviews }: { reviews: { id: string; authorName: string; stars: number; body: string; createdAt: string; serviceTitle: string }[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? reviews : reviews.slice(0, 4);
  return (
    <>
      {shown.map((r) => (
        <div class="review">
          <div class="review-top"><span class="star-row" aria-label={`${r.stars} stars`}>{'★'.repeat(r.stars)}<span class="dim">{'★'.repeat(5 - r.stars)}</span></span><b>{r.authorName}</b><span class="muted sm">{date(r.createdAt)} · {r.serviceTitle}</span></div>
          <p>{r.body}</p>
        </div>
      ))}
      {reviews.length > 4 && !all && <button class="link" onClick={() => setAll(true)}>Show all {reviews.length}</button>}
    </>
  );
}

function Recommend({ handle, name, done }: { handle: string; name: string; done: () => void }) {
  const { query } = useRoute();
  const [open, setOpen] = useState(query.get('recommend') === '1');
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  if (!open) return <button class="btn ghost sm" onClick={() => setOpen(true)}>Recommend {name}</button>;
  return (
    <form class="rec-form" onSubmit={async (e) => {
      e.preventDefault();
      try { await act.recommend(handle, body); setOpen(false); setBody(''); done(); } catch (x) { setErr(say(x)); }
    }}>
      <textarea class="input" rows={3} value={body} onInput={(e) => setBody(e.currentTarget.value)} placeholder="Where you worked together and what they are like. No stars: stars come from bookings." required />
      {err && <p class="problem sm">{err}</p>}
      <div class="row"><button class="btn sm">Post recommendation</button><button type="button" class="btn ghost sm" onClick={() => setOpen(false)}>Cancel</button></div>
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
    <section class="comments" aria-label="Comments">
      <b class="sm">{n ? `${n} ${n === 1 ? 'comment' : 'comments'}` : 'Comments'}</b>
      {list.loading && <Loading />}
      {list.data?.map((x) => (
        <div class="comment">
          {x.authorHandle ? <a href={href(`/p/${x.authorHandle}`)}><b>{x.authorName}</b></a> : <b>{x.authorName}</b>}
          <span class="muted sm"> · {date(x.at)}</span>
          {(x.mine || ownsWork) && <button class="link sm" onClick={async () => { try { await act.uncomment(x.id); item.commentCount = Math.max(0, item.commentCount - 1); list.reload(); } catch (e) { setErr(say(e)); } }}>Remove</button>}
          <p>{x.body}</p>
        </div>
      ))}
      {list.data?.length === 0 && <p class="muted sm">No comments yet.</p>}
      {s.me.account
        ? <form class="comment-form" onSubmit={async (e) => {
            e.preventDefault(); if (!body.trim()) return; setBusy(true); setErr('');
            try { await act.comment(item.id, body); item.commentCount++; setBody(''); list.reload(); } catch (x) { setErr(say(x)); } finally { setBusy(false); }
          }}>
            <input class="input" maxLength={600} value={body} onInput={(e) => setBody(e.currentTarget.value)} placeholder="Add a comment" aria-label="Add a comment" />
            <button class="btn sm" disabled={busy || !body.trim()}>Post</button>
          </form>
        : <a class="btn ghost sm" href={href('/join', { next: back })}>Join to comment</a>}
      {err && <p class="problem sm">{err}</p>}
    </section>
  );
}

function Availability({ p, mine }: { p: ProfileFull; mine: boolean }) {
  const av = useLoad(() => get.availability(p.handle), [p.handle]);
  if (!av.data) return null;
  return (
    <section class="prof-avail">
      <div class="results-head"><h2>{mine ? "When you're free" : "When they're free"}</h2>{mine && <a class="sm" href={editHref(p.handle, 'calendar')}>Mark busy days</a>}</div>
      <Calendar busy={new Set(av.data.busy)} months={typeof matchMedia !== 'undefined' && matchMedia('(max-width: 600px)').matches ? 1 : 2} label={`When ${p.name} is free`} />
      <p class="muted sm">{mine ? 'Crossed-out days are ones you marked busy or already booked. People can only request free days.' : 'Pick a free day when you send a request. Crossed-out days are taken.'}</p>
    </section>
  );
}

function ReportLink({ p }: { p: ProfileFull }) {
  const s = useSession();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ reason: '', note: '' });
  const [st, setSt] = useState<'' | 'sent' | 'busy'>('');
  const [err, setErr] = useState('');
  return (
    <>
      <p class="report-link"><button class="link sm muted" onClick={() => (s.me.account ? setOpen(true) : go('/join', { next: `/p/${p.handle}` }))}>Report this profile</button></p>
      {open && (
        <Modal title={`Report ${p.name}`} onClose={() => setOpen(false)}>
          {st === 'sent'
            ? <><p>Thanks. The team looks at every report. {p.name} won't be told who reported them.</p><button class="btn" onClick={() => setOpen(false)}>Close</button></>
            : <form class="form" onSubmit={async (e) => { e.preventDefault(); setSt('busy'); setErr(''); try { await act.report(p.handle, f.reason, f.note); setSt('sent'); } catch (x) { setErr(say(x)); setSt(''); } }}>
                <p class="muted sm">Profiles here are professional: real people and businesses showing their work and prices. What's wrong with this one?</p>
                {Object.entries(REPORT_REASONS).map(([k, l]) => <label class="check"><input type="radio" name="reason" required checked={f.reason === k} onChange={() => setF({ ...f, reason: k })} /> {l}</label>)}
                <label class="field"><span>Anything the team should know (optional)</span><textarea class="input" rows={3} maxLength={1000} value={f.note} onInput={(e) => setF({ ...f, note: e.currentTarget.value })} /></label>
                {err && <p class="problem sm">{err}</p>}
                <button class="btn" disabled={st === 'busy' || !f.reason}>Send report</button>
              </form>}
        </Modal>
      )}
    </>
  );
}

/** What a new profile still needs, in the order that gets bookings, with progress and links straight to each step. */
function OwnerChecklist({ p }: { p: ProfileFull }) {
  const s = useSession();
  const [copied, setCopied] = useState('');
  const base = shareUrl(p.handle);
  const copy = async (what: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 2000); } catch { /* */ } };
  const steps: [boolean, string, string][] = [
    [!!p.avatarUrl, 'Add a photo of you or your logo', editHref(p.handle, 'work')],
    [p.portfolio.length >= 3, `Add 3 to 6 pieces of work (${p.portfolio.length} so far)`, editHref(p.handle, 'work')],
    [p.services.some((x) => x.packages.length), 'Set packages so people can book without waiting for a quote', editHref(p.handle, 'services')],
    [!!p.about, 'Write a few lines about you', editHref(p.handle, 'basics')],
    [p.recommendationCount >= 3, `Ask 3 people you've worked with to recommend you (${p.recommendationCount} so far)`, ''],
    [p.verified, 'Get the verified badge', editHref(p.handle, 'verify')],
  ];
  const done = steps.filter(([ok]) => ok).length;
  return (
    <>
      <div class="row between"><b>This is your profile. People within {s.me.viewer.radiusMi} miles can find it now.</b><span class="muted sm">{done} of {steps.length} done</span></div>
      <div class="progress" aria-hidden><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ul class="ticks todo">
        {steps.map(([ok, label, to]) => <li class={ok ? 'done' : ''}>{to ? <a href={to}>{label}</a> : <span>{label} <button class="link sm" onClick={() => copy('rec', `${location.origin}${location.pathname}#/p/${p.handle}?recommend=1`)}>{copied === 'rec' ? 'Link copied' : 'Copy the link to send them'}</button></span>}</li>)}
      </ul>
      <div class="row"><a class="btn" href={editHref(p.handle)}>Edit profile</a><button class="btn ghost" onClick={() => copy('share', base)}>{copied === 'share' ? 'Copied' : 'Copy your profile link'}</button></div>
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
  return <button class="link sm share-link" onClick={share}>{done ? 'Link copied' : `Share ${p.name}`}</button>;
}
