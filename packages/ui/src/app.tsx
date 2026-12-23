// Shared app shell: routing, the session (who and where), reference data. Each front end passes its Brand.
// i18n: done
import { LOCALE, t } from './i18n.tsx';
import { createContext, type ComponentChildren, type FunctionComponent } from 'preact';
import { useContext, useEffect, useMemo, useState } from 'preact/hooks';
import type { Category, Frontend } from '@tt/contract/core';
import { get, pausedUntil, track, type Me, type Ref } from './api.ts';

// ---------- routing (hash, so any static host works) ----------
// A profile's own address (/p/handle, what people share and search engines list) opens that profile in the app.
{
  const own = typeof location !== 'undefined' && !location.hash && /^\/p\/([a-z0-9-]{1,80})\/?$/.exec(location.pathname);
  if (own) history.replaceState(null, '', `/${location.search}#/p/${own[1]}`);
}
export interface Route { path: string[]; query: URLSearchParams }
const parse = (): Route => {
  const [p = '', q = ''] = location.hash.replace(/^#/, '').split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
};
export function href(path: string, query?: Record<string, string | undefined>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v) u.set(k, v);
  const s = u.toString();
  return `#${path}${s ? `?${s}` : ''}`;
}
export const go = (path: string, query?: Record<string, string | undefined>) => { location.hash = href(path, query).slice(1); };
/** The tab's title for this screen: "what · brand", or just the brand. */
export function useTitle(what: string | null | undefined) {
  const { brand } = useSession();
  useEffect(() => { document.title = what ? `${what} · ${brand.name}` : brand.name; }, [what, brand.name]);
}
export function useRoute() {
  const [r, set] = useState(parse);
  useEffect(() => {
    const on = () => { set(parse()); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return r;
}

// ---------- brand ----------
export interface Brand {
  frontend: Frontend;
  name: string;
  tagline: string;
  /** Short line under the search on Home. */
  pitch: string;
  /** Example plain-English searches shown under the AI box. */
  examples: string[];
  /** Category slugs shown first on Home. */
  leadCategories: string[];
  nav: { label: string; to: string }[];
  Home: FunctionComponent;
  Logo: FunctionComponent;
  /** Offers light and dark mode (a switch in the header); the theme must define both. */
  themes?: boolean;
  /** This front end's own screens, by first path part: #/venues/:id → screens.venues({ arg: id }). */
  screens?: Record<string, FunctionComponent<{ arg?: string }>>;
  /** 'work' puts the portfolio first and large on profiles (the artist-first front end). */
  profileLayout?: 'standard' | 'work';
  /** Words that differ by front end. */
  words?: { gigs?: string; gigsBlurb?: string };
}

// ---------- session ----------
export interface Session {
  brand: Brand; ref: Ref; me: Me;
  refresh: () => Promise<void>;
  /** Reload the reference data (categories, places) after the team changes it. */
  refreshRef: () => Promise<void>;
  cat: (idOrSlug: string) => Category | undefined;
  areaName: (id: string | null) => string;
  cityName: (id: string) => string;
}
const Ctx = createContext<Session | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ brand, children }: { brand: Brand; children: ComponentChildren }) {
  const [ref, setRef] = useState<Ref | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState(false);
  const [paused, setPaused] = useState<Date | null>(null);
  const refresh = async () => { setMe(await get.me()); };
  const refreshRef = async () => { setRef(await get.ref()); };
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    setErr(false);
    Promise.all([get.ref(), get.me()]).then(([r, m]) => { if (live) { setRef(r); setMe(m); setPaused(null); } }).catch((e) => { if (live) { setPaused(pausedUntil(e)); setErr(true); } });
    if (tries === 0) track(brand.frontend, 'visit', { landing: location.hash || '#/' });
    return () => { live = false; };
  }, [tries]);
  // Can't reach the server: try again by itself every few seconds (a cold start or a blip), and let people tap too.
  // Paused for the day (over a free limit): check again every few minutes, and right on time.
  useEffect(() => {
    if (!err) return;
    const wait = paused ? Math.min(Math.max(paused.getTime() - Date.now() + 5000, 5000), 5 * 60_000) : 5000;
    const timer = setTimeout(() => setTries((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [err, tries, paused]);
  const s = useMemo<Session | null>(() => ref && me && ({
    brand, ref, me, refresh, refreshRef,
    cat: (x) => ref.allCategories.find((c) => c.id === x || c.slug === x),
    areaName: (id) => (id && ref.areas.find((a) => a.id === id)?.name) || '',
    cityName: (id) => ref.cities.find((c) => c.id === id)?.name ?? '',
  }), [ref, me]);
  const { Logo } = brand;
  if (err && paused) return (
    <div class="boot">
      <Logo />
      <p><b>{t('{name} is paused for today.', { name: brand.name })}</b> {t("It's back at {time} ({day}), and this page will open by itself then. Nothing anyone did is lost.", { time: paused.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' }), day: paused.toLocaleDateString(LOCALE, { weekday: 'long' }) })}</p>
      <p class="muted sm">{t("The site runs on a free plan with a daily allowance, and today's is used up.")}</p>
      <button class="btn ghost" onClick={() => setTries((n) => n + 1)}>{t('Check now')}</button>
    </div>
  );
  if (err) return (
    <div class="boot">
      <Logo />
      <p>{t("Can't reach {name} right now. It's usually back in a moment; trying again by itself.", { name: brand.name })}</p>
      <button class="btn" onClick={() => setTries((n) => n + 1)}>{t('Try now')}</button>
    </div>
  );
  if (!s) return <div class="boot"><Logo /><span class="muted"><span class="spinner" /> {t('Loading')}</span></div>;
  return <Ctx.Provider value={s}>{children}</Ctx.Provider>;
}
