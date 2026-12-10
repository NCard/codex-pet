#!/usr/bin/env node
/**
 * Wiki Wiki 通用立繪／飾品後製與色差檢核工具 (scripts/sprite_postprocess.js)
 *
 * 注意：scripts 目錄已在 package.json 的 build.files 中排除，不會被打包進安裝檔。
 *
 * 用法：
 *   1. 角色動作立繪（512x512、腳底基線對齊 kiwi.png、自動色差校正至 ±5 內）：
 *      node scripts/sprite_postprocess.js sprite --in raw.png --out assets/images/kiwi_pose.png [--ref assets/images/kiwi.png] [--remove-bg] [--no-color-match]
 *
 *   2. 換裝飾品（自動裁切透明邊緣、等比縮放至寬度 <= 256px）：
 *      node scripts/sprite_postprocess.js outfit --in raw.png --out assets/images/outfits/hat.png [--max-width 256] [--remove-bg]
 *
 *   3. 唯讀檢核（輸出尺寸、基線、去背比例與 RGB 色差；若色差超過 ±5 則 exit 1）：
 *      node scripts/sprite_postprocess.js check --in assets/images/kiwi_look_down.png [--ref assets/images/kiwi.png]
 */

const path = require('path');
const Jimp = require('jimp');

const DEFAULT_REF = path.resolve(__dirname, '..', 'assets', 'images', 'kiwi.png');

function parseArgs(argv) {
  const mode = argv[2] || 'check';
  const opts = {
    mode,
    input: '',
    output: '',
    ref: DEFAULT_REF,
    size: 512,
    maxWidth: 256,
    removeBg: false,
    colorMatch: true,
    tolerance: 5
  };

  for (let i = 3; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--in' && argv[i + 1]) opts.input = argv[++i];
    else if (arg === '--out' && argv[i + 1]) opts.output = argv[++i];
    else if (arg === '--ref' && argv[i + 1]) opts.ref = argv[++i];
    else if (arg === '--size' && argv[i + 1]) opts.size = parseInt(argv[++i], 10) || 512;
    else if (arg === '--max-width' && argv[i + 1]) opts.maxWidth = parseInt(argv[++i], 10) || 256;
    else if (arg === '--tolerance' && argv[i + 1]) opts.tolerance = parseFloat(argv[++i]) || 5;
    else if (arg === '--remove-bg') opts.removeBg = true;
    else if (arg === '--no-color-match') opts.colorMatch = false;
  }
  return opts;
}

function getVisibleBounds(img, alphaThreshold = 16) {
  const { width, height, data } = img.bitmap;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let visibleCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3];
      if (a >= alphaThreshold) {
        visibleCount++;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (visibleCount === 0) {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, visibleCount: 0 };
  }
  return {
    left,
    top,
    right,
    bottom,
    width: right - left + 1,
    height: bottom - top + 1,
    visibleCount
  };
}

function measureOpaqueRgbStats(img, alphaThreshold = 250) {
  const { width, height, data } = img.bitmap;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let i = 0; i < width * height * 4; i += 4) {
    if (data[i + 3] >= alphaThreshold) {
      sumR += data[i];
      sumG += data[i + 1];
      sumB += data[i + 2];
      count++;
    }
  }
  if (count === 0) return { mean: [0, 0, 0], std: [1, 1, 1], count: 0 };
  const mean = [sumR / count, sumG / count, sumB / count];

  let varR = 0;
  let varG = 0;
  let varB = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (data[i + 3] >= alphaThreshold) {
      const dr = data[i] - mean[0];
      const dg = data[i + 1] - mean[1];
      const db = data[i + 2] - mean[2];
      varR += dr * dr;
      varG += dg * dg;
      varB += db * db;
    }
  }
  const std = [
    Math.sqrt(varR / count) || 1,
    Math.sqrt(varG / count) || 1,
    Math.sqrt(varB / count) || 1
  ];
  return { mean, std, count };
}

