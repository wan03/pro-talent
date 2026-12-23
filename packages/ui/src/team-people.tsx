// Team → People: find an account and help its owner. The playbook (docs/playbook.md) says when to use each action.
// i18n: done
import { useState } from 'preact/hooks';
import { t, tn } from './i18n.tsx';
import type { AdminAccount } from '@tt/contract/core';
import { act, get, say } from './api.ts';
import { useSession } from './app.tsx';
import { NotTeam, TeamTabs } from './admin.tsx';
import { Badge, Empty, Loading, Modal, date } from './parts.tsx';

export function PeopleScreen() {
  const s = useSession();
  const [q, setQ] = useState('');
  const [list, setList] = useState<AdminAccount[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!s.me.account?.isAdmin) return <NotTeam />;
  const search = async () => { setBusy(true); setErr(''); try { setList(await get.adminAccounts(q)); } catch (x) { setErr(say(x)); } finally { setBusy(false); } };
  const put = (a: AdminAccount) => setList((l) => l?.map((x) => (x.id === a.id ? a : x)) ?? null);
  return (
    <div>
      <TeamTabs on="people" />
      <h1>{t('People')}</h1>
      <p class="muted">{t('Find an account by its email, a name, or a profile handle. Everything done here goes in the team log.')}</p>
      <form class="row" role="search" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input class="input" type="search" value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder={t('email, name or handle')} aria-label={t('Find an account')} minLength={2} required />
        <button class="btn" disabled={busy}>{t('Find')}</button>
      </form>
      {err && <p class="problem" role="alert">{err}</p>}
      {busy && !list && <Loading />}
      {list && !list.length && <Empty title={t('Nobody matches')}>{t('Try the exact email they wrote from.')}</Empty>}
      <div class="list">{list?.map((a) => <Person a={a} me={s.me.account!.id} onChange={put} />)}</div>
    </div>
  );
}

function Person({ a, me, onChange }: { a: AdminAccount; me: string; onChange: (a: AdminAccount) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [dialog, setDialog] = useState<'' | 'pause' | 'email' | { hide: string; name: string }>('');
  const [email, setEmail] = useState('');
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState('');
  const run = async (fn: () => Promise<AdminAccount | void>, msg: string) => {
    setBusy(true); setErr(''); setDone('');
    try { const x = await fn(); if (x) onChange(x); setDone(msg); setDialog(''); setTyped(''); } catch (e) { setErr(say(e)); } finally { setBusy(false); }
  };
  return (
    <div class="card person">
      <div class="row between">
        <div><b>{a.displayName}</b> {a.isAdmin && <Badge>{t('Team')}</Badge>} {a.pausedAt && <Badge tone="warn">{t('Sign-in paused')}</Badge>} {a.deletedAt && <Badge>{t('Deleted')}</Badge>}
          <div class="muted sm" data-private>{a.email ?? t('no email')} · {tn(a.sessions, '{n} device signed in', '{n} devices signed in')} · {t('{made} bookings made, {taken} taken', { made: a.bookings.asClient, taken: a.bookings.asTalent })}</div>
          {a.pausedAt && <div class="muted sm">{t('Paused {date}', { date: date(a.pausedAt) })}{a.pausedNote ? `: ${a.pausedNote}` : ''}</div>}
        </div>
      </div>
      {a.profiles.length > 0 && <ul class="plain-list sm">{a.profiles.map((p) => (
        <li class="row between"><span><a href={`#/p/${p.handle}`}>{p.name}</a> <span class="muted">@{p.handle}</span> {p.status === 'hidden' && <Badge tone="warn">{t('Hidden')}</Badge>}</span>
          {p.status === 'hidden'
            ? <button class="btn ghost sm" disabled={busy} onClick={() => run(async () => { await act.unhideProfile(p.handle); return get.adminAccount(a.id); }, t('{name} is visible again.', { name: p.name }))}>{t('Show again')}</button>
            : <button class="btn ghost sm" disabled={busy} onClick={() => setDialog({ hide: p.handle, name: p.name })}>{t('Hide…')}</button>}</li>
      ))}</ul>}
      {!a.deletedAt && <div class="row">
        <button class="btn ghost sm" disabled={busy || !a.sessions} onClick={() => run(() => act.adminSignout(a.id), t('Signed out on every device.'))}>{t('Sign out everywhere')}</button>
        {a.pausedAt
          ? <button class="btn ghost sm" disabled={busy} onClick={() => run(() => act.adminPause(a.id, false, ''), t('Sign-in works again.'))}>{t('Let them sign in again')}</button>
          : a.id !== me && <button class="btn ghost sm" disabled={busy} onClick={() => setDialog('pause')}>{t('Pause sign-in…')}</button>}
        <button class="btn ghost sm" disabled={busy} onClick={() => { setEmail(''); setTyped(''); setDialog('email'); }}>{t('Set their email…')}</button>
      </div>}
      {done && <p class="muted sm" role="status">{done}</p>}
      {err && <p class="problem sm" role="alert">{err}</p>}
      {dialog === 'pause' && (
        <Modal title={t('Pause sign-in for {name}?', { name: a.displayName })} onClose={() => setDialog('')}>
          <p>{t('Every device signed in to this account is signed out, and nobody can sign in to it until you lift the pause. Their bookings and profiles carry on.')}</p>
          <label class="field"><span>{t('Why (the team sees this)')}</span><input class="input" value={note} maxLength={300} onInput={(e) => setNote(e.currentTarget.value)} /></label>
          <div class="row"><button class="btn danger" disabled={busy} onClick={() => run(() => act.adminPause(a.id, true, note), t('Paused and signed out everywhere.'))}>{t('Pause sign-in')}</button><button class="btn ghost" onClick={() => setDialog('')}>{t('Cancel')}</button></div>
        </Modal>
      )}
      {dialog === 'email' && (
        <Modal title={t("Set {name}'s email", { name: a.displayName })} onClose={() => setDialog('')}>
          <p>{t("Only after checking, outside the app, that you're talking to the owner (see the playbook). Sign-in codes go to the new address; the old one gets a note; every device is signed out.")}</p>
          <label class="field"><span>{t('New email')}</span><input class="input" type="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} autoComplete="off" /></label>
          <label class="field"><span>{t('Type CHANGE to go ahead')}</span><input class="input" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} autoComplete="off" /></label>
          {err && <p class="problem sm" role="alert">{err}</p>}
          <div class="row"><button class="btn danger" disabled={busy || typed !== 'CHANGE' || !email.includes('@')} onClick={() => run(() => act.adminEmail(a.id, email), t('Email set to {email}.', { email }))}>{t('Set email')}</button><button class="btn ghost" onClick={() => setDialog('')}>{t('Cancel')}</button></div>
        </Modal>
      )}
      {typeof dialog === 'object' && (
        <Modal title={t('Hide {name}?', { name: dialog.name })} onClose={() => setDialog('')}>
          <p>{t('It disappears from search and its page until you show it again. The owner is told, with your reason.')}</p>
          <label class="field"><span>{t('Reason the owner sees')}</span><input class="input" value={note} maxLength={300} onInput={(e) => setNote(e.currentTarget.value)} /></label>
          <div class="row"><button class="btn danger" disabled={busy || note.trim().length < 3} onClick={() => run(async () => { await act.hideProfile(dialog.hide, note); return get.adminAccount(a.id); }, t('{name} is hidden.', { name: dialog.name }))}>{t('Hide')}</button><button class="btn ghost" onClick={() => setDialog('')}>{t('Cancel')}</button></div>
        </Modal>
      )}
    </div>
  );
}
