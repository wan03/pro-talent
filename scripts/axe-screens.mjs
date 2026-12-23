#!/usr/bin/env node
// Every screen, as each kind of person, on a desktop in light mode and a phone in dark mode, checked with axe
// (WCAG 2 A and AA). Fails on any violation, any console error, or a screen in the router this walk doesn't visit.
//
// Needs the local stack with its demo people (npm run dev:api, then the Pro gate: cd apps/pro && npx wrangler dev
// --port 8796) and a Chrome. Resets the demo data first.
//   BASE=http://localhost:8796 API=http://localhost:8787 CHROME=/usr/bin/google-chrome node scripts/axe-screens.mjs
// LANG=es walks it in Spanish. Either way, a phone screen must not scroll sideways (longer words are the usual cause).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const BASE = process.env.BASE ?? 'http://localhost:8796';
const API = process.env.API ?? 'http://localhost:8787';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const LANG = process.env.LANG === 'es' ? 'es' : 'en';
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const json = async (r) => { if (!r.ok) throw new Error(`${r.url}: ${r.status}`); return r.json(); };

// Start from the same data every time.
const people = await json(await fetch(`${API}/api/demo/accounts`));
const who = (test) => { const a = people.find(test); if (!a) throw new Error('demo person missing'); return a; };
const admin = who((a) => a.displayName.includes('team (admin)'));
const hirer = who((a) => a.displayName.includes('hiring in Tampa'));
const talent = who((a) => a.profiles.length > 0 && !a.displayName.includes('team'));
await json(await fetch(`${API}/api/admin/demo/reset`, { method: 'POST', headers: { 'x-demo-account': admin.id } }));
const as = (a, path) => fetch(`${API}/api${path}`, { headers: { 'x-demo-account': a.id } }).then(json);
const booking = (await as(hirer, '/bookings'))[0];
const thread = (await as(hirer, '/threads'))[0];
const anyProfile = (await json(await fetch(`${API}/api/sitemap`))).handles[0];
const own = talent.profiles[0];
const TABS = [...readFileSync(new URL('../packages/ui/src/edit-links.ts', import.meta.url), 'utf8').matchAll(/\['([a-z]+)', (?:t\()?'/g)].map((m) => m[1]);

const WALK = [
  [null, ['/', '/search?category=club-dj', `/p/${anyProfile}`, `/book/${anyProfile}`, '/join', '/signin', '/plans', '/gigs', '/legal', '/legal/terms', '/email-off']],
  [hirer, ['/', '/bookings', booking && `/bookings/${booking.id}`, '/inbox', thread && `/inbox/${thread.id}`, '/me', '/lists', '/payments', `/p/${anyProfile}`, `/book/${anyProfile}`, '/gigs']],
  [talent, [`/p/${own}`, ...TABS.map((t) => `/edit/${own}?tab=${t}`), '/bookings', '/inbox', '/me']],
  [admin, ['/results', '/reports', '/people', '/categories', '/verify', '/money', '/feedback', '/health', '/log']],
];

// Every screen the router knows must be in the walk.
const routed = [...readFileSync(new URL('../packages/ui/src/router.tsx', import.meta.url), 'utf8').matchAll(/case '([a-z-]+)'/g)].map((m) => m[1]);
const walked = new Set(WALK.flatMap(([, paths]) => paths.filter(Boolean).map((p) => p.split(/[/?]/)[1])));
const missing = routed.filter((r) => !walked.has(r));
if (missing.length) { console.error(`Screens in the router this walk never opens: ${missing.join(', ')}`); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
let problems = 0, checked = 0;
for (const [label, size, dark] of [['desktop light', { width: 1280, height: 900 }, false], ['phone dark', { width: 390, height: 844 }, true]]) {
  for (const [person, paths] of WALK) {
    const ctx = await browser.newContext({ viewport: size, colorScheme: dark ? 'dark' : 'light' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/the server responded with a status of 4\d\d/.test(m.text())) errors.push(m.text()); });
    await page.goto(`${BASE}/?near=tampa`);
    await page.evaluate((l) => { localStorage.setItem('tt.tour', '1'); localStorage.setItem('tt.lang', l); }, LANG);
    if (person) await page.evaluate((id) => fetch(`/api/demo/login/${id}`, { method: 'POST' }), person.id);
    for (const [i, path] of paths.filter(Boolean).entries()) {
      errors.length = 0;
      await page.goto(`${BASE}/?near=tampa&visit=${i}#${path}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(250);
      await page.evaluate(AXE);
      const found = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] })).violations
        .map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(' ')}`));
      const shown = await page.evaluate(() => document.documentElement.lang);
      if (shown !== LANG) found.push(`page language is ${shown}, not ${LANG}`);
      const wide = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        if (document.documentElement.scrollWidth <= w + 1) return null;
        const inScroller = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) return true; return false; };
        const el = [...document.querySelectorAll('body *')].find((e) => { const r = e.getBoundingClientRect(); return r.right > w + 1 && r.width > 0 && getComputedStyle(e).position !== 'fixed' && !inScroller(e); });
        return el ? `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ').join('.') : ''} "${(el.textContent ?? '').trim().slice(0, 40)}"` : 'something';
      });
      if (wide) found.push(`scrolls sideways: ${wide}`);
      checked++;
      const whoIs = person ? person.displayName : 'signed out';
      for (const f of [...found, ...errors.map((e) => `console: ${e}`)]) { problems++; console.log(`✗ ${label} · ${whoIs} · ${path} · ${f}`); }
    }
    await ctx.close();
  }
}
await browser.close();
console.log(`${checked} screen views checked in ${LANG === 'es' ? 'Spanish' : 'English'} (${routed.length} screens, 2 sizes): ${problems ? `${problems} problems` : 'no problems'}`);
process.exit(problems ? 1 : 0);
