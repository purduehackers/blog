# Newsletter maintainer guide

Organizers use `/admin` to connect Notion pages, publish them on the blog, and send them through the Purdue Hackers mailbox. Notion holds the mailing list and connected newsletter content. Vercel caches public pages. Turso holds publication metadata, the most recently rendered revision, permanent media, and delivery history.

## Configure a deployment

Start with [`.env.example`](../.env.example) for the environment variable names. Use Node.js 22. Keep credentials server-side and use a separate database and test mailing list for development.

1. **Notion.** Give the integration read, insert, and update permissions. Connect it to the original mailing-list database and to each edition page you want to import. Set `NOTION_API_KEY` and check that `NOTION_DATABASE_ID` points to your mailing list. The list needs `Name` and `Email` fields, an `Unsubscribed` checkbox, and an `Unsubscribed At` date. If the name or email fields differ, set `NOTION_NAME_PROPERTY` or `NOTION_EMAIL_PROPERTY`. If the database has multiple data sources, set `NOTION_DATA_SOURCE_ID` to the mailing list's source ID.
2. **Turso.** Set `BLOG_STORAGE_TURSO_DATABASE_URL` and `BLOG_STORAGE_TURSO_AUTH_TOKEN`. For local storage, use `file:./newsletter.local.db` as the URL and leave the token unset. Run `pnpm newsletter:setup` against the intended database before opening the admin or connecting the mailbox. Rerun it when a deployment needs new tables.
3. **Site URL and encryption.** Set `NEWSLETTER_SITE_URL` to the deployment origin, or to `http://localhost:3000` locally. Generate `NEWSLETTER_ENCRYPTION_KEY` with `openssl rand -base64 32`. Back up the key separately from the database and keep it stable so stored credentials and tracked links continue working.
4. **Purdue Hackers ID.** Create a confidential authorization-code app with PKCE, `client_secret_basic`, and the `openid`, `profile`, and `roles` scopes. Register the exact callback URL (the site origin plus `/admin/callback`). Set `PH_ID_CLIENT_ID` and `PH_ID_CLIENT_SECRET`. The default required role is `organizer`.
5. **Microsoft.** Create a Microsoft Entra app with public client flows and delegated Graph permissions `Mail.Send`, `User.Read`, and `Calendars.ReadWrite`. Set `MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID`, and `MICROSOFT_SENDER_EMAIL` (defaults to `phackers@purdue.edu`). Run `pnpm newsletter:connect` locally with the target deployment's database and encryption key, then sign in as the configured sender's primary mailbox.

The CLI scripts load `.env` and use `.env.local` for overrides. On Vercel, set the variables for each deployment environment and redeploy after changing them. The build script sets the Vercel functions to Node.js 22 with a 60-second timeout for compatibility with the Astro adapter.

## Publish and send an edition

1. Open **Import newsletter** in `/admin` and paste the Notion page URL. You can enter a name or use the Notion page title.
2. Review the preview and use **Send test** to check the edition in your inbox.
3. Choose **Publish edition** to make the edition available at `/posts/<edition-id>`.
4. Type `SEND` and choose **Send newsletter**. The first send fixes the audience for that edition. The sender checks each address for an active subscription before sending.
5. Keep the tab open during delivery. Use **Pause after current email** to stop and **Resume delivery** to pick up where you left off. If your sign-in expires, sign in again before resuming.

Opening a newsletter in the admin shows its last saved revision. Use **Save name** to override an edition's Notion title and **Refresh from Notion** to update its content at the same URL. Newly imported newsletters stay connected to Notion: edits become public on the next successful refresh, even without another publish click. Use a separate Notion draft page for unfinished revisions.

Older editions keep their saved content until you choose **Refresh from Notion**. This enables daily updates for that edition. **Use saved copy** stops automatic Notion reads and serves the last complete revision. **Unpublish** removes an edition from the public blog while preserving its saved content and delivery records.

The first confirmed bulk send freezes the title, body, and permanent media references for the audience. All remaining recipients and resumed sends use that same revision. Updating Notion or renaming the website edition cannot change a batch in progress. Test emails use the current connected content. Rerunning database setup backfills fixed content for preexisting delivery runs without overwriting existing snapshots.

## Daily content refresh and CDN cache

Before deploying this feature, run `pnpm newsletter:setup` with the intended environment's database. No existing editions, media, or credentials are deleted. Use a disposable development database when testing.

Set these server-side Vercel environment variables:

