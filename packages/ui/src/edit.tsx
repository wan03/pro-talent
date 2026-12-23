// i18n: done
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
import { CANCEL_POLICIES, LESSON_LEVELS, MAX_ADDONS, MAX_HOURS, LESSON_WHERE, type CancelPolicyCode, type LessonInfo, type LessonType } from '@tt/contract/core';
import { ClassesPanel, optionLine } from './lessons.tsx';

import { EDIT_TABS as TABS, type EditTab as Tab } from './edit-links.ts';
import { NextStep } from './setup.tsx';
import { LanguagePicker } from './languages.tsx';
import { t, tc, tData, tn } from './i18n.tsx';
import type { ComponentChildren } from 'preact';

const dollars = (c: number | null | undefined) => (c ? String(c / 100) : '');
const cents = (d: string) => Math.round(Number(d.replace(/[^\d.]/g, '') || 0) * 100);
/** A translated sentence with one piece of markup in it, wherever the language puts it: `{slot}` marks the spot. */
const withSlot = (text: string, slot: string, node: ComponentChildren) => { const [a, b] = text.split(`{${slot}}`); return <>{a}{node}{b}</>; };

/** Save button state: what happened to the last save, in words. */
function useSave() {
  const [st, set] = useState<{ busy: boolean; msg: string; bad: boolean }>({ busy: false, msg: '', bad: false });
  const run = async (fn: () => Promise<unknown>, ok = t('Saved')) => {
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

  useWhere(p ? { screen: 'edit', label: t('Profile editor · {name} · {tab} tab', { name: p.name, tab }), ids: { profileHandle: handle }, state: { tab, services: p.services.length, teaches: p.services.some((x) => x.kind === 'lesson') } } : null);
  useEffect(() => { document.querySelector('.edit-tabs a.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [tab, !!p]);
  if (!s.me.account) return <Empty title={t('Sign in to edit your profile')}><a class="btn" href="#/signin">{t('Sign in')}</a></Empty>;
  if (err) return <Problem error={err} />;
  if (!p) return <Loading />;
  if (!s.me.account.profiles.some((x) => x.id === p.id)) return <Empty title={t('This is not one of your profiles')}><a href={`#/p/${handle}`}>{t('See the profile')}</a></Empty>;
  const update = async (next: ProfileFull) => { setP(next); await s.refresh(); };

  return (
    <div class="edit">
      <div class="edit-head">
        <Avatar name={p.name} url={p.avatarUrl} size={56} square={p.kind === 'business'} />
        <div><h1>{t('Edit {name}', { name: p.name })}</h1><a href={`#/p/${p.handle}`}>{t('See it as others do →')}</a></div>
      </div>
      <NextStep p={p} tab={tab} />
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
      {tab === 'payouts' && <PayoutsPanel handle={p.handle} onBank={() => get.profile(p.handle).then((x) => setP(x as ProfileFull))} />}
      {tab === 'verify' && <Verify p={p} />}
    </div>
  );
}

// ---------- basics ----------
function Basics({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const s = useSession();
  const area = s.ref.areas.find((a) => a.id === p.areaId);
  const [f, setF] = useState({ name: p.name, headline: p.headline, about: p.about, areaSlug: area?.slug ?? '', languages: p.languages });
  const save = useSave();
  const byCity = s.ref.cities.map((c) => [c, s.ref.areas.filter((a) => a.cityId === c.id)] as const).filter(([, as]) => as.length);
  return (
    <form class="card form" onSubmit={(e) => { e.preventDefault(); save.run(async () => done(await act.editProfile(p.handle, { ...f, areaSlug: f.areaSlug || null }))); }}>
      <label class="field"><span>{p.kind === 'business' ? t('Business name') : t('Name people book you by')}</span>
        <input class="input" required minLength={2} maxLength={80} value={f.name} onInput={(e) => setF({ ...f, name: e.currentTarget.value })} /></label>
      <label class="field"><span>{t('One line about what you do')}</span>
        <input class="input" required minLength={2} maxLength={120} value={f.headline} onInput={(e) => setF({ ...f, headline: e.currentTarget.value })} placeholder={t('e.g. Bilingual wedding photographer, South Tampa')} /></label>
      <label class="field"><span>{t("Where you're based")}</span>
        <select class="input" value={f.areaSlug} onChange={(e) => setF({ ...f, areaSlug: e.currentTarget.value })}>
          <option value="">{t('Not set')}</option>
          {byCity.map(([c, as]) => <optgroup label={c.name}>{as.map((a) => <option value={a.slug}>{a.name}</option>)}</optgroup>)}
        </select>
        <span class="muted sm">{t('Distance and the {n}-mile local area are measured from here.', { n: s.ref.meta.radiusMi })}</span></label>
      <LanguagePicker value={f.languages} onChange={(languages) => setF({ ...f, languages })} />
      <label class="field"><span>{tc('editor field', 'About')}</span>
        <textarea class="input" rows={6} maxLength={3000} value={f.about} onInput={(e) => setF({ ...f, about: e.currentTarget.value })}
          placeholder={t('Who you work with, what a day with you is like, how fast you deliver. A few lines is plenty.')} /></label>
      <div class="row"><button class="btn" disabled={save.busy}>{t('Save')}</button><save.Note /></div>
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
  }, t('Photo updated'));
  return (
    <>
      <section class="card form">
        <h2>{p.kind === 'business' ? t('Logo or photo') : t('Your photo')}</h2>
        <div class="row">
          <Avatar name={p.name} url={p.avatarUrl} size={96} square={p.kind === 'business'} />
          <div class="stack">
            <label class="btn ghost sm file-btn">{p.avatarUrl ? t('Change photo') : t('Upload a photo')}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) setAvatar(f); }} /></label>
            {p.avatarUrl && <button type="button" class="link sm" onClick={() => photo.run(async () => done(await act.editProfile(p.handle, { avatarUrl: null })), t('Photo removed'))}>{t('Remove photo')}</button>}
            <span class="muted sm">{t('A clear photo of you, or your logo. Square works best.')}</span>
            <photo.Note />
          </div>
        </div>
      </section>

      <section class="card form">
        <h2>{t('Work')} <span class="muted">· {t('{n} of {max}', { n: p.portfolio.length, max: 24 })}</span></h2>
        <p class="muted sm">{t('3 to 6 of your best pieces sell better than 20 ordinary ones. The first one shows on your card.')}</p>
        <form class="add-work" onSubmit={(e) => {
          e.preventDefault();
          if (!file) return;
          add.run(async () => {
            const { url } = await act.upload(file);
            done(await act.addWork(p.handle, { mediaUrl: url, caption, mediaKind: kind }));
            setFile(null); setCaption(''); setFileKey(fileKey + 1);
          }, t('Added'));
        }}>
          <label class="field"><span>{t('Picture')}</span>
            <input key={fileKey} class="input" type="file" accept="image/jpeg,image/png,image/webp" required onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)} /></label>
          <label class="field"><span>{t('Caption')}</span>
            <input class="input" required maxLength={140} value={caption} onInput={(e) => setCaption(e.currentTarget.value)} placeholder={t('e.g. First dance at Armature Works')} /></label>
          <label class="field"><span>{t("It's a")}</span>
            <select class="input" value={kind} onChange={(e) => setKind(e.currentTarget.value as typeof kind)}>
              <option value="photo">{t('Photo')}</option><option value="video">{t('Video (add a still for now)')}</option><option value="audio">{t('Track or mix (add cover art for now)')}</option>
            </select></label>
          <div class="row"><button class="btn" disabled={add.busy || p.portfolio.length >= 24}>{add.busy ? t('Uploading…') : t('Add to work')}</button><add.Note /></div>
          <span class="muted sm">{t('In the prototype, video and audio pieces show a picture; playing them comes with the real backend.')}</span>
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
      <input class="input sm" aria-label={t('Caption')} value={caption} maxLength={140} onInput={(e) => setCaption(e.currentTarget.value)}
        onBlur={() => caption.trim() && caption !== it.caption && save.run(async () => done(await act.editWork(it.id, { caption: caption.trim() })))} />
      <select class="input sm" aria-label={t('Venue')} value={it.venueId ?? ''} onChange={(e) => save.run(async () => done(await act.editWork(it.id, { venueId: e.currentTarget.value || null })))}>
        <option value="">{t('No venue')}</option>{venues.map((v) => <option value={v.id}>{v.name}</option>)}
      </select>
      <div class="row tight">
        <button type="button" class="btn ghost xs" disabled={i === 0} aria-label={t('Move earlier')} onClick={() => save.run(async () => done(await act.editWork(it.id, { position: i - 1 })))}>←</button>
        <button type="button" class="btn ghost xs" disabled={i === n - 1} aria-label={t('Move later')} onClick={() => save.run(async () => done(await act.editWork(it.id, { position: i + 1 })))}>→</button>
        <button type="button" class="link sm danger" onClick={() => save.run(async () => done(await act.deleteWork(it.id)))}>{t('Remove')}</button>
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
      <p class="muted">{t('Packages let people book right away with a set price. Quotes are for jobs that vary; you send a price after they ask. You can offer both. Teach what you do? Add lessons: one-to-one, packs, or group classes.')}</p>
      {p.services.map((svc) => <ServiceForm key={svc.id} p={p} svc={svc} done={done} />)}
      {adding
        ? <ServiceForm p={p} kind={adding} done={(x) => { done(x); setAdding(null); }} cancel={() => setAdding(null)} />
        : p.services.length < 6 && <div class="row">
            <button class="btn ghost" onClick={() => setAdding('gig')}>{t('+ Add another service')}</button>
            {!p.services.some((x) => x.kind === 'lesson') && <button class="btn ghost" onClick={() => setAdding('lesson')}>{t('+ Add lessons')}</button>}
          </div>}
      <CancelPolicyPanel p={p} done={done} />
      <ClassesPanel p={p} />
    </>
  );
}

