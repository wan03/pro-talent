// Small shared pieces.
// i18n: done
import { LOCALE, t, tc, tData, tn } from './i18n.tsx';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { PortfolioItem, ProfileCard } from '@tt/contract/core';
import { href, useSession } from './app.tsx';
import { say as sayErr } from './api.ts';
import { languageList } from './languages.tsx';

export const money = (cents: number | null | undefined, opts: { exact?: boolean } = {}) =>
  cents == null ? '' : `$${(cents / 100).toLocaleString(LOCALE, { minimumFractionDigits: opts.exact && cents % 100 ? 2 : 0, maximumFractionDigits: opts.exact ? 2 : 0 })}`;

export const date = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric', year: 'numeric' });

/** Load once per dependency change; `reload` re-runs it. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true }));
    fn().then((data) => live && set({ data, loading: false }), (error) => live && set({ error, loading: false }));
    return () => { live = false; };
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

const hue = (s: string) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
const initials = (name: string) => name.replace(/^DJ\s+/, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function Avatar({ name, url, size = 48, square }: { name: string; url: string | null; size?: number; square?: boolean }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, borderRadius: square ? 10 : '50%', fontSize: size * 0.38 };
  if (url && !broken) return <img class="avatar" src={url} alt="" style={style} loading="lazy" onError={() => setBroken(true)} />;
  const h = hue(name);
  return <span class="avatar initials" aria-hidden style={{ ...style, background: `hsl(${h} 45% 88%)`, color: `hsl(${h} 50% 28%)` }}>{initials(name)}</span>;
}

export function Stars({ rating, count, small }: { rating: number | null; count: number; small?: boolean }) {
  if (rating == null) return <span class={`muted ${small ? 'sm' : ''}`}>{t('No reviews yet')}</span>;
  return (
    <span class={`stars ${small ? 'sm' : ''}`} title={tn(count, '{rating} out of 5 from {n} verified booking', '{rating} out of 5 from {n} verified bookings', { rating })}>
      <span class="star" aria-hidden>★</span> <b>{rating.toFixed(1)}</b> <span class="muted">({count})</span>
    </span>
  );
}

export const Badge = ({ children, tone = 'plain' }: { children: ComponentChildren; tone?: 'plain' | 'good' | 'accent' | 'warn' }) =>
  <span class={`badge ${tone}`}>{children}</span>;

export function Distance({ p }: { p: ProfileCard }) {
  const s = useSession();
  const where = s.areaName(p.areaId) || s.cityName(p.cityId);
  // Local by Passport: based elsewhere but chose your city. Say that, not "203 mi".
  if (p.access === 'local' && p.distanceMi > s.me.viewer.radiusMi) return <span class="muted">{t('Based in {city}', { city: s.cityName(p.cityId) })} · <b class="passport">{t('works in your city')}</b></span>;
  return <span class="muted">{where}{p.distanceMi >= 1 ? ` · ${Math.round(p.distanceMi)} mi` : ''}</span>;
}

export function TalentRow({ p }: { p: ProfileCard }) {
  const s = useSession();
  const cat = p.categoryIds.map((id) => s.cat(id)?.name).filter((x): x is string => !!x).map(tData).join(', ');
  return (
    <a class={`talent-row ${p.access === 'preview' ? 'is-preview' : ''}`} href={href(`/p/${p.handle}`)}>
      <Avatar name={p.name} url={p.avatarUrl} size={64} square={p.kind === 'business'} />
      <div class="talent-main">
        <div class="talent-name">
          {p.name}
          {p.verified && <span class="verified" title={t('Verified: identity or business checked')}>✓</span>}
          {p.featured && <Badge tone="accent">{tc('badge', 'Featured')}</Badge>}
          {p.hasDeal && <Badge tone="good">{t('Deal')}</Badge>}
          {p.teaches && <Badge>{t('Teaches')}</Badge>}
          {p.access === 'preview' && <Badge tone="warn">{t('Other city')}</Badge>}
        </div>
        <div class="talent-headline">{p.headline}</div>
        <div class="talent-meta">
          <Stars rating={p.rating} count={p.reviewCount} small />
          {p.recommendationCount > 0 && <span class="muted sm">{tn(p.recommendationCount, '{n} recommendation', '{n} recommendations')}</span>}
          <span class="sm"><Distance p={p} /></span>
          <span class="muted sm">{cat}</span>
          {/* English is the norm here: say the languages only when there's more to it. */}
          {(p.languages.length > 1 || p.languages[0] !== 'en') && <span class="muted sm">{t('Speaks {languages}', { languages: languageList(p.languages) })}</span>}
        </div>
      </div>
      <div class="talent-price">
        {p.fromCents ? <><span class="muted sm">{t('From')}</span><b>{money(p.fromCents)}</b></> : <span class="muted sm">{t('Quote')}</span>}
      </div>
    </a>
  );
}

