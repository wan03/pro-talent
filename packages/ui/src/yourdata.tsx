// Your data: change your email, download everything we keep, delete your account.
import { useState } from 'preact/hooks';
import { act, get, say } from './api.ts';
import { CodeStep } from './signin.tsx';
import { go, useSession } from './app.tsx';

export function ChangeEmail({ current, done }: { current: string | null; done: () => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState('');
  if (!open) return (
    <p class="sm">{changed && <span role="status">Your email is now {changed}. </span>}
      <button type="button" class="link" onClick={() => { setOpen(true); setChanged(''); }}>{current ? 'Change email' : 'Add an email'}</button></p>
  );
  if (sentTo) return (
    <CodeStep email={sentTo} resend={() => act.changeEmail(sentTo)} back={() => setSentTo('')}
      use={async (code) => { const r = await act.verifyEmailChange(sentTo, code); setChanged(r.email); setOpen(false); setSentTo(''); setEmail(''); done(); }} />
  );
  return (
    <form class="change-email" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErr('');
      try { await act.changeEmail(email); setSentTo(email.trim().toLowerCase()); } catch (x) { setErr(say(x)); }
      setBusy(false);
    }}>
      <label class="field"><span>New email</span>
        <input class="input" type="email" autocomplete="email" required value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
      <p class="muted sm">We send a code there. Your email changes once you enter it, and we let your old address know.</p>
      {err && <p class="problem" role="alert">{err}</p>}
      <div class="row-btns">
        <button class="btn sm" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
        <button type="button" class="btn ghost sm" onClick={() => { setOpen(false); setErr(''); }}>Cancel</button>
      </div>
    </form>
  );
}

export function YourData() {
  const s = useSession();
  const [check, setCheck] = useState<{ blockers: string[]; profiles: string[]; unpaidRequestsToCancel: number } | null>(null);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section class="your-data">
      <h2>Your data</h2>
      <p class="muted sm">A copy of everything we keep about your account: profiles, bookings, messages, reviews, payments.</p>
      <p><a class="btn ghost sm" href="/api/me/export" download>Download my data</a></p>
      {!check ? (
        <p><button type="button" class="btn danger-ghost sm" onClick={async () => {
          setErr('');
          try { setCheck(await get.deleteCheck()); } catch (x) { setErr(say(x)); }
        }}>Delete my account…</button></p>
      ) : (
        <div class="delete-box" role="group" aria-labelledby="del-h">
          <h3 id="del-h">Delete your account</h3>
          {check.blockers.length ? (
            <>
              <p>Not yet:</p>
              <ul>{check.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
              <button type="button" class="btn ghost sm" onClick={() => setCheck(null)}>OK</button>
            </>
          ) : (
            <form onSubmit={async (e) => {
              e.preventDefault(); if (typed !== 'DELETE') return;
              setBusy(true); setErr('');
              try { await act.deleteAccount(); await s.refresh(); go('/'); } catch (x) { setErr(say(x)); setBusy(false); }
            }}>
              <p>This can't be undone. Download your data first if you want a copy.</p>
              <ul class="sm">
                <li>Your name, email, photos, shortlists and notifications are removed{check.profiles.length ? <>, and {check.profiles.length === 1 ? 'your profile' : 'your profiles'} ({check.profiles.join(', ')}) {check.profiles.length === 1 ? 'is' : 'are'} taken down</> : null}.</li>
                {check.unpaidRequestsToCancel > 0 && <li>{check.unpaidRequestsToCancel} unpaid {check.unpaidRequestsToCancel === 1 ? 'request is' : 'requests are'} cancelled, and the other person is told.</li>}
                <li>Reviews, recommendations and posts you wrote stay, without your name.</li>
                <li>Booking and payment records stay as long as the law requires (tax), without your name.</li>
              </ul>
              <label class="field"><span>Type DELETE to confirm</span>
                <input class="input" autocomplete="off" autocapitalize="characters" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></label>
              {err && <p class="problem" role="alert">{err}</p>}
              <div class="row-btns">
                <button class="btn danger sm" disabled={busy || typed !== 'DELETE'}>{busy ? 'Deleting…' : 'Delete my account'}</button>
                <button type="button" class="btn ghost sm" onClick={() => { setCheck(null); setTyped(''); }}>Keep my account</button>
              </div>
            </form>
          )}
        </div>
      )}
      {err && !check && <p class="problem" role="alert">{err}</p>}
    </section>
  );
}
