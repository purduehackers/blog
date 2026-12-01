import { escapeHtml } from "./html.ts";
import { isPreservedLayout, imageLayout } from "./image-layout.ts";
import type { ImportedPage } from "./notion.ts";
import { emailImages, type ImageDimensions } from "./email-images.ts";

export function emailDocument(
  page: Pick<ImportedPage, "title" | "html">,
  footer = "",
  dimensions: ImageDimensions = {},
): string {
  // Style at delivery time so saved editions receive the same email formatting.
  const preserve = isPreservedLayout(page.html);
  const source = preserve
    ? page.html
    : imageLayout(page.html).replace(
        /<h([2-4])\b[^>]*>/g,
        (_, level: string) => {
          const size = { "2": 24, "3": 20, "4": 16 }[level];
          return `<h${level} style="margin:28px 0 12px;font-size:${size}px;line-height:125%;font-weight:700">`;
        },
      );
  const content = emailImages(source, preserve, dimensions).replace(
    /line-height:\s*(1(?:\.\d+)?)(?=[;"}])/g,
    (_, value: string) => `line-height:${Number(value) * 100}%`,
  );
  return `<!doctype html><html lang="en" xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(page.title)}</title><!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]--><style>@media(min-width:601px){.email-content{padding:28px!important}}body,table,td{font-family:Arial,sans-serif}table{mso-table-lspace:0pt;mso-table-rspace:0pt}img{border:0;outline:none;text-decoration:none}@media(max-width:600px){.email-container{width:100%!important}.email-content{padding:20px 16px!important}.notion-column{padding-left:0!important;padding-right:0!important}.notion-columns,.notion-columns tbody,.notion-columns tr,.notion-column,.notion-gallery,.notion-gallery tbody,.notion-gallery tr,.notion-gallery-cell{display:block!important;width:100%!important;box-sizing:border-box}.notion-gallery-cell{padding:12px 0!important}.email-photo{width:100%!important;max-width:100%!important}.email-photo img{width:auto!important;max-width:100%!important}}</style></head><body style="margin:0;padding:0;color:#241632;font-family:Arial,sans-serif;font-size:16px;line-height:165%"><table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse"><tbody><tr><td align="center" style="padding:0"><!--[if mso]><table role="presentation" border="0" cellpadding="0" cellspacing="0" width="640"><tr><td><![endif]--><table role="presentation" border="0" cellpadding="0" cellspacing="0" class="email-container" align="center" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse"><tbody><tr><td class="email-content" style="padding:28px 16px;font-family:Arial,sans-serif;font-size:16px;line-height:165%;color:#241632;overflow-wrap:anywhere"><p style="font-size:12px;color:#6b21a8;letter-spacing:2px;line-height:165%">PURDUE HACKERS / NEWSLETTER</p><h1 style="font-size:32px;line-height:120%;font-weight:700">${escapeHtml(page.title)}</h1>${content}${footer}</td></tr></tbody></table><!--[if mso]></td></tr></table><![endif]--></td></tr></tbody></table></body></html>`;
}
