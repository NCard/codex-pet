const { getDialogue } = require('../../../utils/dialogues');
const { rollStatRecoveryAmount } = require('./status_hud');
const { incrementCompanionStat } = require('../../../utils/companion_stats');

let petScore = 0;
let lastPetTime = 0;
let pettingTimeout = null;
let waitingIdleTimer = null;
let isPetting = false;

// 免開選單直接來回揉頭偵測
let rubReversals = 0;
let segX = 0;
let segY = 0;
const MIN_RUB_SEGMENT_PX = 22;
const DIRECT_RUB_REVERSALS = 4;
const DIRECT_RUB_DISTANCE = 420;
const MODE_PET_DISTANCE = 300;

// 狀態控制：可透過右鍵「摸摸」進入等待模式，或平常直接來回輕撫觸發
let isWaitingForPet = false;
let petCount = 0;
let kiwiRef = null;
let onPettingStateChangeRef = null;

const PARTICLE_SETS = [
  ['❤️', '✨'],
  ['❤️', '💕', '✨'],
  ['💖', '💕', '❤️', '✨', '♪']
];

function setPettingVisualState(active) {
  if (kiwiRef && kiwiRef.classList) {
    kiwiRef.classList.toggle('is-petting-ready', Boolean(active));
  }
  if (typeof onPettingStateChangeRef === 'function') {
    onPettingStateChangeRef(Boolean(active));
  }
}

function clearWaitingIdleTimer() {
  if (waitingIdleTimer) {
    clearTimeout(waitingIdleTimer);
    waitingIdleTimer = null;
  }
}

function resetRubTracking() {
  petScore = 0;
  rubReversals = 0;
  segX = 0;
  segY = 0;
}

function stopPettingMode() {
  isWaitingForPet = false;
  petCount = 0;
  resetRubTracking();
  clearWaitingIdleTimer();
  setPettingVisualState(false);
}

function startPettingMode() {
  isWaitingForPet = true;
  petCount = 0;
  resetRubTracking();
  setPettingVisualState(true);
  clearWaitingIdleTimer();
  // 若 15 秒未撫摸則自動結束等待模式，避免角色一直停住
  waitingIdleTimer = setTimeout(() => {
    if (isWaitingForPet && !isPetting) {
      stopPettingMode();
    }
  }, 15000);
}

function spawnPetParticles(kiwi, event, comboLevel = 1) {
  if (!kiwi || typeof document === 'undefined') return;
  const setIdx = Math.min(PARTICLE_SETS.length - 1, Math.max(0, comboLevel - 1));
  const pool = PARTICLE_SETS[setIdx];
  const count = comboLevel >= 3 ? 5 : (comboLevel === 2 ? 3 : 2);

  let baseX = 50;
  let baseY = 26;
  try {
    if (event && typeof event.clientX === 'number' && typeof kiwi.getBoundingClientRect === 'function') {
      const rect = kiwi.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && event.clientX > 0) {
        baseX = Math.max(15, Math.min(85, ((event.clientX - rect.left) / rect.width) * 100));
        baseY = Math.max(8, Math.min(68, ((event.clientY - rect.top) / rect.height) * 100));
      }
    }
  } catch (_) {}

  for (let i = 0; i < count; i++) {
    const el = document.createElement('span');
    el.className = 'pet-sparkle-particle';
    el.textContent = pool[i % pool.length];
    const jitterX = (Math.random() - 0.5) * 34;
    const jitterY = (Math.random() - 0.5) * 14;
    el.style.left = `${baseX + jitterX}%`;
    el.style.top = `${baseY + jitterY}%`;
    el.style.animationDelay = `${(i * 0.06).toFixed(2)}s`;
    el.style.fontSize = `${14 + Math.floor(Math.random() * 6)}px`;
    kiwi.appendChild(el);
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 1050);
  }
}

