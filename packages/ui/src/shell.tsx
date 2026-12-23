// Header, location, prototype persona switcher, footer.
import { lang, setLang, type Lang } from './i18n.tsx';
import { FeedbackRoot, openFeedback } from './feedback.tsx';
import { LEGAL_PAGES } from './legal.tsx';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { distanceMi, type Point } from '@tt/contract/core';
import { act, ApiError, get, place, say, setPlace } from './api.ts';
import { go, href, useSession } from './app.tsx';
import { Avatar, Modal, useLoad } from './parts.tsx';
import { Bell } from './notes.tsx';

export function Shell({ children }: { children: ComponentChildren }) {
  const s = useSession();
  const { Logo, nav } = s.brand;
  const [menu, setMenu] = useState(false);
  return (
    <>
      {s.me.demo !== false && <DemoBar />}
      <header class="top">
        <div class="wrap top-row">
          <a class="logo" href="#/" aria-label={s.brand.name}><Logo /></a>
          <nav class="nav">{nav.map((n) => <a href={`#${n.to}`}>{n.label}</a>)}</nav>
          <div class="top-right">
            <LocationChip />
            <LangButton signedIn={!!s.me.account} />
            {s.brand.themes && <ThemeButton />}
            {s.me.account && <Bell />}
            {s.me.account
              ? <div class="menu-wrap">
                  <button class="me-btn" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label={`Your account: ${s.me.account.displayName.replace(/^Demo:\s*/, '')}`}>
                    <Avatar name={s.me.account.displayName.replace(/^Demo:\s*/, '')} url={null} size={32} />
                  </button>
                  {menu && <div class="menu" onClick={() => setMenu(false)}>
                    <div class="menu-who">{s.me.account.displayName}</div>
                    <a href="#/bookings">Bookings</a>
                    <a href="#/inbox">Messages</a>
                    <a href="#/me">Your profiles</a>
                    {s.me.account.plans.includes('business') && <a href="#/lists">Shortlists</a>}
                    {s.me.account.isAdmin && <a href="#/results">Team: results, reports, categories</a>}
                    {s.me.account.isAdmin && <a href="#/money">Team: money</a>}
                    {s.me.account.isAdmin && <a href="#/feedback">Team: tester feedback</a>}
                    <a href="#/plans">Plans</a>
                    <a href="#/payments">Payments</a>
                    <button onClick={async () => { await act.signout(); await s.refresh(); go('/'); }}>Sign out</button>
                  </div>}
                </div>
              : <>
                  <a class="btn ghost sm" href="#/signin">Sign in</a>
                  <a class="btn sm" href="#/join">Join</a>
                </>}
          </div>
        </div>
      </header>
      <LocationPrompt />
      <main class="wrap main">{children}</main>
      <FeedbackRoot />
      <footer class="foot">
        <div class="wrap foot-row">
          <span>{s.brand.name} · prototype · fictional people in real Tampa places</span>
          <span class="muted">Star reviews come only from bookings made here. Payments are in test mode: no real money moves.</span>
        </div>
        <nav class="wrap foot-links" aria-label="Policies">
          {LEGAL_PAGES.map((x) => <a href={`#/legal/${x.slug}`}>{x.title}</a>)}
        </nav>
      </footer>
    </>
  );
}

// ---------- where you are ----------
export function nearestPlaceLabel(pt: Point) {
  const s = useSession();
  const area = [...s.ref.areas].sort((a, b) => distanceMi(a.center, pt) - distanceMi(b.center, pt))[0];
  if (area && distanceMi(area.center, pt) < 6) return `${area.name}, ${s.cityName(area.cityId)}`;
  const city = [...s.ref.cities].sort((a, b) => distanceMi(a.center, pt) - distanceMi(b.center, pt))[0];
  return city ? city.name : 'you';
}

