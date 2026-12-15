const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  generateUuids,
  evaluateMathExpression,
  searchChatHistoryFile,
  formatCompanionStatsReport,
  formatApiUsageReport
} = require('../src/utils/mcp_helpers');

test('generateUuids creates valid v4 UUIDs with count clamping and format flags', () => {
  const one = generateUuids();
  assert.equal(one.length, 1);
  assert.match(one[0], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  const upperNoDash = generateUuids({ count: 3, uppercase: true, noHyphens: true });
  assert.equal(upperNoDash.length, 3);
  for (const id of upperNoDash) {
    assert.match(id, /^[0-9A-F]{32}$/);
  }

  assert.equal(generateUuids({ count: 999 }).length, 20);
});

test('evaluateMathExpression safely computes arithmetic without eval and rejects invalid tokens', () => {
  assert.equal(evaluateMathExpression('(1280 * 1.05) / 12').value, 112);
  assert.equal(evaluateMathExpression('0.1 + 0.2').value, 0.3);
  assert.equal(evaluateMathExpression('2^10').value, 1024);
  assert.equal(evaluateMathExpression('2**3^2').value, 512); // right-associative
  assert.equal(evaluateMathExpression('-5 + 12 % 5').value, -3);
  assert.equal(evaluateMathExpression('10 ÷ 2 × 3').value, 15);

  assert.equal(evaluateMathExpression('1 / 0').ok, false);
  assert.equal(evaluateMathExpression('process.exit(1)').ok, false);
  assert.equal(evaluateMathExpression('(1 + 2').ok, false);
  assert.equal(evaluateMathExpression('').ok, false);
});

test('searchChatHistoryFile searches decrypted/plain history with multi-keyword AND matching', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-mcp-hist-'));
  const filePath = path.join(dir, 'chat_history.json');
  const sample = [
    { role: 'user', message: '請問 SQL WHERE IN 怎麼寫？', timestamp: '2026/12/08 09:00:00' },
    { role: 'kiwi', message: '可以用 SELECT * FROM users WHERE id IN (1, 2, 3);', timestamp: '2026/12/08 09:00:05' },
    { role: 'user', message: '今天午餐吃什麼', timestamp: '2026/12/09 12:00:00' }
  ];
  fs.writeFileSync(filePath, JSON.stringify(sample), 'utf8');

  try {
    const res = searchChatHistoryFile(filePath, 'sql in', { limit: 5 });
    assert.equal(res.ok, true);
    assert.equal(res.totalMatches, 1);
    assert.equal(res.matches[0].role, '主人');

    const res2 = searchChatHistoryFile(filePath, 'SELECT users');
    assert.equal(res2.totalMatches, 1);
    assert.equal(res2.matches[0].role, 'Wiki Wiki');

    const empty = searchChatHistoryFile(filePath, 'nonexistent_token_xyz');
    assert.equal(empty.totalMatches, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('formatCompanionStatsReport and formatApiUsageReport format readable summaries', () => {
  const statsText = formatCompanionStatsReport({
    stats: { chatCount: 15, waterTotalMl: 2500, waterDaysMetGoal: 1, pomodoroDoneCount: 2, laserCatchCount: 15 }
  });
  assert.match(statsText, /累計對話互動：15 次/);
  assert.match(statsText, /累計喝水紀錄：2500 ml/);
  assert.match(statsText, /完成番茄鐘：2 次/);
  assert.match(statsText, /抓紅點 15 次/);
  assert.match(statsText, /成就清單/);

  const usageText = formatApiUsageReport({
    date: '2026-12-14',
    model: 'gemini-3.5-flash-lite',
    modelRequests: 12,
    rpdLimit: 1000,
    remainingRpd: 988,
    requests: 15,
    totalTokens: 12345,
    promptTokens: 8000,
    candidateTokens: 4345,
    resetInfo: { resetTimeStr: '15:00', remainingHours: 2, remainingMinutes: 30 }
  });
  assert.match(usageText, /gemini-3.5-flash-lite/);
  assert.match(usageText, /12 \/ 1000 次/);
  assert.match(usageText, /12345/);
});
