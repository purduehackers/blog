import { randomUUID, createHash } from "node:crypto";
import sharp from "sharp";
import { isPreservedLayout, imageLayout } from "./image-layout.ts";
import { getNewsletterConfig } from "../notion-mailing-list.ts";
import { saveMedia, getMedia } from "./store.ts";

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
}
export function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
export function notionPageId(value: string): string {
  let path = value.trim();
  if (/^https?:/.test(path)) {
    const url = new URL(path);
    if (
      url.protocol !== "https:" ||
      ![
        "notion.so",
        "www.notion.so",
        "notion.com",
        "www.notion.com",
        "app.notion.com",
      ].includes(url.hostname)
    ) {
      throw new Error("Use a Notion page link or page ID.");
    }
    path = url.pathname.replace(/\/$/, "").split("/").pop() || "";
  }
  const match = path.match(
    /([a-f\d]{32}|[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12})$/i,
  );
  if (!match) throw new Error("The Notion link must contain a page ID.");
  return match[1]!.replace(/-/g, "").toLowerCase();
}
interface RichText {
  equation?: { expression: string };
  plain_text?: string;
  text?: { content: string; link?: { url: string } | null };
  href?: string | null;
  annotations?: {
    bold?: boolean;
    italic?: boolean;
    strikethrough?: boolean;
    underline?: boolean;
    code?: boolean;
    color?: string;
  };
}
const colors: Record<string, string> = {
  gray: "#787774",
  brown: "#9f6b53",
  orange: "#d9730d",
  yellow: "#cb912f",
  green: "#448361",
  blue: "#337ea9",
  purple: "#9065b0",
  pink: "#c14c8a",
  red: "#d44c47",
};
function notionColor(color?: string): string {
  if (!color) return "";
  const background = color.endsWith("_background");
  const value = colors[background ? color.slice(0, -11) : color];
  return value
    ? `${background ? "background-color" : "color"}:${value}${background ? "22" : ""}`
    : "";
}
export function richText(items: RichText[] = [], preserve = false): string {
  return items
    .map((item) => {
      let text = escapeHtml(
        item.plain_text ??
          item.text?.content ??
          item.equation?.expression ??
          "",
      ).replace(/\n/g, "<br>");
      const a = item.annotations;
      if (a?.code) text = `<code>${text}</code>`;
      if (a?.bold) text = `<strong>${text}</strong>`;
      if (a?.italic) text = `<em>${text}</em>`;
      if (a?.strikethrough) text = `<s>${text}</s>`;
      if (a?.underline) text = `<u>${text}</u>`;
      const color = preserve ? notionColor(a?.color) : "";
      if (color) text = `<span style="${color}">${text}</span>`;
      const href = safeUrl(item.href || item.text?.link?.url);
      return href
        ? `<a href="${escapeHtml(href)}" style="color:#6b21a8;text-decoration:underline">${text}</a>`
        : text;
    })
    .join("");
}
interface BlockData {
  expression?: string;
  color?: string;
  width_ratio?: number;
  rich_text?: RichText[];
  caption?: RichText[];
  cells?: RichText[][];
  url?: string;
  title?: string;
  checked?: boolean;
  type?: string;
  file?: { url: string };
  external?: { url: string };
}
interface Block {
  id: string;
  type: string;
  has_children: boolean;
  last_edited_time?: string;
  [key: string]: unknown;
}
export interface ImportedPage {
  id: string;
  notionId: string;
  title: string;
  html: string;
  createdAt: string;
  createdBy: string;
  publishedAt?: string;
  importMode?: "newsletter" | "notion-layout";
}
export interface StoredMedia {
  type: string;
  body: string;
  campaignId: string;
}

export function newsletterTitle(value: string): string {
  const title = value.trim();
  if (!title || title.length > 200)
    throw new Error("Enter a newsletter name of 1–200 characters.");
  return title;
}

