const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  calculateRecommendedWaterMl,
  normalizeWaterLog,
  recordWaterIntake
} = require('../src/utils/wellness_tracker');
const {
  MAX_LEVEL,
  XP_PER_ACTIVE_MINUTE,
  normalizeCompanionStats,
  incrementCompanionStat,
  evaluateAchievements,
  computeLevelProgress,
  formatActiveDuration
} = require('../src/utils/companion_stats');
const { createStatsManager } = require('../src/views/main/modules/stats_manager');
const {
  formatCountdownMs,
  formatStopwatchMs,
  createTimerEngine
} = require('../src/utils/timer_engine');

test('calculateRecommendedWaterMl computes weight & activity based recommendations rounded to 50ml', () => {
  const normal = calculateRecommendedWaterMl(65, 'normal');
  assert.equal(normal.weightKg, 65);
  assert.equal(normal.recommendedMl, 2150);
  assert.equal(normal.minMl, 1950);
  assert.equal(normal.maxMl, 2300);

  const active = calculateRecommendedWaterMl(70, 'active');
  assert.ok(active.recommendedMl > calculateRecommendedWaterMl(70, 'sedentary').recommendedMl);
});

test('recordWaterIntake accumulates daily water, triggers goal reached once, and resets on new day', () => {
  const r1 = recordWaterIntake(null, 800, { dailyGoalMl: 1500, todayKey: '2026-12-14' });
  assert.equal(r1.ok, true);
  assert.equal(r1.totalMl, 800);
  assert.equal(r1.goalReached, false);
  assert.equal(r1.justReachedGoal, false);

  const r2 = recordWaterIntake(r1.log, 700, { dailyGoalMl: 1500, todayKey: '2026-12-14' });
  assert.equal(r2.totalMl, 1500);
  assert.equal(r2.goalReached, true);
  assert.equal(r2.justReachedGoal, true);

  // Additional drink on same day does not re-trigger justReachedGoal
  const r3 = recordWaterIntake(r2.log, 250, { dailyGoalMl: 1500, todayKey: '2026-12-14' });
  assert.equal(r3.totalMl, 1750);
  assert.equal(r3.justReachedGoal, false);

  // Next day resets cleanly
  const nextDay = normalizeWaterLog(r3.log, '2026-12-15');
  assert.equal(nextDay.totalMl, 0);
  assert.equal(nextDay.entries.length, 0);

  // Invalid amount rejected
  assert.equal(recordWaterIntake(null, -50).ok, false);
  assert.equal(recordWaterIntake(null, 99999).ok, false);
});

test('companion_stats increments counters safely and evaluates achievement unlocks', () => {
  let stats = normalizeCompanionStats(null);
  assert.equal(stats.chatCount, 0);

  stats = incrementCompanionStat(stats, 'chatCount', 20);
  stats = incrementCompanionStat(stats, 'waterTotalMl', 4200);
  stats = incrementCompanionStat(stats, 'pomodoroDoneCount', 3);
  stats = incrementCompanionStat(stats, 'unknownKey', 5);

  const achievements = evaluateAchievements(stats);
  const byId = Object.fromEntries(achievements.map((a) => [a.id, a]));
  assert.equal(byId.chatterbox.unlocked, true);
  assert.equal(byId.chatterbox.rankIndex, 1); // 20 >= 10 (銅牌)
  assert.equal(byId.hydration_hero.unlocked, true);
  assert.equal(byId.focus_master.unlocked, true);
  assert.equal(byId.ball_champ.unlocked, false);
});

test('ranked achievements, active time XP, Lv.999 cap, and StatsManager callbacks work accurately', () => {
  // 驗證 5 階排位與大師滿階
  const highStats = normalizeCompanionStats({
    laserCatchCount: 650, // >= 600 (大師 5 階)
    activeMinutes: 125    // 125 * 5 = 625 XP
  });
  const achs = evaluateAchievements(highStats);
  const laser = achs.find((a) => a.id === 'laser_hunter');
  assert.equal(laser.rankIndex, 5);
  assert.equal(laser.rankLabel, '大師');
  assert.equal(laser.isMaxRank, true);
  assert.equal(laser.earnedXp, 80 + 180 + 360 + 700 + 1400);

  const prog = computeLevelProgress(highStats);
  assert.equal(prog.activeTimeXp, 125 * XP_PER_ACTIVE_MINUTE);
  assert.equal(prog.achievementXp, laser.earnedXp);
  assert.equal(prog.totalXp, prog.activeTimeXp + prog.achievementXp);
  assert.ok(prog.level > 1 && prog.level < MAX_LEVEL);
  assert.equal(formatActiveDuration(125), '2 小時 5 分');

  // 驗證等級最高鎖定在 Lv. 999
  const maxProg = computeLevelProgress({ activeMinutes: 10000000 });
  assert.equal(maxProg.level, 999);
  assert.equal(maxProg.isMaxLevel, true);
  assert.equal(maxProg.percent, 100);

  // 驗證 StatsManager 觸發 onRankUp、onLevelUp 與 onStatsUpdated
  const fakePetState = { stats: { laserCatchCount: 9, activeMinutes: 15 }, waterLog: null };
  let savedCount = 0;
  let rankUps = [];
  let levelUps = [];
  let updatedCount = 0;
  const mgr = createStatsManager({
    getPetState: () => fakePetState,
    savePetState: () => { savedCount++; },
    onRankUp: (list) => { rankUps = list; },
    onLevelUp: (info) => { levelUps.push(info); },
    onStatsUpdated: () => { updatedCount++; }
  });

  // 第 10 次紅點解鎖銅牌 (+80 XP)，原本 15*5=75 XP -> 155 XP 升至 Lv.2
  const res = mgr.record('laserCatchCount', 1);
  assert.equal(savedCount, 1);
  assert.equal(updatedCount, 1);
  assert.equal(res.rankedUp.length, 1);
  assert.equal(rankUps[0].id, 'laser_hunter');
  assert.equal(rankUps[0].rankIndex, 1);
  assert.equal(levelUps.length, 1);
  assert.equal(levelUps[0].from, 1);
  assert.equal(levelUps[0].to, 2);
});

test('timer_engine supports Pomodoro countdown, pause/resume, finish, and Stopwatch with laps', () => {
  let now = 10000;
  const engine = createTimerEngine(() => now);

  assert.equal(formatCountdownMs(65000), '01:05');
  assert.equal(formatStopwatchMs(12340), '00:12.3');

  // Pomodoro 2 min
  engine.startPomodoro(2, now);
  now += 30000;
  let snap = engine.getSnapshot(now);
  assert.equal(snap.mode, 'pomodoro');
  assert.equal(snap.display, '01:30');
  assert.equal(snap.finished, false);

  // Pause for 60s -> remaining does not change
  engine.togglePause(now);
  now += 60000;
  snap = engine.getSnapshot(now);
  assert.equal(snap.running, false);
  assert.equal(snap.display, '01:30');

  // Resume and finish
  engine.togglePause(now);
  now += 90000;
  snap = engine.getSnapshot(now);
  assert.equal(snap.finished, true);
  assert.equal(snap.display, '00:00');

  // Stopwatch + lap + reset
  engine.startStopwatch(now);
  now += 5400;
  const lap1 = engine.lap(now);
  assert.equal(lap1.display, '00:05.4');
  assert.equal(engine.getSnapshot(now).display, '00:05.4');

  engine.reset(now);
  assert.equal(engine.getSnapshot(now).running, false);
  assert.equal(engine.getSnapshot(now).display, '00:00.0');
});
