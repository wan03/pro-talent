import { useState } from 'preact/hooks';
// Team → Health: how much of Cloudflare's free daily allowance the app has used today, with warnings before a
// limit (the live API stopped on 2026-12-22 when the day's database reads ran out, and nobody knew until someone opened the site).
import { useSession } from './app.tsx';
import { get, say, type Health } from './api.ts';
import { NotTeam, TeamTabs } from './admin.tsx';
import { useLoad } from './parts.tsx';

const LABEL = { requests: 'Requests to the server', rowsRead: 'Database rows read', rowsWritten: 'Database rows written' } as const;
type K = keyof typeof LABEL;
const n = (x: number) => x.toLocaleString('en-US');

export function HealthScreen() {
  const s = useSession();
  const r = useLoad(() => get.health(), [s.me.account?.id]);
  if (!s.me.account?.isAdmin) return <NotTeam />;
  const h = r.data;
  const worst = h ? Math.max(...(Object.keys(LABEL) as K[]).map((k) => h.today.percent[k])) : 0;
  const back = h ? new Date(h.resetsAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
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
      <Outbox />
    </div>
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
                <tbody>{r.data.map((e) => <tr><td>{new Date(e.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td>{e.to}</td><td>{e.subject}</td></tr>)}</tbody>
              </table>
            </div>
          ) : <p class="muted sm">{r.loading ? 'Loading…' : 'No emails yet.'}</p>)}
        </>
      )}
    </section>
  );
}
