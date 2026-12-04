const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { AgentHub } = require('../src/main/agent_hub');
const {
  PROTOCOL_VERSION,
  AGENT_STATUS,
  buildSetupSnippets
} = require('../src/utils/agent_hub_protocol');

function postJson(port, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8'))
        });
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

describe('AgentHub Local Event Bus & Multi-Agent State Tests', () => {
  let activeHub = null;
  let tmpDiscovery = null;

  afterEach(async () => {
    if (activeHub) {
      await activeHub.stop();
      activeHub = null;
    }
    if (tmpDiscovery && fs.existsSync(tmpDiscovery)) {
      fs.unlinkSync(tmpDiscovery);
    }
    tmpDiscovery = null;
  });

  it('starts on 127.0.0.1, writes discovery file, enforces Bearer token, and cleans up on stop', async () => {
    tmpDiscovery = path.join(os.tmpdir(), `wiki-hub-test-${Date.now()}.json`);
    activeHub = new AgentHub({ appVersion: '1.9.1', discoveryPath: tmpDiscovery });
    const { port, token } = await activeHub.start();

    assert.ok(port > 0);
    assert.equal(token.length, 64);
    assert.equal(fs.existsSync(tmpDiscovery), true);
    const disc = JSON.parse(fs.readFileSync(tmpDiscovery, 'utf8'));
    assert.equal(disc.port, port);
    assert.equal(disc.token, token);
    assert.equal(disc.protocolVersion, PROTOCOL_VERSION);

    // Reject missing or wrong token
    const unauth = await postJson(port, '/v1/events', { agent: 'codex', status: 'running' }, 'wrong-token');
    assert.equal(unauth.statusCode, 401);

    // Accept valid event
    const okRes = await postJson(port, '/v1/events', {
      protocolVersion: PROTOCOL_VERSION,
      bridgeVersion: '1.9.1',
      agent: 'codex',
      sessionId: 's1',
      status: 'running',
      summary: 'Running tests',
      cwd: 'D:\\Users\\demo\\codex pet'
    }, token);
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.ok, true);

    const snap = activeHub.getSnapshot();
    assert.equal(snap.tasks.length, 1);
    assert.equal(snap.tasks[0].projectName, 'codex pet');

    // Cleanup discovery file on stop
    await activeHub.stop();
    activeHub = null;
    assert.equal(fs.existsSync(tmpDiscovery), false);
  });

  it('tracks concurrent Antigravity and Codex tasks, sorts waiting_input first, and deduplicates waiting alerts', () => {
    const waitingAlerts = [];
    activeHub = new AgentHub({
      appVersion: '1.9.1',
      discoveryPath: null,
      onStateChange: (_snap, meta) => {
        if (meta && meta.newlyWaiting) waitingAlerts.push(meta.event.key);
      }
    });

    activeHub.ingestEvent({ agent: 'antigravity', sessionId: 'a1', status: 'running', summary: 'Running tests' }, 1000);
    activeHub.ingestEvent({ agent: 'codex', sessionId: 'c1', status: 'waiting_input', summary: 'Needs approval' }, 1100);
    // Repeated waiting_input for same task should NOT fire a duplicate alert
    activeHub.ingestEvent({ agent: 'codex', sessionId: 'c1', status: 'waiting_input', summary: 'Still waiting' }, 1200);

    const snap = activeHub.getSnapshot();
    assert.equal(snap.tasks.length, 2);
    assert.equal(snap.tasks[0].agent, 'codex');
    assert.equal(snap.tasks[0].status, AGENT_STATUS.WAITING_INPUT);
    assert.equal(snap.tasks[1].agent, 'antigravity');
    assert.deepEqual(waitingAlerts, ['codex:c1']);

    // SessionEnd removes task immediately
    activeHub.ingestEvent({ agent: 'codex', sessionId: 'c1', status: 'ended' }, 1300);
    assert.equal(activeHub.getSnapshot().tasks.length, 1);
  });

  it('marks stale tasks and auto-clears expired completed tasks on TTL sweep', () => {
    activeHub = new AgentHub({
      appVersion: '1.9.1',
      discoveryPath: null,
      ttlConfig: { runningToStaleMs: 5000, completedAutoClearMs: 2000, staleAutoClearMs: 10000 }
    });

    activeHub.ingestEvent({ agent: 'antigravity', sessionId: 'r1', status: 'running' }, 1000);
    activeHub.ingestEvent({ agent: 'codex', sessionId: 'd1', status: 'completed' }, 1000);

    activeHub.sweepTtl(3500);
    assert.equal(activeHub.getSnapshot().tasks.length, 1);
    assert.equal(activeHub.getSnapshot().tasks[0].status, AGENT_STATUS.RUNNING);

    activeHub.sweepTtl(7000);
    assert.equal(activeHub.getSnapshot().tasks[0].status, AGENT_STATUS.STALE);

    activeHub.sweepTtl(20000);
    assert.equal(activeHub.getSnapshot().tasks.length, 0);
  });

  it('detects protocol version mismatch gracefully and generates ready-to-copy setup snippets', () => {
    activeHub = new AgentHub({ appVersion: '1.9.1', discoveryPath: null });
    activeHub.ingestEvent({
      protocolVersion: 99,
      bridgeVersion: '9.0.0',
      agent: 'codex',
      sessionId: 'c-old',
      status: 'running'
    });
    const snap = activeHub.getSnapshot();
    assert.equal(snap.hasProtocolMismatch, true);
    assert.equal(snap.tasks.length, 1);

    const snippets = buildSetupSnippets({ appVersion: '1.9.1' });
    assert.equal(snippets.protocolVersion, PROTOCOL_VERSION);
    assert.ok(snippets.codex.hooksJsonSnippet.includes('PermissionRequest'));
    assert.ok(snippets.codex.hooksJsonSnippet.includes('bridge.js'));
  });

  it('supports long-poll POST /v1/approvals and resolves allow/deny from Wiki Wiki UI', async () => {
    tmpDiscovery = path.join(os.tmpdir(), `wiki-hub-apr-${Date.now()}.json`);
    activeHub = new AgentHub({ appVersion: '1.9.1', discoveryPath: tmpDiscovery });
    const { port, token } = await activeHub.start();

    const approvalPromise = postJson(port, '/v1/approvals', {
      protocolVersion: PROTOCOL_VERSION,
      bridgeVersion: '1.9.1',
      agent: 'codex',
      sessionId: 'c-apr',
      title: '部署測試',
      toolName: 'Bash',
      commandPreview: 'git push',
      timeoutMs: 10000
    }, token);

    // Wait briefly for HTTP request to register pendingApproval
    await new Promise((r) => setTimeout(r, 40));
    const snap = activeHub.getSnapshot();
    assert.equal(snap.tasks.length, 1);
    assert.equal(snap.tasks[0].title, '部署測試');
    assert.ok(snap.tasks[0].pendingApproval);
    const approvalId = snap.tasks[0].pendingApproval.approvalId;

    // Resolve via Wiki Wiki click -> Allow
    assert.equal(activeHub.resolveApproval(approvalId, 'allow'), true);
    const httpRes = await approvalPromise;
    assert.equal(httpRes.statusCode, 200);
    assert.equal(httpRes.body.decision, 'allow');
    assert.equal(activeHub.getSnapshot().tasks[0].pendingApproval, null);
    assert.equal(activeHub.getSnapshot().tasks[0].status, AGENT_STATUS.RUNNING);
  });

  it('Antigravity bridge PreToolUse always outputs {"decision":"allow"} for normal tools (never blocks)', () => {
    const { execFileSync } = require('child_process');
    const bridgePath = path.resolve(__dirname, '../integrations/antigravity-bridge/bridge.js');
    const stdout = execFileSync(process.execPath, [bridgePath], {
      input: JSON.stringify({
        hookEventName: 'PreToolUse',
        conversationId: 'conv-test',
        lastUserInput: '檢查程式碼',
        toolCall: { name: 'read_file', args: { Path: 'src/main/main.js' } }
      }),
      encoding: 'utf8',
      timeout: 5000
    });
    const parsed = JSON.parse(stdout.trim());
    assert.equal(parsed.decision, 'allow');
  });
});
