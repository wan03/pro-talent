// Editing your own profile: basics, photo and work, services and packages, travel and Passport cities.
// Every save goes straight to the server and the screen shows what came back.
import { moment, useWhere } from './feedback.tsx';
import { PayDialog, PayoutsPanel } from './pay.tsx';
import { useEffect, useState } from 'preact/hooks';
import type { Category, FeaturedOption, PortfolioItem, ProfileFull, RentalItem, Service } from '@tt/contract/core';
import { act, get, say, type DealEdit, type RentalEdit, type ServiceEdit } from './api.ts';
import { go, href, useRoute, useSession } from './app.tsx';
import { Avatar, Badge, Empty, Loading, PortfolioTile, Problem, date, money, useLoad } from './parts.tsx';
import { Calendar } from './calendar.tsx';
import { CANCEL_POLICIES, LESSON_AGES, LESSON_LEVELS, LESSON_WHERE, type CancelPolicyCode, type LessonInfo, type LessonType } from '@tt/contract/core';
import { ClassesPanel, optionLine } from './lessons.tsx';

const TABS = [['basics', 'Basics'], ['work', 'Photo and work'], ['services', 'Services and prices'], ['travel', 'Travel'], ['calendar', 'Calendar'], ['deals', 'Deals'], ['rentals', 'Rentals'], ['promote', 'Get featured'], ['payouts', 'Get paid'], ['verify', 'Get verified']] as const;
type Tab = (typeof TABS)[number][0];

const dollars = (c: number | null | undefined) => (c ? String(c / 100) : '');
const cents = (d: string) => Math.round(Number(d.replace(/[^\d.]/g, '') || 0) * 100);

/** Save button state: what happened to the last save, in words. */
function useSave() {
  const [st, set] = useState<{ busy: boolean; msg: string; bad: boolean }>({ busy: false, msg: '', bad: false });
  const run = async (fn: () => Promise<unknown>, ok = 'Saved') => {
    set({ busy: true, msg: '', bad: false });
    try { await fn(); set({ busy: false, msg: ok, bad: false }); return true; } catch (e) { set({ busy: false, msg: say(e), bad: true }); return false; }
  };
  const Note = () => (st.msg ? <span class={st.bad ? 'problem sm' : 'saved sm'} role="status">{st.msg}</span> : null);
  return { busy: st.busy, run, Note };
}

