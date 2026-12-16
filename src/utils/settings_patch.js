/**
 * 安全設定白名單與兩段式確認引擎 (settings_patch.js)
 * 供 MCP Tool `propose_settings_change` / `apply_settings_change` 使用：
 * 1. 嚴格限制僅允許修改非機敏日常設定（禁止更動 API Key、剪貼簿權限、CLI 沙盒與本機路徑）。
 * 2. 先產生預覽變更清單與一次性 proposalId（不寫入磁碟），待主人明確同意後方可套用。
 */

const crypto = require('crypto');
const { DEFAULT_SETTINGS } = require('./default_settings');
const { THEME_CATALOG } = require('./themes');

const VALID_THEME_IDS = Object.freeze(THEME_CATALOG.map((t) => t.id));
const PROPOSAL_TTL_MS = 5 * 60 * 1000;

const SENSITIVE_BLOCKED_KEYS = new Set([
  'apiKey',
  'providerConfigs',
  'aiBaseUrl',
  'enableClipboard',
  'enableClipboardSmartWatch',
  'highTierSandbox',
  'highTierWorkdir',
  'highTierRecentWorkdirs',
  'highTierBinaryPaths',
  'enableAgentHubApproval'
]);

const EDITABLE_SETTING_SPECS = Object.freeze({
  theme: { label: '介面主題', type: 'enum', values: VALID_THEME_IDS },
  petScale: { label: '角色大小 (px)', type: 'number', min: 100, max: 260, integer: true },
  enablePetShadow: { label: '角色接地陰影', type: 'boolean' },
  enableSpriteAnim: { label: '角色表情動作幀', type: 'boolean' },
  keepAboveFullscreen: { label: '維持置頂（含全螢幕）', type: 'boolean' },
  topmostIgnoreSnippingCapture: { label: '截圖中自動退讓最上層', type: 'boolean' },
  enableWandering: { label: '自由散步', type: 'boolean' },
  wanderFrequency: { label: '散步頻率', type: 'enum', values: ['low', 'normal', 'high'] },
  wanderSpeed: { label: '散步速度', type: 'number', min: 1, max: 6, integer: false },
  wanderRange: { label: '散步範圍', type: 'enum', values: ['small', 'medium', 'large'] },
  showStatusBars: { label: '顯示底部狀態條', type: 'boolean' },
  showStatusBarNumbers: { label: '顯示狀態條數字', type: 'boolean' },
  enableHungerSystem: { label: '飢餓與心情系統', type: 'boolean' },
  enableCpuSweat: { label: '高 CPU 流汗反應', type: 'boolean' },
  chatSizeMode: { label: '對話框尺寸模式', type: 'enum', values: ['auto', 'manual'] },
  chatWidth: { label: '對話框寬度 (px)', type: 'number', min: 240, max: 640, integer: true },
  chatHeight: { label: '對話框高度 (px)', type: 'number', min: 140, max: 540, integer: true },
  chatAutoHideSeconds: { label: '對話自動隱藏秒數 (0=關閉)', type: 'number', min: 0, max: 300, integer: true },
  chatAutoHidePauseOnHover: { label: '滑鼠停留暫停自動隱藏', type: 'boolean' },
  enableMonologue: { label: '自言自語碎碎念', type: 'boolean' },
  monologueFrequency: { label: '自言自語頻率', type: 'enum', values: ['quiet', 'normal', 'chatty'] },
  monologueSleepDream: { label: '睡覺夢話', type: 'boolean' },
  aiScenario: { label: 'AI 使用情境', type: 'enum', values: ['general', 'coding', 'office', 'study', 'writing', 'companion', 'custom'] },
  aiPersonality: { label: 'AI 說話性格', type: 'enum', values: ['default', 'bard', 'grumpy', 'custom'] },
  thinkingLevel: { label: 'AI 思考深度', type: 'enum', values: ['low', 'medium', 'high'] },
  contextTimeout: { label: '對話記憶時間 (分鐘)', type: 'number', min: 1, max: 60, integer: true },
  enableAlarmSound: { label: '啟用提示音效（總開關）', type: 'boolean' },
  soundVolume: { label: '提醒音量 (%)', type: 'number', min: 0, max: 100, integer: true },
  enableHourlyChime: { label: '整點報時提醒', type: 'boolean' },
  enableHourlyChimeSound: { label: '整點報時音效', type: 'boolean' },
  enableAlarmStalking: { label: '鬧鐘逾時頑皮跟隨', type: 'boolean' },
  enableAlarmScreenJump: { label: '鬧鐘跨螢幕跳躍', type: 'boolean' },
  alarmStalkingDelay: { label: '鬧鐘跟隨延遲 (秒)', type: 'enum', values: [10, 15, 30] },
  enableWaterReminder: { label: '定時喝水提醒', type: 'boolean' },
  waterIntervalMinutes: { label: '喝水提醒間隔 (分鐘)', type: 'number', min: 15, max: 240, integer: true },
  waterWeightKg: { label: '喝水計畫體重 (kg)', type: 'number', min: 30, max: 180, integer: true },
  waterActivityLevel: { label: '喝水計畫活動量', type: 'enum', values: ['sedentary', 'normal', 'active'] },
  waterDailyGoalMl: { label: '每日喝水目標 (ml)', type: 'number', min: 500, max: 6000, integer: true },
  waterCupMl: { label: '單杯預設喝水量 (ml)', type: 'number', min: 50, max: 1000, integer: true }
});

