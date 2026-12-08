const test = require('node:test');
const assert = require('node:assert/strict');
const { createChatInputHistory } = require('../src/utils/chat_input_history');

test('navigateUp / navigateDown recalls previous messages in same context and restores draft', () => {
  const h = createChatInputHistory();
  assert.equal(h.navigateUp(''), null);

  h.recordSent('第一句話');
  h.recordSent('第二句話');
  h.recordSent('第二句話'); // consecutive duplicate ignored
  assert.deepEqual(h.getSentMessages(), ['第一句話', '第二句話']);

  // Start browsing with an unsent draft
  const up1 = h.navigateUp('打到一半的草稿');
  assert.equal(up1.value, '第二句話');
  assert.equal(h.isBrowsing(), true);

  const up2 = h.navigateUp(up1.value);
  assert.equal(up2.value, '第一句話');

  // At oldest message -> null
  assert.equal(h.navigateUp(up2.value), null);

  const down1 = h.navigateDown();
  assert.equal(down1.value, '第二句話');

  const down2 = h.navigateDown();
  assert.equal(down2.value, '打到一半的草稿');
  assert.equal(h.isBrowsing(), false);
});

test('clearContext resets sent messages when starting a new topic', () => {
  const h = createChatInputHistory();
  h.recordSent('舊話題訊息');
  h.clearContext();
  assert.deepEqual(h.getSentMessages(), []);
  assert.equal(h.navigateUp(''), null);
});

test('undo (Ctrl+Z) and redo (Ctrl+Shift+Z) work across typing and ArrowUp recall', () => {
  const h = createChatInputHistory();
  h.recordSent('先前送出的內容');

  h.pushEdit('hello', 5, 5);
  h.pushEdit('hello world', 11, 11);

  // Recall history via ArrowUp
  const recalled = h.navigateUp('hello world');
  assert.equal(recalled.value, '先前送出的內容');

  // Ctrl+Z undoes ArrowUp recall back to 'hello world'
  const u1 = h.undo();
  assert.equal(u1.value, 'hello world');

  // Ctrl+Z again back to 'hello'
  const u2 = h.undo();
  assert.equal(u2.value, 'hello');

  // Ctrl+Shift+Z redoes back to 'hello world'
  const r1 = h.redo();
  assert.equal(r1.value, 'hello world');

  // Ctrl+Shift+Z again redoes to recalled message
  const r2 = h.redo();
  assert.equal(r2.value, '先前送出的內容');
  assert.equal(h.redo(), null);
});
