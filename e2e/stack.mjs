// Starts the local stack for the e2e run: the API Worker (its Durable Objects in a fresh, empty folder, so the
// demo data is seeded anew) and the Pro gate Worker serving the built app (npm run build:pro first). Wrangler's
// local dev registry connects the gate's API binding to the API. Stops both, with everything they started.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;

function start(name, cwd, args) {
  const child = spawn('npx', ['wrangler', 'dev', ...args], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  return { name, child, log: () => log };
}

async function ready(url, procs, ms = 90_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const p of procs) if (p.child.exitCode !== null) throw new Error(`${p.name} exited:\n${p.log().slice(-2000)}`);
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`stack not ready at ${url}:\n${procs.map((p) => `--- ${p.name}\n${p.log().slice(-1500)}`).join('\n')}`);
}

/** Something already answering on a port means another stack is running: this run would test that one instead. */
async function taken(port) {
  try { await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1000) }); return true; } catch (e) { return e.name === 'TimeoutError'; }
}

export async function startStack({ apiPort = 8787, gatePort = 8796 } = {}) {
  for (const port of [apiPort, gatePort]) {
    if (await taken(port)) throw new Error(`port ${port} is in use: stop the running stack (dev:api, the Pro gate) first, or set E2E_BASE to test it`);
  }
  const state = mkdtempSync(join(tmpdir(), 'tt-e2e-'));
  const api = start('api', join(ROOT, 'packages/api'), ['--port', String(apiPort), '--inspector-port', String(apiPort + 1000), '--persist-to', state]);
  const gate = start('gate', join(ROOT, 'apps/pro'), ['--port', String(gatePort), '--inspector-port', String(gatePort + 1000)]);
  const stop = () => {
    for (const p of [gate, api]) { try { process.kill(-p.child.pid, 'SIGTERM'); } catch { /* already gone */ } }
    rmSync(state, { recursive: true, force: true });
  };
  try {
    await ready(`http://localhost:${apiPort}/api/demo/accounts`, [api, gate]);
    await ready(`http://localhost:${gatePort}/api/demo/accounts`, [api, gate]);
  } catch (e) { stop(); throw e; }
  return { base: `http://localhost:${gatePort}`, api: `http://localhost:${apiPort}`, stop };
}
