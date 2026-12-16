/**
 * 最上層顯示禮讓與忽略白名單規則引擎 (topmost_rules.js)
 *
 * 用途：
 * 1. 內建偵測 Windows 剪取工具（Snipping Tool / Win+Shift+S）處於「截圖中」覆蓋層狀態，
 *    自動暫時退讓最上層顯示，避免遮擋截圖區域或被拍進截圖裡。
 * 2. 支援使用者於設定頁「進階」自訂白名單規則（程序名稱 / 視窗標題 / 視窗類別）。
 */

const VALID_MATCH_TYPES = new Set(['process', 'title', 'class']);
const MAX_TOPMOST_IGNORE_RULES = 50;

// Windows 剪取工具「截圖中」覆蓋層專屬特徵（刻意不匹配一般剪取工具編輯視窗）
const SNIPPING_CAPTURE_PROCESSES = new Set([
  'screenclippinghost'
]);

const SNIPPING_CAPTURE_CLASSES = new Set([
  'microsoft-windows-snippercaptureform',
  'microsoft-windows-snippertoolbar',
  'screenclippinghost'
]);

const SNIPPING_CAPTURE_TITLE_KEYWORDS = [
  'screen snipping',
  'screen clipping',
  'snipping tool overlay',
  '螢幕剪取'
];

const TOPMOST_RULE_PRESETS = [
  { label: 'Snipaste', matchType: 'process', pattern: 'Snipaste' },
  { label: 'ShareX', matchType: 'process', pattern: 'ShareX' },
  { label: 'FastStone Capture', matchType: 'process', pattern: 'FSCapture' },
  { label: '遠端桌面 (mstsc)', matchType: 'process', pattern: 'mstsc' }
];

function normalizeProcessName(raw) {
  return String(raw || '').trim().toLowerCase().replace(/\.exe$/i, '');
}

function normalizeTopmostIgnoreRule(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const matchType = VALID_MATCH_TYPES.has(raw.matchType) ? raw.matchType : 'process';
  const rawPattern = String(raw.pattern || '').trim();
  if (!rawPattern) return null;
  const cleanPattern = matchType === 'process'
    ? rawPattern.replace(/\.exe$/i, '').trim()
    : rawPattern;
  if (!cleanPattern) return null;

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `topmost_rule_${idx + 1}`,
    matchType,
    pattern: cleanPattern.slice(0, 120),
    enabled: raw.enabled !== false
  };
}

function normalizeTopmostIgnoreRules(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const result = [];
  for (let i = 0; i < rawList.length && result.length < MAX_TOPMOST_IGNORE_RULES; i += 1) {
    const normalized = normalizeTopmostIgnoreRule(rawList[i], i);
    if (!normalized) continue;
    const dedupKey = `${normalized.matchType}:${normalized.pattern.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    result.push(normalized);
  }
  return result;
}

function isSnippingCaptureWindow(windowInfo = {}) {
  if (!windowInfo || typeof windowInfo !== 'object') return false;
  const proc = normalizeProcessName(windowInfo.processName);
  const cls = String(windowInfo.className || '').trim().toLowerCase();
  const title = String(windowInfo.title || '').trim().toLowerCase();

  if (proc && SNIPPING_CAPTURE_PROCESSES.has(proc)) {
    return true;
  }
  if (cls && SNIPPING_CAPTURE_CLASSES.has(cls)) {
    return true;
  }
  if (title) {
    for (const kw of SNIPPING_CAPTURE_TITLE_KEYWORDS) {
      if (title.includes(kw)) return true;
    }
  }
  return false;
}

function matchesTopmostRule(windowInfo = {}, rule = null) {
  if (!windowInfo || !rule || rule.enabled === false) return false;
  const pattern = String(rule.pattern || '').trim().toLowerCase();
  if (!pattern) return false;

  if (rule.matchType === 'process') {
    const proc = normalizeProcessName(windowInfo.processName);
    const target = normalizeProcessName(pattern);
    return Boolean(proc && target && (proc === target || proc.includes(target)));
  }
  if (rule.matchType === 'title') {
    const title = String(windowInfo.title || '').trim().toLowerCase();
    return Boolean(title && title.includes(pattern));
  }
  if (rule.matchType === 'class') {
    const cls = String(windowInfo.className || '').trim().toLowerCase();
    return Boolean(cls && cls.includes(pattern));
  }
  return false;
}

function shouldYieldTopmost(windowInfo = {}, {
  ignoreSnippingCapture = true,
  rules = []
} = {}) {
  if (!windowInfo || typeof windowInfo !== 'object') {
    return { yield: false, reason: null, matchedRule: null };
  }

  if (ignoreSnippingCapture && isSnippingCaptureWindow(windowInfo)) {
    return {
      yield: true,
      reason: 'snipping_capture',
      matchedRule: null
    };
  }

  const normalizedRules = normalizeTopmostIgnoreRules(rules);
  for (const rule of normalizedRules) {
    if (matchesTopmostRule(windowInfo, rule)) {
      return {
        yield: true,
        reason: 'whitelist_rule',
        matchedRule: rule
      };
    }
  }

  return { yield: false, reason: null, matchedRule: null };
}

module.exports = {
  VALID_MATCH_TYPES,
  MAX_TOPMOST_IGNORE_RULES,
  TOPMOST_RULE_PRESETS,
  normalizeProcessName,
  normalizeTopmostIgnoreRule,
  normalizeTopmostIgnoreRules,
  isSnippingCaptureWindow,
  matchesTopmostRule,
  shouldYieldTopmost
};
