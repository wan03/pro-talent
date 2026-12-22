// Business tier: shortlists of talent (with notes, side by side) and the people who applied to your gig calls.
import { useEffect, useState } from 'preact/hooks';
import type { GigApplication, Post, ProfileCard, Shortlist } from '@tt/contract/core';
import { act, ApiError, get, say } from './api.ts';
import { go, useSession } from './app.tsx';
import { Avatar, Badge, Distance, Empty, Loading, Modal, Problem, Stars, money, useLoad } from './parts.tsx';

const isBusiness = (plans?: string[]) => !!plans?.includes('business');

function Upsell({ what }: { what: string }) {
  return (
    <Empty title={`${what} come with Business`}>
      <p class="muted">For venues, managers and agencies: saved shortlists, notes, side-by-side comparison, and who applied to your gig calls. Passport is included.</p>
      <a class="btn" href="#/plans">See Business</a>
    </Empty>
  );
}

// ---------- shortlists ----------
export function ListsScreen() {
  const s = useSession();
  const biz = !!s.me.account?.plans.includes('business');
  // Only ask the server when the plan allows it; everyone else gets the upsell without a refused request.
  const lists = useLoad(() => (biz ? get.shortlists() : Promise.resolve(null)), [s.me.account?.id, s.me.account?.plans.join()]);
  const [data, setData] = useState<Shortlist[] | null>(null);
  useEffect(() => { if (lists.data) setData(lists.data); }, [lists.data]);
  if (!s.me.account) return <Empty title="Sign in to see your shortlists"><a class="btn" href="#/signin">Sign in</a></Empty>;
  if (!biz) return <Upsell what="Shortlists" />;
  if (lists.error instanceof ApiError && lists.error.code === 'business_required') return <Upsell what="Shortlists" />;
  if (lists.error) return <Problem error={lists.error} retry={lists.reload} />;
  if (!data) return <Loading />;
  return (
    <div>
      <div class="results-head"><h1>Shortlists</h1><a class="btn ghost sm" href="#/search">Find talent</a></div>
      <p class="muted">Save people from any profile with “Save to a list”. Notes are only for you and your team.</p>
      {data.length === 0 && <Empty title="No shortlists yet">Open a profile and choose “Save to a list”.</Empty>}
      {data.map((l) => <ListCard l={l} set={setData} />)}
    </div>
  );
}

function ListCard({ l, set }: { l: Shortlist; set: (x: Shortlist[]) => void }) {
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(false);
  const run = async (fn: () => Promise<Shortlist[]>) => { setErr(''); try { set(await fn()); } catch (e) { setErr(say(e)); } };
  return (
    <section class="card list-card">
      <div class="results-head">
        <h2>{l.name} <span class="muted">· {l.items.length}</span></h2>
        {confirm
          ? <span class="row tight"><span class="sm">Delete this list?</span><button class="btn sm danger" onClick={() => run(() => act.deleteShortlist(l.name))}>Delete</button><button class="btn ghost sm" onClick={() => setConfirm(false)}>Keep</button></span>
          : <button class="link sm" onClick={() => setConfirm(true)}>Delete list</button>}
      </div>
      {err && <p class="problem sm">{err}</p>}
      {l.items.length === 0 ? <p class="muted">Empty. Save people from their profiles.</p> : (
        <div class="compare" role="table" aria-label={`Shortlist ${l.name}`}>
          <div class="compare-row head" role="row"><span role="columnheader">Who</span><span role="columnheader">From</span><span role="columnheader">Rating</span><span role="columnheader">Distance</span><span role="columnheader">Your note</span><span role="columnheader" /></div>
          {l.items.map((i) => <ListRow list={l.name} item={i} run={run} />)}
        </div>
      )}
    </section>
  );
}

function ListRow({ list, item, run }: { list: string; item: Shortlist['items'][number]; run: (fn: () => Promise<Shortlist[]>) => void }) {
  const p = item.profile;
  const [note, setNote] = useState(item.note);
  return (
    <div class="compare-row" role="row">
      <a class="who" role="cell" href={`#/p/${p.handle}`}><Avatar name={p.name} url={p.avatarUrl} size={40} square={p.kind === 'business'} /><span><b>{p.name}</b><span class="muted sm">{p.headline}</span></span></a>
      <span role="cell" data-label="From">{p.fromCents ? money(p.fromCents) : 'Quote'}</span>
      <span role="cell" data-label="Rating"><Stars rating={p.rating} count={p.reviewCount} /></span>
      <span role="cell" data-label="Distance"><Distance p={p} /></span>
      <input role="cell" class="input sm" aria-label={`Note about ${p.name}`} value={note} maxLength={1000} placeholder="Add a note"
        onInput={(e) => setNote(e.currentTarget.value)} onBlur={() => note !== item.note && run(() => act.shortlistNote(list, p.handle, note))} />
      <span role="cell" class="row tight">
        <button class="btn sm" onClick={() => go(`/p/${p.handle}`)}>{p.access === 'local' ? 'Book' : 'View'}</button>
        <button class="link sm" onClick={() => run(() => act.unshortlist(list, p.handle))}>Remove</button>
      </span>
    </div>
  );
}

