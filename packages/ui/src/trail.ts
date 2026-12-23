// i18n: done
// What the tester did just before a feedback note: pages, presses, choices, server calls, errors. Kept in memory in
// this tab only, never what anyone typed. Sent only with a note they choose to send (docs/feedback.md).
import type { FeedbackCall, FeedbackError, FeedbackStep, FeedbackWhere } from '@tt/contract/core';
import { t, tc } from './i18n.tsx';

const MAX = 40;
// Kept in this tab's session storage too, so a reload doesn't lose what came before.
const KEY = 'tt.trail';
type Saved = { steps: (Omit<FeedbackStep, 'at'> & { t: number })[]; calls: (Omit<FeedbackCall, 'at'> & { t: number })[]; errors: (Omit<FeedbackError, 'at'> & { t: number })[]; start: number };
const saved: Saved = (() => { try { const x = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Saved | null; if (x?.steps) return x; } catch { /* */ } return { steps: [], calls: [], errors: [], start: Date.now() }; })();
const { steps, calls, errors } = saved;
let saveSoon = 0;
const push = <T,>(list: T[], x: T) => {
  list.push(x); if (list.length > MAX) list.shift();
  clearTimeout(saveSoon);
  saveSoon = setTimeout(() => { try { sessionStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* */ } }, 300) as unknown as number;
};
export const visitStart = saved.start;

export function step(kind: FeedbackStep['kind'], text: string) {
  text = text.replace(/\s+/g, ' ').trim().slice(0, 90);
  if (!text) return;
  const last = steps[steps.length - 1];
  if (last && last.kind === kind && last.text === text && Date.now() - last.t < 1500) return;
  push(steps, { kind, text, t: Date.now() });
}
export function call(method: string, path: string, status: number, code: string | null, ms: number) {
  if (path.startsWith('/events') || path.startsWith('/feedback')) return;
  push(calls, { method, path: path.slice(0, 200), status, code, ms: Math.round(ms), t: Date.now() });
}
export function shownError(text: string) { push(errors, { kind: 'shown', text: text.slice(0, 300), t: Date.now() }); }

export function trailNow() {
  const now = Date.now();
  const at = <T extends { t: number }>({ t, ...x }: T) => ({ ...x, at: now - t });
  return { steps: steps.map(at) as FeedbackStep[], calls: calls.map(at) as FeedbackCall[], errors: errors.map(at) as FeedbackError[] };
}

// ---------- where the tester is (each screen describes itself) ----------
type Where = Omit<FeedbackWhere, 'route'>;
let where: Where | null = null;
let whereRoute = '';
let screenSince = Date.now();
export function setWhere(w: Where) {
  where = w; whereRoute = location.hash;
  // The page step was written before the screen loaded; give it the screen's own words.
  const last = steps[steps.length - 1];
  if (last?.kind === 'page' && pageHash === location.hash) last.text = w.label.slice(0, 90);
}
let pageHash = '';
export function currentWhere(): FeedbackWhere {
  const route = location.hash.replace(/^#/, '') || '/';
  if (where && whereRoute === location.hash) return { ...where, route };
  // A screen that hasn't described itself: name it from the address.
  const [p = ''] = route.split('?');
  const parts = p.split('/').filter(Boolean);
  const screen = parts[0] ?? 'home';
  return { screen, label: SCREEN_NAMES[screen] ?? t('Page {path}', { path: p }), route, ids: parts[1] ? { id: decodeURIComponent(parts[1]) } : {}, state: {} };
}
export const onScreenMs = () => Date.now() - screenSince;
const SCREEN_NAMES: Record<string, string> = {
  home: t('Home'), search: tc('screen', 'Search'), p: t('Profile'), book: t('Booking form'), bookings: t('Bookings'), inbox: t('Messages'), gigs: t('Gig calls'),
  join: t('Join'), signin: t('Sign in'), me: t('Your profiles'), plans: t('Plans'), edit: t('Profile editor'), lists: t('Shortlists'),
  results: t('Team: results'), reports: t('Team: reports'), categories: t('Team: categories'), verify: t('Team: verification'),
  money: t('Team: money'), payments: t('Payments'), feedback: t('Team: feedback'),
};

// ---------- listening (once per tab) ----------
const labelOf = (el: Element): string => {
  const own = el.getAttribute('aria-label') || (el as HTMLElement).title || '';
  const text = (el as HTMLElement).innerText ?? el.textContent ?? '';
  return (own || text).replace(/\s+/g, ' ').trim().slice(0, 80);
};
let started = false;
export function startTrail() {
  if (started || typeof window === 'undefined') return;
  started = true;
  pageHash = location.hash; step('page', currentWhere().label);
  addEventListener('hashchange', () => { screenSince = Date.now(); where = null; pageHash = location.hash; step('page', currentWhere().label); });
  document.addEventListener('click', (e) => {
    const el = (e.target as Element | null)?.closest?.('button, a, [role="button"], [role="tab"], summary, label');
    if (!el || el.closest('[data-feedback-ui]')) return;
    step('press', labelOf(el));
  }, true);
  document.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (!el || el.closest('[data-feedback-ui]')) return;
    // Choices only (what was picked from what the app offered), never typed text.
    const name = el.labels?.[0] ? labelOf(el.labels[0]) : el.name || el.id;
    if (el instanceof HTMLSelectElement) step('choose', `${name}: ${el.selectedOptions[0]?.text ?? ''}`);
    else if (el.type === 'checkbox' || el.type === 'radio') step('choose', `${name}: ${el.checked ? 'on' : 'off'}`);
  }, true);
  document.addEventListener('submit', (e) => {
    const f = e.target as HTMLFormElement;
    if (f.closest('[data-feedback-ui]')) return;
    const names = [...new Set([...f.elements].map((x) => (x as HTMLInputElement).name).filter(Boolean))];
    const btn = f.querySelector('button[type="submit"], button:not([type])');
    step('send', `${btn ? labelOf(btn) : 'form'}${names.length ? ` (${names.join(', ')})` : ''}`);
  }, true);
  addEventListener('error', (e) => push(errors, { kind: 'page', text: String(e.message || 'error'), t: Date.now() }));
  addEventListener('unhandledrejection', (e) => push(errors, { kind: 'page', text: String((e.reason as Error)?.message ?? e.reason), t: Date.now() }));
}
