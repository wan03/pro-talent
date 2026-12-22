#!/usr/bin/env node
// The browser walk-throughs, as tests: each flow drives the built app in Chrome, checks what the screens show and
// what the API holds, runs axe on the screens it passes, and fails on any page error. Then every screen is checked
// with axe as each kind of person (scripts/axe-screens.mjs). Any failure exits non-zero.
//
//   npm run build:pro && npm run e2e              starts its own API and gate (fresh demo data), stops them after
//   npm run e2e -- money signin                   only these flows (the accessibility walk runs only with no names)
//   E2E_BASE=http://localhost:8796 E2E_API=http://localhost:8787 npm run e2e    against a stack already running
// Needs Chrome (CHROME=/path/to/chrome; default /usr/bin/google-chrome).
import { spawnSync } from 'node:child_process';
import { Failure, launch, page } from './lib.mjs';
import { startStack } from './stack.mjs';
import * as signin from './flows/signin.mjs';
import * as onboard from './flows/onboard.mjs';
import * as money from './flows/money.mjs';
import * as cancel from './flows/cancel.mjs';
import * as yourdata from './flows/yourdata.mjs';
import * as lessons from './flows/lessons.mjs';
import * as reports from './flows/reports.mjs';
import * as teampeople from './flows/teampeople.mjs';

const FLOWS = [money, cancel, lessons, onboard, yourdata, reports, teampeople, signin];
const pick = process.argv.slice(2);
const flows = pick.length ? FLOWS.filter((f) => pick.includes(f.name)) : FLOWS;
if (pick.length && flows.length !== pick.length) { console.error(`unknown flow; flows are: ${FLOWS.map((f) => f.name).join(', ')}`); process.exit(2); }

let stack = null;
const env = process.env.E2E_BASE ? { base: process.env.E2E_BASE, api: process.env.E2E_API ?? 'http://localhost:8787' } : (stack = await startStack());
const stop = () => stack?.stop();
process.on('SIGINT', () => { stop(); process.exit(130); });

const browser = await launch();
const results = [];
try {
  for (const f of flows) {
    const t0 = Date.now();
    try {
      await f.run({ env, browser, page });
      results.push([f.name, 'ok', Date.now() - t0]);
    } catch (e) {
      results.push([f.name, e instanceof Failure ? e.message : (e.stack ?? String(e)).split('\n').slice(0, 4).join('\n'), Date.now() - t0]);
    }
  }
} finally { await browser.close(); }

if (!pick.length) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [new URL('../scripts/axe-screens.mjs', import.meta.url).pathname], { env: { ...process.env, BASE: env.base, API: env.api }, encoding: 'utf8' });
  results.push(['every screen, axe', r.status === 0 ? 'ok' : (r.stdout + r.stderr).trim().split('\n').slice(-8).join('\n'), Date.now() - t0]);
}
stop();

for (const [n, res, ms] of results) console.log(`${res === 'ok' ? 'ok  ' : 'FAIL'} ${n} (${(ms / 1000).toFixed(1)} s)${res === 'ok' ? '' : `\n     ${res.replace(/\n/g, '\n     ')}`}`);
const failed = results.filter((r) => r[1] !== 'ok').length;
console.log(failed ? `${failed} of ${results.length} failed` : `all ${results.length} passed`);
process.exit(failed ? 1 : 0);
