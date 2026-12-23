// Join, sign in, your profiles, plans, and the gig-call feed.
import { moment, useWhere } from './feedback.tsx';
import { PayDialog } from './pay.tsx';
import { useState } from 'preact/hooks';
import type { LanguageCode, Post, ProfileCard } from '@tt/contract/core';
import { LanguagePicker } from './languages.tsx';
import { act, get, say, track } from './api.ts';
import { CodeStep } from './signin.tsx';
import { ChangeEmail, YourData } from './yourdata.tsx';
import { Applicants } from './business.tsx';
import { BlockedList } from './report.tsx';
import { go, href, useRoute, useSession } from './app.tsx';
import { Badge, Empty, Loading, Modal, Problem, TalentRow, TalentTile, date, money, useLoad } from './parts.tsx';

// ---------- join ----------
export function JoinScreen() {
  const s = useSession();
  const { query } = useRoute();
  const next = query.get('next');
  const [offer, setOffer] = useState(query.get('as') !== 'hire');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [adult, setAdult] = useState(false);
  const [f, setF] = useState({ displayName: '', email: query.get('email') ?? '', name: '', categorySlug: '', headline: '', areaSlug: '', from: '', kind: 'person' as 'person' | 'business', languages: ['en'] as LanguageCode[] });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const upd = (x: Partial<typeof f>) => setF((o) => ({ ...o, ...x }));
  const leaves = s.ref.categories.filter((c) => !s.ref.categories.some((k) => k.parentId === c.id));
  const localAreas = s.ref.areas.filter((a) => ['c-tpa', 'c-stp', 'c-clw'].includes(a.cityId));

  if (s.me.account) return <div class="narrow"><h1>You're in</h1><p>Signed in as {s.me.account.displayName}.</p><a class="btn" href="#/me">Your profiles</a></div>;

  const submit = async (e: Event) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await act.requestCode(f.email.trim()); setSentTo(f.email.trim().toLowerCase()); } catch (x) { setErr(say(x)); }
    setBusy(false);
  };
  const use = async (code: string) => {
    const r = await act.verifyCode(sentTo!, code, {
      displayName: f.displayName.trim(), frontend: s.brand.frontend, adult: true,
      offer: offer ? { kind: f.kind, name: (f.name || f.displayName).trim(), categorySlug: f.categorySlug, headline: f.headline.trim(), areaSlug: f.areaSlug || undefined, fromCents: f.from ? Number(f.from) * 100 : undefined, languages: f.languages } : undefined,
    });
    if (r.created) track(s.brand.frontend, 'signup', { talent: offer, category: f.categorySlug || undefined });
    await s.refresh();
    go(next ?? (r.profile ? `/p/${r.profile.handle}` : r.created ? '/' : '/me'));
    if (r.created) moment('signed-up', offer ? 'Joining as talent' : 'Joining');
  };

  return (
    <div class="join">
      <div class="join-pitch">
        <h1>{offer ? 'Get booked by people near you' : 'Hire talent near you'}</h1>
        <p class="muted">One free account does both: hire people, and offer your own work when you want to.</p>
        <ul class="ticks">
          <li>Show up for people within {s.ref.meta.radiusMi} miles who are looking right now</li>
          <li>Set packages, quote per event, or both</li>
          <li>Star reviews come only from real bookings, so yours mean something</li>
          <li>You keep your full price. The requester pays the service fee on top</li>
        </ul>
        {offer && <JoinPreview f={f} />}
      </div>
      {sentTo ? <div class="join-form card"><h2>Check your email</h2><CodeStep email={sentTo} use={use} back={() => setSentTo(null)} /></div> :
      <form class="join-form card" onSubmit={submit}>
        <div class="seg">
          <button type="button" class={offer ? 'on' : ''} onClick={() => setOffer(true)}>I offer a service</button>
          <button type="button" class={!offer ? 'on' : ''} onClick={() => setOffer(false)}>I only want to hire</button>
        </div>
        <label class="field"><span>Your name</span><input class="input" required value={f.displayName} onInput={(e) => upd({ displayName: e.currentTarget.value })} autocomplete="name" /></label>
        <label class="field"><span>Email</span><input class="input" type="email" required value={f.email} onInput={(e) => upd({ email: e.currentTarget.value })} autocomplete="email" /></label>
        {offer && (
          <>
            <div class="seg sm">
              <button type="button" class={f.kind === 'person' ? 'on' : ''} onClick={() => upd({ kind: 'person' })}>Just me</button>
              <button type="button" class={f.kind === 'business' ? 'on' : ''} onClick={() => upd({ kind: 'business' })}>A business or crew</button>
            </div>
            <label class="field"><span>{f.kind === 'business' ? 'Business name' : 'Name people book you by'}</span><input class="input" value={f.name} onInput={(e) => upd({ name: e.currentTarget.value })} placeholder={f.kind === 'business' ? 'e.g. Bayline Sound' : 'Your name or stage name'} /></label>
            <label class="field"><span>What you do</span>
              <select class="input" required value={f.categorySlug} onChange={(e) => upd({ categorySlug: e.currentTarget.value })}>
                <option value="">Choose</option>
                {(['creative', 'nightlife', 'vendor'] as const).map((g) => (
                  <optgroup label={{ creative: 'Creative', nightlife: 'Nightlife', vendor: 'Vendors' }[g]}>
                    {leaves.filter((c) => c.group === g).map((c) => {
                      const parent = s.ref.categories.find((x) => x.id === c.parentId);
                      return <option value={c.slug}>{parent ? `${parent.name}: ${c.name}` : c.name}</option>;
                    })}
                  </optgroup>
                ))}
              </select>
            </label>
            <label class="field"><span>One line about your work</span><input class="input" required maxLength={120} value={f.headline} onInput={(e) => upd({ headline: e.currentTarget.value })} placeholder="e.g. Wedding films with a documentary feel" /></label>
            <div class="row">
              <label class="field"><span>Where you're based</span>
                <select class="input" value={f.areaSlug} onChange={(e) => upd({ areaSlug: e.currentTarget.value })}>
                  <option value="">Where I am now</option>
                  {localAreas.map((a) => <option value={a.slug}>{a.name}</option>)}
                </select>
              </label>
              <label class="field"><span>Usually from ($)</span><input class="input sm" inputMode="numeric" value={f.from} onInput={(e) => upd({ from: e.currentTarget.value.replace(/\D/g, '') })} placeholder="optional" /></label>
            </div>
            <LanguagePicker value={f.languages} onChange={(languages) => upd({ languages })} />
            <p class="muted sm">You can add packages, photos and more profiles after.</p>
          </>
        )}
        <label class="check"><input type="checkbox" required checked={adult} onChange={(e) => setAdult(e.currentTarget.checked)} /> <span>I'm 18 or older and agree to the <a href="#/legal/terms" target="_blank">terms</a> and <a href="#/legal/privacy" target="_blank">privacy policy</a>.</span></label>
        {err && <p class="problem" role="alert">{err}</p>}
        <button class="btn wide" disabled={busy}>{busy ? 'Sending a code…' : offer ? 'Create my profile' : 'Create account'}</button>
        <p class="muted sm center">No password: we email you a code. Already have an account? <a href={href('/signin', { next: next ?? undefined })}>Sign in</a></p>
      </form>}
    </div>
  );
}


