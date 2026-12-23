import { LOCALE, t, tc } from './i18n.tsx';
import { useState } from 'preact/hooks';
// Team → Health: how much of Cloudflare's free daily allowance the app has used today, with warnings before a
// limit (the live API stopped on 2026-12-22 when the day's database reads ran out, and nobody knew until someone opened the site).
// i18n: done
import { useSession } from './app.tsx';
import { act, get, say, type Health } from './api.ts';
import { NotTeam, TeamTabs } from './admin.tsx';
import { Modal, useLoad } from './parts.tsx';

const LABEL = { requests: t('Requests to the server'), rowsRead: t('Database rows read'), rowsWritten: t('Database rows written') } as const;
type K = keyof typeof LABEL;
const n = (x: number) => x.toLocaleString(LOCALE);
const mailName = (name: string) => (name === 'resend' ? 'Resend' : 'Brevo'); // i18n-ok: brand names

export function HealthScreen() {
  const s = useSession();
  const r = useLoad(() => get.health(), [s.me.account?.id]);
  if (!s.me.account?.isAdmin) return <NotTeam />;
  const h = r.data;
  const worst = h ? Math.max(...(Object.keys(LABEL) as K[]).map((k) => h.today.percent[k])) : 0;
  const back = h ? new Date(h.resetsAt).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <div class="results">
      <TeamTabs on="health" />
      <div class="results-head"><h1>{t('Health')}</h1><button class="btn ghost sm" onClick={() => r.reload()}>{t('Refresh')}</button></div>
      {r.error ? <p class="problem">{say(r.error)}</p> : null}
      
      {h && <>
        <p class="muted sm">{t("Today's use of Cloudflare's free daily allowance. It starts over at {time} your time. If any line reaches 100%, the site pauses until then and tells visitors when it's back.", { time: back })}</p>
        {worst >= 80 ? <div class="test-money warn" role="alert"><b>{t('Close to a limit:')}</b> {t('{n}% used. The $5/month plan would lift it today.', { n: worst })}</div>
          : worst >= 50 ? <div class="test-money" role="note"><b>{t('Over half used')}</b> ({worst}%). {t("Worth a look at what's busy.")}</div> : null}
        <div class="money-totals">
          {(Object.keys(LABEL) as K[]).map((k) => (
            <div>
              <span class="muted sm">{LABEL[k]}</span>
              <b>{h.today.percent[k]}%</b>
              <div class="progress" role="img" aria-label={t('{n}% of the daily limit', { n: h.today.percent[k] })} style="width:100%"><span style={`width:${Math.min(100, h.today.percent[k])}%;${h.today.percent[k] >= 80 ? 'background:var(--bad)' : ''}`} /></div>
              <span class="muted sm">{t('{n} of {total}', { n: n(h.today[k]), total: n(h.limits[k]) })}</span>
            </div>
          ))}
        </div>
        <section><h2>{t('Last 30 days')}</h2>
          <div class="table-scroll" tabIndex={0} role="region" aria-label={t('Last 30 days')}><table class="ledger"><thead><tr><th>{t('Day (UTC)')}</th><th>{t('Requests')}</th><th>{tc('usage', 'Starts')}</th><th>{t('Rows read')}</th><th>{t('Rows written')}</th></tr></thead>
            <tbody>{h.days.map((d: Health['days'][number]) => <tr><td>{d.day}</td><td>{n(d.requests)}</td><td>{n(d.starts)}</td><td>{n(d.rowsRead)}</td><td>{n(d.rowsWritten)}</td></tr>)}</tbody></table></div>
          <p class="muted sm">{t('A start is the server waking up after a quiet minute or two; each reads the saved records back.')}{h.bytes != null ? ` ${t('Database size: {mb} MB.', { mb: (h.bytes / 1024 / 1024).toFixed(1) })}` : ''} {t('Last save wrote {n} kinds of record in {ms} ms.', { n: h.lastSave.written, ms: h.lastSave.ms })}</p>
        </section>
      </>}
      <Alerts />
      <Backups />
      <Outbox />
    </div>
  );
}