export async function importNotionPage(
  input: string,
  createdBy: string,
  mode: "newsletter" | "notion-layout" = "newsletter",
  { id = randomUUID(), title: name }: { id?: string; title?: string } = {},
): Promise<ImportedPage> {
  const customTitle = name === undefined ? undefined : newsletterTitle(name);
  const preserve = mode === "notion-layout";
  const renderText = (items?: RichText[]) => richText(items, preserve);
  const notionId = notionPageId(input);
  const config = getNewsletterConfig();
  if (!config.apiKey)
    throw new Error(
      "Configure NOTION_API_KEY and connect the edition page to the integration.",
    );
  const started = Date.now();
  const deadline = AbortSignal.timeout(50000);
  let calls = 0;
  async function notion<T>(path: string, retry = 0): Promise<T> {
    if (++calls > 200)
      throw new Error(
        "This page requires too many Notion requests (200 maximum).",
      );
    if (Date.now() - started > 45000)
      throw new Error(
        "Import timed out while reading Notion. Please try again.",
      );
    const response = await fetch(`https://api.notion.com/v1/${path}`, {
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Notion-Version": "2025-09-03",
      },
      signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]),
    });
    if (response.status === 429 && retry < 2) {
      const seconds = Number(response.headers.get("retry-after") ?? 1);
      const delay = Math.max(1000, seconds * 1000);
      if (Number.isFinite(delay) && Date.now() - started + delay < 40000) {
        await response.body?.cancel();
        await new Promise<void>((resolve, reject) => {
          const aborted = () => {
            clearTimeout(timer);
            reject(new Error("Notion refresh timed out."));
          };
          const timer = setTimeout(() => {
            deadline.removeEventListener("abort", aborted);
            resolve();
          }, delay);
          deadline.addEventListener("abort", aborted, { once: true });
        });
        return notion<T>(path, retry + 1);
      }
    }
    if (response.status === 404) {
      throw new Error(
        "Notion cannot access this edition. In Notion, open the edition page → ••• → Connections and add the same integration used by the mailing list, then retry.",
      );
    }
    if (response.status === 403) {
      throw new Error(
        "The Notion integration needs Read content permission and a connection to this edition page.",
      );
    }
    if (!response.ok)
      throw new Error(
        `Notion could not read the page (${response.status}). Check its integration connection.`,
      );
    return response.json() as Promise<T>;
  }
  const page = await notion<{
    properties: Record<string, { type: string; title?: RichText[] }>;
    archived?: boolean;
    in_trash?: boolean;
  }>(`pages/${notionId}`);
  if (page.archived || page.in_trash)
    throw new Error("This Notion page is archived.");
  const notionTitle = Object.values(page.properties)
    .find((p) => p.type === "title")
    ?.title?.map((r) => r.plain_text ?? r.text?.content ?? "")
    .join("")
    .trim();
  const title = customTitle ?? notionTitle;
  if (!title || title.length > 200)
    throw new Error("Give the Notion page a title of 1–200 characters.");
  let blockCount = 0;
  let imageBytes = 0;
  // The signed URL's query changes hourly. The block revision and file path
  // identify the asset; preserve its immutable bytes across refreshes. Including
  // the edition ID isolates access/ownership between different newsletters.
  function assetId(block: Block, url: string): string {
    const source = new URL(url);
    const bytes = createHash("sha256")
      .update(
        JSON.stringify([
          "media-v1",
          id,
          block.id,
          block.last_edited_time ?? "",
          source.origin,
          source.pathname,
        ]),
      )
      .digest()
      .subarray(0, 16);
    bytes[6] = (bytes[6]! & 15) | 64;
    bytes[8] = (bytes[8]! & 63) | 128;
    const hex = bytes.toString("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  async function image(data: BlockData, block: Block): Promise<string> {
    if (deadline.aborted)
      throw new Error(
        "Import timed out. Reduce the edition size and try again.",
      );
    const raw = data.type === "file" ? data.file?.url : data.external?.url;
    const url = safeUrl(raw);
    if (!url || !url.startsWith("https:"))
      throw new Error("An image has an invalid URL.");
    let src = url;
    if (data.type === "file") {
      const mediaId = assetId(block, url);
      const existing = await getMedia(mediaId);
      if (existing) {
        imageBytes += Buffer.byteLength(existing.body, "base64");
        if (imageBytes > 8000000)
          throw new Error(
            "Optimized images exceed the import limit (2 MB each, 8 MB per edition).",
          );
        return imageFigure(`/api/newsletter-media/${mediaId}`, data);
      }
      const host = new URL(url).hostname;
      if (
        !host.endsWith(".amazonaws.com") &&
        !host.endsWith(".notion-static.com")
      )
        throw new Error("Unrecognized Notion image host.");
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]),
      });
      let type = response.headers.get("content-type")?.split(";")[0] || "";
      if (
        !response.ok ||
        !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type)
      )
        throw new Error("Use PNG, JPEG, GIF or WebP images in the edition.");
      if (Number(response.headers.get("content-length") || 0) > 20000000)
        throw new Error("Each original image must be under 20 MB.");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Image could not be read.");
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 20000000) {
          await reader.cancel();
          throw new Error("Each original image must be under 20 MB.");
        }
        chunks.push(value);
      }
      let body = Buffer.concat(chunks);
      if (type === "image/gif" && size > 2000000)
        throw new Error("Animated GIFs must be under 2 MB.");
      if (size > 200000 && type !== "image/gif") {
        // Optimize photos throughout the edition, preserving transparency for
        // illustrations. Small files and animated GIFs keep their original bytes.
        const source = sharp(body, { limitInputPixels: 40000000 });
        const metadata = await source.metadata();
        const resized = source.rotate().resize({
          width: 1280,
          height: 2400,
          fit: "inside",
          withoutEnlargement: true,
        });
        body = await (
          metadata.hasAlpha
            ? resized.png({ palette: true, quality: 85 })
            : resized.jpeg({ quality: 82 })
        ).toBuffer();
        type = metadata.hasAlpha ? "image/png" : "image/jpeg";
      }
      if (body.length > 2000000 || imageBytes + body.length > 8000000)
        throw new Error(
          "Optimized images exceed the import limit (2 MB each, 8 MB per edition).",
        );
      imageBytes += body.length;
      await saveMedia(mediaId, {
        type,
        body: body.toString("base64"),
        campaignId: id,
      } satisfies StoredMedia);
      src = `/api/newsletter-media/${mediaId}`;
    }
    return imageFigure(src, data);
  }
  function imageFigure(src: string, data: BlockData): string {
    const caption = renderText(data.caption);
    return `<figure style="margin:24px 0"><img src="${escapeHtml(src)}" alt="${escapeHtml((data.caption || []).map((r) => r.plain_text || r.text?.content || "").join(""))}" style="max-width:100%;height:auto;display:block">${caption ? `<figcaption>${caption}</figcaption>` : ""}</figure>`;
  }
  // Read the page before copying media, so slow downloads cannot consume the
  // time needed for subsequent Notion requests. Bound parallel downloads to
  // keep memory use and database writes under control.
  const mediaJobs: (() => Promise<string>)[] = [];
  function deferMedia(job: () => Promise<string>): string {
    const index = mediaJobs.push(job) - 1;
    return `<!--newsletter-media-${id}-${index}-->`;
  }
  let videoBytes = 0;
  async function video(data: BlockData, block: Block): Promise<string> {
    const raw = data.type === "file" ? data.file?.url : data.external?.url;
    let href = safeUrl(raw);
    if (!href || !href.startsWith("https:"))
      throw new Error("A video has an invalid HTTPS URL.");
    if (data.type === "file") {
      const mediaId = assetId(block, href);
      const existing = await getMedia(mediaId);
      if (existing) {
        videoBytes += Buffer.byteLength(existing.body, "base64");
        if (videoBytes > 40000000)
          throw new Error(
            "Videos exceed the import limit (20 MB each, 40 MB per edition).",
          );
        return videoLink(`/api/newsletter-media/${mediaId}`, data);
      }
      const host = new URL(href).hostname;
      if (
        !host.endsWith(".amazonaws.com") &&
        !host.endsWith(".notion-static.com")
      )
        throw new Error("Unrecognized Notion video host.");
      const response = await fetch(href, {
        redirect: "error",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(20000)]),
      });
      const type =
        response.headers
          .get("content-type")
          ?.split(";")[0]
          ?.trim()
          .toLowerCase() || "";
      if (
        !response.ok ||
        !["video/mp4", "video/webm", "video/quicktime", "video/ogg"].includes(
          type,
        )
      )
        throw new Error("Use MP4, WebM, MOV or Ogg videos in the edition.");
      const limit = Math.min(20000000, 40000000 - videoBytes);
      const sizeError =
        "Videos exceed the import limit (20 MB each, 40 MB per edition). Use a permanent public video link for larger files.";
      if (Number(response.headers.get("content-length") || 0) > limit) {
        await response.body?.cancel();
        throw new Error(sizeError);
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Video could not be read.");
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) {
          await reader.cancel();
          throw new Error(sizeError);
        }
        chunks.push(value);
      }
      if (!size) throw new Error("Video is empty.");
      if (videoBytes + size > 40000000) throw new Error(sizeError);
      videoBytes += size;
      await saveMedia(mediaId, {
        type,
        body: Buffer.concat(chunks).toString("base64"),
        campaignId: id,
      });
      href = `/api/newsletter-media/${mediaId}`;
    }
    return videoLink(href, data);
  }
  function videoLink(href: string, data: BlockData): string {
    // Email clients do not reliably play embedded video. Keep a permanent link
    // that opens the browser's player without attaching large files to mail.
    const caption = renderText(data.caption);
    return `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="color:#6b21a8;text-decoration:underline">Watch video</a>${caption ? `<br>${caption}` : ""}</p>`;
  }
  async function children(parent: string, depth = 0): Promise<string> {
    if (depth > 10) throw new Error("The page is nested too deeply.");
    const blocks: Block[] = [];
    let cursor: string | null = null;
    do {
      const result: {
        results: Block[];
        has_more: boolean;
        next_cursor: string | null;
      } = await notion(
        `blocks/${encodeURIComponent(parent)}/children?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      blocks.push(...result.results);
      cursor = result.has_more ? result.next_cursor : null;
      blockCount += result.results.length;
      if (blockCount > 500)
        throw new Error("An edition can contain at most 500 blocks.");
    } while (cursor);
    let html = "";
    let list = "";
    for (const block of blocks) {
      const data = block[block.type] as BlockData;
      const type = block.type;
      const desiredList =
        type === "bulleted_list_item"
          ? "ul"
          : type === "numbered_list_item"
            ? "ol"
            : "";
      if (list && list !== desiredList) {
        html += `</${list}>`;
        list = "";
      }
      if (desiredList && !list) {
        list = desiredList;
        html += `<${list}>`;
      }
      const content = renderText(data?.rich_text);
      const nested = block.has_children
        ? await children(block.id, depth + 1)
        : "";
      const blockColor = preserve ? notionColor(data?.color) : "";
      if (blockColor && !desiredList && !["column", "table_row"].includes(type))
        html += `<div style="${blockColor}">`;
      if (desiredList)
        html += `<li style="margin:8px 0;${blockColor}">${content}${nested}</li>`;
      else if (type === "paragraph")
        html += `<p style="margin:16px 0;line-height:1.65">${content}</p>${nested}`;
      else if (/^heading_[123]$/.test(type)) {
        const level = Number(type.slice(-1)) + (preserve ? 0 : 1);
        html += `<h${level} style="margin:28px 0 12px;${preserve ? `font-size:${[0, 32, 26, 22][level]}px;line-height:1.25` : ""}">${content}</h${level}>${nested}`;
      } else if (["quote", "callout"].includes(type))
        html += `<blockquote style="margin:20px 0;padding:16px;background:#f4effa">${content}${nested}</blockquote>`;
      else if (type === "code")
        html += `<pre style="white-space:pre-wrap;background:#f4effa;padding:16px"><code>${content}</code></pre>`;
      else if (type === "divider") html += "<hr>";
      // Preserve equation source as text: email clients cannot run math scripts.
      else if (type === "equation")
        html += `<p style="margin:24px 0;text-align:center;white-space:pre-wrap">${escapeHtml(data.expression || "")}</p>`;
      else if (type === "image") html += deferMedia(() => image(data, block));
      else if (type === "video") html += deferMedia(() => video(data, block));
      else if (type === "to_do")
        html += `<p>${data.checked ? "☑" : "☐"} ${content}</p>${nested}`;
      else if (type === "table")
        html += `<table style="border-collapse:collapse;width:100%"><tbody>${nested}</tbody></table>`;
      else if (type === "table_row")
        html += `<tr>${(data.cells || []).map((cell) => `<td style="border:1px solid #ddd;padding:8px">${renderText(cell)}</td>`).join("")}</tr>`;
      else if (type === "column_list")
        html += `<table role="presentation" class="notion-columns" style="width:100%;table-layout:fixed;border-collapse:collapse"><tbody><tr>${nested}</tr></tbody></table>`;
      else if (type === "column") {
        const ratio = data.width_ratio;
        const width =
          typeof ratio === "number" && ratio > 0 && ratio <= 1
            ? `width:${ratio * 100}%;`
            : "";
        html += `<td class="notion-column" style="${width}vertical-align:top;padding:0 10px">${nested}</td>`;
      } else if (["synced_block", "toggle"].includes(type))
        html += `${content ? `<p><strong>${content}</strong></p>` : ""}${nested}`;
      else if (
        ["bookmark", "link_preview", "embed", "file", "pdf", "audio"].includes(
          type,
        )
      ) {
        // Signed file URLs expire; require a stable external link for attachments.
        if (data.type === "file")
          throw new Error(
            `Replace the ${type} attachment with a permanent public link before importing.`,
          );
        const href = safeUrl(data.url || data.external?.url);
        if (!href) throw new Error(`Invalid ${type} link.`);
        html += `<p><a href="${escapeHtml(href)}">${renderText(data.caption) || escapeHtml(data.title || `Open ${type}`)}</a></p>`;
      } else
        throw new Error(
          `Notion block “${type}” is not supported. Convert it to text, an image, or a link before importing.`,
        );
      if (blockColor && !desiredList && !["column", "table_row"].includes(type))
        html += "</div>";
    }
    return html + (list ? `</${list}>` : "");
  }
  let html = await children(notionId);
  html = preserve
    ? `<div data-notion-layout="preserve">${html}</div>`
    : `<div data-newsletter-layout="source">${html}</div>`;
  const renderedMedia: string[] = [];
  let nextMedia = 0;
  let mediaFailed = false;
  const workers = Array.from(
    { length: Math.min(3, mediaJobs.length) },
    async () => {
      while (!mediaFailed && nextMedia < mediaJobs.length) {
        const index = nextMedia++;
        try {
          renderedMedia[index] = await mediaJobs[index]!();
        } catch (error) {
          mediaFailed = true;
          throw error;
        }
      }
    },
  );
  const results = await Promise.allSettled(workers);
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
  html = html.replace(
    new RegExp(`<!--newsletter-media-${id}-(\\d+)-->`, "g"),
    (_, index: string) => renderedMedia[Number(index)]!,
  );
  if (!html || Buffer.byteLength(html) > 180000)
    throw new Error("The edition is empty or too large (180 KB HTML limit).");
  return {
    id,
    notionId,
    importMode: mode,
    title,
    html,
    createdAt: new Date().toISOString(),
    createdBy,
  };
}
export function emailDocument(page: ImportedPage, footer = ""): string {
  // Style at delivery time so saved editions receive the same email formatting.
  const content = isPreservedLayout(page.html)
    ? page.html
    : imageLayout(page.html)
        .replace(/<h([2-4])\b[^>]*>/g, (_, level: string) => {
          const size = { "2": 32, "3": 26, "4": 22 }[level];
          return `<h${level} style="margin:32px 0 14px;font-size:${size}px;line-height:1.25;font-weight:700">`;
        })
        .replace(/<img\b[^>]*>/g, (img) => {
          const style =
            "display:block;width:auto;max-width:100%;height:auto;max-height:320px;margin:0 auto;border:0";
          // A width attribute also bounds images in clients with limited CSS support.
          return img
            .replace(/\s(?:style|width|height)="[^"]*"/g, "")
            .replace(/>$/, ` width="420" style="${style}">`);
        })
        .replace(
          /<figure\b[^>]*>/g,
          '<figure style="max-width:420px;margin:20px auto">',
        )
        .replace(
          /<figcaption\b[^>]*>/g,
          '<figcaption style="margin-top:8px;font-size:13px;line-height:1.5;color:#695e72;text-align:center">',
        );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(page.title)}</title><style>@media(max-width:600px){.notion-columns,.notion-columns tbody,.notion-columns tr,.notion-column,.notion-gallery,.notion-gallery tbody,.notion-gallery tr,.notion-gallery-cell{display:block!important;width:100%!important;box-sizing:border-box}.notion-gallery-cell{padding:12px 0!important}}</style></head><body style="margin:0;color:#241632;font-family:Arial,sans-serif;font-size:16px;line-height:1.65"><main style="max-width:640px;margin:auto;padding:32px 20px"><p style="font-size:13px;letter-spacing:2px;text-transform:uppercase;color:#6b21a8">Purdue Hackers / Newsletter</p><h1 style="margin:16px 0 28px;font-size:40px;line-height:1.15;font-weight:700">${escapeHtml(page.title)}</h1>${content}${footer}</main></body></html>`;
}
