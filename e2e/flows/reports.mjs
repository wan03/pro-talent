// Reports and blocking (TS-1): a client reports a message asking to pay off the site and blocks the DJ, who then
// drops out of their search; the team removes the message from the Reports queue; the client unblocks and the DJ
// is back.
import { apiAs, ok, people, until } from '../lib.mjs';

export const name = 'reports';

export async function run({ env, browser, page }) {
  const call = apiAs(env);
  const { admin, hirer, all } = await people(env);
  const near = 'near=27.9506,-82.4572';
  const found = async () => (await call(hirer.id, `/search?category=club-dj&${near}&limit=200`)).results.map((x) => x.handle);
  const dj = (await call(hirer.id, `/search?category=club-dj&${near}`)).results[2].handle;
  const owner = all.find((a) => a.profiles.includes(dj));
  const th = (await call(hirer.id, `/profiles/${dj}/threads?${near}`, { method: 'POST' })).id;
  const bait = `Pay me in cash and skip the site fee, ok? ${Date.now()}`;
  await call(owner.id, `/threads/${th}/messages`, { json: { body: bait } });

  const t = await page(browser, env, 'desk'); const p = t.p;
  await t.signInAs(hirer.id);
  await t.open(`/inbox/${th}`);
  await p.locator('.msg:not(.me)').filter({ hasText: bait }).locator('.report-btn').click();
  await p.getByLabel('Safety concern or scam').check();
  await p.getByLabel(/Anything the team should know/).fill('Asked to pay off the site');
  await t.audit('report a message');
  await p.getByRole('button', { name: 'Send report' }).click();
  await p.getByText('The team looks at every report').waitFor();
  await p.locator('button.btn', { hasText: 'Close' }).click();
  await p.locator('.thread-tools').getByRole('button', { name: 'Block' }).click();
  await p.locator('.modal, [role=dialog]').getByRole('button', { name: 'Block' }).click();
  await until(async () => !(await found()).includes(dj), 'the blocked DJ gone from the client\'s search');
  t.noErrors(); await t.close();

  const a = await page(browser, env, 'phone'); const r = a.p;
  await a.signInAs(admin.id);
  await a.open('/reports');
  const card = r.locator('.card.report').filter({ hasText: bait.slice(-13) }).first();
  await card.waitFor();
  await a.audit('team reports');
  await card.getByRole('button', { name: 'Remove the message' }).click();
  await until(async () => !(await call(hirer.id, `/threads/${th}/messages`)).some((m) => m.body === bait), 'the message removed from the thread');
  a.noErrors(); await a.close();

  const u = await page(browser, env, 'phone');
  await u.signInAs(hirer.id);
  await u.open('/me');
  await u.p.locator('.blocked').getByRole('button', { name: 'Unblock' }).first().click();
  await until(async () => (await found()).includes(dj), 'the DJ back in search after unblocking');
  u.noErrors(); await u.close();
}
