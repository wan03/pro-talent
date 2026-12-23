// Business tier: shortlists of talent (with notes, side by side) and the people who applied to your gig calls.
// i18n: done
import { useEffect, useState } from 'preact/hooks';
import { t, tData } from './i18n.tsx';
import type { GigApplication, Post, ProfileCard, Shortlist } from '@tt/contract/core';
import { act, ApiError, get, say } from './api.ts';
import { go, useSession } from './app.tsx';
import { Avatar, Badge, Distance, Empty, Loading, Modal, Problem, Stars, money, useLoad } from './parts.tsx';

const isBusiness = (plans?: string[]) => !!plans?.includes('business');

function Upsell({ title }: { title: string }) {
  return (
    <Empty title={title}>
      <p class="muted">{t('For venues, managers and agencies: saved shortlists, notes, side-by-side comparison, and who applied to your gig calls. Passport is included.')}</p>
      <a class="btn" href="#/plans">{t('See Business')}</a>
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
  if (!s.me.account) return <Empty title={t('Sign in to see your shortlists')}><a class="btn" href="#/signin">{t('Sign in')}</a></Empty>;
  if (!biz) return <Upsell title={t('Shortlists come with Business')} />;
  if (lists.error instanceof ApiError && lists.error.code === 'business_required') return <Upsell title={t('Shortlists come with Business')} />;
  if (lists.error) return <Problem error={lists.error} retry={lists.reload} />;
  if (!data) return <Loading />;
  return (
    <div>
      <div class="results-head"><h1>{t('Shortlists')}</h1><a class="btn ghost sm" href="#/search">{t('Find talent')}</a></div>
      <p class="muted">{t('Save people from any profile with “Save to a list”. Notes are only for you and your team.')}</p>
      {data.length === 0 && <Empty title={t('No shortlists yet')}>{t('Open a profile and choose “Save to a list”.')}</Empty>}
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
          ? <span class="row tight"><span class="sm">{t('Delete this list?')}</span><button class="btn sm danger" onClick={() => run(() => act.deleteShortlist(l.name))}>{t('Delete')}</button><button class="btn ghost sm" onClick={() => setConfirm(false)}>{t('Keep')}</button></span>
          : <button class="link sm" onClick={() => setConfirm(true)}>{t('Delete list')}</button>}
      </div>
      {err && <p class="problem sm">{err}</p>}
      {l.items.length === 0 ? <p class="muted">{t('Empty. Save people from their profiles.')}</p> : (
        <div class="compare" role="table" aria-label={t('Shortlist {name}', { name: l.name })}>
          <div class="compare-row head" role="row"><span role="columnheader">{t('Who')}</span><span role="columnheader">{t('From')}</span><span role="columnheader">{t('Rating')}</span><span role="columnheader">{t('Distance')}</span><span role="columnheader">{t('Your note')}</span><span role="columnheader" /></div>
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
      <span role="cell" data-label={t('From')}>{p.fromCents ? money(p.fromCents) : t('Quote')}</span>
      <span role="cell" data-label={t('Rating')}><Stars rating={p.rating} count={p.reviewCount} /></span>
      <span role="cell" data-label={t('Distance')}><Distance p={p} /></span>
      <input role="cell" class="input sm" aria-label={t('Note about {name}', { name: p.name })} value={note} maxLength={1000} placeholder={t('Add a note')}
        onInput={(e) => setNote(e.currentTarget.value)} onBlur={() => note !== item.note && run(() => act.shortlistNote(list, p.handle, note))} />
      <span role="cell" class="row tight">
        <button class="btn sm" onClick={() => go(`/p/${p.handle}`)}>{p.access === 'local' ? t('Book') : t('View')}</button>
        <button class="link sm" onClick={() => run(() => act.unshortlist(list, p.handle))}>{t('Remove')}</button>
      </span>
    </div>
  );
}

/** On a profile: save this person to one of your lists (or start one). */
export function SaveToList({ p }: { p: ProfileCard }) {
  const s = useSession();
  const [open, setOpen] = useState(false);
  if (!s.me.account || !isBusiness(s.me.account.plans)) return <a class="link sm center-block" href="#/plans">{t('Save to a shortlist (Business)')}</a>;
  return (
    <>
      <button class="btn ghost wide" onClick={() => setOpen(true)}>{t('Save to a list')}</button>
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
    <Modal title={t('Save {name}', { name: p.name })} onClose={onClose}>
      {!data ? <Loading /> : (
        <div class="stack">
          {data.map((l) => {
            const on = l.items.some((i) => i.profileId === p.id);
            return <label class="check"><input type="checkbox" checked={on} onChange={() => toggle(l.name, on)} /> {l.name} <span class="muted sm">· {l.items.length}</span></label>;
          })}
          <form class="row" onSubmit={async (e) => { e.preventDefault(); if (name.trim()) { await toggle(name.trim(), false); setName(''); } }}>
            <input class="input sm" value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} placeholder={t('New list, e.g. NYE bartenders')} aria-label={t('New list name')} />
            <button class="btn sm" disabled={!name.trim()}>{t('Create and save')}</button>
          </form>
          {err && <p class="problem sm">{err}</p>}
          <div class="row"><a class="link sm" href="#/lists" onClick={onClose}>{t('See all shortlists')}</a><button class="btn ghost sm" onClick={onClose}>{t('Done')}</button></div>
        </div>
      )}
    </Modal>
  );
}

// ---------- who applied to your gig call ----------
const STATUS: Record<string, [string, 'good' | 'plain' | 'accent']> = {
  sent: [t('New'), 'accent'], shortlisted: [t('Shortlisted'), 'good'], declined: [t('Not this time'), 'plain'], booked: [t('Booked'), 'good'],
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
  const message = async (h: string) => { try { const th = await act.openThread(h); go(`/inbox/${th.id}`); } catch (e) { setErr(say(e)); } };
  const locked = apps.error instanceof ApiError && apps.error.code === 'business_required';
  return (
    <Modal title={t('Applied: {title}', { title: post.title })} onClose={onClose}>
      {locked ? <Upsell title={t('Applicant lists come with Business')} /> : apps.error ? <Problem error={apps.error} /> : !data ? <Loading /> : data.length === 0
        ? <p class="muted">{t('Nobody has applied yet. Talent nearby in {category} see your call.', { category: s.cat(post.categoryId)?.name ? tData(s.cat(post.categoryId)!.name) : t('this category') })}</p>
        : (
          <div class="stack">
            {data.map((a) => (
              <div class={`applicant ${a.status === 'declined' ? 'dim' : ''}`}>
                <a class="who" href={`#/p/${a.profile.handle}`} onClick={onClose}><Avatar name={a.profile.name} url={a.profile.avatarUrl} size={44} /><span><b>{a.profile.name}</b><span class="muted sm">{a.profile.headline}</span></span></a>
                <div class="row tight"><Badge tone={STATUS[a.status]![1]}>{STATUS[a.status]![0]}</Badge><Stars rating={a.profile.rating} count={a.profile.reviewCount} />{a.profile.fromCents ? <span class="sm">{t('from {price}', { price: money(a.profile.fromCents) })}</span> : null}</div>
                <p>{a.message}</p>
                <div class="row tight">
                  {a.status !== 'shortlisted' && <button class="btn sm" onClick={() => setStatus(a, 'shortlisted')}>{t('Shortlist')}</button>}
                  {a.status !== 'declined' && <button class="btn ghost sm" onClick={() => setStatus(a, 'declined')}>{t('Not this time')}</button>}
                  {a.status === 'declined' && <button class="link sm" onClick={() => setStatus(a, 'sent')}>{t('Undo')}</button>}
                  <button class="link sm" onClick={() => message(a.profile.handle)}>{t('Message')}</button>
                </div>
              </div>
            ))}
            {err && <p class="problem sm">{err}</p>}
          </div>
        )}
    </Modal>
  );
}
