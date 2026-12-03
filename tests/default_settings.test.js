const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_SUMMON_SHORTCUT,
  DEFAULT_SETTINGS,
  createDefaultSettings,
  normalizeShortcutDisplay,
  formatShortcutSpaced,
  toElectronAccelerator
} = require('../src/utils/default_settings');

describe('Default Settings SSOT Unit Tests', () => {
  it('exposes Alt+Shift+W as the canonical summon shortcut default', () => {
    assert.equal(DEFAULT_SUMMON_SHORTCUT, 'Alt+Shift+W');
    assert.equal(DEFAULT_SETTINGS.summonShortcut, 'Alt+Shift+W');
  });

  it('createDefaultSettings returns fresh mutable nested containers without mutating DEFAULT_SETTINGS', () => {
    const a = createDefaultSettings();
    const b = createDefaultSettings();
    a.providerConfigs.gemini = { apiKey: 'test' };
    a.highTierRecentWorkdirs.push('C:/demo');
    assert.deepEqual(b.providerConfigs, {});
    assert.deepEqual(b.highTierRecentWorkdirs, []);
  });

  it('normalizes and converts shortcut formats cleanly across UI and Electron', () => {
    assert.equal(normalizeShortcutDisplay(''), DEFAULT_SUMMON_SHORTCUT);
    assert.equal(normalizeShortcutDisplay('CommandOrControl+Shift+K'), 'Ctrl+Shift+K');
    assert.equal(formatShortcutSpaced('Alt+Shift+W'), 'Alt + Shift + W');
    assert.equal(toElectronAccelerator('Alt+Shift+W'), 'Alt+Shift+W');
    assert.equal(toElectronAccelerator('Ctrl+Shift+K'), 'CommandOrControl+Shift+K');
  });
});
