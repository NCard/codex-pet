#!/usr/bin/env node
/**
 * Wiki Wiki Antigravity Hook Bridge (zero external dependencies, fail-open).
 * Reads Antigravity camelCase hook JSON from stdin and forwards normalized status
 * to Wiki Wiki AgentHub on 127.0.0.1. Always outputs "{}" and exits 0.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const PROTOCOL_VERSION = 1;
const BRIDGE_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'plugin.json'), 'utf8')).version || '1.9.1';
  } catch (_) {
    return '1.9.1';
  }
})();
const DISCOVERY_PATH = path.join(os.homedir(), '.wiki-wiki', 'agent-hub.json');

function finish() {
  process.stdout.write('{}\n');
  process.exit(0);
}

function mapAntigravityPayload(input) {
  const eventName = String(input.hookEventName || '');
  const toolName = String(input.toolCall?.name || '');
  const sessionId = String(input.conversationId || 'antigravity-default');
  const cwd = String(input.cwd || (Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : '') || '');

  let status = 'running';
  let summary = '正在處理任務';

  if (eventName === 'Stop') {
    status = 'completed';
    summary = '本輪任務已完成';
  } else if (eventName === 'PreToolUse' && toolName === 'ask_question') {
    status = 'waiting_input';
    summary = '正在等待你回答問題';
  } else if (eventName === 'PreToolUse' && toolName) {
    status = 'running';
    summary = `正在執行 ${toolName}`;
  } else if (eventName === 'PostToolUse' && toolName) {
    status = 'running';
    summary = `已完成 ${toolName}，繼續處理中`;
  } else if (eventName === 'SessionStart') {
    status = 'running';
    summary = '開始新對話工作';
  } else if (eventName === 'PreInvocation') {
    status = 'running';
    const promptPreview = String(input.lastUserInput || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    summary = promptPreview ? `思考中：${promptPreview}` : '思考回應中';
  }

  return {
    protocolVersion: PROTOCOL_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    agent: 'antigravity',
    sessionId,
    taskId: sessionId,
    status,
    eventName,
    toolName,
    summary,
    cwd,
    timestamp: Date.now()
  };
}

function sendToHub(payload) {
  let discovery;
  try {
    if (!fs.existsSync(DISCOVERY_PATH)) return finish();
    discovery = JSON.parse(fs.readFileSync(DISCOVERY_PATH, 'utf8'));
  } catch (_) {
    return finish();
  }
  if (!discovery || !discovery.port || !discovery.token) return finish();

  const body = JSON.stringify(payload);
  const req = http.request({
    hostname: '127.0.0.1',
    port: discovery.port,
    path: '/v1/events',
    method: 'POST',
    timeout: 1500,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      Authorization: `Bearer ${discovery.token}`
    }
  }, (res) => {
    res.resume();
    res.on('end', finish);
  });

  req.on('timeout', () => { req.destroy(); finish(); });
  req.on('error', finish);
  req.write(body);
  req.end();
}

const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  try {
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    const parsed = raw ? JSON.parse(raw) : {};
    sendToHub(mapAntigravityPayload(parsed));
  } catch (_) {
    finish();
  }
});
process.stdin.on('error', finish);
