/**
 * 主視窗多代理浮動狀態卡片模組 (agent_hub_badge.js)
 * - 執行中自動顯示（免點擊），採無外框深色半透明卡片風格
 * - 預設摺疊僅顯示最新／最高優先級 1 筆卡片（多筆時顯示 +N 提示），滑鼠移入自動展開全部
 * - 移入卡片或有待核准項目時自動暫停散步；有代理運行／等待確認時自動暫停日常自言自語
 */

const { playHourlyChime } = require('../../../utils/audio');
const { STATUS_LABELS } = require('../../../utils/agent_hub_protocol');
const { getAgentIconSvg } = require('../../../utils/agent_icons');
const { getUiIconSvg } = require('../../../utils/ui_icons');

// 已完成任務在桌寵頭上短暫顯示 12 秒後自動隱藏（多代理任務看板視窗仍會保留）
const COMPLETED_HEAD_TTL_MS = 12000;
const OVERLAY_LEAVE_GRACE_MS = 150;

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
  compactWrapEl,
  compactPillEl,
  chatBubbleEl,
  chatInputEl,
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
  let isCompactMode = false;
  let isCompactPinned = false;
  let headExpireTimer = null;
  let overlayLeaveTimer = null;
  let bubbleObserver = null;
  const justCompletedMap = new Map(); // taskKey -> expiresAtMs
  const dismissedCompletedMap = new Map(); // taskKey -> updatedAtMs（僅隱藏頭上卡片，不刪除任務看板紀錄）

  function getCompletedHideMode() {
    const settings = (typeof getPetState === 'function' ? getPetState()?.settings : null) || {};
    return settings.agentHubCompletedHideMode === 'manual' ? 'manual' : 'auto';
  }

  function clearHeadExpireTimer() {
    if (headExpireTimer) {
      clearTimeout(headExpireTimer);
      headExpireTimer = null;
    }
  }

  function clearOverlayLeaveTimer() {
    if (overlayLeaveTimer) {
      clearTimeout(overlayLeaveTimer);
      overlayLeaveTimer = null;
    }
  }

  function isElVisible(el) {
    return Boolean(el && el.style.display !== 'none' && el.style.display !== '');
  }

  function detectChatBubbleVisible() {
    return isElVisible(chatBubbleEl) || isElVisible(chatInputEl);
  }

  function setCompactMode(enabled) {
    const next = Boolean(enabled);
    if (next === isCompactMode) return;
    isCompactMode = next;
    isCompactPinned = false;
    if (!isCompactMode) {
      clearOverlayLeaveTimer();
    }
    renderCards();
  }

  function getHeadVisibleTasks(now = Date.now()) {
    const tasks = Array.isArray(latestSnapshot?.tasks) ? latestSnapshot.tasks : [];
    const hideMode = getCompletedHideMode();
    return tasks.filter((t) => {
      // Wiki Wiki 自身的內建 CLI 委派結果已直接呈現在對話泡泡內，頭頂不重複彈出卡片
      if (t.agent === 'internal') return false;
      if (t.status === 'completed' || t.status === 'stale') {
        const updatedAt = Number(t.updatedAt) || 0;
        const dismissedAt = dismissedCompletedMap.get(t.key);
        if (dismissedAt !== undefined && dismissedAt === updatedAt) {
          return false;
        }
        if (hideMode === 'auto' && updatedAt > 0 && now - updatedAt >= COMPLETED_HEAD_TTL_MS) {
          return false;
        }
      }
      return true;
    });
  }

  function scheduleNextHeadExpiry(visibleTasks, now = Date.now()) {
    clearHeadExpireTimer();
    if (getCompletedHideMode() === 'manual') return;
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
      onPauseWander(Boolean(hasVisibleTasks && (isHoverExpanded || isCompactPinned || hasPendingApproval(visibleTasks))));
    }
    if (typeof onActiveTasksChange === 'function') {
      onActiveTasksChange(Boolean(hasActiveWork));
    }
  }

  function renderCompactPill(tasks) {
    if (!compactWrapEl || !compactPillEl) return;
    if (!isCompactMode || tasks.length === 0) {
      compactWrapEl.style.display = 'none';
      compactPillEl.innerHTML = '';
      compactPillEl.classList.remove('is-waiting', 'is-error', 'is-open', 'is-pinned');
      return;
    }

    const waitingCount = tasks.filter((t) => t.status === 'waiting_input').length;
    const errorCount = tasks.filter((t) => t.status === 'error').length;
    const runningCount = tasks.filter((t) => t.status === 'running').length;
    const completedCount = tasks.filter((t) => t.status === 'completed').length;
    const agentCounts = new Map();
    for (const t of tasks) {
      const key = t.agent || 'internal';
      agentCounts.set(key, (agentCounts.get(key) || 0) + 1);
    }

    const parts = [];
    if (isCompactPinned) {
      parts.push(`<span class="compact-pin-badge" aria-label="已釘選">${getUiIconSvg('pin', { size: 11 })}</span>`);
    }
    if (waitingCount > 0) {
      parts.push(`<span class="compact-wait-dot">🔔${waitingCount}</span>`);
    } else if (runningCount === 0 && errorCount === 0 && completedCount > 0) {
      parts.push('<span class="compact-done-dot">✓</span>');
    }
    for (const [agentId, count] of agentCounts.entries()) {
      parts.push(
        `<span class="compact-agent-chip">${getAgentIconSvg(agentId, { size: 13 })}<span class="compact-agent-num">${count}</span></span>`
      );
    }

    compactPillEl.innerHTML = parts.join('');
    compactPillEl.classList.toggle('is-waiting', waitingCount > 0);
    compactPillEl.classList.toggle('is-error', waitingCount === 0 && errorCount > 0);
    compactPillEl.classList.toggle('is-completed', waitingCount === 0 && errorCount === 0 && runningCount === 0 && completedCount > 0);
    compactPillEl.classList.toggle('is-open', isHoverExpanded || isCompactPinned);
    compactPillEl.classList.toggle('is-pinned', isCompactPinned);
    compactPillEl.title = isCompactPinned
      ? '已釘選展開多代理狀態（點擊取消釘選）'
      : '滑鼠移入向下展開多代理狀態，點擊釘選';
    compactWrapEl.style.display = 'inline-flex';
  }

  function renderCards() {
    if (!drawerEl || !drawerListEl) return;
    const now = Date.now();
    const tasks = getHeadVisibleTasks(now);

    if (tasks.length === 0) {
      clearHeadExpireTimer();
      clearOverlayLeaveTimer();
      drawerEl.style.display = 'none';
      drawerEl.classList.remove('is-overlay');
      drawerListEl.innerHTML = '';
      isHoverExpanded = false;
      isCompactPinned = false;
      renderCompactPill([]);
      syncSideEffects([]);
      return;
    }

    scheduleNextHeadExpiry(tasks, now);
    renderCompactPill(tasks);

    // 對話框展開時的方案 A：平常只顯示頂部小圖示膠囊，移入／釘選時向下浮動覆蓋顯示全部卡片
    if (isCompactMode) {
      drawerEl.classList.add('is-overlay');
      const showOverlay = isHoverExpanded || isCompactPinned;
      if (!showOverlay) {
        drawerEl.style.display = 'none';
        drawerListEl.innerHTML = '';
        syncSideEffects(tasks);
        return;
      }
    } else {
      drawerEl.classList.remove('is-overlay');
    }

    drawerEl.style.display = 'flex';
    const showAll = isCompactMode || isHoverExpanded;
    const visibleTasks = showAll ? tasks : [tasks[0]];
    const hiddenCount = Math.max(0, tasks.length - visibleTasks.length);
    drawerListEl.innerHTML = '';

    visibleTasks.forEach((task, idx) => {
      const item = document.createElement('div');
      const isJustCompleted = task.status === 'completed'
        && (justCompletedMap.get(task.key) || 0) > now;
      item.className = `agent-drawer-item status-${task.status}${isJustCompleted ? ' is-just-completed' : ''}`;
      const rawStatusLabel = STATUS_LABELS[task.status] || task.status;
      const statusLabel = task.status === 'completed' ? `✓ ${rawStatusLabel}` : rawStatusLabel;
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
      const agentIconHtml = getAgentIconSvg(task.agent, { size: 14 });

      item.innerHTML = `
        <div class="agent-drawer-top">
          <span class="agent-drawer-agent-meta">${agentIconHtml}<span>${escapeHtml(task.agentLabel || task.agent)}</span>${projHtml}</span>
          <div class="agent-drawer-top-right">
            <span class="agent-drawer-status-pill status-${escapeHtml(task.status)}">${escapeHtml(statusLabel)}</span>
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

      if ((task.status === 'completed' || task.status === 'stale') && !task.pendingApproval) {
        const isManualMode = getCompletedHideMode() === 'manual';
        const ackRow = document.createElement('div');
        ackRow.className = 'agent-drawer-ack-row';
        const ackBtn = document.createElement('button');
        ackBtn.type = 'button';
        ackBtn.className = `agent-ack-btn${isManualMode ? ' is-manual' : ''}`;
        ackBtn.textContent = isManualMode ? '✓ 確認並隱藏' : '✓ 知道了';
        ackBtn.title = '隱藏頭上提醒（仍保留於多代理任務看板）';
        ackBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          dismissedCompletedMap.set(task.key, Number(task.updatedAt) || 0);
          renderCards();
        });
        ackRow.appendChild(ackBtn);
        item.appendChild(ackRow);
      }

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

  function handleHoverEnter() {
    clearOverlayLeaveTimer();
    isHoverExpanded = true;
    renderCards();
  }

  function handleHoverLeave() {
    clearOverlayLeaveTimer();
    if (isCompactMode) {
      overlayLeaveTimer = setTimeout(() => {
        overlayLeaveTimer = null;
        isHoverExpanded = false;
        renderCards();
      }, OVERLAY_LEAVE_GRACE_MS);
    } else {
      isHoverExpanded = false;
      renderCards();
    }
  }

  function handleStateUpdate(snapshot, meta = {}) {
    latestSnapshot = snapshot;
    if (chatBubbleEl) {
      isCompactMode = detectChatBubbleVisible();
    }
    const isInternalEvent = Boolean(meta && meta.event && meta.event.agent === 'internal');
    if (meta && meta.newlyCompleted && meta.event && meta.event.key && !isInternalEvent) {
      justCompletedMap.set(meta.event.key, Date.now() + 3600);
    }
    renderCards();

    if (isInternalEvent) return;

    const action = typeof getCurrentAction === 'function' ? getCurrentAction() : 'idle';
    if (action === 'sleeping') return;

    if (meta && meta.newlyWaiting && meta.event) {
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
    } else if (meta && meta.newlyCompleted && meta.event) {
      // 任務完成瞬間開心輕跳一下，讓使用者餘光就能注意到完成
      if (kiwi && kiwi.classList) {
        kiwi.classList.add('jumping');
        setTimeout(() => kiwi.classList.remove('jumping'), 520);
      }
    }
  }

  if (drawerEl) {
    drawerEl.addEventListener('mouseenter', handleHoverEnter);
    drawerEl.addEventListener('mouseleave', handleHoverLeave);
  }

  if (compactWrapEl) {
    compactWrapEl.addEventListener('mouseenter', handleHoverEnter);
    compactWrapEl.addEventListener('mouseleave', handleHoverLeave);
  }

  if (compactPillEl) {
    compactPillEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!isCompactMode) return;
      isCompactPinned = !isCompactPinned;
      isHoverExpanded = isCompactPinned;
      renderCards();
    });
  }

  if ((chatBubbleEl || chatInputEl) && typeof MutationObserver !== 'undefined') {
    isCompactMode = detectChatBubbleVisible();
    bubbleObserver = new MutationObserver(() => {
      setCompactMode(detectChatBubbleVisible());
    });
    if (chatBubbleEl) {
      bubbleObserver.observe(chatBubbleEl, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    if (chatInputEl) {
      bubbleObserver.observe(chatInputEl, { attributes: true, attributeFilter: ['style', 'class'] });
    }
  }

  return {
    handleStateUpdate,
    refreshSettings: () => renderCards(),
    setCompactMode,
    isCompactMode: () => isCompactMode,
    isExpanded: () => isHoverExpanded || isCompactPinned,
    getSnapshot: () => latestSnapshot,
    destroy: () => {
      clearHeadExpireTimer();
      clearOverlayLeaveTimer();
      if (bubbleObserver) {
        bubbleObserver.disconnect();
        bubbleObserver = null;
      }
    }
  };
}

module.exports = { init, COMPLETED_HEAD_TTL_MS };