/** Today in Tampa, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

// ---------- cancellations ----------
const days = (n: number) => tn(n, '{n} day', '{n} days');
function CancelPolicyPanel({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const [pick, setPick] = useState<CancelPolicyCode>(p.cancelPolicy);
  const save = useSave();
  return (
    <form class="card form" onSubmit={(e) => { e.preventDefault(); save.run(async () => done(await act.editProfile(p.handle, { cancelPolicy: pick }))); }}>
      <fieldset class="field">
        <legend><b>{t('If the client cancels')}</b></legend>
        <span class="muted sm">{t('Clients see this before they pay, and a booking keeps the rule it was paid under. If you cancel, the client gets everything back. Lessons have their own rule: 24 hours before the next lesson.')}</span>
        {Object.values(CANCEL_POLICIES).map((x) => (
          <label class="check">
            <input type="radio" name="cancel-policy" value={x.code} checked={pick === x.code} onChange={() => setPick(x.code)} />
            <span><b>{tData(x.name)}</b> · {t('full refund until {days} before the date; after that you keep {pct}% of your price.', { days: days(x.fullRefundDays), pct: x.lateKeepPct })}</span>
          </label>
        ))}
      </fieldset>
      <div class="row"><button class="btn" disabled={save.busy || pick === p.cancelPolicy}>{t('Save')}</button><save.Note /></div>
    </form>
  );
}

interface PkgDraft { name: string; price: string; hours: string; includes: string; type: LessonType; count: string; seats: string; perHour: boolean; minHours: string }
const blankPkg = (lesson: boolean, type: LessonType = 'single'): PkgDraft => ({ name: lesson ? { single: t('One lesson'), pack: t('Pack of 4'), group: t('Group class') }[type] : '', price: '', hours: lesson ? '60' : '', includes: '', type, count: type === 'pack' ? '4' : '1', seats: type === 'group' ? '8' : '', perHour: false, minHours: '3' });
const draftOf = (svc?: Service, kind: 'gig' | 'lesson' = 'gig') => {
  const lesson = (svc?.kind ?? kind) === 'lesson';
  return {
    kind: lesson ? 'lesson' as const : 'gig' as const,
    lesson: svc?.lesson ?? { level: 'Beginner', ages: 'Adults', where: ['studio'] } as LessonInfo, // i18n-ok
    categorySlug: '', title: svc?.title ?? (lesson ? '' : ''), description: svc?.description ?? '', pricingMode: svc?.pricingMode ?? 'packages',
    from: dollars(svc?.fromCents), attributes: { ...(svc?.attributes ?? {}) }, instantBook: !!svc?.instantBook,
    addOns: (svc?.addOns ?? []).map((x) => ({ id: x.id as string | undefined, name: x.name, price: dollars(x.priceCents), multi: !!x.multi })),
    packages: svc ? svc.packages.map((x) => ({
      name: x.name, price: dollars(x.priceCents), includes: x.includes.join('\n'),
      // Lessons are timed in minutes, gigs in hours.
      hours: x.durationMin ? String(lesson ? x.durationMin : x.durationMin / 60) : '',
      type: x.lesson?.type ?? 'single', count: String(x.lesson?.count ?? 1), seats: x.lesson?.seats ? String(x.lesson.seats) : '',
      perHour: !!x.hourly, minHours: String(x.hourly?.minHours ?? 3),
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
    kind: f.kind, lesson: lesson ? { ...f.lesson, ages: 'Adults' } : null, instantBook: usesPackages && f.instantBook,
    addOns: lesson || !usesPackages ? [] : f.addOns.filter((x) => x.name.trim() && x.price).map((x) => ({ ...(x.id ? { id: x.id } : {}), name: x.name.trim(), priceCents: cents(x.price), multi: x.multi })),
    packages: usesPackages ? f.packages.map((k) => ({
      name: k.name.trim(), priceCents: cents(k.price),
      durationMin: k.hours && !(k.perHour && !lesson) ? Math.round(Number(k.hours) * (lesson ? 1 : 60)) : null,
      hourly: !lesson && k.perHour ? { minHours: Math.min(MAX_HOURS, Math.max(1, Math.round(Number(k.minHours) || 1))) } : null,
      includes: k.includes.split('\n').map((x) => x.trim()).filter(Boolean),
      lesson: lesson ? { type: k.type, count: k.type === 'pack' ? Math.max(2, Number(k.count) || 2) : 1, ...(k.type === 'group' ? { seats: Math.max(2, Number(k.seats) || 2) } : {}) } : null,
    })) : [],
  });
  return (
    <form class="card form svc-form" onSubmit={(e) => {
      e.preventDefault();
      save.run(async () => { done(svc ? await act.saveService(p.handle, svc.id, toBody()) : await act.addService(p.handle, toBody())); moment(kind === 'lesson' ? 'lessons-saved' : 'service-saved', kind === 'lesson' ? t('Setting up lessons') : t('Setting up a service and prices')); });
    }}>
      {lesson && <div class="lesson-head"><Badge tone="accent">{t('Lessons')}</Badge> <span class="muted sm">{t('Booked and paid here like any booking. A pack is paid to you one lesson at a time, as you mark each one done.')}</span></div>}
      <div class="row">
        <label class="field grow"><span>{lesson ? t('What you teach') : t('Service')}</span>
          <input class="input" required minLength={2} maxLength={80} value={f.title} onInput={(e) => setF({ ...f, title: e.currentTarget.value })} placeholder={lesson ? t('e.g. DJ lessons') : t('e.g. Wedding coverage')} /></label>
        <label class="field grow"><span>{t('Category')}</span>
          <select class="input" required value={f.categorySlug} onChange={(e) => setF({ ...f, categorySlug: e.currentTarget.value, attributes: {} })}>
            <option value="">{t('Choose')}</option>{leaves.map((c) => <option value={c.slug}>{tData(c.name)}</option>)}
          </select></label>
      </div>
      <label class="field"><span>{t("What's included, in a sentence or two")}</span>
        <textarea class="input" rows={2} maxLength={2000} value={f.description} onInput={(e) => setF({ ...f, description: e.currentTarget.value })} /></label>

      {lesson && (
        <div class="row wrap">
          <label class="field"><span>{t('Level')}</span><select class="input sm" value={f.lesson.level} onChange={(e) => setLesson({ level: e.currentTarget.value as LessonInfo['level'] })}>{LESSON_LEVELS.map((o) => <option value={o}>{tData(o)}</option>)}</select></label>
          <div class="field"><span>{t('Who for')}</span><p class="sm lesson-ages">{t('Adults, 18 and older. Lessons for children come later.')}</p></div>
          <fieldset class="lesson-where"><legend>{t('Where')}</legend><div class="row wrap">
            {(Object.keys(LESSON_WHERE) as (keyof typeof LESSON_WHERE)[]).map((w) => (
              <label class="check"><input type="checkbox" checked={f.lesson.where.includes(w)} onChange={(e) => setLesson({ where: e.currentTarget.checked ? [...f.lesson.where, w] : f.lesson.where.filter((x) => x !== w) })} /> {{ studio: t('At my place'), student: t("At the student's"), online: t('Online') }[w]}</label>
            ))}</div></fieldset>
        </div>
      )}

      {!lesson && cat && cat.attributes.length > 0 && (
        <div class="row">
          {cat.attributes.map((a) => a.type === 'bool'
            ? <label class="check"><input type="checkbox" checked={f.attributes[a.key] === true} onChange={(e) => setF({ ...f, attributes: { ...f.attributes, [a.key]: e.currentTarget.checked } })} /> {tData(a.label)}</label>
            : a.options
              ? <label class="field"><span>{tData(a.label)}</span><select class="input sm" value={String(f.attributes[a.key] ?? '')} onChange={(e) => setF({ ...f, attributes: { ...f.attributes, [a.key]: e.currentTarget.value } })}>
                  <option value="">{t('Not set')}</option>{a.options.map((o) => <option value={o}>{tData(o)}</option>)}</select></label>
              : <label class="field"><span>{tData(a.label)}</span><input class="input sm" inputMode="numeric" value={String(f.attributes[a.key] ?? '')} onInput={(e) => setF({ ...f, attributes: { ...f.attributes, [a.key]: e.currentTarget.value } })} /></label>)}
        </div>
      )}

      {!lesson && <fieldset class="choice">
        <legend>{t('How people pay')}</legend>
        {([['packages', t('Set packages')], ['quote', t('Quote per job')], ['both', t('Both')]] as const).map(([v, l]) => (
          <label class={f.pricingMode === v ? 'on' : ''}><input type="radio" name={`mode-${svc?.id ?? 'new'}`} checked={f.pricingMode === v}
            onChange={() => setF({ ...f, pricingMode: v, packages: v !== 'quote' && f.packages.length === 0 ? [blankPkg(false)] : f.packages })} />{l}</label>
        ))}
      </fieldset>}

      {!lesson && f.pricingMode === 'quote' && (
        <label class="field"><span>{t('Usually from ($)')}</span><input class="input sm" inputMode="decimal" value={f.from} onInput={(e) => setF({ ...f, from: e.currentTarget.value })} placeholder={t('optional')} />
          <span class="muted sm">{t('Shown as “from $…” so people know roughly what to expect.')}</span></label>
      )}
      {!lesson && f.pricingMode === 'both' && <p class="muted sm">{t('People can book a package, or ask you for a custom quote.')}</p>}

      {usesPackages && (
        <div class="pkgs-edit">
          {f.packages.map((k, i) => (
            <div class="pkg-edit">
              <div class="pkg-edit-top"><b>{lesson ? t('Option {n}', { n: i + 1 }) : [t('Basic'), t('Standard'), t('Premium')][i]}</b>
                {f.packages.length > 1 && <button type="button" class="link sm danger" onClick={() => setF({ ...f, packages: f.packages.filter((_, j) => j !== i) })}>{t('Remove')}</button>}</div>
              {lesson && (
                <div class="row">
                  <label class="field"><span>{t('Kind')}</span><select class="input sm" value={k.type} onChange={(e) => { const t = e.currentTarget.value as LessonType; const b = blankPkg(true, t); setPkg(i, { type: t, count: b.count, seats: b.seats, name: k.name || b.name }); }}>
                    <option value="single">{t('One lesson')}</option><option value="pack">{t('Pack of lessons')}</option><option value="group">{t('Group class')}</option></select></label>
                  {k.type === 'pack' && <label class="field"><span>{t('Lessons in it')}</span><input class="input sm" type="number" min={2} max={20} required value={k.count} onInput={(e) => setPkg(i, { count: e.currentTarget.value })} /></label>}
                  {k.type === 'group' && <label class="field"><span>{t('Seats')}</span><input class="input sm" type="number" min={2} max={100} required value={k.seats} onInput={(e) => setPkg(i, { seats: e.currentTarget.value })} /></label>}
                </div>
              )}
              <label class="field"><span>{t('Name')}</span><input class="input sm" required maxLength={80} value={k.name} onInput={(e) => setPkg(i, { name: e.currentTarget.value })} placeholder={lesson ? t('e.g. Pack of 4') : t('e.g. Ceremony only')} /></label>
              {!lesson && (
                <fieldset class="choice"><legend>{t('Priced')}</legend>
                  <label class={!k.perHour ? 'on' : ''}><input type="radio" name={`per-${svc?.id ?? 'new'}-${i}`} checked={!k.perHour} onChange={() => setPkg(i, { perHour: false })} />{t('For the package')}</label>
                  <label class={k.perHour ? 'on' : ''}><input type="radio" name={`per-${svc?.id ?? 'new'}-${i}`} checked={k.perHour} onChange={() => setPkg(i, { perHour: true })} />{t('Per hour')}</label>
                </fieldset>
              )}
              <div class="row">
                <label class="field"><span>{lesson ? (k.type === 'pack' ? t('Price for the pack ($)') : k.type === 'group' ? t('Price per seat ($)') : t('Price ($)')) : k.perHour ? t('Price per hour ($)') : t('Price ($)')}</span><input class="input sm" required inputMode="decimal" value={k.price} onInput={(e) => setPkg(i, { price: e.currentTarget.value })} /></label>
                {!lesson && k.perHour
                  ? <label class="field"><span>{t('Fewest hours')}</span><input class="input sm" type="number" min={1} max={MAX_HOURS} required value={k.minHours} onInput={(e) => setPkg(i, { minHours: e.currentTarget.value })} /></label>
                  : <label class="field"><span>{lesson ? (k.type === 'pack' ? t('Minutes each') : t('Minutes')) : t('Hours')}</span><input class="input sm" inputMode="decimal" value={k.hours} onInput={(e) => setPkg(i, { hours: e.currentTarget.value })} placeholder="—" /></label>}
              </div>
              {!lesson && k.perHour && k.price && <span class="muted sm">{t('Clients pick how many hours, {n} or more: at least {price}.', { n: Number(k.minHours) || 1, price: money(cents(k.price) * (Number(k.minHours) || 1)) })}</span>}
              {lesson && k.price && <span class="muted sm">{optionLine({ id: '', serviceId: '', tier: 'basic', name: k.name, priceCents: cents(k.price), durationMin: Number(k.hours) || null, includes: [], lesson: { type: k.type, count: k.type === 'pack' ? Number(k.count) || 2 : 1, seats: Number(k.seats) || undefined } })}</span>}
              <label class="field"><span>{t("What's in it (one per line)")}</span><textarea class="input sm" rows={3} value={k.includes} onInput={(e) => setPkg(i, { includes: e.currentTarget.value })} placeholder={[t('4 hours'), t('300 edited photos'), t('Online gallery in 2 weeks')].join('\n')} /></label>
            </div>
          ))}
          {f.packages.length < 3 && <button type="button" class="btn ghost sm" onClick={() => setF({ ...f, packages: [...f.packages, lesson ? blankPkg(true, f.packages.some((x) => x.type === 'pack') ? 'group' : 'pack') : blankPkg(false)] })}>{lesson ? t('+ Add an option') : [t('+ Add a basic package'), t('+ Add a standard package'), t('+ Add a premium package')][f.packages.length]}</button>}
        </div>
      )}

      {!lesson && usesPackages && (
        <fieldset class="addons-edit"><legend>{t('Add-ons')}</legend>
          <p class="muted sm">{t('Extras a client can add to any package, like an extra hour, editing or a second shooter. Each is paid to you like the package.')}</p>
          {f.addOns.map((x, i) => {
            const setA = (y: Partial<typeof x>) => setF({ ...f, addOns: f.addOns.map((z, j) => (j === i ? { ...z, ...y } : z)) });
            return (
              <div class="row wrap addon-edit">
                <label class="field grow"><span>{t('Add-on')}</span><input class="input sm" maxLength={60} required value={x.name} onInput={(e) => setA({ name: e.currentTarget.value })} placeholder={t('e.g. Extra hour')} /></label>
                <label class="field"><span>{t('Price ($)')}</span><input class="input sm" inputMode="decimal" required value={x.price} onInput={(e) => setA({ price: e.currentTarget.value })} /></label>
                <label class="check"><input type="checkbox" checked={x.multi} onChange={(e) => setA({ multi: e.currentTarget.checked })} /> {t('Can take more than one')}</label>
                <button type="button" class="link sm danger" onClick={() => setF({ ...f, addOns: f.addOns.filter((_, j) => j !== i) })}>{t('Remove')}</button>
              </div>
            );
          })}
          {f.addOns.length < MAX_ADDONS && <button type="button" class="btn ghost sm" onClick={() => setF({ ...f, addOns: [...f.addOns, { id: undefined, name: '', price: '', multi: false }] })}>{t('+ Add an add-on')}</button>}
        </fieldset>
      )}

      {usesPackages && (
        <label class="check instant-book"><input type="checkbox" checked={f.instantBook} onChange={(e) => setF({ ...f, instantBook: e.currentTarget.checked })} />
          <span><b>{t('Instant book')}</b> · {lesson
            ? t('A free day books at once, with no accept step: the student pays right away. Group classes always book this way.')
            : t('A free day books at once, with no accept step: the client pays right away. Keep your busy days current, since any day not crossed out can be booked.')}</span></label>
      )}

      <div class="row">
        <button class="btn" disabled={save.busy || (lesson && !f.lesson.where.length)}>{svc ? (lesson ? t('Save lessons') : t('Save service')) : lesson ? t('Add lessons') : t('Add service')}</button>
        {cancel && <button type="button" class="btn ghost" onClick={cancel}>{t('Cancel')}</button>}
        {svc && p.services.length > 1 && <button type="button" class="link danger" onClick={() => save.run(async () => done(await act.deleteService(p.handle, svc.id)))}>{t('Delete service')}</button>}
        <save.Note />
      </div>
      {svc && usesPackages && f.packages.some((k) => k.price) && <p class="muted sm">{t('People pay {price} and up, plus our {pct}% service fee on top. You keep your full price.', { price: money(Math.min(...f.packages.filter((k) => k.price).map((k) => (!lesson && k.perHour ? cents(k.price) * (Number(k.minHours) || 1) : cents(k.price))))), pct: s.ref.meta.platformFeePct })}</p>}
    </form>
  );
}

// ---------- travel ----------
function Travel({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const s = useSession();
  const tr = p.travel;
  const [f, setF] = useState({ free: String(tr.freeRadiusMi), perMi: dollars(tr.feePerMiCents), flat: dollars(tr.flatFeeCents), mode: tr.travelMode, uplift: String(tr.selfCoveredUpliftPct), cities: tr.willTravelCityIds });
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
      <label class="field"><span>{t('Free travel within (miles)')}</span><input class="input sm" inputMode="numeric" value={f.free} onInput={(e) => setF({ ...f, free: e.currentTarget.value })} /></label>
      <fieldset class="choice">
        <legend>{t('Further than that')}</legend>
        <label class={f.mode === 'client_covers' ? 'on' : ''}><input type="radio" name="tmode" checked={f.mode === 'client_covers'} onChange={() => setF({ ...f, mode: 'client_covers' })} />{t('The client pays travel')}</label>
        <label class={f.mode === 'self_covered' ? 'on' : ''}><input type="radio" name="tmode" checked={f.mode === 'self_covered'} onChange={() => setF({ ...f, mode: 'self_covered' })} />{t('I cover it, my prices go up')}</label>
      </fieldset>
      {f.mode === 'client_covers'
        ? <div class="row">
            <label class="field"><span>{t('Per mile ($)')}</span><input class="input sm" inputMode="decimal" value={f.perMi} onInput={(e) => setF({ ...f, perMi: e.currentTarget.value })} /></label>
            <label class="field"><span>{t('Plus a flat fee ($)')}</span><input class="input sm" inputMode="decimal" value={f.flat} onInput={(e) => setF({ ...f, flat: e.currentTarget.value })} placeholder="0" /></label>
          </div>
        : <label class="field"><span>{t('Prices go up by (%)')}</span><input class="input sm" inputMode="numeric" value={f.uplift} onInput={(e) => setF({ ...f, uplift: e.currentTarget.value })} /></label>}
      <p class="muted sm">{t('The traveling cost shows in the price before anyone sends a request.')}</p>

      <fieldset class="cities">
        <legend>{t('Count as local in other cities (Passport)')}</legend>
        {others.map((c) => <label class="check"><input type="checkbox" checked={f.cities.includes(c.id)} onChange={() => toggle(c.id)} /> {c.name}, {c.state}</label>)}
        {!p.hasPassport && <p class="muted sm">{withSlot(t('Saved now; these count once you have {passport}. Until then only people near {city} can book you.', { city: s.cityName(p.cityId) }), 'passport', <a href="#/plans">{t('Passport')}</a>)}</p>}
      </fieldset>
      <div class="row"><button class="btn" disabled={save.busy}>{t('Save')}</button><save.Note /></div>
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
      <p class="muted">{t('Tap the days you can\'t work. People can\'t send a request for those days, and they only see "not available", never why. Days you\'ve accepted a booking for are blocked on their own.')}</p>
      <Calendar busy={manual} booked={booked} onPick={toggle} months={2} label={t('Your busy days')} />
      <div class="row"><button class="btn" disabled={save.busy || !changed} onClick={() => save.run(async () => { await act.setBusy(p.handle, [...manual]); setMarked(null); av.reload(); })}>{t('Save')}</button><save.Note />
        <span class="muted sm">{tn(manual.size, '{n} day marked', '{n} days marked')}{booked.size ? ` · ${t('{n} booked', { n: booked.size })}` : ''}</span></div>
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
  const byTeam = d.phoneCheck === 'team';
  const phoneDone = d.phoneConfirmed || (byTeam && !!d.phoneLast4);
  const ready = phoneDone && (person ? d.idChecked : !!d.sunbizNumber);
  const done = (ok: boolean) => <span class={`step-dot ${ok ? 'ok' : ''}`} aria-hidden>{ok ? '✓' : ''}</span>;
  return (
    <div class="card form verify">
      <p class="muted">{withSlot(person ? t('The {check} badge tells people you are who your profile says. Verified profiles show it in search and on their page. It\'s free for you.') : t('The {check} badge tells people your business is real and registered. Verified profiles show it in search and on their page. It\'s free for you.'), 'check', <span class="verified">✓</span>)}</p>
      {d.status === 'verified' && <div class="note good">{t('{name} is verified.', { name: p.name })}</div>}
      {d.status === 'pending' && <div class="note">{t('Sent {date}. The team usually answers within a day; you\'ll get a notification.', { date: d.submittedAt ? date(d.submittedAt) : '' })}</div>}
      {d.status === 'rejected' && <div class="note warn">{d.note ? t('Not verified yet: {note}. Fix it below and send it again.', { note: d.note }) : t('Not verified yet. Fix it below and send it again.')}</div>}
      {d.status !== 'verified' && d.status !== 'pending' && <>
        <div class="step">{done(phoneDone)}<div>
          <b>{t('1. Your phone')}</b>
          {d.phoneConfirmed ? <p class="muted sm">{t('Confirmed, ending in {last4}. Only the team sees it.', { last4: d.phoneLast4 ?? '' })}</p> : byTeam ? <>
            {d.phoneLast4 && <p class="muted sm">{t('Saved, ending in {last4}. When you send this, the team calls or texts it to confirm it is yours. Only the team sees it.', { last4: d.phoneLast4 })}</p>}
            <form class="row" onSubmit={(e) => { e.preventDefault(); run(() => act.verifyPhone(p.handle, phone)); }}>
              <input class="input" type="tel" required value={phone} onInput={(e) => setPhone(e.currentTarget.value)} placeholder="(813) 555-0100" aria-label={t('Phone')} />
              <button class="btn ghost" disabled={busy}>{d.phoneLast4 ? t('Change it') : t('Save')}</button>
            </form>
          </> : <>
            <form class="row" onSubmit={(e) => { e.preventDefault(); run(async () => setDemo((await act.verifyPhone(p.handle, phone)).demoCode)); }}>
              <input class="input" type="tel" required value={phone} onInput={(e) => setPhone(e.currentTarget.value)} placeholder="(813) 555-0100" aria-label={t('Phone')} />
              <button class="btn ghost" disabled={busy}>{t('Text me a code')}</button>
            </form>
            {demo && <form class="row" onSubmit={(e) => { e.preventDefault(); run(() => act.confirmPhone(p.handle, code)); }}>
              <input class="input sm" inputMode="numeric" maxLength={6} required value={code} onInput={(e) => setCode(e.currentTarget.value)} placeholder={t('6-digit code')} aria-label={t('Code')} />
              <button class="btn" disabled={busy}>{t('Confirm')}</button>
              <span class="muted sm">{withSlot(t('Prototype: no text is sent. Your code is {code}.'), 'code', <b>{demo}</b>)}</span>
            </form>}
          </>}
        </div></div>
        {person
          ? <div class="step">{done(d.idChecked)}<div>
              <b>{t('2. Your ID and a selfie')}</b>
              <p class="muted sm">{t('A quick check by Stripe Identity: a photo of your driver\'s license or passport, then a selfie that has to match. We never see or keep the ID itself, only the result.')}</p>
              {!d.idChecked && (d.idCheck === 'off'
                ? <p class="note sm">{t("ID checks aren't on yet. We'll let you know when they start.")}</p>
                : <button class="btn ghost" disabled={busy} onClick={() => run(() => act.verifyId(p.handle))}>{t('Start the ID check (simulated)')}</button>)}
            </div></div>
          : <div class="step">{done(!!d.sunbizNumber)}<div>
              <b>{t('2. Your business registration')}</b>
              <p class="muted sm">{t('Your Florida Sunbiz document number (search your business at sunbiz.org). The team checks the name and that it\'s active.')}</p>
              {d.sunbizNumber ? <p class="muted sm">{t('Sent: {number}', { number: d.sunbizNumber })}</p> :
                <form class="row" onSubmit={(e) => { e.preventDefault(); run(() => act.verifyBusiness(p.handle, sunbiz)); }}>
                  <input class="input" required value={sunbiz} onInput={(e) => setSunbiz(e.currentTarget.value)} placeholder="L21000123456" aria-label={t('Sunbiz document number')} />
                  <button class="btn ghost" disabled={busy}>{t('Save')}</button>
                </form>}
            </div></div>}
        <div class="row"><button class="btn" disabled={busy || !ready} onClick={() => run(() => act.submitVerification(p.handle))}>{t('Send for review')}</button></div>
      </>}
      {err && <p class="problem sm">{err}</p>}
    </div>
  );
}

// ---------- deals ----------
/** The new deal in words, as people will see it ("Book 3, pay for 2 on edits"). */
function shownAs(f: { kind: DealEdit['kind']; buy: string; pay: string; pct: string }, service: string | undefined) {
  let x = f.kind === 'bundle' ? t('Book {buy}, pay for {pay}', { buy: f.buy, pay: f.pay }) : t('{pct}% off', { pct: f.pct });
  if (service) x = t('{deal} on {service}', { deal: x, service: service.toLowerCase() });
  return f.kind === 'member_only' ? t('{deal} for Passport and Business members', { deal: x }) : x;
}
function Deals({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const withPkgs = p.services.filter((x) => x.packages.length);
  const [f, setF] = useState({ kind: (withPkgs.length ? 'bundle' : 'percent_off') as DealEdit['kind'], serviceId: withPkgs[0]?.id ?? '', buy: '3', pay: '2', pct: '10', endsOn: '' });
  const save = useSave();
  const del = useSave();
  const full = p.deals.length >= 3;
  const svcName = (id: string | null) => p.services.find((x) => x.id === id)?.title;
  return (
    <>
      <p class="muted">{t('Deals show as a badge in search and on your profile, and the discount comes off in the price before anyone sends a request. Up to three at a time.')}</p>
      {p.deals.length === 0 && <Empty title={t('No deals yet')}>{t('A bundle ("book 3, pay for 2") works well for shoots and edits; a members\' discount brings in Passport and Business people.')}</Empty>}
      <div class="list">
        {p.deals.map((d) => (
          <div class="card row between">
            <div>{d.endsOn && d.endsOn < today() ? <Badge tone="warn">{t('Ended')}</Badge> : d.startsOn > today() ? <Badge tone="plain">{t('Starts {date}', { date: date(d.startsOn) })}</Badge> : <Badge tone="good">{t('Deal')}</Badge>} <b>{d.title}</b><div class="muted sm">{d.endsOn ? (d.endsOn < today() ? t('Ended {date}', { date: date(d.endsOn) }) : t('Until {date}', { date: date(d.endsOn) })) : t('No end date')}{d.serviceId ? '' : ` · ${t('on everything you offer')}`}</div></div>
            <button class="btn ghost sm" disabled={del.busy} onClick={() => del.run(async () => done(await act.deleteDeal(d.id)), t('Removed'))}>{t('Remove')}</button>
          </div>
        ))}
      </div>
      <del.Note />
      {!full && (
        <form class="card form" onSubmit={(e) => {
          e.preventDefault();
          const endsOn = f.endsOn || null;
          const b: DealEdit = f.kind === 'bundle' ? { kind: 'bundle', serviceId: f.serviceId, buy: Number(f.buy), pay: Number(f.pay), endsOn } : { kind: f.kind, serviceId: f.serviceId || null, pct: Number(f.pct), endsOn };
          save.run(async () => done(await act.addDeal(p.handle, b)), t('Deal added'));
        }}>
          <b>{t('New deal')}</b>
          <div class="seg">
            {withPkgs.length > 0 && <button type="button" class={f.kind === 'bundle' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'bundle', serviceId: withPkgs[0]!.id })}>{t('Bundle')}</button>}
            <button type="button" class={f.kind === 'percent_off' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'percent_off' })}>{t('Percent off')}</button>
            <button type="button" class={f.kind === 'member_only' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'member_only' })}>{t('Members only')}</button>
          </div>
          <label class="field"><span>{t('On')}</span>
            <select class="input" value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.currentTarget.value })}>
              {f.kind !== 'bundle' && <option value="">{t('Everything you offer')}</option>}
              {(f.kind === 'bundle' ? withPkgs : p.services).map((x) => <option value={x.id}>{x.title}</option>)}
            </select></label>
          {f.kind === 'bundle'
            ? <div class="row">
                <label class="field"><span>{t('They book')}</span><input class="input sm" type="number" min={2} max={10} value={f.buy} onInput={(e) => setF({ ...f, buy: e.currentTarget.value })} /></label>
                <label class="field"><span>{t('and pay for')}</span><input class="input sm" type="number" min={1} max={9} value={f.pay} onInput={(e) => setF({ ...f, pay: e.currentTarget.value })} /></label>
              </div>
            : <label class="field"><span>{t('Discount (%)')}</span><input class="input sm" type="number" min={5} max={50} value={f.pct} onInput={(e) => setF({ ...f, pct: e.currentTarget.value })} />
                {f.kind === 'member_only' && <span class="muted sm">{t("Only people with Passport or Business get it, like a members' price.")}</span>}</label>}
          <label class="field"><span>{t('Ends (optional)')}</span><input class="input sm" type="date" value={f.endsOn} onInput={(e) => setF({ ...f, endsOn: e.currentTarget.value })} /></label>
          <p class="muted sm">{t('Shown as:')} <b>{shownAs(f, svcName(f.serviceId))}</b></p>
          <div class="row"><button class="btn" disabled={save.busy}>{t('Add deal')}</button><save.Note /></div>
        </form>
      )}
      {full && <p class="muted sm">{t("That's three deals, the most at once. Remove one to add another.")}</p>}
    </>
  );
}

