/**
 * 主視窗多代理浮動狀態卡片模組 (agent_hub_badge.js)
 * - 執行中自動顯示（免點擊），採無外框深色半透明卡片風格
 * - 預設摺疊僅顯示最新／最高優先級 1 筆卡片（多筆時顯示 +N 提示），滑鼠移入自動展開全部
 * - 移入卡片或有待核准項目時自動暫停散步；有代理運行／等待確認時自動暫停日常自言自語
 */

const { playHourlyChime } = require('../../../utils/audio');
const { STATUS_LABELS } = require('../../../utils/agent_hub_protocol');

// 已完成任務在桌寵頭上短暫顯示 12 秒後自動隱藏（多代理任務看板視窗仍會保留）
const COMPLETED_HEAD_TTL_MS = 12000;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function init({
  drawerEl,
  drawerListEl,
  kiwi,
  getCurrentAction,
  getPetState,
  onOpenBoard,
  onResolveApproval,
  onPauseWander,
  onActiveTasksChange
}) {
  let latestSnapshot = null;
  let isHoverExpanded = false;
  let headExpireTimer = null;

  function clearHeadExpireTimer() {
    if (headExpireTimer) {
      clearTimeout(headExpireTimer);
      headExpireTimer = null;
    }
  }

  function getHeadVisibleTasks(now = Date.now()) {
    const tasks = Array.isArray(latestSnapshot?.tasks) ? latestSnapshot.tasks : [];
    return tasks.filter((t) => {
      if (t.status === 'completed' || t.status === 'stale') {
        const updatedAt = Number(t.updatedAt) || 0;
        if (updatedAt > 0 && now - updatedAt >= COMPLETED_HEAD_TTL_MS) {
          return false;
        }
      }
      return true;
    });
  }

  function scheduleNextHeadExpiry(visibleTasks, now = Date.now()) {
    clearHeadExpireTimer();
    let soonestMs = Infinity;
    for (const t of visibleTasks) {
      if (t.status === 'completed' || t.status === 'stale') {
        const updatedAt = Number(t.updatedAt) || now;
        const remaining = COMPLETED_HEAD_TTL_MS - (now - updatedAt);
        if (remaining > 0 && remaining < soonestMs) {
          soonestMs = remaining;
        }
      }
    }
    if (Number.isFinite(soonestMs)) {
      headExpireTimer = setTimeout(() => {
        headExpireTimer = null;
        renderCards();
      }, soonestMs + 30);
    }
  }

  function hasPendingApproval(tasks) {
    return Array.isArray(tasks) && tasks.some((t) => Boolean(t.pendingApproval && t.pendingApproval.approvalId));
  }

  function syncSideEffects(visibleTasks) {
    const counts = latestSnapshot?.counts || { total: 0, waiting: 0, running: 0, error: 0 };
    const hasVisibleTasks = Array.isArray(visibleTasks) && visibleTasks.length > 0;
    const hasActiveWork = counts.running > 0 || counts.waiting > 0;

    if (typeof onPauseWander === 'function') {
      onPauseWander(Boolean(hasVisibleTasks && (isHoverExpanded || hasPendingApproval(visibleTasks))));
    }
    if (typeof onActiveTasksChange === 'function') {
      onActiveTasksChange(Boolean(hasActiveWork));
    }
  }

  function renderCards() {
    if (!drawerEl || !drawerListEl) return;
    const now = Date.now();
    const tasks = getHeadVisibleTasks(now);

    if (tasks.length === 0) {
      clearHeadExpireTimer();
      drawerEl.style.display = 'none';
      drawerListEl.innerHTML = '';
      isHoverExpanded = false;
      syncSideEffects([]);
      return;
    }

    scheduleNextHeadExpiry(tasks, now);
    drawerEl.style.display = 'flex';
    const visibleTasks = isHoverExpanded ? tasks : [tasks[0]];
    const hiddenCount = Math.max(0, tasks.length - visibleTasks.length);
    drawerListEl.innerHTML = '';

    visibleTasks.forEach((task, idx) => {
      const item = document.createElement('div');
      item.className = `agent-drawer-item status-${task.status}`;
      const statusLabel = STATUS_LABELS[task.status] || task.status;
      const projHtml = task.projectName
        ? `<span class="agent-drawer-proj">${escapeHtml(task.projectName)}</span>`
        : '';
      const moreHtml = (idx === 0 && hiddenCount > 0)
        ? `<span class="agent-drawer-more-pill" title="滑鼠移上展開其餘 ${hiddenCount} 筆工作">+${hiddenCount}</span>`
        : '';
      const boardBtnHtml = idx === 0
        ? '<button type="button" class="agent-drawer-icon-btn" data-action="open-board" title="開啟多代理任務看板">↗</button>'
        : '';
      const titleHtml = task.title
        ? `<div class="agent-drawer-title">${escapeHtml(task.title)}</div>`
        : '';

      item.innerHTML = `
        <div class="agent-drawer-top">
          <span>${escapeHtml(task.agentIcon || '🤖')} ${escapeHtml(task.agentLabel || task.agent)} ${projHtml}</span>
          <div class="agent-drawer-top-right">
            <span>${escapeHtml(statusLabel)}</span>
            ${moreHtml}
            ${boardBtnHtml}
          </div>
        </div>
        ${titleHtml}
        <div class="agent-drawer-summary">${escapeHtml(task.summary)}</div>
      `;

      item.querySelector('[data-action="open-board"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof onOpenBoard === 'function') onOpenBoard();
      });

      if (task.pendingApproval && task.pendingApproval.approvalId) {
        const approvalId = task.pendingApproval.approvalId;
        if (task.pendingApproval.commandPreview) {
          const cmdBox = document.createElement('div');
          cmdBox.className = 'agent-drawer-cmd';
          cmdBox.textContent = task.pendingApproval.commandPreview;
          item.appendChild(cmdBox);
        }
        const row = document.createElement('div');
        row.className = 'agent-drawer-approve-row';

        const allowBtn = document.createElement('button');
        allowBtn.type = 'button';
        allowBtn.className = 'agent-approve-btn allow';
        allowBtn.textContent = '✅ 核准';
        allowBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (typeof onResolveApproval === 'function') {
            onResolveApproval(approvalId, 'allow');
          }
        });

        const denyBtn = document.createElement('button');
        denyBtn.type = 'button';
        denyBtn.className = 'agent-approve-btn deny';
        denyBtn.textContent = '❌ 拒絕';
        denyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (typeof onResolveApproval === 'function') {
            onResolveApproval(approvalId, 'deny');
          }
        });

        row.appendChild(allowBtn);
        row.appendChild(denyBtn);
        item.appendChild(row);
      }

      drawerListEl.appendChild(item);
    });

    syncSideEffects(tasks);
  }

  function handleStateUpdate(snapshot, meta = {}) {
    latestSnapshot = snapshot;
    renderCards();

    if (meta && meta.newlyWaiting && meta.event) {
      const action = typeof getCurrentAction === 'function' ? getCurrentAction() : 'idle';
      if (action === 'sleeping') return;

      if (kiwi && kiwi.classList) {
        kiwi.classList.add('jumping');
        setTimeout(() => kiwi.classList.remove('jumping'), 520);
      }
      const settings = (typeof getPetState === 'function' ? getPetState()?.settings : null) || {};
      if (settings.enableAlarmSound !== false) {
        try {
          playHourlyChime(0.18, settings.soundVolume);
        } catch (_) {
          // 忽略測試環境音效錯誤
        }
      }
    }
  }

  if (drawerEl) {
    drawerEl.addEventListener('mouseenter', () => {
      isHoverExpanded = true;
      renderCards();
    });
    drawerEl.addEventListener('mouseleave', () => {
      isHoverExpanded = false;
      renderCards();
    });
  }

  return {
    handleStateUpdate,
    isExpanded: () => isHoverExpanded,
    getSnapshot: () => latestSnapshot,
    destroy: () => clearHeadExpireTimer()
  };
}

module.exports = { init, COMPLETED_HEAD_TTL_MS };
