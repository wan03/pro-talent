// Sign-in and sign-up with a code sent by email. No passwords. A code is six digits, works for 10 minutes and
// allows 5 tries; only its hash is kept. A session is a random 256-bit token in an HttpOnly cookie, kept hashed,
// for 30 days. Asking for a code never says whether an account exists.
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { CodeRequestSchema, CodeVerifySchema, EmailChangeSchema, EmailChangeVerifySchema, EmailOffSchema, EmailPrefsSchema, LangPrefSchema, appLangOf } from '@tt/contract';
import { accountByEmail, nextId, setEmail, type Account } from '../store.ts';
import { type App, type Ctx, type Env, randomToken, sameText, sha256Hex } from '../context.ts';
import { DAILY_LIMIT, MailError, WARN_AT, emailChangeCodeMail, mailerFor, simpleMail, signInCodeMail, type Mail } from '../mail.ts';
import { reqLang, tr } from '../i18n.ts';

export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
export const SESSION_DAYS = 30;
/** One new code a minute, and at most this many an hour, per email. */
export const RESEND_SECONDS = 60;
export const CODES_PER_HOUR = 5;
/** Codes one network address may ask for, per hour and per day (a household or office shares one). */
export const CODES_PER_IP: [number, number] = [20, 50];

/** A uniformly random six-digit code. */
export function newCode(): string {
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < 4_294_000_000) return String(buf[0]! % 1_000_000).padStart(6, '0'); // drop the uneven tail
  }
}
const codeHash = (email: string, code: string) => sha256Hex(`${email}:${code}`);

