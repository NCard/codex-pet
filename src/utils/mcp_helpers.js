/**
 * MCP 工具專用純函式輔助庫 (mcp_helpers.js)
 * 提供安全數學求值（零 eval）、UUID 批次生成、加密歷史回憶錄搜尋、
 * 以及陪伴統計與 API 額度報告格式化。
 */

const crypto = require('crypto');
const fs = require('fs');
const {
  normalizeCompanionStats,
  evaluateAchievements,
  computeLevelProgress,
  formatActiveDuration
} = require('./companion_stats');

/**
 * 批次產生標準 UUID v4
 */
function generateUuids({ count = 1, uppercase = false, noHyphens = false } = {}) {
  const safeCount = Math.max(1, Math.min(20, Math.round(Number(count) || 1)));
  const list = [];
  for (let i = 0; i < safeCount; i++) {
    let id = crypto.randomUUID();
    if (noHyphens) id = id.replace(/-/g, '');
    if (uppercase) id = id.toUpperCase();
    list.push(id);
  }
  return list;
}

/**
 * 安全遞迴下降算術求值器（支援 + - * / % ^ ** 括號 小數 負號與常數 pi / e）
 * 絕不使用 eval() 或 new Function()
 */
function evaluateMathExpression(rawExpr) {
  const expr = String(rawExpr || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/，/g, ',')
    .replace(/,/g, '')
    .replace(/\*\*/g, '^')
    .trim();

  if (!expr) {
    return { ok: false, error: '請提供要計算的數學算式' };
  }
  if (expr.length > 200) {
    return { ok: false, error: '算式過長（上限 200 字元）' };
  }

  // 詞法掃描
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dotCount = 0;
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        if (expr[i] === '.') dotCount++;
        numStr += expr[i++];
      }
      if (dotCount > 1 || numStr === '.') {
        return { ok: false, error: `無效的數字格式：${numStr}` };
      }
      tokens.push({ type: 'num', value: parseFloat(numStr) });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-zA-Z]/.test(expr[i])) {
        ident += expr[i++];
      }
      const lower = ident.toLowerCase();
      if (lower === 'pi') {
        tokens.push({ type: 'num', value: Math.PI });
        continue;
      }
      if (lower === 'e') {
        tokens.push({ type: 'num', value: Math.E });
        continue;
      }
      return { ok: false, error: `不支援的識別字「${ident}」（僅支援數字、四則運算、% 、^、括號與常數 pi / e）` };
    }
    if ('+-*/%^()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    return { ok: false, error: `算式包含不支援的字元「${ch}」` };
  }

  let pos = 0;
  function peek() { return tokens[pos]; }
  function consume() { return tokens[pos++]; }

  function parseExpression() {
    let left = parseTerm();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
      const op = consume().value;
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) {
        throw new Error('除以零錯誤');
      }
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek() && peek().type === 'op' && peek().value === '^') {
      consume();
      const exponent = parsePower(); // 右結合
      base = Math.pow(base, exponent);
    }
    return base;
  }

  function parseUnary() {
    if (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error('算式不完整');
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const val = parseExpression();
      const close = consume();
      if (!close || close.type !== 'op' || close.value !== ')') {
        throw new Error('括號未成對閉合');
      }
      return val;
    }
    throw new Error(`非預期的符號「${tok.value}」`);
  }

  try {
    const rawValue = parseExpression();
    if (pos < tokens.length) {
      return { ok: false, error: `算式尾端有多餘符號「${tokens[pos].value}」` };
    }
    if (!Number.isFinite(rawValue)) {
      return { ok: false, error: '計算結果超出有限數值範圍' };
    }
    // 消除 IEEE-754 浮點雜訊（例如 0.1 + 0.2 -> 0.3）
    const cleaned = Number(rawValue.toPrecision(12));
    return {
      ok: true,
      expression: expr,
      value: cleaned,
      formatted: String(cleaned)
    };
  } catch (err) {
    return { ok: false, error: err.message || '算式解析失敗' };
  }
}

/**
 * 搜尋本地加密（或純文字相容）歷史對話紀錄
 */
