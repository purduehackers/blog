# Notion newsletters with Vercel CDN caching

Status: implemented locally; deployment requires schema setup and the credentials documented in [the maintainer guide](newsletter.md#daily-content-refresh-and-cdn-cache). Production CDN behavior still needs deployed verification.

Implementation notes: the daily/deployment worker runs in GitHub Actions and issues one bounded Vercel request per edition, avoiding the archive-wide 60-second limit without adding a queue service. New imports connect automatically; legacy editions opt in through Refresh from Notion and can revert through Use saved copy. The existing HTML column retains the last complete render for preview/rollback and brief worker-to-CDN handoff; Notion is the connected page's content source. Immutable media IDs derive from the edition, Notion block revision, and file identity without the expiring signature query. Sent content is frozen in a separate delivery table. Public content and list revisions are checked by the warmer.

## Proposed behavior

Use one pipeline: read newsletter content from Notion on a cache miss, render it through Astro, and cache the complete public response on Vercel. Serve cached pages while revalidating stale content in the background. No MDX generation, Git commits, or deployment is required for content changes.

Notion becomes the source of newsletter text and layout. Keep persistent storage for publication metadata, permanent media, and email operations. Removing stored newsletter HTML as the website's source does not remove the database needed by the rest of the application.

An organizer connects a Notion page, previews it, and publishes it. Later edits to that connected page become public after cache revalidation. Show this clearly in the admin: editing a published Notion page edits the public website. Preparing a private revision requires a separate draft page; connecting a page is not permission to publish every page accessible to the integration.

## Current implementation

- `astro.config.ts`: Astro 4, hybrid output, Vercel serverless adapter 7. The selected header-based caching works with the existing SSR routes; enabling adapter-wide ISR is not part of this plan.
- `src/pages/posts/[...slug].astro`: serves repository MDX or a published edition's stored HTML. Already sets `public, max-age=60, s-maxage=60`.
- `src/pages/index.astro` and `src/pages/rss.xml.ts`: similarly cache successful responses for 60 seconds.
- `src/lib/admin/notion.ts`: traverses Notion blocks and renders HTML, but also downloads and stores media as part of the import. Has a 50-second deadline, 500-block limit, 200-request limit, and bounded media concurrency. It does not currently retry rate-limited Notion requests.
- `src/lib/admin/campaigns.ts`: imports/reimports saved HTML; email sending reads that HTML and attaches stored photos inline. That fixed content needs to survive the transition.
- `src/middleware.ts`: protects admin routes and applies private/no-store headers. Preserve that boundary.

## Implementation sequence

### 1. Separate reading, rendering, and media persistence

Refactor the importer into a server-only Notion reader, a renderer, and a media resolver. Reuse the current escaping, safe URL checks, supported block handling, captions, columns, gallery formatting, and email styling. Render structured blocks to HTML; do not compile arbitrary Notion text as executable MDX.

Add pagination coverage, bounded concurrency, explicit timeouts, and HTTP 429 handling that respects `Retry-After`. Retries must fit the function's existing 60-second budget; fail cleanly instead of waiting beyond the deadline. Avoid repeatedly fetching the same child blocks during one render. Never send the Notion API token to the browser.

### 2. Keep explicit publication metadata

Retain each edition's existing ID, Notion page ID, publication date, title override, and layout mode. Add a source mode so existing editions can remain on saved HTML until validated for live reads. Preserve `/posts/<edition-id>` URLs, ratings, and click tracking.

Resolve public requests only through registered, published editions. A syntactically valid Notion page ID must not grant public access. Keep the original publication date stable when Notion is edited; use the title override if present, otherwise fetch the Notion title.

Use saved metadata for the homepage and RSS list rather than traversing every newsletter on every list refresh. Synchronize Notion-derived titles through the explicit refresh action and when a successful article refresh detects a change. Invalidate the listing after that change; acknowledge that article and list caches refresh separately.

### 3. Keep photo and video URLs permanent

Continue using the existing media store and `/api/newsletter-media/<id>` endpoint initially. This avoids adding another service just to change the text source.

Resolve Notion assets to stable stored media before publishing a successful rendered response. Add a media mapping keyed by edition, block, and source revision/identity, plus content hashes and a uniqueness constraint to make concurrent refreshes idempotent. Do not treat a changed signed URL query as a changed photo. Changed bytes must receive a new immutable public URL. Verify source changes without redownloading every unchanged image on every refresh.

Keep current image resizing, format checks, size limits, and download host restrictions. Preserve old media referenced by delivered emails. An unsuccessful media refresh must fail the page regeneration, rather than publish half a newsletter. Do not cache raw Notion file URLs in HTML, redirect readers to them, or put them in emails.

Large photo editions can still exceed the current import limits (2 MB per optimized photo and 8 MB total). Measure representative editions before changing these limits; the rendering deadline remains a separate constraint. External image URLs currently remain external: identify unstable external hosts during validation and require permanent links or copy approved assets with equivalent download protections.

### 4. Apply response caching only to public reads

Start successful article, homepage, and RSS responses with:

```http
Cache-Control: public, max-age=0, s-maxage=86400, stale-while-revalidate=86400
```

The browser revalidates; Vercel serves a fresh cached response for one day, followed by a one-day stale-while-revalidate window. This matches the initial daily refresh schedule below and allows overlap if a scheduled run is late. Header expiration alone remains request-driven; the scheduled worker supplies proactive refreshes. A cache miss or request outside the available stale window can still wait for Notion.

Add `stale-if-error=86400` after confirming its behavior on the actual deployment, including combinations with SWR. Current Vercel documentation supports it, but it remains bounded outage protection, not permanent backup storage.

Only successful complete content should receive public cache headers. Return 503/no-store for transient upstream failures, not 404 or a successful empty page. Return 404/no-store for unknown/unpublished IDs to avoid delaying first publication with cached misses. Keep admin, previews, authentication, sending, signup, unsubscribe, rating actions, and click recording outside this cache policy. Public HTML must contain no visitor-specific data or Set-Cookie header.

### 5. Refresh all published pages daily and after publishing

Add an authenticated scheduled worker that enumerates every published newsletter and refreshes its content and media once daily. Also warm the homepage and RSS feed. Run the same warming process after deployments; immediately refresh the affected article and listings after publishing or an explicit refresh action. Start daily for the archive; shorten the interval only if editors need faster automatic updates and the deployed plan supports it.

A normal GET of a still-fresh page only returns the cached version. The worker must use the documented cache-tag invalidation mechanism, request the canonical production URL, and verify that regeneration completed rather than treating a stale response as success. Keep the last good cached response available during normal background refreshes; do not delete the whole cache before a scheduled run. Use cache deletion only for removal/unpublishing as described below.

Process editions with bounded concurrency and a persistent run cursor or job queue so the complete archive does not have to fit inside one 60-second function. Prevent overlapping runs, retry failed editions within a bounded budget, and record the last successful refresh and failures. Authenticated scheduler calls must not themselves be used as cache-warming public requests: the worker makes separate public requests without an Authorization header, which would prevent CDN caching.

Verify warming on the production domain and deployment. A worker in one region does not warm every regional cache, and a cache can be evicted. This substantially reduces visitor-triggered cold work, but cannot guarantee every possible visitor request is independent of Notion. An absolute guarantee would require a durable last-successful rendered copy to serve on a cold miss; that would be additional persistent content storage.

### 6. Provide explicit refresh and removal controls

Replace reimport with **Refresh from Notion**. Preview reads live content with private/no-store headers. A refresh validates text and media, updates metadata, invalidates the edition/list/feed cache tags, and optionally warms the canonical public URL. Report refresh errors without claiming the public page is current.

Attach `Vercel-Cache-Tag` to successful public responses (edition-specific tag and shared listing tag), and integrate Vercel's documented CDN tag purge API server-side. Validate the selected API/SDK and credentials against the deployed project before rollout. Ordinary invalidation permits one more stale response; use deletion of cached entries when unpublishing/removing content, then verify that the URL no longer serves it. Do not rely on a secret query parameter or the adapter's ISR bypass header for this header-based cache.

### 7. Freeze email content at send start

Preview and test email can fetch current Notion content. At the first confirmed bulk send, read and validate once, persist an immutable HTML/media revision, and associate it with the audience/delivery run atomically before sending any recipient. Every recipient and resumed send uses that revision, even if someone edits Notion meanwhile. Retain existing inline photo attachments and Graph payload optimization.

This snapshot is a delivery record, not the website's primary text source. Website updates never automatically send another email.

### 8. Migrate gradually and retain rollback

Keep existing HTML/media records. Validate an existing edition in preview, compare its text, captions, layout, links, and media, then opt that edition into Notion-backed rendering. Keep a per-edition fallback switch to the old saved content. Do not automatically serve a legacy snapshot as if it were the latest live revision after a failure.

Migrate remaining editions only after one photo-heavy edition passes production cache verification. Keep ordinary repository MDX posts working. Remove the legacy website HTML path only after the migration is accepted; retain delivery snapshots and old media as required.

## Validation and acceptance

- Reader tests: nested/paginated blocks, unsupported blocks, inaccessible/archived pages, timeouts, and 429 retry deadlines.
- Publication tests: unpublished/unknown IDs cannot disclose Notion content; title overrides and stable dates survive refreshes.
- Media tests: unchanged photos reuse stored assets, simultaneous refreshes do not duplicate them, replacement photos get new URLs, and old email assets remain available.
- Delivery tests: edits between recipients and resumed sends cannot change the frozen content or break inline attachments.
- Run the existing test suite and production build. Inspect generated Vercel output for accidental global caching changes.
- On a deployed preview, verify MISS, HIT, and STALE via `x-vercel-cache` and upstream-call logs; verify a warm HIT performs no Notion work. Local Astro dev cannot establish CDN behavior.
- Verify that Notion edits appear after successful revalidation; measure a cold photo-heavy request against the 60-second function deadline.
- Test a Notion outage both with a warm cache and a cold cache, including after the stale window. Check that error responses never replace good content with a cached error page.
- Verify explicit refresh, homepage/RSS consistency, publish after a prior 404, and unpublish cache deletion. Test logged-in organizers viewing public pages and verify that no private response is cached.
- Verify scheduled runs refresh every published edition, including low-traffic pages; a fresh-cache GET must not be mistaken for a content refresh. Verify completion after a stale response, retries, overlapping-run prevention, cursor resumption, deployment warming, and continued service when a scheduled refresh fails.

## Downsides and limits

1. **Notion availability affects cold reads.** CDN caching reduces exposure but cannot guarantee an archive during an outage or after cache eviction/new deployments.
2. **Updates are eventually visible.** Daily warming proactively refreshes the archive, but is not an exact daily visibility guarantee. Scheduled work or regeneration can fail, and regions can have different cached versions. Use the explicit refresh action for changes needed sooner.
3. **Published pages become live documents.** Accidental edits may reach the website. An editorial approval boundary requires a separate draft/published copy workflow, which is additional scope.
4. **Photos still require storage.** Caching HTML cannot preserve an expiring image URL or an already-open browser tab's lazy-loaded images. Stable media copies remain necessary.
5. **Cold rendering can be slow.** Nested pages require multiple Notion API calls; new media adds downloads and optimization. Different CDN regions and query-string variants can cause additional misses. Do not assume global request deduplication.
6. **No Git content history.** Notion owns text history; backing up the repository alone no longer backs up newsletter content. Keep periodic exports if long-term archival is required.
7. **The database remains.** Publication metadata, mail credentials/sessions, delivery progress, clicks/ratings, permanent media, and frozen sent content still need persistence. This simplifies the website content workflow rather than eliminating all infrastructure.

## Sources

- [Supplied LogSnag article](https://logsnag.com/blog/implementing-isr-in-astro): the header-based section is the requested design; its in-memory cache example is not part of this implementation.
- [Vercel CDN caching](https://vercel.com/docs/caching/cdn-cache): function caching criteria, region segmentation, and cache response headers.
- [Vercel cache-control headers](https://vercel.com/docs/caching/cache-control-headers): freshness, SWR, browser behavior, and stale-if-error.
- [Vercel CDN purging](https://vercel.com/docs/caching/cdn-cache/purge): cache tags and invalidation versus deletion.
- [Vercel scheduled jobs](https://vercel.com/docs/cron-jobs): scheduled production function execution; confirm the project's supported scheduling mechanism and plan limits during implementation.
- [Notion file objects](https://developers.notion.com/reference/file-object): temporary one-hour file URLs.
- [Notion request limits](https://developers.notion.com/reference/request-limits): rate limiting and Retry-After.
- [Astro 4 Vercel integration](https://v4.docs.astro.build/en/guides/integrations-guide/vercel/): version-appropriate adapter documentation. Header-based CDN caching and adapter-managed ISR are distinct platform mechanisms; this plan implements the requested header-based pipeline only.