function measureOpaqueMeanRgb(img, alphaThreshold = 250) {
  const s = measureOpaqueRgbStats(img, alphaThreshold);
  return { mean: s.mean, count: s.count };
}

function floodFillRemoveLightBg(img, threshold = 242) {
  const { width, height, data } = img.bitmap;
  const visited = new Uint8Array(width * height);
  const queue = [];

  const isBgLike = (idx4) => {
    const r = data[idx4];
    const g = data[idx4 + 1];
    const b = data[idx4 + 2];
    const a = data[idx4 + 3];
    if (a === 0) return true;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    return minC >= threshold && (maxC - minC) <= 18;
  };

  const pushIfBg = (x, y) => {
    const p = y * width + x;
    if (visited[p]) return;
    if (isBgLike(p * 4)) {
      visited[p] = 1;
      queue.push(p);
    }
  };

  for (let x = 0; x < width; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushIfBg(0, y);
    pushIfBg(width - 1, y);
  }

  let head = 0;
  while (head < queue.length) {
    const p = queue[head++];
    data[p * 4 + 3] = 0;
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) pushIfBg(x - 1, y);
    if (x < width - 1) pushIfBg(x + 1, y);
    if (y > 0) pushIfBg(x, y - 1);
    if (y < height - 1) pushIfBg(x, y + 1);
  }
}

function applyGentleColorMatch(img, refStats, maxDrift = 2.0, maxStdDrift = 2.0) {
  const cur = measureOpaqueRgbStats(img, 250);
  if (cur.count === 0) return { gains: [1, 1, 1], meanShift: [0, 0, 0] };

  const meanNeeds = cur.mean.some((v, i) => Math.abs(v - refStats.mean[i]) > maxDrift);
  const stdNeeds = cur.std.some((v, i) => Math.abs(v - refStats.std[i]) > maxStdDrift);
  if (!meanNeeds && !stdNeeds) return { gains: [1, 1, 1], meanShift: [0, 0, 0] };

  // Reinhard 均值 + 標準差對比校正：同時還原陰影深度與亮部暖度，避免畫面偏灰扁平
  const gains = cur.std.map((s, i) => {
    const ratio = refStats.std[i] / Math.max(1, s);
    return Math.max(0.82, Math.min(1.26, ratio));
  });

  const { width, height, data } = img.bitmap;
  for (let i = 0; i < width * height * 4; i += 4) {
    if (data[i + 3] > 0) {
      for (let c = 0; c < 3; c++) {
        const nextVal = refStats.mean[c] + (data[i + c] - cur.mean[c]) * gains[c];
        data[i + c] = Math.max(0, Math.min(255, Math.round(nextVal)));
      }
    }
  }
  return {
    gains,
    meanShift: refStats.mean.map((v, i) => v - cur.mean[i])
  };
}

function roundArr(arr) {
  return arr.map((v) => Math.round(v * 1000) / 1000);
}