/** On a profile: save this person to one of your lists (or start one). */
export function SaveToList({ p }: { p: ProfileCard }) {
  const s = useSession();
  const [open, setOpen] = useState(false);
  if (!s.me.account || !isBusiness(s.me.account.plans)) return <a class="link sm center-block" href="#/plans">Save to a shortlist (Business)</a>;
  return (
    <>
      <button class="btn ghost wide" onClick={() => setOpen(true)}>Save to a list</button>
      {open && <SaveModal p={p} onClose={() => setOpen(false)} />}
    </>
  );
}

function SaveModal({ p, onClose }: { p: ProfileCard; onClose: () => void }) {
  const lists = useLoad(() => get.shortlists(), []);
  const [data, setData] = useState<Shortlist[] | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { if (lists.data) setData(lists.data); }, [lists.data]);
  const toggle = async (list: string, on: boolean) => {
    setErr('');
    try { setData(await (on ? act.unshortlist(list, p.handle) : act.shortlist(list, p.handle))); } catch (e) { setErr(say(e)); }
  };
  return (
    <Modal title={`Save ${p.name}`} onClose={onClose}>
      {!data ? <Loading /> : (
        <div class="stack">
          {data.map((l) => {
            const on = l.items.some((i) => i.profileId === p.id);
            return <label class="check"><input type="checkbox" checked={on} onChange={() => toggle(l.name, on)} /> {l.name} <span class="muted sm">· {l.items.length}</span></label>;
          })}
          <form class="row" onSubmit={async (e) => { e.preventDefault(); if (name.trim()) { await toggle(name.trim(), false); setName(''); } }}>
            <input class="input sm" value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} placeholder="New list, e.g. NYE bartenders" aria-label="New list name" />
            <button class="btn sm" disabled={!name.trim()}>Create and save</button>
          </form>
          {err && <p class="problem sm">{err}</p>}
          <div class="row"><a class="link sm" href="#/lists" onClick={onClose}>See all shortlists</a><button class="btn ghost sm" onClick={onClose}>Done</button></div>
        </div>
      )}
    </Modal>
  );
}

// ---------- who applied to your gig call ----------
const STATUS: Record<string, [string, 'good' | 'plain' | 'accent']> = {
  sent: ['New', 'accent'], shortlisted: ['Shortlisted', 'good'], declined: ['Not this time', 'plain'], booked: ['Booked', 'good'],
};

export function Applicants({ post, onClose }: { post: Post; onClose: () => void }) {
  const s = useSession();
  const apps = useLoad(() => get.applications(post.id), [post.id]);
  const [data, setData] = useState<GigApplication[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { if (apps.data) setData(apps.data); }, [apps.data]);
  const setStatus = async (a: GigApplication, status: 'sent' | 'shortlisted' | 'declined') => {
    setErr('');
    try { const x = await act.applicationStatus(a.id, status); setData((d) => d?.map((y) => (y.id === x.id ? x : y)) ?? null); } catch (e) { setErr(say(e)); }
  };
  const message = async (h: string) => { try { const t = await act.openThread(h); go(`/inbox/${t.id}`); } catch (e) { setErr(say(e)); } };
  const locked = apps.error instanceof ApiError && apps.error.code === 'business_required';
  return (
    <Modal title={`Applied: ${post.title}`} onClose={onClose}>
      {locked ? <Upsell what="Applicant lists" /> : apps.error ? <Problem error={apps.error} /> : !data ? <Loading /> : data.length === 0
        ? <p class="muted">Nobody has applied yet. Talent nearby in {s.cat(post.categoryId)?.name ?? 'this category'} see your call.</p>
        : (
          <div class="stack">
            {data.map((a) => (
              <div class={`applicant ${a.status === 'declined' ? 'dim' : ''}`}>
                <a class="who" href={`#/p/${a.profile.handle}`} onClick={onClose}><Avatar name={a.profile.name} url={a.profile.avatarUrl} size={44} /><span><b>{a.profile.name}</b><span class="muted sm">{a.profile.headline}</span></span></a>
                <div class="row tight"><Badge tone={STATUS[a.status]![1]}>{STATUS[a.status]![0]}</Badge><Stars rating={a.profile.rating} count={a.profile.reviewCount} />{a.profile.fromCents ? <span class="sm">from {money(a.profile.fromCents)}</span> : null}</div>
                <p>{a.message}</p>
                <div class="row tight">
                  {a.status !== 'shortlisted' && <button class="btn sm" onClick={() => setStatus(a, 'shortlisted')}>Shortlist</button>}
                  {a.status !== 'declined' && <button class="btn ghost sm" onClick={() => setStatus(a, 'declined')}>Not this time</button>}
                  {a.status === 'declined' && <button class="link sm" onClick={() => setStatus(a, 'sent')}>Undo</button>}
                  <button class="link sm" onClick={() => message(a.profile.handle)}>Message</button>
                </div>
              </div>
            ))}
            {err && <p class="problem sm">{err}</p>}
          </div>
        )}
    </Modal>
  );
}
