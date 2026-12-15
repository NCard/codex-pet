/**
 * 桌面喝水計畫與互動補水提醒控制器 (water_reminder.js)
 * 依設定間隔提醒主人喝水，支援一鍵喝一杯或自訂 ml 喝水量紀錄，並累計至陪伴成就統計。
 */

const {
  getLocalDateKey,
  normalizeWaterLog,
  recordWaterIntake
} = require('../../../utils/wellness_tracker');
const { incrementCompanionStat } = require('../../../utils/companion_stats');
const { rollStatRecoveryAmount } = require('./status_hud');

function init({
  cardEl,
  badgeEl,
  badgeTextEl,
  progressTextEl,
  progressFillEl,
  quickBtn,
  customInput,
  submitBtn,
  snoozeBtn,
  kiwi,
  getPetState,
  savePetState,
  showTempBubble,
  getCurrentAction,
  onStatIncrement,
  onVisibilityChange
} = {}) {
  let reminderTimer = null;
  let reminderDue = false;

  function getWaterSettings() {
    const state = typeof getPetState === 'function' ? getPetState() : {};
    const s = (state && state.settings) || {};
    return {
      enabled: s.enableWaterReminder !== false,
      intervalMinutes: Math.max(15, Math.min(240, Number(s.waterIntervalMinutes) || 60)),
      dailyGoalMl: Math.max(500, Math.min(6000, Number(s.waterDailyGoalMl) || 2150)),
      cupMl: Math.max(50, Math.min(1000, Number(s.waterCupMl) || 250))
    };
  }

  function renderProgress() {
    const state = typeof getPetState === 'function' ? getPetState() : {};
    const cfg = getWaterSettings();
    const log = normalizeWaterLog(state?.waterLog, getLocalDateKey());
    const pct = Math.min(100, Math.round((log.totalMl / cfg.dailyGoalMl) * 100));

    if (progressTextEl) {
      progressTextEl.textContent = `${log.totalMl} / ${cfg.dailyGoalMl} ml (${pct}%)`;
    }
    if (progressFillEl) {
      progressFillEl.style.width = `${pct}%`;
    }
    if (quickBtn) {
      quickBtn.textContent = `✅ 喝一杯 (+${cfg.cupMl}ml)`;
    }
    if (badgeTextEl) {
      badgeTextEl.textContent = `${pct}%`;
    }
  }

  function showBadge({ due = true } = {}) {
    reminderDue = Boolean(due);
    renderProgress();
    if (!badgeEl) return;
    badgeEl.style.display = 'inline-flex';
    badgeEl.classList.toggle('is-due', reminderDue);
  }

  function hideBadge() {
    reminderDue = false;
    if (!badgeEl) return;
    badgeEl.style.display = 'none';
    badgeEl.classList.remove('is-due');
  }

  function showCard() {
    if (!cardEl) return;
    renderProgress();
    cardEl.style.display = 'flex';
    if (customInput) customInput.value = '';
    if (typeof onVisibilityChange === 'function') onVisibilityChange(true);
  }

  function hideCard({ keepBadge = false } = {}) {
    if (!cardEl) return;
    cardEl.style.display = 'none';
    if (!keepBadge) hideBadge();
    if (typeof onVisibilityChange === 'function') onVisibilityChange(false);
  }

  function toggleCard() {
    if (!cardEl) return;
    const isOpen = cardEl.style.display && cardEl.style.display !== 'none';
    if (isOpen) {
      hideCard({ keepBadge: reminderDue });
    } else {
      showCard();
    }
  }

  function logWater(amountMl) {
    const state = typeof getPetState === 'function' ? getPetState() : null;
    if (!state) return { ok: false };
    const cfg = getWaterSettings();
    const result = recordWaterIntake(state.waterLog, amountMl, {
      dailyGoalMl: cfg.dailyGoalMl,
      todayKey: getLocalDateKey()
    });
    if (!result.ok) {
      if (typeof showTempBubble === 'function') {
        showTempBubble(`💧 ${result.error}`);
      }
      return result;
    }

    state.waterLog = result.log;
    if (typeof onStatIncrement === 'function') {
      onStatIncrement('waterTotalMl', result.addedMl);
      if (result.justReachedGoal) {
        onStatIncrement('waterDaysMetGoal', 1);
      }
    } else {
      state.stats = incrementCompanionStat(state.stats, 'waterTotalMl', result.addedMl);
      if (result.justReachedGoal) {
        state.stats = incrementCompanionStat(state.stats, 'waterDaysMetGoal', 1);
      }
    }

    // 陪主人喝水，Wiki Wiki 也開心回一點 HP / MP
    const hpGain = rollStatRecoveryAmount(6, 2);
    const mpGain = rollStatRecoveryAmount(8, 2);
    state.hunger = Math.min(100, (typeof state.hunger === 'number' ? state.hunger : 100) + hpGain);
    state.mood = Math.min(100, (typeof state.mood === 'number' ? state.mood : 100) + mpGain);
    if (typeof savePetState === 'function') savePetState();

    hideCard();
    if (kiwi && kiwi.classList) {
      kiwi.classList.add('jumping');
      setTimeout(() => kiwi.classList.remove('jumping'), 550);
    }

    if (typeof showTempBubble === 'function') {
      const msg = result.justReachedGoal
        ? `🎉 太棒了！剛喝了 ${result.addedMl} ml，今日喝水達標（${result.totalMl} / ${result.dailyGoalMl} ml）💧✨`
        : `💧 記錄 +${result.addedMl} ml！今日進度 ${result.totalMl} / ${result.dailyGoalMl} ml（${result.percent}%），繼續保持喔～`;
      showTempBubble(msg);
    }
    return result;
  }

  function syncSettings() {
    if (reminderTimer) {
      clearInterval(reminderTimer);
      reminderTimer = null;
    }
    const cfg = getWaterSettings();
    if (!cfg.enabled) return;
    reminderTimer = setInterval(() => {
      const action = typeof getCurrentAction === 'function' ? getCurrentAction() : 'idle';
      if (action === 'sleeping') return;
      // 定時補水改為在底部 Dock 亮起微呼吸水滴徽章，不強制彈卡拉長高度；點擊即可展開補水小卡
      showBadge({ due: true });
    }, cfg.intervalMinutes * 60 * 1000);
  }

  if (badgeEl) {
    badgeEl.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleCard();
    });
  }

  if (quickBtn) {
    quickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cfg = getWaterSettings();
      logWater(cfg.cupMl);
    });
  }
  if (submitBtn) {
    submitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const val = customInput ? parseInt(customInput.value, 10) : NaN;
      logWater(val);
    });
  }
  if (customInput) {
    customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        logWater(parseInt(customInput.value, 10));
      } else if (e.key === 'Escape') {
        hideCard();
      }
    });
  }
  if (snoozeBtn) {
    snoozeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hideCard();
    });
  }

  syncSettings();

  return {
    showCard,
    hideCard,
    toggleCard,
    showBadge,
    hideBadge,
    logWater,
    renderProgress,
    syncSettings,
    destroy: () => {
      if (reminderTimer) clearInterval(reminderTimer);
      reminderTimer = null;
    }
  };
}

module.exports = { init };
