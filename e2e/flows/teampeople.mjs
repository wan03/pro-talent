// The team's People and Money tools (TS-3): pause someone's sign-in (they're signed out and can't come back),
// set their email (typed CHANGE), let them sign in again, hide a profile from everyone and show it again, and
// refund part of a held payment after the client reported a problem.
import { apiAs, book, codeFor, ok, people, same, until } from '../lib.mjs';

export const name = 'team-people';

export async function run({ env, browser, page }) {
  const call = apiAs(env);
  const { admin, hirer, all } = await people(env);
  const near = 'near=27.9506,-82.4572';
  const dj = (await call(hirer.id, `/search?category=club-dj&${near}`)).results[3].handle;
  const owner = all.find((a) => a.profiles.includes(dj));
  const view = async () => call(admin.id, `/admin/accounts/${owner.id}`);

  const t = await page(browser, env, 'desk'); const p = t.p;
  await t.signInAs(admin.id);
  await t.open('/people');
  await p.getByLabel('Find an account').fill(owner.displayName.split(' ')[0]);
  await p.getByRole('button', { name: 'Find' }).click();
  const card = p.locator('.card.person').filter({ hasText: owner.displayName }).first();
  await card.waitFor();
  await t.audit('team people');

  // The team sets the owner's email (typed CHANGE), and the owner signs in with it on their phone.
  const email = `owner.${Date.now()}@example.com`;
  await card.getByRole('button', { name: 'Set their email…' }).click();
  await p.getByLabel('New email').fill(email);
  await p.getByLabel('Type CHANGE to go ahead').fill('CHANGE');
  await p.locator('.modal, [role=dialog]').getByRole('button', { name: 'Set email' }).click();
  await until(async () => (await view()).email === email, 'the new email set');
  const phone = await page(browser, env, 'phone');
  await phone.p.evaluate((email) => fetch('/api/auth/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) }), email);
  const code = await codeFor(env, email);
  const answer = await phone.p.evaluate(async ([email, code]) => { const r = await fetch('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code }) }); return `${r.status} ${await r.text()}`; }, [email, code]);
  same((await phone.me())?.id, owner.id, `the owner signed in on their phone (the server said: ${answer.slice(0, 200)})`);
  ok((await view()).sessions >= 1, 'the team sees the owner\'s device');

  // Pausing signs them out everywhere and keeps them out until the team lets them back.
  await card.getByRole('button', { name: 'Pause sign-in…' }).click();
  await p.getByLabel('Why (the team sees this)').fill('Owner says someone else is signing in');
  await p.locator('.modal, [role=dialog]').getByRole('button', { name: 'Pause sign-in' }).click();
  await until(async () => (await view()).pausedAt, 'sign-in paused');
  same((await view()).sessions, 0, 'their devices signed out');
  same(await phone.me(), null, 'the owner\'s phone signed out');
  await phone.close();
  await card.getByRole('button', { name: 'Let them sign in again' }).click();
  await until(async () => !(await view()).pausedAt, 'sign-in allowed again');

  await card.getByRole('button', { name: 'Hide…' }).first().click();
  await p.getByLabel('Reason the owner sees').fill('Checking reports of no-shows.');
  await p.locator('.modal, [role=dialog]').getByRole('button', { name: 'Hide', exact: true }).click();
  await until(async () => (await call(hirer.id, `/profiles/${dj}?${near}`, { allow: true }))?.error === 'not_found', 'the hidden profile gone for others');
  await card.getByRole('button', { name: 'Show again' }).click();
  await until(async () => (await call(hirer.id, `/profiles/${dj}?${near}`, { allow: true }))?.handle === dj, 'the profile shown again');

  // A held payment: done, then the client reports a problem; the team refunds $50 of it.
  const prof = await call(hirer.id, `/profiles/${dj}?${near}`);
  const svc = prof.services.find((x) => x.packages.length);
  const bk = await book(call, hirer.id, { providerHandle: dj, serviceId: svc.id, packageId: svc.packages[0].id, startTime: '20:00', address: '1600 E 7th Ave, Tampa' });
  await call(owner.id, `/bookings/${bk.id}/accept`, { json: {} });
  await call(hirer.id, `/bookings/${bk.id}/pay`, { json: { card: '4242424242424242', agreeTerms: true } });
  await call(owner.id, `/bookings/${bk.id}/complete`, { json: {} });
  await call(hirer.id, `/bookings/${bk.id}/problem`, { json: { note: 'The DJ left an hour early.' } });
  await t.open('/money');
  const row = p.locator('.pay-row').filter({ hasText: 'client reported a problem' }).first();
  await row.getByRole('button', { name: 'Refund part…' }).click();
  await row.getByLabel('Amount to refund, in dollars').fill('50');
  await row.getByRole('button', { name: /^Refund \$50/ }).click();
  const pay = async () => (await call(admin.id, '/admin/money')).payments.find((x) => x.bookingId === bk.id);
  await until(async () => (await pay()).refundedCents === 5000, 'the $50 refund');
  same((await pay()).status, 'partly_refunded', 'the payment');
  ok((await call(admin.id, '/admin/money')).reconcile.matches, 'ledger and processor agree');
  t.noErrors(); await t.close();
}
