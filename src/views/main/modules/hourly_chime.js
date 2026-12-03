/**
 * Wiki Wiki 整點報時模組 (hourly_chime.js)
 * 透過統一排程器 (Scheduler) 監聽整點時刻，依不同時段彈出親切提醒氣泡與柔和報時音效。
 */

const { defaultScheduler } = require('../../../utils/scheduler');
const { playHourlyChime } = require('../../../utils/audio');

const TASK_ID = 'pet:hourly-chime';
const CHECK_INTERVAL_MS = 10000;

let deps = {};
let lastChimedKey = '';

function formatHourKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  const h = String(dateObj.getHours()).padStart(2, '0');
  return `${y}-${m}-${d}-${h}`;
}

function getHourlyChimeMessage(hour) {
  const h = Number(hour);
  const hh = String(Number.isFinite(h) ? ((h % 24) + 24) % 24 : 0).padStart(2, '0');

  if (h === 0) {
    return `🕛 ${hh}:00 囉！已經午夜了，早點休息對身體比較好喔～🌙`;
  }
  if (h >= 1 && h <= 5) {
    return `🌙 ${hh}:00 了～夜深了，還在忙的話記得補充水分、早點睡喔！`;
  }
  if (h >= 6 && h <= 8) {
    return `🌅 早安！現在 ${hh}:00，新的一天一起加油吧！☀️`;
  }
  if (h >= 9 && h <= 11) {
    return `🔔 整點報時 ${hh}:00！記得喝口水、放鬆一下眼睛喔～💧`;
  }
  if (h === 12) {
    return `🍱 ${hh}:00 午休時間到！快去吃頓好吃的午餐吧～🥝`;
  }
  if (h >= 13 && h <= 17) {
    return `🔔 整點報時 ${hh}:00！起來伸個懶腰、喝口水吧～✨`;
  }
  if (h === 18) {
    return `🌇 ${hh}:00 囉！辛苦一整天了，準備吃晚餐或收尾吧～🍽️`;
  }
  if (h >= 19 && h <= 21) {
    return `🌆 現在 ${hh}:00！晚上也要記得適度休息放鬆喔～✨`;
  }
  return `🌙 已經 ${hh}:00 囉！差不多可以準備放鬆就寢啦～💤`;
}

function isEnabled() {
  const state = typeof deps.getPetState === 'function' ? deps.getPetState() : null;
  return state?.settings?.enableHourlyChime !== false;
}

function checkNow(nowDate = new Date()) {
  if (!isEnabled()) return false;
  if (!(nowDate instanceof Date) || Number.isNaN(nowDate.getTime())) return false;
  if (nowDate.getMinutes() !== 0) return false;

  const hourKey = formatHourKey(nowDate);
  if (hourKey === lastChimedKey) return false;

  // 若正在鬧鐘響鈴、輸入對話、進行雷射筆遊戲或工作中，先標記本小時已略過避免干擾
  const alarmActive = typeof deps.getIsAlarmActive === 'function' && deps.getIsAlarmActive();
  const isWorking = typeof deps.getIsWorking === 'function' && deps.getIsWorking();
  const laserActive = deps.laser && typeof deps.laser.getIsLaserGameActive === 'function' && deps.laser.getIsLaserGameActive();
  const chatInputOpen = Boolean(deps.chatInput && deps.chatInput.style && deps.chatInput.style.display !== 'none');

  if (alarmActive || isWorking || laserActive || chatInputOpen) {
    lastChimedKey = hourKey;
    return false;
  }

  lastChimedKey = hourKey;

  const message = getHourlyChimeMessage(nowDate.getHours());
  if (typeof deps.showTempBubble === 'function') {
    deps.showTempBubble(message, 7000);
  }

  const state = typeof deps.getPetState === 'function' ? deps.getPetState() : null;
  const soundEnabled = state?.settings?.enableAlarmSound !== false && state?.settings?.enableHourlyChimeSound !== false;
  if (soundEnabled) {
    const playFn = typeof deps.playHourlyChime === 'function' ? deps.playHourlyChime : playHourlyChime;
    playFn(0.18, state?.settings?.soundVolume);
  }

  const action = typeof deps.getCurrentAction === 'function' ? deps.getCurrentAction() : 'idle';
  if (deps.kiwi && action !== 'sleeping' && !deps.kiwi.classList.contains('sleeping')) {
    deps.kiwi.classList.add('jumping');
    setTimeout(() => {
      if (deps.kiwi) deps.kiwi.classList.remove('jumping');
    }, 500);
  }

  return true;
}

function refreshConfig() {
  if (!isEnabled()) {
    defaultScheduler.unregister(TASK_ID);
    return;
  }
  defaultScheduler.register(
    TASK_ID,
    () => checkNow(new Date()),
    { intervalMs: CHECK_INTERVAL_MS, description: '每整點彈出報時問候與輕響鐘聲' }
  );
}

function init(dependencies = {}) {
  deps = dependencies || {};
  lastChimedKey = '';
  refreshConfig();
}

function destroy() {
  defaultScheduler.unregister(TASK_ID);
  lastChimedKey = '';
}

module.exports = {
  init,
  refreshConfig,
  destroy,
  checkNow,
  getHourlyChimeMessage,
  TASK_ID
};
