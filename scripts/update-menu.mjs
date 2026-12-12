import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, 'raw_images');
const RAW_DRINKS_DIR = path.join(RAW_DIR, 'drinks');
const RAW_FOOD_DIR = path.join(RAW_DIR, 'food');
const OUT_DRINKS_DIR = path.join(ROOT, 'public', 'images', 'drinks');
const OUT_FOOD_DIR = path.join(ROOT, 'public', 'images', 'food');
const ROOT_CONFIG = path.join(ROOT, 'menu-config.json');
const PUBLIC_CONFIG = path.join(ROOT, 'public', 'menu-config.json');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

fs.mkdirSync(RAW_DRINKS_DIR, { recursive: true });
fs.mkdirSync(RAW_FOOD_DIR, { recursive: true });
fs.mkdirSync(OUT_DRINKS_DIR, { recursive: true });
fs.mkdirSync(OUT_FOOD_DIR, { recursive: true });

function pad2(n) {
  return String(n).padStart(2, '0');
}

function bumpVersion(oldVersion) {
  const now = new Date();
  const prefix = `${now.getFullYear()}.${now.getMonth() + 1}`;
  const m = String(oldVersion || '').match(/^(\d{4}\.\d{1,2})\.(\d+)$/);
  if (m && m[1] === prefix) {
    return `${prefix}.${Number(m[2]) + 1}`;
  }
  return `${prefix}.1`;
}

function extractTitleFromFilename(baseName) {
  // 例如 "11-冬季热红酒" 或 "drink_11_冬季热红酒" -> "冬季热红酒"
  const cleaned = baseName
    .replace(/^(drink|food)[_\-\s]*/i, '')
    .replace(/^\d+[_\-\s.]*/, '')
    .trim();
  return cleaned || null;
}

async function encodeAdaptiveWebP(inputPath, outputPath, maxWidth = 1600, maxKB = 345) {
  const oriented = await sharp(inputPath).rotate().toBuffer();
  const meta = await sharp(oriented).metadata();
  const targetWidth = Math.min(meta.width, maxWidth);

  let quality = 90;
  let buffer;
  while (quality >= 72) {
    buffer = await sharp(oriented)
      .resize({ width: targetWidth, kernel: sharp.kernel.lanczos3, withoutEnlargement: true })
      .sharpen({ sigma: 0.55, m1: 0.6, m2: 1.5 })
      .webp({ quality, effort: 6, smartSubsample: false })
      .toBuffer();

    if (buffer.length <= maxKB * 1024) break;
    quality -= 3;
  }

  fs.writeFileSync(outputPath, buffer);
  const outMeta = await sharp(buffer).metadata();
  return {
    origSizeKB: (fs.statSync(inputPath).size / 1024).toFixed(0),
    outSizeKB: (buffer.length / 1024).toFixed(1),
    width: outMeta.width,
    height: outMeta.height,
    quality,
  };
}

function collectPendingFiles() {
  const tasks = [];

  // 1. 扫描 raw_images/drinks/
  for (const name of fs.readdirSync(RAW_DRINKS_DIR)) {
    const full = path.join(RAW_DRINKS_DIR, name);
    if (!fs.statSync(full).isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) continue;
    const base = path.basename(name, ext);
    const numMatch = base.match(/(?:drink[_\-\s]*)?(\d+)/i);
    if (!numMatch) {
      console.warn(`⚠️  已跳过无法识别页码的酒单图片: raw_images/drinks/${name}（请用如 drink_06.jpg 或 06.jpg 命名）`);
      continue;
    }
    tasks.push({
      type: 'drinks',
      num: Number(numMatch[1]),
      titleHint: extractTitleFromFilename(base),
      src: full,
      name,
    });
  }

  // 2. 扫描 raw_images/food/
  for (const name of fs.readdirSync(RAW_FOOD_DIR)) {
    const full = path.join(RAW_FOOD_DIR, name);
    if (!fs.statSync(full).isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) continue;
    const base = path.basename(name, ext);
    const numMatch = base.match(/(?:food[_\-\s]*)?(\d+)/i);
    if (!numMatch) {
      console.warn(`⚠️  已跳过无法识别编号的餐单图片: raw_images/food/${name}（请用如 food_02.jpg 或 02.jpg 命名）`);
      continue;
    }
    tasks.push({
      type: 'food',
      num: Number(numMatch[1]),
      titleHint: extractTitleFromFilename(base),
      src: full,
      name,
    });
  }

  // 3. 兼容直接丢在 raw_images/ 根目录下的 drink_XX.jpg / food_XX.jpg
  for (const name of fs.readdirSync(RAW_DIR)) {
    const full = path.join(RAW_DIR, name);
    if (!fs.statSync(full).isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) continue;
    const base = path.basename(name, ext);
    const m = base.match(/^(drink|food)[_\-\s]*(\d+)/i);
    if (!m) {
      console.warn(`⚠️  已跳过 raw_images/${name}（根目录图片请以 drink_06.jpg 或 food_02.jpg 开头命名，或放进 drinks/food 子文件夹）`);
      continue;
    }
    tasks.push({
      type: m[1].toLowerCase() === 'drink' ? 'drinks' : 'food',
      num: Number(m[2]),
      titleHint: extractTitleFromFilename(base),
      src: full,
      name,
    });
  }

  return tasks.sort((a, b) => a.num - b.num);
}

