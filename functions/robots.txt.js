/**
 * TenZora SEO — GET /robots.txt with a per-deployment Sitemap line.
 * The static public/robots.txt remains the fallback snapshot (production
 * host); this handler rewrites its Sitemap host to SITE_URL so dpdns
 * testing points crawlers at the dpdns sitemap and production at
 * tenzoraonline.cv. Any failure falls through to the static file.
 */
import { resolveSiteUrl } from './_lib/seo-catalog.js';
import { rewriteSitemapHosts } from './_lib/sitemap.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();
  try {
    const res = await context.next();
    if (res.status !== 200) return res;
    const body = await res.text();
    const rewritten = rewriteSitemapHosts(body, resolveSiteUrl(env, request.url));
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('etag');
    headers.set('Content-Type', 'text/plain; charset=UTF-8');
    return new Response(request.method === 'HEAD' ? null : rewritten, { status: 200, headers });
  } catch {
    return context.next();
  }
}
