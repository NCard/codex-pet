#!/usr/bin/env node
/**
 * Wiki Wiki OpenAI Codex Hook Bridge (zero external dependencies, fail-open).
 * Reads Codex snake_case hook JSON from stdin and forwards normalized status
 * to Wiki Wiki AgentHub on 127.0.0.1. Always exits 0 without blocking Codex.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const PROTOCOL_VERSION = 1;
const BRIDGE_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest.json'), 'utf8')).version || '1.9.1';
  } catch (_) {
    return '1.9.1';
  }
})();
const DISCOVERY_PATH = path.join(os.homedir(), '.wiki-wiki', 'agent-hub.json');

function finish() {
  process.exit(0);
}

function mapCodexPayload(input) {
  const eventName = String(input.hook_event_name || input.event || '');
  const toolName = String(input.tool_name || input.tool?.name || '');
  const sessionId = String(input.session_id || input.thread_id || 'codex-default');
  const cwd = String(input.cwd || '');

  let status = 'running';
  let summary = '正在處理任務';

  if (eventName === 'PermissionRequest') {
    status = 'waiting_input';
    summary = toolName ? `等待你核准 ${toolName}` : '等待你核准操作';
  } else if (eventName === 'Stop') {
    status = 'completed';
    const msg = String(input.last_assistant_message || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    summary = msg ? `已完成：${msg}` : '本輪任務已完成';
  } else if (eventName === 'SessionEnd') {
    status = 'ended';
    summary = '會話已結束';
  } else if (eventName === 'PreToolUse' && toolName) {
    status = 'running';
    summary = `正在執行 ${toolName}`;
  } else if (eventName === 'PostToolUse' && toolName) {
    status = 'running';
    summary = `已完成 ${toolName}，繼續處理中`;
  } else if (eventName === 'UserPromptSubmit') {
    status = 'running';
    summary = '收到新指令，開始處理';
  } else if (eventName === 'SessionStart') {
    status = 'running';
    summary = 'Codex 會話已啟動';
  }

  return {
    protocolVersion: PROTOCOL_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    agent: 'codex',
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
    sendToHub(mapCodexPayload(parsed));
  } catch (_) {
    finish();
  }
});
process.stdin.on('error', finish);
