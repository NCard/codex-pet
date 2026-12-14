/**
 * 喝水計畫與推薦飲水量計算引擎 (wellness_tracker.js)
 * 依體重與活動量推算每日建議飲水量，並管理每日補水進度與紀錄。
 */

const ACTIVITY_MULTIPLIERS = Object.freeze({
  sedentary: { min: 30, target: 30, max: 33, label: '久坐辦公' },
  normal: { min: 30, target: 33, max: 35, label: '一般日常' },
  active: { min: 35, target: 38, max: 42, label: '運動／流汗較多' }
});

function roundTo50(ml) {
  return Math.round(ml / 50) * 50;
}

function getLocalDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 根據體重（kg）與活動量計算每日建議飲水量（ml）
 */
function calculateRecommendedWaterMl(weightKg = 65, activityLevel = 'normal') {
  const safeWeight = Math.max(30, Math.min(180, Number(weightKg) || 65));
  const preset = ACTIVITY_MULTIPLIERS[activityLevel] || ACTIVITY_MULTIPLIERS.normal;
  const minMl = roundTo50(safeWeight * preset.min);
  const recommendedMl = roundTo50(safeWeight * preset.target);
  const maxMl = roundTo50(safeWeight * preset.max);
  return {
    weightKg: safeWeight,
    activityLevel: ACTIVITY_MULTIPLIERS[activityLevel] ? activityLevel : 'normal',
    activityLabel: preset.label,
    minMl,
    recommendedMl,
    maxMl
  };
}

function normalizeWaterLog(raw, todayKey = getLocalDateKey()) {
  if (!raw || typeof raw !== 'object' || raw.date !== todayKey) {
    return {
      date: todayKey,
      totalMl: 0,
      goalMetRecorded: false,
      entries: []
    };
  }
  const entries = Array.isArray(raw.entries)
    ? raw.entries
        .filter((e) => e && Number.isFinite(Number(e.ml)) && Number(e.ml) > 0)
        .map((e) => ({ ml: Math.round(Number(e.ml)), at: e.at || new Date().toISOString() }))
    : [];
  const totalMl = Number.isFinite(Number(raw.totalMl)) && Number(raw.totalMl) >= 0
    ? Math.round(Number(raw.totalMl))
    : entries.reduce((sum, e) => sum + e.ml, 0);
  return {
    date: todayKey,
    totalMl,
    goalMetRecorded: Boolean(raw.goalMetRecorded),
    entries
  };
}

function recordWaterIntake(rawLog, amountMl, { dailyGoalMl = 2000, todayKey = getLocalDateKey(), nowIso = new Date().toISOString() } = {}) {
  const parsed = Math.round(Number(amountMl));
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 5000) {
    return { ok: false, error: '請輸入 1～5000 ml 的有效喝水量' };
  }
  const goal = Math.max(500, Math.min(6000, Math.round(Number(dailyGoalMl) || 2000)));
  const log = normalizeWaterLog(rawLog, todayKey);
  const prevTotal = log.totalMl;
  const nextTotal = prevTotal + parsed;
  const goalReached = nextTotal >= goal;
  const justReachedGoal = goalReached && !log.goalMetRecorded;

  const nextLog = {
    date: todayKey,
    totalMl: nextTotal,
    goalMetRecorded: log.goalMetRecorded || goalReached,
    entries: [...log.entries.slice(-49), { ml: parsed, at: nowIso }]
  };

  return {
    ok: true,
    log: nextLog,
    addedMl: parsed,
    totalMl: nextTotal,
    dailyGoalMl: goal,
    percent: Math.min(100, Math.round((nextTotal / goal) * 100)),
    goalReached,
    justReachedGoal
  };
}

module.exports = {
  ACTIVITY_MULTIPLIERS,
  getLocalDateKey,
  calculateRecommendedWaterMl,
  normalizeWaterLog,
  recordWaterIntake
};
