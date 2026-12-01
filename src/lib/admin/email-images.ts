export type ImageDimensions = Record<string, { width: number; height: number }>;

const tableStyle =
  "border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt";
const figure = String.raw`<figure\b[^>]*>(?:(?!<\/figure>)[\s\S])*<\/figure>`;

function attribute(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\b${name}="([^"]*)"`, "i"))?.[1];
}

function setAttribute(tag: string, name: string, value: string): string {
  const pattern = new RegExp(`\\s${name}="[^"]*"`, "i");
  return pattern.test(tag)
    ? tag.replace(pattern, ` ${name}="${value}"`)
    : tag.replace(/\s*\/?>$/, ` ${name}="${value}">`);
}

// This processes only our generated import HTML, not arbitrary user markup.
// Count direct cells so nested Notion columns retain their own available width.
function columnCounts(html: string): Map<number, number> {
  const counts = new Map<number, number>();
  const tables: { start: number; cells: number; firstRowDone: boolean }[] = [];
  for (const match of html.matchAll(/<\/?(?:table|tr|td|th)\b[^>]*>/gi)) {
    const tag = match[0];
    if (/^<table\b/i.test(tag))
      tables.push({ start: match.index!, cells: 0, firstRowDone: false });
    else if (/^<\/table/i.test(tag)) {
      const table = tables.pop();
      if (table) counts.set(table.start, Math.max(1, table.cells));
    } else {
      const table = tables.at(-1);
      if (table && /^<\/(?:tr)\b/i.test(tag)) table.firstRowDone = true;
      else if (table && !table.firstRowDone && /^<(?:td|th)\b/i.test(tag))
        table.cells++;
    }
  }
  return counts;
}

function horizontalPadding(style: string): number {
  const value = style.match(/(?:^|;)\s*padding:\s*([^;]+)/i)?.[1];
  if (!value) return 0;
  const parts = value
    .trim()
    .split(/\s+/)
    .map((part) => Number.parseFloat(part) || 0);
  return parts.length === 1
    ? parts[0]! * 2
    : parts.length < 4
      ? parts[1]! * 2
      : parts[1]! + parts[3]!;
}

