import { LOCALE } from './i18n.tsx';
import { useState } from 'preact/hooks';
// Team → Health: how much of Cloudflare's free daily allowance the app has used today, with warnings before a
// limit (the live API stopped on 2026-12-22 when the day's database reads ran out, and nobody knew until someone opened the site).
import { useSession } from './app.tsx';
import { act, get, say, type Health } from './api.ts';
import { NotTeam, TeamTabs } from './admin.tsx';
import { Modal, useLoad } from './parts.tsx';

const LABEL = { requests: 'Requests to the server', rowsRead: 'Database rows read', rowsWritten: 'Database rows written' } as const;
type K = keyof typeof LABEL;
const n = (x: number) => x.toLocaleString(LOCALE);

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
      <div class="results-head"><h1>Health</h1><button class="btn ghost sm" onClick={() => r.reload()}>Refresh</button></div>
      {r.error ? <p class="problem">{say(r.error)}</p> : null}
      
      {h && <>
        <p class="muted sm">Today's use of Cloudflare's free daily allowance. It starts over at {back} your time. If any line reaches 100%, the site pauses until then and tells visitors when it's back.</p>
        {worst >= 80 ? <div class="test-money warn" role="alert"><b>Close to a limit:</b> {worst}% used. The $5/month plan would lift it today.</div>
          : worst >= 50 ? <div class="test-money" role="note"><b>Over half used</b> ({worst}%). Worth a look at what's busy.</div> : null}
        <div class="money-totals">
          {(Object.keys(LABEL) as K[]).map((k) => (
            <div>
              <span class="muted sm">{LABEL[k]}</span>
              <b>{h.today.percent[k]}%</b>
              <div class="progress" role="img" aria-label={`${h.today.percent[k]}% of the daily limit`} style="width:100%"><span style={`width:${Math.min(100, h.today.percent[k])}%;${h.today.percent[k] >= 80 ? 'background:var(--bad)' : ''}`} /></div>
              <span class="muted sm">{n(h.today[k])} of {n(h.limits[k])}</span>
            </div>
          ))}
        </div>
        <section><h2>Last 30 days</h2>
          <table class="ledger"><thead><tr><th>Day (UTC)</th><th>Requests</th><th>Starts</th><th>Rows read</th><th>Rows written</th></tr></thead>
            <tbody>{h.days.map((d: Health['days'][number]) => <tr><td>{d.day}</td><td>{n(d.requests)}</td><td>{n(d.starts)}</td><td>{n(d.rowsRead)}</td><td>{n(d.rowsWritten)}</td></tr>)}</tbody></table>
          <p class="muted sm">A start is the server waking up after a quiet minute or two; each reads the saved records back.{h.bytes != null ? ` Database size: ${(h.bytes / 1024 / 1024).toFixed(1)} MB.` : ''} Last save wrote {h.lastSave.written} kinds of record in {h.lastSave.ms} ms.</p>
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
      <h2 id="alerts-title">Alerts</h2>
      <p class="muted sm">Sent to every team account, in the app and by email, at most once a day each: a daily limit at 50%, 80% and used up, the ledger and the payment processor disagreeing (checked nightly), 10 server errors within an hour.</p>
      {r.error ? <p class="problem">{say(r.error)}</p> : !r.data ? null : !r.data.length ? <p>No alerts so far.</p> : (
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
      <h2>Backup points</h2>
      <p class="muted sm">Cloudflare keeps 30 days of the database's history. Before the app changes its tables, it marks the moment here. Restoring puts everything back to that moment: whatever happened since is lost.</p>
      {undo && <div class="test-money" role="status"><b>Restoring.</b> The site restarts in a moment. To undo, restore to: <code>{undo}</code></div>}
      {d && !d.points.length && <p class="muted sm">No points yet: one appears the first time the tables change.</p>}
      {d && d.points.length > 0 && (
        <table class="ledger"><thead><tr><th>When</th><th>Why</th><th><span class="sr-only">Restore</span></th></tr></thead>
          <tbody>{d.points.map((x) => (
            <tr><td>{when(x.at)}</td><td>{x.reason}</td>
              <td>{d.canRestore && <button class="btn ghost sm" onClick={() => { setPick(x.bookmark ? { bookmark: x.bookmark, label: when(x.at) } : { at: x.at, label: when(x.at) }); setTyped(''); setErr(''); }}>Restore to here…</button>}</td></tr>
          ))}</tbody>
        </table>
      )}
      {d && !d.canRestore && <p class="muted sm">Restoring works only on Cloudflare, not on a local server.</p>}
      {pick && (
        <Modal title={`Restore to ${pick.label}?`} onClose={() => setPick(null)}>
          <p>Every booking, message, payment record and account change since {pick.label} will be gone. The site restarts. You get a code to undo it.</p>
          <label class="field"><span>Type RESTORE to go ahead</span><input class="input" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} autoComplete="off" /></label>
          {err && <p class="problem sm" role="alert">{err}</p>}
          <div class="row">
            <button class="btn danger" disabled={busy || typed !== 'RESTORE'} onClick={async () => {
              setBusy(true); setErr('');
              try { const out = await act.restore({ bookmark: pick.bookmark, at: pick.at }); setUndo(out.undo); setPick(null); } catch (x) { setErr(say(x)); } finally { setBusy(false); }
            }}>Restore</button>
            <button class="btn ghost" onClick={() => setPick(null)}>Cancel</button>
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
      <h2>Emails</h2>
      {m?.mode === 'live' ? (
        <ul class="mail-use">{m.services.map((x) => (
          <li>{x.name === 'resend' ? 'Resend' : 'Brevo'}: {x.sent} of {x.limit} today{' '}
            {x.warn ? <span class="badge warn">Near the free limit</span> : null}</li>
        ))}</ul>
      ) : (
        <>
          <p class="muted sm">No email service is connected yet, so emails stay here instead of being sent. Give a tester their code only after checking it's them.{' '}
            <button class="link sm" onClick={() => { setOpen(!open); r.reload(); }}>{open ? 'Hide emails' : 'Show emails'}</button></p>
          {open && (r.data?.length ? (
            <div class="table-wrap" tabIndex={0} role="region" aria-label="Emails">
              <table class="table"><thead><tr><th>When</th><th>To</th><th>Subject</th></tr></thead>
                <tbody>{r.data.map((e) => <tr><td>{new Date(e.at).toLocaleString(LOCALE, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td>{e.to}</td><td>{e.subject}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <p class="muted sm">{r.loading ? 'Loading…' : 'No emails yet.'}</p>)}
        </>
      )}
    </section>
  );
}
