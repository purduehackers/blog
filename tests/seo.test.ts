import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  blogPostingJsonLd,
  postPath,
  renderSitemap,
  serializeJsonLd,
  sitemapUrls,
} from "../src/lib/seo.ts";

test("robots.txt allows search and AI crawlers and points at the sitemap", async () => {
  const robots = await readFile(
    new URL("../public/robots.txt", import.meta.url),
    "utf8",
  );
  for (const agent of [
    "User-agent: *",
    "User-agent: GPTBot",
    "User-agent: OAI-SearchBot",
    "User-agent: ClaudeBot",
    "User-agent: PerplexityBot",
    "User-agent: Google-Extended",
  ]) {
    assert.match(
      robots,
      new RegExp(`^${agent.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"),
    );
  }
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Disallow: \/admin$/m);
  assert.match(robots, /^Disallow: \/unsubscribe$/m);
  assert.match(robots, /^Disallow: \/rate$/m);
  assert.match(
    robots,
    /^Sitemap: https:\/\/blog\.purduehackers\.com\/sitemap\.xml$/m,
  );
});

test("sitemap includes published posts and omits utility routes", () => {
  const urls = sitemapUrls(
    [
      {
        slug: "hello",
        data: {
          type: "blog",
          pubDate: new Date("2022-10-19T00:00:00.000Z"),
        },
      },
      {
        slug: "collective-soul",
        data: {
          type: "vip-newsletter",
          pubDate: new Date("2025-03-12T00:00:00.000Z"),
          updatedDate: new Date("2025-03-13T00:00:00.000Z"),
        },
      },
      {
        slug: "21433352-2789-48c5-8f63-1bb992b1b63c",
        data: {
          type: "blog",
          pubDate: new Date("2026-11-12T00:00:00.000Z"),
        },
      },
    ],
    "https://blog.purduehackers.com",
  );

  assert.deepEqual(
    urls.map((url) => url.loc),
    [
      "https://blog.purduehackers.com/",
      "https://blog.purduehackers.com/vip-newsletter",
      "https://blog.purduehackers.com/posts/hello",
      "https://blog.purduehackers.com/vip-newsletter/collective-soul",
      "https://blog.purduehackers.com/posts/21433352-2789-48c5-8f63-1bb992b1b63c",
    ],
  );
  assert.equal(urls[3]?.lastmod, "2025-03-13T00:00:00.000Z");

  const xml = renderSitemap(urls);
  assert.match(
    xml,
    /<loc>https:\/\/blog\.purduehackers\.com\/posts\/hello<\/loc>/,
  );
  assert.doesNotMatch(xml, /\/admin/);
  assert.doesNotMatch(xml, /\/rate/);
  assert.doesNotMatch(xml, /\/unsubscribe/);
});

test("post paths keep existing blog and VIP newsletter slugs", () => {
  assert.equal(
    postPath({ slug: "hello", data: { pubDate: new Date() } }),
    "/posts/hello",
  );
  assert.equal(
    postPath({
      slug: "vip-newsletter-1",
      data: { type: "vip-newsletter", pubDate: new Date() },
    }),
    "/vip-newsletter/vip-newsletter-1",
  );
});

test("BlogPosting JSON-LD includes required article fields", () => {
  const jsonLd = blogPostingJsonLd({
    title: "OH HELLO",
    description: "Introducing the Purdue Hackers Blog",
    pubDate: new Date("2022-10-19T00:00:00.000Z"),
    authors: ["[Matthew Stanciu](https://github.com/MatthewStanciu.png)"],
    url: "https://blog.purduehackers.com/posts/hello",
    image: "https://blog.purduehackers.com/og/posts/hello.png",
  });

  assert.equal(jsonLd["@type"], "BlogPosting");
  assert.equal(jsonLd.headline, "OH HELLO");
  assert.equal(jsonLd.datePublished, "2022-10-19T00:00:00.000Z");
  assert.equal(jsonLd.url, "https://blog.purduehackers.com/posts/hello");
  assert.deepEqual(jsonLd.author, {
    "@type": "Person",
    name: "Matthew Stanciu",
  });
  assert.deepEqual(jsonLd.publisher, {
    "@type": "Organization",
    name: "Purdue Hackers",
    "@id": "https://www.purduehackers.com/#organization",
    url: "https://www.purduehackers.com/",
  });
});

test("BlogPosting JSON-LD omits author when none is available", () => {
  const jsonLd = blogPostingJsonLd({
    title: "Bits Newsletter 3",
    description: "News, projects, and what’s coming up at Purdue Hackers.",
    pubDate: new Date("2026-12-24T00:00:00.000Z"),
    authors: [],
    url: "https://blog.purduehackers.com/posts/example",
  });
  assert.equal("author" in jsonLd, false);
});

test("JSON-LD serialization escapes script-breaking characters", () => {
  const serialized = serializeJsonLd({ headline: "</script><p>x" });
  assert.equal(serialized.includes("</script>"), false);
  assert.match(serialized, /\\u003c\/script>/);
});

test("footer links to The Makerspace with canonical brand facts", async () => {
  const footer = await readFile(
    new URL("../src/components/Footer.astro", import.meta.url),
    "utf8",
  );

  assert.match(
    footer,
    /href="https:\/\/makerspace\.purduehackers\.com"/,
  );
  assert.match(footer, />\s*The Makerspace\s*</);
  assert.doesNotMatch(footer, /HIVE Makerspace/i);
});

test("sitemap excludes external redirects", () => {
  const urls = sitemapUrls([
    { slug: "author-blog", data: { pubDate: new Date(), externalUrl: "https://example.com/post" } },
  ]);
  assert.deepEqual(urls.map(({ loc }) => loc), [
    "https://blog.purduehackers.com/",
    "https://blog.purduehackers.com/vip-newsletter",
  ]);
});
