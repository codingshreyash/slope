/**
 * Rasterizes the Slope mark into the PNG sizes iOS and Android require.
 *
 * Run with `pnpm icons` after changing public/icons/*.svg. The PNGs are
 * committed so a clone needs no image toolchain to build.
 */
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const OUT = 'public/icons';

const targets = [
  // Keeps its own rounded corners, so it reads correctly on any background.
  { src: 'icon.svg', name: 'icon-192.png', size: 192, flatten: false },
  { src: 'icon.svg', name: 'icon-512.png', size: 512, flatten: false },
  // iOS ignores transparency and rounds the corners itself, so this one is a
  // full-bleed square at Apple's 180pt.
  { src: 'icon-maskable.svg', name: 'apple-touch-icon.png', size: 180, flatten: true },
  // Android's maskable safe zone is the inner 80%; the mark is inset to match.
  { src: 'icon-maskable.svg', name: 'icon-maskable-512.png', size: 512, flatten: true },
];

for (const { src, name, size, flatten } of targets) {
  const svg = await readFile(`${OUT}/${src}`);
  let pipeline = sharp(svg, { density: 512 }).resize(size, size, {
    fit: 'contain',
    background: flatten ? '#131317' : { r: 0, g: 0, b: 0, alpha: 0 },
  });
  if (flatten) pipeline = pipeline.flatten({ background: '#131317' });
  const png = await pipeline.png({ compressionLevel: 9 }).toBuffer();
  await writeFile(`${OUT}/${name}`, png);
  console.log(`${name}  ${size}x${size}  ${(png.length / 1024).toFixed(1)}kB`);
}
