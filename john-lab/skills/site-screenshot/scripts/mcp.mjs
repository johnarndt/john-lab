#!/usr/bin/env node
// MCP server (stdio) exposing one tool: screenshot_site.
// Saves full-page PNGs + viewport tiles to disk and returns the tiles inline as images.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import os from 'node:os';
import path from 'node:path';
import { capture, VIEWPORTS } from './capture.mjs';

const DEFAULT_ROOT = process.env.SITE_SHOT_DIR || path.join(os.homedir(), 'site-screenshots');

const server = new McpServer({ name: 'site-screenshot', version: '1.0.0' });

server.registerTool(
  'screenshot_site',
  {
    title: 'Full-page website screenshot',
    description:
      'Capture full-page screenshots of a URL or bare domain (e.g. "example.com" or "localhost:3000") at desktop and/or mobile widths, ' +
      'for design review. Scrolls the page first so lazy content loads and freezes animations. Writes a full-page PNG plus ' +
      'viewport-width tiles (top to bottom) to disk and returns the tiles inline as images, in page order. ' +
      'Use paths to capture several pages of the same site. Returned file paths can be re-read later to compare before/after.',
    inputSchema: {
      url: z.string().describe('URL or bare domain. Bare localhost/*.test hosts get http://, others https://.'),
      paths: z.array(z.string()).optional().describe('Paths on the same site to capture, e.g. ["/", "/pricing"]. Default: just the url.'),
      viewports: z
        .array(z.enum(Object.keys(VIEWPORTS)))
        .optional()
        .describe('desktop=1440, laptop=1280, tablet=820, mobile=390 CSS px wide. Default ["desktop","mobile"].'),
      hide_banners: z.boolean().optional().describe('Hide common cookie/consent banners. Default false.'),
      dark_mode: z.boolean().optional().describe('Emulate prefers-color-scheme: dark. Default false.'),
      out_dir: z.string().optional().describe(`Folder to write into. Default ${DEFAULT_ROOT}/<host>/<timestamp>.`),
      return_images: z.boolean().optional().describe('Return tiles inline as images. Default true; false returns file paths only.'),
      max_images: z.number().int().min(1).max(40).optional().describe('Cap on inline images returned (first tiles of each shot are favoured). Default 12.'),
    },
  },
  async ({ url, paths, viewports, hide_banners, dark_mode, out_dir, return_images = true, max_images = 12 }) => {
    let outDir = out_dir;
    if (!outDir) {
      const { normalizeUrl } = await import('./capture.mjs');
      const host = new URL(normalizeUrl(url)).host.replace(/[^a-z0-9.-]+/gi, '_');
      const d = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
      outDir = path.join(DEFAULT_ROOT, host, d);
    }
    let m;
    try {
      m = await capture({
        url,
        paths: paths || [],
        viewports: viewports || ['desktop', 'mobile'],
        outDir,
        hideBanners: !!hide_banners,
        darkMode: !!dark_mode,
        inlineJpeg: return_images,
      });
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: `Capture failed: ${e.message}` }] };
    }

    // Choose which tiles to inline: round-robin across shots so every page/viewport gets its top tiles first.
    const picks = new Set();
    if (return_images) {
      for (let row = 0; picks.size < max_images; row++) {
        let any = false;
        m.shots.forEach((s, si) => {
          if (row < s.tiles.length && picks.size < max_images) { picks.add(`${si}:${row}`); any = true; }
        });
        if (!any) break;
      }
    }

    const content = [];
    const lines = [`Saved to ${m.outDir} (manifest.json has everything).`];
    m.shots.forEach((s, si) => {
      const head = `${s.target} @ ${s.viewport} (${s.width}px wide${s.height ? `, ${s.height}px tall` : ''}${s.status ? `, HTTP ${s.status}` : ''})`;
      if (s.error) { lines.push(`✗ ${head}: ${s.error}`); return; }
      lines.push(`✓ ${head}: "${s.title}"${s.finalUrl !== s.target ? ` → redirected to ${s.finalUrl}` : ''}`);
      if (s.files.full) lines.push(`  full: ${s.files.full}`);
      s.tiles.forEach((t, ti) => {
        const shown = picks.has(`${si}:${ti}`);
        lines.push(`  tile ${ti + 1}/${s.tiles.length} (y=${t.y}–${t.y + t.height})${shown ? ' [shown below]' : ''}: ${t.file}`);
      });
      s.warnings.forEach((w) => lines.push(`  ! ${w}`));
    });
    const hidden = m.shots.reduce((n, s) => n + s.tiles.length, 0) - picks.size;
    if (return_images && hidden > 0) lines.push(`${hidden} tile(s) not inlined; Read their paths above to view them.`);
    content.push({ type: 'text', text: lines.join('\n') });

    m.shots.forEach((s, si) =>
      s.tiles.forEach((t, ti) => {
        if (!picks.has(`${si}:${ti}`) || !t.jpeg) return;
        content.push({ type: 'text', text: `${s.target} @ ${s.viewport}, tile ${ti + 1}/${s.tiles.length}` });
        content.push({ type: 'image', data: t.jpeg.toString('base64'), mimeType: 'image/jpeg' });
      })
    );
    return { content };
  }
);

await server.connect(new StdioServerTransport());
