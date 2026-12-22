/**
 * 共用 Markdown 互動事件委派器 (markdown_interactions.js)
 * 統一提供給主對話泡泡、檢閱板與歷史視窗使用：
 * 1. 程式碼區塊 📋 複製按鈕（Electron clipboard + 瀏覽器 clipboard 雙重支援）
 * 2. 安全外開超連結（僅允許 http / https / mailto，交由系統預設瀏覽器開啟）
 */

const { isSafeExternalUrl } = require('../../utils/markdown');

function writeTextToClipboard(text, electronClipboard) {
  if (electronClipboard && typeof electronClipboard.writeText === 'function') {
    electronClipboard.writeText(text);
    return true;
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).catch(() => {});
    return true;
  }
  return false;
}

function bindMarkdownInteractions(containerEl, { clipboard = null, shell = null, onCopySuccess = null } = {}) {
  if (!containerEl || typeof containerEl.addEventListener !== 'function') return () => {};

  const handleClick = (e) => {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    // 1. 程式碼區塊複製按鈕
    const copyBtn = target.closest('.md-code-copy-btn');
    if (copyBtn) {
      e.preventDefault();
      e.stopPropagation();
      let rawCode = '';
      const encoded = copyBtn.getAttribute('data-code') || '';
      try {
        rawCode = decodeURIComponent(encoded);
      } catch (_) {
        rawCode = encoded;
      }
      if (!rawCode) {
        const codeEl = copyBtn.closest('.md-code-container')?.querySelector('pre code');
        rawCode = codeEl ? codeEl.textContent : '';
      }
      if (rawCode && writeTextToClipboard(rawCode, clipboard)) {
        const origLabel = copyBtn.dataset.origLabel || copyBtn.textContent || '📋 複製';
        copyBtn.dataset.origLabel = origLabel;
        copyBtn.textContent = '✅ 已複製！';
        copyBtn.classList.add('is-copied');
        if (copyBtn._resetTimer) clearTimeout(copyBtn._resetTimer);
        copyBtn._resetTimer = setTimeout(() => {
          copyBtn.textContent = origLabel;
          copyBtn.classList.remove('is-copied');
          copyBtn._resetTimer = null;
        }, 1500);
        if (typeof onCopySuccess === 'function') onCopySuccess(rawCode);
      }
      return;
    }

    // 2. Markdown 安全外部連結
    const linkEl = target.closest('a.md-link, a[data-external-url]');
    if (linkEl) {
      e.preventDefault();
      e.stopPropagation();
      const url = linkEl.getAttribute('data-external-url') || linkEl.getAttribute('href') || '';
      if (isSafeExternalUrl(url)) {
        if (shell && typeof shell.openExternal === 'function') {
          shell.openExternal(url).catch(() => {});
        } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
          window.open(url, '_blank', 'noopener,noreferrer');
        }
      }
    }
  };

  containerEl.addEventListener('click', handleClick);
  return () => {
    containerEl.removeEventListener('click', handleClick);
  };
}

module.exports = {
  bindMarkdownInteractions,
  writeTextToClipboard
};
