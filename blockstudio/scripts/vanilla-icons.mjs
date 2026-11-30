#!/usr/bin/env node
/**
 * Map the locally downloaded Vanilla 3 icon pack to app icon names.
 *
 *   node scripts/vanilla-icons.mjs inspect   # list what is in assets/icons-local (always run first)
 *   node scripts/vanilla-icons.mjs slice <sheet.png> <cellPx> [gapPx] [marginPx] <names.txt>
 *                                            # cut a grid sprite sheet into named PNGs
 *   node scripts/vanilla-icons.mjs map       # write assets/icons-local/manifest.js
 *   node scripts/vanilla-icons.mjs clear     # delete manifest.js (back to Lucide)
 *
 * The pack is personal-use only. This script never uploads or copies files outside
 * assets/icons-local/, and that folder is gitignored.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gridCells, looksLikeSheet, manifestSource, matchIcons, pngSize } from './vanilla-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'assets', 'icons-local');
const MANIFEST = path.join(DIR, 'manifest.js');

function walk(dir, rel = '') {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), r));
    else out.push(r);
  }
  return out;
}

const cmd = process.argv[2] ?? 'inspect';
const files = walk(DIR).filter((f) => f !== 'manifest.js' && f !== 'map.json');

if (cmd === 'inspect') {
  if (!files.length) {
    console.log(`No files in ${path.relative(ROOT, DIR)}/. Unzip the Vanilla pack there, then run this again.`);
    process.exit(0);
  }
  const byExt = {};
  for (const f of files) {
    const ext = path.extname(f).toLowerCase() || '(none)';
    (byExt[ext] ??= []).push(f);
  }
  console.log('File types:', Object.fromEntries(Object.entries(byExt).map(([k, v]) => [k, v.length])));
  for (const f of (byExt['.png'] ?? []).slice(0, 400)) {
    const size = pngSize(fs.readFileSync(path.join(DIR, f)));
    console.log(`${looksLikeSheet(size) ? 'SHEET?' : '      '} ${size ? `${size.width}x${size.height}` : '?'}\t${f}`);
  }
  if (byExt['.svg']) console.log(`\n${byExt['.svg'].length} SVG files: React Native <Image> can't show SVG. Export PNGs or extend src/icons.ts.`);
  if (byExt['.zip']) console.log('\nThere is still a .zip in the folder. Unzip it first.');
  console.log('\nNext: if the PNGs are individual icons, run `map`. If they are sheets, run `slice` first.');
} else if (cmd === 'slice') {
  const [, , , sheet, cellS, ...rest] = process.argv;
  const namesFile = rest.pop();
  const [gap = 0, margin = 0] = rest.map(Number);
  if (!sheet || !cellS || !namesFile) {
    console.error('usage: slice <sheet.png> <cellPx> [gapPx] [marginPx] <names.txt>  (names.txt: one name per cell, "-" to skip)');
    process.exit(1);
  }
  const { PNG } = await import('pngjs');
  const src = PNG.sync.read(fs.readFileSync(path.resolve(DIR, sheet)));
  const names = fs.readFileSync(path.resolve(DIR, namesFile), 'utf8').split(/\r?\n/).map((s) => s.trim());
  const cells = gridCells(src.width, src.height, Number(cellS), gap, margin);
  const outDir = path.join(DIR, 'sliced');
  fs.mkdirSync(outDir, { recursive: true });
  let n = 0;
  cells.forEach((c, i) => {
    const name = names[i];
    if (!name || name === '-') return;
    const out = new PNG({ width: c.w, height: c.h });
    PNG.bitblt(src, out, c.x, c.y, c.w, c.h, 0, 0);
    fs.writeFileSync(path.join(outDir, `${name}.png`), PNG.sync.write(out));
    n++;
  });
  console.log(`Wrote ${n} icons to ${path.relative(ROOT, outDir)}/ (${cells.length} cells in the grid).`);
} else if (cmd === 'map') {
  const pngs = files.filter((f) => f.toLowerCase().endsWith('.png'));
  if (!pngs.length) { console.log('No PNG files found; nothing mapped. The app keeps using Lucide.'); process.exit(0); }
  const mapFile = path.join(DIR, 'map.json');
  const overrides = fs.existsSync(mapFile) ? JSON.parse(fs.readFileSync(mapFile, 'utf8')) : {};
  // Prefer sliced/ output when present.
  const sliced = pngs.filter((f) => f.startsWith('sliced/'));
  const map = matchIcons(sliced.length ? [...sliced, ...pngs.filter((f) => !f.startsWith('sliced/'))] : pngs, overrides);
  fs.writeFileSync(MANIFEST, manifestSource(map));
  const { CANDIDATES } = await import('./vanilla-lib.mjs');
  const missing = Object.keys(CANDIDATES).filter((k) => !map[k]);
  console.log(`Mapped ${Object.keys(map).length} icons -> ${path.relative(ROOT, MANIFEST)}`);
  if (missing.length) console.log(`Using Lucide for: ${missing.join(', ')}\nAdd entries to assets/icons-local/map.json to fix.`);
  console.log('Restart Metro with `npx expo start -c` so it picks up the manifest.');
} else if (cmd === 'clear') {
  if (fs.existsSync(MANIFEST)) fs.unlinkSync(MANIFEST);
  console.log('Removed manifest.js; the app uses Lucide.');
} else {
  console.error(`unknown command ${cmd}`);
  process.exit(1);
}
