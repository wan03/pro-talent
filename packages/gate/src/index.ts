// Each deployed front end: /api/* goes to the shared API (service binding) and the rest is the front end's built
// files. /s/p/:handle is a profile's share link: a small page with the preview tags WhatsApp, Instagram and
// iMessage read (name, line, picture), which then opens the profile. Every response says noindex until launch and
// carries the security headers in headers.ts.
import { SECURITY_HEADERS } from './headers.ts';

interface Env {
  ASSETS: { fetch(r: Request): Promise<Response> };
  API: { fetch(r: Request): Promise<Response> };
  BRAND_NAME?: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface Card { name: string; headline: string; avatarUrl: string | null; fromCents: number | null; rating: number | null; reviewCount: number }

/** The share page for one profile: preview tags first, then straight on to the profile itself. */
async function sharePage(url: URL, handle: string, env: Env): Promise<Response> {
  const brand = env.BRAND_NAME ?? 'Tampa talent';
  const target = `${url.origin}/?near=tampa#/p/${encodeURIComponent(handle)}`;
  const r = await env.API.fetch(new Request(`${url.origin}/api/profiles/${encodeURIComponent(handle)}?near=tampa`));
  if (!r.ok) return Response.redirect(`${url.origin}/`, 302);
  const p = (await r.json()) as Card;
  const bits = [p.fromCents ? `From $${Math.round(p.fromCents / 100).toLocaleString('en-US')}` : null, p.rating ? `${p.rating.toFixed(1)}★ from ${p.reviewCount} bookings` : null, `Book on ${brand}`].filter(Boolean).join(' · ');
  const title = `${p.name}: ${p.headline}`;
  const img = p.avatarUrl ? new URL(p.avatarUrl, url.origin).toString() : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(brand)}</title>
<meta property="og:type" content="profile"><meta property="og:site_name" content="${esc(brand)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(bits)}">
${img ? `<meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="640"><meta property="og:image:height" content="640">` : ''}
<meta property="og:url" content="${esc(url.toString())}"><meta name="twitter:card" content="summary">
<meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${esc(target)}">
</head><body><p><a href="${esc(target)}">${esc(title)}</a></p></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const share = /^\/s\/p\/([a-z0-9-]{1,80})\/?$/.exec(url.pathname);
    const res = share ? await sharePage(url, share[1]!, env)
      : url.pathname.startsWith('/api/') ? await env.API.fetch(req) : await env.ASSETS.fetch(req);
    const out = new Response(res.body, res);
    out.headers.set('x-robots-tag', 'noindex, nofollow');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    return out;
  },
};
