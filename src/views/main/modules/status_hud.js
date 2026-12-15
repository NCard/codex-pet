/**
 * Wiki Wiki 底部 RPG 風格狀態條模組 (status_hud.js)
 * HP（飽食度，最低保留 1）、MP（心情值）、SP（剩餘 CPU 耐力 100 - CPU%），
 * 全部以純數值顯示（不加 % 符號），支援獨立開關數值顯示與 HP 見底極低機率自行覓食判定。
 */

const { getTodoStats, formatLocalDate } = require('../../../utils/todo_store');
const { computeLevelProgress } = require('../../../utils/companion_stats');

const AUTO_SELF_FEED_CHANCE = 0.08; // HP 降至 1 後，每次衰減判定約 8% 極低機率偷吃點心
const AUTO_SELF_FEED_RESTORE = 25;

/**
 * 隨機擲出單次 HP / MP 衰減量（期望值嚴格維持 1.0）：
 * 25% 機率扣 0、50% 機率扣 1、25% 機率扣 2（E[X] = 0*0.25 + 1*0.5 + 2*0.25 = 1.0）
 */
function rollStatDecayAmount(rng = Math.random) {
  const r = rng();
  if (r < 0.25) return 0;
  if (r < 0.75) return 1;
  return 2;
}

/**
 * 隨機擲出單次 HP / MP 回復量（以 base 為中心、±spread 均勻分佈，最少回復 1）：
 * 讓餵食、摸摸、追球、完成待辦等互動的回升數值更有生命感，同時維持期望值不變。
 */
function rollStatRecoveryAmount(base, spread = Math.max(1, Math.round(base * 0.2)), rng = Math.random) {
  const cleanBase = Math.max(1, Math.round(Number(base) || 1));
  const cleanSpread = Math.max(0, Math.round(Number(spread) || 0));
  if (cleanSpread === 0) return cleanBase;
  const minVal = Math.max(1, cleanBase - cleanSpread);
  const maxVal = cleanBase + cleanSpread;
  const span = maxVal - minVal + 1;
  const r = Math.min(0.999999, Math.max(0, Number(rng())));
  return minVal + Math.floor(r * span);
}

function clampPercent(value, fallback = 0, min = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(100, Math.round(num)));
}

/**
 * 判斷 HP <= 1 且嘗試繼續下降時，是否觸發極低機率自行吃飯
 */
function shouldAutoSelfFeed({
  hunger,
  hungerEnabled = true,
  action = 'idle',
  isWorking = false,
  isDragging = false,
  isAlarmActive = false,
  rng = Math.random
} = {}) {
  if (!hungerEnabled) return false;
  if (typeof hunger !== 'number' || hunger > 1) return false;
  if (action !== 'idle' && action !== 'moving') return false;
  if (isWorking || isDragging || isAlarmActive) return false;
  return rng() < AUTO_SELF_FEED_CHANCE;
}

