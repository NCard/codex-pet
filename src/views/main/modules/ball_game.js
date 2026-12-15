/**
 * Wiki Wiki 追球小遊戲控制器 (ball_game.js)
 * 流程：
 * 1. 開啟全螢幕透明球視窗，將彈射球放在 Wiki Wiki 身旁。
 * 2. 使用者按住球往反方向拖曳彈射，球飛出彈跳並漸停。
 * 3. 球停止後，Wiki Wiki 立刻轉身奔跑去撿球。
 * 4. 抵達球的位置後，Wiki Wiki 興奮跳躍、冒愛心、恢復 MP (+12) 並說出開心台詞，接著重新把球放在身邊繼續玩！
 */

const { rollStatRecoveryAmount } = require('./status_hud');
const { incrementCompanionStat } = require('../../../utils/companion_stats');

const FETCH_MP_REWARD = 12;
const FETCH_MP_SPREAD = 3; // 每次撿球回復 9~15 點 MP
const IDLE_TIMEOUT_MS = 60000;

const EXCITED_LINES = [
  (n, gain) => `🎾 撿到了！好耶！（第 ${n} 次）再丟一次嘛～心情 +${gain} ✨`,
  (n, gain) => `🏃‍♂️ 咻一下就追到了！你丟得超準（第 ${n} 次），心情 +${gain} 🥝💛`,
  (n, gain) => `🎉 耶呼！球球回來了（第 ${n} 次）！超好玩的，心情 +${gain} 🌟`,
  (n, gain) => `✨ 完美接殺！我跑得很快吧（第 ${n} 次）？心情 +${gain} 🐾`
];

function resolveBallGazePose(dy, { upThreshold = -55, downThreshold = 55 } = {}) {
  if (dy < upThreshold) {
    return { action: 'ball-look-up', sprite: '../../../assets/images/kiwi_curious.png' };
  }
  if (dy > downThreshold) {
    return { action: 'ball-look-down', sprite: '../../../assets/images/kiwi_look_down.png' };
  }
  return { action: 'ball-look-level', sprite: '../../../assets/images/kiwi.png' };
}

