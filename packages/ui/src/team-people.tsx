// Team → People: find an account and help its owner. The playbook (docs/playbook.md) says when to use each action.
import { useState } from 'preact/hooks';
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
      <h1>People</h1>
      <p class="muted">Find an account by its email, a name, or a profile handle. Everything done here goes in the team log.</p>
      <form class="row" role="search" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input class="input" type="search" value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder="email, name or handle" aria-label="Find an account" minLength={2} required />
        <button class="btn" disabled={busy}>Find</button>
      </form>
      {err && <p class="problem" role="alert">{err}</p>}
      {busy && !list && <Loading />}
      {list && !list.length && <Empty title="Nobody matches">Try the exact email they wrote from.</Empty>}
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
        <div><b>{a.displayName}</b> {a.isAdmin && <Badge>Team</Badge>} {a.pausedAt && <Badge tone="warn">Sign-in paused</Badge>} {a.deletedAt && <Badge>Deleted</Badge>}
          <div class="muted sm" data-private>{a.email ?? 'no email'} · {a.sessions} {a.sessions === 1 ? 'device' : 'devices'} signed in · {a.bookings.asClient} bookings made, {a.bookings.asTalent} taken</div>
          {a.pausedAt && <div class="muted sm">Paused {date(a.pausedAt)}{a.pausedNote ? `: ${a.pausedNote}` : ''}</div>}
        </div>
      </div>
      {a.profiles.length > 0 && <ul class="plain-list sm">{a.profiles.map((p) => (
        <li class="row between"><span><a href={`#/p/${p.handle}`}>{p.name}</a> <span class="muted">@{p.handle}</span> {p.status === 'hidden' && <Badge tone="warn">Hidden</Badge>}</span>
          {p.status === 'hidden'
            ? <button class="btn ghost sm" disabled={busy} onClick={() => run(async () => { await act.unhideProfile(p.handle); return get.adminAccount(a.id); }, `${p.name} is visible again.`)}>Show again</button>
            : <button class="btn ghost sm" disabled={busy} onClick={() => setDialog({ hide: p.handle, name: p.name })}>Hide…</button>}</li>
      ))}</ul>}
      {!a.deletedAt && <div class="row">
        <button class="btn ghost sm" disabled={busy || !a.sessions} onClick={() => run(() => act.adminSignout(a.id), 'Signed out on every device.')}>Sign out everywhere</button>
        {a.pausedAt
          ? <button class="btn ghost sm" disabled={busy} onClick={() => run(() => act.adminPause(a.id, false, ''), 'Sign-in works again.')}>Let them sign in again</button>
          : a.id !== me && <button class="btn ghost sm" disabled={busy} onClick={() => setDialog('pause')}>Pause sign-in…</button>}
        <button class="btn ghost sm" disabled={busy} onClick={() => { setEmail(''); setTyped(''); setDialog('email'); }}>Set their email…</button>
      </div>}
      {done && <p class="muted sm" role="status">{done}</p>}
      {err && <p class="problem sm" role="alert">{err}</p>}
      {dialog === 'pause' && (
        <Modal title={`Pause sign-in for ${a.displayName}?`} onClose={() => setDialog('')}>
          <p>Every device signed in to this account is signed out, and nobody can sign in to it until you lift the pause. Their bookings and profiles carry on.</p>
          <label class="field"><span>Why (the team sees this)</span><input class="input" value={note} maxLength={300} onInput={(e) => setNote(e.currentTarget.value)} /></label>
          <div class="row"><button class="btn danger" disabled={busy} onClick={() => run(() => act.adminPause(a.id, true, note), 'Paused and signed out everywhere.')}>Pause sign-in</button><button class="btn ghost" onClick={() => setDialog('')}>Cancel</button></div>
        </Modal>
      )}
      {dialog === 'email' && (
        <Modal title={`Set ${a.displayName}'s email`} onClose={() => setDialog('')}>
          <p>Only after checking, outside the app, that you're talking to the owner (see the playbook). Sign-in codes go to the new address; the old one gets a note; every device is signed out.</p>
          <label class="field"><span>New email</span><input class="input" type="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} autoComplete="off" /></label>
          <label class="field"><span>Type CHANGE to go ahead</span><input class="input" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} autoComplete="off" /></label>
          {err && <p class="problem sm" role="alert">{err}</p>}
          <div class="row"><button class="btn danger" disabled={busy || typed !== 'CHANGE' || !email.includes('@')} onClick={() => run(() => act.adminEmail(a.id, email), `Email set to ${email}.`)}>Set email</button><button class="btn ghost" onClick={() => setDialog('')}>Cancel</button></div>
        </Modal>
      )}
      {typeof dialog === 'object' && (
        <Modal title={`Hide ${dialog.name}?`} onClose={() => setDialog('')}>
          <p>It disappears from search and its page until you show it again. The owner is told, with your reason.</p>
          <label class="field"><span>Reason the owner sees</span><input class="input" value={note} maxLength={300} onInput={(e) => setNote(e.currentTarget.value)} /></label>
          <div class="row"><button class="btn danger" disabled={busy || note.trim().length < 3} onClick={() => run(async () => { await act.hideProfile(dialog.hide, note); return get.adminAccount(a.id); }, `${dialog.name} is hidden.`)}>Hide</button><button class="btn ghost" onClick={() => setDialog('')}>Cancel</button></div>
        </Modal>
      )}
    </div>
  );
}