async function runSpriteMode(opts) {
  if (!opts.input || !opts.output) {
    throw new Error('sprite 模式需要 --in <輸入檔> 與 --out <輸出檔>');
  }
  const [raw, ref] = await Promise.all([Jimp.read(opts.input), Jimp.read(opts.ref)]);
  if (opts.removeBg) floodFillRemoveLightBg(raw);

  const rawBounds = getVisibleBounds(raw);
  const refBounds = getVisibleBounds(ref);
  if (rawBounds.visibleCount === 0) throw new Error('輸入圖片為全透明，無法處理');

  const cropped = raw.clone().crop(rawBounds.left, rawBounds.top, rawBounds.width, rawBounds.height);
  const scale = refBounds.height / rawBounds.height;
  const targetW = Math.max(1, Math.round(rawBounds.width * scale));
  const targetH = Math.max(1, Math.round(rawBounds.height * scale));
  cropped.resize(targetW, targetH, Jimp.RESIZE_BICUBIC);

  const canvas = new Jimp(opts.size, opts.size, 0x00000000);
  const destX = Math.round((opts.size - targetW) / 2);
  const destY = Math.max(0, Math.round(refBounds.bottom - targetH + 1));
  canvas.composite(cropped, destX, destY);

  const refStats = measureOpaqueRgbStats(ref, 250);
  const beforeStats = measureOpaqueRgbStats(canvas, 250);
  const matchRes = opts.colorMatch ? applyGentleColorMatch(canvas, refStats) : { gains: [1, 1, 1] };
  const finalStats = measureOpaqueRgbStats(canvas, 250);
  const finalBounds = getVisibleBounds(canvas);

  await canvas.writeAsync(opts.output);

  const delta = finalStats.mean.map((v, i) => v - refStats.mean[i]);
  const stdDelta = finalStats.std.map((v, i) => v - refStats.std[i]);
  console.log(JSON.stringify({
    mode: 'sprite',
    output: opts.output,
    dimensions: [canvas.bitmap.width, canvas.bitmap.height],
    baseline: finalBounds.bottom,
    refBaseline: refBounds.bottom,
    opaqueMeanBefore: roundArr(beforeStats.mean),
    opaqueMeanFinal: roundArr(finalStats.mean),
    refMean: roundArr(refStats.mean),
    deltaRgb: roundArr(delta),
    stdDeltaRgb: roundArr(stdDelta),
    gains: roundArr(matchRes.gains)
  }, null, 2));
}

async function runOutfitMode(opts) {
  if (!opts.input || !opts.output) {
    throw new Error('outfit 模式需要 --in <輸入檔> 與 --out <輸出檔>');
  }
  const raw = await Jimp.read(opts.input);
  if (opts.removeBg) floodFillRemoveLightBg(raw);

  const bounds = getVisibleBounds(raw);
  if (bounds.visibleCount === 0) throw new Error('輸入圖片為全透明，無法處理');

  const cropped = raw.clone().crop(bounds.left, bounds.top, bounds.width, bounds.height);
  if (cropped.bitmap.width > opts.maxWidth) {
    cropped.resize(opts.maxWidth, Jimp.AUTO, Jimp.RESIZE_BICUBIC);
  }
  await cropped.writeAsync(opts.output);

  console.log(JSON.stringify({
    mode: 'outfit',
    output: opts.output,
    dimensions: [cropped.bitmap.width, cropped.bitmap.height]
  }, null, 2));
}

async function runCheckMode(opts) {
  if (!opts.input) {
    throw new Error('check 模式需要 --in <檢核目標檔>');
  }
  const [target, ref] = await Promise.all([Jimp.read(opts.input), Jimp.read(opts.ref)]);
  const targetBounds = getVisibleBounds(target);
  const refBounds = getVisibleBounds(ref);
  const targetStats = measureOpaqueMeanRgb(target, 250);
  const refStats = measureOpaqueMeanRgb(ref, 250);
  const delta = targetStats.mean.map((v, i) => v - refStats.mean[i]);
  const maxAbsDelta = Math.max(...delta.map((d) => Math.abs(d)));
  const totalPx = target.bitmap.width * target.bitmap.height;

  const report = {
    mode: 'check',
    input: opts.input,
    dimensions: [target.bitmap.width, target.bitmap.height],
    transparentRatio: Math.round(((totalPx - targetBounds.visibleCount) / totalPx) * 1000) / 1000,
    baseline: targetBounds.bottom,
    refBaseline: refBounds.bottom,
    meanRgb: roundArr(targetStats.mean),
    refMeanRgb: roundArr(refStats.mean),
    deltaRgb: roundArr(delta),
    passColorTolerance: maxAbsDelta <= opts.tolerance
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.passColorTolerance) {
    process.exitCode = 1;
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  if (opts.mode === 'sprite') await runSpriteMode(opts);
  else if (opts.mode === 'outfit') await runOutfitMode(opts);
  else await runCheckMode(opts);
}

main().catch((err) => {
  console.error('sprite_postprocess error:', err.message);
  process.exit(1);
});
