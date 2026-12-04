/**
 * Wiki Wiki 多 Agent 狀態監控協議單一真相來源 (agent_hub_protocol.js)
 * 定義統一事件 Schema、版本配對常數、狀態優先級、TTL 逾時規則與內建安裝範本生成器。
 */

const os = require('os');
const path = require('path');

const PROTOCOL_VERSION = 1;
const MAX_EVENT_BODY_BYTES = 16 * 1024;

const AGENT_HUB_DIR = path.join(os.homedir(), '.wiki-wiki');
const DISCOVERY_FILE_PATH = path.join(AGENT_HUB_DIR, 'agent-hub.json');

const AGENT_STATUS = Object.freeze({
  WAITING_INPUT: 'waiting_input',
  ERROR: 'error',
  RUNNING: 'running',
  COMPLETED: 'completed',
  STALE: 'stale',
  ENDED: 'ended'
});

const VALID_STATUSES = new Set(Object.values(AGENT_STATUS));

const STATUS_PRIORITY = Object.freeze({
  [AGENT_STATUS.WAITING_INPUT]: 1,
  [AGENT_STATUS.ERROR]: 2,
  [AGENT_STATUS.RUNNING]: 3,
  [AGENT_STATUS.COMPLETED]: 4,
  [AGENT_STATUS.STALE]: 5
});

const STATUS_LABELS = Object.freeze({
  [AGENT_STATUS.WAITING_INPUT]: '等待確認',
  [AGENT_STATUS.ERROR]: '發生錯誤',
  [AGENT_STATUS.RUNNING]: '運作中',
  [AGENT_STATUS.COMPLETED]: '已完成',
  [AGENT_STATUS.STALE]: '可能已中斷'
});

const AGENT_META = Object.freeze({
  antigravity: { id: 'antigravity', label: 'Antigravity', icon: '⚡' },
  codex: { id: 'codex', label: 'Codex', icon: '🧠' },
  'claude-code': { id: 'claude-code', label: 'Claude Code', icon: '🟠' },
  internal: { id: 'internal', label: 'Wiki Wiki CLI', icon: '🥝' },
  custom: { id: 'custom', label: 'Agent', icon: '🤖' }
});

const TTL_CONFIG = Object.freeze({
  runningToStaleMs: 8 * 60 * 1000,
  completedAutoClearMs: 30 * 60 * 1000,
  staleAutoClearMs: 15 * 60 * 1000
});

function getAgentMeta(agentId) {
  const key = String(agentId || 'custom').trim().toLowerCase();
  return AGENT_META[key] || { id: key || 'custom', label: agentId || 'Agent', icon: '🤖' };
}

function clampString(val, maxLen = 180) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function deriveProjectName(cwd, explicitName) {
  const cleanExplicit = clampString(explicitName, 80);
  if (cleanExplicit) return cleanExplicit;
  const cleanCwd = clampString(cwd, 300);
  if (!cleanCwd) return '';
  const base = path.basename(cleanCwd.replace(/[\\/]+$/, ''));
  return clampString(base, 80);
}

function normalizeEvent(raw = {}, now = Date.now()) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Event payload must be a JSON object' };
  }

  const agent = clampString(raw.agent || 'custom', 40).toLowerCase() || 'custom';
  const sessionId = clampString(raw.sessionId || raw.taskId || 'default', 120) || 'default';
  const taskId = clampString(raw.taskId || sessionId, 120) || sessionId;
  const rawStatus = clampString(raw.status || AGENT_STATUS.RUNNING, 32).toLowerCase();
  const status = VALID_STATUSES.has(rawStatus) ? rawStatus : AGENT_STATUS.RUNNING;

  const incomingProtocol = Number(raw.protocolVersion);
  const protocolVersion = Number.isFinite(incomingProtocol) && incomingProtocol > 0 ? incomingProtocol : PROTOCOL_VERSION;
  const protocolCompatible = protocolVersion === PROTOCOL_VERSION;
  const bridgeVersion = clampString(raw.bridgeVersion || '', 40);

  const cwd = clampString(raw.cwd || '', 300);
  const projectName = deriveProjectName(cwd, raw.projectName);
  const title = clampString(raw.title || '', 80);
  const toolName = clampString(raw.toolName || '', 60);
  const eventName = clampString(raw.eventName || '', 60);
  const summary = clampString(
    raw.summary || (toolName ? `正在執行 ${toolName}` : STATUS_LABELS[status] || '處理中'),
    200
  );
  const ts = Number(raw.timestamp);
  const timestamp = Number.isFinite(ts) && ts > 0 ? ts : now;

  return {
    valid: true,
    protocolCompatible,
    event: {
      key: `${agent}:${taskId}`,
      protocolVersion,
      bridgeVersion,
      agent,
      sessionId,
      taskId,
      title,
      status,
      eventName,
      toolName,
      summary,
      cwd,
      projectName,
      timestamp
    }
  };
}

