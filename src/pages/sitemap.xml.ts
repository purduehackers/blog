import type { APIRoute } from "astro";
import { loadBlogPosts } from "../lib/blog-posts";
import { cachePublicContent, listingTag } from "../lib/admin/content-cache";
import { listingRevision } from "../lib/admin/revision";
import { renderSitemap, sitemapUrls } from "../lib/seo";

export const prerender = false;

export const GET: APIRoute = async ({ site }) => {
  const { posts, unavailable } = await loadBlogPosts(true);
  // Avoid caching a partial list that drops every imported edition.
  if (unavailable) {
    return new Response("Sitemap temporarily unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "300" },
    });
  }
  const xml = renderSitemap(sitemapUrls(posts, site ?? undefined));
  const response = new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
  cachePublicContent(response.headers, listingTag);
  response.headers.set("X-Newsletter-Revision", listingRevision(posts));
  return response;
};

export const HEAD = GET;
