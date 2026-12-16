const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createForegroundWatcher, parseForegroundEvent, parseForegroundEventLine } = require('../src/main/foreground_watcher');
const {
  isSnippingCaptureWindow,
  normalizeTopmostIgnoreRules,
  shouldYieldTopmost
} = require('../src/utils/topmost_rules');

test('parseForegroundEventLine parses valid FG:<hwnd> and FGJSON lines and ignores noise', () => {
  assert.equal(parseForegroundEventLine('FG:123456'), '123456');
  assert.equal(parseForegroundEventLine('  FG:-42  '), '-42');
  assert.equal(
    parseForegroundEventLine('FGJSON:{"hwnd":"9876","processName":"ScreenClippingHost","className":"ApplicationFrameWindow","title":"螢幕剪取"}'),
    '9876'
  );
  assert.deepEqual(
    parseForegroundEvent('FGJSON:{"hwnd":"9876","processName":"ScreenClippingHost","className":"ApplicationFrameWindow","title":"螢幕剪取"}'),
    {
      hwnd: '9876',
      processName: 'ScreenClippingHost',
      className: 'ApplicationFrameWindow',
      title: '螢幕剪取'
    }
  );
  assert.equal(parseForegroundEventLine('FGJSON:{broken'), null);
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

test('isSnippingCaptureWindow detects active Windows snipping overlay without matching normal editor window', () => {
  assert.equal(isSnippingCaptureWindow({ processName: 'ScreenClippingHost', className: 'ApplicationFrameWindow', title: '' }), true);
  assert.equal(isSnippingCaptureWindow({ processName: 'SnippingTool', className: 'Microsoft-Windows-SnipperCaptureForm', title: 'Snipping Tool' }), true);
  assert.equal(isSnippingCaptureWindow({ processName: 'SnippingTool', className: 'XamlExplorerHostIslandWindow', title: '螢幕剪取' }), true);
  assert.equal(isSnippingCaptureWindow({ processName: 'SnippingTool', className: 'WinUIDesktopWin32WindowClass', title: 'Screen Snipping' }), true);

  // Normal Snipping Tool editor window (not actively capturing) should NOT trigger capture-only rule
  assert.equal(isSnippingCaptureWindow({ processName: 'SnippingTool', className: 'WinUIDesktopWin32WindowClass', title: '剪取工具' }), false);
  assert.equal(isSnippingCaptureWindow({ processName: 'chrome', className: 'Chrome_WidgetWin_1', title: 'Google' }), false);
});

test('shouldYieldTopmost evaluates snipping capture toggle and custom whitelist rules accurately', () => {
  const snippingOverlay = { processName: 'ScreenClippingHost', className: 'ScreenClippingHost', title: 'Screen Snipping' };
  assert.equal(shouldYieldTopmost(snippingOverlay, { ignoreSnippingCapture: true, rules: [] }).yield, true);
  assert.equal(shouldYieldTopmost(snippingOverlay, { ignoreSnippingCapture: false, rules: [] }).yield, false);

  const rules = normalizeTopmostIgnoreRules([
    { matchType: 'process', pattern: 'ShareX.exe', enabled: true },
    { matchType: 'process', pattern: 'sharex', enabled: true }, // duplicate should be deduped
    { matchType: 'title', pattern: 'PowerPoint 投影片放映', enabled: true },
    { matchType: 'class', pattern: 'OBSStudio', enabled: false }
  ]);
  assert.equal(rules.length, 3);
  assert.equal(rules[0].pattern, 'ShareX');

  assert.equal(shouldYieldTopmost({ processName: 'ShareX', title: 'ShareX' }, { ignoreSnippingCapture: false, rules }).reason, 'whitelist_rule');
  assert.equal(shouldYieldTopmost({ processName: 'POWERPNT', title: 'PowerPoint 投影片放映 - Demo.pptx' }, { ignoreSnippingCapture: false, rules }).yield, true);
  // Disabled rule should not yield
  assert.equal(shouldYieldTopmost({ processName: 'obs64', className: 'OBSStudioWindow', title: 'OBS' }, { ignoreSnippingCapture: false, rules }).yield, false);
});
