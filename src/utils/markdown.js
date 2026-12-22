/**
 * 完整 GFM Markdown 渲染器（基於 markdown-it + highlight.js）
 * 支援：標題 (H1-H4)、粗體/斜體/刪除線、行內代碼、語法高亮代碼區塊＋複製鈕、
 * GFM 表格（含橫向捲動容器）、超連結與自動網址（僅允許安全協議）、引用區塊、分隔線、
 * 有序/無序/待辦核取清單，並預設禁用原始 HTML 防護 XSS。
 */

const MarkdownIt = require('markdown-it');
const hljs = require('highlight.js/lib/common');

try {
  const powershell = require('highlight.js/lib/languages/powershell');
  if (powershell) hljs.registerLanguage('powershell', powershell);
} catch (_) {
  // ignore optional language
}

const SAFE_URL_RE = /^(https?:|mailto:)/i;

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeExternalUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  return SAFE_URL_RE.test(trimmed);
}

function highlightCode(code, lang) {
  const cleanLang = String(lang || '').trim().toLowerCase();
  if (cleanLang && hljs.getLanguage(cleanLang)) {
    try {
      return hljs.highlight(code, { language: cleanLang, ignoreIllegals: true }).value;
    } catch (_) {
      // fallback to escaped plain code
    }
  }
  return escapeHtml(code);
}

function createMarkdownRenderer() {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    typographer: false
  });

  // 僅允許 http / https / mailto 連結，阻擋 javascript: / data: / file: 等危險協議
  md.validateLink = (url) => isSafeExternalUrl(url);

  // 標題沿用既有 .md-h1 ~ .md-h4 樣式類別以確保三大視窗一致
  md.renderer.rules.heading_open = (tokens, idx) => {
    const tag = tokens[idx].tag || 'h3';
    const level = Math.min(4, Math.max(1, parseInt(tag.slice(1), 10) || 3));
    return `<div class="md-h${level}">`;
  };
  md.renderer.rules.heading_close = () => '</div>\n';

  // 段落（緊湊清單項目內保持 hidden 不額外包 <p>）
  md.renderer.rules.paragraph_open = (tokens, idx) => (tokens[idx].hidden ? '' : '<p class="md-p">');
  md.renderer.rules.paragraph_close = (tokens, idx) => (tokens[idx].hidden ? '' : '</p>\n');

  // 清單
  md.renderer.rules.bullet_list_open = () => '<ul class="md-ul">\n';
  md.renderer.rules.ordered_list_open = (tokens, idx) => {
    const start = tokens[idx].attrGet('start');
    return start ? `<ol class="md-ol" start="${escapeHtml(start)}">\n` : '<ol class="md-ol">\n';
  };
  md.renderer.rules.list_item_open = () => '<li class="md-li">';

  // 引用區塊與分隔線
  md.renderer.rules.blockquote_open = () => '<blockquote class="md-blockquote">\n';
  md.renderer.rules.hr = () => '<hr class="md-hr">\n';

  // GFM 表格（包一層橫向捲動容器，避免寬表格撐破窄對話泡泡）
  md.renderer.rules.table_open = () => '<div class="md-table-wrap"><table class="md-table">\n';
  md.renderer.rules.table_close = () => '</table></div>\n';

  // 行內代碼
  md.renderer.rules.code_inline = (tokens, idx) => {
    return `<code class="md-inline-code">${escapeHtml(tokens[idx].content)}</code>`;
  };

  // 超連結：標記外部安全連結供共用互動層以系統瀏覽器開啟
  const defaultLinkOpen = md.renderer.rules.link_open
    || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token.attrGet('href') || '';
    token.attrSet('class', 'md-link');
    token.attrSet('rel', 'noopener noreferrer');
    token.attrSet('title', href);
    if (isSafeExternalUrl(href)) {
      token.attrSet('data-external-url', href);
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  // 程式碼區塊：保留語言語法高亮、頂部工具列與 📋 複製按鈕
  const renderCodeBlock = (rawCode, rawLang) => {
    const lang = (String(rawLang || '').trim().split(/\s+/)[0] || 'code');
    const code = String(rawCode || '').replace(/\r?\n$/, '');
    const highlighted = highlightCode(code, lang);
    const rawAttr = encodeURIComponent(code);
    const langClass = lang !== 'code' ? ` language-${escapeHtml(lang)}` : '';
    return `\n<div class="md-code-container">
  <div class="md-code-bar">
    <span class="md-code-lang">${escapeHtml(lang)}</span>
    <button type="button" class="md-code-copy-btn" data-code="${rawAttr}" title="複製代碼">📋 複製</button>
  </div>
  <pre class="md-code-body"><code class="hljs${langClass}">${highlighted}</code></pre>
</div>\n`;
  };

  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    return renderCodeBlock(token.content, token.info);
  };
  md.renderer.rules.code_block = (tokens, idx) => {
    return renderCodeBlock(tokens[idx].content, 'code');
  };

  return md;
}

const mdRenderer = createMarkdownRenderer();

function renderMarkdown(rawText) {
  if (!rawText) return '';
  let html = mdRenderer.render(String(rawText));

  // 支援 GFM 任務清單（- [ ] / - [x]）
  html = html.replace(
    /<li class="md-li">(?:<p class="md-p">)?\[( |x|X)\]\s+/g,
    (_m, mark) => {
      const checked = mark.toLowerCase() === 'x';
      return `<li class="md-li md-task-item"><span class="md-task-checkbox${checked ? ' is-checked' : ''}" aria-hidden="true">${checked ? '☑' : '☐'}</span> `;
    }
  );

  return html.trim();
}

module.exports = {
  renderMarkdown,
  escapeHtml,
  isSafeExternalUrl
};