/** What the team was warned about (each also arrived as a notification and an email): limits, money, errors. */
function Alerts() {
  const r = useLoad(() => get.alerts(), []);
  return (
    <section aria-labelledby="alerts-title">
      <h2 id="alerts-title">{t('Alerts')}</h2>
      <p class="muted sm">{t('Sent to every team account, in the app and by email, at most once a day each: a daily limit at 50%, 80% and used up, the ledger and the payment processor disagreeing (checked nightly), 10 server errors within an hour.')}</p>
      {r.error ? <p class="problem">{say(r.error)}</p> : !r.data ? null : !r.data.length ? <p>{t('No alerts so far.')}</p> : (
        <ul class="alerts">{r.data.map((x) => <li><time datetime={x.at} class="muted sm">{new Date(x.at).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time> {x.text}</li>)}</ul>
      )}
    </section>
  );
}

/** Points the database can be put back to: marked before each start that changes its tables. */
function Backups() {
  const r = useLoad(() => get.backups(), []);
  const [pick, setPick] = useState<{ bookmark?: string; at?: string; label: string } | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [undo, setUndo] = useState('');
  const d = r.data;
  const when = (at: string) => new Date(at).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <section class="backups">
      <h2>{t('Backup points')}</h2>
      <p class="muted sm">{t("Cloudflare keeps 30 days of the database's history. Before the app changes its tables, it marks the moment here. Restoring puts everything back to that moment: whatever happened since is lost.")}</p>
      {undo && <div class="test-money" role="status"><b>{t('Restoring.')}</b> {t('The site restarts in a moment. To undo, restore to:')} <code>{undo}</code></div>}
      {d && !d.points.length && <p class="muted sm">{t('No points yet: one appears the first time the tables change.')}</p>}
      {d && d.points.length > 0 && (
        <table class="ledger"><thead><tr><th>{t('When')}</th><th>{t('Why')}</th><th><span class="sr-only">{t('Restore')}</span></th></tr></thead>
          <tbody>{d.points.map((x) => (
            <tr><td>{when(x.at)}</td><td>{x.reason}</td>
              <td>{d.canRestore && <button class="btn ghost sm" onClick={() => { setPick(x.bookmark ? { bookmark: x.bookmark, label: when(x.at) } : { at: x.at, label: when(x.at) }); setTyped(''); setErr(''); }}>{t('Restore to here…')}</button>}</td></tr>
          ))}</tbody>
        </table>
      )}
      {d && !d.canRestore && <p class="muted sm">{t('Restoring works only on Cloudflare, not on a local server.')}</p>}
      {pick && (
        <Modal title={t('Restore to {when}?', { when: pick.label })} onClose={() => setPick(null)}>
          <p>{t('Every booking, message, payment record and account change since {when} will be gone. The site restarts. You get a code to undo it.', { when: pick.label })}</p>
          <label class="field"><span>{t('Type RESTORE to go ahead')}</span><input class="input" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} autoComplete="off" /></label>
          {err && <p class="problem sm" role="alert">{err}</p>}
          <div class="row">
            <button class="btn danger" disabled={busy || typed !== 'RESTORE'} onClick={async () => {
              setBusy(true); setErr('');
              try { const out = await act.restore({ bookmark: pick.bookmark, at: pick.at }); setUndo(out.undo); setPick(null); } catch (x) { setErr(say(x)); } finally { setBusy(false); }
            }}>{t('Restore')}</button>
            <button class="btn ghost" onClick={() => setPick(null)}>{t('Cancel')}</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** Email: which way it goes, how much of each free daily limit is used, and the outbox while nothing is connected. */
function Outbox() {
  const mode = useLoad(() => get.mail(), []);
  const r = useLoad(() => get.outbox(), []);
  const [open, setOpen] = useState(false);
  const m = mode.data;
  return (
    <section>
      <h2>{t('Emails')}</h2>
      {m?.mode === 'live' ? (
        <ul class="mail-use">{m.services.map((x) => (
          <li>{mailName(x.name)}: {t('{n} of {total} today', { n: x.sent, total: x.limit })}{' '}
            {x.warn ? <span class="badge warn">{t('Near the free limit')}</span> : null}</li>
        ))}</ul>
      ) : (
        <>
          <p class="muted sm">{t("No email service is connected yet, so emails stay here instead of being sent. Give a tester their code only after checking it's them.")}{' '}
            <button class="link sm" onClick={() => { setOpen(!open); r.reload(); }}>{open ? t('Hide emails') : t('Show emails')}</button></p>
          {open && (r.data?.length ? (
            <div class="table-wrap" tabIndex={0} role="region" aria-label={t('Emails')}>
              <table class="table"><thead><tr><th>{t('When')}</th><th>{t('To')}</th><th>{t('Subject')}</th></tr></thead>
                <tbody>{r.data.map((e) => <tr><td>{new Date(e.at).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td>{e.to}</td><td>{e.subject}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <p class="muted sm">{r.loading ? t('Loading…') : t('No emails yet.')}</p>)}
        </>
      )}
    </section>
  );
}
