---
title: "Build the documentation site"
summary: "Build and check the Games documentation independently of the applications."
kind: guide
audience: [developer, maintainer]
quality: unverified
tags: [documentation, development]
---

# Build the documentation site

Use the Node version in `.node-version` and pnpm 11.13.1. From the repository
root, run:

```sh
pnpm --dir .vitepress install --frozen-lockfile
scripts/docs-site-build
```

The site is written to `.vitepress/dist`. Its dependencies have a separate
lockfile so this build needs neither application packages nor design-system
tarballs. CI runs this build as well as the application checks.

Every tracked Markdown file becomes a page. README files become directory
indexes, and hidden directories become visible paths in the prepared source
copy. Source pages stay plain Markdown. Links to other repository files point
to the corresponding GitHub revision.

`docs-groups.json` assigns each source path exactly one sidebar group. Ordinary
pages carry title, summary, kind, audience, quality and tags in front matter.
Agent instructions, README files and design-tool briefs declare those values
in the metadata map instead, preserving the formats their readers expect.
File metadata takes precedence. The committed undeclared-page ceiling is zero.
Update dates come from Git history; shallow clones report no date.

The shared npm theme supplies the site bar, title, footer and Status frame.
The build checks metadata, grouping, links, raw-file hashes, page coverage and
shared chrome on every page, including the 404 page. A failed check stops the
build. Status reports unavailable release or test information explicitly.

The output also includes `corpus.json`, `/raw/` copies of every source page,
and a generated Markdown Status page. These files describe the current
checkout for documentation clients; they are separate from an installed SDK's
packaged documentation.

## Workers Builds handoff

The owner connects a Workers Builds project for `sk-games-docs`, tracking
`main`, with these settings:

| Setting | Value |
| --- | --- |
| Root directory | `.vitepress` |
| Build command | `pnpm install --frozen-lockfile && ../scripts/docs-site-build` |
| Output directory | `dist` (repository path `.vitepress/dist`) |
| Wrangler configuration | `../wrangler.docs.jsonc` |
| Deploy command | `npx wrangler deploy --config ../wrangler.docs.jsonc` |

The assets-only Worker declares `games.docs.spellkave.com`. Workers development
and preview URLs are disabled. The repository has no docs deployment workflow;
connecting the project and any domain or access configuration need the owner's
separate action.
