#!/usr/bin/env node
// Keeps the repo fit to be public.
//
//   node scripts/check-public.mjs --staged         added lines in the staged change (pre-commit hook)
//   node scripts/check-public.mjs --message <file> a commit message (commit-msg hook)
//   node scripts/check-public.mjs --all            every tracked file (CI; lists what is still to clean up)
//   node scripts/check-public.mjs --commits <rev>  author, committer and message of commits since CUTOFF (CI)
//
// What a public repo must not carry: links to agent sessions or private artifacts, paths on someone's machine,
// private tooling names and ids, secrets or hashes of secrets, private email addresses.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const CUTOFF = '2026-12-22T16:00:00Z';
const CONTENT = [
  [/claude\.ai\/(code|artifact|chat|project)/, 'link to a private Claude session or artifact'],
  [/(?<![\w.])(~|\/home\/[^/\s]+)\/[A-Za-z]/, 'path on a local machine'],
  [/[Mm]ind[Bb]oost|brain-voice|\bcap-[0-9a-f]{12}\b|\bcont-[0-9a-f]{12}\b|\bimp-[0-9a-f]{12}\b/, 'private tooling name or id'],
  [/"[A-Z_]*(SHA256|SECRET|TOKEN|KEY|PASSWORD)[A-Z_]*"\s*:\s*"[^"]{8,}"/, 'secret or secret hash in config (use a Wrangler secret)'],
  [/\b(sk|rk)_(live|test)_[0-9A-Za-z]{10,}|\bwhsec_[0-9A-Za-z]{10,}|\bre_[0-9A-Za-z]{20,}/, 'API key'],
  [/\.(?!someone\.|<account>\.)[a-z0-9-]+\.workers\.dev\b/, 'a Cloudflare account\'s workers.dev name (read it from the page\'s address or a setting)'],
  [/[A-Za-z0-9._%+-]+@(?!example\.(com|org|net)\b|users\.noreply\.github\.com\b|noreply\.anthropic\.com\b)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[a-z]{2,}/, 'email address (use example.com)'],
];
const MESSAGE = [
  [/claude\.ai\/code\/session/, 'link to an agent session'],
  [/\bclaude-session:/i, 'agent session trailer'],
  [/(?<![\w.])(~|\/home\/[^/\s]+)\/[A-Za-z]/, 'path on a local machine'],
];
const IDENTITY = /\.(local|localdomain|lan|internal)>$|mindboost|\bMB session\b/i;
const SKIP = /(^|\/)package-lock\.json$|^scripts\/check-public\.mjs$/;

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 << 20 });
const out = [];
const check = (where, text, rules) => {
  for (const line of text.split('\n')) for (const [re, what] of rules) if (re.test(line)) out.push(`${where}: ${what}: ${line.trim().slice(0, 140)}`);
};

const [mode, arg] = process.argv.slice(2);
if (mode === '--staged') {
  let file = '';
  for (const line of git('diff', '--cached', '-U0', '--no-color').split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice(6);
    else if (line.startsWith('+') && !SKIP.test(file)) check(file, line.slice(1), CONTENT);
  }
} else if (mode === '--message') {
  check('commit message', readFileSync(arg, 'utf8').split('\n').filter((l) => !l.startsWith('#')).join('\n'), MESSAGE);
} else if (mode === '--all') {
  for (const f of git('ls-files').split('\n').filter((f) => f && !SKIP.test(f))) {
    let text; try { text = readFileSync(f, 'utf8'); } catch { continue; }
    if (text.includes('\u0000')) continue;
    text.split('\n').forEach((l, i) => check(`${f}:${i + 1}`, l, CONTENT));
  }
} else if (mode === '--commits') {
  const log = git('log', '--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%B%x01', `--since=${CUTOFF}`, arg ?? 'HEAD');
  for (const rec of log.split('\x01').map((r) => r.trim()).filter(Boolean)) {
    const [sha, author, committer, body] = rec.split('\x00');
    for (const [who, id] of [['author', author], ['committer', committer]]) if (IDENTITY.test(id)) out.push(`${sha.slice(0, 10)}: ${who} ${id} is not a public identity`);
    check(sha.slice(0, 10), body, MESSAGE);
  }
} else {
  console.error('usage: check-public.mjs --staged | --message <file> | --all | --commits <rev>'); process.exit(2);
}
for (const o of out) console.log(o);
if (out.length) { console.log(`\n${out.length} problem(s). The repo is kept fit to publish: see README.md, "Public repo".`); process.exit(1); }