// ---------- rentals ----------
function Rentals({ p, done }: { p: ProfileFull; done: (p: ProfileFull) => void }) {
  const [adding, setAdding] = useState(p.rentals.length === 0);
  const [added, setAdded] = useState('');
  return (
    <>
      <p class="muted">{t("List gear people can add to a booking with you, or rent on its own: speakers, lights, cameras, decor. The day price and deposit show in the booking's price.")}</p>
      {p.rentals.map((r) => <RentalForm key={r.id} p={p} item={r} done={done} />)}
      {adding
        ? <RentalForm p={p} done={(x) => { done(x); setAdding(false); setAdded(t('Added {item}. People see it on your profile and when they book you.', { item: x.rentals.at(-1)?.name ?? t('the item') })); }} cancel={p.rentals.length ? () => setAdding(false) : undefined} />
        : <div class="row"><button class="btn ghost" onClick={() => { setAdding(true); setAdded(''); }}>{t('+ Add an item')}</button>{added && <span class="saved sm" role="status">{added}</span>}</div>}
    </>
  );
}
function RentalForm({ p, item, done, cancel }: { p: ProfileFull; item?: RentalItem; done: (p: ProfileFull) => void; cancel?: () => void }) {
  const s = useSession();
  const parents = s.ref.categories.filter((c) => c.slug === 'rentals' || c.slug === 'decor');
  const options = parents.flatMap((par) => { const kids = s.ref.categories.filter((c) => c.parentId === par.id); return kids.length ? kids.map((k) => [k.id, `${tData(par.name)}: ${tData(k.name)}`] as const) : [[par.id, tData(par.name)] as const]; });
  const [f, setF] = useState({ categoryId: item?.categoryId ?? options[0]?.[0] ?? '', name: item?.name ?? '', description: item?.description ?? '', day: dollars(item?.dayPriceCents), deposit: dollars(item?.depositCents), quantity: String(item?.quantity ?? 1) });
  const save = useSave();
  const del = useSave();
  const b = (): RentalEdit => ({ categoryId: f.categoryId, name: f.name, description: f.description, dayPriceCents: cents(f.day), depositCents: cents(f.deposit), quantity: Math.max(1, Math.round(Number(f.quantity) || 1)) });
  return (
    <form class="card form" onSubmit={(e) => { e.preventDefault(); save.run(async () => done(item ? await act.editRental(item.id, b()) : await act.addRental(p.handle, b())), item ? t('Saved') : t('Added')); }}>
      <div class="row">
        <label class="field grow"><span>{t('Item')}</span><input class="input" required minLength={2} maxLength={80} value={f.name} onInput={(e) => setF({ ...f, name: e.currentTarget.value })} placeholder={t('e.g. Two QSC K12 speakers with stands')} /></label>
        <label class="field"><span>{t('Kind')}</span><select class="input" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.currentTarget.value })}>{options.map(([id, n]) => <option value={id}>{n}</option>)}</select></label>
      </div>
      <div class="row">
        <label class="field"><span>{t('Per day ($)')}</span><input class="input sm" required inputMode="decimal" value={f.day} onInput={(e) => setF({ ...f, day: e.currentTarget.value })} /></label>
        <label class="field"><span>{t('Deposit ($)')}</span><input class="input sm" inputMode="decimal" value={f.deposit} onInput={(e) => setF({ ...f, deposit: e.currentTarget.value })} placeholder="0" /></label>
        <label class="field"><span>{t('How many')}</span><input class="input sm" type="number" min={1} max={100} value={f.quantity} onInput={(e) => setF({ ...f, quantity: e.currentTarget.value })} /></label>
      </div>
      <label class="field"><span>{t('Details (optional)')}</span><textarea class="input" rows={2} maxLength={600} value={f.description} onInput={(e) => setF({ ...f, description: e.currentTarget.value })} placeholder={t("Delivery, setup, what's included")} /></label>
      <div class="row">
        <button class="btn" disabled={save.busy}>{item ? t('Save') : t('Add item')}</button>
        {item && <button type="button" class="btn ghost" disabled={del.busy} onClick={() => del.run(async () => done(await act.deleteRental(item.id)))}>{t('Remove')}</button>}
        {cancel && <button type="button" class="btn ghost" onClick={cancel}>{t('Cancel')}</button>}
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
      <p class="muted">{t('A featured spot puts you at the top of a category in {city}, marked "Featured". Only {n} people can hold one per category at a time, so it stays worth something.', { city: s.cityName(p.cityId), n: rows[0]?.slots ?? 3 })}</p>
      <p class="muted sm">{t('Paid up front by card. The price is a starting idea and may change before launch.')}</p>
      {opts.loading && <Loading />}
      {opts.error && <Problem error={opts.error} />}
      <div class="list">
        {rows.map((o) => {
          const w = weeks[o.categoryId] ?? 2;
          const full = !o.mine && o.taken >= o.slots;
          return (
            <div class="card feat-row">
              <div>
                <b>{tData(o.categoryName)}</b> {o.mine && <Badge tone="accent">{t('Featured until {date}', { date: date(o.mine.endsOn) })}</Badge>}
                <div class="muted sm">{o.slots - o.taken > 0 ? t('{open} of {total} spots open', { open: o.slots - o.taken, total: o.slots }) : t('All spots taken')} · {t('{price} a week', { price: money(o.weekCents) })}</div>
              </div>
              <div class="row">
                <select class="input sm" aria-label={t('Weeks')} value={w} onChange={(e) => setWeeks({ ...weeks, [o.categoryId]: Number(e.currentTarget.value) })}>
                  {[1, 2, 4, 8].map((n) => <option value={n}>{tn(n, '{n} week', '{n} weeks')} · {money(o.weekCents * n)}</option>)}
                </select>
                <button class="btn" disabled={save.busy || full} onClick={() => setBuying({ o, weeks: w })}>{o.mine ? t('Extend') : t('Feature me')}</button>
                {o.mine && <button class="btn ghost" disabled={save.busy} onClick={() => save.run(async () => setList(await act.unfeature(p.handle, o.categoryId)), t('Stopped'))}>{t('Stop')}</button>}
              </div>
            </div>
          );
        })}
      </div>
      <save.Note />
      {buying && (
        <PayDialog title={buying.o.mine ? t('Extend your featured spot') : t('Get featured')} label={`${tData(buying.o.categoryName)}, ${tn(buying.weeks, '{n} week', '{n} weeks')}`}
          amountCents={buying.o.weekCents * buying.weeks} pay={(card) => act.feature(p.handle, buying.o.categoryId, buying.weeks, card)}
          onClose={() => setBuying(null)}
          onPaid={(r) => { if (r.options) setList(r.options); save.run(async () => {}, buying.o.mine ? t('Extended') : t('You are featured')); setBuying(null); }} />
      )}
    </>
  );
}

export { editHref, goEdit } from './edit-links.ts';
