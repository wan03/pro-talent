// Lessons (the lessons plan): a client books a pack of 5 from a teacher's profile on a phone, the teacher accepts,
// the client pays, the teacher marks lesson 1 done and sets the next one. The pay is split as lessons happen:
// lesson 1's part is on its way, the rest stays held for the other four.
import { apiAs, ok, people, same, until } from '../lib.mjs';

export const name = 'lessons';

export async function run({ env, browser, page }) {
  const call = apiAs(env);
  const { admin, hirer, all } = await people(env);
  const near = 'near=27.9506,-82.4572';
  const teacher = 'dj-mango';
  const owner = all.find((a) => a.profiles.includes(teacher));
  ok(owner, `the demo teacher ${teacher}`);
  const svc = (await call(hirer.id, `/profiles/${teacher}?${near}`)).services.find((x) => x.kind === 'lesson');
  ok(svc, 'the teacher offers lessons');
  const busy = new Set((await call(null, `/profiles/${teacher}/availability`)).busy);
  let day; do { day = new Date(Date.now() + (30 + Math.floor(Math.random() * 300)) * 864e5).toISOString().slice(0, 10); } while (busy.has(day));

  const t = await page(browser, env, 'phone'); const p = t.p;
  await t.signInAs(hirer.id);
  await t.open(`/book/${teacher}?service=${svc.id}`);
  await p.getByText('Pack of 5').click();
  await p.locator('input[type=date]').fill(day);
  await p.locator('textarea').fill('Total beginner, I have a controller at home.');
  await t.audit('book a lesson pack');
  await p.getByRole('button', { name: 'Send request' }).click();
  const bid = await until(() => /\/bookings\/([^/?]+)/.exec(p.url())?.[1], 'the booking page after sending');
  same((await call(hirer.id, `/bookings/${bid}`)).status, 'requested', 'the request');
  t.noErrors(); await t.close();

  await call(owner.id, `/bookings/${bid}/accept`, { json: {} });
  await call(hirer.id, `/bookings/${bid}/pay`, { json: { card: '4242424242424242', agreeTerms: true } });

  const o = await page(browser, env, 'desk'); const q = o.p;
  await o.signInAs(owner.id);
  await o.open(`/bookings/${bid}`);
  await q.getByRole('button', { name: 'Lesson 1 of 5 done' }).click();
  await q.getByText('Set the next lesson').click();
  await q.locator('.lesson-box input[type=date]').fill(new Date(Date.now() + 8 * 864e5).toISOString().slice(0, 10));
  await q.locator('.lesson-box').getByRole('button', { name: 'Save' }).click();
  await until(async () => (await q.getByRole('button', { name: 'Lesson 2 of 5 done' }).count()) > 0, 'lesson 2 next on the booking');
  await o.audit('lesson pack, teacher');
  o.noErrors(); await o.close();

  // Each finished lesson splits its share off the held rest.
  const parts = (await call(admin.id, '/admin/money')).payouts.filter((x) => x.bookingId === bid);
  const first = parts.find((x) => x.label === 'Lesson 1 of 5');
  const rest = parts.find((x) => x.status === 'waiting_for_job');
  ok(first && rest && parts.length === 2, `lesson 1's part and the held rest (${JSON.stringify(parts.map((x) => [x.label, x.status, x.amountCents]))})`);
  same(first.status, 'scheduled', 'lesson 1\'s part');
  ok(Math.abs(rest.amountCents - 4 * first.amountCents) <= 4, `the rest holds four lessons' pay (${rest.amountCents} vs 4 × ${first.amountCents})`);
}
