// Sending email through one port, so the services behind it can change. Two free services back each other up
// (Resend: 100 a day; Brevo: 300 a day): sign-in codes try Resend first, other emails Brevo first. Cloudflare's own
// sending needs the $5 Workers plan to reach anyone, so it waits until we pay for Workers anyway.
// Until a service is connected, the outbox keeps each email for the team to read; production refuses it.
import type { Tables } from './db/tables.ts';
import type { Env } from './context.ts';
import { tr, type Lang } from './i18n.ts';

export type MailKind = 'sign_in_code' | 'notice';
export interface Mail { to: string; kind: MailKind; subject: string; text: string; html?: string }
export interface Mailer { readonly name: string; send(m: Mail): Promise<void> }

/** The free daily limit of each service; Team → Health warns at 80%. */
export const DAILY_LIMIT: Record<string, number> = { resend: 100, brevo: 300 };
export const WARN_AT = 0.8;
export class MailError extends Error {}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
const day = () => new Date().toISOString().slice(0, 10);

export class OutboxMailer implements Mailer {
  readonly name = 'outbox';
  constructor(private readonly tables: Tables) {}
  async send(m: Mail) { await this.tables.outbox.add({ at: new Date().toISOString(), to: m.to, kind: m.kind, subject: m.subject, body: m.text }); }
}

/** Resend's API. https://resend.com/docs/api-reference/emails/send-email */
export class ResendMailer implements Mailer {
  readonly name = 'resend';
  constructor(private readonly key: string, private readonly from: string, private readonly fetch: Fetch) {}
  async send(m: Mail) {
    const r = await this.fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ from: this.from, to: [m.to], subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), tags: [{ name: 'kind', value: m.kind }] }),
    });
    if (!r.ok) throw new MailError(`resend ${r.status}`);
  }
}

/** Brevo's API. One body per email: HTML when there is some, else text. https://developers.brevo.com/reference/send-transac-email */
export class BrevoMailer implements Mailer {
  readonly name = 'brevo';
  constructor(private readonly key: string, private readonly from: string, private readonly fetch: Fetch) {}
  async send(m: Mail) {
    const [, name, email] = /^(?:(.*?)\s*<)?([^<>\s]+@[^<>\s]+)>?$/.exec(this.from) ?? [];
    const r = await this.fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': this.key, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { email, ...(name ? { name } : {}) }, to: [{ email: m.to }], subject: m.subject, ...(m.html ? { htmlContent: m.html } : { textContent: m.text }), tags: [m.kind] }),
    });
    if (!r.ok) throw new MailError(`brevo ${r.status}`);
  }
}

/** Try each service in turn; count what each sent today. Never puts an email's text in an error. */
export class FallbackMailer implements Mailer {
  readonly name: string;
  constructor(private readonly order: (m: Mail) => Mailer[], private readonly tables: Tables, names: string[]) { this.name = names.join('+'); }
  async send(m: Mail) {
    const failed: string[] = [];
    for (const svc of this.order(m)) {
      try { await svc.send(m); await this.tables.mailCounts.bump(day(), svc.name); return; }
      catch (e) { failed.push(e instanceof MailError ? e.message : `${svc.name} unreachable`); }
    }
    throw new MailError(`no email service could send (${failed.join('; ')})`);
  }
}

export function mailerFor(env: Env | undefined, tables: Tables, fetchFn: Fetch = (u, i) => fetch(u, i)): Mailer {
  const provider = env?.MAIL_PROVIDER ?? 'outbox';
  if (provider === 'outbox') {
    if (env?.MONEY_ENV === 'production') throw new Error('Email: the outbox is not allowed in production; connect an email service.');
    return new OutboxMailer(tables);
  }
  if (!env?.MAIL_FROM) throw new Error('Email: MAIL_FROM is not set.');
  const services: Mailer[] = [];
  if (env.RESEND_API_KEY) services.push(new ResendMailer(env.RESEND_API_KEY, env.MAIL_FROM, fetchFn));
  if (env.BREVO_API_KEY) services.push(new BrevoMailer(env.BREVO_API_KEY, env.MAIL_FROM, fetchFn));
  if (!services.length) throw new Error('Email: no service key is set (RESEND_API_KEY, BREVO_API_KEY).');
  const prefer = (name: string) => [...services].sort((a, b) => Number(b.name === name) - Number(a.name === name));
  return new FallbackMailer((m) => prefer(m.kind === 'sign_in_code' ? 'resend' : 'brevo'), tables, services.map((x) => x.name));
}

export function signInCodeMail(to: string, code: string, site: string, minutes: number, l: Lang = 'en'): Mail {
  const v = { code, site, minutes };
  return {
    to, kind: 'sign_in_code',
    subject: tr(l, '{code} is your {site} code', v),
    text: `${tr(l, 'Your {site} sign-in code is {code}.', v)}\n\n${tr(l, "It works for {minutes} minutes. If you didn't ask for it, ignore this email: nobody can sign in without the code.", v)}\n`,
  };
}

/** The code that proves a new email is theirs before the account moves to it. */
export function emailChangeCodeMail(to: string, code: string, site: string, minutes: number, l: Lang = 'en'): Mail {
  const v = { code, site, minutes };
  return {
    to, kind: 'sign_in_code',
    subject: tr(l, '{code} is your {site} code', v),
    text: `${tr(l, 'Someone asked to use this email for their {site} account. If that was you, the code is {code}. It works for {minutes} minutes.', v)}\n\n${tr(l, "If it wasn't you, ignore this email: nothing changes without the code.", v)}\n`,
  };
}

const esc = (t: string) => t.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const foot = (l: Lang) => tr(l, 'You get this email about your bookings, payments and messages on TampaTalent.');

/** A plain email with one button, in language `l` (the lines and label come already in it). Works in light and dark
 *  mail apps: no forced colours on the text. Optional emails pass `off`: a link that turns that kind of email off. */
export function simpleMail(to: string, kind: MailKind, subject: string, lines: string[], action: { label: string; url: string }, off?: { what: string; url: string }, l: Lang = 'en'): Mail {
  const FOOT = foot(l);
  const footText = off ? `${FOOT} ${tr(l, "Don't want emails about {what}? Turn them off: {url}", off)}` : FOOT;
  const text = `${lines.join('\n\n')}\n\n${action.label}: ${action.url}\n\n--\n${footText}\n`;
  const html = `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(subject)}</title></head>`
    + `<body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;max-width:560px;margin:0 auto;padding:24px">`
    + lines.map((l) => `<p style="margin:0 0 16px">${esc(l).replace(/\n/g, '<br>')}</p>`).join('')
    + `<p style="margin:24px 0"><a href="${esc(action.url)}" style="display:inline-block;background:#0f5a5f;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${esc(action.label)}</a></p>`
    + `<p style="font-size:13px;opacity:.7;margin-top:32px">${esc(FOOT)}${off ? ` <a href="${esc(off.url)}" style="color:inherit">${esc(tr(l, 'Turn off emails about {what}', off))}</a>.` : ''}</p></body></html>`;
  return { to, kind, subject, text, html };
}

/** An in-app notice as an email: the notice is the subject and the first line. */
export function noticeMail(to: string, notice: string, url: string, off?: { what: string; url: string }, l: Lang = 'en'): Mail {
  const subject = notice.length > 90 ? `${notice.slice(0, 87).trimEnd()}…` : notice;
  return simpleMail(to, 'notice', subject, [notice], { label: tr(l, 'Open TampaTalent'), url }, off, l);
}
