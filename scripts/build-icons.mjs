import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const LOGO_SRC = fs.existsSync(path.join(ROOT, 'assets', '4cb2c3e8-98ad-47e0-8abb-ba137da4160e.webp'))
  ? path.join(ROOT, 'assets', '4cb2c3e8-98ad-47e0-8abb-ba137da4160e.webp')
  : path.join(ROOT, 'assets', 'logo.png');

fs.mkdirSync(path.join(ROOT, 'public', 'icons'), { recursive: true });

async function main() {
  const trimmed = await sharp(LOGO_SRC).trim({ threshold: 10 }).toBuffer();

  // 生成高质感不透明象牙白底门店 Logo App 图标（严禁保留 alpha 透明通道，杜绝 iOS/安卓主屏幕发黑或截屏）
  async function makeAppIcon(size, relDest, fillRatio = 0.72, bg = '#FAF8F4') {
    const destPath = path.join(ROOT, relDest);
    const inner = Math.round(size * fillRatio);
    const logoBuf = await sharp(trimmed)
      .resize(inner, inner, { fit: 'inside', kernel: sharp.kernel.lanczos3 })
      .sharpen({ sigma: 0.8, m1: 0.9, m2: 2.2 })
      .toBuffer();

    const out = await sharp({
      create: { width: size, height: size, channels: 4, background: bg },
    })
      .composite([{ input: logoBuf, gravity: 'centre' }])
      .flatten({ background: bg })
      .png({ compressionLevel: 9 })
      .toBuffer();

    fs.writeFileSync(destPath, out);
    console.log(`[Icon] ${relDest} | ${size}x${size} | ${(out.length / 1024).toFixed(1)} KB`);
    return out;
  }

  await makeAppIcon(180, 'public/apple-touch-icon.png', 0.74);
  await makeAppIcon(180, 'public/apple-touch-icon-precomposed.png', 0.74);
  await makeAppIcon(180, 'public/icons/apple-touch-icon.png', 0.74);
  await makeAppIcon(192, 'public/icons/icon-192.png', 0.74);
  await makeAppIcon(512, 'public/icons/icon-512.png', 0.74);
  await makeAppIcon(512, 'public/icons/icon-maskable-512.png', 0.62);

  // 同时生成微信/浏览器分享用高清封面图（1200x1200 方形纯洁门店 Logo）
  await makeAppIcon(600, 'public/icons/share-logo.png', 0.72);

  // 生成标准 favicon.ico（64x64 PNG-in-ICO）
  const favPng = await makeAppIcon(64, 'public/favicon.png', 0.78);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(64, 6);
  header.writeUInt8(64, 7);
  header.writeUInt8(0, 8);
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(favPng.length, 14);
  header.writeUInt32LE(22, 18);
  fs.writeFileSync(path.join(ROOT, 'public', 'favicon.ico'), Buffer.concat([header, favPng]));
  console.log('[Icon] public/favicon.ico | 64x64 ICO OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
