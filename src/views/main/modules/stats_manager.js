/**
 * 陪伴統計與成長管理器 (stats_manager.js)
 * 單一入口管理所有統計計數、使用時間累計、成就升階與等級提升通知。
 */

const {
  normalizeCompanionStats,
  incrementCompanionStat,
  evaluateAchievements,
  computeLevelProgress
} = require('../../../utils/companion_stats');

function createStatsManager({
  getPetState,
  savePetState,
  onRankUp,
  onLevelUp,
  onStatsUpdated,
  activeIntervalMs = 60000
} = {}) {
  let activeTimer = null;

  function record(key, delta = 1) {
    const state = typeof getPetState === 'function' ? getPetState() : null;
    if (!state) return null;

    const prevStats = normalizeCompanionStats(state.stats);
    const prevAchievements = evaluateAchievements(prevStats);
    const prevLevel = computeLevelProgress(prevStats);

    const nextStats = incrementCompanionStat(prevStats, key, delta);
    state.stats = nextStats;
    if (typeof savePetState === 'function') savePetState();

    const nextAchievements = evaluateAchievements(nextStats);
    const nextLevel = computeLevelProgress(nextStats);

    const rankedUp = [];
    for (let i = 0; i < nextAchievements.length; i++) {
      if (nextAchievements[i].rankIndex > prevAchievements[i].rankIndex) {
        rankedUp.push(nextAchievements[i]);
      }
    }

    if (rankedUp.length > 0 && typeof onRankUp === 'function') {
      try { onRankUp(rankedUp, nextLevel); } catch (_) {}
    }
    if (nextLevel.level > prevLevel.level && typeof onLevelUp === 'function') {
      try { onLevelUp({ from: prevLevel.level, to: nextLevel.level, progress: nextLevel }); } catch (_) {}
    }
    if (typeof onStatsUpdated === 'function') {
      try { onStatsUpdated(nextStats, state.waterLog); } catch (_) {}
    }

    return {
      stats: nextStats,
      achievements: nextAchievements,
      levelProgress: nextLevel,
      rankedUp,
      leveledUp: nextLevel.level > prevLevel.level
    };
  }

  function startActiveTimeTracking() {
    if (activeTimer) return;
    activeTimer = setInterval(() => {
      record('activeMinutes', 1);
    }, Math.max(5000, Number(activeIntervalMs) || 60000));
  }

  function stopActiveTimeTracking() {
    if (activeTimer) {
      clearInterval(activeTimer);
      activeTimer = null;
    }
  }

  return {
    record,
    startActiveTimeTracking,
    stopActiveTimeTracking,
    destroy: stopActiveTimeTracking
  };
}

module.exports = {
  createStatsManager
};
