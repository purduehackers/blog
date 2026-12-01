import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import {
  authorizedRefresh,
  refreshManifest,
  refreshPublishedEdition,
} from "../../lib/admin/refresh-worker";
import { invalidateContent } from "../../lib/admin/content-cache";
import { validId } from "../../lib/admin/campaigns";
import { loadBlogPosts } from "../../lib/blog-posts";
import { listingRevision } from "../../lib/admin/revision";

export const prerender = false;
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });

export const GET: APIRoute = async ({ request }) => {
  if (!authorizedRefresh(request))
    return json({ message: "Unauthorized" }, 401);
  try {
    const posts = await getCollection("blog");
    return json({
      editions: await refreshManifest(),
      paths: [
        "/",
        "/rss.xml",
        ...posts
          .filter((post) => !post.data.externalUrl)
          .map(
            (post) =>
              `/${post.data.type === "vip-newsletter" ? "vip-newsletter" : "posts"}/${post.slug}`,
          ),
      ],
    });
  } catch {
    return json({ message: "Could not load the refresh manifest." }, 503);
  }
};

export const POST: APIRoute = async ({ request, url }) => {
  if (!authorizedRefresh(request))
    return json({ message: "Unauthorized" }, 401);
  const id = url.searchParams.get("id");
  if (id !== null && !validId(id))
    return json({ message: "Invalid edition ID." }, 400);
  try {
    if (id === null) {
      await invalidateContent();
      const [home, feed] = await Promise.all([
        loadBlogPosts(),
        loadBlogPosts(true),
      ]);
      if (home.unavailable || feed.unavailable)
        throw new Error("Listing unavailable.");
      return json({
        refreshed: true,
        revisions: [
          { path: "/", revision: listingRevision(home.posts) },
          { path: "/rss.xml", revision: listingRevision(feed.posts) },
        ],
      });
    }
    const result = await refreshPublishedEdition(id);
    return result ? json(result) : json({ message: "Edition not found." }, 404);
  } catch {
    // Provider responses and tokens never leave this maintenance endpoint.
    return json(
      {
        message:
          "Refresh failed. Retry this edition; its previous content was preserved.",
      },
      503,
    );
  }
};