export function EditScreen({ handle }: { handle: string }) {
  const s = useSession();
  const { query } = useRoute();
  const tab = (query.get('tab') ?? 'basics') as Tab;
  const [p, setP] = useState<ProfileFull | null>(null);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    setP(null); setErr(null);
    get.profile(handle).then((x) => setP(x as ProfileFull), setErr);
  }, [handle, s.me.account?.id]);

  useWhere(p ? { screen: 'edit', label: `Profile editor · ${p.name} · ${tab} tab`, ids: { profileHandle: handle }, state: { tab, services: p.services.length, teaches: p.services.some((x) => x.kind === 'lesson') } } : null);
  useEffect(() => { document.querySelector('.edit-tabs a.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [tab, !!p]);
  if (!s.me.account) return <Empty title="Sign in to edit your profile"><a class="btn" href="#/signin">Sign in</a></Empty>;
  if (err) return <Problem error={err} />;
  if (!p) return <Loading />;
  if (!s.me.account.profiles.some((x) => x.id === p.id)) return <Empty title="This is not one of your profiles"><a href={`#/p/${handle}`}>See the profile</a></Empty>;
  const update = async (next: ProfileFull) => { setP(next); await s.refresh(); };

  return (
    <div class="edit">
      <div class="edit-head">
        <Avatar name={p.name} url={p.avatarUrl} size={56} square={p.kind === 'business'} />
        <div><h1>Edit {p.name}</h1><a href={`#/p/${p.handle}`}>See it as others do →</a></div>
      </div>
      <div class="tabs edit-tabs" role="tablist">
        {TABS.map(([k, l]) => <a role="tab" aria-selected={tab === k} class={tab === k ? 'on' : ''} href={href(`/edit/${p.handle}`, { tab: k })}>{l}</a>)}
      </div>
      {tab === 'basics' && <Basics p={p} done={update} />}
      {tab === 'work' && <Work p={p} done={update} />}
      {tab === 'services' && <Services p={p} done={update} />}
      {tab === 'travel' && <Travel p={p} done={update} />}
      {tab === 'calendar' && <BusyDays p={p} />}
      {tab === 'deals' && <Deals p={p} done={update} />}
      {tab === 'rentals' && <Rentals p={p} done={update} />}
      {tab === 'promote' && <Promote p={p} />}
      {tab === 'payouts' && <PayoutsPanel handle={p.handle} />}
      {tab === 'verify' && <Verify p={p} />}
    </div>
  );
}

// ---------- basics ----------
function Basics({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const s = useSession();
  const area = s.ref.areas.find((a) => a.id === p.areaId);
  const [f, setF] = useState({ name: p.name, headline: p.headline, about: p.about, areaSlug: area?.slug ?? '' });
  const save = useSave();
  const byCity = s.ref.cities.map((c) => [c, s.ref.areas.filter((a) => a.cityId === c.id)] as const).filter(([, as]) => as.length);
  return (
    <form class="card form" onSubmit={(e) => { e.preventDefault(); save.run(async () => done(await act.editProfile(p.handle, { ...f, areaSlug: f.areaSlug || null }))); }}>
      <label class="field"><span>{p.kind === 'business' ? 'Business name' : 'Name people book you by'}</span>
        <input class="input" required minLength={2} maxLength={80} value={f.name} onInput={(e) => setF({ ...f, name: e.currentTarget.value })} /></label>
      <label class="field"><span>One line about what you do</span>
        <input class="input" required minLength={2} maxLength={120} value={f.headline} onInput={(e) => setF({ ...f, headline: e.currentTarget.value })} placeholder="e.g. Bilingual wedding photographer, South Tampa" /></label>
      <label class="field"><span>Where you're based</span>
        <select class="input" value={f.areaSlug} onChange={(e) => setF({ ...f, areaSlug: e.currentTarget.value })}>
          <option value="">Not set</option>
          {byCity.map(([c, as]) => <optgroup label={c.name}>{as.map((a) => <option value={a.slug}>{a.name}</option>)}</optgroup>)}
        </select>
        <span class="muted sm">Distance and the {s.ref.meta.radiusMi}-mile local area are measured from here.</span></label>
      <label class="field"><span>About</span>
        <textarea class="input" rows={6} maxLength={3000} value={f.about} onInput={(e) => setF({ ...f, about: e.currentTarget.value })}
          placeholder="Who you work with, what a day with you is like, how fast you deliver. A few lines is plenty." /></label>
      <div class="row"><button class="btn" disabled={save.busy}>Save</button><save.Note /></div>
    </form>
  );
}

// ---------- photo and work ----------
function Work({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const s = useSession();
  const photo = useSave();
  const add = useSave();
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [kind, setKind] = useState<'photo' | 'video' | 'audio'>('photo');
  const [fileKey, setFileKey] = useState(0);
  const setAvatar = (f: File) => photo.run(async () => {
    const { url } = await act.upload(f);
    done(await act.editProfile(p.handle, { avatarUrl: url }));
  }, 'Photo updated');
  return (
    <>
      <section class="card form">
        <h2>{p.kind === 'business' ? 'Logo or photo' : 'Your photo'}</h2>
        <div class="row">
          <Avatar name={p.name} url={p.avatarUrl} size={96} square={p.kind === 'business'} />
          <div class="stack">
            <label class="btn ghost sm file-btn">{p.avatarUrl ? 'Change photo' : 'Upload a photo'}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) setAvatar(f); }} /></label>
            {p.avatarUrl && <button type="button" class="link sm" onClick={() => photo.run(async () => done(await act.editProfile(p.handle, { avatarUrl: null })), 'Photo removed')}>Remove photo</button>}
            <span class="muted sm">A clear photo of you, or your logo. Square works best.</span>
            <photo.Note />
          </div>
        </div>
      </section>

      <section class="card form">
        <h2>Work <span class="muted">· {p.portfolio.length} of 24</span></h2>
        <p class="muted sm">3 to 6 of your best pieces sell better than 20 ordinary ones. The first one shows on your card.</p>
        <form class="add-work" onSubmit={(e) => {
          e.preventDefault();
          if (!file) return;
          add.run(async () => {
            const { url } = await act.upload(file);
            done(await act.addWork(p.handle, { mediaUrl: url, caption, mediaKind: kind }));
            setFile(null); setCaption(''); setFileKey(fileKey + 1);
          }, 'Added');
        }}>
          <label class="field"><span>Picture</span>
            <input key={fileKey} class="input" type="file" accept="image/jpeg,image/png,image/webp" required onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)} /></label>
          <label class="field"><span>Caption</span>
            <input class="input" required maxLength={140} value={caption} onInput={(e) => setCaption(e.currentTarget.value)} placeholder="e.g. First dance at Armature Works" /></label>
          <label class="field"><span>It's a</span>
            <select class="input" value={kind} onChange={(e) => setKind(e.currentTarget.value as typeof kind)}>
              <option value="photo">Photo</option><option value="video">Video (add a still for now)</option><option value="audio">Track or mix (add cover art for now)</option>
            </select></label>
          <div class="row"><button class="btn" disabled={add.busy || p.portfolio.length >= 24}>{add.busy ? 'Uploading…' : 'Add to work'}</button><add.Note /></div>
          <span class="muted sm">In the prototype, video and audio pieces show a picture; playing them comes with the real backend.</span>
        </form>
        <div class="work-edit">{p.portfolio.map((it, i) => <WorkItem key={it.id} it={it} i={i} n={p.portfolio.length} done={done} venues={s.ref.venues} />)}</div>
      </section>
    </>
  );
}

function WorkItem({ it, i, n, done, venues }: { it: PortfolioItem; i: number; n: number; done: (p: ProfileFull) => void; venues: { id: string; name: string }[] }) {
  const [caption, setCaption] = useState(it.caption);
  const save = useSave();
  useEffect(() => setCaption(it.caption), [it.caption]);
  return (
    <div class="work-item">
      <PortfolioTile item={it} />
      <input class="input sm" aria-label="Caption" value={caption} maxLength={140} onInput={(e) => setCaption(e.currentTarget.value)}
        onBlur={() => caption.trim() && caption !== it.caption && save.run(async () => done(await act.editWork(it.id, { caption: caption.trim() })))} />
      <select class="input sm" aria-label="Venue" value={it.venueId ?? ''} onChange={(e) => save.run(async () => done(await act.editWork(it.id, { venueId: e.currentTarget.value || null })))}>
        <option value="">No venue</option>{venues.map((v) => <option value={v.id}>{v.name}</option>)}
      </select>
      <div class="row tight">
        <button type="button" class="btn ghost xs" disabled={i === 0} aria-label="Move earlier" onClick={() => save.run(async () => done(await act.editWork(it.id, { position: i - 1 })))}>←</button>
        <button type="button" class="btn ghost xs" disabled={i === n - 1} aria-label="Move later" onClick={() => save.run(async () => done(await act.editWork(it.id, { position: i + 1 })))}>→</button>
        <button type="button" class="link sm danger" onClick={() => save.run(async () => done(await act.deleteWork(it.id)))}>Remove</button>
        <save.Note />
      </div>
    </div>
  );
}