export function emailImages(
  html: string,
  preserve: boolean,
  dimensions: ImageDimensions = {},
  contentWidth = 584,
): string {
  const counts = columnCounts(html);
  const tables: { width: number; columns: number }[] = [];
  const cells: number[] = [];
  const galleries: boolean[] = [];
  const responsiveHeaders: boolean[] = [];
  let previousFigureEnd = -1;
  const available = () => cells.at(-1) ?? contentWidth;

  function image(tag: string): string {
    const src = attribute(tag, "src") ?? "";
    const size = dimensions[src.replace(/&amp;/g, "&")];
    let width = Math.min(available(), preserve ? contentWidth : 420);
    let height: number | undefined;
    if (size && size.width > 0 && size.height > 0) {
      const scale = Math.min(
        1,
        width / size.width,
        preserve ? 1 : 320 / size.height,
      );
      width = Math.max(1, Math.floor(size.width * scale));
      height = Math.max(1, Math.floor(size.height * scale));
    }
    let output = tag.replace(/\s(?:style|width|height)="[^"]*"/gi, "");
    output = setAttribute(output, "width", String(width));
    if (height) output = setAttribute(output, "height", String(height));
    const fluid = setAttribute(
      output,
      "style",
      `display:block;width:100%;max-width:${width}px;height:auto;${preserve ? "" : "max-height:320px;"}margin:0 auto;border:0`,
    );
    // Classic Outlook needs a numeric constraint; keep it inside an MSO-only
    // wrapper so it cannot become the mobile client's minimum table width.
    return `<!--[if mso]><table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" width="${width}" style="width:${width}px;${tableStyle}"><tr><td width="${width}"><![endif]-->${fluid}<!--[if mso]></td></tr></table><![endif]-->`;
  }

  return html.replace(
    new RegExp(`${figure}|<\\/?(?:table|td|th)\\b[^>]*>|<img\\b[^>]*>`, "gi"),
    (tag, offset: number) => {
      if (/^<figure\b/i.test(tag)) {
        const img = tag.match(/<img\b[^>]*>/i)?.[0];
        if (!img) return tag;
        const caption = tag.match(
          /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i,
        )?.[1];
        const width = Math.min(available(), preserve ? contentWidth : 420);
        const adjacent =
          previousFigureEnd >= 0 &&
          /^(?:\s|<p\b[^>]*>(?:\s|<br\s*\/?>)*<\/p>)*$/i.test(
            html.slice(previousFigureEnd, offset),
          );
        previousFigureEnd = offset + tag.length;
        const gallery = galleries.at(-1) ?? false;
        const top = gallery || adjacent ? 0 : preserve ? 24 : 20;
        const bottom = gallery ? 0 : preserve ? 24 : 20;
        // Cell padding survives Outlook's Word renderer; figure margins do not.
        return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;${tableStyle}"><tbody><tr><td align="center" style="padding:${top}px 0 ${bottom}px"><table role="presentation" class="email-photo" border="0" cellpadding="0" cellspacing="0" align="center" width="100%" style="width:100%;max-width:${width}px;table-layout:fixed;${tableStyle}"><tbody><tr><td align="center" style="padding:0;font-size:0;line-height:0">${image(img)}</td></tr>${caption ? `<tr><td align="center" style="padding:8px 0 0;font-family:Arial,sans-serif;font-size:13px;line-height:150%;color:#695e72;text-align:center;font-style:italic">${caption}</td></tr>` : ""}</tbody></table></td></tr></tbody></table>`;
      }
      if (/^<table\b/i.test(tag)) {
        const width = available();
        tables.push({ width, columns: counts.get(offset) ?? 1 });
        if (!/class="notion-(?:columns|gallery)/i.test(tag)) return tag;
        let output = tag;
        for (const [name, value] of Object.entries({
          width: "100%",
          border: "0",
          cellpadding: "0",
          cellspacing: "0",
        }))
          output = setAttribute(output, name, value);
        return setAttribute(
          output,
          "style",
          `${attribute(output, "style") ?? ""};${tableStyle}`,
        );
      }
      if (/^<\/table/i.test(tag)) {
        tables.pop();
        return tag;
      }
      if (/^<(?:td|th)\b/i.test(tag)) {
        const table = tables.at(-1) ?? { width: contentWidth, columns: 1 };
        const style = attribute(tag, "style") ?? "";
        const percent =
          style.match(/(?:^|;)\s*width:\s*([\d.]+)%/i)?.[1] ??
          attribute(tag, "width")?.match(/^([\d.]+)%$/)?.[1];
        const width = Math.max(
          1,
          Math.floor(
            table.width * (percent ? Number(percent) / 100 : 1 / table.columns),
          ) - horizontalPadding(style),
        );
        cells.push(width);
        galleries.push(/class="notion-gallery-cell\b/i.test(tag));
        const layoutCell = /class="notion-(?:column|gallery-cell)/i.test(tag);
        const header = layoutCell && /^<td\b/i.test(tag);
        responsiveHeaders.push(header);
        if (!layoutCell) return tag;
        // Outlook on iOS reflows layout headers more reliably than layout td
        // cells. Keep normal text styling and presentation-table semantics.
        if (header) tag = tag.replace(/^<td\b/i, "<th");
        const fraction = percent ? Number(percent) : 100 / table.columns;
        let output = setAttribute(tag, "width", `${fraction}%`);
        output = setAttribute(output, "valign", "top");
        return setAttribute(
          output,
          "style",
          `${style.replace(/(?:^|;)\s*width:[^;]*/gi, "")};width:${fraction}%;box-sizing:border-box;overflow-wrap:anywhere;font-weight:normal;text-align:left`,
        );
      }
      if (/^<\/(?:td|th)/i.test(tag)) {
        cells.pop();
        galleries.pop();
        if (responsiveHeaders.pop()) return tag.replace(/^<\/td\b/i, "</th");
        return tag;
      }
      return image(tag);
    },
  );
}
