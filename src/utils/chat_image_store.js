/**
 * 對話截圖暫存與壓縮管理模組 (chat_image_store.js)
 * 將貼上給深度思考的截圖以 JPEG 品質壓縮（最大寬度 1440px）儲存至 dataDir/chat_images，
 * 供「展開檢閱板」與「歷史對話」顯示縮圖／點擊放大，並可於設定中心一鍵清理。
 */

const fs = require('fs');
const path = require('path');
const { dataDir } = require('./paths');

const MAX_IMAGE_WIDTH = 1440;
const JPEG_QUALITY = 82;
const chatImagesDir = path.join(dataDir, 'chat_images');

function ensureDir(dirPath = chatImagesDir) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function compressDataUrlToBuffer(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
  if (!m) return null;
  const rawExt = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const rawBuffer = Buffer.from(m[2], 'base64');

  // 在 Electron 主行程優先使用原生 nativeImage 進行等比縮放與 JPEG 壓縮（大幅節省磁碟空間）
  try {
    const electron = require('electron');
    if (electron && electron.nativeImage && typeof electron.nativeImage.createFromBuffer === 'function') {
      let img = electron.nativeImage.createFromBuffer(rawBuffer);
      if (img && !img.isEmpty()) {
        const size = img.getSize();
        if (size && size.width > MAX_IMAGE_WIDTH) {
          img = img.resize({ width: MAX_IMAGE_WIDTH, quality: 'good' });
        }
        const jpegBuf = img.toJPEG(JPEG_QUALITY);
        if (jpegBuf && jpegBuf.length > 0) {
          return { buffer: jpegBuf, ext: 'jpg' };
        }
      }
    }
  } catch (_) {
    // 非 Electron 測試環境降級直接儲存原始緩衝
  }

  return { buffer: rawBuffer, ext: rawExt };
}

function saveChatImages(dataUrls = [], targetDir = chatImagesDir) {
  if (!Array.isArray(dataUrls) || dataUrls.length === 0) return [];
  ensureDir(targetDir);
  const savedNames = [];
  const ts = Date.now();

  dataUrls.slice(0, 3).forEach((dataUrl, idx) => {
    const encoded = compressDataUrlToBuffer(dataUrl);
    if (!encoded) return;
    const rand = Math.random().toString(36).slice(2, 6);
    const filename = `img-${ts}-${idx}-${rand}.${encoded.ext}`;
    const fullPath = path.join(targetDir, filename);
    try {
      fs.writeFileSync(fullPath, encoded.buffer);
      savedNames.push(filename);
    } catch (_) {
      // ignore single file write failure
    }
  });

  return savedNames;
}

function resolveChatImagePath(filename, targetDir = chatImagesDir) {
  if (!filename || typeof filename !== 'string') return '';
  const safeName = path.basename(filename.trim());
  if (!safeName || safeName === '.' || safeName === '..') return '';
  return path.join(targetDir, safeName);
}

function getChatImageCacheStats(targetDir = chatImagesDir) {
  if (!fs.existsSync(targetDir)) {
    return { count: 0, totalBytes: 0, formattedSize: '0 B', dirPath: targetDir };
  }
  let count = 0;
  let totalBytes = 0;
  try {
    const entries = fs.readdirSync(targetDir);
    for (const name of entries) {
      if (!/\.(jpg|jpeg|png|webp)$/i.test(name)) continue;
      const fullPath = path.join(targetDir, name);
      try {
        const st = fs.statSync(fullPath);
        if (st.isFile()) {
          count += 1;
          totalBytes += st.size;
        }
      } catch (_) {}
    }
  } catch (_) {}

  return {
    count,
    totalBytes,
    formattedSize: formatBytes(totalBytes),
    dirPath: targetDir
  };
}

function clearChatImageCache(targetDir = chatImagesDir) {
  if (!fs.existsSync(targetDir)) {
    return { removedCount: 0, freedBytes: 0, formattedFreed: '0 B' };
  }
  let removedCount = 0;
  let freedBytes = 0;
  try {
    const entries = fs.readdirSync(targetDir);
    for (const name of entries) {
      if (!/\.(jpg|jpeg|png|webp)$/i.test(name)) continue;
      const fullPath = path.join(targetDir, name);
      try {
        const st = fs.statSync(fullPath);
        if (st.isFile()) {
          freedBytes += st.size;
          fs.unlinkSync(fullPath);
          removedCount += 1;
        }
      } catch (_) {}
    }
  } catch (_) {}

  return {
    removedCount,
    freedBytes,
    formattedFreed: formatBytes(freedBytes)
  };
}

module.exports = {
  chatImagesDir,
  MAX_IMAGE_WIDTH,
  JPEG_QUALITY,
  formatBytes,
  saveChatImages,
  resolveChatImagePath,
  getChatImageCacheStats,
  clearChatImageCache
};