export function register(app: App, ctx: Ctx) {
  const { s, tables, body, viewerAccount, viewerPoint, createProfile, nearestCity, topicWords, mailTo, siteUrl } = ctx;
  const byEmail = (email: string) => accountByEmail(s, email);
  const teamEmails = (env: Env | undefined) => new Set((env?.TEAM_EMAILS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));

  const startSession = async (c: Context<{ Bindings: Env }>, a: Account) => {
    const old = getCookie(c, 'tt_s');
    if (old) await tables.sessions.remove(await sha256Hex(old));
    const token = randomToken();
    await tables.sessions.create(await sha256Hex(token), a.id, new Date(Date.now() + SESSION_DAYS * 864e5).toISOString());
    if (__TT_DEMO__) setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 }); // a leftover demo person
    setCookie(c, 'tt_s', token, { path: '/', sameSite: 'Lax', httpOnly: true, secure: true, maxAge: SESSION_DAYS * 86400 });
  };

  /** Send a fresh code for `key` (an email, or an email change) to `to`, with the resend limits. */
  const sendCode = async (c: Context<{ Bindings: Env }>, key: string, mail: (code: string) => Mail): Promise<Response | null> => {
    const now = Date.now();
    const prev = await tables.codes.get(key);
    if (prev && now - Date.parse(prev.sentAt) < RESEND_SECONDS * 1000) {
      return c.json({ error: 'too_soon', message: tr(reqLang(c), 'A code was just sent. Wait a minute before asking for another.'), retryAfterSeconds: RESEND_SECONDS - Math.floor((now - Date.parse(prev.sentAt)) / 1000) }, 429);
    }
    const inWindow = prev && now - Date.parse(prev.windowStart) < 3600e3;
    const sentCount = inWindow ? prev.sentCount + 1 : 1;
    if (sentCount > CODES_PER_HOUR) return c.json({ error: 'too_many', message: tr(reqLang(c), 'Too many codes for this email. Try again in an hour.') }, 429);
    // Per network too: otherwise many addresses from one place could use up the day's emails for everyone.
    const limited = await ctx.ipLimited(c, 'code', CODES_PER_IP); if (limited) return limited;
    const code = newCode();
    await tables.codes.put({
      email: key, codeHash: await codeHash(key, code), expiresAt: new Date(now + CODE_MINUTES * 60e3).toISOString(), tries: 0,
      sentAt: new Date(now).toISOString(), sentCount, windowStart: inWindow ? prev.windowStart : new Date(now).toISOString(),
    });
    try { await mailerFor(c.env, tables).send(mail(code)); }
    catch (e) {
      // Nothing went out: put back what was there, so the person isn't made to wait for a code they never got.
      if (prev) await tables.codes.put(prev); else await tables.codes.remove(key);
      if (!(e instanceof MailError)) throw e;
      console.error('code email failed:', e.message);
      return c.json({ error: 'mail_failed', message: tr(reqLang(c), "We couldn't send the email just now. Try again in a minute.") }, 503);
    }
    return null;
  };
  /** Check a code for `key`: null when right (and used up), else the answer to send. */
  const checkCode = async (c: Context<{ Bindings: Env }>, key: string, code: string): Promise<Response | null> => {
    const row = await tables.codes.get(key);
    const l = reqLang(c);
    const wrong = { error: 'wrong_code', message: tr(l, "That code isn't right, or it has expired. Check the newest email, or ask for a new code.") };
    if (!row || row.tries >= CODE_TRIES || Date.parse(row.expiresAt) <= Date.now()) return c.json(wrong, 400);
    if (!sameText(await codeHash(key, code), row.codeHash)) {
      await tables.codes.put({ ...row, tries: row.tries + 1 });
      return c.json(row.tries + 1 >= CODE_TRIES ? { error: 'code_locked', message: tr(l, 'Too many wrong tries. Ask for a new code.') } : wrong, 400);
    }
    return null;
  };

  app.post('/api/auth/code', async (c) => {
    const b = await body(c, CodeRequestSchema); if (b instanceof Response) return b;
    // In the account's language; an email with no account yet gets the language the app is in.
    const known = byEmail(b.email);
    const lang = known ? known.lang ?? 'en' : reqLang(c);
    const refused = await sendCode(c, b.email, (code) => signInCodeMail(b.email, code, 'TampaTalent', CODE_MINUTES, lang));
    if (refused) return refused;
    // The same answer whether or not an account exists.
    return c.json({ sent: true, minutes: CODE_MINUTES });
  });

  app.post('/api/auth/verify', async (c) => {
    const b = await body(c, CodeVerifySchema); if (b instanceof Response) return b;
    const bad = await checkCode(c, b.email, b.code); if (bad) return bad;
    let a = byEmail(b.email);
    if (a?.pausedAt) return c.json({ error: 'account_paused', message: tr(reqLang(c), 'This account is paused while the team checks it. Write to support and we will help you get back in.') }, 403);
    let profile: unknown = null;
    const created = !a;
    if (!a) {
      // New here: sign-up needs a name and the 18+ confirmation. Keep the code so they can finish.
      if (!b.signup) return c.json({ error: 'needs_signup', message: tr(reqLang(c), 'No account uses this email yet. Tell us your name to join.') }, 409);
      const v = viewerPoint(c).point;
      a = { id: nextId(s, 'acc'), displayName: b.signup.displayName, homePoint: v, homeCityId: nearestCity(v).id, isAdmin: false, plans: new Set(), seed: false };
      if (appLangOf(c.req.header('x-lang')) !== 'en') a.lang = appLangOf(c.req.header('x-lang'));
      setEmail(s, a, b.email);
      s.accounts.set(a.id, a);
      if (b.signup.offer) {
        const made = createProfile(c, a, b.signup.offer);
        if ('error' in made) { s.accounts.delete(a.id); return c.json({ error: made.error }, 404); }
        profile = made.profile;
      }
    }
    await tables.codes.remove(b.email); // a code works once
    if (teamEmails(c.env).has(b.email)) a.isAdmin = true;
    await startSession(c, a);
    return c.json({ id: a.id, displayName: a.displayName, created, profile });
  });

  app.post('/api/auth/signout', async (c) => {
    const token = getCookie(c, 'tt_s');
    if (token) await tables.sessions.remove(await sha256Hex(token));
    setCookie(c, 'tt_s', '', { path: '/', maxAge: 0 });
    if (__TT_DEMO__) setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 }); // a leftover demo person
    return c.json({ ok: true });
  });

  app.post('/api/auth/signout-everywhere', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const ended = await tables.sessions.removeAllFor(a.id);
    setCookie(c, 'tt_s', '', { path: '/', maxAge: 0 });
    if (__TT_DEMO__) setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 }); // a leftover demo person
    return c.json({ ok: true, ended });
  });

  // ---------- changing your email ----------
  // The code goes to the new address; whether it's taken is only said once the code proves the inbox is theirs.
  const changeKey = (accountId: string, email: string) => `change:${accountId}:${email}`;
  app.post('/api/me/email/change', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, EmailChangeSchema); if (b instanceof Response) return b;
    if (a.email === b.email) return c.json({ error: 'same_email', message: tr(reqLang(c), 'That is already your email.') }, 400);
    const refused = await sendCode(c, changeKey(a.id, b.email), (code) => emailChangeCodeMail(b.email, code, 'TampaTalent', CODE_MINUTES, a.lang ?? 'en'));
    return refused ?? c.json({ sent: true, minutes: CODE_MINUTES });
  });
  app.post('/api/me/email/verify', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, EmailChangeVerifySchema); if (b instanceof Response) return b;
    const key = changeKey(a.id, b.email);
    const bad = await checkCode(c, key, b.code); if (bad) return bad;
    await tables.codes.remove(key);
    if (byEmail(b.email)) return c.json({ error: 'email_taken', message: tr(reqLang(c), 'Another account uses that email. Sign in to that one, or delete it first.') }, 409);
    // Tell the old address, so a stolen session can't quietly take the account over.
    mailTo(a.id, (to, l) => simpleMail(to, 'notice', tr(l, 'Your TampaTalent email was changed'), [
      tr(l, 'Your account now uses {email}. Sign-in codes and booking emails go there from now on.', { email: b.email }),
      tr(l, "If you didn't do this, reply to this email straight away."),
    ], { label: tr(l, 'Open TampaTalent'), url: siteUrl('/me') }, undefined, l));
    setEmail(s, a, b.email);
    return c.json({ email: a.email });
  });

  // ---------- which emails you get ----------
  const prefsOf = (a: { email?: string; emailOff?: string[] }) => ({ email: a.email ?? null, messages: !a.emailOff?.includes('messages'), activity: !a.emailOff?.includes('activity') });
  app.get('/api/me/email', (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    return c.json(prefsOf(a));
  });
  app.put('/api/me/email', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, EmailPrefsSchema); if (b instanceof Response) return b;
    a.emailOff = [...(b.messages ? [] : ['messages' as const]), ...(b.activity ? [] : ['activity' as const])];
    return c.json(prefsOf(a));
  });
  // ---------- the language they use the app in ----------
  app.put('/api/me/lang', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const b = await body(c, LangPrefSchema); if (b instanceof Response) return b;
    if (b.lang === 'en') delete a.lang; else a.lang = b.lang;
    return c.json({ lang: a.lang ?? 'en' });
  });
  // From the link in an email: no sign-in, the account's own random token instead.
  app.post('/api/email/off', async (c) => {
    const b = await body(c, EmailOffSchema); if (b instanceof Response) return b;
    const a = s.accounts.get(b.a);
    if (!a?.unsubToken || !sameText(a.unsubToken, b.t)) return c.json({ error: 'bad_link', message: tr(reqLang(c), "That link doesn't work any more. Sign in to change your emails.") }, 400);
    a.emailOff = [...new Set([...(a.emailOff ?? []), b.topic])];
    return c.json({ ok: true, what: topicWords(reqLang(c), b.topic) });
  });

  // The team reads the outbox while no email service is connected (dev and staging only: production refuses it).
  if (__TT_DEMO__ && ctx.demo) app.get('/api/admin/outbox', async (c) => c.json(await tables.outbox.recent(50)));
  // Team → Health: which way email goes and how much of each free daily limit is used.
  app.get('/api/admin/mail', async (c) => {
    const today = new Date().toISOString().slice(0, 10);
    const sent = await tables.mailCounts.forDay(today);
    const live = c.env?.MAIL_PROVIDER === 'live';
    const services = Object.entries(DAILY_LIMIT)
      .filter(([name]) => !live || (name === 'resend' ? c.env?.RESEND_API_KEY : c.env?.BREVO_API_KEY))
      .map(([name, limit]) => ({ name, sent: sent[name] ?? 0, limit, warn: (sent[name] ?? 0) >= limit * WARN_AT }));
    return c.json({ mode: live ? 'live' : 'outbox', day: today, services: live ? services : [] });
  });
}
