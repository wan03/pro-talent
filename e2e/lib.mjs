// Shared by the e2e flows: a browser page per screen size, axe on every screen that matters, failures that stop
// the run, and the demo helpers (demo people, the team outbox for sign-in codes).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
export const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
export const SIZES = { desk: { viewport: { width: 1280, height: 900 }, colorScheme: 'light' }, phone: { viewport: { width: 390, height: 844 }, colorScheme: 'dark' } };

export class Failure extends Error {}
/** A day 30 to 330 days ahead, so runs against the same stack don't book the same talent on the same day twice. */
export const laterDay = () => new Date(Date.now() + (30 + Math.floor(Math.random() * 300)) * 864e5).toISOString().slice(0, 10);
export function ok(cond, what) { if (!cond) throw new Failure(what); }
export function same(got, want, what) { if (got !== want) throw new Failure(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`); }

export const launch = () => chromium.launch({ executablePath: CHROME, headless: true });

/** Wait until fn() is truthy (it may be async), or fail saying what we waited for. */
export async function until(fn, what, ms = 10_000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e; } await new Promise((r) => setTimeout(r, 150)); }
  throw new Failure(`timed out waiting for ${what}${last instanceof Error ? ` (${last.message})` : ''}`);
}

/** Request a booking on a later day, trying another day when the talent is already busy (demo talent have bookings). */
export async function book(call, who, body, near = 'near=27.9506,-82.4572') {
  for (let i = 0; i < 8; i++) {
    const r = await call(who, `/bookings?${near}`, { json: { ...body, eventDate: laterDay() }, allow: true });
    if (r?.error !== 'date_busy') { ok(r?.id, `booking request: ${JSON.stringify(r)}`); return r; }
  }
  throw new Failure('no free day found in 8 tries');
}

/** The test's API helper: calls the API directly as a demo person. */
export function apiAs(env) {
  const call = async (who, path, init = {}) => {
    const headers = { ...(who ? { 'x-demo-account': who } : {}), ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}) };
    const method = init.method ?? (init.json !== undefined ? 'POST' : 'GET');
    const r = await fetch(`${env.api}/api${path}`, { method, headers, body: init.json !== undefined ? JSON.stringify(init.json) : undefined });
    const body = await r.json().catch(() => null);
    if (!r.ok && !init.allow) throw new Failure(`${method} ${path} → ${r.status} ${JSON.stringify(body)}`);
    return body;
  };
  return call;
}

export async function people(env) {
  const all = await apiAs(env)(null, '/demo/accounts');
  const find = (test, what) => { const a = all.find(test); ok(a, `demo person missing: ${what}`); return a; };
  return {
    all,
    admin: find((a) => a.displayName.includes('team (admin)'), 'team admin'),
    hirer: find((a) => a.displayName.includes('hiring in Tampa'), 'Tampa hirer'),
  };
}

/** The newest sign-in code sent to this address (the team outbox, while no email sender is connected). */
export async function codeFor(env, email, since = 0) {
  const { admin } = await people(env);
  const mail = await until(async () => (await apiAs(env)(admin.id, '/admin/outbox'))
    .find((m) => m.to === email.toLowerCase() && Date.parse(m.at) >= since - 1000),
    `a code for ${email} (none came: if this stack has sent more than 20 codes this hour or 50 today from this machine, the per-network limit stopped it; run on a fresh stack)`);
  return /\b(\d{6})\b/.exec(mail.body)[1];
}

/** A page at one size, with page errors and console errors collected (expected 4xx answers aside). */
export async function page(browser, env, size) {
  const ctx = await browser.newContext(SIZES[size]);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) errors.push(m.text()); });
  await p.goto(`${env.base}/?near=tampa`);
  await p.evaluate(() => localStorage.setItem('tt.tour', '1'));
  const t = {
    p, ctx, size, errors,
    /** Go to a route and wait for the app to draw it. */
    async open(route) { await p.goto(`${env.base}/?near=tampa#${route}`); await p.reload(); await p.waitForLoadState('networkidle'); },
    async signInAs(id) { await p.evaluate(async (id) => fetch(`/api/demo/login/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), id); },
    async me() { return p.evaluate(async () => (await (await fetch('/api/me')).json()).account ?? null); },
    /** axe, WCAG 2 A and AA: any violation fails. */
    async audit(label) {
      await p.waitForLoadState('networkidle');
      await p.evaluate(AXE);
      const v = await p.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa'] })).violations.map((x) => `${x.id} (${x.nodes.length}: ${x.nodes[0].target})`));
      ok(!v.length, `axe on "${label}" (${size}): ${v.join('; ')}`);
    },
    noErrors() { ok(!errors.length, `errors on the page (${size}): ${errors.slice(0, 5).join(' | ')}`); },
    close: () => ctx.close(),
  };
  return t;
}