function formatSettingValue(val) {
  if (typeof val === 'boolean') return val ? '開啟' : '關閉';
  if (val === undefined || val === null || val === '') return '（未設定）';
  return String(val);
}

function validateSettingEntry(key, rawValue) {
  if (SENSITIVE_BLOCKED_KEYS.has(key)) {
    return { ok: false, error: `基於安全與隱私原則，禁止透過 AI 修改機敏設定「${key}」，請手動至設定中心調整。` };
  }
  const spec = EDITABLE_SETTING_SPECS[key];
  if (!spec) {
    return { ok: false, error: `不支援或未知的設定欄位「${key}」。` };
  }

  if (spec.type === 'boolean') {
    if (typeof rawValue === 'boolean') return { ok: true, value: rawValue, spec };
    if (rawValue === 'true' || rawValue === 1) return { ok: true, value: true, spec };
    if (rawValue === 'false' || rawValue === 0) return { ok: true, value: false, spec };
    return { ok: false, error: `「${spec.label}」必須為布林值 (true/false)。` };
  }

  if (spec.type === 'number') {
    const num = Number(rawValue);
    if (!Number.isFinite(num)) {
      return { ok: false, error: `「${spec.label}」必須為有效數字。` };
    }
    const clamped = Math.max(spec.min, Math.min(spec.max, spec.integer ? Math.round(num) : Math.round(num * 10) / 10));
    return { ok: true, value: clamped, spec };
  }

  if (spec.type === 'enum') {
    const matched = spec.values.find((v) => String(v) === String(rawValue));
    if (matched === undefined) {
      return { ok: false, error: `「${spec.label}」僅接受：${spec.values.join(', ')}。` };
    }
    return { ok: true, value: matched, spec };
  }

  return { ok: false, error: `未知驗證型別：${key}` };
}

