import { describe, expect, it } from 'vitest';
import * as main from '../src/index.ts';
import { CSP } from '../src/headers.ts';

const gate = main.default;

const PAGE = '<!doctype html><html><head>\n<meta name="robots" content="noindex" />\n<title>TampaTalent Pro</title>\n<script src="/theme.js"></script></head><body><div id="app"></div></body></html>';
const env = (profile?: object, indexable = false) => ({
  BRAND_NAME: 'TampaTalent Pro',
  ...(indexable ? { INDEXABLE: '1' } : {}),
  ASSETS: { fetch: async () => new Response(PAGE, { headers: { 'content-type': 'text/html' } }) },
  API: {
    fetch: async (r: Request) => {
      const path = new URL(r.url).pathname;
      if (path === '/api/sitemap') return Response.json({ handles: ['dj-mango', 'sam-sax'] });
      if (path.startsWith('/api/profiles/')) return profile ? Response.json(profile) : Response.json({ error: 'not_found' }, { status: 404 });
      return Response.json({ ok: true });
    },
  },
});
const MANGO = { handle: 'dj-mango', name: 'DJ Mango', headline: 'Club sets', about: 'Ten years in Ybor.', avatarUrl: '/photos/m.jpg', fromCents: 27900, rating: 4.9, reviewCount: 12 };
const at = (path: string, e: ReturnType<typeof env>) => gate.fetch(new Request(`https://example.com${path}`), e);

describe('gate', () => {
  it('the main module exports only the handler (Workers reads every export as an entry point)', () => {
    expect(Object.keys(main)).toEqual(['default']);
  });
  it('pages, the API and share pages all carry the security headers', async () => {
    const e = env(MANGO);
    for (const path of ['/', '/api/me', '/p/dj-mango']) {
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
  it("a profile's own address is the app with the profile's title, preview tags, canonical link and structured data", async () => {
    const r = await at('/p/dj-mango', env(MANGO));
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('<title>DJ Mango: Club sets · TampaTalent Pro</title>');
    expect(html).toContain('<meta property="og:title" content="DJ Mango: Club sets">');
    expect(html).toContain('<meta property="og:image" content="https://example.com/photos/m.jpg">');
    expect(html).toContain('<link rel="canonical" href="https://example.com/p/dj-mango">');
    expect(html).toContain('From $279 · 4.9★ from 12 bookings · Club sets');
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]!);
    expect(ld).toMatchObject({ '@type': 'ProfessionalService', name: 'DJ Mango', description: 'Ten years in Ybor.', aggregateRating: { ratingValue: '4.9', reviewCount: 12 } });
    expect(html).toContain('<div id="app">'); // the app still runs on it
  });
  it('names are escaped, and structured data cannot close its own tag', async () => {
    const html = await (await at('/p/dj-mango', env({ ...MANGO, name: 'DJ <Mango>', about: '</script><script>alert(1)</script>' }))).text();
    expect(html).toContain('DJ &lt;Mango&gt;');
    expect(html).not.toContain('</script><script>alert');
    expect([...html.matchAll(/<script/g)].length).toBe(2); // theme.js and the structured data, nothing else
  });
  it('no rating is claimed without reviews; an unknown profile is a 404 that is never indexed', async () => {
    const html = await (await at('/p/dj-mango', env({ ...MANGO, rating: null, reviewCount: 0 }))).text();
    expect(html).not.toContain('aggregateRating');
    const r = await at('/p/nobody', env(undefined, true));
    expect(r.status).toBe(404);
    expect(r.headers.get('x-robots-tag')).toContain('noindex');
  });
  it('the old share links move to the profile address', async () => {
    const r = await at('/s/p/dj-mango', env(MANGO));
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('https://example.com/p/dj-mango');
  });
  it('anywhere but the live site, nothing can be found: noindex everywhere and robots.txt turns everyone away', async () => {
    const e = env(MANGO);
    for (const path of ['/', '/p/dj-mango']) {
      const r = await at(path, e);
      expect(r.headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
      expect(await r.text(), path).toContain('<meta name="robots" content="noindex"');
    }
    expect(await (await at('/robots.txt', e)).text()).toBe('User-agent: *\nDisallow: /\n');
    expect((await at('/sitemap.xml', e)).status).toBe(404);
  });
  it('the live site (INDEXABLE=1) can be found: pages open, the API never, robots.txt points at the sitemap', async () => {
    const e = env(MANGO, true);
    for (const path of ['/', '/p/dj-mango']) {
      const r = await at(path, e);
      expect(r.headers.get('x-robots-tag'), path).toBeNull();
      expect(await r.text(), path).not.toContain('noindex');
      expect(r.headers.get('content-security-policy'), path).toBe(CSP);
    }
    expect((await at('/api/me', e)).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const robots = await (await at('/robots.txt', e)).text();
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toContain('Sitemap: https://example.com/sitemap.xml');
    const map = await at('/sitemap.xml', e);
    expect(map.headers.get('content-type')).toContain('application/xml');
    const xml = await map.text();
    expect(xml).toContain('<loc>https://example.com/</loc>');
    expect(xml).toContain('<loc>https://example.com/p/dj-mango</loc>');
    expect(xml).toContain('<loc>https://example.com/p/sam-sax</loc>');
  });
});
