// Sign in and join with a code sent by email. One step shared by both: type the code, or ask for a new one.
// i18n: done
import { t } from './i18n.tsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { act, get, say } from './api.ts';
import { go, href, useRoute, useSession } from './app.tsx';
import { Loading, useLoad } from './parts.tsx';

/** The code step. `use` signs in with the code and throws (an API error) when it's refused. */
export function CodeStep({ email, use, back, resend: again }: { email: string; use: (code: string) => Promise<void>; back: () => void; resend?: () => Promise<unknown> }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(60);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => { if (wait <= 0) return; const timer = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(timer); }, [wait]);
  const submit = async (e?: Event) => {
    e?.preventDefault(); if (code.length !== 6 || busy) return;
    setBusy(true); setErr('');
    try { await use(code); } catch (x) { setErr(say(x)); setCode(''); setBusy(false); box.current?.focus(); }
  };
  const resend = async () => {
    setErr(''); setNote('');
    try { await (again ? again() : act.requestCode(email)); setNote(t('A new code is on its way. Only the newest code works.')); setWait(60); } catch (x) { setErr(say(x)); }
  };
  return (
    <form class="code-step" onSubmit={submit}>
      <p>{t('We sent a 6-digit code to')} <strong>{email}</strong>. {t('It works for 10 minutes.')}</p>
      <label class="field"><span>{t('Code')}</span>
        <input ref={box} class="input code-input" inputMode="numeric" autocomplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code}
          onInput={(e) => { const v = e.currentTarget.value.replace(/\D/g, '').slice(0, 6); setCode(v); }} aria-describedby="code-help" />
      </label>
      <p id="code-help" class="muted sm">{t("Check spam if it isn't there in a minute.")}</p>
      {err && <p class="problem" role="alert">{err}</p>}
      {note && <p class="muted sm" role="status">{note}</p>}
      <button class="btn wide" disabled={busy || code.length !== 6}>{busy ? t('Checking…') : t('Continue')}</button>
      <div class="code-links">
        <button type="button" class="link" disabled={wait > 0} onClick={resend}>{wait > 0 ? t('Send a new code ({n}s)', { n: wait }) : t('Send a new code')}</button>
        <button type="button" class="link" onClick={back}>{t('Use a different email')}</button>
      </div>
    </form>
  );
}

export function SignInScreen() {
  const s = useSession();
  const { query } = useRoute();
  const next = query.get('next');
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  if (s.me.account) return <div class="narrow"><h1>{t("You're signed in")}</h1><p>{t('As {name}.', { name: s.me.account.displayName })}</p><a class="btn" href="#/me">{t('Your profiles')}</a></div>;

  const send = async (e: Event) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await act.requestCode(email.trim()); setSentTo(email.trim().toLowerCase()); } catch (x) { setErr(say(x)); }
    setBusy(false);
  };
  const use = async (code: string) => {
    try { await act.verifyCode(sentTo!, code); }
    catch (x) { if ((x as { code?: string }).code === 'needs_signup') { setUnknown(true); return; } throw x; }
    await s.refresh(); go(next ?? '/');
  };

  return (
    <div class="narrow">
      <h1>{t('Sign in')}</h1>
      {unknown ? (
        <div class="card">
          <p>{t('No account uses')} <strong>{sentTo}</strong> {t('yet.')}</p>
          <a class="btn" href={href('/join', { email: sentTo ?? undefined, next: next ?? undefined })}>{t('Join with this email')}</a>
          <p><button type="button" class="link" onClick={() => { setUnknown(false); setSentTo(null); }}>{t('Use a different email')}</button></p>
        </div>
      ) : sentTo ? (
        <CodeStep email={sentTo} use={use} back={() => setSentTo(null)} />
      ) : (
        <form onSubmit={send}>
          <p class="muted">{t('No password: we email you a code.')}</p>
          <label class="field"><span>{t('Email')}</span><input class="input" type="email" required autocomplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
          {err && <p class="problem" role="alert">{err}</p>}
          <button class="btn wide" disabled={busy}>{busy ? t('Sending…') : t('Email me a code')}</button>
        </form>
      )}
      <p class="muted sm">{t('New here?')} <a href={href('/join', { next: next ?? undefined })}>{t('Join')}</a></p>
      {s.me.demo !== false && <DemoPeople next={next} />}
    </div>
  );
}

const DEMO = 'Demo: '; // i18n-ok: the prefix demo accounts' names carry in the data
/** While the site still runs on made-up people: be one of them without a code. Goes when the demo data goes. */
function DemoPeople({ next }: { next: string | null }) {
  const s = useSession();
  const list = useLoad(get.demoAccounts, []);
  return (
    <details class="demo-people">
      <summary>{t('Prototype: try it as a made-up person')}</summary>
      {list.loading && <Loading />}
      <div class="persona-group">
        {list.data?.filter((a) => a.displayName.startsWith('Demo:')).map((a) => (
          <button class="persona" onClick={async () => { await act.login(a.id); await s.refresh(); go(next ?? '/'); }}>{a.displayName.replace(DEMO, '')}</button>
        ))}
      </div>
    </details>
  );
}