function sortTasks(tasks = []) {
  return [...tasks].sort((a, b) => {
    const pa = STATUS_PRIORITY[a.status] ?? 99;
    const pb = STATUS_PRIORITY[b.status] ?? 99;
    if (pa !== pb) return pa - pb;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

function toForwardSlashes(p) {
  return String(p || '').replace(/\\/g, '/');
}

/**
 * 產生給使用者複製貼上的 Antigravity / Codex 橋接設定範本（含實際本機路徑）
 */
function buildSetupSnippets({ integrationsDir, appVersion = '1.0.0' } = {}) {
  const baseDir = integrationsDir || path.resolve(__dirname, '../../integrations');
  const agyDir = path.join(baseDir, 'antigravity-bridge');
  const codexDir = path.join(baseDir, 'codex-bridge');
  const codexBridgePath = toForwardSlashes(path.join(codexDir, 'bridge.js'));
  const codexInstallPath = toForwardSlashes(path.join(codexDir, 'install.js'));
  const agyPluginTarget = toForwardSlashes(path.join(os.homedir(), '.gemini', 'config', 'plugins', 'wiki-wiki-bridge'));
  const codexHooksTarget = toForwardSlashes(path.join(os.homedir(), '.codex', 'hooks.json'));

  const codexCommand = `node "${codexBridgePath}"`;
  const codexHooksConfig = {
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: codexCommand, timeout: 5 }] }],
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: codexCommand, timeout: 5 }] }],
      PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: codexCommand, timeout: 5 }] }],
      PostToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: codexCommand, timeout: 5 }] }],
      PermissionRequest: [{ hooks: [{ type: 'command', command: codexCommand, timeout: 60 }] }],
      Stop: [{ hooks: [{ type: 'command', command: codexCommand, timeout: 5 }] }],
      SessionEnd: [{ hooks: [{ type: 'command', command: codexCommand, timeout: 3 }] }]
    }
  };

  return {
    appVersion,
    protocolVersion: PROTOCOL_VERSION,
    discoveryPath: toForwardSlashes(DISCOVERY_FILE_PATH),
    antigravity: {
      sourceDir: agyDir,
      targetDir: agyPluginTarget,
      standardCommand: `agy plugin install "${agyDir}"`,
      copyCommandWin: `xcopy /E /I /Y "${agyDir}" "${path.join(os.homedir(), '.gemini', 'config', 'plugins', 'wiki-wiki-bridge')}"`
    },
    codex: {
      sourceDir: codexDir,
      bridgeScriptPath: codexBridgePath,
      targetHooksFile: codexHooksTarget,
      standardInstallCommand: `node "${codexInstallPath}"`,
      standardUninstallCommand: `node "${codexInstallPath}" --uninstall`,
      hooksJsonSnippet: JSON.stringify(codexHooksConfig, null, 2)
    }
  };
}

module.exports = {
  PROTOCOL_VERSION,
  MAX_EVENT_BODY_BYTES,
  AGENT_HUB_DIR,
  DISCOVERY_FILE_PATH,
  AGENT_STATUS,
  STATUS_PRIORITY,
  STATUS_LABELS,
  AGENT_META,
  TTL_CONFIG,
  getAgentMeta,
  normalizeEvent,
  sortTasks,
  buildSetupSnippets
};
