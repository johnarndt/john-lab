#!/usr/bin/env node
// CLI: node shot.mjs <url|domain> [options]
import { parseArgs } from 'node:util';
import { capture, VIEWPORTS } from './capture.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    viewports: { type: 'string', short: 'v', default: 'desktop,mobile' },
    paths: { type: 'string', short: 'p' },
    out: { type: 'string', short: 'o' },
    'tile-height': { type: 'string', default: '1600' },
    scale: { type: 'string', default: '1' },
    'max-height': { type: 'string', default: '20000' },
    wait: { type: 'string', default: '800' },
    'hide-banners': { type: 'boolean', default: false },
    dark: { type: 'boolean', default: false },
    'no-full': { type: 'boolean', default: false },
    jpeg: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help || !positionals[0]) {
  console.log(`Usage: shot.mjs <url|domain> [options]
  -v, --viewports   comma list of ${Object.keys(VIEWPORTS).join('|')} (default desktop,mobile)
  -p, --paths       comma list of paths on the same site, e.g. /,/pricing,/about
  -o, --out         output folder (default ./screenshots/<host>/<timestamp>)
  --tile-height     slice height in CSS px (default 1600)
  --scale           device scale factor (default 1; 2 = retina, 4x the pixels)
  --max-height      cap on captured page height (default 20000)
  --wait            extra settle time in ms after load (default 800)
  --hide-banners    hide common cookie/consent banners
  --dark            emulate prefers-color-scheme: dark
  --no-full         skip the single full-page image, tiles only
  --jpeg            write JPEG instead of PNG`);
  process.exit(values.help ? 0 : 1);
}

const list = (s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);
try {
  const m = await capture({
    url: positionals[0],
    paths: list(values.paths),
    viewports: list(values.viewports),
    outDir: values.out,
    tileHeight: Number(values['tile-height']),
    scale: Number(values.scale),
    maxHeight: Number(values['max-height']),
    waitMs: Number(values.wait),
    hideBanners: values['hide-banners'],
    darkMode: values.dark,
    fullPng: !values['no-full'],
    format: values.jpeg ? 'jpeg' : 'png',
  });
  console.log(JSON.stringify(m, null, 2));
  process.exit(m.shots.some((s) => s.error) ? 2 : 0);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