// ---------- your profiles ----------
export function MeScreen() {
  const s = useSession();
  const [adding, setAdding] = useState(false);
  if (!s.me.account) return <div class="narrow"><a class="btn" href="#/signin">Sign in</a></div>;
  const a = s.me.account;
  return (
    <div>
      <h1>{a.displayName}</h1>
      <p class="muted">Plan: {a.plans.length ? a.plans.map((c) => s.ref.meta.plans.find((x) => x.code === c)?.name ?? c).join(' + ') : 'Free'} · <a href="#/plans">change</a></p>
      <WaitingOnYou />
      <h2>Your profiles</h2>
      <p class="muted sm">One account can run several profiles: you as a DJ, your photo business, your crew.</p>
      <div class="tiles">{a.profiles.map((p) => <div class="tile-wrap"><TalentTile p={p} /><a class="btn ghost sm wide" href={`#/edit/${p.handle}`}>Edit</a></div>)}
        <button class="talent-tile add" onClick={() => setAdding(true)}><span class="plus">+</span>Add a profile</button>
      </div>
      {adding && <AddProfile onClose={() => setAdding(false)} />}
      <EmailSettings />
      <BlockedList />
      <SignOutEverywhere />
      <YourData />
    </div>
  );
}

function EmailSettings() {
  const r = useLoad(() => get.emailPrefs(), []);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  if (!r.data) return null;
  const p = r.data;
  const set = async (x: Partial<{ messages: boolean; activity: boolean }>) => {
    setErr(''); setSaved(false);
    try { await act.setEmailPrefs({ messages: p.messages, activity: p.activity, ...x }); r.reload(); setSaved(true); } catch (e) { setErr(say(e)); }
  };
  return (
    <section class="email-settings">
      <h2>Emails</h2>
      <p class="muted sm">{p.email ? <>We email {p.email}. Bookings, payments and sign-in codes always come by email.</> : 'Add an email to get booking news by email.'}</p>
      <ChangeEmail current={p.email} done={r.reload} />
      <label class="check"><input type="checkbox" checked={p.messages} onChange={(e) => set({ messages: e.currentTarget.checked })} /> <span>New messages (one email per conversation until you read it)</span></label>
      <label class="check"><input type="checkbox" checked={p.activity} onChange={(e) => set({ activity: e.currentTarget.checked })} /> <span>Reviews, comments, recommendations and gig replies</span></label>
      {err && <p class="problem" role="alert">{err}</p>}
      <p class="muted sm" role="status">{saved ? 'Saved.' : ''}</p>
    </section>
  );
}