function init({
  kiwi,
  getCurrentAction,
  setCurrentAction,
  physics,
  getIsDraggingOutfit,
  getIsDraggingBed,
  petState,
  savePetState,
  showTempBubble,
  onStatIncrement,
  onPettingStateChange
}) {
  kiwiRef = kiwi;
  onPettingStateChangeRef = onPettingStateChange || null;

  kiwi.addEventListener('mouseleave', () => {
    if (!isWaitingForPet) resetRubTracking();
  });

  kiwi.addEventListener('mousedown', () => {
    resetRubTracking();
  });

  kiwi.addEventListener('mousemove', (e) => {
    const currentAction = getCurrentAction();
    if (currentAction === 'sleeping' || currentAction === 'eating' || physics.getIsDragging() || getIsDraggingOutfit() || getIsDraggingBed()) {
      return;
    }

    const now = Date.now();
    const idleResetMs = isWaitingForPet ? 500 : 650;
    if (now - lastPetTime > idleResetMs) {
      resetRubTracking();
    }

    const mx = Number(e.movementX) || 0;
    const my = Number(e.movementY) || 0;
    const absX = Math.abs(mx);
    const absY = Math.abs(my);

    // 偵測「有效長度」的方向折返（單向需移動 >= 22px 才算一段，過濾手抖與單純路過）
    if (!isWaitingForPet) {
      if (mx !== 0) {
        if ((segX > 0 && mx < 0) || (segX < 0 && mx > 0)) {
          if (Math.abs(segX) >= MIN_RUB_SEGMENT_PX) rubReversals++;
          segX = mx;
        } else {
          segX += mx;
        }
      }
      if (my !== 0) {
        if ((segY > 0 && my < 0) || (segY < 0 && my > 0)) {
          if (Math.abs(segY) >= MIN_RUB_SEGMENT_PX) rubReversals++;
          segY = my;
        } else {
          segY += my;
        }
      }
    }

    petScore += absX + absY;
    lastPetTime = now;

    // 觸發條件：
    // 1. 透過右鍵「摸摸」進入的模式：移動超過 300px 即觸發
    // 2. 平常免開選單直接揉頭：須有至少 4 次有效折返（每段 >= 22px）且累計移動超過 420px
    const triggeredByMode = isWaitingForPet && petScore > MODE_PET_DISTANCE;
    const triggeredDirectly = !isWaitingForPet && rubReversals >= DIRECT_RUB_REVERSALS && petScore > DIRECT_RUB_DISTANCE;

    if ((triggeredByMode || triggeredDirectly) && !isPetting) {
      isPetting = true;
      petCount++;
      resetRubTracking();
      clearWaitingIdleTimer();
      setPettingVisualState(true);

      const oldAction = currentAction;
      setCurrentAction('petting');
      kiwi.classList.remove('kiwi-pecking', 'jumping');
      kiwi.classList.add('kiwi-petting');

      const heart = document.getElementById('kiwi-heart');
      if (heart) {
        heart.style.display = 'block';
        heart.style.animation = 'none';
        void heart.offsetHeight;
        heart.style.animation = 'floatHeart 1s ease-out forwards';
      }
      spawnPetParticles(kiwi, e, petCount);

      // 每摸一下即時回復 12~18 點隨機心情（MP），讓狀態條自然有感回升
      const mpGain = rollStatRecoveryAmount(15, 3);
      petState.mood = Math.min(100, (typeof petState.mood === 'number' ? petState.mood : 100) + mpGain);
      if (typeof onStatIncrement === 'function') {
        onStatIncrement('petCount', 1);
      } else {
        petState.stats = incrementCompanionStat(petState.stats, 'petCount', 1);
        if (savePetState) savePetState();
      }

      if (pettingTimeout) clearTimeout(pettingTimeout);
      pettingTimeout = setTimeout(() => {
        isPetting = false;
        resetRubTracking();
        kiwi.classList.remove('kiwi-petting');
        if (heart) heart.style.display = 'none';
        if (getCurrentAction() === 'petting') {
          setCurrentAction(oldAction === 'eating' ? 'idle' : oldAction);
        }

        // 連摸 3 次後說出撒嬌對話並完成一輪撫摸
        if (petCount >= 3) {
          stopPettingMode();
          const text = getDialogue('interactions', 'petComfort');
          if (showTempBubble) showTempBubble(text);
        } else if (!isWaitingForPet) {
          // 免選單直接揉頭：放手後自動解除暫停散步
          setPettingVisualState(false);
        }
      }, 780);
    }
  });
}

module.exports = { init, startPettingMode, stopPettingMode };
