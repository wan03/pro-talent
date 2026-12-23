// Lessons: how an option reads, the group classes on a profile and the home page, the teacher's class planner, and
// a lesson booking's progress (a pack is paid lesson by lesson; either side sets the next date).
import { LOCALE } from './i18n.tsx';
import { useState } from 'preact/hooks';
import { LESSON_WHERE, type Booking, type LessonClass, type Package, type ProfileCard, type ProfileFull, type Service } from '@tt/contract/core';
import { act, get, say } from './api.ts';
import { go, href } from './app.tsx';
import { Avatar, Badge, Empty, Loading, Problem, date, money, useLoad } from './parts.tsx';

/** 18:30 → 6:30 PM */
export const clockTime = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h! + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`; };
const mins = (m: number | null) => (m == null ? '' : m >= 60 ? `${m % 60 ? (m / 60).toFixed(1) : m / 60} h` : `${m} min`);

export const isLesson = (svc: Pick<Service, 'kind'> | undefined) => svc?.kind === 'lesson';

/** "Pack of 4 · $75 a lesson", "Group class · up to 8 people", "One lesson · 1 h". */
export function optionLine(pkg: Package): string {
  const l = pkg.lesson;
  if (!l) return '';
  if (l.type === 'pack') return `${l.count} lessons · ${money(Math.round(pkg.priceCents / l.count))} a lesson${pkg.durationMin ? `, ${mins(pkg.durationMin)} each` : ''}`;
  if (l.type === 'group') return `Group class · up to ${l.seats ?? '?'} people${pkg.durationMin ? ` · ${mins(pkg.durationMin)}` : ''} · price per seat`;
  return `One to one${pkg.durationMin ? ` · ${mins(pkg.durationMin)}` : ''}`;
}

/** Level · who · where, for a lesson service. */
export function LessonFacts({ svc }: { svc: Service }) {
  if (!svc.lesson) return null;
  return (
    <div class="lesson-facts">
      <Badge tone="accent">Lessons</Badge>
      <span class="sm">{svc.lesson.level}</span>
      <span class="sm">{svc.lesson.ages}</span>
      <span class="sm">{svc.lesson.where.map((w) => LESSON_WHERE[w]).join(' · ')}</span>
    </div>
  );
}

function SeatsLeft({ c }: { c: LessonClass }) {
  const left = c.seats - c.seatsTaken;
  return left <= 0 ? <Badge tone="warn">Full</Badge> : <span class={`sm ${left <= 2 ? 'warn-text' : 'muted'}`}>{left} of {c.seats} seats left</span>;
}

/** Group classes on a profile, each with "Book a seat". */
export function ClassList({ p, svc, mine }: { p: ProfileFull; svc: Service; mine: boolean }) {
  const list = p.classes.filter((c) => c.serviceId === svc.id);
  if (!list.length) return svc.packages.some((x) => x.lesson?.type === 'group') ? <p class="muted sm">No class dates yet. Message them to ask when the next one is.</p> : null;
  return (
    <div class="class-list">
      <b class="sm">Upcoming classes</b>
      {list.map((c) => (
        <div class="class-row">
          <div>
            <b>{date(c.date)}</b> · {clockTime(c.startTime)}{c.durationMin ? ` · ${mins(c.durationMin)}` : ''}
            <div class="muted sm">{c.title} · {money(c.priceCents)} a seat</div>
            <SeatsLeft c={c} />
          </div>
          <button class="btn sm" disabled={mine || c.seatsTaken >= c.seats} onClick={() => go(`/book/${p.handle}`, { service: svc.id, class: c.id })}>Book a seat</button>
        </div>
      ))}
    </div>
  );
}

/** Home page: classes coming up nearby. */
export function ClassesRow() {
  const list = useLoad(() => get.classes(6), []);
  if (!list.data?.length) return null;
  return (
    <section>
      <div class="results-head"><h2>Learn something this month</h2><a href={href('/search', { lessons: '1' })}>All lessons</a></div>
      <div class="class-tiles">
        {list.data.map(({ cls, profile }: { cls: LessonClass; profile: ProfileCard }) => (
          <a class="class-tile card" href={href(`/book/${profile.handle}`, { service: cls.serviceId, class: cls.id })}>
            <span class="class-when"><b>{new Date(`${cls.date}T12:00:00`).toLocaleDateString(LOCALE, { weekday: 'short', month: 'short', day: 'numeric' })}</b> · {clockTime(cls.startTime)}</span>
            <b>{cls.title}</b>
            <span class="row sm"><Avatar name={profile.name} url={profile.avatarUrl} size={24} /> {profile.name}</span>
            <span class="row sm"><b>{money(cls.priceCents)}</b><SeatsLeft c={cls} /></span>
          </a>
        ))}
      </div>
    </section>
  );
}

const tomorrow = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);

/** The teacher's classes: put dates on the calendar, see who's coming, mark one done or call it off. */
export function ClassesPanel({ p }: { p: ProfileFull }) {
  const groups = p.services.flatMap((svc) => svc.packages.filter((x) => x.lesson?.type === 'group').map((pkg) => ({ svc, pkg })));
  const list = useLoad(() => get.myClasses(p.handle), [p.handle, p.services.length]);
  const [f, setF] = useState({ option: '', date: '', startTime: '18:00', place: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  if (!groups.length) return null;
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await fn(); list.reload(); } catch (e) { setErr(say(e)); } setBusy(false); };
  const pick = groups.find((g) => g.pkg.id === f.option) ?? groups[0]!;
  const upcoming = list.data?.filter((c) => c.status === 'open') ?? [];
  const past = list.data?.filter((c) => c.status !== 'open') ?? [];
  return (
    <section class="card form classes-panel">
      <h2>Class dates</h2>
      <p class="muted sm">Each date gets its own seats. Students pay when they take a seat; you're paid {72} hours after you mark the class done. If you call a class off, everyone who paid gets it all back.</p>
      <form class="class-form" onSubmit={(e) => { e.preventDefault(); run(async () => { await act.addClass(p.handle, { serviceId: pick.svc.id, packageId: pick.pkg.id, date: f.date, startTime: f.startTime, place: f.place.trim() }); setF({ ...f, date: '' }); }); }}>
        {groups.length > 1 && (
          <label class="field"><span>Class</span>
            <select class="input sm" value={pick.pkg.id} onChange={(e) => setF({ ...f, option: e.currentTarget.value })}>
              {groups.map((g) => <option value={g.pkg.id}>{g.pkg.name}</option>)}
            </select></label>
        )}
        <label class="field"><span>Date</span><input class="input sm" type="date" required min={tomorrow()} value={f.date} onInput={(e) => setF({ ...f, date: e.currentTarget.value })} /></label>
        <label class="field"><span>Starts</span><input class="input sm" type="time" required value={f.startTime} onInput={(e) => setF({ ...f, startTime: e.currentTarget.value })} /></label>
        <label class="field grow"><span>Where</span><input class="input sm" required minLength={2} maxLength={160} value={f.place} onInput={(e) => setF({ ...f, place: e.currentTarget.value })} placeholder="My studio in Seminole Heights, or Online" /></label>
        <button class="btn sm" disabled={busy}>Add date</button>
      </form>
      <span class="muted sm">{pick.pkg.name}: {money(pick.pkg.priceCents)} a seat, up to {pick.pkg.lesson?.seats} people.</span>
      {err && <p class="problem sm">{err}</p>}
      {list.loading && !list.data ? <Loading /> : list.error ? <Problem error={list.error} retry={list.reload} /> : (
        <>
          {upcoming.length === 0 && <Empty title="No dates yet">Add one above and it shows on your profile with "Book a seat".</Empty>}
          {upcoming.map((c) => (
            <div class="class-row mine">
              <div>
                <b>{date(c.date)}</b> · {clockTime(c.startTime)} · {c.title}
                <div class="muted sm">{c.place}</div>
                <SeatsLeft c={c} />
                {c.students.length > 0 && <div class="sm">{c.students.map((x) => <span class="student">{x.name}{x.paid ? '' : ' (not paid yet)'}</span>)}</div>}
              </div>
              {confirm === c.id
                ? <div class="row"><span class="sm">Call it off and refund {c.students.filter((x) => x.paid).length} people?</span><button class="btn sm" disabled={busy} onClick={() => run(async () => { await act.cancelClass(c.id); setConfirm(null); })}>Call it off</button><button class="btn ghost sm" onClick={() => setConfirm(null)}>Keep it</button></div>
                : <div class="row">
                    <button class="btn sm" disabled={busy} onClick={() => run(() => act.classDone(c.id))}>Mark class done</button>
                    <button class="btn ghost sm" disabled={busy} onClick={() => setConfirm(c.id)}>Call it off</button>
                  </div>}
            </div>
          ))}
          {past.length > 0 && <details><summary class="sm">Past and cancelled ({past.length})</summary>
            {past.map((c) => <div class="muted sm">{date(c.date)} · {c.title} · {c.status === 'done' ? `done, ${c.seatsTaken} seats` : 'called off'}</div>)}
          </details>}
        </>
      )}
    </section>
  );
}

/** A lesson booking: how far along, when the next one is, and setting it. */
export function LessonProgressBox({ b, onChange }: { b: Booking; onChange: () => void }) {
  const L = b.lessons!;
  const [d, setD] = useState(L.next?.date ?? '');
  const [t, setT] = useState(L.next?.startTime ?? '18:00');
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  const left = L.total - L.done;
  const canSet = b.status === 'confirmed' && !b.classId && left > 0;
  return (
    <div class="lesson-box card">
      {L.total > 1 && (
        <>
          <div class="lesson-dots" role="img" aria-label={`${L.done} of ${L.total} lessons done`}>{Array.from({ length: L.total }, (_, i) => <span class={i < L.done ? 'on' : ''} />)}</div>
          <b>{L.done} of {L.total} lessons done</b>
        </>
      )}
      {left > 0 && b.status !== 'cancelled' && (
        L.next
          ? <div class="sm">{L.total > 1 ? `Lesson ${L.done + 1}` : b.classId ? 'Class' : 'Lesson'}: <b>{date(L.next.date)}{L.next.startTime ? ` at ${clockTime(L.next.startTime)}` : ''}</b></div>
          : <div class="sm muted">Next lesson: no date yet. Agree on one in the messages, then set it here.</div>
      )}
      {canSet && !editing && <button class="link sm" onClick={() => setEditing(true)}>{L.next ? 'Change the date' : 'Set the next lesson'}</button>}
      {canSet && editing && (
        <form class="row" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await act.nextLesson(b.id, d, t || undefined); setEditing(false); onChange(); } catch (x) { setErr(say(x)); } }}>
          <input class="input sm" type="date" required min={new Date().toISOString().slice(0, 10)} value={d} onInput={(e) => setD(e.currentTarget.value)} aria-label="Date" />
          <input class="input sm" type="time" value={t} onInput={(e) => setT(e.currentTarget.value)} aria-label="Time" />
          <button class="btn sm">Save</button><button type="button" class="btn ghost sm" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      )}
      {err && <p class="problem sm">{err}</p>}
    </div>
  );
}