| Variable                    | Value                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `NEWSLETTER_REFRESH_SECRET` | Random secret of at least 32 characters; generate with `openssl rand -hex 32`.          |
| `NEWSLETTER_VERCEL_TOKEN`   | Vercel API token with permission to invalidate this project's CDN cache.                |
| `VERCEL_PROJECT_ID`         | The blog's Vercel project ID; enable system environment variables or set it explicitly. |
| `VERCEL_TEAM_ID`            | Owning team ID, when applicable.                                                        |

Also add `NEWSLETTER_REFRESH_SECRET` as a GitHub Actions repository secret with the same value. Set the GitHub repository variable `NEWSLETTER_SITE_URL` if the canonical production origin differs from `https://blog.purduehackers.com`. Use the public production origin, not a deployment-protected preview. Preview deployments never invalidate production caches.

The **Refresh newsletter cache** GitHub Actions workflow runs daily at 10:00 UTC, on successful GitHub deployment events named `Production`, and manually through **Run workflow**. If the deployment integration uses a different environment name, adjust the workflow condition. The workflow must be on the default branch for scheduled runs. GitHub can delay scheduled jobs; the cache includes an overlapping stale window. Run it manually once after deploying to confirm the secrets and production connection.

The runner enumerates the entire published archive, refreshes connected editions one at a time, and warms public article, homepage, RSS, and repository post URLs. Each maintenance request fits within Vercel's function deadline; the archive-wide loop runs on the Actions runner. Runs are serialized by the workflow and individual edition operations use database leases. Unconnected legacy editions are warmed without reading Notion. A failed edition does not stop other editions from refreshing; failures make the workflow fail visibly. Rerun it to retry. Successful refresh timestamps persist in Turso.

Failed CDN invalidations remain queued in Turso, including purges for editions already deleted. Subsequent worker runs retry them. If unpublish/delete reports a cache error, the page's origin is already removed but an existing CDN response can remain until the purge succeeds; run the worker again after correcting the configuration.

To run the same worker from a trusted machine, set `NEWSLETTER_SITE_URL` and `NEWSLETTER_REFRESH_SECRET`, then run `pnpm newsletter:refresh`. The script needs Node.js 22 and no installed dependencies. The authenticated `/api/newsletter-refresh` endpoint is private/no-store; separate unauthenticated public GETs fill the CDN. The script never needs a Notion token, Vercel token, or subscriber data.

Successful public responses use one-day CDN freshness plus one-day stale-while-revalidate and stale-if-error windows; browsers revalidate. Explicit refresh, publish, rename, and unpublish operations invalidate the appropriate cache tags. Ordinary invalidation keeps the old response available during regeneration. Unpublish/delete uses cache deletion so the old page is not intentionally served stale. The runner verifies `X-Newsletter-Revision` and waits past `x-vercel-cache: STALE` before counting an article or listing as refreshed.

CDN eviction, a new deployment, or another region can still produce a cold request. Connected pages fetch Notion during regeneration; a recent successful worker render can be reused for one minute to avoid immediately fetching the same content twice. Notion failures return 503/no-store and preserve the saved revision. No partial or error page replaces a successful cached page. The saved copy remains available through the admin rollback control; it is not silently substituted for current connected content.

After deployment, verify MISS/HIT/STALE behavior on a public newsletter, run the manual workflow, edit a Notion paragraph/photo and refresh, and verify homepage/RSS metadata, unpublish behavior, and old email media links. Local development and mocked tests cannot prove Vercel's regional CDN behavior. Rollback: choose **Use saved copy** for the affected edition; do not delete its media or delivery records.

If a delivery result is uncertain, check the sender's **Sent Items** before choosing **Skip recipient** or **Retry after review**. Microsoft Graph's `202 Accepted` means Microsoft queued the message for processing.

## Imported media and link statistics

The blog copies Notion-hosted images and videos so they stay available after Notion's temporary URLs expire. Refreshes reuse unchanged assets rather than copying them daily; replaced block revisions receive new media URLs. Previous media stays available for delivered emails. Externally linked photos/videos continue using their original public links, so use Notion uploads when a permanent copy is needed. Large videos can use a permanent public link. If an import flags an unsupported block, convert it to text, an image, or a public link and try again.

Open a published edition in `/admin` to see clicks from the blog and email. Unique counts are based on browsers and can be affected by email link scanners and cleared cookies.

## Mailing list and test tools

The footer signup form adds subscribers to Notion. Newsletter emails include a personalized unsubscribe link. Readers can also visit `/unsubscribe` and confirm their email address there.

Run `pnpm test` for automated checks. The tests use mock services and disposable local databases. To send a single plain-text message from the connected mailbox, run `pnpm newsletter:test-email --help` for options. The [personal mail tool](../MAIL_TOOL.md) has its own setup.
