const { defaultScheduler } = require('../../../utils/scheduler');

let deps = {};
let activeMoveInterval = null;
let activeMoveForced = false;
let isSnoozing = false;
let isPausedByMenu = false;
let isPausedByFocus = false;
let isPausedByOutfit = false;
let isPausedByAgentHub = false;
let isPausedByWatchCursor = false;
let isPausedByWaterCard = false;
let isPausedByPetting = false;

const DEFAULT_WANDER_SETTINGS = {
  enableWandering: true,
  wanderFrequency: 'normal',
  wanderSpeed: 2.5,
  wanderRange: 'medium'
};

const WANDER_FREQUENCY_PRESETS = {
  rare: { intervalMs: 6000, chance: 0.2 },
  normal: { intervalMs: 3000, chance: 0.4 },
  active: { intervalMs: 2200, chance: 0.65 }
};

const WANDER_RANGE_PRESETS = {
  small: { rangeX: 160, rangeY: 60, longRoamChance: 0, horizontalOnly: false, stayInCurrentDisplay: true },
  medium: { rangeX: 300, rangeY: 100, longRoamChance: 0, horizontalOnly: false, stayInCurrentDisplay: true },
  wide: { rangeX: 900, rangeY: 320, longRoamChance: 0.15, horizontalOnly: false, stayInCurrentDisplay: false },
  horizontal: { rangeX: 420, rangeY: 0, longRoamChance: 0, horizontalOnly: true, stayInCurrentDisplay: true }
};

function resolveWanderConfig(settings = {}) {
  const enableWandering = settings.enableWandering !== false;
  const frequencyKey = Object.prototype.hasOwnProperty.call(WANDER_FREQUENCY_PRESETS, settings.wanderFrequency)
    ? settings.wanderFrequency
    : DEFAULT_WANDER_SETTINGS.wanderFrequency;
  const rangeKey = Object.prototype.hasOwnProperty.call(WANDER_RANGE_PRESETS, settings.wanderRange)
    ? settings.wanderRange
    : DEFAULT_WANDER_SETTINGS.wanderRange;

  const rawSpeed = Number(settings.wanderSpeed);
  const wanderSpeed = Number.isFinite(rawSpeed)
    ? Math.max(1.0, Math.min(5.0, Math.round(rawSpeed * 10) / 10))
    : DEFAULT_WANDER_SETTINGS.wanderSpeed;

  return {
    enableWandering,
    wanderFrequency: frequencyKey,
    frequencyPreset: WANDER_FREQUENCY_PRESETS[frequencyKey],
    wanderSpeed,
    wanderRange: rangeKey,
    rangePreset: WANDER_RANGE_PRESETS[rangeKey]
  };
}

function getWanderConfig() {
  const state = typeof deps.getPetState === 'function' ? deps.getPetState() : null;
  return resolveWanderConfig(state?.settings || {});
}

function stopCurrentWalk() {
  if (activeMoveInterval) {
    clearInterval(activeMoveInterval);
    activeMoveInterval = null;
  }
  activeMoveForced = false;
  if (deps.kiwi) {
    deps.kiwi.classList.remove('walking');
  }
  if (typeof deps.getCurrentAction === 'function' && deps.getCurrentAction() === 'moving') {
    if (typeof deps.setCurrentAction === 'function') {
      deps.setCurrentAction('idle');
    }
  }
}

function init(dependencies) {
  deps = dependencies || {};
  startWanderingLoop();
}

function setSnoozing(val) {
  isSnoozing = !!val;
}

function getIsSnoozing() {
  return isSnoozing;
}

function setMenuPaused(val) {
  isPausedByMenu = Boolean(val);
  if (isPausedByMenu && activeMoveInterval && !activeMoveForced) {
    stopCurrentWalk();
  }
}

function setFocusPaused(val) {
  isPausedByFocus = Boolean(val);
  if (isPausedByFocus && activeMoveInterval && !activeMoveForced) {
    stopCurrentWalk();
  }
}

