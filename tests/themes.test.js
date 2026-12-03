const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const themes = require('../src/utils/themes');

test('Theme System Unit Tests', async (t) => {
  await t.test('resolveThemeId returns valid theme ids and falls back to kiwi safely', () => {
    assert.equal(themes.resolveThemeId('kiwi'), 'kiwi');
    assert.equal(themes.resolveThemeId('sakura'), 'sakura');
    assert.equal(themes.resolveThemeId('ocean'), 'ocean');
    assert.equal(themes.resolveThemeId('amber'), 'amber');
    assert.equal(themes.resolveThemeId('midnight'), 'midnight');
    assert.equal(themes.resolveThemeId('  OCEAN  '), 'ocean');
    assert.equal(themes.resolveThemeId('unknown-theme'), 'kiwi');
    assert.equal(themes.resolveThemeId(''), 'kiwi');
    assert.equal(themes.resolveThemeId(null), 'kiwi');
  });

  await t.test('every theme in THEME_CATALOG has matching CSS selector in theme.css', () => {
    const cssPath = path.resolve(__dirname, '../src/views/common/theme.css');
    const css = fs.readFileSync(cssPath, 'utf8');
    for (const item of themes.THEME_CATALOG) {
      assert.ok(
        css.includes(`[data-theme="${item.id}"]`),
        `Missing CSS token block for theme "${item.id}"`
      );
      assert.ok(item.name && item.icon && item.windowBg);
    }
  });

  await t.test('getThemeMeta returns complete metadata including dark flag for midnight', () => {
    const dark = themes.getThemeMeta('midnight');
    assert.equal(dark.id, 'midnight');
    assert.equal(dark.isDark, true);
    assert.equal(themes.getThemeMeta('nonexistent').id, 'kiwi');
  });
});