function searchChatHistoryFile(historyFilePath, query, { limit = 8, decryptFn = null } = {}) {
  const q = String(query || '').trim();
  if (!q) {
    return { ok: false, error: '請提供要搜尋的關鍵字' };
  }
  const safeLimit = Math.max(1, Math.min(20, Math.round(Number(limit) || 8)));

  let records = [];
  try {
    if (!fs.existsSync(historyFilePath)) {
      return { ok: true, query: q, totalMatches: 0, matches: [] };
    }
    const raw = fs.readFileSync(historyFilePath, 'utf8').trim();
    if (!raw) {
      return { ok: true, query: q, totalMatches: 0, matches: [] };
    }
    try {
      const decrypted = typeof decryptFn === 'function' ? decryptFn(raw) : raw;
      records = JSON.parse(decrypted);
    } catch (_) {
      records = JSON.parse(raw);
    }
  } catch (err) {
    return { ok: false, error: `讀取歷史對話失敗：${err.message}` };
  }

  if (!Array.isArray(records)) {
    return { ok: true, query: q, totalMatches: 0, matches: [] };
  }

  const keywords = q.toLowerCase().split(/\s+/).filter(Boolean);
  const allMatches = [];
  for (let idx = records.length - 1; idx >= 0; idx--) {
    const rec = records[idx];
    if (!rec || typeof rec.message !== 'string') continue;
    const msgLower = rec.message.toLowerCase();
    if (keywords.every((kw) => msgLower.includes(kw))) {
      const compact = rec.message.replace(/\s+/g, ' ').trim();
      const snippet = compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
      allMatches.push({
        role: rec.role === 'kiwi' ? 'Wiki Wiki' : '主人',
        timestamp: rec.timestamp || '',
        category: rec.category || 'ai',
        snippet
      });
    }
  }

  return {
    ok: true,
    query: q,
    totalMatches: allMatches.length,
    matches: allMatches.slice(0, safeLimit)
  };
}

/**
 * 格式化陪伴統計與成就進度報告
 */
function formatCompanionStatsReport(petState = {}) {
  const stats = normalizeCompanionStats(petState.stats);
  const achievements = evaluateAchievements(stats);
  const lvl = computeLevelProgress(stats);
  const unlocked = achievements.filter((a) => a.unlocked);

  const lines = [
    `🏆 Wiki Wiki 陪伴等級：Lv.${lvl.level} / ${lvl.maxLevel}（總經驗 ${lvl.totalXp.toLocaleString()} XP${lvl.isMaxLevel ? '・已滿級' : `，距下一級 ${lvl.currentLevelXp}/${lvl.nextLevelXp} XP`}）`,
    `- 累計陪伴時間：${formatActiveDuration(lvl.activeMinutes)}（+${lvl.activeTimeXp} XP）`,
    `- 累計對話互動：${stats.chatCount} 次`,
    `- 累計喝水紀錄：${stats.waterTotalMl} ml（達標 ${stats.waterDaysMetGoal} 天）`,
    `- 完成番茄鐘：${stats.pomodoroDoneCount} 次`,
    `- 使用碼表次數：${stats.stopwatchRuns} 次`,
    `- 完成待辦事項：${stats.todoDoneCount} 項`,
    `- 餵食與撫摸：餵食 ${stats.feedCount} 次、撫摸 ${stats.petCount} 次`,
    `- 追球與雷射互動：撿球 ${stats.ballCatchCount} 次、抓紅點 ${stats.laserCatchCount} 次`,
    '',
    `🎖️ 排位成就清單（已解鎖 ${unlocked.length} / ${achievements.length}）：`,
    ...achievements.map((a) => {
      const progressText = a.isMaxRank
        ? `最高排位（${a.value} ${a.unit}）`
        : `${a.value}/${a.target} ${a.unit}（下一階：${a.nextRankLabel}）`;
      return `- ${a.title}：${a.rankBadge}｜${progressText}（+${a.earnedXp} XP）`;
    })
  ];
  return lines.join('\n');
}

/**
 * 格式化 API 今日用量與額度摘要
 */
function formatApiUsageReport(summary = {}, activeModel = '') {
  const modelLabel = summary.model || activeModel || 'default';
  const reset = summary.resetInfo || {};
  const quotaText = summary.rpdLimit > 0
    ? `${summary.modelRequests ?? summary.requests ?? 0} / ${summary.rpdLimit} 次（剩餘 ${summary.remainingRpd ?? 0} 次）`
    : `${summary.modelRequests ?? summary.requests ?? 0} 次（不限或自訂額度）`;

  const lines = [
    `📊 今日 API 用量與額度（${summary.date || '今日'}）`,
    `- 目前模型：${modelLabel}`,
    `- 本模型今日請求：${quotaText}`,
    `- 全部模型今日總請求：${summary.requests || 0} 次`,
    `- 今日累計 Token：${summary.totalTokens || 0}（輸入 ${summary.promptTokens || 0} / 輸出 ${summary.candidateTokens || 0}）`,
    reset.resetTimeStr
      ? `- 額度預計重設：${reset.resetTimeStr}（倒數約 ${reset.remainingHours ?? 0} 小時 ${reset.remainingMinutes ?? 0} 分）`
      : ''
  ].filter(Boolean);

  return lines.join('\n');
}

module.exports = {
  generateUuids,
  evaluateMathExpression,
  searchChatHistoryFile,
  formatCompanionStatsReport,
  formatApiUsageReport
};
