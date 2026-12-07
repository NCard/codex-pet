#!/usr/bin/env node
/**
 * Wiki Wiki OpenAI Codex Hook Bridge (zero external dependencies, fail-open).
 * - Reports every active Codex session (title + concise status) to Wiki Wiki AgentHub.
 * - On PermissionRequest, long-polls /v1/approvals so the user can click Approve/Deny
 *   directly from Wiki Wiki (exit 0 = allow/fallback, exit 2 = deny with stderr reason).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const PROTOCOL_VERSION = 1;
const BRIDGE_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest.json'), 'utf8')).version || '1.9.1';
  } catch (_) {
    return '1.9.1';
  }
})();
const DISCOVERY_PATH = path.join(os.homedir(), '.wiki-wiki', 'agent-hub.json');

const READ_ONLY_INTERNAL_TOOLS = new Set([
  'list_tools',
  'list_resources',
  'list_prompts',
  'tool_search',
  'search_tools',
  'get_tool_schema'
]);

function mapCodexPayload(input) {
  const eventName = String(input.hook_event_name || input.event || '');
  const toolName = String(input.tool_name || input.tool?.name || '');
  const normalizedTool = toolName.toLowerCase();
  const sessionId = String(input.session_id || input.thread_id || 'codex-default');
  const cwd = String(input.cwd || '');
  const rawPrompt = String(input.prompt || input.user_prompt || '').replace(/\s+/g, ' ').trim();
  const title = rawPrompt ? rawPrompt.slice(0, 38) : '';
  const commandPreview = String(
    input.command || input.tool_input?.command || input.tool_input?.cmd || ''
  ).replace(/\s+/g, ' ').trim().slice(0, 140);

  let status = 'running';
  let summary = '正在處理任務';
  let deferWaitingMs = 0;

  if (eventName === 'PermissionRequest') {
    if (READ_ONLY_INTERNAL_TOOLS.has(normalizedTool)) {
      status = 'running';
      summary = `正在檢視可用工具（${toolName}）`;
    } else {
      status = 'waiting_input';
      deferWaitingMs = 2500;
      summary = commandPreview
        ? `等待核准：${commandPreview.slice(0, 65)}`
        : (toolName ? `等待你核准 ${toolName}` : '等待你核准操作');
    }
  } else if (eventName === 'PreToolUse' && toolName === 'request_permissions') {
    status = 'waiting_input';
    summary = '請至 Codex 視窗確認權限請求';
  } else if (eventName === 'Stop') {
    status = 'completed';
    const msg = String(input.last_assistant_message || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    summary = msg ? `已完成：${msg}` : '本輪對話已完成';
  } else if (eventName === 'SessionEnd') {
    status = 'ended';
    summary = '會話已結束';
  } else if (eventName === 'PreToolUse' && toolName) {
    status = 'running';
    summary = commandPreview ? `執行 ${toolName}：${commandPreview.slice(0, 50)}` : `正在執行 ${toolName}`;
  } else if (eventName === 'PostToolUse' && toolName) {
    status = 'running';
    summary = `已完成 ${toolName}，繼續處理中`;
  } else if (eventName === 'UserPromptSubmit') {
    status = 'running';
    summary = '收到新指令，思考中...';
  } else if (eventName === 'SessionStart') {
    status = 'running';
    summary = 'Codex 對話已啟動';
  }

  return {
    protocolVersion: PROTOCOL_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    agent: 'codex',
    sessionId,
    taskId: sessionId,
    title,
    status,
    eventName,
    toolName,
    commandPreview,
    summary,
    cwd,
    ...(deferWaitingMs > 0 ? { deferWaitingMs } : {}),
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
    process.exit(0);
  }

  const discovery = readDiscovery();
  if (!discovery) process.exit(0);

  const payload = mapCodexPayload(parsed);
  if (payload.eventName === 'PermissionRequest' && discovery.enableRemoteApproval === true) {
    const nonce = crypto.randomBytes(16).toString('hex');
    postJson(discovery, '/v1/approvals', { ...payload, nonce, timeoutMs: 45000 }, 48000, (err, data) => {
      if (!err && data && verifyApprovalSignature(discovery.token, data, nonce)) {
        if (data.decision === 'allow') {
          process.stdout.write(`${JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PermissionRequest',
              decision: { behavior: 'allow' }
            }
          })}\n`);
          process.exit(0);
          return;
        }
        if (data.decision === 'deny') {
          process.stdout.write(`${JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PermissionRequest',
              decision: {
                behavior: 'deny',
                message: String(data.reason || 'Denied by user via Wiki Wiki')
              }
            }
          })}\n`);
          process.exit(0);
          return;
        }
      }
      // 逾時、簽章無效或回傳 ask：空輸出並 exit 0，安全退回 Codex 原生核准流程
      process.exit(0);
    });
    return;
  }

  postJson(discovery, '/v1/events', payload, 1500, () => {
    process.exit(0);
  });
});
process.stdin.on('error', () => process.exit(0));