function init({ hudEl, todoBadgeEl, getPetState, getCpuUsage, onOpenTodo }) {
  if (!hudEl && !todoBadgeEl) {
    return {
      update: () => {}
    };
  }

  const xpRow = hudEl ? hudEl.querySelector('[data-bar="xp"]') : null;
  const hpRow = hudEl ? hudEl.querySelector('[data-bar="hp"]') : null;
  const mpRow = hudEl ? hudEl.querySelector('[data-bar="mp"]') : null;
  const spRow = hudEl ? hudEl.querySelector('[data-bar="sp"]') : null;

  const levelBadge = hudEl ? hudEl.querySelector('#hud-level-badge') : null;
  const xpFill = hudEl ? hudEl.querySelector('#hud-fill-xp') : null;
  const xpVal = hudEl ? hudEl.querySelector('#hud-val-xp') : null;
  const hpFill = hudEl ? hudEl.querySelector('#hud-fill-hp') : null;
  const mpFill = hudEl ? hudEl.querySelector('#hud-fill-mp') : null;
  const spFill = hudEl ? hudEl.querySelector('#hud-fill-sp') : null;

  const hpVal = hudEl ? hudEl.querySelector('#hud-val-hp') : null;
  const mpVal = hudEl ? hudEl.querySelector('#hud-val-mp') : null;
  const spVal = hudEl ? hudEl.querySelector('#hud-val-sp') : null;

  const todoBadgeText = todoBadgeEl ? todoBadgeEl.querySelector('#pet-todo-badge-text') : null;

  if (todoBadgeEl && typeof onOpenTodo === 'function') {
    todoBadgeEl.addEventListener('click', (e) => {
      e.stopPropagation();
      onOpenTodo();
    });
  }

  function updateTodoBadge(state) {
    if (!todoBadgeEl) return;
    const todos = Array.isArray(state.todos) ? state.todos : [];
    const stats = getTodoStats(todos, formatLocalDate());

    todoBadgeEl.classList.remove('is-clear', 'is-active', 'is-today', 'is-overdue');
    if (stats.active === 0) {
      todoBadgeEl.classList.add('is-clear');
      todoBadgeEl.style.display = 'none';
      if (todoBadgeText) todoBadgeText.textContent = '待辦';
      todoBadgeEl.title = '點擊開啟待辦事項 (Alt+T)';
      return;
    }

    todoBadgeEl.style.display = 'inline-flex';
    let label = `待辦 ${stats.active}`;
    let title = `目前有 ${stats.active} 項進行中待辦，點擊開啟 (Alt+T)`;

    if (stats.overdue > 0) {
      todoBadgeEl.classList.add('is-overdue');
      label = `逾期 ${stats.overdue} · ${stats.active}`;
      title = `有 ${stats.overdue} 項逾期待辦（共 ${stats.active} 項進行中），點擊開啟 (Alt+T)`;
    } else if (stats.today > 0) {
      todoBadgeEl.classList.add('is-today');
      label = `今日 ${stats.today} · ${stats.active}`;
      title = `今天有 ${stats.today} 項到期（共 ${stats.active} 項進行中），點擊開啟 (Alt+T)`;
    } else {
      todoBadgeEl.classList.add('is-active');
    }

    if (todoBadgeText) {
      todoBadgeText.textContent = label;
    }
    todoBadgeEl.title = title;
  }

  function update() {
    const state = typeof getPetState === 'function' ? (getPetState() || {}) : {};
    const settings = state.settings || {};

    updateTodoBadge(state);

    if (!hudEl) return;

    const showBars = settings.showStatusBars !== false;
    const showNumbers = settings.showStatusBarNumbers === true;
    const hungerEnabled = settings.enableHungerSystem !== false;

    if (!showBars) {
      hudEl.style.display = 'none';
      return;
    }

    hudEl.style.display = 'flex';
    hudEl.classList.toggle('hide-numbers', !showNumbers);

    // 等級與經驗條（顯示於 HP 上方）
    const lvl = computeLevelProgress(state.stats);
    if (levelBadge) levelBadge.textContent = `Lv.${lvl.level}`;
    if (xpFill) xpFill.style.width = `${lvl.percent}%`;
    if (xpVal) xpVal.textContent = lvl.isMaxLevel ? 'MAX' : `${lvl.percent}%`;
    if (xpRow) {
      xpRow.title = lvl.isMaxLevel
        ? `陪伴等級 Lv.${lvl.level} / ${lvl.maxLevel}（MAX • 總經驗 ${lvl.totalXp} XP）`
        : `陪伴等級 Lv.${lvl.level} / ${lvl.maxLevel}（${lvl.currentLevelXp} / ${lvl.nextLevelXp} XP）`;
    }

    // HP 至少保留 1，不會掉到 0
    const hp = clampPercent(state.hunger, 100, 1);
    const mp = clampPercent(state.mood, 100, 0);
    const cpuUsage = clampPercent(typeof getCpuUsage === 'function' ? getCpuUsage() : 0, 0, 0);
    const sp = 100 - cpuUsage;

    if (hpRow) {
      hpRow.style.display = hungerEnabled ? 'flex' : 'none';
      hpRow.classList.toggle('is-warn', hp > 20 && hp <= 50);
      hpRow.classList.toggle('is-danger', hp <= 20);
    }
    if (hpFill) hpFill.style.width = `${hp}%`;
    if (hpVal) {
      hpVal.textContent = `${hp}`;
      hpVal.style.display = showNumbers ? '' : 'none';
    }

    if (mpRow) {
      mpRow.style.display = hungerEnabled ? 'flex' : 'none';
      mpRow.classList.toggle('is-low', mp <= 30);
    }
    if (mpFill) mpFill.style.width = `${mp}%`;
    if (mpVal) {
      mpVal.textContent = `${mp}`;
      mpVal.style.display = showNumbers ? '' : 'none';
    }

    if (spRow) {
      spRow.style.display = 'flex';
      spRow.classList.toggle('is-warn', sp >= 25 && sp < 50);
      spRow.classList.toggle('is-danger', sp < 25);
    }
    if (spFill) spFill.style.width = `${sp}%`;
    if (spVal) {
      spVal.textContent = `${sp}`;
      spVal.style.display = showNumbers ? '' : 'none';
    }
  }

  update();

  return { update };
}

module.exports = {
  init,
  clampPercent,
  shouldAutoSelfFeed,
  rollStatDecayAmount,
  rollStatRecoveryAmount,
  AUTO_SELF_FEED_CHANCE,
  AUTO_SELF_FEED_RESTORE
};
