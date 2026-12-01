import { createHash } from "node:crypto";
import type { ImportedPage } from "./notion.ts";

export function contentRevision(
  page: Pick<ImportedPage, "title" | "html">,
): string {
  return createHash("sha256")
    .update(JSON.stringify([page.title, page.html]))
    .digest("hex");
}

export function listingRevision(
  posts: { slug: string; data: { title: string; pubDate: Date } }[],
): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        posts.map((post) => [
          post.slug,
          post.data.title,
          post.data.pubDate.toISOString(),
        ]),
      ),
    )
    .digest("hex");
}
