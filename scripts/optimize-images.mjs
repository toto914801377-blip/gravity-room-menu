import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'images');
const DRINKS_SRC = path.join(ROOT, 'drinks', '2026年秋季鸡尾酒上新打印菜单');
const FOOD_SRC = path.join(ROOT, 'food');
const ASSETS_SRC = path.join(ROOT, 'assets');

fs.mkdirSync(path.join(OUT_DIR, 'drinks'), { recursive: true });
fs.mkdirSync(path.join(OUT_DIR, 'food'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'public', 'icons'), { recursive: true });

const DRINK_FILES = [
  { src: '20-13- 封面.jpg', out: '01-cover.webp', heightCm: 13.0 },
  { src: '20-14.5-无酒精与咖啡 乌蒙小野.jpg', out: '02-coffee-mocktail.webp', heightCm: 14.5 },
  { src: '20-16-小众经典鸡尾酒.jpg', out: '03-rare-classics.webp', heightCm: 16.0 },
  { src: '20-17.5- 好奇心选集.jpg', out: '04-curiosity.webp', heightCm: 17.5 },
  { src: '20-19-十年之选.jpg', out: '05-decade.webp', heightCm: 19.0 },
  { src: '20-20.5-上新鸡尾酒2026.9.22.jpg', out: '06-seasonal.webp', heightCm: 20.5 },
  { src: '20-22-8-精酿啤酒-觉悟上架.jpg', out: '07-craft-beer.webp', heightCm: 22.0 },
  { src: '20-23.5-9 自然酒.jpg', out: '08-natural-wine-1.webp', heightCm: 23.5 },
  { src: '20-25-9 自然酒2.jpg', out: '09-natural-wine-2.webp', heightCm: 25.0 },
  { src: '20-26.5- 威士忌.jpg', out: '10-whisky.webp', heightCm: 26.5 },
];

const FOOD_FILES = [
  { src: '7d1551afdde54cf63d53d91c3eb3a1f5.jpg', out: '01-cover.webp' },
  { src: 'a30d4a88a3959b5fbf2c46b8f51c04b3.jpg', out: '02-left.webp' },
  { src: '9bacd44c3a5f1b659751d825bbba3c53.jpg', out: '03-center.webp' },
  { src: 'd51069df049317780f167466ca1c4fce.jpg', out: '04-right.webp' },
  { src: '9b80754e98d05b7e94b43ce5e3a6f4ce.jpg', out: '05-guide.webp' },
];

async function encodeAdaptiveWebP(inputPath, outputPath, maxWidth, maxKB = 345) {
  const meta = await sharp(inputPath).metadata();
  const targetWidth = Math.min(meta.width, maxWidth);

  let quality = 90;
  let buffer;
  while (quality >= 72) {
    buffer = await sharp(inputPath)
      .resize({ width: targetWidth, kernel: sharp.kernel.lanczos3, withoutEnlargement: true })
      .sharpen({ sigma: 0.55, m1: 0.6, m2: 1.5 })
      .webp({ quality, effort: 6, smartSubsample: false })
      .toBuffer();

    if (buffer.length <= maxKB * 1024) break;
    quality -= 3;
  }

  fs.writeFileSync(outputPath, buffer);
  const outMeta = await sharp(buffer).metadata();
  console.log(
    `[WebP] ${path.basename(outputPath)} | ${meta.width}x${meta.height} -> ${outMeta.width}x${outMeta.height} | Q=${quality} | ${(buffer.length / 1024).toFixed(1)} KB`
  );
}

async function processTableBackground() {
  const srcPath = path.join(ASSETS_SRC, '465e677c-92a7-47c4-aca6-9e9b4e048a67.jpg');
  // Bake EXIF orientation first so extract coordinates match the upright visual image
  const orientedBuf = await sharp(srcPath).rotate().toBuffer();
  const meta = await sharp(orientedBuf).metadata();
  // Pure clean tabletop area (above the ashtray & table card, excluding left dark edge):
  // Visually upright: width 1392, height 1855; left dark edge < 110px; ashtray starts around y = 780
  const cropped = await sharp(orientedBuf)
    .extract({ left: 150, top: 30, width: meta.width - 172, height: 700 })
    .toBuffer();

  const outPath = path.join(OUT_DIR, 'table-bg.webp');
  const finalBuf = await sharp(cropped)
    .rotate(90)
    .resize({ width: 1080, height: 1840, fit: 'cover', kernel: sharp.kernel.lanczos3 })
    .modulate({ brightness: 0.9, saturation: 0.94 })
    .blur(1.8)
    .webp({ quality: 82, effort: 6 })
    .toBuffer();

  fs.writeFileSync(outPath, finalBuf);
  console.log(`[Table] table-bg.webp | 1080x1840 | ${(finalBuf.length / 1024).toFixed(1)} KB`);
}

async function processLogoAndIcons() {
  const logoSrc = path.join(ASSETS_SRC, '4cb2c3e8-98ad-47e0-8abb-ba137da4160e.webp');
  const trimmed = await sharp(logoSrc).trim({ threshold: 10 }).toBuffer();
  const trimMeta = await sharp(trimmed).metadata();
  console.log(`[Logo] Trimmed bounding box: ${trimMeta.width}x${trimMeta.height}`);

  // Save crisp transparent PNG copy at assets/logo.png as canonical source
  const squareSize = Math.max(trimMeta.width, trimMeta.height);
  const pad = Math.round(squareSize * 0.14);
  const canvasSize = squareSize + pad * 2;

  const squareLogo = await sharp({
    create: {
      width: canvasSize,
      height: canvasSize,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    },
  })
    .composite([{ input: trimmed, gravity: 'centre' }])
    .png()
    .toBuffer();

  await sharp(squareLogo)
    .resize(1024, 1024)
    .png()
    .toFile(path.join(ASSETS_SRC, 'logo.png'));

  // White-background preview for visual inspection & PWA icons
  const makeIcon = async (size, destPath, bg = { r: 248, g: 246, b: 241, alpha: 1 }, ratio = 0.68) => {
    const inner = Math.round(size * ratio);
    const resizedLogo = await sharp(path.join(ASSETS_SRC, 'logo.png'))
      .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .toBuffer();

    await sharp({
      create: { width: size, height: size, channels: 4, background: bg },
    })
      .composite([{ input: resizedLogo, gravity: 'centre' }])
      .png()
      .toFile(destPath);
  };

  await makeIcon(512, path.join(ROOT, 'public', 'icons', 'icon-512.png'));
  await makeIcon(192, path.join(ROOT, 'public', 'icons', 'icon-192.png'));
  await makeIcon(180, path.join(ROOT, 'public', 'icons', 'apple-touch-icon.png'));
  await makeIcon(512, path.join(OUT_DIR, 'logo-white-preview.png'), { r: 255, g: 255, b: 255, alpha: 1 }, 0.78);
  console.log('[Logo] Generated assets/logo.png and PWA icons.');
}

async function main() {
  await processLogoAndIcons();
  await processTableBackground();
  for (const item of DRINK_FILES) {
    await encodeAdaptiveWebP(
      path.join(DRINKS_SRC, item.src),
      path.join(OUT_DIR, 'drinks', item.out),
      1600,
      345
    );
  }
  for (const item of FOOD_FILES) {
    await encodeAdaptiveWebP(
      path.join(FOOD_SRC, item.src),
      path.join(OUT_DIR, 'food', item.out),
      1600,
      345
    );
  }
  console.log('ALL IMAGES OPTIMIZED SUCCESSFULLY.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