function setOutfitPaused(val) {
  isPausedByOutfit = Boolean(val);
  if (isPausedByOutfit && activeMoveInterval && !activeMoveForced) {
    stopCurrentWalk();
  }
}

function setAgentHubPaused(val) {
  isPausedByAgentHub = Boolean(val);
  if (isPausedByAgentHub && activeMoveInterval && !activeMoveForced) {
    stopCurrentWalk();
  }
}

function setWatchCursorPaused(val) {
  isPausedByWatchCursor = Boolean(val);
  if (isPausedByWatchCursor && activeMoveInterval && !activeMoveForced) {
    stopCurrentWalk();
  }
}

function setWaterCardPaused(val) {
  isPausedByWaterCard = Boolean(val);
  if (isPausedByWaterCard && activeMoveInterval && !activeMoveForced) {
    stopCurrentWalk();
  }
}

function setPettingPaused(val) {
  isPausedByPetting = Boolean(val);
  if (isPausedByPetting && activeMoveInterval && !activeMoveForced) {
    stopCurrentWalk();
  }
}

function getCurrentDisplayInfo(ipcRenderer) {
  if (ipcRenderer && typeof ipcRenderer.sendSync === 'function') {
    try {
      const info = ipcRenderer.sendSync('get-cursor-pos');
      if (info && info.windowWorkArea) {
        return {
          workArea: info.windowWorkArea,
          windowBounds: info.windowBounds || null
        };
      }
    } catch (_) {
      // fallback to window.screen
    }
  }
  const screenAvailTop = (typeof window !== 'undefined' && window.screen && window.screen.availTop) || 0;
  const screenAvailLeft = (typeof window !== 'undefined' && window.screen && window.screen.availLeft) || 0;
  const screenAvailWidth = (typeof window !== 'undefined' && window.screen && window.screen.availWidth) || 1920;
  const screenAvailHeight = (typeof window !== 'undefined' && window.screen && window.screen.availHeight) || 1080;
  return {
    workArea: {
      x: screenAvailLeft,
      y: screenAvailTop,
      width: screenAvailWidth,
      height: screenAvailHeight
    },
    windowBounds: null
  };
}

const CENTER_ZONE = {
  minNx: 0.28,
  maxNx: 0.72,
  minNy: 0.18,
  maxNy: 0.76,
  weight: 0.42
};

/**
 * 計算候選點在可用工作區內的空間權重：
 * - 四周外圍（左緣、右緣、頂緣、工作列上方）權重 1.0，維持左右上下均衡
 * - 正中央核心干擾區權重 0.42（仍會自然路過，但不會過度聚集在視線中心）
 */
function getZoneWeight(tx, ty, bounds) {
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const nx = Math.max(0, Math.min(1, (tx - bounds.minX) / spanX));
  const ny = Math.max(0, Math.min(1, (ty - bounds.minY) / spanY));
  const inCenterX = nx >= CENTER_ZONE.minNx && nx <= CENTER_ZONE.maxNx;
  const inCenterY = ny >= CENTER_ZONE.minNy && ny <= CENTER_ZONE.maxNy;
  return (inCenterX && inCenterY) ? CENTER_ZONE.weight : 1.0;
}

/**
 * 均衡空間加權隨機漫步目標選擇器：
 * 1. 透過多候選點加權抽選，讓外圍各區分佈更均衡並降低正中央過度聚集機率
 * 2. 消除舊版「貼邊即強踢 150px 回中心」造成的向心偏誤，改為柔和防原地停滯
 */
