/**
 * 主視窗多 Agent 迷你任務徽章與等待確認提醒模組 (agent_hub_badge.js)
 */

const { playHourlyChime } = require('../../../utils/audio');

function init({
  badgeEl,
  badgeIconEl,
  badgeTextEl,
  kiwi,
  getCurrentAction,
  getPetState,
  showTempBubble,
  onOpenBoard
}) {
  let latestSnapshot = null;

  function render(snapshot) {
    latestSnapshot = snapshot;
    if (!badgeEl) return;

    const counts = snapshot?.counts || { total: 0, waiting: 0, running: 0, error: 0 };
    const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];

    if (!counts.total || tasks.length === 0) {
      badgeEl.style.display = 'none';
      badgeEl.classList.remove('is-waiting', 'is-error');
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
      badgeEl.title = `${top.agentLabel}：${top.summary}（點擊開啟任務看板）`;
    } else if (counts.error > 0) {
      if (badgeIconEl) badgeIconEl.textContent = '❗';
      if (badgeTextEl) badgeTextEl.textContent = `${top.agentLabel || top.agent} 發生錯誤`;
      badgeEl.title = `${top.agentLabel}：${top.summary}（點擊開啟任務看板）`;
    } else if (counts.running > 0) {
      if (badgeIconEl) badgeIconEl.textContent = top.agentIcon || '🤖';
      if (badgeTextEl) {
        badgeTextEl.textContent = counts.running === 1
          ? `${top.agentLabel || top.agent} 運作中`
          : `${counts.running} 個 Agent 運作中`;
      }
      badgeEl.title = `${top.agentLabel}：${top.summary}（點擊開啟任務看板）`;
    } else {
      if (badgeIconEl) badgeIconEl.textContent = '✅';
      if (badgeTextEl) badgeTextEl.textContent = 'Agent 任務已完成';
      badgeEl.title = '點擊開啟多 Agent 任務看板';
    }
  }

  function handleStateUpdate(snapshot, meta = {}) {
    render(snapshot);

    if (meta && meta.newlyWaiting && meta.event) {
      const action = typeof getCurrentAction === 'function' ? getCurrentAction() : 'idle';
      if (action === 'sleeping') return;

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
      if (typeof onOpenBoard === 'function') onOpenBoard();
    });
  }

  return {
    handleStateUpdate,
    getSnapshot: () => latestSnapshot
  };
}

module.exports = { init };
