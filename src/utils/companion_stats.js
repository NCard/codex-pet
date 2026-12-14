/**
 * 陪伴統計與成就徽章系統 (companion_stats.js)
 * 記錄主人與 Wiki Wiki 的日常互動數據並計算解鎖成就。
 */

const DEFAULT_COMPANION_STATS = Object.freeze({
  chatCount: 0,
  ballCatchCount: 0,
  laserCatchCount: 0,
  todoDoneCount: 0,
  feedCount: 0,
  petCount: 0,
  pomodoroDoneCount: 0,
  stopwatchRuns: 0,
  waterTotalMl: 0,
  waterDaysMetGoal: 0
});

const ACHIEVEMENT_DEFINITIONS = Object.freeze([
  {
    id: 'chatterbox',
    icon: '💬',
    title: '話匣子夥伴',
    desc: '累計對話達 20 次',
    target: 20,
    getValue: (s) => s.chatCount
  },
  {
    id: 'ball_champ',
    icon: '🎾',
    title: '追球健將',
    desc: '累計撿球達 10 次',
    target: 10,
    getValue: (s) => s.ballCatchCount
  },
  {
    id: 'laser_hunter',
    icon: '🔴',
    title: '雷射獵手',
    desc: '累計撲抓紅點達 15 次',
    target: 15,
    getValue: (s) => s.laserCatchCount
  },
  {
    id: 'hydration_hero',
    icon: '💧',
    title: '補水達人',
    desc: '累計喝水達 4000 ml',
    target: 4000,
    getValue: (s) => s.waterTotalMl
  },
  {
    id: 'focus_master',
    icon: '🍅',
    title: '專注大師',
    desc: '完成 3 次番茄鐘專注',
    target: 3,
    getValue: (s) => s.pomodoroDoneCount
  },
  {
    id: 'caring_keeper',
    icon: '❤️',
    title: '暖心飼主',
    desc: '累計餵食與摸摸達 10 次',
    target: 10,
    getValue: (s) => s.feedCount + s.petCount
  }
]);

function normalizeCompanionStats(raw) {
  const out = { ...DEFAULT_COMPANION_STATS };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(DEFAULT_COMPANION_STATS)) {
    const val = Number(raw[key]);
    if (Number.isFinite(val) && val > 0) {
      out[key] = Math.round(val);
    }
  }
  return out;
}

function incrementCompanionStat(rawStats, key, delta = 1) {
  const stats = normalizeCompanionStats(rawStats);
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_COMPANION_STATS, key)) {
    return stats;
  }
  const inc = Math.round(Number(delta) || 0);
  if (inc > 0) {
    stats[key] += inc;
  }
  return stats;
}

function evaluateAchievements(rawStats) {
  const stats = normalizeCompanionStats(rawStats);
  return ACHIEVEMENT_DEFINITIONS.map((def) => {
    const value = Math.max(0, Number(def.getValue(stats)) || 0);
    const unlocked = value >= def.target;
    const percent = Math.min(100, Math.round((value / def.target) * 100));
    return {
      id: def.id,
      icon: def.icon,
      title: def.title,
      desc: def.desc,
      value,
      target: def.target,
      percent,
      unlocked
    };
  });
}

module.exports = {
  DEFAULT_COMPANION_STATS,
  ACHIEVEMENT_DEFINITIONS,
  normalizeCompanionStats,
  incrementCompanionStat,
  evaluateAchievements
};