/** Opened from the link at the bottom of an email: turn that kind of email off, no sign-in needed. */
export function EmailOffScreen() {
  const { query } = useRoute();
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const topic = query.get('topic');
  const what = topic === 'messages' ? 'new messages' : 'reviews, comments and gig replies';
  return (
    <div class="narrow">
      <h1>Turn off emails</h1>
      {done ? (
        <><p>Done. You won't get emails about {done} any more.</p><p class="muted sm">Bookings, payments and sign-in codes still come by email. You can turn these back on in <a href="#/me">your account</a>.</p></>
      ) : (
        <>
          <p>Stop emails about {what}?</p>
          {err && <p class="problem" role="alert">{err}</p>}
          <button class="btn" disabled={busy} onClick={async () => {
            setBusy(true); setErr('');
            try { const r = await act.emailOff({ a: query.get('a') ?? '', t: query.get('t') ?? '', topic: topic ?? '' }); setDone(r.what); } catch (e) { setErr(say(e)); setBusy(false); }
          }}>{busy ? 'Turning off…' : 'Turn them off'}</button>
        </>
      )}
    </div>
  );
}

function SignOutEverywhere() {
  const s = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <section class="signout-all">
      <h2>Signed in somewhere you shouldn't be?</h2>
      <p class="muted sm">Sign out on every phone and computer, this one included. You sign back in with a new code.</p>
      {err && <p class="problem" role="alert">{err}</p>}
      <button class="btn ghost sm" disabled={busy} onClick={async () => {
        setBusy(true); setErr('');
        try { await act.signoutEverywhere(); await s.refresh(); go('/signin'); } catch (x) { setErr(say(x)); setBusy(false); }
      }}>{busy ? 'Signing out…' : 'Sign out everywhere'}</button>
    </section>
  );
}

function AddProfile({ onClose }: { onClose: () => void }) {
  const s = useSession();
  const [f, setF] = useState({ name: '', categorySlug: '', headline: '', kind: 'person' as 'person' | 'business' });
  const [err, setErr] = useState('');
  const leaves = s.ref.categories.filter((c) => !s.ref.categories.some((k) => k.parentId === c.id));
  return (
    <Modal title="Add a profile" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        try { const p = await act.addProfile(f); await s.refresh(); go(`/edit/${p.handle}`, { tab: 'work' }); onClose(); } catch (x) { setErr(say(x)); }
      }}>
        <label class="field"><span>Name</span><input class="input" required value={f.name} onInput={(e) => setF({ ...f, name: e.currentTarget.value })} /></label>
        <label class="field"><span>What it offers</span>
          <select class="input" required value={f.categorySlug} onChange={(e) => setF({ ...f, categorySlug: e.currentTarget.value })}>
            <option value="">Choose</option>{leaves.map((c) => <option value={c.slug}>{c.name}</option>)}
          </select>
        </label>
        <label class="field"><span>One line</span><input class="input" required value={f.headline} onInput={(e) => setF({ ...f, headline: e.currentTarget.value })} /></label>
        <label class="check"><input type="checkbox" checked={f.kind === 'business'} onChange={(e) => setF({ ...f, kind: e.currentTarget.checked ? 'business' : 'person' })} /> It's a business or crew</label>
        {err && <p class="problem">{err}</p>}
        <button class="btn wide">Add profile</button>
      </form>
    </Modal>
  );
}

