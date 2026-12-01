const test = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyHistoryItem,
  groupHistorySessions,
  filterSessions
} = require('../src/utils/history_grouping');

test('History Grouping & AI/Non-AI Classification Unit Tests', async (t) => {
  await t.test('classifyHistoryItem distinguishes explicit and legacy AI, pro, and non-AI command items', () => {
    assert.equal(classifyHistoryItem({ role: 'user', message: '今天天氣如何' }), 'ai');
    assert.equal(classifyHistoryItem({ role: 'user', message: '/md5 hello' }), 'non_ai');
    assert.equal(classifyHistoryItem({ role: 'kiwi', message: 'MD5 轉換結果：5d41402abc4b2a76b9719d911017c592' }, 'non_ai'), 'non_ai');
    assert.equal(classifyHistoryItem({ role: 'user', message: '/pro 比較兩種架構' }), 'pro');
    assert.equal(classifyHistoryItem({ role: 'kiwi', message: '[高階模型:Codex] 詳細比較如下' }), 'pro');
    assert.equal(classifyHistoryItem({ role: 'kiwi', message: '一般回覆', category: 'pro' }), 'pro');
    assert.equal(classifyHistoryItem({ role: 'user', message: '系統操作', category: 'command' }), 'non_ai');
  });

  await t.test('groupHistorySessions groups by explicit sessionId and splits legacy messages by time gap and AI/non-AI boundary', () => {
    const base = new Date('2026-11-30T10:00:00+08:00').getTime();
    const items = [
      // Legacy AI session 1 (2 turns within 1 min)
      { role: 'user', message: '第一題問候', timestamp: '2026/11/30 上午10:00:00', createdAt: base },
      { role: 'kiwi', message: '早安主人！', timestamp: '2026/11/30 上午10:00:10', createdAt: base + 10000 },
      // Legacy non-AI command right after -> must split into separate non_ai session
      { role: 'user', message: '/uuid', timestamp: '2026/11/30 上午10:01:00', createdAt: base + 60000 },
      { role: 'kiwi', message: '隨機 UUID：abc-123', timestamp: '2026/11/30 上午10:01:02', createdAt: base + 62000 },
      // Explicit new-schema pro session (2 turns sharing sessionId)
      { role: 'user', message: '幫我設計系統架構', timestamp: '2026/11/30 上午10:05:00', createdAt: base + 300000, sessionId: 'ctx-pro-1', category: 'pro' },
      { role: 'kiwi', message: '這是完整架構建議', timestamp: '2026/11/30 上午10:05:08', createdAt: base + 308000, sessionId: 'ctx-pro-1', category: 'pro' },
      // Explicit different sessionId even 1 second later -> must split
      { role: 'user', message: '換個新話題聊聊', timestamp: '2026/11/30 上午10:05:10', createdAt: base + 310000, sessionId: 'ctx-ai-2', category: 'ai' },
      { role: 'kiwi', message: '好呀聊什麼呢？', timestamp: '2026/11/30 上午10:05:12', createdAt: base + 312000, sessionId: 'ctx-ai-2', category: 'ai' }
    ];

    const sessions = groupHistorySessions(items);
    assert.equal(sessions.length, 4);

    // Newest first ordering
    assert.equal(sessions[0].id, 'ctx-ai-2');
    assert.equal(sessions[0].category, 'ai');
    assert.equal(sessions[0].messageCount, 2);

    assert.equal(sessions[1].id, 'ctx-pro-1');
    assert.equal(sessions[1].category, 'pro');
    assert.equal(sessions[1].isAI, true);

    assert.equal(sessions[2].category, 'non_ai');
    assert.equal(sessions[2].isAI, false);

    assert.equal(sessions[3].category, 'ai');
    assert.equal(sessions[3].title, '第一題問候');
  });

  await t.test('filterSessions filters accurately by category, keyword, and date', () => {
    const base = new Date('2026-11-30T10:00:00+08:00').getTime();
    const sessions = groupHistorySessions([
      { role: 'user', message: '寫一個排序演算法', timestamp: '2026/11/30 上午10:00:00', createdAt: base, sessionId: 's1', category: 'pro' },
      { role: 'kiwi', message: 'QuickSort 範例', timestamp: '2026/11/30 上午10:00:05', createdAt: base + 5000, sessionId: 's1', category: 'pro' },
      { role: 'user', message: '/md5 test', timestamp: '2026/11/30 上午10:02:00', createdAt: base + 120000, sessionId: 's2', category: 'command' },
      { role: 'kiwi', message: 'MD5 結果', timestamp: '2026/11/30 上午10:02:01', createdAt: base + 121000, sessionId: 's2', category: 'command' }
    ]);

    assert.equal(filterSessions(sessions, { categoryFilter: 'all' }).length, 2);
    assert.equal(filterSessions(sessions, { categoryFilter: 'ai' }).length, 1);
    assert.equal(filterSessions(sessions, { categoryFilter: 'pro' }).length, 1);
    assert.equal(filterSessions(sessions, { categoryFilter: 'non_ai' }).length, 1);
    assert.equal(filterSessions(sessions, { keyword: 'quicksort' }).length, 1);
    assert.equal(filterSessions(sessions, { dateStr: '2026-11-30' }).length, 2);
    assert.equal(filterSessions(sessions, { dateStr: '2026-11-29' }).length, 0);
  });
});
