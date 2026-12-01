const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('../src/utils/chat_image_store');

// 1x1 transparent PNG in base64
const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('Chat Image Store Unit Tests', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-wiki-img-store-'));

  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  await t.test('saveChatImages persists files, reports stats, and clearChatImageCache cleans them all', () => {
    const saved = store.saveChatImages([SAMPLE_PNG_DATA_URL, SAMPLE_PNG_DATA_URL], tempDir);
    assert.equal(saved.length, 2);

    saved.forEach((name) => {
      const fullPath = store.resolveChatImagePath(name, tempDir);
      assert.equal(fs.existsSync(fullPath), true);
    });

    const stats = store.getChatImageCacheStats(tempDir);
    assert.equal(stats.count, 2);
    assert.ok(stats.totalBytes > 0);

    const cleared = store.clearChatImageCache(tempDir);
    assert.equal(cleared.removedCount, 2);
    assert.ok(cleared.freedBytes > 0);

    const statsAfter = store.getChatImageCacheStats(tempDir);
    assert.equal(statsAfter.count, 0);
    assert.equal(statsAfter.totalBytes, 0);
  });

  await t.test('resolveChatImagePath prevents path traversal', () => {
    const resolved = store.resolveChatImagePath('..\\..\\secret.png', tempDir);
    assert.equal(resolved, path.join(tempDir, 'secret.png'));
  });
});
