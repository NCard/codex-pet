/**
 * 搜尋模式匹配引擎 (search_matcher.js)
 * 支援三種標準 IDE 搜尋切換：區分大小寫 (Aa)、全字比對 (Whole Word)、正規表示式 (.*)。
 */

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 建構全域匹配用 RegExp；若正則語法無效回傳 { regex: null, error }
 */
function buildSearchRegex(rawQuery, { caseSensitive = false, wholeWord = false, useRegex = false } = {}) {
  const query = String(rawQuery || '').trim();
  if (!query) return { regex: null, error: null };

  let pattern = useRegex ? query : escapeRegExp(query);
  if (wholeWord) {
    pattern = `\\b(?:${pattern})\\b`;
  }
  const flags = caseSensitive ? 'g' : 'gi';
  try {
    const regex = new RegExp(pattern, flags);
    return { regex, error: null };
  } catch (err) {
    return { regex: null, error: err && err.message ? err.message : '無效的正規表示式' };
  }
}

/**
 * 檢查文字是否命中搜尋條件
 */
function testSearchMatch(text, rawQuery, opts = {}) {
  const { regex, error } = buildSearchRegex(rawQuery, opts);
  if (error || !regex) return false;
  return regex.test(String(text || ''));
}

module.exports = {
  escapeRegExp,
  buildSearchRegex,
  testSearchMatch
};
