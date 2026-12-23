// The bell in the header: what happened to you (requests, replies, comments), newest first.
// i18n: done
import { LOCALE, t } from './i18n.tsx';
import { useEffect, useState } from 'preact/hooks';
import type { Notification } from '@tt/contract/core';
import { act, get } from './api.ts';
import { go, useSession } from './app.tsx';

const ago = (at: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  if (m < 1) return t('just now');
  if (m < 60) return t('{n} min ago', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{n} h ago', { n: h });
  const d = Math.round(h / 24);
  return d < 14 ? t('{n} d ago', { n: d }) : new Date(at).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric' });
};
const ICON: Record<Notification['kind'], string> = { booking: '📅', message: '💬', application: '🙋', reply: '↩', comment: '💭', recommendation: '👍', review: '★', alert: '⚠' };

export function Bell() {
  const s = useSession();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ unread: number; items: Notification[] } | null>(null);
  const load = () => get.notifications().then(setData, () => {});
  useEffect(() => {
    if (!s.me.account) { setData(null); return; }
    load();
    // Check every minute while the tab is in view; a tab in the background doesn't check (each check wakes the
    // server's database), and catches up as soon as it's looked at again.
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), 60000);
    const seen = () => document.visibilityState === 'visible' && load();
    addEventListener('hashchange', load);
    document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(timer); removeEventListener('hashchange', load); document.removeEventListener('visibilitychange', seen); };
  }, [s.me.account?.id]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [open]);
  const unread = data?.unread ?? 0;
  const follow = async (n: Notification) => {
    setOpen(false);
    if (!n.read) { await act.readNotifications([n.id]).catch(() => {}); load(); }
    const [path, q] = n.link.split('?');
    go(path!, q ? Object.fromEntries(new URLSearchParams(q)) : undefined);
  };
  return (
    <div class="menu-wrap">
      <button class="bell" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={unread ? t('Notifications, {n} new', { n: unread }) : t('Notifications')}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>
        {unread > 0 && <span class="bell-n">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <>
          <div class="notes-back" onClick={() => setOpen(false)} />
          <div class="menu notes" role="dialog" aria-label={t('Notifications')}>
            <div class="notes-head">
              <b>{t('Notifications')}</b>
              {unread > 0 && <button class="link sm" onClick={async () => { await act.readNotifications(); load(); }}>{t('Mark all read')}</button>}
            </div>
            {!data && <p class="muted sm pad">{t('Loading')}</p>}
            {data?.items.length === 0 && <p class="muted sm pad">{t('Nothing yet. Booking requests, replies and comments show up here.')}</p>}
            {data?.items.slice(0, 20).map((n) => (
              <button class={`note-item ${n.read ? '' : 'new'}`} onClick={() => follow(n)}>
                <span class="note-ic" aria-hidden>{ICON[n.kind]}</span>
                <span><span class="note-text">{n.text}</span><span class="muted sm">{ago(n.at)}</span></span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