// ---------- plans ----------
export function PlansScreen() {
  const s = useSession();
  const [err, setErr] = useState('');
  const [checkout, setCheckout] = useState<null | { code: 'passport' | 'business'; cancel: boolean }>(null);
  const [done, setDone] = useState<null | 'passport' | 'business'>(null);
  const has = (c: string) => s.me.account?.plans.includes(c);
  const toggle = (c: 'passport' | 'business') => {
    if (!s.me.account) return go('/join', { next: '/plans' });
    setErr(''); setCheckout({ code: c, cancel: !!has(c) });
  };
  const [ends, setEnds] = useState<string | null>(null);
  const confirm = async () => {
    if (!checkout) return;
    try {
      const r = await act.unsubscribe(checkout.code);
      await s.refresh();
      setEnds(r.endsOn); setCheckout(null);
    } catch (e) { setErr(say(e)); }
  };
  const plan = checkout ? s.ref.meta.plans.find((x) => x.code === checkout.code) : undefined;
  const away = s.ref.cities.filter((c) => !c.launched).map((c) => c.name);
  const firstProfile = s.me.account?.profiles[0];
  return (
    <div>
      <h1>Plans</h1>
      <p class="muted">Free covers everything within {s.ref.meta.radiusMi} miles of you: search, book, message, review, post gig calls.</p>
      {err && <p class="problem">{err}</p>}
      <div class="plans">
        <div class="plan card"><b>Free</b><div class="big-money">$0</div><ul class="ticks"><li>Everything local</li><li>Offer your work, take bookings</li><li>Gig calls in your categories</li></ul></div>
        {s.ref.meta.plans.map((p) => (
          <div class={`plan card ${p.code === 'passport' ? 'lead' : ''}`}>
            <b>{p.name}</b><div class="big-money">{money(p.priceCents)}<span class="muted sm">/{p.period}</span></div>
            <ul class="ticks">{p.perks.map((x) => <li>{x}</li>)}</ul>
            <button class={`btn wide ${has(p.code) ? 'ghost' : ''}`} onClick={() => toggle(p.code)}>{has(p.code) ? 'Cancel' : `Start ${p.name}`}</button>
          </div>
        ))}
      </div>
      <p class="muted sm">Talent with Passport choose extra cities where they count as local. Hirers with Passport can book anywhere.</p>
      <div class="plan-who">
        <div class="card"><b>Hiring?</b><p class="muted sm">Stay free while what you need is near you. Passport is for booking in {away.join(', ')} and every new city; Business is for venues, managers and agencies who hire every week.</p></div>
        <div class="card"><b>Offering your work?</b><p class="muted sm">Free gets you found by everyone within {s.ref.meta.radiusMi} miles and keeps your full price. Passport makes you local in other cities you choose, with no out-of-town fee for the people who book you there.</p></div>
      </div>
      {checkout && plan && checkout.cancel && (
        <Modal title={`Cancel ${plan.name}?`} onClose={() => setCheckout(null)}>
          <p>You keep {plan.name} until the end of the month you paid for, then you're back on Free. Nothing you've booked changes.</p>
          {err && <p class="problem sm">{err}</p>}
          <div class="row"><button class="btn" onClick={confirm}>Cancel {plan.name}</button><button class="btn ghost" onClick={() => setCheckout(null)}>Keep it</button></div>
        </Modal>
      )}
      {checkout && plan && !checkout.cancel && (
        <PayDialog title={`Start ${plan.name}`} label={`${plan.name}, first month`} amountCents={plan.priceCents}
          pay={(card) => act.subscribe(checkout.code, card)} onClose={() => setCheckout(null)}
          onPaid={async () => { await s.refresh(); setDone(checkout.code); setCheckout(null); }}>
          <ul class="ticks">{plan.perks.map((x) => <li>{x}</li>)}</ul>
          <p class="muted sm">{money(plan.priceCents)} a month by card, renewing monthly. Cancel any time from this page; it runs to the end of the month you paid for.</p>
        </PayDialog>
      )}
      {ends && <div class="good-note">Cancelled. You keep it until {date(ends)}. <a href="#/payments">Your payments</a></div>}
      {done && (
        <Modal title={done === 'passport' ? 'Passport is on' : 'Business is on'} onClose={() => setDone(null)}>
          {done === 'passport'
            ? <ul class="ticks"><li>You can book and message people in {away.join(', ')}.</li>{firstProfile && <li>Choose the cities where <b>{firstProfile.name}</b> counts as local.</li>}</ul>
            : <ul class="ticks"><li>Save people to shortlists with notes, side by side.</li><li>See who applied to your gig calls and sort them.</li><li>Passport is included.</li></ul>}
          <div class="row">
            {done === 'passport' && firstProfile ? <a class="btn" href={href(`/edit/${firstProfile.handle}`, { tab: 'travel' })} onClick={() => setDone(null)}>Choose your cities</a>
              : done === 'business' ? <a class="btn" href="#/lists" onClick={() => setDone(null)}>Open shortlists</a>
              : <a class="btn" href={href('/search', { preview: '1' })} onClick={() => setDone(null)}>Search every city</a>}
            <button class="btn ghost" onClick={() => setDone(null)}>Close</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------- gig calls and the community feed ----------
export function GigsScreen() {
  const s = useSession();
  const { query } = useRoute();
  const category = query.get('category') ?? '';
  const kind = query.get('kind') ?? '';
  const feed = useLoad(() => get.feed({ ...(category ? { category } : {}), ...(kind ? { kind } : {}) }), [category, kind]);
  const [posting, setPosting] = useState(false);
  const roots = s.ref.categories.filter((c) => !c.parentId);
  const w = s.brand.words ?? {};
  return (
    <div>
      <div class="results-head">
        <h1>{w.gigs ?? 'Gig calls'}</h1>
        <button class="btn" onClick={() => (s.me.account ? setPosting(true) : go('/join', { next: '/gigs' }))}>Post</button>
      </div>
      <p class="muted">{w.gigsBlurb ?? 'People near you who need someone. Talent can apply with one tap.'}</p>
      <div class="chips">
        {([['', 'Everything'], ['gig_call', 'Gig calls'], ['question', 'Questions'], ['post', 'News']] as const).map(([k, l]) =>
          <a class={`chip ${kind === k ? 'on' : ''}`} href={href('/gigs', { category: category || undefined, kind: k || undefined })}>{l}</a>)}
      </div>
      <div class="chips scroll-x">
        <a class={`chip ${!category ? 'on' : ''}`} href={href('/gigs', { kind: kind || undefined })}>All categories</a>
        {roots.map((c) => <a class={`chip ${category === c.slug ? 'on' : ''}`} href={href('/gigs', { category: c.slug, kind: kind || undefined })}>{c.name}</a>)}
      </div>
      {feed.loading && <Loading />}
      {feed.error ? <Problem error={feed.error} /> : null}
      {feed.data?.length === 0 && <Empty title="Nothing here yet">Be the first to post.</Empty>}
      <div class="list">{feed.data?.map((p) => <PostCard p={p} reload={feed.reload} />)}</div>
      {posting && <Composer onClose={() => setPosting(false)} done={feed.reload} />}
    </div>
  );
}

const KIND_LABEL: Record<Post['kind'], string> = { gig_call: 'Gig call', question: 'Question', post: 'News' };

/** One post in a feed: gig call (apply / see who applied), question or news, with its replies. */
export function PostCard({ p, reload }: { p: Post; reload: () => void }) {
  const s = useSession();
  const [applying, setApplying] = useState(false);
  const [seeing, setSeeing] = useState(false);
  const [replies, setReplies] = useState(false);
  const needAccount = (fn: () => void) => (s.me.account ? fn() : go('/join', { next: location.hash.slice(1) }));
  return (
    <div class="post card">
      <div class="post-top">
        <Badge tone={p.kind === 'gig_call' ? 'accent' : 'plain'}>{KIND_LABEL[p.kind]}</Badge>
        {p.mine && <Badge tone="good">Yours</Badge>}
        <span class="muted sm">{s.cat(p.categoryId)?.name} · {s.cityName(p.cityId)} · {date(p.createdAt)}</span>
      </div>
      <b class="post-title">{p.title}</b>
      {p.body && <p>{p.body}</p>}
      <div class="post-foot">
        {p.gigDate && <span>{date(p.gigDate)}</span>}
        {p.budgetCents && <b>Budget {money(p.budgetCents)}</b>}
        <span class="muted sm">{p.authorHandle ? <a href={`#/p/${p.authorHandle}`}>{p.authorName}</a> : p.authorName}{p.kind === 'gig_call' ? ` · ${p.applicationCount} applied` : ''}</span>
        <button class="link sm" onClick={() => setReplies(true)}>{p.replyCount ? `${p.replyCount} ${p.replyCount === 1 ? 'reply' : 'replies'}` : 'Reply'}</button>
        {p.kind === 'gig_call' && (p.mine
          ? <button class="btn sm" onClick={() => setSeeing(true)}>See who applied</button>
          : <button class="btn sm" onClick={() => needAccount(() => setApplying(true))}>Apply</button>)}
      </div>
      {applying && <Apply post={p} onClose={() => setApplying(false)} done={reload} />}
      {seeing && <Applicants post={p} onClose={() => { setSeeing(false); reload(); }} />}
      {replies && <Replies post={p} onClose={() => { setReplies(false); reload(); }} />}
    </div>
  );
}

function Replies({ post, onClose }: { post: Post; onClose: () => void }) {
  const s = useSession();
  const list = useLoad(() => get.replies(post.id), [post.id]);
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  return (
    <Modal title={post.title} onClose={onClose}>
      {post.body && <p class="muted">{post.body}</p>}
      {list.loading && <Loading />}
      {list.data?.length === 0 && <p class="muted">No replies yet.</p>}
      <div class="replies">{list.data?.map((r) => <div class="reply"><b>{r.authorName}</b> <span class="muted sm">· {date(r.at)}</span><p>{r.body}</p></div>)}</div>
      {s.me.account
        ? <form onSubmit={async (e) => { e.preventDefault(); try { await act.reply(post.id, body); setBody(''); list.reload(); } catch (x) { setErr(say(x)); } }}>
            <textarea class="input" rows={2} required maxLength={4000} value={body} onInput={(e) => setBody(e.currentTarget.value)} placeholder={post.kind === 'question' ? 'Share what you know' : 'Write a reply'} aria-label="Reply" />
            {err && <p class="problem sm">{err}</p>}
            <button class="btn sm">Reply</button>
          </form>
        : <a class="btn sm" href={href('/join', { next: '/gigs' })}>Join to reply</a>}
    </Modal>
  );
}

/** Post a gig call, a question or news. */
export function Composer({ onClose, done, initial = 'gig_call' }: { onClose: () => void; done: () => void; initial?: Post['kind'] }) {
  const s = useSession();
  const [f, setF] = useState({ kind: initial, categoryId: '', title: '', body: '', gigDate: '', budget: '' });
  const [err, setErr] = useState('');
  const gig = f.kind === 'gig_call';
  return (
    <Modal title={gig ? 'Post a gig call' : f.kind === 'question' ? 'Ask a question' : 'Share news'} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        try {
          await act.post({ categoryId: f.categoryId, kind: f.kind, title: f.title, body: f.body, gigDate: gig && f.gigDate ? f.gigDate : undefined, budgetCents: gig && f.budget ? Number(f.budget) * 100 : undefined });
          done(); onClose();
          if (gig) moment('gig-call-posted', 'Posting a gig call');
        } catch (x) { setErr(say(x)); }
      }}>
        <div class="seg">{(['gig_call', 'question', 'post'] as const).map((k) => <button type="button" class={f.kind === k ? 'on' : ''} onClick={() => setF({ ...f, kind: k })}>{KIND_LABEL[k]}</button>)}</div>
        <label class="field"><span>{gig ? 'Who you need' : 'Topic'}</span>
          <select class="input" required value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.currentTarget.value })}>
            <option value="">Choose</option>{s.ref.categories.map((c) => <option value={c.id}>{c.parentId ? '  ' : ''}{c.name}</option>)}
          </select>
        </label>
        <label class="field"><span>{gig ? 'Title' : f.kind === 'question' ? 'Your question' : 'Headline'}</span><input class="input" required maxLength={200} value={f.title} onInput={(e) => setF({ ...f, title: e.currentTarget.value })}
          placeholder={gig ? 'e.g. DJ for a rooftop birthday, 80 people' : f.kind === 'question' ? 'e.g. Who rents a photo booth near Seminole Heights?' : 'e.g. Open decks night, first Tuesday'} /></label>
        <label class="field"><span>Details</span><textarea class="input" rows={3} maxLength={4000} value={f.body} onInput={(e) => setF({ ...f, body: e.currentTarget.value })} /></label>
        {gig && <div class="row">
          <label class="field"><span>Date</span><input class="input" type="date" value={f.gigDate} onInput={(e) => setF({ ...f, gigDate: e.currentTarget.value })} /></label>
          <label class="field"><span>Budget ($)</span><input class="input sm" inputMode="numeric" value={f.budget} onInput={(e) => setF({ ...f, budget: e.currentTarget.value.replace(/\D/g, '') })} /></label>
        </div>}
        {err && <p class="problem">{err}</p>}
        <button class="btn wide">Post</button>
      </form>
    </Modal>
  );
}

