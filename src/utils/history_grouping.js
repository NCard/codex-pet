const { testSearchMatch } = require('./search_matcher');

/**
 * 對話紀錄上下文分組與 AI / 非 AI 分類工具 (history_grouping.js)
 * 相容新版帶 sessionId / category 的紀錄，以及舊版純 { role, message, timestamp } 紀錄。
 */

const SESSION_GAP_MS = 10 * 60 * 1000; // 舊紀錄無 sessionId 時，超過 10 分鐘自動切分新話題

const CATEGORY_META = {
  ai: { id: 'ai', label: 'AI 對話', shortLabel: 'AI', icon: '🤖', isAI: true },
  pro: { id: 'pro', label: '深度思考', shortLabel: '深度思考', icon: '✨', isAI: true },
  non_ai: { id: 'non_ai', label: '指令・非 AI', shortLabel: '非 AI', icon: '⚡', isAI: false }
};

const NON_AI_REPLY_PATTERNS = [
  /^Wiki Wiki 指令模式/i,
  /^MD5\s*(轉換|雜湊|結果)/i,
  /^Base64\s*(編碼|解碼|結果)/i,
  /^隨機 UUID/i,
  /^計算結果/i,
  /^已啟動.*番茄鐘/i,
  /^番茄鐘/i,
  /^已為您新增待辦/i,
  /^歷史對話紀錄已清空/i,
  /^未知的指令/i,
  /^(請輸入要計算|請提供要轉換|格式錯誤)/i
];

function parseItemTimeMs(item) {
  if (!item) return 0;
  if (typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt > 0) {
    return item.createdAt;
  }
  if (!item.timestamp || typeof item.timestamp !== 'string') return 0;

  // 處理台灣常見格式："2026/11/30 下午3:20:10" 或 "2026/11/30 上午10:05:00"
  const twMatch = item.timestamp.match(
    /(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})\s*(上午|下午)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/
  );
  if (twMatch) {
    const year = parseInt(twMatch[1], 10);
    const month = parseInt(twMatch[2], 10) - 1;
    const day = parseInt(twMatch[3], 10);
    const meridiem = twMatch[4] || '';
    let hour = parseInt(twMatch[5], 10);
    const min = parseInt(twMatch[6], 10);
    const sec = parseInt(twMatch[7] || '0', 10);
    if (meridiem === '下午' && hour < 12) hour += 12;
    if (meridiem === '上午' && hour === 12) hour = 0;
    const d = new Date(year, month, day, hour, min, sec);
    if (!Number.isNaN(d.getTime())) return d.getTime();
  }

  const parsed = new Date(item.timestamp);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

function getDateStrFromItem(item) {
  if (!item) return '';
  if (typeof item.timestamp === 'string') {
    const m = item.timestamp.match(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);
    if (m) {
      return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    }
  }
  const ms = parseItemTimeMs(item);
  if (ms > 0) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return '';
}

