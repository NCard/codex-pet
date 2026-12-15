/**
 * 陪伴統計、多階排位成就與等級經驗引擎 (companion_stats.js)
 * - 每項成就支援 5 階排位：銅牌 → 銀牌 → 金牌 → 白金 → 大師
 * - 累積使用時間（activeMinutes）與成就排位皆會給予經驗值 (XP)
 * - 支援不斷累積等級，最高 Lv. 999
 */

const MAX_LEVEL = 999;
const XP_PER_ACTIVE_MINUTE = 5;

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
  waterDaysMetGoal: 0,
  activeMinutes: 0
});

const ACHIEVEMENT_TIERS = Object.freeze([
  { rank: 1, key: 'bronze', label: '銅牌', badge: '🥉 銅牌', xp: 80, color: '#b45309', bg: 'rgba(217,119,6,0.12)', border: 'rgba(217,119,6,0.45)' },
  { rank: 2, key: 'silver', label: '銀牌', badge: '🥈 銀牌', xp: 180, color: '#475569', bg: 'rgba(148,163,184,0.18)', border: 'rgba(148,163,184,0.58)' },
  { rank: 3, key: 'gold', label: '金牌', badge: '🥇 金牌', xp: 360, color: '#a16207', bg: 'rgba(234,179,8,0.18)', border: 'rgba(234,179,8,0.62)' },
  { rank: 4, key: 'platinum', label: '白金', badge: '💎 白金', xp: 700, color: '#0369a1', bg: 'rgba(14,165,233,0.15)', border: 'rgba(14,165,233,0.55)' },
  { rank: 5, key: 'master', label: '大師', badge: '👑 大師', xp: 1400, color: '#7e22ce', bg: 'rgba(168,85,247,0.16)', border: 'rgba(168,85,247,0.55)' }
]);

const ACHIEVEMENT_DEFINITIONS = Object.freeze([
  {
    id: 'chatterbox',
    icon: '💬',
    title: '話匣子夥伴',
    desc: '累計對話次數',
    unit: '次',
    target: 10,
    tiers: Object.freeze([10, 50, 200, 600, 1500]),
    getValue: (s) => s.chatCount
  },
  {
    id: 'ball_champ',
    icon: '🎾',
    title: '追球健將',
    desc: '累計撿球次數',
    unit: '次',
    target: 5,
    tiers: Object.freeze([5, 20, 60, 150, 400]),
    getValue: (s) => s.ballCatchCount
  },
  {
    id: 'laser_hunter',
    icon: '🔴',
    title: '雷射獵手',
    desc: '累計撲抓紅點次數',
    unit: '次',
    target: 10,
    tiers: Object.freeze([10, 35, 100, 250, 600]),
    getValue: (s) => s.laserCatchCount
  },
  {
    id: 'hydration_hero',
    icon: '💧',
    title: '補水達人',
    desc: '累計喝水量',
    unit: 'ml',
    target: 2000,
    tiers: Object.freeze([2000, 10000, 30000, 80000, 200000]),
    getValue: (s) => s.waterTotalMl
  },
  {
    id: 'focus_master',
    icon: '🍅',
    title: '專注大師',
    desc: '完成番茄鐘次數',
    unit: '次',
    target: 3,
    tiers: Object.freeze([3, 12, 35, 80, 200]),
    getValue: (s) => s.pomodoroDoneCount
  },
  {
    id: 'caring_keeper',
    icon: '❤️',
    title: '暖心飼主',
    desc: '累計餵食與摸摸次數',
    unit: '次',
    target: 10,
    tiers: Object.freeze([10, 40, 120, 300, 800]),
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
    const tiers = def.tiers;
    let rankIndex = 0;
    let earnedXp = 0;
    for (let i = 0; i < tiers.length; i++) {
      if (value >= tiers[i]) {
        rankIndex = i + 1;
        earnedXp += ACHIEVEMENT_TIERS[i].xp;
      } else {
        break;
      }
    }

    const isMaxRank = rankIndex >= tiers.length;
    const currentTier = rankIndex > 0 ? ACHIEVEMENT_TIERS[rankIndex - 1] : null;
    const nextTier = !isMaxRank ? ACHIEVEMENT_TIERS[rankIndex] : null;
    const target = isMaxRank ? tiers[tiers.length - 1] : tiers[rankIndex];
    const prevTarget = rankIndex > 0 ? tiers[rankIndex - 1] : 0;
    const span = Math.max(1, target - prevTarget);
    const percent = isMaxRank
      ? 100
      : Math.min(99, Math.max(0, Math.round(((value - prevTarget) / span) * 100)));

    return {
      id: def.id,
      icon: def.icon,
      title: def.title,
      desc: def.desc,
      unit: def.unit,
      value,
      target,
      tiers,
      rankIndex,
      maxRank: tiers.length,
      rankKey: currentTier ? currentTier.key : 'unranked',
      rankLabel: currentTier ? currentTier.label : '未解鎖',
      rankBadge: currentTier ? currentTier.badge : '未解鎖',
      rankColor: currentTier ? currentTier.color : '#64748b',
      rankBg: currentTier ? currentTier.bg : 'rgba(148,163,184,0.06)',
      rankBorder: currentTier ? currentTier.border : 'rgba(148,163,184,0.28)',
      nextRankLabel: nextTier ? nextTier.label : '',
      nextRankXp: nextTier ? nextTier.xp : 0,
      earnedXp,
      percent,
      unlocked: rankIndex >= 1,
      isMaxRank
    };
  });
}

function xpForNextLevel(level) {
  const safeLv = Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number(level) || 1)));
  return 100 + (safeLv - 1) * 25;
}

function computeLevelProgress(rawStats) {
  const stats = normalizeCompanionStats(rawStats);
  const achievements = evaluateAchievements(stats);
  const activeTimeXp = stats.activeMinutes * XP_PER_ACTIVE_MINUTE;
  const achievementXp = achievements.reduce((sum, a) => sum + a.earnedXp, 0);
  const totalXp = activeTimeXp + achievementXp;

  let level = 1;
  let remainingXp = totalXp;
  while (level < MAX_LEVEL) {
    const needed = xpForNextLevel(level);
    if (remainingXp >= needed) {
      remainingXp -= needed;
      level++;
    } else {
      break;
    }
  }

  const isMaxLevel = level >= MAX_LEVEL;
  const nextLevelXp = isMaxLevel ? 0 : xpForNextLevel(level);
  const currentLevelXp = isMaxLevel ? 0 : remainingXp;
  const percent = isMaxLevel
    ? 100
    : Math.min(99, Math.max(0, Math.round((currentLevelXp / Math.max(1, nextLevelXp)) * 100)));

  return {
    level,
    maxLevel: MAX_LEVEL,
    totalXp,
    activeMinutes: stats.activeMinutes,
    activeTimeXp,
    achievementXp,
    currentLevelXp,
    nextLevelXp,
    percent,
    isMaxLevel
  };
}

function formatActiveDuration(minutes) {
  const total = Math.max(0, Math.floor(Number(minutes) || 0));
  if (total < 60) return `${total} 分鐘`;
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  return mins > 0 ? `${hrs} 小時 ${mins} 分` : `${hrs} 小時`;
}

module.exports = {
  MAX_LEVEL,
  XP_PER_ACTIVE_MINUTE,
  DEFAULT_COMPANION_STATS,
  ACHIEVEMENT_TIERS,
  ACHIEVEMENT_DEFINITIONS,
  normalizeCompanionStats,
  incrementCompanionStat,
  evaluateAchievements,
  xpForNextLevel,
  computeLevelProgress,
  formatActiveDuration
};
