import test from "node:test";
import assert from "node:assert/strict";
import { emailDocument } from "../src/lib/admin/email-document.ts";
import { emailImages } from "../src/lib/admin/email-images.ts";

const photo = (src: string) =>
  `<figure style="margin:24px 0"><img src="${src}" alt="Photo"><figcaption>Caption ${src}</figcaption></figure>`;
const columns = (left: string, right: string) =>
  `<table class="notion-columns" style="width:100%;table-layout:fixed"><tbody><tr><td class="notion-column" style="width:40%;padding:0 10px">${left}</td><td class="notion-column" style="width:60%;padding:0 10px">${right}</td></tr></tbody></table>`;

test("Outlook image sizes fit their source columns and preserve portrait/landscape proportions", () => {
  const html = emailImages(
    columns(photo("portrait"), photo("landscape")),
    false,
    {
      portrait: { width: 1000, height: 2000 },
      landscape: { width: 2000, height: 1000 },
    },
  );
  assert.match(html, /<th class="notion-column"[^>]*width="40%"/);
  assert.match(html, /<th class="notion-column"[^>]*width="60%"/);
  assert.match(html, /<img src="portrait"[^>]*width="160" height="320"/);
  assert.match(html, /<img src="landscape"[^>]*width="330" height="165"/);
  assert.ok(!html.includes("<figure"));
  assert.match(html, /<td align="center" style="padding:20px 0 20px"/);
  assert.match(html, /padding:8px 0 0/);
  assert.ok(
    html.indexOf("Caption portrait") < html.indexOf("Caption landscape"),
  );
});

test("base email stays fluid when a mail client removes head styles", () => {
  const html = emailDocument({
    title: "Mobile edition",
    html: `<div data-newsletter-layout="source">${columns(photo("one"), photo("two"))}</div>`,
  });
  const fallback = html
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, "");
  for (const tag of fallback.match(/<(?:table|th|td)\b[^>]*>/g) ?? []) {
    assert.ok(
      !/\bwidth="\d+"/.test(tag),
      `Desktop width leaked into the base layout: ${tag}`,
    );
    assert.ok(
      !/(?:style="|;)\s*width:\s*\d+px/.test(tag),
      `Pixel cell width leaked into the base layout: ${tag}`,
    );
  }
  assert.match(fallback, /class="email-container"[^>]*table-layout:fixed/);
  assert.match(fallback, /<img[^>]*style="display:block;width:100%;max-width:/);
  assert.match(html, /<!--\[if mso\]><table[^>]*width="213"/);
});

test("nested Notion columns use the enclosing cell rather than the whole email width", () => {
  const html = emailImages(
    columns(columns(photo("nested"), photo("other")), photo("right")),
    false,
  );
  // Outer left is 213px; nested left is floor(213 * .4) - 20 = 65px.
  assert.match(html, /<img src="nested"[^>]*width="65"/);
  assert.match(html, /<img src="right"[^>]*width="330"/);
});

test("consecutive photos keep a single vertical gap and photos are never enlarged", () => {
  const html = emailImages(
    photo("small") + '<p style="margin:16px 0"></p>' + photo("second"),
    false,
    {
      small: { width: 120, height: 80 },
    },
  );
  assert.match(html, /<img src="small"[^>]*width="120" height="80"/);
  assert.match(html, /padding:0px 0 20px/);
});

test("email shell uses table widths and Outlook DPI settings without changing source HTML", () => {
  const page = {
    title: '<Newsletter & "friends">',
    html: `<div data-newsletter-layout="source">${columns(photo("one"), photo("two"))}</div>`,
  };
  const original = page.html;
  const html = emailDocument(page);
  assert.equal(page.html, original);
  assert.match(html, /width="640"/);
  assert.match(html, /<o:PixelsPerInch>96/);
  assert.match(html, /padding:28px/);
  assert.match(html, /&lt;Newsletter &amp; &quot;friends&quot;&gt;/);
  assert.ok(!html.includes("<main"));
  assert.match(html, /@media\(max-width:600px\)/);
});

test("preserved Notion colors and column order survive Outlook-safe photo wrappers", () => {
  const html = emailDocument({
    title: "Edition",
    html: `<div data-notion-layout="preserve"><h1 style="color:#d44c47">Heading</h1>${columns(photo("one"), photo("two"))}</div>`,
  });
  assert.match(html, /color:#d44c47/);
  assert.ok(html.indexOf('src="one"') < html.indexOf('src="two"'));
  assert.ok(!html.includes("<figure"));
});
