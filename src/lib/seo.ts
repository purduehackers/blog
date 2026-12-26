import { parseMarkdownLink } from "./utils.ts";

export const SITE_ORIGIN = "https://blog.purduehackers.com";
export const PUBLISHER_NAME = "Purdue Hackers";
export const PUBLISHER_URL = "https://www.purduehackers.com/";
export const publisher = {
  "@type": "Organization",
  "@id": `${PUBLISHER_URL}#organization`,
  name: PUBLISHER_NAME,
  url: PUBLISHER_URL,
};

export interface SitemapPost {
  slug: string;
  data: {
    type?: "blog" | "vip-newsletter" | undefined;
    externalUrl?: string | undefined;
    pubDate: Date;
    updatedDate?: Date | undefined;
  };
}

export interface SitemapUrl {
  loc: string;
  lastmod?: string;
}

export interface BlogPostingInput {
  title: string;
  description: string;
  pubDate: Date;
  updatedDate?: Date | undefined;
  authors?: string[] | undefined;
  url: string;
  image?: string | undefined;
}

export function absoluteUrl(path: string, site: URL | string = SITE_ORIGIN) {
  return new URL(path, site).href;
}

export function postPath(post: SitemapPost) {
  const section =
    post.data.type === "vip-newsletter" ? "vip-newsletter" : "posts";
  return `/${section}/${post.slug}`;
}

export function sitemapUrls(
  posts: SitemapPost[],
  site: URL | string = SITE_ORIGIN,
): SitemapUrl[] {
  const urls: SitemapUrl[] = [
    { loc: absoluteUrl("/", site) },
    { loc: absoluteUrl("/vip-newsletter", site) },
  ];

  for (const post of posts) {
    // External entries are short redirects with a canonical on the author's site.
    if (post.data.externalUrl) continue;
    const lastmod = (post.data.updatedDate ?? post.data.pubDate).toISOString();
    urls.push({
      loc: absoluteUrl(postPath(post), site),
      lastmod,
    });
  }

  return urls;
}

export function renderSitemap(urls: SitemapUrl[]) {
  const body = urls
    .map((url) => {
      const lastmod = url.lastmod
        ? `\n    <lastmod>${escapeXml(url.lastmod)}</lastmod>`
        : "";
      return `  <url>\n    <loc>${escapeXml(url.loc)}</loc>${lastmod}\n  </url>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function blogPostingJsonLd(input: BlogPostingInput) {
  const authors = (input.authors ?? [])
    .map((author) => parseMarkdownLink(author).author)
    .filter((name) => name && name !== "Unknown")
    .map((name) => ({ "@type": "Person", name }));

  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: input.title,
    description: input.description,
    datePublished: input.pubDate.toISOString(),
    url: input.url,
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": input.url,
    },
    publisher,
    isPartOf: { "@type": "Blog", "@id": `${SITE_ORIGIN}/#blog`, name: "Purdue Hackers Blog" },
  };

  if (input.updatedDate) jsonLd.dateModified = input.updatedDate.toISOString();
  if (authors.length === 1) jsonLd.author = authors[0];
  if (authors.length > 1) jsonLd.author = authors;
  if (input.image) jsonLd.image = input.image;

  return jsonLd;
}

export function serializeJsonLd(data: unknown) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