function classifyHistoryItem(item, prevCategory = null) {
  if (!item || typeof item !== 'object') return 'ai';

  // 1. 優先採用新版明確寫入的 category
  if (item.category === 'pro') return 'pro';
  if (item.category === 'command' || item.category === 'system' || item.category === 'non_ai') return 'non_ai';
  if (item.category === 'ai') return 'ai';

  const msg = String(item.message || '').trim();

  // 2. 檢查深度思考 / 高階代理前綴或指令
  if (/^\/(pro|codex)(\s|$)/i.test(msg) || /^\[高階模型:/.test(msg)) {
    return 'pro';
  }

  // 3. 檢查一般非 AI 斜線指令
  if (item.role === 'user' && msg.startsWith('/')) {
    return 'non_ai';
  }

  // 4. 若是奇異鳥回覆，且上一則使用者訊息是非 AI 指令，或內容符合系統指令回覆樣式
  if (item.role === 'kiwi') {
    if (prevCategory === 'non_ai') return 'non_ai';
    if (NON_AI_REPLY_PATTERNS.some((re) => re.test(msg))) return 'non_ai';
  }

  return 'ai';
}

function cleanDisplayText(rawText) {
  return String(rawText || '')
    .replace(/^\[高階模型:[^\]]+\]\s*/i, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeSessionTitle(messages) {
  const firstUser = messages.find((m) => m.role === 'user' && cleanDisplayText(m.message));
  const seed = firstUser ? cleanDisplayText(firstUser.message) : cleanDisplayText(messages[0]?.message || '未命名對話');
  if (seed.length <= 28) return seed;
  return `${seed.slice(0, 28)}…`;
}

function resolveSessionCategory(messages) {
  let hasPro = false;
  let hasAi = false;
  let hasNonAi = false;
  for (const m of messages) {
    if (m.resolvedCategory === 'pro') hasPro = true;
    else if (m.resolvedCategory === 'ai') hasAi = true;
    else hasNonAi = true;
  }
  if (hasPro) return 'pro';
  if (hasAi) return 'ai';
  if (hasNonAi) return 'non_ai';
  return 'ai';
}

function groupHistorySessions(rawItems = [], options = {}) {
  const gapMs = typeof options.sessionGapMs === 'number' ? options.sessionGapMs : SESSION_GAP_MS;
  if (!Array.isArray(rawItems) || rawItems.length === 0) return [];

  const enriched = [];
  let prevCat = null;
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    if (!item || typeof item !== 'object') continue;
    const cat = classifyHistoryItem(item, item.role === 'kiwi' ? prevCat : null);
    prevCat = cat;
    enriched.push({
      ...item,
      resolvedCategory: cat,
      timeMs: parseItemTimeMs(item),
      dateStr: getDateStrFromItem(item)
    });
  }

  const sessions = [];
  let currentGroup = null;

  for (const item of enriched) {
    const itemTopGroup = item.resolvedCategory === 'non_ai' ? 'non_ai' : 'ai';
    let shouldStartNew = false;

    if (!currentGroup) {
      shouldStartNew = true;
    } else if (item.sessionId || currentGroup.explicitSessionId) {
      shouldStartNew = item.sessionId !== currentGroup.explicitSessionId;
    } else {
      const prev = currentGroup.messages[currentGroup.messages.length - 1];
      const prevTopGroup = prev.resolvedCategory === 'non_ai' ? 'non_ai' : 'ai';
      const timeDiff = (item.timeMs > 0 && prev.timeMs > 0) ? Math.abs(item.timeMs - prev.timeMs) : 0;
      if (itemTopGroup !== prevTopGroup || timeDiff > gapMs || (item.dateStr && prev.dateStr && item.dateStr !== prev.dateStr)) {
        shouldStartNew = true;
      }
    }

    if (shouldStartNew) {
      currentGroup = {
        explicitSessionId: item.sessionId || '',
        messages: [item]
      };
      sessions.push(currentGroup);
    } else {
      currentGroup.messages.push(item);
    }
  }

  const finalized = sessions.map((g, idx) => {
    const msgs = g.messages;
    const first = msgs[0];
    const last = msgs[msgs.length - 1];
    const category = resolveSessionCategory(msgs);
    const meta = CATEGORY_META[category] || CATEGORY_META.ai;
    const lastPreview = cleanDisplayText(last.message);
    return {
      id: g.explicitSessionId || `legacy-session-${idx + 1}`,
      title: makeSessionTitle(msgs),
      category,
      categoryLabel: meta.label,
      categoryShortLabel: meta.shortLabel,
      categoryIcon: meta.icon,
      isAI: meta.isAI,
      messages: msgs,
      messageCount: msgs.length,
      startTime: first.timestamp || '',
      endTime: last.timestamp || '',
      startTimeMs: first.timeMs || 0,
      endTimeMs: last.timeMs || 0,
      dateStr: last.dateStr || first.dateStr || '',
      preview: lastPreview.length > 42 ? `${lastPreview.slice(0, 42)}…` : lastPreview
    };
  });

  // 最新話題排在最上方（方便像聊天 App 一樣瀏覽）
  return finalized.reverse();
}

function filterSessions(sessions = [], { categoryFilter = 'all', keyword = '', dateStr = '', searchOptions = {} } = {}) {
  const kw = String(keyword || '').trim();
  const hasSearchOpts = Boolean(searchOptions && (searchOptions.caseSensitive || searchOptions.wholeWord || searchOptions.useRegex));
  const kwLower = kw.toLowerCase();

  return sessions.filter((session) => {
    if (categoryFilter === 'ai' && !session.isAI) return false;
    if (categoryFilter === 'pro' && session.category !== 'pro') return false;
    if (categoryFilter === 'non_ai' && session.isAI) return false;

    if (dateStr && session.dateStr !== dateStr) {
      const hasDate = session.messages.some((m) => m.dateStr === dateStr);
      if (!hasDate) return false;
    }

    if (kw) {
      if (hasSearchOpts) {
        const hitTitle = testSearchMatch(session.title, kw, searchOptions);
        const hitMsg = session.messages.some((m) => testSearchMatch(m.message, kw, searchOptions));
        if (!hitTitle && !hitMsg) return false;
      } else {
        const hitTitle = session.title.toLowerCase().includes(kwLower);
        const hitMsg = session.messages.some((m) => String(m.message || '').toLowerCase().includes(kwLower));
        if (!hitTitle && !hitMsg) return false;
      }
    }

    return true;
  });
}

module.exports = {
  SESSION_GAP_MS,
  CATEGORY_META,
  parseItemTimeMs,
  getDateStrFromItem,
  classifyHistoryItem,
  groupHistorySessions,
  filterSessions
};
