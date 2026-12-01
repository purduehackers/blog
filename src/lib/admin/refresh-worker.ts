import { timingSafeEqual } from "node:crypto";
import { setting } from "./config.ts";
import { sql } from "./database.ts";
import { getEdition } from "./store.ts";
import { refreshEdition, getNotionSource } from "./live-content.ts";
import { invalidateContent } from "./content-cache.ts";
import { contentRevision } from "./revision.ts";

export function authorizedRefresh(request: Request): boolean {
  const secret = setting("NEWSLETTER_REFRESH_SECRET");
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return (
    secret.length >= 32 &&
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}

export async function refreshManifest() {
  // No LIMIT: daily warming covers the complete published archive.
  const result = await sql(
    `SELECT id FROM newsletter_editions WHERE published_at IS NOT NULL
     UNION SELECT edition_id AS id FROM newsletter_cache_invalidations WHERE edition_id<>''
     ORDER BY id`,
  );
  return result.rows.map((row) => String(row.id));
}

export async function refreshPublishedEdition(id: string) {
  let page = await getEdition(id);
  if (!page?.publishedAt) {
    await invalidateContent(id, true);
    return null;
  }
  const source = await getNotionSource(id);
  // Persisted progress makes retries/restarted runners cheap. Rewarm regardless
  // of source freshness: a deployment starts with new CDN entries.
  if (
    source &&
    (!source.refreshedAt ||
      Date.now() - Date.parse(source.refreshedAt) >= 60000)
  )
    page = await refreshEdition(id);
  await invalidateContent(id);
  return { id, revision: contentRevision(page), path: `/posts/${id}` };
}
