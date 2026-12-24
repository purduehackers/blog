import { setting, siteOrigin } from "./config.ts";
import { randomUUID } from "node:crypto";
import { sql } from "./database.ts";

export const publicContentCache =
  "public, max-age=0, s-maxage=86400, stale-while-revalidate=86400, stale-if-error=86400";
export const listingTag = "newsletter-list";
export const editionTag = (id: string) => `newsletter-${id}`;

export function cachePublicContent(headers: Headers, tag: string) {
  headers.set("Cache-Control", publicContentCache);
  headers.set("Vercel-Cache-Tag", tag);
}

// Purge production only from production. Preview deployments must never evict
// production content. Locally the page has no CDN to invalidate.
export async function invalidateContent(
  id?: string,
  remove = false,
): Promise<void> {
  if (setting("VERCEL_ENV") !== "production") return;
  // Keep failed invalidations (including deleted editions) retryable by the
  // daily worker. A version prevents an older request clearing newer work.
  const version = randomUUID();
  const queued = (
    await sql({
      sql: `INSERT INTO newsletter_cache_invalidations(edition_id,remove_cached,version)
      VALUES (?,?,?) ON CONFLICT(edition_id) DO UPDATE SET
      remove_cached=MAX(remove_cached,excluded.remove_cached),version=excluded.version
      RETURNING remove_cached`,
      args: [id ?? "", remove ? 1 : 0, version],
    })
  ).rows[0]!;
  remove = Number(queued.remove_cached) === 1;
  const token = setting("NEWSLETTER_VERCEL_TOKEN");
  const project = setting("VERCEL_PROJECT_ID");
  if (!token || !project)
    throw new Error(
      "Configure NEWSLETTER_VERCEL_TOKEN and VERCEL_PROJECT_ID to refresh the public cache.",
    );
  const action = remove ? "dangerously-delete-by-tags" : "invalidate-by-tags";
  const url = new URL(`https://api.vercel.com/v1/edge-cache/${action}`);
  url.searchParams.set("projectIdOrName", project);
  const team = setting("VERCEL_TEAM_ID");
  if (team) url.searchParams.set("teamId", team);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tags: [listingTag, ...(id ? [editionTag(id)] : [])],
      target: "production",
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok)
    throw new Error(
      `The content was saved, but Vercel cache refresh failed (${response.status}). Try Refresh from Notion again.`,
    );
  await sql({
    sql: "DELETE FROM newsletter_cache_invalidations WHERE edition_id=? AND version=?",
    args: [id ?? "", version],
  });
  // These requests carry no Authorization header or cookies, so they can fill
  // the public cache. A stale response starts background revalidation. The daily
  // runner separately verifies the resulting content fingerprints.
  const paths = ["/", "/rss.xml", ...(id && !remove ? [`/posts/${id}`] : [])];
  const warmed = await Promise.allSettled(
    paths.map(async (path) => {
      const result = await fetch(new URL(path, siteOrigin()), {
        signal: AbortSignal.timeout(4000),
        redirect: "error",
      });
      await result.arrayBuffer();
      if (!result.ok) throw new Error(`HTTP ${result.status}`);
    }),
  );
  // Invalidation already succeeded. A cold render can outlast the warm-up
  // timeout, but the next visitor can still populate the cache.
  warmed.forEach((result, index) => {
    if (result.status === "rejected")
      console.warn(
        "Newsletter cache warm-up failed",
        paths[index],
        result.reason?.message ?? "Request failed",
      );
  });
}