function Apply({ post, onClose, done }: { post: Post; onClose: () => void; done: () => void }) {
  const s = useSession();
  const profiles = s.me.account?.profiles ?? [];
  const [pid, setPid] = useState(profiles[0]?.id ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  return (
    <Modal title={`Apply: ${post.title}`} onClose={onClose}>
      {profiles.length === 0
        ? <><p>You need a profile to apply.</p><a class="btn" href="#/me" onClick={onClose}>Add a profile</a></>
        : <form onSubmit={async (e) => { e.preventDefault(); try { await act.apply(post.id, pid, msg); done(); onClose(); } catch (x) { setErr(say(x)); } }}>
            <label class="field"><span>Apply as</span><select class="input" value={pid} onChange={(e) => setPid(e.currentTarget.value)}>{profiles.map((p) => <option value={p.id}>{p.name}</option>)}</select></label>
            <label class="field"><span>Message</span><textarea class="input" rows={3} value={msg} onInput={(e) => setMsg(e.currentTarget.value)} placeholder="Why you're a fit, and your price for this." /></label>
            {err && <p class="problem">{err}</p>}
            <button class="btn wide">Send application</button>
          </form>}
    </Modal>
  );
}

/** How their card will look in search, filled in as they type. */
function JoinPreview({ f }: { f: { displayName: string; name: string; categorySlug: string; headline: string; areaSlug: string; from: string; kind: 'person' | 'business'; languages: LanguageCode[] } }) {
  const s = useSession();
  const cat = f.categorySlug ? s.cat(f.categorySlug) : undefined;
  const area = s.ref.areas.find((a) => a.slug === f.areaSlug);
  const card: ProfileCard = {
    id: 'preview', handle: '', kind: f.kind, name: (f.name || f.displayName).trim() || (f.kind === 'business' ? 'Your business' : 'Your name'),
    headline: f.headline.trim() || (cat ? `${cat.name}, Tampa Bay` : 'One line about your work'),
    cityId: area?.cityId ?? 'c-tpa', areaId: area?.id ?? null, categoryIds: cat ? [cat.id] : [],
    fromCents: f.from ? Number(f.from) * 100 : null, rating: null, reviewCount: 0, recommendationCount: 0, distanceMi: 0,
    access: 'local', featured: false, hasDeal: false, verified: false, avatarUrl: null, seed: false, languages: f.languages,
  };
  return (
    <div class="join-preview" aria-label="Preview of your card in search">
      <span class="muted sm">How people will find you</span>
      <div class="join-preview-card" inert><TalentRow p={card} /></div>
      <span class="muted sm">Add photos of your work, packages and a calendar right after.</span>
    </div>
  );
}

/** The few things that need this person now: requests to answer, quotes to accept, bookings to confirm or review. */
function WaitingOnYou() {
  const s = useSession();
  const list = useLoad(get.bookings, [s.me.account?.id]);
  if (!list.data) return null;
  const mine = new Set(s.me.account!.profiles.map((p) => p.id));
  const items = list.data.flatMap((b) => {
    const prov = mine.has(b.providerProfileId);
    const say = prov
      ? b.status === 'requested' ? `${b.requesterName} wants ${b.packageName ?? 'a quote'} on ${date(b.eventDate)}: answer` : null
      : b.status === 'quoted' ? `${b.providerName} sent a quote: accept or decline`
      : b.status === 'accepted' ? `${b.providerName} accepted: pay to lock ${date(b.eventDate)}` : null;
    return say ? [{ id: b.id, say }] : [];
  });
  if (!items.length) return null;
  return (
    <section class="waiting">
      <h2>Waiting on you</h2>
      <div class="list">{items.map((x) => <a class="card waiting-row" href={href(`/bookings/${x.id}`)}>{x.say} →</a>)}</div>
    </section>
  );
}
