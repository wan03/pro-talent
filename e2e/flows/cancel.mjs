// Cancelling a paid booking (PAY-7, Upwork-style rules): the client opens Cancel, sees what comes back under the
// DJ's policy, confirms; the booking is cancelled, the card refunded exactly what was shown, nothing is paid out
// to the DJ, and the ledger and processor still agree. The DJ's profile shows the policy the client agreed to.
import { apiAs, book, ok, people, same, until } from '../lib.mjs';

export const name = 'cancel';

export async function run({ env, browser, page }) {
  const call = apiAs(env);
  const { admin, hirer, all } = await people(env);
  const near = 'near=27.9506,-82.4572';
  const dj = (await call(hirer.id, `/search?category=club-dj&${near}`)).results[1];
  const prof = await call(hirer.id, `/profiles/${dj.handle}?${near}`);
  const svc = prof.services.find((x) => x.packages.length);
  const bk = await book(call, hirer.id, { providerHandle: dj.handle, serviceId: svc.id, packageId: svc.packages[0].id, startTime: '21:00', address: '1600 E 7th Ave, Tampa' });
  const owner = all.find((a) => a.profiles.includes(dj.handle));
  await call(owner.id, `/bookings/${bk.id}/accept`, { json: {} });
  await call(hirer.id, `/bookings/${bk.id}/pay`, { json: { card: '4242424242424242', agreeTerms: true } });
  same((await call(hirer.id, `/bookings/${bk.id}`)).status, 'confirmed', 'paid booking');
  const preview = await call(hirer.id, `/bookings/${bk.id}/cancel-preview`);

  for (const size of ['desk', 'phone']) {
    const t = await page(browser, env, size);
    await t.open(`/p/${dj.handle}`);
    ok(/cancel/i.test(await t.p.locator('.cancel-terms').first().innerText()), `the DJ's cancellation terms on the profile (${size})`);
    t.noErrors(); await t.close();
  }

  const t = await page(browser, env, 'phone'); const p = t.p;
  await t.signInAs(hirer.id);
  await t.open(`/bookings/${bk.id}`);
  await p.getByRole('button', { name: 'Cancel booking' }).first().click();
  const box = p.locator('.decline-box').first();
  await box.waitFor();
  await t.audit('cancel, what comes back');
  const shown = await box.innerText();
  const want = `$${(preview.refundCents / 100).toFixed(2).replace(/\.00$/, '')}`;
  ok(new RegExp(`\\${want.replace('.', '\\.')}(?![\\d.])`).test(shown), `the screen says ${want} comes back (it says: ${shown.replace(/\s+/g, ' ').slice(0, 200)})`);
  await box.getByRole('button', { name: 'Cancel booking' }).click();
  await until(async () => (await call(hirer.id, `/bookings/${bk.id}`)).status === 'cancelled', 'the booking cancelled');
  t.noErrors(); await t.close();

  const money = await call(admin.id, '/admin/money');
  const pay = money.payments.find((x) => x.bookingId === bk.id);
  ok(pay, 'the booking\'s payment in Team → Money');
  same(pay.refundedCents, preview.refundCents, 'refunded to the card');
  const payout = money.payouts.find((x) => x.bookingId === bk.id);
  ok(!payout || payout.status === 'cancelled' || payout.amountCents === preview.talentKeepsCents, `the DJ's payout after a cancel (${JSON.stringify(payout)})`);
  ok(money.reconcile.matches, `ledger and processor agree (${JSON.stringify(money.reconcile)})`);
}
