---
name: site-screenshot
description: Take full-page screenshots of a website or domain (live site, staging, or a localhost dev server) at desktop and mobile widths, then look at them for design review. Use when the user says 'screenshot this site', 'how does the page look', 'review the design of', 'check it on mobile', or 'compare before and after', or wants a design feedback loop: change the CSS, screenshot, critique, repeat.
---

# Site screenshot for design feedback

Captures the whole page, not just the first screen. It scrolls first so lazy-loaded sections render, freezes animations, then writes:

- `<page>__<viewport>__full.png`: the whole page as one image (for the user, or to hand to other tools)
- `<page>__<viewport>__tileNNofMM.png`: the page cut into 1600px-tall slices, top to bottom
- `manifest.json`: URL, HTTP status, title, page height, every file path, warnings

**Read the tiles, not the full image.** A 9000px-tall page squeezed into one image gets downscaled until the text can't be read. Tiles stay at true size.

The scripts are in `scripts/` in this skill's folder (the base directory shown when the skill loads). Below, `SKILL_DIR` means that folder.

## Setup (once)

Needs Node 18+ and Google Chrome. Chrome runs headless, so no browser download is needed.

```bash
npm install --prefix SKILL_DIR/scripts
```

If `SKILL_DIR/scripts/node_modules` is missing, run that before anything else.

Optional: register the MCP server, so screenshots come back as images inside the tool result:

```bash
claude mcp add --scope user site-screenshot -- node SKILL_DIR/scripts/mcp.mjs
```

## Two ways to run it

1. **MCP tool `screenshot_site`** (server `site-screenshot`), if it's connected. It returns the tiles inline as images, so you see them right away. It saves to `~/site-screenshots/<host>/<timestamp>/` unless `out_dir` is given (or the `SITE_SHOT_DIR` env var). Images are capped at `max_images` (default 12). Any tiles not returned inline are listed by path, so Read those.
2. **CLI**, if the MCP isn't set up:
   ```bash
   node SKILL_DIR/scripts/shot.mjs <url|domain> [-v desktop,mobile] [-p /,/pricing] [-o DIR] [--hide-banners] [--dark]
   ```
   It prints the manifest JSON. Then Read the tile paths in order. With no `-o`, it writes to `./screenshots/<host>/<timestamp>/` in the current folder.

Viewports: `desktop` 1440, `laptop` 1280, `tablet` 820, `mobile` 390 (CSS px). Bare domains get `https://`. `localhost`, `127.0.0.1` and `*.test` get `http://`.

## The feedback loop

1. **Capture a baseline.** Use desktop + mobile unless the user names something else. For a project, put it in the repo's `screenshots/` (or `out_dir`) so later rounds sit next to it. Add `screenshots/` to `.gitignore` unless the user wants them committed.
2. **Look at every tile in order**, desktop first and then mobile. Give specific critique tied to a tile and a position. For example: "desktop tile 2, the pricing cards: the CTA contrast is low and the three cards have unequal heights." Cover hierarchy, spacing rhythm, type scale, alignment, contrast, image quality, broken or overlapping elements, and mobile-only problems (overflow, tap target size, stacked order). Also note cookie banners, sticky headers covering content, and empty sections where lazy content failed to load.
3. **Change the code** (when it's the user's project and they asked for changes).
4. **Re-capture into a new timestamped folder.** Compare the same tiles before and after, and say what improved and what regressed. Tile boundaries shift if page height changes, so match by content, not tile number.
5. Repeat until the user is happy. Keep the before/after folders so the user can flip between them.

## Tips

- If a site shows a consent banner that hides content, re-run with `hide_banners` / `--hide-banners` (it hides the common consent tools, not custom-built banners). Mention the banner either way, because real visitors see it.
- For a local dev server, make sure it's running first. A failed load shows up as `error` in the manifest (or a ✗ line from the MCP).
- A `404`/`500` status or a redirect to a login page appears in the output. Report it rather than critiquing an error page.
- Use `--scale 2` only when checking retina sharpness. It makes 4x the pixels.
- Pages taller than 20000px are cut off at that height, and a warning is added.
- Only screenshot sites the user asked about. It loads pages like a normal visitor; it doesn't log in or fill forms.