function createSettingsProposalStore(nowFn = () => Date.now()) {
  const proposals = new Map();

  function sweepExpired(now = nowFn()) {
    for (const [id, entry] of proposals.entries()) {
      if (now > entry.expiresAt) proposals.delete(id);
    }
  }

  function propose(currentSettings = {}, rawChanges = {}, now = nowFn()) {
    sweepExpired(now);
    if (!rawChanges || typeof rawChanges !== 'object' || Array.isArray(rawChanges)) {
      return { ok: false, error: 'changes 必須為鍵值物件（例如 { "waterDailyGoalMl": 2200 }）。' };
    }

    const keys = Object.keys(rawChanges);
    if (keys.length === 0) {
      return { ok: false, error: '未提供任何要變更的設定項目。' };
    }

    const validChanges = {};
    const diffs = [];
    const rejected = [];

    for (const key of keys) {
      const check = validateSettingEntry(key, rawChanges[key]);
      if (!check.ok) {
        rejected.push({ key, reason: check.error });
        continue;
      }
      const prevVal = currentSettings[key] !== undefined ? currentSettings[key] : DEFAULT_SETTINGS[key];
      if (prevVal === check.value) {
        continue; // 未變更，略過
      }
      validChanges[key] = check.value;
      diffs.push({
        key,
        label: check.spec.label,
        from: prevVal,
        to: check.value,
        fromText: formatSettingValue(prevVal),
        toText: formatSettingValue(check.value)
      });
    }

    if (diffs.length === 0) {
      return {
        ok: false,
        rejected,
        error: rejected.length > 0
          ? rejected.map((r) => r.reason).join('；')
          : '所選設定與目前值完全相同，無需變更。'
      };
    }

    const proposalId = `cfg_${crypto.randomBytes(4).toString('hex')}`;
    const record = {
      proposalId,
      changes: validChanges,
      diffs,
      rejected,
      createdAt: now,
      expiresAt: now + PROPOSAL_TTL_MS
    };
    proposals.set(proposalId, record);

    const summaryLines = diffs.map((d) => `- **${d.label}**（\`${d.key}\`）：\`${d.fromText}\` → \`${d.toText}\``);
    const rejectedNote = rejected.length > 0
      ? `\n\n已略過或拒絕項目：\n${rejected.map((r) => `- ${r.key}：${r.reason}`).join('\n')}`
      : '';

    return {
      ok: true,
      proposalId,
      changes: validChanges,
      diffs,
      rejected,
      previewText: [
        `📋 待確認的設定變更清單（編號：\`${proposalId}\`，5 分鐘內有效）：`,
        ...summaryLines,
        rejectedNote,
        '',
        '⚠️ 尚未套用任何變更！請先向主人列出以上變更清單並詢問是否同意；待主人明確同意後，再呼叫 `apply_settings_change` 套用。'
      ].filter(Boolean).join('\n')
    };
  }

  function apply(proposalId, { userConfirmed = false } = {}, now = nowFn()) {
    sweepExpired(now);
    if (!userConfirmed) {
      return { ok: false, error: '尚未獲得主人明確同意（userConfirmed 必須為 true），已拒絕套用設定變更。' };
    }
    const id = typeof proposalId === 'string' ? proposalId.trim() : '';
    const record = proposals.get(id);
    if (!record) {
      return { ok: false, error: `找不到或已過期的變更提案編號「${id || '(空)'}」，請重新呼叫 propose_settings_change 產生清單讓主人確認。` };
    }
    // 一次性使用，套用即作廢
    proposals.delete(id);
    return {
      ok: true,
      proposalId: id,
      changes: { ...record.changes },
      diffs: record.diffs
    };
  }

  return { propose, apply, listPendingCount: () => proposals.size };
}

function parseProposalPreview(previewText) {
  const raw = String(previewText || '');
  const idMatch = raw.match(/編號：`?(cfg_[a-f0-9]+)`?/i);
  if (!idMatch) return null;

  const proposalId = idMatch[1];
  const diffs = [];
  const lineRegex = /^-\s+\*\*(.+?)\*\*（`([^`]+)`）：`([^`]*)`\s*→\s*`([^`]*)`/gm;
  let match;
  while ((match = lineRegex.exec(raw)) !== null) {
    diffs.push({
      label: match[1].trim(),
      key: match[2].trim(),
      fromText: match[3],
      toText: match[4]
    });
  }

  return {
    proposalId,
    status: 'pending',
    diffs,
    createdAt: Date.now()
  };
}

module.exports = {
  EDITABLE_SETTING_SPECS,
  SENSITIVE_BLOCKED_KEYS,
  PROPOSAL_TTL_MS,
  formatSettingValue,
  validateSettingEntry,
  createSettingsProposalStore,
  parseProposalPreview
};