function pickBalancedWanderTarget({
  x,
  y,
  minX,
  maxX,
  minY,
  maxY,
  rangeX,
  rangeY,
  horizontalOnly = false,
  scale = 1,
  randomFn = Math.random
}) {
  const bounds = { minX, maxX, minY, maxY };
  const candidateCount = 6;
  const candidates = [];
  let totalWeight = 0;

  for (let i = 0; i < candidateCount; i += 1) {
    const moveX = (randomFn() - 0.5) * rangeX;
    const moveY = horizontalOnly ? 0 : (randomFn() - 0.5) * rangeY;
    let tx = Math.max(minX, Math.min(x + moveX, maxX));
    let ty = horizontalOnly ? Math.max(minY, Math.min(y, maxY)) : Math.max(minY, Math.min(y + moveY, maxY));

    // 若貼近邊界導致本次位移過小，僅給柔和的短距防停滯步距，不猛踢回中心
    const dist = Math.hypot(tx - x, ty - y);
    if (dist < 24 * scale) {
      const nudgeX = (45 + randomFn() * 50) * scale;
      tx = (x - minX > maxX - x) ? x - nudgeX : x + nudgeX;
      tx = Math.max(minX, Math.min(tx, maxX));
      if (!horizontalOnly && rangeY > 0) {
        const nudgeY = (randomFn() - 0.5) * Math.min(rangeY, 70 * scale);
        ty = Math.max(minY, Math.min(y + nudgeY, maxY));
      }
    }

    const weight = getZoneWeight(tx, ty, bounds);
    candidates.push({ targetX: tx, targetY: ty, weight });
    totalWeight += weight;
  }

  let pick = randomFn() * totalWeight;
  for (const c of candidates) {
    pick -= c.weight;
    if (pick <= 0) {
      return { targetX: c.targetX, targetY: c.targetY };
    }
  }
  const last = candidates[candidates.length - 1];
  return { targetX: last.targetX, targetY: last.targetY };
}

function getWanderBounds(displayInfo, stayInCurrentDisplay) {
  const wa = displayInfo.workArea;
  const winWidth = (displayInfo.windowBounds && displayInfo.windowBounds.width) || 320;
  if (stayInCurrentDisplay) {
    // 嚴格鎖定在目前螢幕工作區內，避免視窗邊緣跨入相鄰螢幕而被系統切到另一個螢幕
    const minX = wa.x;
    const maxX = Math.max(minX, wa.x + wa.width - winWidth);
    const minY = wa.y - 310;
    const maxY = Math.max(minY, wa.y + wa.height - 520);
    return { minX, maxX, minY, maxY };
  }
  const minX = wa.x - 20;
  const maxX = Math.max(minX, wa.x + wa.width - 230);
  const minY = wa.y - 330;
  const maxY = Math.max(minY, wa.y + wa.height - 520);
  return { minX, maxX, minY, maxY };
}

