// Your data (ID-5): change email (a wrong code refused, the old inbox told), download my data (JSON with the account
// and profile), and delete my account (only after typing DELETE): signed out, the profile gone, an open request
// to them cancelled.
import { readFileSync } from 'node:fs';
import { apiAs, book, codeFor, ok, people, same, until } from '../lib.mjs';

export const name = 'your-data';

export async function run({ env, browser, page }) {
  const call = apiAs(env);
  const { admin, hirer } = await people(env);
  const stamp = Date.now();
  const email = `rosa.data.${stamp}@example.com`, email2 = `rosa.new.${stamp}@example.com`;
  const t = await page(browser, env, 'desk'); const p = t.p;
  await call(null, '/auth/code', { json: { email } });
  const code = await codeFor(env, email);
  const made = await p.evaluate(async ([email, code, n]) => (await fetch('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, code, signup: { displayName: 'Rosa Data', frontend: 'pro', adult: true, offer: { kind: 'person', name: `Rosa Sets ${n}`, categorySlug: 'club-dj', headline: 'Open format sets' } } }) })).json(), [email, code, stamp]);
  const handle = made.profile?.handle ?? (await t.me()).profiles?.[0];
  ok(handle, `a profile made at sign-up (${JSON.stringify(made).slice(0, 160)})`);

  await t.open('/me');
  await t.audit('your account');
  await p.getByRole('button', { name: 'Change email' }).click();
  await p.getByLabel('New email').fill(email2);
  const asked = Date.now();
  await p.getByRole('button', { name: 'Send code' }).click();
  const code2 = await codeFor(env, email2, asked);
  await p.getByLabel('Code').fill(code2 === '000000' ? '111111' : '000000');
  await p.getByRole('button', { name: 'Continue' }).click();
  await until(() => p.locator('.code-step .problem').isVisible(), 'the wrong-code message');
  await p.getByLabel('Code').fill(code2);
  await p.getByRole('button', { name: 'Continue' }).click();
  await until(async () => (await p.locator('.email-settings').innerText()).includes(email2), 'the new email shown');
  ok((await call(admin.id, '/admin/outbox')).some((m) => m.to === email && /email was changed/i.test(m.subject)), 'the old inbox told the email changed');

  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('link', { name: 'Download my data' }).click()]);
  ok(/\.json$/.test(dl.suggestedFilename()), `a JSON download (${dl.suggestedFilename()})`);
  const data = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  same(data.account?.email, email2, 'the download\'s email');
  ok(data.profiles?.some((x) => x.handle === handle || x.name?.startsWith('Rosa Sets')), 'the download has the profile');

  // Where they work, as the editor would set it: a Tampa client is otherwise outside their radius.
  same(await p.evaluate(async (h) => (await fetch(`/api/me/profiles/${h}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ areaSlug: 'ybor' }) })).status, handle), 200, 'setting the area');
  const svc = (await call(hirer.id, `/profiles/${handle}?near=27.9506,-82.4572`)).services?.[0];
  ok(svc, 'the new profile has a service to request');
  const req = await book(call, hirer.id, { providerHandle: handle, serviceId: svc.id, startTime: '20:00', address: '1600 E 7th Ave, Tampa' });

  await p.getByRole('button', { name: 'Delete my account…' }).click();
  const del = p.getByRole('button', { name: 'Delete my account', exact: true });
  ok(await del.isDisabled(), 'Delete is off until DELETE is typed');
  await p.getByLabel('Type DELETE to confirm').fill('DELETE');
  await t.audit('delete my account');
  await del.click();
  await until(async () => (await t.me()) === null, 'signed out after deleting');
  same((await call(hirer.id, `/profiles/${handle}?near=27.9506,-82.4572`, { allow: true }))?.error ?? 'still there', 'not_found', 'the profile after deleting');
  same((await call(hirer.id, `/bookings/${req.id}`)).status, 'cancelled', 'the open request to them');
  t.noErrors(); await t.close();
}
