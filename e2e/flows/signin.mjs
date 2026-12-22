// Sign-in with email codes (ID-1): join as talent (18+ required, a wrong code refused, the right one signs you in
// with a safe cookie), sign out everywhere, an unknown email offered Join, and an existing person signing back in
// on a phone (typed in capitals). One code a minute per email, so the second person's code is asked for early.
import { apiAs, codeFor, ok, same, until } from '../lib.mjs';

export const name = 'sign-in';

export async function run({ env, browser, page }) {
  const call = apiAs(env);
  const stamp = Date.now();
  // Someone who joined earlier: made through the API now, so their minute has passed by the phone step.
  const back = `back.${stamp}@example.com`;
  const sentAt = Date.now();
  await call(null, '/auth/code', { json: { email: back } });
  await call(null, '/auth/verify', { json: { email: back, code: await codeFor(env, back), signup: { displayName: 'Ana Back', frontend: 'pro', adult: true } } });

  const t = await page(browser, env, 'desk');
  const p = t.p;
  const email = `rosa.${stamp}@example.com`;
  await t.open('/join');
  await p.getByLabel('Your name').fill('Rosa Test');
  await p.getByLabel('Email').fill(email);
  await p.getByLabel('Name people book you by').fill(`Rosa Lens ${stamp}`);
  await p.getByLabel('What you do').selectOption('event-photography');
  await p.getByLabel('One line about your work').fill('Event photos, fast turnaround');
  await t.audit('join');
  await p.getByRole('button', { name: 'Create my profile' }).click();
  ok(await p.getByRole('button', { name: 'Create my profile' }).isVisible(), 'joining without the 18+ box was not stopped');
  await p.locator('label.check input').check();
  await p.getByRole('button', { name: 'Create my profile' }).click();
  await p.getByLabel('Code').waitFor();
  await t.audit('code step');
  const code = await codeFor(env, email);
  await p.getByLabel('Code').fill(code === '000000' ? '111111' : '000000');
  await p.getByRole('button', { name: 'Continue' }).click();
  await until(() => p.locator('.code-step .problem').isVisible(), 'the wrong-code message');
  await p.getByLabel('Code').fill(code);
  await p.getByRole('button', { name: 'Continue' }).click();
  same((await until(() => t.me(), 'signed in after the code')).displayName, 'Rosa Test', 'signed in as');
  const cookie = (await t.ctx.cookies()).find((c) => c.name === 'tt_s');
  ok(cookie?.httpOnly && cookie.sameSite === 'Lax', `session cookie HttpOnly and SameSite=Lax (got ${JSON.stringify(cookie && { httpOnly: cookie.httpOnly, sameSite: cookie.sameSite })})`);

  await t.open('/me');
  await t.audit('your account');
  await p.getByRole('button', { name: 'Sign out everywhere' }).click();
  await until(async () => (await t.me()) === null, 'signed out everywhere');

  const stranger = `nobody.${stamp}@example.com`;
  await t.open('/signin');
  await p.getByLabel('Email').fill(stranger);
  await p.getByRole('button', { name: 'Email me a code' }).click();
  await p.getByLabel('Code').fill(await codeFor(env, stranger));
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByRole('link', { name: 'Join with this email' }).click();
  same(await p.getByLabel('Email').inputValue(), stranger, 'Join prefilled with the unknown email');
  t.noErrors(); await t.close();

  const ph = await page(browser, env, 'phone');
  await ph.open('/signin');
  await ph.audit('sign in');
  const wait = 61_000 - (Date.now() - sentAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  await ph.p.getByLabel('Email').fill(back.toUpperCase());
  const asked = Date.now();
  await ph.p.getByRole('button', { name: 'Email me a code' }).click();
  await ph.p.getByLabel('Code').fill(await codeFor(env, back, asked));
  await ph.p.getByRole('button', { name: 'Continue' }).click();
  same((await until(() => ph.me(), 'signed back in on the phone')).displayName, 'Ana Back', 'signed back in as');
  ph.noErrors(); await ph.close();
}