// ---------- services and packages ----------
function Services({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const [adding, setAdding] = useState<null | 'gig' | 'lesson'>(null);
  return (
    <>
      <p class="muted">Packages let people book right away with a set price. Quotes are for jobs that vary; you send a price after they ask. You can offer both. Teach what you do? Add lessons: one-to-one, packs, or group classes.</p>
      {p.services.map((svc) => <ServiceForm key={svc.id} p={p} svc={svc} done={done} />)}
      {adding
        ? <ServiceForm p={p} kind={adding} done={(x) => { done(x); setAdding(null); }} cancel={() => setAdding(null)} />
        : p.services.length < 6 && <div class="row">
            <button class="btn ghost" onClick={() => setAdding('gig')}>+ Add another service</button>
            {!p.services.some((x) => x.kind === 'lesson') && <button class="btn ghost" onClick={() => setAdding('lesson')}>+ Add lessons</button>}
          </div>}
      <CancelPolicyPanel p={p} done={done} />
      <ClassesPanel p={p} />
    </>
  );
}

/** Today in Tampa, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

// ---------- cancellations ----------
const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);
function CancelPolicyPanel({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const [pick, setPick] = useState<CancelPolicyCode>(p.cancelPolicy);
  const save = useSave();
  return (
    <form class="card form" onSubmit={(e) => { e.preventDefault(); save.run(async () => done(await act.editProfile(p.handle, { cancelPolicy: pick }))); }}>
      <fieldset class="field">
        <legend><b>If the client cancels</b></legend>
        <span class="muted sm">Clients see this before they pay, and a booking keeps the rule it was paid under. If you cancel, the client gets everything back. Lessons have their own rule: 24 hours before the next lesson.</span>
        {Object.values(CANCEL_POLICIES).map((x) => (
          <label class="check">
            <input type="radio" name="cancel-policy" value={x.code} checked={pick === x.code} onChange={() => setPick(x.code)} />
            <span><b>{x.name}</b> · full refund until {days(x.fullRefundDays)} before the date; after that you keep {x.lateKeepPct}% of your price.</span>
          </label>
        ))}
      </fieldset>
      <div class="row"><button class="btn" disabled={save.busy || pick === p.cancelPolicy}>Save</button><save.Note /></div>
    </form>
  );
}

interface PkgDraft { name: string; price: string; hours: string; includes: string; type: LessonType; count: string; seats: string }
const blankPkg = (lesson: boolean, type: LessonType = 'single'): PkgDraft => ({ name: lesson ? { single: 'One lesson', pack: 'Pack of 4', group: 'Group class' }[type] : '', price: '', hours: lesson ? '60' : '', includes: '', type, count: type === 'pack' ? '4' : '1', seats: type === 'group' ? '8' : '' });
const draftOf = (svc?: Service, kind: 'gig' | 'lesson' = 'gig') => {
  const lesson = (svc?.kind ?? kind) === 'lesson';
  return {
    kind: lesson ? 'lesson' as const : 'gig' as const,
    lesson: svc?.lesson ?? { level: 'Beginner', ages: 'Adults', where: ['studio'] } as LessonInfo,
    categorySlug: '', title: svc?.title ?? (lesson ? '' : ''), description: svc?.description ?? '', pricingMode: svc?.pricingMode ?? 'packages',
    from: dollars(svc?.fromCents), attributes: { ...(svc?.attributes ?? {}) },
    packages: svc ? svc.packages.map((x) => ({
      name: x.name, price: dollars(x.priceCents), includes: x.includes.join('\n'),
      // Lessons are timed in minutes, gigs in hours.
      hours: x.durationMin ? String(lesson ? x.durationMin : x.durationMin / 60) : '',
      type: x.lesson?.type ?? 'single', count: String(x.lesson?.count ?? 1), seats: x.lesson?.seats ? String(x.lesson.seats) : '',
    })) as PkgDraft[] : lesson ? [blankPkg(true)] : [],
  };
};

function ServiceForm({ p, svc, kind = 'gig', done, cancel }: { p: ProfileFull; svc?: Service; kind?: 'gig' | 'lesson'; done: (p: ProfileFull) => void; cancel?: () => void }) {
  const s = useSession();
  const leaves = s.ref.categories.filter((c) => !s.ref.categories.some((k) => k.parentId === c.id));
  const [f, setF] = useState(() => ({ ...draftOf(svc, kind), categorySlug: s.cat(svc?.categoryId ?? p.categoryIds[0] ?? '')?.slug ?? '' }));
  const save = useSave();
  const cat: Category | undefined = s.ref.categories.find((c) => c.slug === f.categorySlug);
  const lesson = f.kind === 'lesson';
  const usesPackages = lesson || f.pricingMode !== 'quote';
  const setPkg = (i: number, x: Partial<PkgDraft>) => setF({ ...f, packages: f.packages.map((k, j) => (j === i ? { ...k, ...x } : k)) });
  const setLesson = (x: Partial<LessonInfo>) => setF({ ...f, lesson: { ...f.lesson, ...x } });
  const toBody = (): ServiceEdit => ({
    categorySlug: f.categorySlug, title: f.title.trim(), description: f.description, pricingMode: lesson ? 'packages' : f.pricingMode as ServiceEdit['pricingMode'],
    fromCents: cents(f.from), attributes: f.attributes,
    kind: f.kind, lesson: lesson ? f.lesson : null,
    packages: usesPackages ? f.packages.map((k) => ({
      name: k.name.trim(), priceCents: cents(k.price),
      durationMin: k.hours ? Math.round(Number(k.hours) * (lesson ? 1 : 60)) : null,
      includes: k.includes.split('\n').map((x) => x.trim()).filter(Boolean),
      lesson: lesson ? { type: k.type, count: k.type === 'pack' ? Math.max(2, Number(k.count) || 2) : 1, ...(k.type === 'group' ? { seats: Math.max(2, Number(k.seats) || 2) } : {}) } : null,
    })) : [],
  });
  return (
    <form class="card form svc-form" onSubmit={(e) => {
      e.preventDefault();
      save.run(async () => { done(svc ? await act.saveService(p.handle, svc.id, toBody()) : await act.addService(p.handle, toBody())); moment(kind === 'lesson' ? 'lessons-saved' : 'service-saved', kind === 'lesson' ? 'Setting up lessons' : 'Setting up a service and prices'); });
    }}>
      {lesson && <div class="lesson-head"><Badge tone="accent">Lessons</Badge> <span class="muted sm">Booked and paid here like any booking. A pack is paid to you one lesson at a time, as you mark each one done.</span></div>}
      <div class="row">
        <label class="field grow"><span>{lesson ? 'What you teach' : 'Service'}</span>
          <input class="input" required minLength={2} maxLength={80} value={f.title} onInput={(e) => setF({ ...f, title: e.currentTarget.value })} placeholder={lesson ? 'e.g. DJ lessons' : 'e.g. Wedding coverage'} /></label>
        <label class="field grow"><span>Category</span>
          <select class="input" required value={f.categorySlug} onChange={(e) => setF({ ...f, categorySlug: e.currentTarget.value, attributes: {} })}>
            <option value="">Choose</option>{leaves.map((c) => <option value={c.slug}>{c.name}</option>)}
          </select></label>
      </div>
      <label class="field"><span>What's included, in a sentence or two</span>
        <textarea class="input" rows={2} maxLength={2000} value={f.description} onInput={(e) => setF({ ...f, description: e.currentTarget.value })} /></label>

      {lesson && (
        <div class="row wrap">
          <label class="field"><span>Level</span><select class="input sm" value={f.lesson.level} onChange={(e) => setLesson({ level: e.currentTarget.value as LessonInfo['level'] })}>{LESSON_LEVELS.map((o) => <option>{o}</option>)}</select></label>
          <label class="field"><span>Who for</span><select class="input sm" value={f.lesson.ages} onChange={(e) => setLesson({ ages: e.currentTarget.value as LessonInfo['ages'] })}>{LESSON_AGES.map((o) => <option>{o}</option>)}</select></label>
          <fieldset class="lesson-where"><legend>Where</legend><div class="row wrap">
            {(Object.keys(LESSON_WHERE) as (keyof typeof LESSON_WHERE)[]).map((w) => (
              <label class="check"><input type="checkbox" checked={f.lesson.where.includes(w)} onChange={(e) => setLesson({ where: e.currentTarget.checked ? [...f.lesson.where, w] : f.lesson.where.filter((x) => x !== w) })} /> {{ studio: 'At my place', student: "At the student's", online: 'Online' }[w]}</label>
            ))}</div></fieldset>
        </div>
      )}

      {!lesson && cat && cat.attributes.length > 0 && (
        <div class="row">
          {cat.attributes.map((a) => a.type === 'bool'
            ? <label class="check"><input type="checkbox" checked={f.attributes[a.key] === true} onChange={(e) => setF({ ...f, attributes: { ...f.attributes, [a.key]: e.currentTarget.checked } })} /> {a.label}</label>
            : a.options
              ? <label class="field"><span>{a.label}</span><select class="input sm" value={String(f.attributes[a.key] ?? '')} onChange={(e) => setF({ ...f, attributes: { ...f.attributes, [a.key]: e.currentTarget.value } })}>
                  <option value="">Not set</option>{a.options.map((o) => <option>{o}</option>)}</select></label>
              : <label class="field"><span>{a.label}</span><input class="input sm" inputMode="numeric" value={String(f.attributes[a.key] ?? '')} onInput={(e) => setF({ ...f, attributes: { ...f.attributes, [a.key]: e.currentTarget.value } })} /></label>)}
        </div>
      )}

      {!lesson && <fieldset class="choice">
        <legend>How people pay</legend>
        {([['packages', 'Set packages'], ['quote', 'Quote per job'], ['both', 'Both']] as const).map(([v, l]) => (
          <label class={f.pricingMode === v ? 'on' : ''}><input type="radio" name={`mode-${svc?.id ?? 'new'}`} checked={f.pricingMode === v}
            onChange={() => setF({ ...f, pricingMode: v, packages: v !== 'quote' && f.packages.length === 0 ? [blankPkg(false)] : f.packages })} />{l}</label>
        ))}
      </fieldset>}

      {!lesson && f.pricingMode === 'quote' && (
        <label class="field"><span>Usually from ($)</span><input class="input sm" inputMode="decimal" value={f.from} onInput={(e) => setF({ ...f, from: e.currentTarget.value })} placeholder="optional" />
          <span class="muted sm">Shown as “from $…” so people know roughly what to expect.</span></label>
      )}
      {!lesson && f.pricingMode === 'both' && <p class="muted sm">People can book a package, or ask you for a custom quote.</p>}

      {usesPackages && (
        <div class="pkgs-edit">
          {f.packages.map((k, i) => (
            <div class="pkg-edit">
              <div class="pkg-edit-top"><b>{lesson ? `Option ${i + 1}` : ['Basic', 'Standard', 'Premium'][i]}</b>
                {f.packages.length > 1 && <button type="button" class="link sm danger" onClick={() => setF({ ...f, packages: f.packages.filter((_, j) => j !== i) })}>Remove</button>}</div>
              {lesson && (
                <div class="row">
                  <label class="field"><span>Kind</span><select class="input sm" value={k.type} onChange={(e) => { const t = e.currentTarget.value as LessonType; const b = blankPkg(true, t); setPkg(i, { type: t, count: b.count, seats: b.seats, name: k.name || b.name }); }}>
                    <option value="single">One lesson</option><option value="pack">Pack of lessons</option><option value="group">Group class</option></select></label>
                  {k.type === 'pack' && <label class="field"><span>Lessons in it</span><input class="input sm" type="number" min={2} max={20} required value={k.count} onInput={(e) => setPkg(i, { count: e.currentTarget.value })} /></label>}
                  {k.type === 'group' && <label class="field"><span>Seats</span><input class="input sm" type="number" min={2} max={100} required value={k.seats} onInput={(e) => setPkg(i, { seats: e.currentTarget.value })} /></label>}
                </div>
              )}
              <label class="field"><span>Name</span><input class="input sm" required maxLength={80} value={k.name} onInput={(e) => setPkg(i, { name: e.currentTarget.value })} placeholder={lesson ? 'e.g. Pack of 4' : 'e.g. Ceremony only'} /></label>
              <div class="row">
                <label class="field"><span>{lesson ? (k.type === 'pack' ? 'Price for the pack ($)' : k.type === 'group' ? 'Price per seat ($)' : 'Price ($)') : 'Price ($)'}</span><input class="input sm" required inputMode="decimal" value={k.price} onInput={(e) => setPkg(i, { price: e.currentTarget.value })} /></label>
                <label class="field"><span>{lesson ? (k.type === 'pack' ? 'Minutes each' : 'Minutes') : 'Hours'}</span><input class="input sm" inputMode="decimal" value={k.hours} onInput={(e) => setPkg(i, { hours: e.currentTarget.value })} placeholder="—" /></label>
              </div>
              {lesson && k.price && <span class="muted sm">{optionLine({ id: '', serviceId: '', tier: 'basic', name: k.name, priceCents: cents(k.price), durationMin: Number(k.hours) || null, includes: [], lesson: { type: k.type, count: k.type === 'pack' ? Number(k.count) || 2 : 1, seats: Number(k.seats) || undefined } })}</span>}
              <label class="field"><span>What's in it (one per line)</span><textarea class="input sm" rows={3} value={k.includes} onInput={(e) => setPkg(i, { includes: e.currentTarget.value })} placeholder={'4 hours\n300 edited photos\nOnline gallery in 2 weeks'} /></label>
            </div>
          ))}
          {f.packages.length < 3 && <button type="button" class="btn ghost sm" onClick={() => setF({ ...f, packages: [...f.packages, lesson ? blankPkg(true, f.packages.some((x) => x.type === 'pack') ? 'group' : 'pack') : blankPkg(false)] })}>{lesson ? '+ Add an option' : `+ Add ${['a basic', 'a standard', 'a premium'][f.packages.length]} package`}</button>}
        </div>
      )}

      <div class="row">
        <button class="btn" disabled={save.busy || (lesson && !f.lesson.where.length)}>{svc ? (lesson ? 'Save lessons' : 'Save service') : lesson ? 'Add lessons' : 'Add service'}</button>
        {cancel && <button type="button" class="btn ghost" onClick={cancel}>Cancel</button>}
        {svc && p.services.length > 1 && <button type="button" class="link danger" onClick={() => save.run(async () => done(await act.deleteService(p.handle, svc.id)))}>Delete service</button>}
        <save.Note />
      </div>
      {svc && usesPackages && f.packages.some((k) => k.price) && <p class="muted sm">People pay {money(Math.min(...f.packages.filter((k) => k.price).map((k) => cents(k.price))))} and up, plus our {s.ref.meta.platformFeePct}% service fee on top. You keep your full price.</p>}
    </form>
  );
}

// ---------- travel ----------
function Travel({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const s = useSession();
  const t = p.travel;
  const [f, setF] = useState({ free: String(t.freeRadiusMi), perMi: dollars(t.feePerMiCents), flat: dollars(t.flatFeeCents), mode: t.travelMode, uplift: String(t.selfCoveredUpliftPct), cities: t.willTravelCityIds });
  const save = useSave();
  const others = s.ref.cities.filter((c) => c.id !== p.cityId);
  const toggle = (id: string) => setF({ ...f, cities: f.cities.includes(id) ? f.cities.filter((x) => x !== id) : [...f.cities, id] });
  return (
    <form class="card form" onSubmit={(e) => {
      e.preventDefault();
      save.run(async () => done(await act.editProfile(p.handle, { travel: {
        freeRadiusMi: Math.round(Number(f.free) || 0), feePerMiCents: cents(f.perMi), flatFeeCents: cents(f.flat), travelMode: f.mode,
        selfCoveredUpliftPct: Math.round(Number(f.uplift) || 0), willTravelCityIds: f.cities,
      } })));
    }}>
      <label class="field"><span>Free travel within (miles)</span><input class="input sm" inputMode="numeric" value={f.free} onInput={(e) => setF({ ...f, free: e.currentTarget.value })} /></label>
      <fieldset class="choice">
        <legend>Further than that</legend>
        <label class={f.mode === 'client_covers' ? 'on' : ''}><input type="radio" name="tmode" checked={f.mode === 'client_covers'} onChange={() => setF({ ...f, mode: 'client_covers' })} />The client pays travel</label>
        <label class={f.mode === 'self_covered' ? 'on' : ''}><input type="radio" name="tmode" checked={f.mode === 'self_covered'} onChange={() => setF({ ...f, mode: 'self_covered' })} />I cover it, my prices go up</label>
      </fieldset>
      {f.mode === 'client_covers'
        ? <div class="row">
            <label class="field"><span>Per mile ($)</span><input class="input sm" inputMode="decimal" value={f.perMi} onInput={(e) => setF({ ...f, perMi: e.currentTarget.value })} /></label>
            <label class="field"><span>Plus a flat fee ($)</span><input class="input sm" inputMode="decimal" value={f.flat} onInput={(e) => setF({ ...f, flat: e.currentTarget.value })} placeholder="0" /></label>
          </div>
        : <label class="field"><span>Prices go up by (%)</span><input class="input sm" inputMode="numeric" value={f.uplift} onInput={(e) => setF({ ...f, uplift: e.currentTarget.value })} /></label>}
      <p class="muted sm">The traveling cost shows in the price before anyone sends a request.</p>

      <fieldset class="cities">
        <legend>Count as local in other cities (Passport)</legend>
        {others.map((c) => <label class="check"><input type="checkbox" checked={f.cities.includes(c.id)} onChange={() => toggle(c.id)} /> {c.name}, {c.state}</label>)}
        {!p.hasPassport && <p class="muted sm">Saved now; these count once you have <a href="#/plans">Passport</a>. Until then only people near {s.cityName(p.cityId)} can book you.</p>}
      </fieldset>
      <div class="row"><button class="btn" disabled={save.busy}>Save</button><save.Note /></div>
    </form>
  );
}

// ---------- calendar ----------
function BusyDays({ p }: { p: ProfileFull }) {
  const av = useLoad(() => get.availability(p.handle), [p.handle]);
  const [marked, setMarked] = useState<Set<string> | null>(null);
  const save = useSave();
  if (av.loading && !av.data) return <Loading />;
  if (av.error) return <Problem error={av.error} />;
  const manual = marked ?? new Set(av.data!.manual ?? []);
  const booked = new Set(av.data!.booked ?? []);
  const toggle = (d: string) => { if (booked.has(d)) return; const n = new Set(manual); n.has(d) ? n.delete(d) : n.add(d); setMarked(n); };
  const changed = marked !== null;
  return (
    <div class="card form">
      <p class="muted">Tap the days you can't work. People can't send a request for those days, and they only see "not available", never why. Days you've accepted a booking for are blocked on their own.</p>
      <Calendar busy={manual} booked={booked} onPick={toggle} months={2} label="Your busy days" />
      <div class="row"><button class="btn" disabled={save.busy || !changed} onClick={() => save.run(async () => { await act.setBusy(p.handle, [...manual]); setMarked(null); av.reload(); })}>Save</button><save.Note />
        <span class="muted sm">{manual.size} day{manual.size === 1 ? '' : 's'} marked{booked.size ? ` · ${booked.size} booked` : ''}</span></div>
    </div>
  );
}

// ---------- verification ----------
function Verify({ p }: { p: ProfileFull }) {
  const v = useLoad(() => act.verification(p.handle), [p.handle]);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [demo, setDemo] = useState('');
  const [sunbiz, setSunbiz] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await fn(); v.reload(); } catch (x) { setErr(say(x)); } finally { setBusy(false); } };
  if (v.loading && !v.data) return <Loading />;
  if (v.error) return <Problem error={v.error} />;
  const d = v.data!;
  const person = p.kind === 'person';
  const ready = d.phoneConfirmed && (person ? d.idChecked : !!d.sunbizNumber);
  const done = (ok: boolean) => <span class={`step-dot ${ok ? 'ok' : ''}`} aria-hidden>{ok ? '✓' : ''}</span>;
  return (
    <div class="card form verify">
      <p class="muted">The <span class="verified">✓</span> badge tells people {person ? 'you are who your profile says' : 'your business is real and registered'}. Verified profiles show it in search and on their page. It's free for you.</p>
      {d.status === 'verified' && <div class="note good">{p.name} is verified.</div>}
      {d.status === 'pending' && <div class="note">Sent {d.submittedAt ? date(d.submittedAt) : ''}. The team usually answers within a day; you'll get a notification.</div>}
      {d.status === 'rejected' && <div class="note warn">Not verified yet{d.note ? `: ${d.note}` : ''}. Fix it below and send it again.</div>}
      {d.status !== 'verified' && d.status !== 'pending' && <>
        <div class="step">{done(d.phoneConfirmed)}<div>
          <b>1. Your phone</b>
          {d.phoneConfirmed ? <p class="muted sm">Confirmed, ending in {d.phoneLast4}. Only the team sees it.</p> : <>
            <form class="row" onSubmit={(e) => { e.preventDefault(); run(async () => setDemo((await act.verifyPhone(p.handle, phone)).demoCode)); }}>
              <input class="input" type="tel" required value={phone} onInput={(e) => setPhone(e.currentTarget.value)} placeholder="(813) 555-0100" aria-label="Phone" />
              <button class="btn ghost" disabled={busy}>Text me a code</button>
            </form>
            {demo && <form class="row" onSubmit={(e) => { e.preventDefault(); run(() => act.confirmPhone(p.handle, code)); }}>
              <input class="input sm" inputMode="numeric" maxLength={6} required value={code} onInput={(e) => setCode(e.currentTarget.value)} placeholder="6-digit code" aria-label="Code" />
              <button class="btn" disabled={busy}>Confirm</button>
              <span class="muted sm">Prototype: no text is sent. Your code is <b>{demo}</b>.</span>
            </form>}
          </>}
        </div></div>
        {person
          ? <div class="step">{done(d.idChecked)}<div>
              <b>2. Your ID and a selfie</b>
              <p class="muted sm">A quick check by Stripe Identity: a photo of your driver's license or passport, then a selfie that has to match. We never see or keep the ID itself, only the result.</p>
              {!d.idChecked && <button class="btn ghost" disabled={busy} onClick={() => run(() => act.verifyId(p.handle))}>Start the ID check (simulated)</button>}
            </div></div>
          : <div class="step">{done(!!d.sunbizNumber)}<div>
              <b>2. Your business registration</b>
              <p class="muted sm">Your Florida Sunbiz document number (search your business at sunbiz.org). The team checks the name and that it's active.</p>
              {d.sunbizNumber ? <p class="muted sm">Sent: {d.sunbizNumber}</p> :
                <form class="row" onSubmit={(e) => { e.preventDefault(); run(() => act.verifyBusiness(p.handle, sunbiz)); }}>
                  <input class="input" required value={sunbiz} onInput={(e) => setSunbiz(e.currentTarget.value)} placeholder="L21000123456" aria-label="Sunbiz document number" />
                  <button class="btn ghost" disabled={busy}>Save</button>
                </form>}
            </div></div>}
        <div class="row"><button class="btn" disabled={busy || !ready} onClick={() => run(() => act.submitVerification(p.handle))}>Send for review</button></div>
      </>}
      {err && <p class="problem sm">{err}</p>}
    </div>
  );
}

// ---------- deals ----------
function Deals({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const withPkgs = p.services.filter((x) => x.packages.length);
  const [f, setF] = useState({ kind: (withPkgs.length ? 'bundle' : 'percent_off') as DealEdit['kind'], serviceId: withPkgs[0]?.id ?? '', buy: '3', pay: '2', pct: '10', endsOn: '' });
  const save = useSave();
  const del = useSave();
  const full = p.deals.length >= 3;
  const svcName = (id: string | null) => p.services.find((x) => x.id === id)?.title;
  return (
    <>
      <p class="muted">Deals show as a badge in search and on your profile, and the discount comes off in the price before anyone sends a request. Up to three at a time.</p>
      {p.deals.length === 0 && <Empty title="No deals yet">A bundle ("book 3, pay for 2") works well for shoots and edits; a members' discount brings in Passport and Business people.</Empty>}
      <div class="list">
        {p.deals.map((d) => (
          <div class="card row between">
            <div>{d.endsOn && d.endsOn < today() ? <Badge tone="warn">Ended</Badge> : d.startsOn > today() ? <Badge tone="plain">Starts {date(d.startsOn)}</Badge> : <Badge tone="good">Deal</Badge>} <b>{d.title}</b><div class="muted sm">{d.endsOn ? `${d.endsOn < today() ? 'Ended' : 'Until'} ${date(d.endsOn)}` : 'No end date'}{d.serviceId ? '' : ' · on everything you offer'}</div></div>
            <button class="btn ghost sm" disabled={del.busy} onClick={() => del.run(async () => done(await act.deleteDeal(d.id)), 'Removed')}>Remove</button>
          </div>
        ))}
      </div>
      <del.Note />
      {!full && (
        <form class="card form" onSubmit={(e) => {
          e.preventDefault();
          const endsOn = f.endsOn || null;
          const b: DealEdit = f.kind === 'bundle' ? { kind: 'bundle', serviceId: f.serviceId, buy: Number(f.buy), pay: Number(f.pay), endsOn } : { kind: f.kind, serviceId: f.serviceId || null, pct: Number(f.pct), endsOn };
          save.run(async () => done(await act.addDeal(p.handle, b)), 'Deal added');
        }}>
          <b>New deal</b>
          <div class="seg">
            {withPkgs.length > 0 && <button type="button" class={f.kind === 'bundle' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'bundle', serviceId: withPkgs[0]!.id })}>Bundle</button>}
            <button type="button" class={f.kind === 'percent_off' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'percent_off' })}>Percent off</button>
            <button type="button" class={f.kind === 'member_only' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'member_only' })}>Members only</button>
          </div>
          <label class="field"><span>On</span>
            <select class="input" value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.currentTarget.value })}>
              {f.kind !== 'bundle' && <option value="">Everything you offer</option>}
              {(f.kind === 'bundle' ? withPkgs : p.services).map((x) => <option value={x.id}>{x.title}</option>)}
            </select></label>
          {f.kind === 'bundle'
            ? <div class="row">
                <label class="field"><span>They book</span><input class="input sm" type="number" min={2} max={10} value={f.buy} onInput={(e) => setF({ ...f, buy: e.currentTarget.value })} /></label>
                <label class="field"><span>and pay for</span><input class="input sm" type="number" min={1} max={9} value={f.pay} onInput={(e) => setF({ ...f, pay: e.currentTarget.value })} /></label>
              </div>
            : <label class="field"><span>Discount (%)</span><input class="input sm" type="number" min={5} max={50} value={f.pct} onInput={(e) => setF({ ...f, pct: e.currentTarget.value })} />
                {f.kind === 'member_only' && <span class="muted sm">Only people with Passport or Business get it, like a members' price.</span>}</label>}
          <label class="field"><span>Ends (optional)</span><input class="input sm" type="date" value={f.endsOn} onInput={(e) => setF({ ...f, endsOn: e.currentTarget.value })} /></label>
          <p class="muted sm">Shown as: <b>{f.kind === 'bundle' ? `Book ${f.buy}, pay for ${f.pay}` : `${f.pct}% off`}{svcName(f.serviceId) ? ` on ${svcName(f.serviceId)!.toLowerCase()}` : ''}{f.kind === 'member_only' ? ' for Passport and Business members' : ''}</b></p>
          <div class="row"><button class="btn" disabled={save.busy}>Add deal</button><save.Note /></div>
        </form>
      )}
      {full && <p class="muted sm">That's three deals, the most at once. Remove one to add another.</p>}
    </>
  );
}

// ---------- rentals ----------
function Rentals({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const [adding, setAdding] = useState(p.rentals.length === 0);
  const [added, setAdded] = useState('');
  return (
    <>
      <p class="muted">List gear people can add to a booking with you, or rent on its own: speakers, lights, cameras, decor. The day price and deposit show in the booking's price.</p>
      {p.rentals.map((r) => <RentalForm key={r.id} p={p} item={r} done={done} />)}
      {adding
        ? <RentalForm p={p} done={(x) => { done(x); setAdding(false); setAdded(`Added ${x.rentals.at(-1)?.name ?? 'the item'}. People see it on your profile and when they book you.`); }} cancel={p.rentals.length ? () => setAdding(false) : undefined} />
        : <div class="row"><button class="btn ghost" onClick={() => { setAdding(true); setAdded(''); }}>+ Add an item</button>{added && <span class="saved sm" role="status">{added}</span>}</div>}
    </>
  );
}
function RentalForm({ p, item, done, cancel }: { p: ProfileFull; item?: RentalItem; done: (p: ProfileFull) => void; cancel?: () => void }) {
  const s = useSession();
  const parents = s.ref.categories.filter((c) => c.slug === 'rentals' || c.slug === 'decor');
  const options = parents.flatMap((par) => { const kids = s.ref.categories.filter((c) => c.parentId === par.id); return kids.length ? kids.map((k) => [k.id, `${par.name}: ${k.name}`] as const) : [[par.id, par.name] as const]; });
  const [f, setF] = useState({ categoryId: item?.categoryId ?? options[0]?.[0] ?? '', name: item?.name ?? '', description: item?.description ?? '', day: dollars(item?.dayPriceCents), deposit: dollars(item?.depositCents), quantity: String(item?.quantity ?? 1) });
  const save = useSave();
  const del = useSave();
  const b = (): RentalEdit => ({ categoryId: f.categoryId, name: f.name, description: f.description, dayPriceCents: cents(f.day), depositCents: cents(f.deposit), quantity: Math.max(1, Math.round(Number(f.quantity) || 1)) });
  return (
    <form class="card form" onSubmit={(e) => { e.preventDefault(); save.run(async () => done(item ? await act.editRental(item.id, b()) : await act.addRental(p.handle, b())), item ? 'Saved' : 'Added'); }}>
      <div class="row">
        <label class="field grow"><span>Item</span><input class="input" required minLength={2} maxLength={80} value={f.name} onInput={(e) => setF({ ...f, name: e.currentTarget.value })} placeholder="e.g. Two QSC K12 speakers with stands" /></label>
        <label class="field"><span>Kind</span><select class="input" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.currentTarget.value })}>{options.map(([id, n]) => <option value={id}>{n}</option>)}</select></label>
      </div>
      <div class="row">
        <label class="field"><span>Per day ($)</span><input class="input sm" required inputMode="decimal" value={f.day} onInput={(e) => setF({ ...f, day: e.currentTarget.value })} /></label>
        <label class="field"><span>Deposit ($)</span><input class="input sm" inputMode="decimal" value={f.deposit} onInput={(e) => setF({ ...f, deposit: e.currentTarget.value })} placeholder="0" /></label>
        <label class="field"><span>How many</span><input class="input sm" type="number" min={1} max={100} value={f.quantity} onInput={(e) => setF({ ...f, quantity: e.currentTarget.value })} /></label>
      </div>
      <label class="field"><span>Details (optional)</span><textarea class="input" rows={2} maxLength={600} value={f.description} onInput={(e) => setF({ ...f, description: e.currentTarget.value })} placeholder="Delivery, setup, what's included" /></label>
      <div class="row">
        <button class="btn" disabled={save.busy}>{item ? 'Save' : 'Add item'}</button>
        {item && <button type="button" class="btn ghost" disabled={del.busy} onClick={() => del.run(async () => done(await act.deleteRental(item.id)))}>Remove</button>}
        {cancel && <button type="button" class="btn ghost" onClick={cancel}>Cancel</button>}
        <save.Note /><del.Note />
      </div>
    </form>
  );
}

// ---------- featured ----------
function Promote({ p }: { p: ProfileFull }) {
  const s = useSession();
  const opts = useLoad(() => act.featuredOptions(p.handle), [p.handle]);
  const [weeks, setWeeks] = useState<Record<string, number>>({});
  const save = useSave();
  const [list, setList] = useState<FeaturedOption[] | null>(null);
  const [buying, setBuying] = useState<null | { o: FeaturedOption; weeks: number }>(null);
  const rows = list ?? opts.data ?? [];
  return (
    <>
      <p class="muted">A featured spot puts you at the top of a category in {s.cityName(p.cityId)}, marked "Featured". Only {rows[0]?.slots ?? 3} people can hold one per category at a time, so it stays worth something.</p>
      <p class="muted sm">Paid up front by card. The price is a starting idea and may change before launch.</p>
      {opts.loading && <Loading />}
      {opts.error && <Problem error={opts.error} />}
      <div class="list">
        {rows.map((o) => {
          const w = weeks[o.categoryId] ?? 2;
          const full = !o.mine && o.taken >= o.slots;
          return (
            <div class="card feat-row">
              <div>
                <b>{o.categoryName}</b> {o.mine && <Badge tone="accent">Featured until {date(o.mine.endsOn)}</Badge>}
                <div class="muted sm">{o.slots - o.taken > 0 ? `${o.slots - o.taken} of ${o.slots} spots open` : 'All spots taken'} · {money(o.weekCents)} a week</div>
              </div>
              <div class="row">
                <select class="input sm" aria-label="Weeks" value={w} onChange={(e) => setWeeks({ ...weeks, [o.categoryId]: Number(e.currentTarget.value) })}>
                  {[1, 2, 4, 8].map((n) => <option value={n}>{n} week{n > 1 ? 's' : ''} · {money(o.weekCents * n)}</option>)}
                </select>
                <button class="btn" disabled={save.busy || full} onClick={() => setBuying({ o, weeks: w })}>{o.mine ? 'Extend' : 'Feature me'}</button>
                {o.mine && <button class="btn ghost" disabled={save.busy} onClick={() => save.run(async () => setList(await act.unfeature(p.handle, o.categoryId)), 'Stopped')}>Stop</button>}
              </div>
            </div>
          );
        })}
      </div>
      <save.Note />
      {buying && (
        <PayDialog title={buying.o.mine ? 'Extend your featured spot' : 'Get featured'} label={`${buying.o.categoryName}, ${buying.weeks} week${buying.weeks > 1 ? 's' : ''}`}
          amountCents={buying.o.weekCents * buying.weeks} pay={(card) => act.feature(p.handle, buying.o.categoryId, buying.weeks, card)}
          onClose={() => setBuying(null)}
          onPaid={(r) => { if (r.options) setList(r.options); save.run(async () => {}, buying.o.mine ? 'Extended' : 'You are featured'); setBuying(null); }} />
      )}
    </>
  );
}

/** For the owner card and "Your profiles": straight to the right tab. */
export const editHref = (handle: string, tab?: Tab) => href(`/edit/${handle}`, tab ? { tab } : undefined);
export const goEdit = (handle: string, tab?: Tab) => go(`/edit/${handle}`, tab ? { tab } : undefined);