export function TalentTile({ p }: { p: ProfileCard }) {
  return (
    <a class="talent-tile" href={href(`/p/${p.handle}`)}>
      <Avatar name={p.name} url={p.avatarUrl} size={56} square={p.kind === 'business'} />
      <div class="tile-name">{p.name}{p.verified && <span class="verified">✓</span>}</div>
      <div class="tile-headline">{p.headline}</div>
      <div class="tile-foot"><Stars rating={p.rating} count={p.reviewCount} small />{p.fromCents ? <b class="sm">{t('From {price}', { price: money(p.fromCents) })}</b> : null}</div>
    </a>
  );
}

const KIND_ICON = { photo: '◫', video: '▶', audio: '♫' } as const;
export function PortfolioTile({ item, onOpen }: { item: PortfolioItem; onOpen?: () => void }) {
  const s = useSession();
  const venue = item.venueId ? s.ref.venues.find((v) => v.id === item.venueId)?.name : null;
  const h = hue(item.id);
  return (
    <button type="button" class="pf-tile" onClick={onOpen}>
      {item.mediaUrl
        ? <><img src={item.mediaUrl} alt={item.caption} loading="lazy" />{item.mediaKind !== 'photo' && <span class="pf-kind" aria-label={{ photo: t('Photo'), video: t('Video'), audio: t('Audio') }[item.mediaKind]}>{KIND_ICON[item.mediaKind]}</span>}</>
        : <span class="pf-ph" style={{ background: `linear-gradient(135deg, hsl(${h} 35% 30%), hsl(${(h + 40) % 360} 40% 18%))` }}>
            <span class="pf-icon">{KIND_ICON[item.mediaKind]}</span>
          </span>}
      <span class="pf-cap">{item.caption}{venue && !item.caption.includes(venue) ? ` · ${venue}` : ''}</span>
      {item.hidden && <span class="pf-down">{t('Taken down')}</span>}
    </button>
  );
}

export function Empty({ title, children }: { title: string; children?: ComponentChildren }) {
  return <div class="empty"><b>{title}</b>{children && <div class="muted">{children}</div>}</div>;
}
export const Loading = () => <div class="loading"><span class="spinner" /> {t('Loading')}</div>;
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div class="problem">{sayErr(error)}{retry && <button class="btn ghost sm" onClick={retry}>{t('Try again')}</button>}</div>;
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, []);
  return (
    <div class="modal-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="modal" role="dialog" aria-label={title}>
        <div class="modal-head"><b>{title}</b><button class="x" onClick={onClose} aria-label={t('Close')}>×</button></div>
        {children}
      </div>
    </div>
  );
}

/** A profile's own address, to send around: deployed, /p/handle carries the preview tags WhatsApp and Instagram read
 *  (the gate puts them in); anywhere, the app opens it on the profile. */
export const shareUrl = (handle: string) => `${location.origin}/p/${handle}`;
