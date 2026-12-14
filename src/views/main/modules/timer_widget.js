/**
 * 桌面迷你計時膠囊控制器 (timer_widget.js)
 * 支援 🍅 番茄鐘倒數與 ⏱️ 碼表計時，顯示於奇異鳥 HUD 下方，平時自動隱藏。
 */

const { createTimerEngine } = require('../../../utils/timer_engine');
const { getUiIconSvg } = require('../../../utils/ui_icons');

function init({
  capsuleEl,
  iconEl,
  timeEl,
  pauseBtn,
  resetBtn,
  stopBtn,
  kiwi,
  kiwiAccessory,
  setIsWorking,
  onPomodoroFinish,
  onStopwatchStart
} = {}) {
  const engine = createTimerEngine();
  let tickTimer = null;

  function render() {
    if (!capsuleEl) return;
    const snap = engine.getSnapshot();
    if (!snap.active) {
      capsuleEl.style.display = 'none';
      capsuleEl.classList.remove('is-pomodoro', 'is-stopwatch', 'is-paused');
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      return;
    }

    capsuleEl.style.display = 'inline-flex';
    capsuleEl.classList.toggle('is-pomodoro', snap.mode === 'pomodoro');
    capsuleEl.classList.toggle('is-stopwatch', snap.mode === 'stopwatch');
    capsuleEl.classList.toggle('is-paused', !snap.running);

    if (iconEl) iconEl.innerHTML = getUiIconSvg(snap.mode === 'pomodoro' ? 'pomodoro' : 'stopwatch', { size: 14 });
    if (timeEl) timeEl.textContent = snap.display;
    if (pauseBtn) {
      pauseBtn.textContent = snap.running ? '⏸' : '▶';
      pauseBtn.title = snap.running ? '暫停' : '繼續';
    }
    if (resetBtn) {
      resetBtn.style.display = snap.mode === 'stopwatch' ? 'inline-flex' : 'none';
    }

    if (snap.mode === 'pomodoro' && snap.finished) {
      const completedMins = snap.totalMinutes || 25;
      stop();
      if (typeof onPomodoroFinish === 'function') {
        onPomodoroFinish(completedMins);
      }
    }
  }

  function ensureTicker(intervalMs) {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(render, intervalMs);
  }

  function startPomodoro(minutes = 25) {
    const snap = engine.startPomodoro(minutes);
    if (typeof setIsWorking === 'function') setIsWorking(true);
    if (kiwiAccessory) {
      kiwiAccessory.innerText = '⏳';
      kiwiAccessory.style.display = 'block';
    }
    render();
    ensureTicker(250);
    return snap;
  }

  function startStopwatch() {
    const snap = engine.startStopwatch();
    if (typeof onStopwatchStart === 'function') onStopwatchStart();
    render();
    ensureTicker(100);
    return snap;
  }

  function togglePause() {
    const snap = engine.togglePause();
    render();
    return snap;
  }

  function reset() {
    const snap = engine.reset();
    render();
    return snap;
  }

  function stop() {
    const prev = engine.getSnapshot();
    engine.stop();
    if (prev.mode === 'pomodoro') {
      if (typeof setIsWorking === 'function') setIsWorking(false);
      if (kiwiAccessory) kiwiAccessory.style.display = 'none';
    }
    if (kiwi && kiwi.classList) {
      kiwi.classList.remove('jumping');
    }
    render();
  }

  if (pauseBtn) {
    pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePause();
    });
  }
  if (resetBtn) {
    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      reset();
    });
  }
  if (stopBtn) {
    stopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stop();
    });
  }

  return {
    startPomodoro,
    startStopwatch,
    togglePause,
    reset,
    stop,
    getSnapshot: () => engine.getSnapshot(),
    destroy: () => {
      if (tickTimer) clearInterval(tickTimer);
      tickTimer = null;
    }
  };
}

module.exports = { init };