function LocationChip() {
  const s = useSession();
  const [open, setOpen] = useState(false);
  const label = place()?.label ?? nearestPlaceLabel(s.me.viewer.point);
  return (
    <>
      <button class="loc-chip" onClick={() => setOpen(true)} title={`Talent within ${s.me.viewer.radiusMi} miles counts as local`}>
        <span aria-hidden>⌖</span> Near {label} <span class="muted">· change</span>
      </button>
      {open && <LocationDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function useDeviceLocation(onDone: () => void) {
  const s = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = () => {
    if (!navigator.geolocation) { setErr('This browser cannot share location. Pick an area instead.'); return; }
    setBusy(true); setErr('');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setPlace({ point, label: 'your location', how: 'device' });
      await s.refresh();
      setPlace({ point, label: labelFor(s, point), how: 'device' });
      setBusy(false); onDone();
    }, () => { setBusy(false); setErr('Location was not shared. Pick an area instead.'); }, { timeout: 10000, maximumAge: 600000 });
  };
  return { run, busy, err };
}
function labelFor(s: ReturnType<typeof useSession>, pt: Point) {
  const area = [...s.ref.areas].sort((a, b) => distanceMi(a.center, pt) - distanceMi(b.center, pt))[0];
  if (area && distanceMi(area.center, pt) < 6) return area.name;
  return [...s.ref.cities].sort((a, b) => distanceMi(a.center, pt) - distanceMi(b.center, pt))[0]?.name ?? 'you';
}

function LocationDialog({ onClose }: { onClose: () => void }) {
  const s = useSession();
  const dev = useDeviceLocation(() => { onClose(); location.reload(); });
  const pick = async (point: Point, label: string) => { setPlace({ point, label, how: 'picked' }); onClose(); location.reload(); };
  return (
    <Modal title="Where are you looking?" onClose={onClose}>
      <p class="muted">You see and book talent within {s.me.viewer.radiusMi} miles. Talent with Passport who chose your city counts as local too.</p>
      <button class="btn wide" onClick={dev.run} disabled={dev.busy}>{dev.busy ? 'Finding you…' : 'Use my location'}</button>
      {dev.err && <p class="problem">{dev.err}</p>}
      <div class="pick-list">
        {s.ref.cities.map((c) => (
          <div class="pick-city">
            <button class="pick" onClick={() => pick(c.center, c.name)}><b>{c.name}</b>{!c.launched && <span class="muted sm"> · not launched</span>}</button>
            <div class="pick-areas">
              {s.ref.areas.filter((a) => a.cityId === c.id).map((a) => <button class="chip" onClick={() => pick(a.center, a.name)}>{a.name}</button>)}
            </div>
          </div>
        ))}
      </div>
      {place() && <button class="btn ghost wide" onClick={() => { setPlace(null); onClose(); location.reload(); }}>Forget my choice</button>}
    </Modal>
  );
}

/** First visit without a chosen place: ask once, plainly. IP location is a guess (a VPN said Miami). */
function LocationPrompt() {
  const s = useSession();
  const [hidden, setHidden] = useState(() => !!place() || sessionStorage.getItem('tt.locask') === 'no');
  const dev = useDeviceLocation(() => { setHidden(true); location.reload(); });
  if (hidden) return null;
  const guess = nearestPlaceLabel(s.me.viewer.point);
  const how = s.me.viewer.source === 'ip' ? 'from your internet connection' : 'by default';
  return (
    <div class="loc-prompt">
      <div class="wrap loc-prompt-row">
        <span>Showing talent near <b>{guess}</b> ({how}). Is that right?</span>
        <span class="loc-actions">
          <button class="btn sm" onClick={dev.run} disabled={dev.busy}>{dev.busy ? 'Finding you…' : 'Use my location'}</button>
          <button class="btn ghost sm" onClick={() => { setPlace({ point: s.me.viewer.point, label: guess, how: 'picked' }); setHidden(true); }}>Yes, {guess}</button>
          <button class="x" aria-label="Not now" onClick={() => { sessionStorage.setItem('tt.locask', 'no'); setHidden(true); }}>×</button>
        </span>
        {dev.err && <span class="problem sm">{dev.err}</span>}
      </div>
    </div>
  );
}

// ---------- light / dark ----------
// Auto follows the device; Light and Dark stick on this device. index.html applies the choice before first paint.
type Mode = 'auto' | 'light' | 'dark';
const MODES: Mode[] = ['auto', 'light', 'dark'];
const ICON = {
  auto: <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" /></svg>,
  light: <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="4.5" fill="currentColor" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>,
  dark: <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor" /></svg>,
};
const MODE_LOOK: Record<Mode, [preact.JSX.Element, string]> = { auto: [ICON.auto, 'Auto (follows your device)'], light: [ICON.light, 'Light'], dark: [ICON.dark, 'Dark'] };
function readMode(): Mode { try { const m = localStorage.getItem('tt.theme'); return m === 'light' || m === 'dark' ? m : 'auto'; } catch { return 'auto'; } }
function applyMode(m: Mode) {
  if (m === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = m;
  try { if (m === 'auto') localStorage.removeItem('tt.theme'); else localStorage.setItem('tt.theme', m); } catch { /* */ }
}
function ThemeButton() {
  const [mode, setMode] = useState<Mode>(readMode);
  const next = MODES[(MODES.indexOf(mode) + 1) % MODES.length]!;
  const [icon, label] = MODE_LOOK[mode];
  return (
    <button class="theme-btn" title={`Theme: ${label}. Tap for ${MODE_LOOK[next][1].split(' (')[0]}.`} aria-label={`Theme: ${label}. Switch to ${MODE_LOOK[next][1]}`}
      onClick={() => { applyMode(next); setMode(next); }}>{icon}</button>
  );
}

/** English ⇄ Español. Shows the language it switches to, written in that language, so either reader finds it. */
function LangButton({ signedIn }: { signedIn: boolean }) {
  const other: Lang = lang === 'es' ? 'en' : 'es';
  return (
    <button class="lang-btn" lang={other} aria-label={other === 'es' ? 'Cambiar a español' : 'Switch to English'}
      onClick={() => setLang(other, signedIn ? act.setLang : undefined)}>{other === 'es' ? 'ES' : 'EN'}</button>
  );
}

// ---------- prototype: switch persona ----------
const seenTour = () => { try { return localStorage.getItem('tt.tour') === '1'; } catch { return true; } };
const markTour = () => { try { localStorage.setItem('tt.tour', '1'); } catch { /* */ } };

function DemoBar() {
  const s = useSession();
  const [open, setOpen] = useState(false);
  const [tour, setTour] = useState(false);
  const [hint, setHint] = useState(() => !seenTour());
  return (
    <div class="demo-bar">
      <div class="wrap demo-row">
        <span><b>Prototype</b> · <span class="wide-only">fake data · </span>{s.me.account ? <>viewing as <b>{s.me.account.displayName}</b></> : 'signed out'}</span>
        <span class="demo-links"><button class="link" onClick={() => openFeedback()}>Feedback</button><button class="link" onClick={() => { setTour(true); setHint(false); markTour(); }}>How to try it</button><button class="link" onClick={() => setOpen(true)}>Switch person</button></span>
      </div>
      {hint && !(s.me.account && !s.me.account.displayName.startsWith('Demo:') && s.me.account.profiles.every((x) => !x.seed)) && (
        <div class="wrap tour-hint">
          <span>First time here? Try it as someone hiring, as talent, or as a venue.</span>
          <span class="row"><button class="btn sm" onClick={() => { setTour(true); setHint(false); markTour(); }}>Show me</button><button class="link sm" onClick={() => { setHint(false); markTour(); }}>Not now</button></span>
        </div>
      )}
      {open && <PersonaDialog onClose={() => setOpen(false)} />}
      {tour && <TourDialog onClose={() => setTour(false)} />}
    </div>
  );
}

/** For whoever reviews the prototype: who to be and what to try. */
function TourDialog({ onClose }: { onClose: () => void }) {
  const s = useSession();
  const list = useLoad(get.demoAccounts, []);
  const [err, setErr] = useState('');
  const [team, setTeam] = useState<{ id: string; name: string; route: string } | null>(null);
  const as = async (match: (a: { id: string; displayName: string }) => boolean, route: string) => {
    const a = list.data?.find(match); if (!a) return;
    try { await act.login(a.id, a.displayName); await s.refresh(); onClose(); go(route); } catch (e) {
      if (e instanceof ApiError && e.code === 'team_key_required') { setErr(''); setTeam({ id: a.id, name: a.displayName, route }); } else setErr(say(e));
    }
  };
  if (team) return <TeamKeyDialog {...team} onClose={onClose} />;
  const ROLES: [string, string, (a: { id: string; displayName: string }) => boolean, string][] = [
    ['Someone hiring in Tampa', 'Search in plain English, book with a date, message, review.', (a) => a.displayName.includes('hiring in Tampa'), '/'],
    ['Talent: a wedding photographer', 'Your bookings, messages, and the profile editor (prices, calendar, deals, verification).', (a) => a.id === 'acc-1', '/me'],
    ['A venue manager (Business)', 'Gig calls with applicants, shortlists with notes.', (a) => a.displayName.includes('Business'), '/lists'],
    ['Someone in Miami', 'Tampa talent are look-only from there; Passport opens them.', (a) => a.displayName.includes('in Miami'), '/search'],
    ['The team', 'Results by version, invite links, reports, verification, categories.', (a) => a.displayName.includes('admin'), '/results'],
  ];
  return (
    <Modal title="How to try it" onClose={onClose}>
      <p class="muted">Everything works: bookings, messages, posts, profiles and paying. Payments are in test mode: pick the card ending 4242 and it always goes through, and no real money moves. Nothing is sent, and the people are made up.</p>
      {err && <p class="problem sm">{err}</p>}
      <b class="sm">Be someone</b>
      <div class="tour-roles">
        {ROLES.map(([t, d, m, r]) => <button class="persona tour-role" disabled={!list.data} onClick={() => as(m, r)}><b>{t}</b><span class="muted sm">{d}</span></button>)}
      </div>
      <p class="muted sm">"Switch person" at the top changes who you are at any time.</p>
    </Modal>
  );
}

function PersonaDialog({ onClose }: { onClose: () => void }) {
  const s = useSession();
  const list = useLoad(get.demoAccounts, []);
  const [err, setErr] = useState('');
  const [team, setTeam] = useState<{ id: string; name: string } | null>(null);
  const pick = async (id: string) => {
    const name = list.data?.find((a) => a.id === id)?.displayName ?? id;
    try { await act.login(id, name); await s.refresh(); onClose(); } catch (e) {
      if (e instanceof ApiError && e.code === 'team_key_required') { setErr(''); setTeam({ id, name }); } else setErr(say(e));
    }
  };
  if (team) return <TeamKeyDialog {...team} onClose={onClose} />;
  const demo = list.data?.filter((a) => a.displayName.startsWith('Demo:')) ?? [];
  const talent = list.data?.filter((a) => !a.displayName.startsWith('Demo:')) ?? [];
  return (
    <Modal title="See it as someone else" onClose={onClose}>
      <div class="switch-help muted sm">
        <p>This test version has no passwords: instead of signing in, tap a person below and the site shows it as they
          see it, with their bookings, messages and profile. Everyone here is made up.</p>
        <p>You can be someone who hires, or one of the talent who owns a profile. Anything you do (a booking, a
          message, a change to a profile) is shared with everyone trying it, and the site starts fresh now and then.
          Come back here with "Switch person" at the top to be someone else; real sign-in replaces this at launch.</p>
      </div>
      {err && <p class="problem">{err}</p>}
      <div class="persona-group"><b class="sm">Hiring</b>
        <span class="muted sm">Passport sees talent in other cities; Business has a venue's tools (gig calls, shortlists).</span>
        {demo.map((a) => <button class="persona" onClick={() => pick(a.id)}>{a.displayName.replace('Demo: ', '')}{a.plans.length ? <span class="muted sm"> · {a.plans.join(', ')}</span> : null}</button>)}
      </div>
      <div class="persona-group"><b class="sm">Talent (owns a profile)</b>
        <span class="muted sm">See their requests and messages, and edit prices, calendar, deals and the rest.</span>
        <div class="persona-scroll">
          {talent.map((a) => <button class="persona" onClick={() => pick(a.id)}>{a.displayName}<span class="muted sm"> · {a.profiles.join(', ')}</span></button>)}
        </div>
      </div>
      <a class="btn ghost wide" href={href('/join')} onClick={onClose}>Or join as someone new</a>
    </Modal>
  );
}

/** The team's account needs the team key (on the shared test site); the key opens a 30-day session on this browser. */
function TeamKeyDialog({ id, name, route, onClose }: { id: string; name: string; route?: string; onClose: () => void }) {
  const s = useSession();
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault(); if (!key.trim()) return;
    setBusy(true); setErr('');
    try { await act.login(id, name, key.trim()); await s.refresh(); onClose(); if (route) go(route); } catch (x) {
      setErr(x instanceof ApiError && x.code === 'team_key_wrong' ? "That key isn't right." : say(x));
    } finally { setBusy(false); }
  };
  return (
    <Modal title="The team's view" onClose={onClose}>
      <form onSubmit={submit} class="stack">
        <p class="muted">The team's view shows testers' feedback, results and the money tools, so it needs the team key.</p>
        <label class="field"><span>Team key</span>
          <input class="input" type="password" autocomplete="current-password" value={key} onInput={(e) => setKey((e.target as HTMLInputElement).value)} autoFocus />
        </label>
        {err && <p class="problem sm" role="alert">{err}</p>}
        <button class="btn wide" type="submit" disabled={busy || !key.trim()}>{busy ? 'Checking…' : 'Open the team view'}</button>
      </form>
    </Modal>
  );
}
