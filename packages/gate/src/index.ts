// Each deployed front end: /api/* goes to the shared API (service binding) and the rest is the front end's built
// files. Every response carries the security headers in headers.ts.
//
// Public pages (launch plan PRD-2). /p/:handle is a profile's own address: the app's page with that profile's
// title, description, preview tags (WhatsApp, Instagram, iMessage), canonical link and structured data put in, so
// search engines and link previews see the profile; the app then shows it. /s/p/:handle (the old share link) moves
// there. /robots.txt and /sitemap.xml list what may be found.
//
// Only a Worker with INDEXABLE = "1" (production) can be found: everywhere else every response says noindex, the
// page keeps its noindex tag and robots.txt turns everyone away. /api/* is never indexed.
import { SECURITY_HEADERS } from './headers.ts';

interface Env {
  ASSETS: { fetch(r: Request): Promise<Response> };
  API: { fetch(r: Request): Promise<Response> };
  BRAND_NAME?: string;
  INDEXABLE?: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const NOINDEX_TAG = /<meta name="robots" content="noindex"\s*\/?>\s*/;
const HANDLE = '([a-z0-9-]{1,80})';

interface Card {
  handle: string; name: string; headline: string; about?: string; avatarUrl: string | null; fromCents: number | null;
  rating: number | null; reviewCount: number;
}

/** The app's own page (index.html), as text. */
async function appPage(url: URL, env: Env): Promise<string> {
  return (await env.ASSETS.fetch(new Request(`${url.origin}/index.html`))).text();
}

/** A profile's page: the app, with what search engines and link previews read put in its head. */
async function profilePage(url: URL, handle: string, env: Env): Promise<Response> {
  const brand = env.BRAND_NAME ?? 'Tampa talent';
  const [r, page] = await Promise.all([env.API.fetch(new Request(`${url.origin}/api/profiles/${encodeURIComponent(handle)}`)), appPage(url, env)]);
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' };
  if (!r.ok) return new Response(page.replace(/<title>[^<]*<\/title>/, `<title>Not found · ${esc(brand)}</title>`), { status: 404, headers });
  const p = (await r.json()) as Card;
  const self = `${url.origin}/p/${encodeURIComponent(p.handle ?? handle)}`;
  const bits = [p.fromCents ? `From $${Math.round(p.fromCents / 100).toLocaleString('en-US')}` : null,
    p.rating && p.reviewCount ? `${p.rating.toFixed(1)}★ from ${p.reviewCount} ${p.reviewCount === 1 ? 'booking' : 'bookings'}` : null, p.headline].filter(Boolean).join(' · ');
  const title = `${p.name}: ${p.headline}`;
  const img = p.avatarUrl ? new URL(p.avatarUrl, url.origin).toString() : '';
  const data = {
    '@context': 'https://schema.org', '@type': 'ProfessionalService', name: p.name, description: p.about || p.headline, url: self,
    ...(img ? { image: img } : {}),
    ...(p.fromCents ? { priceRange: `From $${Math.round(p.fromCents / 100)}` } : {}),
    ...(p.rating && p.reviewCount ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: p.rating.toFixed(1), reviewCount: p.reviewCount, bestRating: 5 } } : {}),
  };
  const head = `<meta name="description" content="${esc(bits)}">
<link rel="canonical" href="${esc(self)}">
<meta property="og:type" content="profile"><meta property="og:site_name" content="${esc(brand)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(bits)}">
<meta property="og:url" content="${esc(self)}">${img ? `\n<meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="640"><meta property="og:image:height" content="640">` : ''}
<meta name="twitter:card" content="summary">
<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
`;
  const html = page.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)} · ${esc(brand)}</title>`).replace('</head>', `${head}</head>`);
  return new Response(html, { headers });
}

function robots(url: URL, open: boolean): Response {
  const body = open ? `User-agent: *\nDisallow: /api/\nAllow: /\n\nSitemap: ${url.origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

async function sitemap(url: URL, env: Env): Promise<Response> {
  const r = await env.API.fetch(new Request(`${url.origin}/api/sitemap`));
  const list = r.ok ? ((await r.json()) as { handles: string[] }).handles : [];
  const loc = (path: string) => `<url><loc>${esc(url.origin + path)}</loc></url>`;
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[loc('/'), ...list.map((h) => loc(`/p/${encodeURIComponent(h)}`))].join('\n')}\n</urlset>\n`;
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const open = env.INDEXABLE === '1';
    const path = url.pathname;
    const prof = new RegExp(`^/p/${HANDLE}/?$`).exec(path);
    const oldShare = new RegExp(`^/s/p/${HANDLE}/?$`).exec(path);
    let res: Response;
    if (oldShare) res = Response.redirect(`${url.origin}/p/${oldShare[1]}`, 301);
    else if (prof) res = await profilePage(url, prof[1]!, env);
    else if (path === '/robots.txt') res = robots(url, open);
    else if (path === '/sitemap.xml') res = open ? await sitemap(url, env) : new Response('Not found', { status: 404 });
    else if (path.startsWith('/api/')) res = await env.API.fetch(req);
    else res = await env.ASSETS.fetch(req);
    let out = new Response(res.body, res);
    if ((out.headers.get('content-type') ?? '').startsWith('text/html') && open) {
      // The built page says noindex (safe wherever it's served without this Worker); the live site takes it out.
      out = new Response((await out.text()).replace(NOINDEX_TAG, ''), out);
    }
    if (!open || path.startsWith('/api/') || out.status >= 400) out.headers.set('x-robots-tag', 'noindex, nofollow');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },
};
