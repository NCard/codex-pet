/**
 * 主視窗多 Agent 迷你任務徽章、內嵌對話清單與一鍵權限核准模組 (agent_hub_badge.js)
 */

const { playHourlyChime } = require('../../../utils/audio');
const { STATUS_LABELS } = require('../../../utils/agent_hub_protocol');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function init({
  badgeEl,
  badgeIconEl,
  badgeTextEl,
  drawerEl,
  drawerListEl,
  drawerBoardBtn,
  drawerCloseBtn,
  kiwi,
  getCurrentAction,
  getPetState,
  showTempBubble,
  onOpenBoard,
  onResolveApproval,
  onPauseWander
}) {
  let latestSnapshot = null;
  let isDrawerOpen = false;
  let isPointerOverPreview = false;

  function syncWanderPause() {
    if (typeof onPauseWander === 'function') {
      const hasTasks = Boolean(latestSnapshot && Array.isArray(latestSnapshot.tasks) && latestSnapshot.tasks.length > 0);
      onPauseWander(Boolean(hasTasks && (isPointerOverPreview || isDrawerOpen)));
    }
  }

  function setDrawerOpen(open) {
    isDrawerOpen = Boolean(open);
    if (!drawerEl) {
      syncWanderPause();
      return;
    }
    const hasTasks = Boolean(latestSnapshot && Array.isArray(latestSnapshot.tasks) && latestSnapshot.tasks.length > 0);
    drawerEl.style.display = (isDrawerOpen && hasTasks) ? 'flex' : 'none';
    syncWanderPause();
  }

  function renderDrawerList(tasks) {
    if (!drawerListEl) return;
    drawerListEl.innerHTML = '';

    tasks.forEach((task) => {
      const item = document.createElement('div');
      item.className = `agent-drawer-item status-${task.status}`;
      const statusLabel = STATUS_LABELS[task.status] || task.status;
      const projHtml = task.projectName
        ? `<span class="agent-drawer-proj">${escapeHtml(task.projectName)}</span>`
        : '';
      const titleHtml = task.title
        ? `<div class="agent-drawer-title">${escapeHtml(task.title)}</div>`
        : '';

      item.innerHTML = `
        <div class="agent-drawer-top">
          <span>${escapeHtml(task.agentIcon || '🤖')} ${escapeHtml(task.agentLabel || task.agent)} ${projHtml}</span>
          <span>${escapeHtml(statusLabel)}</span>
        </div>
        ${titleHtml}
        <div class="agent-drawer-summary">${escapeHtml(task.summary)}</div>
      `;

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
  }

  function render(snapshot) {
    latestSnapshot = snapshot;
    if (!badgeEl) return;

    const counts = snapshot?.counts || { total: 0, waiting: 0, running: 0, error: 0 };
    const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];

    if (!counts.total || tasks.length === 0) {
      badgeEl.style.display = 'none';
      badgeEl.classList.remove('is-waiting', 'is-error');
      setDrawerOpen(false);
      return;
    }

    const top = tasks[0];
    badgeEl.style.display = 'inline-flex';
    badgeEl.classList.toggle('is-waiting', counts.waiting > 0);
    badgeEl.classList.toggle('is-error', counts.waiting === 0 && counts.error > 0);

    if (counts.waiting > 0) {
      if (badgeIconEl) badgeIconEl.textContent = '⚠️';
      if (badgeTextEl) {
        badgeTextEl.textContent = counts.waiting === 1
          ? `${top.agentLabel || top.agent} 等待確認`
          : `${counts.waiting} 個 Agent 等待確認`;
      }
      badgeEl.title = `${top.agentLabel}：${top.summary}（點擊展開對話清單）`;
    } else if (counts.error > 0) {
      if (badgeIconEl) badgeIconEl.textContent = '❗';
      if (badgeTextEl) badgeTextEl.textContent = `${top.agentLabel || top.agent} 發生錯誤`;
      badgeEl.title = `${top.agentLabel}：${top.summary}（點擊展開對話清單）`;
    } else if (counts.running > 0) {
      if (badgeIconEl) badgeIconEl.textContent = top.agentIcon || '🤖';
      if (badgeTextEl) {
        badgeTextEl.textContent = counts.running === 1
          ? `${top.agentLabel || top.agent} 運作中`
          : `${counts.running} 個對話運作中`;
      }
      badgeEl.title = `${top.agentLabel}：${top.summary}（點擊展開各對話狀態）`;
    } else {
      if (badgeIconEl) badgeIconEl.textContent = '✅';
      if (badgeTextEl) badgeTextEl.textContent = 'Agent 任務已完成';
      badgeEl.title = '點擊展開對話狀態清單';
    }

    renderDrawerList(tasks);
    setDrawerOpen(isDrawerOpen);
  }

  function handleStateUpdate(snapshot, meta = {}) {
    render(snapshot);

    if (meta && meta.newlyWaiting && meta.event) {
      const action = typeof getCurrentAction === 'function' ? getCurrentAction() : 'idle';
      if (action === 'sleeping') return;

      // 有待核准按鈕時自動展開精簡清單，讓使用者直接在桌寵上點核准／拒絕
      if (meta.event.pendingApproval && drawerEl) {
        setDrawerOpen(true);
      }

      const ev = meta.event;
      if (typeof showTempBubble === 'function') {
        const proj = ev.projectName ? ` [${ev.projectName}]` : '';
        showTempBubble(`⚠️ ${ev.agentLabel || ev.agent}${proj} 等待你的確認：${ev.summary}`, 6500);
      }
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

  if (badgeEl) {
    badgeEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (drawerEl) {
        setDrawerOpen(!isDrawerOpen);
      } else if (typeof onOpenBoard === 'function') {
        onOpenBoard();
      }
    });
  }

  if (drawerBoardBtn) {
    drawerBoardBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof onOpenBoard === 'function') onOpenBoard();
    });
  }

  if (drawerCloseBtn) {
    drawerCloseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setDrawerOpen(false);
    });
  }

  [badgeEl, drawerEl].forEach((el) => {
    if (!el) return;
    el.addEventListener('mouseenter', () => {
      isPointerOverPreview = true;
      syncWanderPause();
    });
    el.addEventListener('mouseleave', () => {
      isPointerOverPreview = false;
      syncWanderPause();
    });
  });

  return {
    handleStateUpdate,
    setDrawerOpen,
    isDrawerOpen: () => isDrawerOpen,
    getSnapshot: () => latestSnapshot
  };
}

module.exports = { init };
