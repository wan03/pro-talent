import { describe, expect, it } from 'vitest';
import { frontendUrl } from '../src/admin.tsx';

// Invite links name the sibling site of the same environment, read from the page's own address, so no account
// name is written into the code.
describe('frontendUrl', () => {
  it('uses the dev ports locally', () => {
    expect(frontendUrl('artist', 'localhost', 'http://localhost:5174')).toBe('http://localhost:5175/');
  });
  it('keeps the environment and account of the page it is on', () => {
    expect(frontendUrl('pro', 'tampa-talent-pro-staging.someone.workers.dev', '')).toBe('https://tampa-talent-pro-staging.someone.workers.dev/');
    expect(frontendUrl('artist', 'tampa-talent-pro.someone.workers.dev', '')).toBe('https://tampa-talent-artist.someone.workers.dev/');
    expect(frontendUrl('pro', 'tampa-talent-pro-prod.someone.workers.dev', '')).toBe('https://tampa-talent-pro-prod.someone.workers.dev/');
  });
  it('stays on a custom domain', () => {
    expect(frontendUrl('pro', 'example.com', 'https://example.com')).toBe('https://example.com/');
  });
});
