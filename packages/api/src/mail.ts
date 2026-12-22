// Sending email through one port, so the service behind it can change (docs/launch: EML-1). Until an email
// service is connected, the outbox keeps each message in the database for the team to read; production refuses
// to start on it, since nobody would receive their sign-in code.
import type { Tables } from './db/tables.ts';
import type { Env } from './context.ts';

export interface Mail { to: string; kind: 'sign_in_code'; subject: string; text: string }
export interface Mailer { readonly name: string; send(m: Mail): Promise<void> }

export class OutboxMailer implements Mailer {
  readonly name = 'outbox';
  constructor(private readonly tables: Tables) {}
  async send(m: Mail) { await this.tables.outbox.add({ at: new Date().toISOString(), to: m.to, kind: m.kind, subject: m.subject, body: m.text }); }
}

export function mailerFor(env: Env | undefined, tables: Tables): Mailer {
  const provider = env?.MAIL_PROVIDER ?? 'outbox';
  if (provider === 'outbox' && env?.MONEY_ENV === 'production') throw new Error('Email: the outbox is not allowed in production; connect an email service.');
  return new OutboxMailer(tables);
}

export function signInCodeMail(to: string, code: string, site: string, minutes: number): Mail {
  return {
    to, kind: 'sign_in_code',
    subject: `${code} is your ${site} code`,
    text: `Your ${site} sign-in code is ${code}.\n\nIt works for ${minutes} minutes. If you didn't ask for it, ignore this email: nobody can sign in without the code.\n`,
  };
}
