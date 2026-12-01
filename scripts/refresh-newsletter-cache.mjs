import { pathToFileURL } from "node:url";

// Run outside Vercel's per-request deadline. Each edition is one bounded server
// request. No subscriber information, credentials, or Notion content is returned.
export async function refreshNewsletterCache({
  origin,
  secret,
  fetcher = fetch,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = console.log,
}) {
  const site = new URL(origin);
  if (
    site.protocol !== "https:" ||
    site.username ||
    site.password ||
    site.pathname !== "/" ||
    site.search ||
    site.hash
  )
    throw new Error("NEWSLETTER_SITE_URL must be an HTTPS origin.");
  if (!secret || secret.length < 32)
    throw new Error(
      "Configure NEWSLETTER_REFRESH_SECRET (at least 32 characters).",
    );
  async function request(path, maintenance = false, method = "GET") {
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      new URL(path, site).origin !== site.origin
    )
      throw new Error("Invalid refresh path.");
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetcher(new URL(path, site), {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(60000),
          ...(maintenance
            ? { headers: { Authorization: `Bearer ${secret}` } }
            : {}),
        });
        if (response.ok || response.status === 404) return response;
        await response.body?.cancel();
        if (response.status < 500 && response.status !== 429)
          throw new Error(`Refresh request failed (${response.status}).`);
      } catch (error) {
        if (attempt === 2) throw error;
      }
      if (attempt < 2) await pause(2000 * (attempt + 1));
    }
    throw new Error("Refresh request failed after three attempts.");
  }
  const manifestResponse = await request("/api/newsletter-refresh", true);
  if (!manifestResponse.ok) throw new Error("Refresh manifest is unavailable.");
  const manifest = await manifestResponse.json();
  async function verifyPage(path, expectedRevision) {
    for (let check = 0; check < 15; check++) {
      const warmed = await request(path);
      const revision = warmed.headers.get("x-newsletter-revision");
      const stale = warmed.headers.get("x-vercel-cache") === "STALE";
      await warmed.arrayBuffer();
      if (warmed.ok && !stale && revision === expectedRevision) return;
      await pause(2000);
    }
    throw new Error("CDN has not served the refreshed revision.");
  }
  let failures = 0;
  for (const id of manifest.editions) {
    try {
      const response = await request(
        `/api/newsletter-refresh?id=${encodeURIComponent(id)}`,
        true,
        "POST",
      );
      if (response.status === 404) continue; // Removed since manifest was read.
      const edition = await response.json();
      // An invalidation GET can return stale HTML while the CDN regenerates.
      // Verify a content fingerprint before counting the page as refreshed.
      await verifyPage(edition.path, edition.revision);
      log(`Refreshed newsletter ${id}`);
    } catch {
      failures++;
      log(`Newsletter ${id} failed to refresh; retry the workflow.`);
    }
  }
  const listingResponse = await request(
    "/api/newsletter-refresh",
    true,
    "POST",
  );
  if (!listingResponse.ok) throw new Error("Listing refresh failed.");
  const { revisions = [] } = await listingResponse.json();
  for (const item of revisions) {
    try {
      await verifyPage(item.path, item.revision);
    } catch {
      failures++;
      log(`Could not verify ${item.path}`);
    }
  }
  for (const path of manifest.paths) {
    if (revisions.some((item) => item.path === path)) continue;
    try {
      const response = await request(path);
      const okay = response.ok;
      await response.arrayBuffer();
      if (!okay) throw new Error("Page is unavailable.");
    } catch {
      failures++;
      log(`Could not warm ${path}`);
    }
  }
  if (failures)
    throw new Error(`${failures} page(s) failed to refresh. See the run log.`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await refreshNewsletterCache({
      origin: process.env.NEWSLETTER_SITE_URL,
      secret: process.env.NEWSLETTER_REFRESH_SECRET,
    });
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Newsletter refresh failed.",
    );
    process.exitCode = 1;
  }
}
