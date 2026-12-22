import { describe, expect, it } from 'vitest';
import * as main from '../src/index.ts';
import { CSP } from '../src/headers.ts';

const gate = main.default;

const env = (profile?: object) => ({
  BRAND_NAME: 'TampaTalent Pro',
  ASSETS: { fetch: async () => new Response('<!doctype html><title>x</title>', { headers: { 'content-type': 'text/html' } }) },
  API: { fetch: async (r: Request) => (new URL(r.url).pathname.startsWith('/api/profiles/') && profile ? Response.json(profile) : Response.json({ ok: true })) },
});

describe('gate', () => {
  it('the main module exports only the handler (Workers reads every export as an entry point)', () => {
    expect(Object.keys(main)).toEqual(['default']);
  });
  it('pages, the API and share pages all carry the security headers', async () => {
    const e = env({ name: 'DJ Mango', headline: 'Club sets', avatarUrl: null, fromCents: 27900, rating: 4.9, reviewCount: 12 });
    for (const path of ['/', '/api/me', '/s/p/dj-mango']) {
      const r = await gate.fetch(new Request(`https://example.com${path}`), e);
      expect(r.headers.get('content-security-policy'), path).toBe(CSP);
      expect(r.headers.get('strict-transport-security'), path).toContain('max-age=31536000');
      expect(r.headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(r.headers.get('x-frame-options'), path).toBe('DENY');
      expect(r.headers.get('referrer-policy'), path).toBe('strict-origin-when-cross-origin');
      expect(r.headers.get('x-robots-tag'), path).toContain('noindex');
    }
  });
  it('the policy allows nothing from other sites and no inline scripts', () => {
    expect(CSP).toContain("script-src 'self'");
    expect(CSP).not.toMatch(/unsafe-inline|unsafe-eval|https?:\/\//);
    expect(CSP).toContain("frame-ancestors 'none'");
  });
  it('the share page needs no script: it opens the profile with a meta refresh, names escaped', async () => {
    const r = await gate.fetch(new Request('https://example.com/s/p/dj-mango'), env({ name: 'DJ <Mango>', headline: 'x', avatarUrl: null, fromCents: null, rating: null, reviewCount: 0 }));
    const html = await r.text();
    expect(html).not.toContain('<script');
    expect(html).toContain('http-equiv="refresh"');
    expect(html).toContain('DJ &lt;Mango&gt;');
  });
});
