import type { APIRoute } from "astro";

export const prerender = false;

export const GET: APIRoute = ({ redirect }) => redirect("/sitemap.xml", 301);
export const HEAD = GET;
