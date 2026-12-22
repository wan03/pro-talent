// Talent onboarding (PRD-1): from Join to bookable by following only what the screens say next. Price, area,
// photo, payouts; then the profile says it's bookable and the team's Results count it.
import { readdirSync } from 'node:fs';
import { apiAs, codeFor, ok, people, same, until } from '../lib.mjs';

export const name = 'onboarding';
const PHOTOS = new URL('../../assets/photos/', import.meta.url).pathname;

export async function run({ env, browser, page }) {
  for (const size of ['desk', 'phone']) {
    const t = await page(browser, env, size); const p = t.p;
    const nextStep = () => p.locator('.next-step, .get-bookable, .bookable-yes').first().innerText();
    const email = `nia.${size}.${Date.now()}@example.com`;
    await t.open('/join');
    await p.getByLabel('Your name').fill('Nia Torres');
    await p.getByLabel('Email').fill(email);
    await p.getByLabel('Name people book you by').fill(`Nia Shoots ${size} ${Date.now()}`);
    await p.getByLabel('What you do').selectOption({ label: 'Photography: Events and parties' });
    await p.getByLabel('One line about your work').fill('Event photos that feel like the night');
    await p.locator('label.check input').check();
    await p.getByRole('button', { name: 'Create my profile' }).click();
    await p.getByLabel('Code').fill(await codeFor(env, email));
    await p.getByRole('button', { name: 'Continue' }).click();
    await until(async () => /Get bookable/i.test(await nextStep()), 'the "Get bookable" list on the new profile');
    await t.audit('new profile');

    await p.locator('.get-bookable ol a').first().click();
    await p.getByLabel('Usually from ($)').fill('250');
    await p.getByRole('button', { name: 'Save service' }).click();
    await until(async () => !/price/i.test(await p.locator('.next-step').innerText()), 'price no longer asked for');
    await t.audit('editor, services');

    await p.locator('.next-step a').click();
    await p.getByLabel("Where you're based").selectOption({ label: 'Ybor City' });
    await p.getByRole('button', { name: 'Save', exact: true }).first().click();
    await until(async () => /photo/i.test(await p.locator('.next-step').innerText()), 'the photo step next');

    await p.locator('.next-step a').click();
    await p.locator('input[type=file][accept^="image"]').first().setInputFiles(PHOTOS + readdirSync(PHOTOS).find((f) => f.endsWith('.jpg')));
    await until(async () => /pa(y|id)/i.test(await p.locator('.next-step').innerText()), 'the payouts step next', 20_000);
    await t.audit('editor, photo');

    await p.locator('.next-step a').click();
    await p.getByRole('button', { name: 'Use the test bank account' }).click();
    await until(async () => /bookable/i.test(await p.locator('.next-step').innerText()), 'the editor saying bookable');
    await t.audit('editor, bookable');
    await p.locator('.next-step a').click();
    await until(async () => { const all = await p.locator('main').innerText(); return /You're bookable/.test(all) && /Get more bookings/.test(all); }, 'the profile showing "You\'re bookable" and "Get more bookings"');
    await t.audit('profile, bookable');
    const mine = (await t.me()).profiles ?? [];
    ok(mine.length === 1, `one profile for the new talent (got ${mine.length})`);
    t.noErrors(); await t.close();
  }
  const { admin } = await people(env);
  const r = await apiAs(env)(admin.id, '/admin/results');
  ok(r.onboarding.bookable >= 2, `Team results count both new talent as bookable (got ${JSON.stringify(r.onboarding)})`);
  same(r.onboarding.stuck?.price ?? 0, 0, 'nobody stuck on price');
}
