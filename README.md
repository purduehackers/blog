# Purdue Hackers Blog

Where we share our magic with the world ✨💛⚡️

Read about our projects, Hack Nights, and what we're up to at [blog.purduehackers.com](https://blog.purduehackers.com), or subscribe via [RSS](https://blog.purduehackers.com/rss.xml).

## Run locally

With Node.js 22 and pnpm 9 installed, run from the repository root:

```sh
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). Markdown and MDX posts work without newsletter credentials. To preview the RSS feed or work on newsletter features locally, set up the SQLite database described in the [newsletter maintainer guide](docs/newsletter.md).

Run `pnpm test` for the test suite and `pnpm build` for Astro checks and the production build.

## Edit the blog

- [`src/content/blog/`](src/content/blog/) contains Markdown and MDX posts. See [Writing posts](docs/content.md) for frontmatter, authors, cover images, and links to external articles.
- [`public/posts/`](public/posts/) contains post images. Put new images in a folder named after the post slug.
- [`src/pages/`](src/pages/) and [`src/components/`](src/components/) contain the Astro routes and shared UI.

Organizers import newsletter editions from Notion through `/admin`. The blog stores these editions in Turso and serves published editions at `/posts/<edition-id>`. See the [newsletter maintainer guide](docs/newsletter.md) for setup, publishing, and sending.

## Credits

The design uses Purdue Hackers components, navigation from the
[events site](https://events.purduehackers.com/), and generated avatars from
[Purdue Hackers ID](https://github.com/purduehackers/id). Pixel icons are from
[HackerNoon's Pixel Icon Library](https://github.com/hackernoon/pixel-icon-library)
(CC BY 4.0).
