// Money from booking to payout (PAY-1, PAY-5): a client books a DJ, the DJ accepts, the client pays in the app
// (a declined card first, then one that works, after agreeing to the cancellation terms), the DJ marks it done
// and adds a bank, the team moves the test clock past the hold, and the money is released. The ledger and the
// processor still agree at the end.
import { apiAs, ok, people, same, until } from '../lib.mjs';

export const name = 'money';

export async function run({ env, browser, page }) {
  const call = apiAs(env);
  const { admin, hirer, all } = await people(env);
  const near = 'near=27.9506,-82.4572';
  const dj = (await call(hirer.id, `/search?category=club-dj&${near}`)).results[0];
  const prof = await call(hirer.id, `/profiles/${dj.handle}?${near}`);
  const svc = prof.services.find((x) => x.packages.length);
  const day = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
  const bk = await call(hirer.id, `/bookings?${near}`, { json: { providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0].id, eventDate: day, startTime: '20:00', address: '1600 E 7th Ave, Tampa' } });
  const owner = all.find((a) => a.profiles.includes(dj.handle));
  await call(owner.id, `/bookings/${bk.id}/accept`, { json: {} });

  const t = await page(browser, env, 'desk'); const p = t.p;
  await t.signInAs(hirer.id);
  await t.open(`/bookings/${bk.id}`);
  await p.getByRole('button', { name: /^Pay \$/ }).first().click();
  await p.locator('.modal').waitFor();
  await t.audit('pay dialog');
  const dialog = p.locator('.modal');
  const pay = dialog.getByRole('button', { name: /^Pay \$/ });
  ok(await pay.isDisabled(), 'Pay is off until the cancellation terms are agreed');
  await dialog.getByText('Declined').click();
  await dialog.getByLabel(/I agree to the cancellation terms/).check();
  await pay.click();
  await until(() => dialog.locator('.problem').isVisible(), 'the declined-card message');
  await dialog.getByText('Always works').click();
  await pay.click();
  await until(async () => (await call(hirer.id, `/bookings/${bk.id}`)).status === 'confirmed', 'the booking confirmed after paying');
  t.noErrors(); await t.close();

  const o = await page(browser, env, 'phone'); const q = o.p;
  await o.signInAs(owner.id);
  await o.open(`/bookings/${bk.id}`);
  await o.audit('booking, talent');
  await q.getByRole('button', { name: 'Mark as done' }).click();
  await until(async () => (await call(owner.id, `/bookings/${bk.id}`)).status === 'completed', 'the booking marked done');
  await o.open(`/edit/${dj.handle}?tab=payouts`);
  const testBank = q.getByRole('button', { name: 'Use the test bank account' });
  if (await testBank.count()) await testBank.click();
  await o.audit('payouts');
  o.noErrors(); await o.close();

  const a = await page(browser, env, 'desk'); const r = a.p;
  await a.signInAs(admin.id);
  await a.open('/money');
  await a.audit('team money');
  const before = await call(admin.id, '/admin/money');
  await r.getByRole('button', { name: '+3 days' }).click();
  await until(async () => (await call(admin.id, '/admin/money')).clockAheadHours === before.clockAheadHours + 72, 'the clock moved 3 days');
  const payout = async () => (await call(admin.id, '/admin/money')).payouts.find((x) => x.bookingId === bk.id)?.status;
  try { await until(async () => (await payout()) === 'paid', 'the DJ paid'); } catch { ok(false, `the DJ paid 3 days after the job (payout: ${await payout()})`); }
  const { reconcile } = await call(admin.id, '/admin/money');
  ok(reconcile.matches, `ledger and processor agree (${JSON.stringify(reconcile)})`);
  a.noErrors(); await a.close();
}
