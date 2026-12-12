import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import sharp from 'sharp';

const ROOT = process.cwd();
const LOGO_PATH = path.join(ROOT, 'assets', 'logo.png');
const OUT_PNG = path.join(ROOT, 'menu-qrcode.png');
const OUT_SVG = path.join(ROOT, 'menu-qrcode.svg');

const targetUrl = process.argv[2];
if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
  console.error('用法: node scripts/generate-qrcode.mjs <https://菜单访问链接>');
  process.exit(1);
}

if (!fs.existsSync(LOGO_PATH)) {
  console.error(`未找到门店 Logo: ${LOGO_PATH}`);
  process.exit(1);
}

async function generate() {
  // 生成 H 级（30% 最高容错率）二维码矩阵
  const qr = QRCode.create(targetUrl, { errorCorrectionLevel: 'H' });
  const moduleCount = qr.modules.size;
  const quietZone = 4; // 标准 4 模块四周纯白静区
  const totalModules = moduleCount + quietZone * 2;

  // 印刷级高清尺寸：2000px（300 DPI 下约 17cm × 17cm，缩放印刷任意桌牌都绝对锐利）
  const canvasSize = 2000;
  const scale = canvasSize / totalModules;

  // 中间 Logo 保护框占整个二维码宽度（含静区）约 22%（占码区约 25%，远低于 30% H 级容错上限）
  const boxSize = Math.round(canvasSize * 0.225);
  const boxRadius = Math.round(boxSize * 0.18);
  const boxPos = Math.round((canvasSize - boxSize) / 2);
  // assets/logo.png 自身已预留约 12% 留白，此处只需极小外边距即可让 Logo 饱满居中且四周留有纯白安全区
  const logoPadding = Math.round(boxSize * 0.035);
  const logoInnerSize = boxSize - logoPadding * 2;
  const logoPos = boxPos + logoPadding;

  // 准备高清晰居中透明 Logo（用于 PNG 合成与 SVG 内嵌）
  const resizedLogoBuf = await sharp(LOGO_PATH)
    .resize(logoInnerSize, logoInnerSize, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    })
    .png()
    .toBuffer();

  const logoDataUri = `data:image/png;base64,${resizedLogoBuf.toString('base64')}`;

  // 拼装矢量路径（所有黑色模块合并为单个 Crisp Path，杜绝抗锯齿白缝）
  const paths = [];
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (qr.modules.get(row, col)) {
        const x = (col + quietZone) * scale;
        const y = (row + quietZone) * scale;
        // 跳过完全被中心纯白圆角框覆盖的模块，让 SVG 更加干净
        const cx = x + scale / 2;
        const cy = y + scale / 2;
        const marginCut = scale * 0.35;
        if (
          cx > boxPos + marginCut &&
          cx < boxPos + boxSize - marginCut &&
          cy > boxPos + marginCut &&
          cy < boxPos + boxSize - marginCut
        ) {
          continue;
        }
        paths.push(`M${x.toFixed(2)},${y.toFixed(2)}h${scale.toFixed(2)}v${scale.toFixed(2)}h-${scale.toFixed(2)}z`);
      }
    }
  }

  const svgContent = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${canvasSize} ${canvasSize}" width="${canvasSize}" height="${canvasSize}" shape-rendering="crispEdges">
  <!-- 纯白底色与四周静区 -->
  <rect width="${canvasSize}" height="${canvasSize}" fill="#FFFFFF" />
  <!-- H 级 30% 容错纯黑二维码模块 -->
  <path d="${paths.join('')}" fill="#000000" />
  <!-- 中心纯白圆角保护底框（占宽度 22.5%） -->
  <rect x="${boxPos}" y="${boxPos}" width="${boxSize}" height="${boxSize}" rx="${boxRadius}" ry="${boxRadius}" fill="#FFFFFF" shape-rendering="geometricPrecision" />
  <!-- 门店 Logo -->
  <image x="${logoPos}" y="${logoPos}" width="${logoInnerSize}" height="${logoInnerSize}" href="${logoDataUri}" preserveAspectRatio="xMidYMid meet" />
</svg>
`;

  fs.writeFileSync(OUT_SVG, svgContent, 'utf8');

  // 使用 Sharp 渲染超高清白底黑码 PNG（2000x2000）
  // 先渲染纯二维码模块层 + 纯白圆角底框，再无损合成高清 Logo，保证暗光扫码锐利无比
  const qrLayerSvg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${canvasSize}" height="${canvasSize}" viewBox="0 0 ${canvasSize} ${canvasSize}" shape-rendering="crispEdges">
      <rect width="${canvasSize}" height="${canvasSize}" fill="#FFFFFF" />
      <path d="${paths.join('')}" fill="#000000" />
      <rect x="${boxPos}" y="${boxPos}" width="${boxSize}" height="${boxSize}" rx="${boxRadius}" ry="${boxRadius}" fill="#FFFFFF" shape-rendering="geometricPrecision" />
    </svg>
  `);

  await sharp(qrLayerSvg, { density: 300 })
    .resize(canvasSize, canvasSize)
    .composite([{ input: resizedLogoBuf, left: logoPos, top: logoPos }])
    .png({ compressionLevel: 9 })
    .toFile(OUT_PNG);

  const pngSizeKB = (fs.statSync(OUT_PNG).size / 1024).toFixed(1);
  const svgSizeKB = (fs.statSync(OUT_SVG).size / 1024).toFixed(1);
  console.log(`[QR] 目标链接: ${targetUrl}`);
  console.log(`[QR] 容错等级: H (30%) | 矩阵: ${moduleCount}x${moduleCount} | 静区: ${quietZone} 模块 | Logo 占比: 22.5%`);
  console.log(`[QR] 已生成: menu-qrcode.png (${canvasSize}x${canvasSize}, ${pngSizeKB} KB)`);
  console.log(`[QR] 已生成: menu-qrcode.svg (${svgSizeKB} KB)`);
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
