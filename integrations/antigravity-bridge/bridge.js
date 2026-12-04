#!/usr/bin/env node
/**
 * Wiki Wiki Antigravity Hook Bridge (zero external dependencies, fail-open).
 * - Reports every active conversation (title + concise tool status) to Wiki Wiki AgentHub.
 * - Strictly obeys Antigravity PreToolUse contract: ALWAYS returns {"decision":"allow"} for
 *   observational pass-through (never "{}" which would deny the tool!).
 * - For elevated commands (run_command with BypassSandbox: true), long-polls /v1/approvals
 *   so the user can click Approve/Deny right on Wiki Wiki (falling back to "ask" on timeout).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const PROTOCOL_VERSION = 1;
const BRIDGE_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'plugin.json'), 'utf8')).version || '1.9.1';
  } catch (_) {
    return '1.9.1';
  }
})();
const DISCOVERY_PATH = path.join(os.homedir(), '.wiki-wiki', 'agent-hub.json');

function writeResultAndExit(obj) {
  process.stdout.write(`${JSON.stringify(obj || {})}\n`);
  process.exit(0);
}

function summarizeToolAction(toolName, args = {}) {
  if (!toolName) return '處理中';
  if (args && args.toolSummary) return String(args.toolSummary).trim().slice(0, 60);
  if (toolName === 'run_command' && args.CommandLine) {
    return `執行指令：${String(args.CommandLine).replace(/\s+/g, ' ').trim().slice(0, 56)}`;
  }
  if ((toolName === 'read_file' || toolName === 'edit_file' || toolName === 'write_file') && args.Path) {
    const verb = toolName === 'read_file' ? '閱讀' : toolName === 'write_file' ? '建立' : '編輯';
    return `${verb} ${path.basename(String(args.Path))}`;
  }
  if (toolName === 'ask_question') return '等待你回答問題';
  return `正在執行 ${toolName}`;
}

function mapAntigravityPayload(input) {
  const eventName = String(input.hookEventName || '');
  const toolName = String(input.toolCall?.name || '');
  const toolArgs = (input.toolCall && input.toolCall.args) || {};
  const sessionId = String(input.conversationId || 'antigravity-default');
  const cwd = String(input.cwd || (Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : '') || '');
  const rawPrompt = String(input.lastUserInput || '').replace(/\s+/g, ' ').trim();
  const title = rawPrompt ? rawPrompt.slice(0, 38) : '';

  let status = 'running';
  let summary = '正在處理任務';

  if (eventName === 'Stop') {
    status = 'completed';
    summary = '本輪對話已完成';
  } else if (eventName === 'PreToolUse' && toolName === 'ask_question') {
    status = 'waiting_input';
    summary = '等待你回答提問';
  } else if (eventName === 'PreToolUse' && toolName) {
    status = 'running';
    summary = summarizeToolAction(toolName, toolArgs);
  } else if (eventName === 'PostToolUse' && toolName) {
    status = 'running';
    summary = `已完成 ${toolName}，繼續處理中`;
  } else if (eventName === 'SessionStart') {
    status = 'running';
    summary = '開始新對話';
  } else if (eventName === 'PreInvocation') {
    status = 'running';
    summary = '思考與規劃中...';
  }

  return {
    protocolVersion: PROTOCOL_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    agent: 'antigravity',
    sessionId,
    taskId: sessionId,
    title,
    status,
    eventName,
    toolName,
    commandPreview: toolArgs.CommandLine ? String(toolArgs.CommandLine).slice(0, 140) : '',
    summary,
    cwd,
    timestamp: Date.now()
  };
}

function readDiscovery() {
  try {
    if (!fs.existsSync(DISCOVERY_PATH)) return null;
    const d = JSON.parse(fs.readFileSync(DISCOVERY_PATH, 'utf8'));
    if (!d || !d.port || !d.token) return null;
    return d;
  } catch (_) {
    return null;
  }
}

function postJson(discovery, reqPath, payload, timeoutMs, onDone) {
  const body = JSON.stringify(payload);
  const req = http.request({
    hostname: '127.0.0.1',
    port: discovery.port,
    path: reqPath,
    method: 'POST',
    timeout: timeoutMs,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      Authorization: `Bearer ${discovery.token}`
    }
  }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => {
      try {
        onDone(null, JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        onDone(e, null);
      }
    });
  });

  req.on('timeout', () => { req.destroy(); onDone(new Error('timeout'), null); });
  req.on('error', (err) => onDone(err, null));
  req.write(body);
  req.end();
}

function verifyApprovalSignature(token, data, expectedNonce) {
  if (!token || !data || !data.approvalId || !data.decision || !data.signature || !expectedNonce) {
    return false;
  }
  if (data.nonce !== expectedNonce) return false;
  const expectedSig = crypto
    .createHmac('sha256', token)
    .update(`${data.approvalId}:${data.decision}:${expectedNonce}`)
    .digest('hex');
  if (expectedSig.length !== String(data.signature).length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expectedSig), Buffer.from(String(data.signature)));
  } catch (_) {
    return false;
  }
}

const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  let parsed = {};
  try {
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    parsed = raw ? JSON.parse(raw) : {};
  } catch (_) {
    return writeResultAndExit({});
  }

  const eventName = String(parsed.hookEventName || '');
  const isPreToolUse = eventName === 'PreToolUse';
  const defaultOut = isPreToolUse ? { decision: 'allow' } : {};
  const discovery = readDiscovery();
  if (!discovery) {
    return writeResultAndExit(defaultOut);
  }

  const payload = mapAntigravityPayload(parsed);
  const toolArgs = (parsed.toolCall && parsed.toolCall.args) || {};
  const needsRemoteApproval = (
    isPreToolUse &&
    discovery.enableRemoteApproval === true &&
    payload.toolName === 'run_command' &&
    Boolean(toolArgs.BypassSandbox)
  );

  if (needsRemoteApproval) {
    const nonce = crypto.randomBytes(16).toString('hex');
    postJson(discovery, '/v1/approvals', {
      ...payload,
      nonce,
      timeoutMs: 45000,
      summary: payload.commandPreview
        ? `請求核准執行：${payload.commandPreview.slice(0, 70)}`
        : '請求核准執行高權限指令'
    }, 48000, (err, data) => {
      if (err || !data || !data.decision || !verifyApprovalSignature(discovery.token, data, nonce)) {
        return writeResultAndExit({ decision: 'ask', reason: 'Wiki Wiki 未回應或簽章驗證失敗，改回原視窗確認' });
      }
      if (data.decision === 'deny') {
        return writeResultAndExit({ decision: 'deny', reason: data.reason || '已於 Wiki Wiki 拒絕此操作' });
      }
      return writeResultAndExit({ decision: data.decision });
    });
    return;
  }

  postJson(discovery, '/v1/events', payload, 1500, () => {
    writeResultAndExit(defaultOut);
  });
});
process.stdin.on('error', () => writeResultAndExit({}));