function performWalk(options = {}) {
  try {
    const {
      laser,
      getCurrentAction,
      setCurrentAction,
      kiwi,
      getIsWorking,
      chatBubble,
      chatInput,
      getRealWindowPos,
      getResolutionScale,
      ipcRenderer,
      setWindowPos
    } = deps;

    const config = getWanderConfig();

    if (laser && typeof laser.getIsLaserGameActive === 'function' && laser.getIsLaserGameActive()) return false;
    if (kiwi && kiwi.classList.contains('sleeping')) return false;
    if (typeof getIsWorking === 'function' && getIsWorking()) return false;

    // 非強制走動時，若關閉自由散步或正在說話／輸入／右鍵選單開啟／專注陪伴／稍後提醒待命中則暫緩
    if (!options.force) {
      if (!config.enableWandering) return false;
      if (isPausedByMenu || isPausedByFocus || isPausedByOutfit || isPausedByAgentHub || isPausedByWatchCursor || isPausedByWaterCard || isPausedByPetting) return false;
      if (isSnoozing) return false;
      if (typeof getCurrentAction === 'function' && getCurrentAction() !== 'idle') return false;
      if (chatBubble && chatBubble.style.display === 'block') return false;
      if (chatInput && chatInput.style.display === 'block') return false;
    }

    // 取消前一段尚未結束的走動計時器，避免重疊位移
    if (activeMoveInterval) {
      clearInterval(activeMoveInterval);
      activeMoveInterval = null;
    }

    const currentPos = typeof getRealWindowPos === 'function' ? getRealWindowPos() : { x: 0, y: 0 };
    let x = currentPos.x;
    let y = currentPos.y;

    const scale = typeof getResolutionScale === 'function' ? getResolutionScale() : 1;
    let targetX, targetY;

    const displayInfo = getCurrentDisplayInfo(ipcRenderer);
    const stayInCurrentDisplay = Boolean(config.rangePreset && config.rangePreset.stayInCurrentDisplay);
    const { minX, maxX, minY, maxY } = getWanderBounds(displayInfo, stayInCurrentDisplay);

    if (options.targetX !== undefined && options.targetY !== undefined) {
      targetX = Math.max(minX, Math.min(options.targetX, maxX));
      targetY = Math.max(minY, Math.min(options.targetY, maxY));
    } else {
      const rp = config.rangePreset;
      let rangeX = (options.rangeX !== undefined ? options.rangeX : rp.rangeX) * scale;
      let rangeY = (options.rangeY !== undefined ? options.rangeY : rp.rangeY) * scale;

      if (options.guaranteedDistance) {
        // 保證有一段清晰明顯的走動位移 (至少 120px ~ 270px)
        const signX = Math.random() < 0.5 ? -1 : 1;
        const moveX = signX * (120 + Math.random() * 150) * scale;
        const moveY = rp.horizontalOnly ? 0 : (Math.random() - 0.5) * 60 * scale;
        targetX = Math.max(minX, Math.min(x + moveX, maxX));
        targetY = Math.max(minY, Math.min(y + moveY, maxY));
        if (Math.abs(targetX - x) < 30 * scale) {
          targetX = (x - minX > maxX - x) ? x - 120 * scale : x + 120 * scale;
          targetX = Math.max(minX, Math.min(targetX, maxX));
        }
      } else {
        if (rp.longRoamChance > 0 && Math.random() < rp.longRoamChance) {
          rangeX = 1500 * scale;
          rangeY = rp.horizontalOnly ? 0 : 500 * scale;
        }
        const picked = pickBalancedWanderTarget({
          x,
          y,
          minX,
          maxX,
          minY,
          maxY,
          rangeX,
          rangeY,
          horizontalOnly: Boolean(rp.horizontalOnly),
          scale
        });
        targetX = picked.targetX;
        targetY = picked.targetY;
      }
    }

    const direction = (targetX < x) ? -1 : 1;
    const kiwiWrapper = typeof document !== 'undefined' ? document.getElementById('kiwi-wrapper') : null;
    if (kiwiWrapper) {
      kiwiWrapper.style.setProperty('--flip', direction);
    }

    if (kiwi) {
      kiwi.classList.remove('jumping');
      kiwi.classList.add('walking');
    }
    if (setCurrentAction) setCurrentAction('moving');

    const dx = targetX - x;
    const dy = targetY - y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const baseSpeed = options.speed !== undefined ? options.speed : config.wanderSpeed;
    const stepSpeed = baseSpeed * scale;
    const steps = Math.max(10, Math.round(distance / stepSpeed));

    let currentStep = 0;
    const stepX = dx / steps;
    const stepY = dy / steps;
    activeMoveForced = Boolean(options.force);

    activeMoveInterval = setInterval(() => {
      if (typeof getCurrentAction === 'function' && getCurrentAction() !== 'moving') {
        clearInterval(activeMoveInterval);
        activeMoveInterval = null;
        activeMoveForced = false;
        if (kiwi) kiwi.classList.remove('walking');
        return;
      }

      x += stepX;
      y += stepY;
      if (ipcRenderer && typeof ipcRenderer.send === 'function') {
        ipcRenderer.send('window-move', Math.round(x), Math.round(y));
      }
      if (typeof setWindowPos === 'function') {
        setWindowPos(x, y);
      }
      currentStep++;

      if (currentStep >= steps) {
        clearInterval(activeMoveInterval);
        activeMoveInterval = null;
        activeMoveForced = false;
        x = targetX;
        y = targetY;
        if (typeof setWindowPos === 'function') setWindowPos(x, y);
        if (kiwi) kiwi.classList.remove('walking');
        if (typeof getCurrentAction === 'function' && getCurrentAction() === 'moving') {
          if (setCurrentAction) setCurrentAction('idle');
        }
        if (typeof options.onComplete === 'function') options.onComplete();
      }
    }, 16);

    return true;
  } catch (e) {
    console.error('Error in performWalk:', e);
    return false;
  }
}

