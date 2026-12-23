// Your data: change your email, download everything we keep, delete your account.
// i18n: done
import { t, tn } from './i18n.tsx';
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
    <p class="sm">{changed && <span role="status">{t('Your email is now {email}.', { email: changed })} </span>}
      <button type="button" class="link" onClick={() => { setOpen(true); setChanged(''); }}>{current ? t('Change email') : t('Add an email')}</button></p>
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
      <label class="field"><span>{t('New email')}</span>
        <input class="input" type="email" autocomplete="email" required value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
      <p class="muted sm">{t('We send a code there. Your email changes once you enter it, and we let your old address know.')}</p>
      {err && <p class="problem" role="alert">{err}</p>}
      <div class="row-btns">
        <button class="btn sm" disabled={busy}>{busy ? t('Sending…') : t('Send code')}</button>
        <button type="button" class="btn ghost sm" onClick={() => { setOpen(false); setErr(''); }}>{t('Cancel')}</button>
      </div>
    </form>
  );
}

export function YourData() {
  const s = useSession();
  /** The word to type to confirm, in the page's language. */
  const word = t('DELETE');
  const [check, setCheck] = useState<{ blockers: string[]; profiles: string[]; unpaidRequestsToCancel: number } | null>(null);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section class="your-data">
      <h2>{t('Your data')}</h2>
      <p class="muted sm">{t('A copy of everything we keep about your account: profiles, bookings, messages, reviews, payments.')}</p>
      <p><a class="btn ghost sm" href="/api/me/export" download>{t('Download my data')}</a></p>
      {!check ? (
        <p><button type="button" class="btn danger-ghost sm" onClick={async () => {
          setErr('');
          try { setCheck(await get.deleteCheck()); } catch (x) { setErr(say(x)); }
        }}>{t('Delete my account…')}</button></p>
      ) : (
        <div class="delete-box" role="group" aria-labelledby="del-h">
          <h3 id="del-h">{t('Delete your account')}</h3>
          {check.blockers.length ? (
            <>
              <p>{t('Not yet:')}</p>
              <ul>{check.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
              <button type="button" class="btn ghost sm" onClick={() => setCheck(null)}>{t('Close')}</button>
            </>
          ) : (
            <form onSubmit={async (e) => {
              e.preventDefault(); if (typed !== word) return;
              setBusy(true); setErr('');
              try { await act.deleteAccount(); await s.refresh(); go('/'); } catch (x) { setErr(say(x)); setBusy(false); }
            }}>
              <p>{t("This can't be undone. Download your data first if you want a copy.")}</p>
              <ul class="sm">
                <li>{check.profiles.length
                  ? check.profiles.length === 1
                    ? t('Your name, email, photos, shortlists and notifications are removed, and your profile ({names}) is taken down.', { names: check.profiles.join(', ') })
                    : t('Your name, email, photos, shortlists and notifications are removed, and your profiles ({names}) are taken down.', { names: check.profiles.join(', ') })
                  : t('Your name, email, photos, shortlists and notifications are removed.')}</li>
                {check.unpaidRequestsToCancel > 0 && <li>{tn(check.unpaidRequestsToCancel, '{n} unpaid request is cancelled, and the other person is told.', '{n} unpaid requests are cancelled, and the other person is told.')}</li>}
                <li>{t('Reviews, recommendations and posts you wrote stay, without your name.')}</li>
                <li>{t('Booking and payment records stay as long as the law requires (tax), without your name.')}</li>
              </ul>
              <label class="field"><span>{t('Type {word} to confirm', { word })}</span>
                <input class="input" autocomplete="off" autocapitalize="characters" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} /></label>
              {err && <p class="problem" role="alert">{err}</p>}
              <div class="row-btns">
                <button class="btn danger sm" disabled={busy || typed !== word}>{busy ? t('Deleting…') : t('Delete my account')}</button>
                <button type="button" class="btn ghost sm" onClick={() => { setCheck(null); setTyped(''); }}>{t('Keep my account')}</button>
              </div>
            </form>
          )}
        </div>
      )}
      {err && !check && <p class="problem" role="alert">{err}</p>}
    </section>
  );
}