async function main() {
  console.log('====================================================');
  console.log('  GRAVITY ROOM · 质引力  菜单一键优化与版本更新工具');
  console.log('====================================================\n');

  if (!fs.existsSync(ROOT_CONFIG)) {
    console.error('❌ 未找到根目录配置文件 menu-config.json');
    process.exit(1);
  }

  const config = JSON.parse(fs.readFileSync(ROOT_CONFIG, 'utf8'));
  const tasks = collectPendingFiles();
  let backupDir = null;

  if (tasks.length === 0) {
    console.log('ℹ️  raw_images 中暂未发现新图片，仅同步 menu-config.json 并更新版本号。\n');
  } else {
    const ts = new Date()
      .toISOString()
      .replace(/[-:T]/g, '')
      .slice(0, 14);
    backupDir = path.join(RAW_DIR, '_已处理备份', ts);
    fs.mkdirSync(backupDir, { recursive: true });

    for (const task of tasks) {
      const numStr = pad2(task.num);
      const outName = task.type === 'drinks' ? `drink_${numStr}.webp` : `food_${numStr}.webp`;
      const outDir = task.type === 'drinks' ? OUT_DRINKS_DIR : OUT_FOOD_DIR;
      const outPath = path.join(outDir, outName);
      const relImgPath = `images/${task.type}/${outName}`;

      const stat = await encodeAdaptiveWebP(task.src, outPath, 1600, 345);
      console.log(
        `✅ [${task.type === 'drinks' ? '酒单' : '餐单'}] ${task.name} -> ${relImgPath} (${stat.width}x${stat.height}, ${stat.origSizeKB}KB -> ${stat.outSizeKB}KB, Q=${stat.quality})`
      );

      // 若是新增的酒单页码（配置中尚无此图），自动追加到 menu-config.json 并按 1.5cm 递增计算物理高度
      if (task.type === 'drinks') {
        const exists = config.drinks.pages.some((p) => p.image === relImgPath);
        if (!exists) {
          const maxHeight = config.drinks.pages.reduce((acc, p) => Math.max(acc, Number(p.heightCm) || 13), 11.5);
          const nextHeight = Number((maxHeight + 1.5).toFixed(1));
          const nextOrder = config.drinks.pages.length + 1;
          config.drinks.pages.push({
            order: nextOrder,
            title: task.titleHint || `新增酒单页 ${numStr}`,
            image: relImgPath,
            heightCm: nextHeight,
          });
          console.log(`   ↳ 自动新增酒单页配置：第 ${nextOrder} 页「${task.titleHint || `新增酒单页 ${numStr}`}」，物理高度 ${nextHeight}cm`);
        }
      }

      // 将处理完的原图安全移入备份文件夹，防止下次重复压缩
      fs.renameSync(task.src, path.join(backupDir, `${task.type}_${task.name}`));
    }
    console.log(`\n📦 已将处理完成的原图归档备份至：raw_images/_已处理备份/`);
  }

  // 自动递增版本号并同步写入根目录与 public/ 目录
  const oldVer = config.version;
  config.version = bumpVersion(oldVer);

  const jsonText = JSON.stringify(config, null, 2) + '\n';
  fs.writeFileSync(ROOT_CONFIG, jsonText, 'utf8');
  fs.writeFileSync(PUBLIC_CONFIG, jsonText, 'utf8');

  console.log(`\n🚀 版本号已自动更新：${oldVer} -> ${config.version}`);
  console.log('📄 已同步配置文件：menu-config.json -> public/menu-config.json');
  console.log('✨ 所有客人下次扫码将自动清理旧缓存并获取最新菜单！\n');
}

main().catch((err) => {
  console.error('❌ 更新失败：', err);
  process.exit(1);
});
