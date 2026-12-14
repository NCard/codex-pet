/**
 * 番茄鐘倒數與碼表純計時引擎 (timer_engine.js)
 * 供桌面迷你計時膠囊共用，純邏輯易於單元測試。
 */

function formatCountdownMs(ms) {
  const clamped = Math.max(0, Math.ceil(Number(ms) / 1000) || 0);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function formatStopwatchMs(ms) {
  const safe = Math.max(0, Math.floor(Number(ms) || 0));
  const totalSecs = Math.floor(safe / 1000);
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const tenths = Math.floor((safe % 1000) / 100);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}.${tenths}`;
}

function createTimerEngine(nowFn = () => Date.now()) {
  let mode = null; // null | 'pomodoro' | 'stopwatch'
  let running = false;
  let totalDurationMs = 0;
  let accumulatedMs = 0;
  let startedAt = 0;
  let laps = [];

  function getElapsedMs(now = nowFn()) {
    if (!mode) return 0;
    return running ? accumulatedMs + Math.max(0, now - startedAt) : accumulatedMs;
  }

  function startPomodoro(minutes = 25, now = nowFn()) {
    const safeMins = Math.max(1, Math.min(180, Math.round(Number(minutes) || 25)));
    mode = 'pomodoro';
    totalDurationMs = safeMins * 60 * 1000;
    accumulatedMs = 0;
    startedAt = now;
    running = true;
    laps = [];
    return getSnapshot(now);
  }

  function startStopwatch(now = nowFn()) {
    mode = 'stopwatch';
    totalDurationMs = 0;
    accumulatedMs = 0;
    startedAt = now;
    running = true;
    laps = [];
    return getSnapshot(now);
  }

  function togglePause(now = nowFn()) {
    if (!mode) return getSnapshot(now);
    if (running) {
      accumulatedMs += Math.max(0, now - startedAt);
      running = false;
    } else {
      startedAt = now;
      running = true;
    }
    return getSnapshot(now);
  }

  function reset(now = nowFn()) {
    if (!mode) return getSnapshot(now);
    accumulatedMs = 0;
    startedAt = now;
    laps = [];
    if (mode === 'stopwatch') {
      running = false;
    } else {
      running = true;
    }
    return getSnapshot(now);
  }

  function lap(now = nowFn()) {
    if (mode !== 'stopwatch') return null;
    const elapsed = getElapsedMs(now);
    const entry = { index: laps.length + 1, elapsedMs: elapsed, display: formatStopwatchMs(elapsed) };
    laps = [...laps.slice(-19), entry];
    return entry;
  }

  function stop() {
    mode = null;
    running = false;
    totalDurationMs = 0;
    accumulatedMs = 0;
    startedAt = 0;
    laps = [];
    return getSnapshot();
  }

  function getSnapshot(now = nowFn()) {
    if (!mode) {
      return { active: false, mode: null, running: false, elapsedMs: 0, remainingMs: 0, finished: false, display: '00:00', laps: [] };
    }
    const elapsedMs = getElapsedMs(now);
    if (mode === 'pomodoro') {
      const remainingMs = Math.max(0, totalDurationMs - elapsedMs);
      const finished = remainingMs <= 0;
      return {
        active: true,
        mode: 'pomodoro',
        running: running && !finished,
        totalMinutes: Math.round(totalDurationMs / 60000),
        elapsedMs,
        remainingMs,
        finished,
        display: formatCountdownMs(remainingMs),
        laps: []
      };
    }
    return {
      active: true,
      mode: 'stopwatch',
      running,
      elapsedMs,
      remainingMs: 0,
      finished: false,
      display: formatStopwatchMs(elapsedMs),
      laps: [...laps]
    };
  }

  return {
    startPomodoro,
    startStopwatch,
    togglePause,
    reset,
    lap,
    stop,
    getSnapshot
  };
}

module.exports = {
  formatCountdownMs,
  formatStopwatchMs,
  createTimerEngine
};
