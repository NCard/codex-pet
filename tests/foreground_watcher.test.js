const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createForegroundWatcher, parseForegroundEventLine } = require('../src/main/foreground_watcher');

test('parseForegroundEventLine parses valid FG:<hwnd> lines and ignores noise', () => {
  assert.equal(parseForegroundEventLine('FG:123456'), '123456');
  assert.equal(parseForegroundEventLine('  FG:-42  '), '-42');
  assert.equal(parseForegroundEventLine('noise'), null);
  assert.equal(parseForegroundEventLine(''), null);
});

test('createForegroundWatcher debounces rapid foreground switches, ignores duplicates, and cleans up on stop', async () => {
  const stdout = new EventEmitter();
  stdout.setEncoding = () => {};
  const fakeChild = new EventEmitter();
  fakeChild.stdout = stdout;
  let killed = false;
  fakeChild.kill = () => { killed = true; };

  const fired = [];
  const watcher = createForegroundWatcher({
    platform: 'win32',
    debounceMs: 25,
    spawnFn: () => fakeChild,
    onForegroundChange: (hwnd) => fired.push(hwnd)
  });

  watcher.start();
  assert.equal(watcher.isRunning(), true);

  // Rapid burst of two different windows -> debounced into the latest one
  stdout.emit('data', 'FG:1001\r\nFG:1002\r\n');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(fired, ['1002']);

  // Duplicate same HWND -> should NOT fire again
  stdout.emit('data', 'FG:1002\r\n');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(fired, ['1002']);

  // Switch to new window -> fires once
  stdout.emit('data', 'FG:2005\r\n');
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(fired, ['1002', '2005']);

  watcher.stop();
  assert.equal(killed, true);
  assert.equal(watcher.isRunning(), false);
});
