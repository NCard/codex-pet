/**
 * Wiki Wiki 多 Agent 本機事件匯流排 (agent_hub.js)
 * 僅綁定 127.0.0.1 動態埠 + 隨機 Bearer Token 驗證，
 * 接收來自 Antigravity、Codex 與內建 CLI 委派的任務狀態事件，
 * 維護排序後的任務表、版本配對診斷與防殭屍 TTL 清理。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  PROTOCOL_VERSION,
  MAX_EVENT_BODY_BYTES,
  DISCOVERY_FILE_PATH,
  AGENT_STATUS,
  TTL_CONFIG,
  getAgentMeta,
  normalizeEvent,
  sortTasks
} = require('../utils/agent_hub_protocol');

const MAX_PENDING_APPROVALS = 5;
const RATE_LIMIT_WINDOW_MS = 10000;
const RATE_LIMIT_MAX_REQUESTS = 60;

class AgentHub {
  constructor(options = {}) {
    this.appVersion = options.appVersion || '1.0.0';
    this.discoveryPath = options.discoveryPath || DISCOVERY_FILE_PATH;
    this.enableRemoteApproval = Boolean(options.enableRemoteApproval);
    this.ttlConfig = { ...TTL_CONFIG, ...(options.ttlConfig || {}) };
    this.onStateChange = typeof options.onStateChange === 'function' ? options.onStateChange : null;

    this.server = null;
    this.port = 0;
    this.token = '';
    this.isRunning = false;

    this.tasks = new Map();
    this.bridges = new Map(); // agent -> { agent, bridgeVersion, protocolVersion, compatible, lastSeenAt }
    this.pendingApprovals = new Map(); // approvalId -> { approvalId, taskKey, nonce, resolve, timer, expiresAt }
    this.deferredWaitingTimers = new Map(); // taskKey -> Timeout（Guardian Review 自動審核防抖）
    this.recentRequestTimestamps = [];
    this.demoTimers = [];
  }

  setRemoteApprovalEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.enableRemoteApproval === next) return;
    this.enableRemoteApproval = next;
    if (!next) {
      for (const [approvalId] of this.pendingApprovals.entries()) {
        this.resolveApproval(approvalId, 'ask', '已於設定關閉遠端核准，退回原視窗確認');
      }
    }
    if (this.isRunning) {
      this._writeDiscoveryFile();
    }
    this._emitChange({ reason: 'approval-toggle', newlyWaiting: false });
  }

  _signApproval(approvalId, decision, nonce) {
    if (!this.token || !nonce) return '';
    return crypto
      .createHmac('sha256', this.token)
      .update(`${approvalId}:${decision}:${nonce}`)
      .digest('hex');
  }

  _checkRateLimit(now = Date.now()) {
    const cutoff = now - RATE_LIMIT_WINDOW_MS;
    while (this.recentRequestTimestamps.length > 0 && this.recentRequestTimestamps[0] < cutoff) {
      this.recentRequestTimestamps.shift();
    }
    if (this.recentRequestTimestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
      return false;
    }
    this.recentRequestTimestamps.push(now);
    return true;
  }

  _writeDiscoveryFile() {
    if (!this.discoveryPath) return;
    try {
      const dir = path.dirname(this.discoveryPath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        port: this.port,
        token: this.token,
        pid: process.pid,
        protocolVersion: PROTOCOL_VERSION,
        appVersion: this.appVersion,
        enableRemoteApproval: this.enableRemoteApproval,
        updatedAt: Date.now()
      };
      const tmpPath = `${this.discoveryPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, this.discoveryPath);
    } catch (e) {
      console.error('[AgentHub] Failed to write discovery file:', e.message);
    }
  }

  _removeDiscoveryFile() {
    if (!this.discoveryPath) return;
    try {
      if (!fs.existsSync(this.discoveryPath)) return;
      const existing = JSON.parse(fs.readFileSync(this.discoveryPath, 'utf8'));
      if (existing && existing.pid === process.pid) {
        fs.unlinkSync(this.discoveryPath);
      }
    } catch (_) {
      // 忽略清理失敗
    }
  }

  _isAuthorized(req) {
    const authHeader = String(req.headers.authorization || '');
    const expected = `Bearer ${this.token}`;
    if (authHeader.length !== expected.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(authHeader), Buffer.from(expected));
    } catch (_) {
      return false;
    }
  }

  _handleHttpRequest(req, res) {
    const sendJson = (statusCode, body) => {
      if (res.writableEnded) return;
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };

    // 防禦瀏覽器跨站請求與 DNS Rebinding
    if (req.headers.origin) {
      return sendJson(403, { ok: false, error: 'Browser origin rejected' });
    }
    const expectedHost = `127.0.0.1:${this.port}`;
    if (req.headers.host && req.headers.host !== expectedHost) {
      return sendJson(403, { ok: false, error: 'Invalid Host header' });
    }

    if (!this._isAuthorized(req)) {
      return sendJson(401, { ok: false, error: 'Unauthorized' });
    }

    if (!this._checkRateLimit()) {
      return sendJson(429, { ok: false, error: 'Too many requests' });
    }

    const reqUrl = String(req.url || '').split('?')[0];
    if (req.method === 'GET' && reqUrl === '/v1/health') {
      return sendJson(200, {
        ok: true,
        protocolVersion: PROTOCOL_VERSION,
        appVersion: this.appVersion,
        activeTasks: this.tasks.size
      });
    }

    if (req.method === 'POST' && (reqUrl === '/v1/events' || reqUrl === '/v1/approvals')) {
      let receivedBytes = 0;
      const chunks = [];
      let aborted = false;

      req.on('data', (chunk) => {
        if (aborted) return;
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_EVENT_BODY_BYTES) {
          aborted = true;
          sendJson(413, { ok: false, error: 'Payload too large' });
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (aborted) return;
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          const parsed = JSON.parse(text || '{}');

          if (reqUrl === '/v1/approvals') {
            if (!this.enableRemoteApproval) {
              return sendJson(403, {
                ok: false,
                decision: 'ask',
                error: 'Remote approval is disabled in settings'
              });
            }
            if (this.pendingApprovals.size >= MAX_PENDING_APPROVALS) {
              return sendJson(429, {
                ok: false,
                decision: 'ask',
                error: 'Too many concurrent approval requests'
              });
            }
            const approvalId = this.requestApproval(parsed, (decisionPayload) => {
              sendJson(200, {
                ok: true,
                protocolVersion: PROTOCOL_VERSION,
                appVersion: this.appVersion,
                ...decisionPayload
              });
            });
            // 若外部 Hook 已因使用者於原視窗手動核准或取消而中斷連線，立即撤銷待核准卡片
            if (approvalId) {
              res.on('close', () => {
                if (!res.writableEnded && this.pendingApprovals.has(approvalId)) {
                  this.cancelPendingApproval(approvalId, '原視窗已處理完畢');
                }
              });
            }
            return;
          }

          const result = this.ingestEvent(parsed);
          if (!result.ok) {
            return sendJson(400, { ok: false, error: result.error });
          }
          return sendJson(200, {
            ok: true,
            protocolVersion: PROTOCOL_VERSION,
            appVersion: this.appVersion,
            protocolCompatible: result.protocolCompatible
          });
        } catch (err) {
          return sendJson(400, { ok: false, error: `Invalid JSON: ${err.message}` });
        }
      });
      return;
    }

    return sendJson(404, { ok: false, error: 'Not Found' });
  }

  start({ host = '127.0.0.1', port = 0, writeDiscovery = true } = {}) {
    if (this.isRunning && this.server) {
      return Promise.resolve({ port: this.port, token: this.token });
    }

    this.token = crypto.randomBytes(32).toString('hex');
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this._handleHttpRequest(req, res));
      server.on('error', (err) => reject(err));
      server.listen(port, host, () => {
        const addr = server.address();
        this.server = server;
        this.port = addr && typeof addr === 'object' ? addr.port : port;
        this.isRunning = true;
        if (writeDiscovery) {
          this._writeDiscoveryFile();
        }
        resolve({ port: this.port, token: this.token });
      });
    });
  }

  _cancelDeferredWaiting(taskKey) {
    const timer = this.deferredWaitingTimers.get(taskKey);
    if (timer) {
      clearTimeout(timer);
      this.deferredWaitingTimers.delete(taskKey);
    }
  }

  _clearAllDeferredWaiting() {
    for (const timer of this.deferredWaitingTimers.values()) {
      clearTimeout(timer);
    }
    this.deferredWaitingTimers.clear();
  }

  stop() {
    this._clearDemoTimers();
    this._clearAllDeferredWaiting();
    for (const [approvalId] of this.pendingApprovals.entries()) {
      this.resolveApproval(approvalId, 'ask', 'Wiki Wiki 正在關閉，退回原視窗確認');
    }
    this._removeDiscoveryFile();
    this.isRunning = false;
    this.port = 0;

    if (!this.server) return Promise.resolve();
    const srv = this.server;
    this.server = null;
    return new Promise((resolve) => {
      srv.close(() => resolve());
    });
  }

  _emitChange(meta = {}) {
    if (this.onStateChange) {
      try {
        this.onStateChange(this.getSnapshot(), meta);
      } catch (e) {
        console.error('[AgentHub] onStateChange error:', e.message);
      }
    }
  }

  ingestEvent(raw, now = Date.now()) {
    const normalized = normalizeEvent(raw, now);
    if (!normalized.valid) {
      return { ok: false, error: normalized.error };
    }

    const ev = normalized.event;
    const protocolCompatible = normalized.protocolCompatible;

    // 記錄各橋接器版本配對狀態（排除模擬測試事件，避免誤判尚未安裝的橋接為已配對）
    if (!raw.isDemo && ev.agent && ev.agent !== 'internal') {
      const versionMatched = !ev.bridgeVersion || ev.bridgeVersion === this.appVersion;
      this.bridges.set(ev.agent, {
        agent: ev.agent,
        bridgeVersion: ev.bridgeVersion || 'unknown',
        protocolVersion: ev.protocolVersion,
        protocolCompatible,
        versionMatched,
        lastSeenAt: now
      });
    }

    this._cancelDeferredWaiting(ev.key);

    if (ev.status === AGENT_STATUS.ENDED) {
      this._cancelPendingApprovalsForTask(ev.key);
      const removed = this.tasks.delete(ev.key);
      if (removed) {
        this._emitChange({ event: ev, newlyWaiting: false });
      }
      return { ok: true, protocolCompatible, removed };
    }

    if (ev.status !== AGENT_STATUS.WAITING_INPUT) {
      this._cancelPendingApprovalsForTask(ev.key);
    }

    const existing = this.tasks.get(ev.key);
    const prevStatus = existing ? existing.status : null;

    // 針對 Codex Guardian Review 等自動審核場景：唯讀 PermissionRequest 延遲防抖，
    // 若在 deferWaitingMs 內收到後續動作事件即自動取消，避免誤報橘色等待確認。
    const rawDeferMs = Number(raw.deferWaitingMs) || 0;
    const deferMs = (!raw.isDemo && ev.status === AGENT_STATUS.WAITING_INPUT && rawDeferMs > 0)
      ? Math.max(100, Math.min(5000, Math.round(rawDeferMs)))
      : 0;
    if (deferMs > 0 && prevStatus !== AGENT_STATUS.WAITING_INPUT) {
      const meta = getAgentMeta(ev.agent);
      const reviewingTask = {
        key: ev.key,
        agent: ev.agent,
        agentLabel: meta.label,
        agentIcon: meta.icon,
        sessionId: ev.sessionId,
        taskId: ev.taskId,
        title: ev.title || (existing && existing.title) || '',
        status: AGENT_STATUS.RUNNING,
        eventName: ev.eventName,
        toolName: ev.toolName,
        summary: ev.toolName ? `正在審核 ${ev.toolName}...` : '正在審核權限...',
        cwd: ev.cwd || (existing && existing.cwd) || '',
        projectName: ev.projectName || (existing && existing.projectName) || '',
        protocolCompatible,
        bridgeVersion: ev.bridgeVersion || (existing && existing.bridgeVersion) || '',
        pendingApproval: null,
        startedAt: existing ? existing.startedAt : now,
        updatedAt: now
      };
      this.tasks.set(ev.key, reviewingTask);
      this._emitChange({ event: reviewingTask, newlyWaiting: false, newlyCompleted: false });

      const deferredTimer = setTimeout(() => {
        this.deferredWaitingTimers.delete(ev.key);
        const cur = this.tasks.get(ev.key);
        if (!cur || cur.status !== AGENT_STATUS.RUNNING) return;
        const promoted = {
          ...cur,
          status: AGENT_STATUS.WAITING_INPUT,
          summary: ev.summary,
          updatedAt: Date.now()
        };
        this.tasks.set(ev.key, promoted);
        this._emitChange({ event: promoted, newlyWaiting: true, newlyCompleted: false });
      }, deferMs);
      this.deferredWaitingTimers.set(ev.key, deferredTimer);
      return { ok: true, protocolCompatible, task: reviewingTask, newlyWaiting: false, deferred: true };
    }

    const newlyWaiting = ev.status === AGENT_STATUS.WAITING_INPUT && prevStatus !== AGENT_STATUS.WAITING_INPUT;
    const newlyCompleted = ev.status === AGENT_STATUS.COMPLETED && prevStatus !== AGENT_STATUS.COMPLETED;

    const meta = getAgentMeta(ev.agent);
    const nextTask = {
      key: ev.key,
      agent: ev.agent,
      agentLabel: meta.label,
      agentIcon: meta.icon,
      sessionId: ev.sessionId,
      taskId: ev.taskId,
      title: ev.title || (existing && existing.title) || '',
      status: ev.status,
      eventName: ev.eventName,
      toolName: ev.toolName,
      summary: ev.summary,
      cwd: ev.cwd || (existing && existing.cwd) || '',
      projectName: ev.projectName || (existing && existing.projectName) || '',
      protocolCompatible,
      bridgeVersion: ev.bridgeVersion || (existing && existing.bridgeVersion) || '',
      pendingApproval: ev.status === AGENT_STATUS.WAITING_INPUT ? (existing?.pendingApproval || null) : null,
      startedAt: existing ? existing.startedAt : now,
      updatedAt: now
    };

    this.tasks.set(ev.key, nextTask);
    this._emitChange({ event: nextTask, newlyWaiting, newlyCompleted });
    return { ok: true, protocolCompatible, task: nextTask, newlyWaiting, newlyCompleted };
  }

  /**
   * 接收來自 Hook 的遠端權限核准請求，長輪詢等待使用者於 Wiki Wiki 點擊核准或拒絕。
   * 若逾時或關閉，自動回傳 decision: 'ask' 退回原 Agent 介面詢問，絕不卡死。
   */
  requestApproval(raw = {}, onDecision = null) {
    const now = Date.now();
    const timeoutMs = Math.max(2000, Math.min(120000, Number(raw.timeoutMs) || 45000));
    const approvalId = `apr-${now}-${crypto.randomBytes(4).toString('hex')}`;
    const nonce = typeof raw.nonce === 'string' ? raw.nonce.slice(0, 64) : '';
    const commandPreview = String(raw.commandPreview || raw.summary || raw.toolName || '請求執行操作').slice(0, 160);

    const res = this.ingestEvent({
      ...raw,
      status: AGENT_STATUS.WAITING_INPUT,
      summary: raw.summary || `等待核准：${commandPreview}`
    }, now);

    if (!res.ok || !res.task) {
      if (typeof onDecision === 'function') {
        onDecision({ approvalId, decision: 'ask', reason: 'Invalid approval payload' });
      }
      return null;
    }

    const expiresAt = now + timeoutMs;
    res.task.pendingApproval = {
      approvalId,
      toolName: res.task.toolName || String(raw.toolName || ''),
      commandPreview,
      createdAt: now,
      expiresAt
    };
    this.tasks.set(res.task.key, res.task);

    const timer = setTimeout(() => {
      this.resolveApproval(approvalId, 'ask', 'Wiki Wiki 確認逾時，退回原視窗');
    }, timeoutMs);

    this.pendingApprovals.set(approvalId, {
      approvalId,
      taskKey: res.task.key,
      nonce,
      resolve: onDecision,
      timer,
      expiresAt
    });

    this._emitChange({ event: res.task, newlyWaiting: true });
    return approvalId;
  }

  resolveApproval(approvalId, decision = 'ask', reason = '') {
    const pending = this.pendingApprovals.get(approvalId);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.pendingApprovals.delete(approvalId);

    const cleanDecision = ['allow', 'deny', 'ask'].includes(decision) ? decision : 'ask';
    const task = this.tasks.get(pending.taskKey);
    if (task && task.pendingApproval && task.pendingApproval.approvalId === approvalId) {
      task.pendingApproval = null;
      if (cleanDecision === 'allow') {
        task.status = AGENT_STATUS.RUNNING;
        task.summary = `已從 Wiki Wiki 核准 ${task.toolName || '操作'}`;
      } else if (cleanDecision === 'deny') {
        task.status = AGENT_STATUS.RUNNING;
        task.summary = `已從 Wiki Wiki 拒絕 ${task.toolName || '操作'}`;
      }
      task.updatedAt = Date.now();
      this.tasks.set(task.key, task);
      this._emitChange({ event: task, newlyWaiting: false, reason: 'approval-resolved' });
    }

    if (typeof pending.resolve === 'function') {
      try {
        const signature = this._signApproval(approvalId, cleanDecision, pending.nonce);
        pending.resolve({
          approvalId,
          decision: cleanDecision,
          nonce: pending.nonce,
          signature,
          reason: reason || (cleanDecision === 'deny' ? 'Denied by user via Wiki Wiki' : '')
        });
      } catch (_) {}
    }
    return true;
  }

  cancelPendingApproval(approvalId, summaryText = '') {
    const pending = this.pendingApprovals.get(approvalId);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.pendingApprovals.delete(approvalId);
    const task = this.tasks.get(pending.taskKey);
    if (task && task.pendingApproval && task.pendingApproval.approvalId === approvalId) {
      task.pendingApproval = null;
      if (task.status === AGENT_STATUS.WAITING_INPUT) {
        task.status = AGENT_STATUS.RUNNING;
        if (summaryText) task.summary = summaryText;
      }
      task.updatedAt = Date.now();
      this.tasks.set(task.key, task);
      this._emitChange({ event: task, newlyWaiting: false, reason: 'approval-cancelled' });
    }
    return true;
  }

  _cancelPendingApprovalsForTask(taskKey) {
    for (const [approvalId, pending] of this.pendingApprovals.entries()) {
      if (pending.taskKey === taskKey) {
        clearTimeout(pending.timer);
        this.pendingApprovals.delete(approvalId);
      }
    }
  }

  sweepTtl(now = Date.now()) {
    let changed = false;
    for (const [key, task] of this.tasks.entries()) {
      const age = now - (task.updatedAt || 0);
      if (
        (task.status === AGENT_STATUS.RUNNING || task.status === AGENT_STATUS.WAITING_INPUT) &&
        age >= this.ttlConfig.runningToStaleMs
      ) {
        task.status = AGENT_STATUS.STALE;
        task.summary = '長時間無回報（可能已關閉）';
        task.updatedAt = now;
        changed = true;
      } else if (task.status === AGENT_STATUS.COMPLETED && age >= this.ttlConfig.completedAutoClearMs) {
        this.tasks.delete(key);
        changed = true;
      } else if (task.status === AGENT_STATUS.STALE && age >= this.ttlConfig.staleAutoClearMs) {
        this.tasks.delete(key);
        changed = true;
      }
    }
    if (changed) {
      this._emitChange({ reason: 'ttl-sweep', newlyWaiting: false });
    }
    return changed;
  }

  clearTask(key) {
    this._cancelDeferredWaiting(key);
    if (!this.tasks.has(key)) return false;
    this.tasks.delete(key);
    this._emitChange({ reason: 'clear-task', newlyWaiting: false });
    return true;
  }

  clearCompleted() {
    let removed = 0;
    for (const [key, task] of this.tasks.entries()) {
      if (task.status === AGENT_STATUS.COMPLETED || task.status === AGENT_STATUS.STALE) {
        this.tasks.delete(key);
        removed++;
      }
    }
    if (removed > 0) {
      this._emitChange({ reason: 'clear-completed', newlyWaiting: false });
    }
    return removed;
  }

  clearAll() {
    this._clearAllDeferredWaiting();
    if (this.tasks.size === 0) return 0;
    const count = this.tasks.size;
    this.tasks.clear();
    this._emitChange({ reason: 'clear-all', newlyWaiting: false });
    return count;
  }

  _clearDemoTimers() {
    this.demoTimers.forEach((t) => clearTimeout(t));
    this.demoTimers = [];
  }

  /**
   * 供「發送測試事件」按鈕使用，僅發送標註 [模擬測試] 的範例事件（不污染真實橋接配對狀態，
   * 且嚴格遵守 enableRemoteApproval 開關：關閉時只展示唯讀提醒，不出現假核准按鈕）。
   */
  emitDemoSequence() {
    this._clearDemoTimers();
    const demoAgy = 'demo-agy-1';
    const demoCdx = 'demo-cdx-1';

    this.ingestEvent({
      isDemo: true,
      protocolVersion: PROTOCOL_VERSION,
      bridgeVersion: this.appVersion,
      agent: 'antigravity',
      sessionId: demoAgy,
      taskId: demoAgy,
      title: '🧪 [模擬測試] 範例對話 A',
      status: AGENT_STATUS.RUNNING,
      toolName: 'run_command',
      summary: '模擬執行測試中 (npm test)',
      projectName: 'Demo'
    });

    this.demoTimers.push(setTimeout(() => {
      if (this.enableRemoteApproval) {
        this.requestApproval({
          isDemo: true,
          protocolVersion: PROTOCOL_VERSION,
          bridgeVersion: this.appVersion,
          agent: 'codex',
          sessionId: demoCdx,
          taskId: demoCdx,
          title: '🧪 [模擬測試] 範例核准請求',
          eventName: 'PermissionRequest',
          toolName: 'Bash',
          commandPreview: 'echo "Wiki Wiki demo approval"',
          summary: '模擬等待確認（可直接試按下方核准／拒絕）',
          projectName: 'Demo',
          timeoutMs: 15000
        });
      } else {
        this.ingestEvent({
          isDemo: true,
          protocolVersion: PROTOCOL_VERSION,
          bridgeVersion: this.appVersion,
          agent: 'antigravity',
          sessionId: demoAgy,
          taskId: demoAgy,
          title: '🧪 [模擬測試] 範例對話 A',
          status: AGENT_STATUS.WAITING_INPUT,
          summary: '模擬唯讀提醒：等待確認中（遠端核准開關目前為關閉）',
          projectName: 'Demo'
        });
      }
    }, 900));

    this.demoTimers.push(setTimeout(() => {
      this.ingestEvent({
        isDemo: true,
        protocolVersion: PROTOCOL_VERSION,
        bridgeVersion: this.appVersion,
        agent: 'antigravity',
        sessionId: demoAgy,
        taskId: demoAgy,
        title: '🧪 [模擬測試] 範例對話 A',
        status: AGENT_STATUS.COMPLETED,
        summary: '模擬測試完成',
        projectName: 'Demo'
      });
    }, 4500));
  }

  getSnapshot() {
    const sorted = sortTasks(Array.from(this.tasks.values()));
    const waitingCount = sorted.filter((t) => t.status === AGENT_STATUS.WAITING_INPUT).length;
    const runningCount = sorted.filter((t) => t.status === AGENT_STATUS.RUNNING).length;
    const errorCount = sorted.filter((t) => t.status === AGENT_STATUS.ERROR).length;
    const bridges = Array.from(this.bridges.values());
    const hasProtocolMismatch = bridges.some((b) => !b.protocolCompatible);

    return {
      isRunning: this.isRunning,
      enableRemoteApproval: this.enableRemoteApproval,
      port: this.port,
      protocolVersion: PROTOCOL_VERSION,
      appVersion: this.appVersion,
      tasks: sorted,
      counts: {
        total: sorted.length,
        waiting: waitingCount,
        running: runningCount,
        error: errorCount
      },
      bridges,
      hasProtocolMismatch
    };
  }
}

module.exports = { AgentHub };
