import { sql, batch } from "./database.ts";
import { getEdition, locked } from "./store.ts";
import { importNotionPage, type ImportedPage } from "./notion.ts";

export interface NotionSource {
  titleOverride: string | null;
  refreshedAt: string | null;
  lastError: string | null;
}

export async function getNotionSource(
  id: string,
): Promise<NotionSource | null> {
  const row = (
    await sql({
      sql: "SELECT * FROM newsletter_sources WHERE edition_id=?",
      args: [id],
    })
  ).rows[0];
  return row
    ? {
        titleOverride:
          row.title_override === null ? null : String(row.title_override),
        refreshedAt:
          row.refreshed_at === null ? null : String(row.refreshed_at),
        lastError: row.last_error === null ? null : String(row.last_error),
      }
    : null;
}

export async function connectNotionSource(
  id: string,
  titleOverride: string | null,
) {
  await sql({
    sql: `INSERT INTO newsletter_sources(edition_id,title_override,refreshed_at)
      VALUES (?,?,?) ON CONFLICT(edition_id) DO NOTHING`,
    args: [id, titleOverride, new Date().toISOString()],
  });
}

// Caller holds the edition lease. Commit only complete renders; old content and
// permanent media stay available when Notion or a media download fails.
export async function refreshNotionContent(
  page: ImportedPage,
): Promise<ImportedPage> {
  const source = await getNotionSource(page.id);
  const title = source ? source.titleOverride : page.title;
  try {
    const imported = await importNotionPage(
      page.notionId,
      page.createdBy,
      page.importMode,
      {
        id: page.id,
        ...(title === null ? {} : { title }),
      },
    );
    const refreshedAt = new Date().toISOString();
    await batch([
      {
        sql: "UPDATE newsletter_editions SET html=?,title=? WHERE id=?",
        args: [imported.html, imported.title, page.id],
      },
      {
        sql: `INSERT INTO newsletter_sources(edition_id,title_override,refreshed_at,last_error)
          VALUES (?,?,?,NULL) ON CONFLICT(edition_id) DO UPDATE
          SET refreshed_at=excluded.refreshed_at,last_error=NULL`,
        args: [page.id, title, refreshedAt],
      },
    ]);
    return { ...page, html: imported.html, title: imported.title };
  } catch (error) {
    await sql({
      sql: "UPDATE newsletter_sources SET last_error=? WHERE edition_id=?",
      args: ["Refresh failed. The previous revision is still saved.", page.id],
    });
    throw error;
  }
}

export async function refreshEdition(id: string): Promise<ImportedPage> {
  return locked(`edition:${id}`, async () => {
    const page = await getEdition(id);
    if (!page) throw new Error("Edition not found.");
    return refreshNotionContent(page);
  });
}

export async function publicEdition(id: string): Promise<ImportedPage | null> {
  const page = await getEdition(id);
  if (!page?.publishedAt) return null;
  const source = await getNotionSource(id);
  // Legacy editions stay readable until an organizer explicitly connects them
  // through Refresh from Notion. A just-refreshed snapshot avoids a second full
  // Notion traversal when a scheduled worker immediately warms the public URL.
  if (
    !source ||
    (source.refreshedAt && Date.now() - Date.parse(source.refreshedAt) < 60000)
  )
    return page;
  return locked(`edition:${id}`, async () => {
    const current = await getEdition(id);
    if (!current?.publishedAt) return null;
    const fresh = await getNotionSource(id);
    if (
      fresh?.refreshedAt &&
      Date.now() - Date.parse(fresh.refreshedAt) < 60000
    )
      return current;
    return refreshNotionContent(current);
  });
}
