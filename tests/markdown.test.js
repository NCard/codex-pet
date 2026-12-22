const test = require('node:test');
const assert = require('node:assert');
const { renderMarkdown, isSafeExternalUrl } = require('../src/utils/markdown');

test('Markdown Utility Unit Tests', async (t) => {
  await t.test('should escape HTML characters safely and block unsafe link protocols', () => {
    const raw = '<script>alert("xss")</script> [bad](javascript:alert(1))';
    const html = renderMarkdown(raw);
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(!html.includes('href="javascript:'));
    assert.equal(isSafeExternalUrl('https://example.com'), true);
    assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalUrl('file:///C:/Windows'), false);
  });

  await t.test('should format bold, italic, strikethrough, and inline code', () => {
    const raw = '這是 **重點**、*斜體*、~~刪除~~ 以及 `const a = 1` 說明';
    const html = renderMarkdown(raw);
    assert.ok(html.includes('<strong>重點</strong>'));
    assert.ok(html.includes('<em>斜體</em>'));
    assert.ok(html.includes('<s>刪除</s>'));
    assert.ok(html.includes('<code class="md-inline-code">const a = 1</code>'));
  });

  await t.test('should format headings', () => {
    const raw = '### 三級標題\n## 二級標題';
    const html = renderMarkdown(raw);
    assert.ok(html.includes('<div class="md-h3">三級標題</div>'));
    assert.ok(html.includes('<div class="md-h2">二級標題</div>'));
  });

  await t.test('should format unordered, ordered, and task lists', () => {
    const raw = '- 項目一\n- 項目二\n1. 第一步\n2. 第二步\n\n- [x] 已完成\n- [ ] 待處理';
    const html = renderMarkdown(raw);
    assert.ok(html.includes('<ul class="md-ul">'));
    assert.ok(html.includes('<li class="md-li">項目一</li>'));
    assert.ok(html.includes('<ol class="md-ol">'));
    assert.ok(html.includes('<li class="md-li">第一步</li>'));
    assert.ok(html.includes('md-task-checkbox is-checked'));
    assert.ok(html.includes('已完成'));
  });

  await t.test('should render GFM tables with embedded external links cleanly', () => {
    const raw = [
      '| CVE | 風險等級 | 影響 |',
      '|---|---|---|',
      '| [CVE-2026-99676](https://access.redhat.com/security/cve/cve-2026-99676) | 中度 5.9 | 核心崩潰 |'
    ].join('\n');
    const html = renderMarkdown(raw);
    assert.ok(html.includes('<div class="md-table-wrap"><table class="md-table">'));
    assert.ok(html.includes('<th>CVE</th>'));
    assert.ok(html.includes('data-external-url="https://access.redhat.com/security/cve/cve-2026-99676"'));
    assert.ok(html.includes('>CVE-2026-99676</a>'));
    assert.ok(html.includes('<td>核心崩潰</td>'));
  });

  await t.test('should format syntax-highlighted code blocks with copy payload', () => {
    const raw = '代碼如下：\n```javascript\nfunction test() {\n  return 42;\n}\n```\n結束';
    const html = renderMarkdown(raw);
    assert.ok(html.includes('md-code-container'));
    assert.ok(html.includes('md-code-copy-btn'));
    assert.ok(html.includes('language-javascript'));
    assert.ok(html.includes('hljs-keyword'));
    const match = html.match(/data-code="([^"]+)"/);
    assert.ok(match && decodeURIComponent(match[1]).includes('return 42;'));
  });

  await t.test('should format blockquotes and horizontal rules', () => {
    const raw = '> 重要提醒\n\n---';
    const html = renderMarkdown(raw);
    assert.ok(html.includes('<blockquote class="md-blockquote">'));
    assert.ok(html.includes('<hr class="md-hr">'));
  });
});
