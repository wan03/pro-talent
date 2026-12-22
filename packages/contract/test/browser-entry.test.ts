import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The front ends import the contract through '@tt/contract/core', which leaves out the request checks (zod):
// zod is ~100 KB in the browser and probes for eval, which the site's security policy refuses.
const root = join(import.meta.dirname, '../../..');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
  d.name === 'node_modules' || d.name === 'dist' ? [] : d.isDirectory() ? files(join(dir, d.name)) : /\.(ts|tsx)$/.test(d.name) ? [join(dir, d.name)] : []);

describe('browser code', () => {
  it("imports the contract only from '@tt/contract/core', never zod", () => {
    const front = [join(root, 'packages/ui/src'), ...readdirSync(join(root, 'apps')).map((a) => join(root, 'apps', a, 'src'))];
    const bad = front.flatMap(files).filter((f) => /['"]@tt\/contract['"]|from ['"]zod['"]/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
