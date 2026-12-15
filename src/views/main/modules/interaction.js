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
let lastMoveDirX = 0;
let lastMoveDirY = 0;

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

function stopPettingMode() {
  isWaitingForPet = false;
  petCount = 0;
  petScore = 0;
  rubReversals = 0;
  lastMoveDirX = 0;
  lastMoveDirY = 0;
  clearWaitingIdleTimer();
  setPettingVisualState(false);
}

function startPettingMode() {
  isWaitingForPet = true;
  petCount = 0;
  petScore = 0;
  rubReversals = 0;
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

  kiwi.addEventListener('mousemove', (e) => {
    const currentAction = getCurrentAction();
    if (currentAction === 'sleeping' || currentAction === 'eating' || physics.getIsDragging() || getIsDraggingOutfit() || getIsDraggingBed()) {
      return;
    }

    const now = Date.now();
    const idleResetMs = isWaitingForPet ? 500 : 1100;
    if (now - lastPetTime > idleResetMs) {
      petScore = 0;
      rubReversals = 0;
      lastMoveDirX = 0;
      lastMoveDirY = 0;
    }

    const mx = Number(e.movementX) || 0;
    const my = Number(e.movementY) || 0;
    const absX = Math.abs(mx);
    const absY = Math.abs(my);

    // 偵測方向反轉（用於免選單直接來回揉頭，避免滑鼠單純路過誤觸）
    if (!isWaitingForPet) {
      if (absX >= 3) {
        const dirX = mx > 0 ? 1 : -1;
        if (lastMoveDirX !== 0 && dirX !== lastMoveDirX) rubReversals++;
        lastMoveDirX = dirX;
      }
      if (absY >= 3) {
        const dirY = my > 0 ? 1 : -1;
        if (lastMoveDirY !== 0 && dirY !== lastMoveDirY) rubReversals++;
        lastMoveDirY = dirY;
      }
    }

    petScore += absX + absY;
    lastPetTime = now;

    // 觸發條件：
    // 1. 透過右鍵「摸摸」進入的模式：移動超過 220px 即觸發
    // 2. 平常免開選單直接揉頭：須有至少 2 次來回方向反轉且移動超過 240px
    const triggeredByMode = isWaitingForPet && petScore > 220;
    const triggeredDirectly = !isWaitingForPet && rubReversals >= 2 && petScore > 240;

    if ((triggeredByMode || triggeredDirectly) && !isPetting) {
      isPetting = true;
      petCount++;
      rubReversals = 0;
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
        petScore = 0;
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