function triggerWalk(options = {}) {
  isSnoozing = false; // 正常行走時解除稍後狀態
  return performWalk({ force: true, guaranteedDistance: true, ...options });
}

function walkToCorner(options = {}) {
  const { getRealWindowPos, ipcRenderer } = deps;
  const currentPos = typeof getRealWindowPos === 'function' ? getRealWindowPos() : { x: 0, y: 0 };

  const displayInfo = getCurrentDisplayInfo(ipcRenderer);
  const { minX, maxX, maxY } = getWanderBounds(displayInfo, true);

  // 決定最靠近的底部角落 (左下角或右下角)
  const midX = (minX + maxX) / 2;
  const cornerX = (currentPos.x > midX) ? maxX : minX;
  const cornerY = maxY;

  isSnoozing = true;
  return performWalk({
    force: true,
    targetX: cornerX,
    targetY: cornerY,
    speed: 3.0, // 稍微輕快俐落地走向角落
    ...options
  });
}

function startWanderingLoop() {
  defaultScheduler.unregister('pet:wandering-loop');

  const config = getWanderConfig();
  if (!config.enableWandering) {
    // 關閉自由散步時，若正在自主散步中則立即停下（不中斷鬧鐘等強制走動）
    if (activeMoveInterval && !activeMoveForced) {
      stopCurrentWalk();
    }
    return;
  }

  const { intervalMs, chance } = config.frequencyPreset;
  defaultScheduler.register(
    'pet:wandering-loop',
    () => {
      try {
        const liveConfig = getWanderConfig();
        if (!liveConfig.enableWandering || isPausedByMenu || isPausedByFocus || isPausedByOutfit || isPausedByAgentHub || isPausedByWatchCursor || isPausedByWaterCard || isPausedByPetting) return;
        const { getCurrentAction } = deps;
        if (typeof getCurrentAction === 'function' && getCurrentAction() !== 'idle') return;

        if (Math.random() < chance) {
          performWalk();
        }
      } catch (e) {
        require('fs').writeFileSync('err_wandering.log', e.stack);
      }
    },
    { intervalMs, description: '寵物自由散步週期觸發' }
  );
}

function refreshConfig() {
  startWanderingLoop();
}

function destroy() {
  isPausedByMenu = false;
  isPausedByFocus = false;
  isPausedByOutfit = false;
  isPausedByAgentHub = false;
  isPausedByWatchCursor = false;
  isPausedByWaterCard = false;
  isPausedByPetting = false;
  defaultScheduler.unregister('pet:wandering-loop');
  stopCurrentWalk();
}

module.exports = {
  init,
  refreshConfig,
  destroy,
  stopCurrentWalk,
  triggerWalk,
  walkToCorner,
  setSnoozing,
  getIsSnoozing,
  setMenuPaused,
  setFocusPaused,
  setOutfitPaused,
  setAgentHubPaused,
  setWatchCursorPaused,
  setWaterCardPaused,
  setPettingPaused,
  resolveWanderConfig,
  getWanderBounds,
  getZoneWeight,
  pickBalancedWanderTarget,
  CENTER_ZONE,
  DEFAULT_WANDER_SETTINGS,
  WANDER_FREQUENCY_PRESETS,
  WANDER_RANGE_PRESETS
};
