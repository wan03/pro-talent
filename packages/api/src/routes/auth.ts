// Sign-in and sign-up with a code sent by email. No passwords. A code is six digits, works for 10 minutes and
// allows 5 tries; only its hash is kept. A session is a random 256-bit token in an HttpOnly cookie, kept hashed,
// for 30 days. Asking for a code never says whether an account exists.
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { CodeRequestSchema, CodeVerifySchema } from '@tt/contract';
import { nextId, type Account } from '../store.ts';
import { type App, type Ctx, type Env, randomToken, sameText, sha256Hex } from '../context.ts';
import { mailerFor, signInCodeMail } from '../mail.ts';

export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
export const SESSION_DAYS = 30;
/** One new code a minute, and at most this many an hour, per email. */
export const RESEND_SECONDS = 60;
export const CODES_PER_HOUR = 5;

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
  const { s, tables, body, viewerAccount, viewerPoint, createProfile, nearestCity } = ctx;
  const byEmail = (email: string) => [...s.accounts.values()].find((a) => a.email?.toLowerCase() === email) ?? null;
  const teamEmails = (env: Env | undefined) => new Set((env?.TEAM_EMAILS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));

  const startSession = async (c: Context<{ Bindings: Env }>, a: Account) => {
    const old = getCookie(c, 'tt_s');
    if (old) await tables.sessions.remove(await sha256Hex(old));
    const token = randomToken();
    await tables.sessions.create(await sha256Hex(token), a.id, new Date(Date.now() + SESSION_DAYS * 864e5).toISOString());
    setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 });
    setCookie(c, 'tt_s', token, { path: '/', sameSite: 'Lax', httpOnly: true, secure: true, maxAge: SESSION_DAYS * 86400 });
  };

  app.post('/api/auth/code', async (c) => {
    const b = await body(c, CodeRequestSchema); if (b instanceof Response) return b;
    const now = Date.now();
    const prev = await tables.codes.get(b.email);
    if (prev && now - Date.parse(prev.sentAt) < RESEND_SECONDS * 1000) {
      return c.json({ error: 'too_soon', message: 'A code was just sent. Wait a minute before asking for another.', retryAfterSeconds: RESEND_SECONDS - Math.floor((now - Date.parse(prev.sentAt)) / 1000) }, 429);
    }
    const inWindow = prev && now - Date.parse(prev.windowStart) < 3600e3;
    const sentCount = inWindow ? prev.sentCount + 1 : 1;
    if (sentCount > CODES_PER_HOUR) return c.json({ error: 'too_many', message: 'Too many codes for this email. Try again in an hour.' }, 429);
    const code = newCode();
    await tables.codes.put({
      email: b.email, codeHash: await codeHash(b.email, code), expiresAt: new Date(now + CODE_MINUTES * 60e3).toISOString(), tries: 0,
      sentAt: new Date(now).toISOString(), sentCount, windowStart: inWindow ? prev.windowStart : new Date(now).toISOString(),
    });
    await mailerFor(c.env, tables).send(signInCodeMail(b.email, code, 'TampaTalent', CODE_MINUTES));
    // The same answer whether or not an account exists; `known` only shapes the next screen for someone who has the inbox.
    return c.json({ sent: true, minutes: CODE_MINUTES });
  });

  app.post('/api/auth/verify', async (c) => {
    const b = await body(c, CodeVerifySchema); if (b instanceof Response) return b;
    const row = await tables.codes.get(b.email);
    const wrong = { error: 'wrong_code', message: "That code isn't right, or it has expired. Check the newest email, or ask for a new code." };
    if (!row || row.tries >= CODE_TRIES || Date.parse(row.expiresAt) <= Date.now()) return c.json(wrong, 400);
    if (!sameText(await codeHash(b.email, b.code), row.codeHash)) {
      await tables.codes.put({ ...row, tries: row.tries + 1 });
      return c.json(row.tries + 1 >= CODE_TRIES ? { error: 'code_locked', message: 'Too many wrong tries. Ask for a new code.' } : wrong, 400);
    }
    let a = byEmail(b.email);
    let profile: unknown = null;
    const created = !a;
    if (!a) {
      // New here: sign-up needs a name and the 18+ confirmation. Keep the code so they can finish.
      if (!b.signup) return c.json({ error: 'needs_signup', message: 'No account uses this email yet. Tell us your name to join.' }, 409);
      const v = viewerPoint(c).point;
      a = { id: nextId(s, 'acc'), displayName: b.signup.displayName, email: b.email, homePoint: v, homeCityId: nearestCity(v).id, isAdmin: false, plans: new Set(), seed: false };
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
    setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 });
    return c.json({ ok: true });
  });

  app.post('/api/auth/signout-everywhere', async (c) => {
    const a = viewerAccount(c); if (!a) return c.json({ error: 'login_required' }, 401);
    const ended = await tables.sessions.removeAllFor(a.id);
    setCookie(c, 'tt_s', '', { path: '/', maxAge: 0 });
    setCookie(c, 'tt_demo', '', { path: '/', maxAge: 0 });
    return c.json({ ok: true, ended });
  });

  // The team reads the outbox while no email service is connected (dev and staging only: production refuses it).
  app.get('/api/admin/outbox', async (c) => c.json(await tables.outbox.recent(50)));
}