function init({
  ipcRenderer,
  kiwi,
  petState,
  savePetState,
  showTempBubble,
  getRealWindowPos,
  physics,
  laser,
  setCurrentAction,
  getCurrentAction,
  setWindowPos,
  onStatIncrement
} = {}) {
  let isActive = false;
  let score = 0;
  let chaseTarget = null;
  let animFrame = null;
  let idleTimer = null;
  let respawnTimer = null;
  let lookTurnTimer = null;
  let launchDashTimer = null;
  let hasPreExcited = false;
  let lastTurnAt = 0;

  function clearTimers() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (respawnTimer) {
      clearTimeout(respawnTimer);
      respawnTimer = null;
    }
    if (lookTurnTimer) {
      clearTimeout(lookTurnTimer);
      lookTurnTimer = null;
    }
    if (launchDashTimer) {
      clearTimeout(launchDashTimer);
      launchDashTimer = null;
    }
    if (animFrame) {
      cancelAnimationFrame(animFrame);
      animFrame = null;
    }
  }

  function applyCuriousPose() {
    if (typeof setCurrentAction === 'function') setCurrentAction('ball');
    const kiwiImg = document.getElementById('kiwi-img');
    if (kiwiImg && getCurrentAction() !== 'sleeping') {
      kiwiImg.src = '../../../assets/images/kiwi_curious.png';
    }
  }

  function triggerPreChaseExcitement(targetX) {
    if (hasPreExcited) return;
    hasPreExcited = true;
    const c = getKiwiScreenCenter();
    const wrapper = document.getElementById('kiwi-wrapper');
    if (wrapper && typeof targetX === 'number' && Math.abs(targetX - c.centerX) > 12) {
      wrapper.style.setProperty('--flip', targetX < c.centerX ? -1 : 1);
    }
    if (typeof setCurrentAction === 'function') setCurrentAction('ball-excited');
    const kiwiImg = document.getElementById('kiwi-img');
    if (kiwiImg && getCurrentAction() !== 'sleeping') {
      kiwiImg.src = '../../../assets/images/kiwi_happy.png';
    }
    kiwi.classList.add('jumping');
    setTimeout(() => { kiwi.classList.remove('jumping'); }, 260);
  }

  function resetIdleTimeout() {
    if (idleTimer) clearTimeout(idleTimer);
    if (!isActive) return;
    idleTimer = setTimeout(() => {
      if (isActive) {
        toggleBallGame(false);
        if (typeof showTempBubble === 'function') {
          showTempBubble('🎾 玩累了先休息一下，想再丟球隨時叫我喔～🥝', 3800);
        }
      }
    }, IDLE_TIMEOUT_MS);
  }

  function getKiwiScreenCenter() {
    const winPos = typeof getRealWindowPos === 'function' ? getRealWindowPos() : { x: 0, y: 0 };
    const rect = kiwi && typeof kiwi.getBoundingClientRect === 'function'
      ? kiwi.getBoundingClientRect()
      : { left: 140, top: 180, width: 120, height: 120 };
    return {
      winX: winPos.x,
      winY: winPos.y,
      offsetX: rect.left + rect.width / 2,
      offsetY: rect.top + rect.height / 2,
      centerX: winPos.x + rect.left + rect.width / 2,
      centerY: winPos.y + rect.top + rect.height / 2
    };
  }

  function getSpawnPosNearKiwi() {
    const c = getKiwiScreenCenter();
    const flip = parseInt(document.getElementById('kiwi-wrapper')?.style.getPropertyValue('--flip'), 10) || 1;
    return {
      screenX: Math.round(c.centerX + (flip >= 0 ? 92 : -92)),
      screenY: Math.round(c.centerY + 12)
    };
  }

  function triggerExcitedCelebration() {
    score += 1;
    const mpGain = rollStatRecoveryAmount(FETCH_MP_REWARD, FETCH_MP_SPREAD);
    const prevMood = typeof petState.mood === 'number' ? petState.mood : 100;
    petState.mood = Math.min(100, prevMood + mpGain);
    if (typeof onStatIncrement === 'function') {
      onStatIncrement('ballCatchCount', 1);
    } else {
      petState.stats = incrementCompanionStat(petState.stats, 'ballCatchCount', 1);
      if (typeof savePetState === 'function') savePetState();
    }

    kiwi.classList.remove('kiwi-chasing', 'walking');
    kiwi.classList.add('jumping');

    const heart = document.getElementById('kiwi-heart');
    if (heart) {
      heart.style.display = 'block';
      heart.style.animation = 'none';
      void heart.offsetHeight;
      heart.style.animation = 'floatHeart 1s ease-out forwards';
      setTimeout(() => { heart.style.display = 'none'; }, 1000);
    }

    const kiwiImg = document.getElementById('kiwi-img');
    if (kiwiImg && getCurrentAction() !== 'sleeping') {
      kiwiImg.src = '../../../assets/images/kiwi_happy.png';
      setTimeout(() => {
        if (getCurrentAction() !== 'sleeping') {
          kiwiImg.src = '../../../assets/images/kiwi.png';
        }
      }, 1100);
    }

    ipcRenderer.send('ball-overlay-command', {
      type: 'ball-picked-up',
      score,
      burstText: `✨ +${mpGain} MP`
    });

    const lineFn = EXCITED_LINES[(score - 1) % EXCITED_LINES.length];
    if (typeof showTempBubble === 'function') {
      showTempBubble(lineFn(score, mpGain), 4000);
    }

    setTimeout(() => {
      kiwi.classList.remove('jumping');
    }, 560);

    if (respawnTimer) clearTimeout(respawnTimer);
    respawnTimer = setTimeout(() => {
      respawnTimer = null;
      if (!isActive) return;
      hasPreExcited = false;
      applyCuriousPose();
      const nextSpawn = getSpawnPosNearKiwi();
      ipcRenderer.send('ball-overlay-command', {
        type: 'respawn-ball',
        screenX: nextSpawn.screenX,
        screenY: nextSpawn.screenY
      });
    }, 850);
  }

  function chaseLoop() {
    if (!isActive || !chaseTarget) {
      animFrame = null;
      return;
    }

    const currentAction = typeof getCurrentAction === 'function' ? getCurrentAction() : 'ball';
    if (currentAction === 'sleeping' || (physics && physics.getIsDragging && physics.getIsDragging())) {
      animFrame = requestAnimationFrame(chaseLoop);
      return;
    }

    const c = getKiwiScreenCenter();
    const dx = chaseTarget.screenX - c.centerX;
    const dy = chaseTarget.screenY - c.centerY;
    const dist = Math.hypot(dx, dy);

    const wrapper = document.getElementById('kiwi-wrapper');
    if (wrapper && Math.abs(dx) > 4) {
      wrapper.style.setProperty('--flip', dx < 0 ? -1 : 1);
    }

    if (dist <= 52) {
      chaseTarget = null;
      animFrame = null;
      triggerExcitedCelebration();
      return;
    }

    kiwi.classList.add('kiwi-chasing', 'walking');
    if (typeof setCurrentAction === 'function') setCurrentAction('chasing');

    const stepSpeed = Math.min(11.5, Math.max(5.5, dist * 0.08));
    const stepX = (dx / dist) * stepSpeed;
    const stepY = (dy / dist) * stepSpeed;
    const nextWinX = Math.round(c.winX + stepX);
    const nextWinY = Math.round(c.winY + stepY);

    if (nextWinX !== c.winX || nextWinY !== c.winY) {
      ipcRenderer.send('window-move', nextWinX, nextWinY);
      if (typeof setWindowPos === 'function') setWindowPos(nextWinX, nextWinY);
    }

    animFrame = requestAnimationFrame(chaseLoop);
  }

  function handleBallEvent(payload = {}) {
    if (!isActive || !payload) return;
    resetIdleTimeout();

    if (payload.type === 'exit-requested') {
      toggleBallGame(false);
      return;
    }

    if (payload.type === 'ball-launched') {
      hasPreExcited = false;
      applyCuriousPose();
      return;
    }

    if (payload.type === 'ball-moved') {
      if (typeof payload.screenX !== 'number') return;
      const targetX = payload.screenX;
      const targetY = typeof payload.screenY === 'number' ? payload.screenY : null;
      if (lookTurnTimer) clearTimeout(lookTurnTimer);
      // 帶一點可愛的 150ms 視覺反應延遲：同步追蹤球的左右方向與上／平／下三段視線
      lookTurnTimer = setTimeout(() => {
        lookTurnTimer = null;
        if (!isActive || chaseTarget || hasPreExcited) return;
        const now = Date.now();
        const c = getKiwiScreenCenter();
        const dx = targetX - c.centerX;
        const wrapper = document.getElementById('kiwi-wrapper');
        if (wrapper && Math.abs(dx) > 48 && now - lastTurnAt >= 280) {
          const nextFlip = dx < 0 ? '-1' : '1';
          if (wrapper.style.getPropertyValue('--flip') !== nextFlip) {
            wrapper.style.setProperty('--flip', nextFlip);
            lastTurnAt = now;
          }
        }
        if (targetY !== null) {
          const dy = targetY - c.centerY;
          const gaze = resolveBallGazePose(dy);
          if (typeof setCurrentAction === 'function') setCurrentAction(gaze.action);
          const kiwiImg = document.getElementById('kiwi-img');
          if (kiwiImg && getCurrentAction() !== 'sleeping') {
            kiwiImg.src = gaze.sprite;
          }
        }
      }, 150);
      return;
    }

    if (payload.type === 'ball-slowing') {
      // 球快停下前一刻才露出興奮表情並小跳準備衝刺
      triggerPreChaseExcitement(payload.screenX);
      return;
    }

    if (payload.type === 'ball-stopped') {
      const stopTarget = {
        screenX: Number(payload.screenX) || 0,
        screenY: Number(payload.screenY) || 0
      };
      const startDash = () => {
        if (!isActive) return;
        chaseTarget = stopTarget;
        if (animFrame) cancelAnimationFrame(animFrame);
        animFrame = requestAnimationFrame(chaseLoop);
      };

      if (!hasPreExcited) {
        // 若輕推很快停下尚未預熱興奮，停下當下先興奮小跳再衝出
        triggerPreChaseExcitement(stopTarget.screenX);
        if (launchDashTimer) clearTimeout(launchDashTimer);
        launchDashTimer = setTimeout(() => {
          launchDashTimer = null;
          startDash();
        }, 220);
      } else {
        startDash();
      }
    }
  }

  function toggleBallGame(enable) {
    const nextState = typeof enable === 'boolean' ? enable : !isActive;
    if (nextState === isActive) return isActive;
    isActive = nextState;

    if (isActive) {
      if (laser && typeof laser.getIsLaserGameActive === 'function' && laser.getIsLaserGameActive()) {
        laser.toggleLaserGame(false);
      }
      score = 0;
      chaseTarget = null;
      hasPreExcited = false;
      applyCuriousPose();
      const spawn = getSpawnPosNearKiwi();
      ipcRenderer.send('toggle-ball-overlay', true, spawn);
      if (typeof showTempBubble === 'function') {
        showTempBubble('🎾 追球時間到！按住球往反方向拉再放開彈射，我去幫你撿回來～', 4500);
      }
      resetIdleTimeout();
    } else {
      clearTimers();
      chaseTarget = null;
      ipcRenderer.send('toggle-ball-overlay', false);
      kiwi.classList.remove('kiwi-chasing', 'walking', 'jumping');
      if (typeof setCurrentAction === 'function') setCurrentAction('idle');
      if (score > 0 && typeof showTempBubble === 'function') {
        showTempBubble(`🎾 剛剛總共撿了 ${score} 次球，超開心的！下次再一起玩喔～🥝✨`, 3800);
      }
    }
    return isActive;
  }

  if (ipcRenderer && typeof ipcRenderer.on === 'function') {
    ipcRenderer.on('ball-game-event', (_event, payload) => {
      handleBallEvent(payload);
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isActive) {
      toggleBallGame(false);
    }
  });

  return {
    toggleBallGame,
    handleBallEvent,
    getIsActive: () => isActive,
    getScore: () => score,
    FETCH_MP_REWARD
  };
}

module.exports = {
  init,
  resolveBallGazePose,
  FETCH_MP_REWARD
};
