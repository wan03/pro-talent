// Builds the production API locally (wrangler --dry-run: nothing is uploaded) and fails if any part of the demo is in
// it: its routes, the person switcher, or the fictional people. Run: node scripts/check-prod-bundle.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = mkdtempSync(join(tmpdir(), 'tt-prod-'));
try {
  execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--env', 'production', '--outdir', out], { cwd: 'packages/api', stdio: 'pipe' });
  const code = readdirSync(out).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, f), 'utf8')).join('\n');
  const banned = ['/api/demo/', '/api/admin/demo/reset', '/api/admin/money/clock', '/api/admin/outbox', 'x-demo-account', 'tt_demo',
    'Demo: team (admin)', 'hiring in Tampa', 'buildSeed'];
  const found = banned.filter((b) => code.includes(b));
  if (found.length) { console.error(`The production build still has demo parts: ${found.join(', ')}`); process.exit(1); }
  console.log(`production build ok: ${Math.round(code.length / 1024)} KiB, no demo parts`);
} finally { rmSync(out, { recursive: true, force: true }); }
