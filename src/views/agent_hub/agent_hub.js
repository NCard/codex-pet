const { ipcRenderer } = require('electron');
const { STATUS_LABELS } = require('../../utils/agent_hub_protocol');
const { getAgentIconSvg, getHubIconSvg, hydrateUiIcons } = require('../../utils/ui_icons');

hydrateUiIcons(document);
const titleIconEl = document.getElementById('hub-title-icon');
if (titleIconEl) {
  titleIconEl.innerHTML = getHubIconSvg({ size: 18 });
}

const statusPillEl = document.getElementById('hub-status-pill');
const mismatchBannerEl = document.getElementById('hub-mismatch-banner');
const taskListEl = document.getElementById('hub-task-list');
const emptyEl = document.getElementById('hub-empty');
const bridgeFooterEl = document.getElementById('hub-bridge-footer');

function formatRelativeTime(ts) {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return '剛剛';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} 分鐘前`;
  return `${Math.floor(mins / 60)} 小時前`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSnapshot(snapshot) {
  if (!snapshot) return;

  if (statusPillEl) {
    if (snapshot.isRunning) {
      statusPillEl.textContent = `● 監聽中 (127.0.0.1:${snapshot.port})`;
      statusPillEl.classList.remove('offline');
    } else {
      statusPillEl.textContent = '○ 已停用';
      statusPillEl.classList.add('offline');
    }
  }

  if (mismatchBannerEl) {
    mismatchBannerEl.style.display = snapshot.hasProtocolMismatch ? 'block' : 'none';
  }

  const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
  if (emptyEl) emptyEl.style.display = tasks.length === 0 ? 'flex' : 'none';
  if (taskListEl) {
    taskListEl.style.display = tasks.length === 0 ? 'none' : 'flex';
    taskListEl.innerHTML = '';

    tasks.forEach((task) => {
      const card = document.createElement('div');
      card.className = `hub-task-card status-${task.status}`;
      const statusLabel = STATUS_LABELS[task.status] || task.status;
      const projectHtml = task.projectName
        ? `<span class="hub-card-project">📁 ${escapeHtml(task.projectName)}</span>`
        : '';

      const titleHtml = task.title
        ? `<div class="hub-card-title">💬 ${escapeHtml(task.title)}</div>`
        : '';

      card.innerHTML = `
        <div class="hub-card-top">
          <div class="hub-card-agent">
            ${getAgentIconSvg(task.agent, { size: 15 })}
            <span>${escapeHtml(task.agentLabel || task.agent)}</span>
            ${projectHtml}
          </div>
          <div class="hub-card-right">
            <span class="hub-card-status status-${escapeHtml(task.status)}">${escapeHtml(statusLabel)}</span>
            <button type="button" class="hub-card-close" title="移除這筆任務">✕</button>
          </div>
        </div>
        ${titleHtml}
        <div class="hub-card-summary">${escapeHtml(task.summary)}</div>
        <div class="hub-card-meta">
          <span>${task.toolName ? `🛠️ ${escapeHtml(task.toolName)}` : (task.eventName ? escapeHtml(task.eventName) : '狀態同步')}</span>
          <span>更新於 ${formatRelativeTime(task.updatedAt)}</span>
        </div>
      `;

      if (task.pendingApproval && task.pendingApproval.approvalId) {
        const approvalId = task.pendingApproval.approvalId;
        const bar = document.createElement('div');
        bar.className = 'hub-approval-bar';
        bar.innerHTML = `
          <div class="hub-approval-cmd">${escapeHtml(task.pendingApproval.commandPreview || task.summary)}</div>
          <div class="hub-approval-btns">
            <button type="button" class="hub-approve-btn allow">✅ 核准執行</button>
            <button type="button" class="hub-approve-btn deny">❌ 拒絕</button>
          </div>
        `;
        bar.querySelector('.allow')?.addEventListener('click', () => {
          ipcRenderer.send('agent-hub-resolve-approval', { approvalId, decision: 'allow' });
        });
        bar.querySelector('.deny')?.addEventListener('click', () => {
          ipcRenderer.send('agent-hub-resolve-approval', { approvalId, decision: 'deny' });
        });
        card.appendChild(bar);
      }

      card.querySelector('.hub-card-close')?.addEventListener('click', () => {
        ipcRenderer.send('agent-hub-clear-task', task.key);
      });

      taskListEl.appendChild(card);
    });
  }

  if (bridgeFooterEl) {
    const bridges = Array.isArray(snapshot.bridges) ? snapshot.bridges : [];
    if (bridges.length === 0) {
      bridgeFooterEl.innerHTML = `<span class="hub-bridge-chip">協議 v${snapshot.protocolVersion} • 尚未收到外部橋接事件</span>`;
    } else {
      bridgeFooterEl.innerHTML = bridges.map((b) => {
        const badge = !b.protocolCompatible
          ? '⚠️ 協議不符'
          : (b.versionMatched ? '✅ 已配對' : '🔄 可更新');
        return `<span class="hub-bridge-chip">${getAgentIconSvg(b.agent, { size: 12 })} ${escapeHtml(b.agent)} (${escapeHtml(b.bridgeVersion)}) ${badge}</span>`;
      }).join('');
    }
  }
}

document.getElementById('btn-hub-demo')?.addEventListener('click', () => {
  ipcRenderer.send('agent-hub-demo');
});

document.getElementById('btn-hub-clear-done')?.addEventListener('click', () => {
  ipcRenderer.send('agent-hub-clear-completed');
});

const openSetupGuide = () => {
  ipcRenderer.send('open-guide', 'bridges');
};
document.getElementById('btn-hub-setup')?.addEventListener('click', openSetupGuide);
document.getElementById('btn-empty-setup')?.addEventListener('click', openSetupGuide);

ipcRenderer.on('agent-hub-state', (_event, snapshot) => {
  renderSnapshot(snapshot);
});

ipcRenderer.invoke('agent-hub-get-snapshot')
  .then((res) => {
    if (res && res.snapshot) renderSnapshot(res.snapshot);
  })
  .catch(() => {});
