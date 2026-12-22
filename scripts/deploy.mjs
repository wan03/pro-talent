#!/usr/bin/env node
// Releases (ENV-3): deploy the API Worker, then the Pro gate Worker, to staging or production, each version tagged
// with the git commit so `wrangler deployments list` and `wrangler rollback` name exactly what runs. Then checks the
// site answers. A database change runs when the new API first starts, after the Durable Object marks a restore
// point (Team → Health → Backups), so there is always a point from just before it (docs/runbooks.md).
//
//   node scripts/deploy.mjs staging [--dry-run]       builds, deploys, checks (needs `wrangler login` or a token)
//   node scripts/deploy.mjs production                only from CI (the Deploy workflow, after the repository owner approves it there)
//   SITE_URL=https://… is checked after deploying; without it the check is skipped and said so.
//
// --dry-run bundles both Workers without uploading anything (no Cloudflare account needed).
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = new URL('..', import.meta.url).pathname;
const [target, ...flags] = process.argv.slice(2);
const dry = flags.includes('--dry-run');
const fail = (why) => { console.error(`deploy: ${why}`); process.exit(1); };
if (!['staging', 'production'].includes(target)) fail('say where: staging or production');

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
if (git('status', '--porcelain') && !dry) fail('uncommitted changes: a release is exactly one commit, so commit or stash first');
if (target === 'production' && !process.env.CI && !dry) fail('production deploys run only from CI (the Deploy workflow), where the checks ran first');
const sha = git('rev-parse', 'HEAD');
// Wrangler's tag and message: the commit, and its first line (shortened).
const message = `${sha.slice(0, 7)} ${git('log', '-1', '--format=%s')}`.slice(0, 100);

const run = (what, cmd, args, cwd = ROOT) => {
  console.log(`\n== ${what}`);
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: process.env });
  if (r.status !== 0) fail(`${what} failed (exit ${r.status})`);
};

run('build the app', 'npm', ['run', 'build:pro']);
run('check the production API bundle carries no demo parts', 'npm', ['run', 'check:prod']);
const deploy = (dir) => ['wrangler', 'deploy', '--env', target, '--tag', sha, '--message', message, ...(dry ? ['--dry-run', '--outdir', `${ROOT}.wrangler/dry/${dir.replace('/', '-')}`] : [])];
// The API first: the gate calls it through its service binding, so it must be there before the gate changes.
run(`API Worker → ${target}${dry ? ' (dry run)' : ''}`, 'npx', deploy('packages/api'), `${ROOT}packages/api`);
run(`Pro gate Worker → ${target}${dry ? ' (dry run)' : ''}`, 'npx', deploy('apps/pro'), `${ROOT}apps/pro`);

if (dry) { console.log(`\ndry run done: ${message}`); process.exit(0); }
const site = process.env.SITE_URL;
if (!site) { console.log(`\ndeployed ${message}. SITE_URL not set: no live check.`); process.exit(0); }
// The live check: the app's page and the API through the gate, retried while the new version spreads.
for (let i = 0; i < 10; i++) {
  try {
    const [page, meta] = await Promise.all([fetch(site), fetch(new URL('/api/meta', site))]);
    if (page.ok && meta.ok && (await meta.json()).radiusMi) { console.log(`\ndeployed ${message}: ${site} answers`); process.exit(0); }
  } catch { /* not yet */ }
  await new Promise((r) => setTimeout(r, 3000));
}
fail(`deployed ${message}, but ${site} isn't answering: see the runbook "A bad deploy" (wrangler rollback)`);
