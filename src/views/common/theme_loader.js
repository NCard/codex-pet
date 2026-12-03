/**
 * 跨視窗即時主題載入與同步器 (theme_loader.js)
 * 在各視窗載入初期同步套用 data-theme（零閃爍），並監聽主程序的 theme-changed 廣播。
 */
(function initWikiWikiThemeLoader() {
  try {
    const fs = require('fs');
    const { ipcRenderer } = require('electron');
    const { petStatePath } = require('../../utils/paths');
    const { resolveThemeId } = require('../../utils/themes');

    const applyTheme = (themeId) => {
      const resolved = resolveThemeId(themeId);
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.setAttribute('data-theme', resolved);
      }
      return resolved;
    };

    let initialTheme = 'kiwi';
    try {
      if (fs.existsSync(petStatePath)) {
        const raw = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
        if (raw && raw.settings && raw.settings.theme) {
          initialTheme = raw.settings.theme;
        }
      }
    } catch (_) {
      // ignore read errors and fall back to default theme
    }

    applyTheme(initialTheme);

    if (ipcRenderer && typeof ipcRenderer.on === 'function') {
      ipcRenderer.on('theme-changed', (_event, nextTheme) => {
        applyTheme(nextTheme);
      });
    }

    if (typeof window !== 'undefined') {
      window.__applyWikiTheme = applyTheme;
    }
  } catch (_) {
    // Non-Electron environment (e.g. jsdom unit tests) — safe no-op
  }
})();
