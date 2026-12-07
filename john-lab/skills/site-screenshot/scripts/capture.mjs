// Core capture logic shared by the CLI (shot.mjs) and the MCP server (mcp.mjs).
// Uses the locally installed Google Chrome via playwright-core, so no browser download is needed.
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import path from 'node:path';

export const VIEWPORTS = {
  desktop: { width: 1440, height: 900, isMobile: false, hasTouch: false },
  laptop: { width: 1280, height: 800, isMobile: false, hasTouch: false },
  tablet: { width: 820, height: 1180, isMobile: true, hasTouch: true },
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true },
};

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

export function normalizeUrl(input) {
  let u = String(input).trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) {
    const local = /^(localhost|127\.0\.0\.1|\[::1\]|[^/]+\.(localhost|test))(:\d+)?(\/|$)/i.test(u);
    u = (local ? 'http://' : 'https://') + u;
  }
  return new URL(u).toString();
}

function slug(s) {
  return s.replace(/^https?:\/\//, '').replace(/[^a-z0-9.-]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'page';
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// CSS that makes screenshots deterministic: no animations/transitions/caret blink.
const FREEZE_CSS = `
*, *::before, *::after {
  animation-duration: 0s !important; animation-delay: 0s !important;
  transition-duration: 0s !important; transition-delay: 0s !important;
  caret-color: transparent !important; scroll-behavior: auto !important;
}`;

// Common cookie/consent banner selectors, hidden only when hideBanners is on.
const BANNER_CSS = `
#onetrust-banner-sdk, #onetrust-consent-sdk, #CybotCookiebotDialog, .cc-window, .cookie-banner,
#cookie-banner, [id*="cookie-consent" i], [class*="cookie-consent" i], [aria-label*="cookie" i][role="dialog"],
#usercentrics-root, .osano-cm-window, #truste-consent-track, .qc-cmp2-container { display: none !important; }`;

async function autoScroll(page) {
  // Scroll the whole page in steps so lazy-loaded images/sections render, then return to top.
  await page.evaluate(async () => {
    const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
    let last = -1;
    for (let i = 0; i < 200; i++) {
      window.scrollBy(0, step);
      await new Promise((r) => setTimeout(r, 120));
      const y = window.scrollY;
      if (y === last) break;
      last = y;
    }
    window.scrollTo(0, 0);
  });
}

async function waitForImages(page, timeout) {
  await page
    .evaluate(
      (t) =>
        Promise.race([
          Promise.all(
            [...document.images]
              .filter((img) => !img.complete)
              .map((img) => new Promise((r) => { img.onload = img.onerror = r; }))
          ),
          new Promise((r) => setTimeout(r, t)),
        ]),
      timeout
    )
    .catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
}

/**
 * Capture one or more pages at one or more viewports.
 * Returns a manifest describing every file written.
 */
export async function capture({
  url,
  paths = [],
  viewports = ['desktop', 'mobile'],
  outDir,
  tileHeight = 1600,
  scale = 1,
  maxHeight = 20000,
  waitMs = 800,
  timeoutMs = 45000,
  hideBanners = false,
  darkMode = false,
  fullPng = true,
  format = 'png',
  inlineJpeg = false, // MCP: also keep a JPEG buffer of each tile in memory (not written to the manifest)
} = {}) {
  if (!url) throw new Error('url is required');
  const base = normalizeUrl(url);
  const targets = paths.length ? paths.map((p) => new URL(p, base).toString()) : [base];
  const root = path.resolve(outDir || path.join(process.cwd(), 'screenshots', slug(new URL(base).host), stamp()));
  await fs.mkdir(root, { recursive: true });

  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  } catch (e) {
    throw new Error(`Could not launch Google Chrome (${e.message.split('\n')[0]}). Install Chrome or run "npx playwright install chromium".`);
  }

  const manifest = { url: base, outDir: root, capturedAt: new Date().toISOString(), shots: [] };
  try {
    for (const target of targets) {
      for (const vpName of viewports) {
        const vp = VIEWPORTS[vpName];
        if (!vp) throw new Error(`Unknown viewport "${vpName}". Use: ${Object.keys(VIEWPORTS).join(', ')}`);
        const ctx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          deviceScaleFactor: scale,
          isMobile: vp.isMobile,
          hasTouch: vp.hasTouch,
          userAgent: vp.isMobile ? MOBILE_UA : undefined,
          colorScheme: darkMode ? 'dark' : 'light',
          reducedMotion: 'reduce',
          ignoreHTTPSErrors: true,
        });
        const page = await ctx.newPage();
        const shot = { target, viewport: vpName, width: vp.width, files: {}, tiles: [], warnings: [] };
        try {
          const resp = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
          shot.status = resp?.status() ?? null;
          shot.finalUrl = page.url();
          await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => shot.warnings.push('network never went idle (continued anyway)'));
          await page.addStyleTag({ content: FREEZE_CSS + (hideBanners ? BANNER_CSS : '') }).catch(() => {});
          await autoScroll(page);
          await waitForImages(page, 5000);
          await page.waitForTimeout(waitMs);
          shot.title = await page.title();

          let fullHeight = await page.evaluate(() =>
            Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0)
          );
          if (fullHeight > maxHeight) {
            shot.warnings.push(`page is ${fullHeight}px tall; capped at ${maxHeight}px`);
            fullHeight = maxHeight;
          }
          shot.height = fullHeight;

          const name = `${slug(new URL(target).pathname === '/' ? 'home' : new URL(target).pathname)}__${vpName}`;
          const ext = format === 'jpeg' ? 'jpg' : 'png';
          const opts = (extra) => ({ type: format, ...(format === 'jpeg' ? { quality: 82 } : {}), ...extra });

          if (fullPng) {
            const full = path.join(root, `${name}__full.${ext}`);
            await page.screenshot(opts({ path: full, fullPage: true, clip: { x: 0, y: 0, width: vp.width, height: fullHeight } }));
            shot.files.full = full;
          }

          // Tiles: viewport-width slices. Claude downscales very tall images until text is unreadable,
          // so these are what should be read for design review.
          const n = Math.ceil(fullHeight / tileHeight);
          for (let i = 0; i < n; i++) {
            const y = i * tileHeight;
            const h = Math.min(tileHeight, fullHeight - y);
            const file = path.join(root, `${name}__tile${String(i + 1).padStart(2, '0')}of${String(n).padStart(2, '0')}.${ext}`);
            const clip = { x: 0, y, width: vp.width, height: h };
            await page.screenshot(opts({ path: file, fullPage: true, clip }));
            const tile = { file, y, height: h };
            if (inlineJpeg) {
              Object.defineProperty(tile, 'jpeg', {
                value: await page.screenshot({ type: 'jpeg', quality: 70, fullPage: true, clip }),
                enumerable: false,
              });
            }
            shot.tiles.push(tile);
          }
        } catch (e) {
          shot.error = e.message.split('\n')[0];
        } finally {
          await ctx.close();
        }
        manifest.shots.push(shot);
      }
    }
  } finally {
    await browser.close();
  }
  await fs.writeFile(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}
