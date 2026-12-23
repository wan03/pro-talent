// A month calendar for availability: busy days crossed out, booked days marked, a chosen day highlighted.
// Used read-only on profiles, to pick a date when booking, and to mark busy days in the profile editor.
// i18n: done
import { LOCALE, t } from './i18n.tsx';
import { useState } from 'preact/hooks';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const todayIso = () => new Date().toISOString().slice(0, 10);
/** S M T W T F S, or D L M M J V S: 2023-01-01 was a Sunday. */
const WEEK = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2023, 0, 1 + i, 12)).toLocaleDateString(LOCALE, { weekday: 'narrow', timeZone: 'UTC' }));

export function Calendar({ busy, booked, selected, onPick, months = 1, min = todayIso(), label }: {
  busy: Set<string>; booked?: Set<string>; selected?: string | Set<string>; onPick?: (day: string) => void;
  months?: number; min?: string; label?: string;
}) {
  const start = selected && typeof selected === 'string' && selected >= min ? selected : min;
  const [first, setFirst] = useState(() => { const d = new Date(`${start.slice(0, 7)}-01T12:00:00Z`); return d; });
  const shown = Array.from({ length: months }, (_, k) => new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + k, 1, 12)));
  const move = (n: number) => setFirst(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + n, 1, 12)));
  const canBack = iso(first).slice(0, 7) > min.slice(0, 7);
  const isSel = (d: string) => (typeof selected === 'string' ? selected === d : !!selected?.has(d));
  return (
    <div class="cal" aria-label={label ?? t('Availability')}>
      <div class="cal-nav">
        <button type="button" class="link" onClick={() => move(-months)} disabled={!canBack} aria-label={t('Earlier')}>‹</button>
        <span />
        <button type="button" class="link" onClick={() => move(months)} aria-label={t('Later')}>›</button>
      </div>
      <div class="cal-months">
        {shown.map((m) => {
          const y = m.getUTCFullYear(); const mo = m.getUTCMonth();
          const days = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
          const lead = new Date(Date.UTC(y, mo, 1)).getUTCDay();
          return (
            <div class="cal-month">
              <b class="cal-title">{m.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' })}</b>
              <div class="cal-grid">
                {WEEK.map((w) => <span class="cal-wd">{w}</span>)}
                {Array.from({ length: lead }, () => <span />)}
                {Array.from({ length: days }, (_, i) => {
                  const d = iso(new Date(Date.UTC(y, mo, i + 1, 12)));
                  const past = d < min;
                  const isBooked = !!booked?.has(d);
                  const isBusy = busy.has(d) || isBooked;
                  const cls = ['cal-day', past ? 'past' : '', isBusy ? 'busy' : '', isBooked ? 'booked' : '', isSel(d) ? 'sel' : '', d === todayIso() ? 'today' : ''].join(' ');
                  const title = isBooked ? t('Booked') : isBusy ? t('Not available') : t('Free');
                  return onPick && !past
                    ? <button type="button" class={cls} title={title} aria-pressed={isSel(d)} aria-label={`${d}, ${title}`} onClick={() => onPick(d)}>{i + 1}</button>
                    : <span class={cls} title={title}>{i + 1}</span>;
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div class="cal-key muted sm"><span><i class="k free" /> {t('Free')}</span><span><i class="k busy" /> {t('Not available')}</span>{booked && <span><i class="k booked" /> {t('Booked here')}</span>}</div>
    </div>
  );
}
