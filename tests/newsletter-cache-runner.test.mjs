import test from "node:test";
import assert from "node:assert/strict";
import { refreshNewsletterCache } from "../scripts/refresh-newsletter-cache.mjs";

test("daily runner verifies regenerated HTML instead of counting a stale GET as success", async () => {
  const calls = [];
  let articleReads = 0;
  await refreshNewsletterCache({
    origin: "https://blog.example.com",
    secret: "s".repeat(32),
    pause: async () => {},
    log: () => {},
    fetcher: async (input, options) => {
      const url = new URL(input);
      calls.push({
        path: url.pathname,
        method: options.method,
        headers: new Headers(options.headers),
      });
      if (url.pathname === "/api/newsletter-refresh") {
        if (options.method === "GET")
          return Response.json({
            editions: ["edition"],
            paths: ["/", "/rss.xml"],
          });
        if (url.searchParams.has("id"))
          return Response.json({ path: "/posts/edition", revision: "new" });
        return Response.json({ refreshed: true });
      }
      if (url.pathname === "/posts/edition")
        return new Response("HTML", {
          headers: {
            "x-newsletter-revision": ++articleReads === 1 ? "old" : "new",
            "x-vercel-cache": articleReads < 3 ? "STALE" : "HIT",
          },
        });
      return new Response("HTML");
    },
  });
  assert.equal(articleReads, 3);
  assert.ok(
    calls
      .filter((call) => call.path === "/api/newsletter-refresh")
      .every((call) => call.headers.has("authorization")),
  );
  assert.ok(
    calls
      .filter((call) => call.path !== "/api/newsletter-refresh")
      .every((call) => !call.headers.has("authorization")),
  );
});

test("runner continues through failed editions, warms others, and reports failure", async () => {
  const seen = [];
  await assert.rejects(
    refreshNewsletterCache({
      origin: "https://blog.example.com",
      secret: "s".repeat(32),
      pause: async () => {},
      log: () => {},
      fetcher: async (input, options) => {
        const url = new URL(input);
        seen.push(url.pathname);
        if (url.pathname === "/api/newsletter-refresh") {
          if (options.method === "GET")
            return Response.json({
              editions: ["broken", "good"],
              paths: ["/"],
            });
          if (url.searchParams.get("id") === "broken")
            return new Response(null, { status: 503 });
          return Response.json({ path: "/posts/good", revision: "new" });
        }
        return new Response("HTML", {
          headers: { "x-newsletter-revision": "new" },
        });
      },
    }),
    /1 page\(s\) failed/,
  );
  assert.ok(seen.includes("/posts/good"));
  assert.ok(seen.includes("/"));
});

test("runner rejects cross-origin manifest URLs without leaking the maintenance secret", async () => {
  let outside = false;
  await assert.rejects(
    refreshNewsletterCache({
      origin: "https://blog.example.com",
      secret: "s".repeat(32),
      pause: async () => {},
      log: () => {},
      fetcher: async (input, options) => {
        const url = new URL(input);
        if (url.origin !== "https://blog.example.com") outside = true;
        if (options.method === "GET")
          return Response.json({
            editions: [],
            paths: ["//evil.example/steal"],
          });
        return Response.json({ refreshed: true });
      },
    }),
    /failed to refresh/,
  );
  assert.equal(outside, false);
});
