/**
 * Wiki Wiki 陪伴模式控制器 (companion_mode.js)
 * 一鍵切換「☀️ 日常陪伴 (daily)」與「🎯 專注陪伴 (focus)」：
 * - 專注模式：留在原地不散步、暫停自言自語、可選搭配番茄鐘倒數，時間到再提醒；
 *   完全不覆寫使用者原本的散步／自言自語設定，切回日常即無縫還原。
 */

const { playHourlyChime } = require('../../../utils/audio');
const { getUiIconSvg } = require('../../../utils/ui_icons');

const VALID_MODES = new Set(['daily', 'focus']);

function normalizeMode(mode) {
  return VALID_MODES.has(mode) ? mode : 'daily';
}

function init({
  getPetState,
  savePetState,
  wandering,
  monologue,
  kiwiAccessory,
  showTempBubble,
  getIsAlarmActive,
  onModeChange
} = {}) {
  let currentMode = 'daily';
  let focusTimer = null;
  let focusEndAt = 0;

  function clearFocusTimer() {
    if (focusTimer) {
      clearTimeout(focusTimer);
      focusTimer = null;
    }
    focusEndAt = 0;
  }

  function applySideEffects(mode, { durationMins = 0 } = {}) {
    const isFocus = mode === 'focus';

    if (wandering && typeof wandering.setFocusPaused === 'function') {
      wandering.setFocusPaused(isFocus);
    }
    if (monologue && typeof monologue.setFocusPaused === 'function') {
      monologue.setFocusPaused(isFocus);
    }

    if (kiwiAccessory) {
      const alarmActive = typeof getIsAlarmActive === 'function' && getIsAlarmActive();
      if (!alarmActive) {
        if (isFocus) {
          const iconKey = durationMins > 0 ? 'hourglass' : 'focus';
          kiwiAccessory.dataset.companionIcon = iconKey;
          kiwiAccessory.innerHTML = getUiIconSvg(iconKey, { size: 30 });
          kiwiAccessory.style.display = 'block';
        } else if (kiwiAccessory.dataset.companionIcon === 'focus' || kiwiAccessory.dataset.companionIcon === 'hourglass') {
          delete kiwiAccessory.dataset.companionIcon;
          kiwiAccessory.innerHTML = '';
          kiwiAccessory.style.display = 'none';
        }
      }
    }

    if (typeof onModeChange === 'function') {
      onModeChange(mode, { durationMins });
    }
  }

  function setMode(nextMode, { persist = true, silent = false, durationMins = 0 } = {}) {
    const resolved = normalizeMode(nextMode);
    currentMode = resolved;
    clearFocusTimer();

    const state = typeof getPetState === 'function' ? getPetState() : null;
    if (state) {
      if (!state.settings) state.settings = {};
      state.settings.companionMode = resolved;
      if (persist && typeof savePetState === 'function') {
        savePetState();
      }
    }

    const validMins = resolved === 'focus' && Number.isFinite(Number(durationMins)) && Number(durationMins) > 0
      ? Math.round(Number(durationMins))
      : 0;

    applySideEffects(resolved, { durationMins: validMins });

    if (validMins > 0) {
      focusEndAt = Date.now() + validMins * 60 * 1000;
      focusTimer = setTimeout(() => {
        focusTimer = null;
        focusEndAt = 0;
        setMode('daily', { persist: true, silent: true });
        const liveState = typeof getPetState === 'function' ? getPetState() : null;
        if (liveState?.settings?.enableAlarmSound !== false) {
          playHourlyChime(0.22, liveState?.settings?.soundVolume);
        }
        const alarmActive = typeof getIsAlarmActive === 'function' && getIsAlarmActive();
        if (!alarmActive && typeof showTempBubble === 'function') {
          showTempBubble(`🎉 ${validMins} 分鐘專注達成！起來喝口水、伸個懶腰吧～已自動切回日常陪伴囉！🥝✨`, 8000);
        }
      }, validMins * 60 * 1000);
    }

    if (!silent && typeof showTempBubble === 'function') {
      if (resolved === 'focus') {
        const msg = validMins > 0
          ? `🎯 專注陪伴啟動（${validMins} 分鐘）！我會安靜待在原地陪你專心，時間到再叫你喔～⏳`
          : '🎯 已切到「專注陪伴」模式！我會乖乖待在原地少開口，有事隨時點我找我～';
        showTempBubble(msg, 4500);
      } else {
        showTempBubble('☀️ 已切回「日常陪伴」模式！又可以自由散步跟聊天啦～🥝', 4000);
      }
    }

    return resolved;
  }

  function toggleMode(options = {}) {
    const target = currentMode === 'focus' ? 'daily' : 'focus';
    return setMode(target, options);
  }

  function refreshFromSettings() {
    const state = typeof getPetState === 'function' ? getPetState() : null;
    const saved = normalizeMode(state?.settings?.companionMode);
    if (saved !== currentMode) {
      setMode(saved, { persist: false, silent: true });
    } else {
      applySideEffects(currentMode, { durationMins: focusEndAt > Date.now() ? Math.ceil((focusEndAt - Date.now()) / 60000) : 0 });
    }
  }

  function destroy() {
    clearFocusTimer();
  }

  // 初始化時同步既有設定
  const initState = typeof getPetState === 'function' ? getPetState() : null;
  currentMode = normalizeMode(initState?.settings?.companionMode);
  applySideEffects(currentMode);

  return {
    setMode,
    toggleMode,
    refreshFromSettings,
    destroy,
    getMode: () => currentMode,
    isFocusMode: () => currentMode === 'focus',
    getFocusRemainingMs: () => (focusEndAt > Date.now() ? focusEndAt - Date.now() : 0)
  };
}

module.exports = {
  init,
  normalizeMode
};
