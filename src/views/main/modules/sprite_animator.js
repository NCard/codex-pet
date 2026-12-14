/**
 * Wiki Wiki 統一精靈圖動畫狀態機 (sprite_animator.js)
 * 管理日系繪本感 15 張動作幀切換、自動眨眼、日常好奇歪頭、奇異鳥專屬低頭探桌面再歪頭、
 * 2 幀邁步走路、2 幀啄食、AI 思考托喙、說話嘴型、一體化睡姿與動態接地陰影。
 */

const SPRITE_ASSETS = {
  idle: '../../../assets/images/kiwi.png',
  blink: '../../../assets/images/kiwi_blink.png',
  curious: '../../../assets/images/kiwi_curious.png',
  look_down: '../../../assets/images/kiwi_look_down.png',
  sniff: '../../../assets/images/kiwi_sniff.png',
  talk: '../../../assets/images/kiwi_talk.png',
  walk1: '../../../assets/images/kiwi_walk1.png',
  walk2: '../../../assets/images/kiwi_walk2.png',
  happy: '../../../assets/images/kiwi_happy.png',
  jump: '../../../assets/images/kiwi_jump.png',
  thinking: '../../../assets/images/kiwi_thinking.png',
  eating1: '../../../assets/images/kiwi_eating.png',
  eating2: '../../../assets/images/kiwi_eating2.png',
  dangling: '../../../assets/images/kiwi_dangling.png',
  tired: '../../../assets/images/kiwi_tired.png',
  sleep: '../../../assets/images/kiwi_sleep.png'
};

function preloadSprites() {
  if (typeof Image === 'undefined') return;
  Object.values(SPRITE_ASSETS).forEach((src) => {
    try {
      const img = new Image();
      img.src = src;
    } catch {
      // 測試環境略過預載
    }
  });
}

const CPU_HIGH_THRESHOLD = 75;
const CPU_SWEAT_DURATION_MS = 6000;
const CPU_SWEAT_COOLDOWN_MS = 55000;
const CPU_RECOVERY_HYSTERESIS_MS = 15000;
const POST_DIALOGUE_GRACE_MS = 4000;
const IDLE_CURIOUS_MIN_MS = 18000;
const IDLE_CURIOUS_MAX_MS = 38000;
const IDLE_CURIOUS_DURATION_MS = 2400;
const IDLE_SNIFF_MIN_MS = 24000;
const IDLE_SNIFF_MAX_MS = 48000;
const IDLE_SNIFF_PROBE_MS = 1350;
const IDLE_SNIFF_TILT_MS = 1500;
const IDLE_WATCH_CURSOR_MIN_MS = 26000;
const IDLE_WATCH_CURSOR_MAX_MS = 52000;
const IDLE_WATCH_CURSOR_DURATION_MIN_MS = 4000;
const IDLE_WATCH_CURSOR_DURATION_MAX_MS = 12000;
const IDLE_WATCH_CURSOR_DURATION_MS = IDLE_WATCH_CURSOR_DURATION_MIN_MS;
const IDLE_WATCH_POLL_MS = 180;

function init({
  kiwiImg,
  kiwiWrapper,
  kiwiShadow,
  getCurrentAction,
  getPetState,
  getCpuUsage,
  getIsAlarmActive,
  getIsDragging,
  getIsDialogueActive,
  getCursorPos,
  getKiwiCenter,
  onFlipChange,
  onWatchCursorChange,
  onTiredStateChange,
  onSpriteChange
}) {
  preloadSprites();

  let currentSpriteKey = 'idle';
  let currentVisualState = 'idle';
  let isThinking = false;
  let talkUntil = 0;
  let previewPose = null;
  let previewTimer = null;

  let cpuSweatActiveUntil = 0;
  let cpuSweatCooldownUntil = 0;
  let wasDialogueActive = false;
  let dialogueGraceUntil = 0;
  let lastNotifiedTired = false;

  let isBlinking = false;
  let blinkScheduleTimer = null;
  let blinkEndTimer = null;
  let isCurious = false;
  let curiousScheduleTimer = null;
  let curiousEndTimer = null;
  let idleSniffPhase = null; // null | 'sniff' | 'tilt'（奇異鳥專屬：低頭探桌面 → 抬頭歪一下）
  let sniffScheduleTimer = null;
  let sniffPhaseTimer = null;
  let watchCursorActive = false;
  let watchCursorGazeKey = 'idle'; // 'curious' | 'idle' | 'look_down'
  let watchScheduleTimer = null;
  let watchEndTimer = null;
  let watchPollTimer = null;
  let lastWatchFlipAt = 0;
  let lastWatchFlipDir = null;
  let walkStepIndex = 0;
  let eatFrameIndex = 0;
  let happyFrameIndex = 0;
  let talkFrameIndex = 0;
  let sniffLoopPhase = 0;
  let lastFrameTick = 0;
  let previewActionLoop = null; // 衣櫥試播循環動作：'walking' | 'eating' | 'happy' | 'sniff' | 'curious' | 'talking' | null
  let isDestroyed = false;

  const WALK_CYCLE = ['idle', 'walk1', 'walk2', 'walk1'];
  const ALLOWED_ACTION_LOOPS = new Set(['walking', 'eating', 'happy', 'sniff', 'curious', 'look_down', 'talking']);

  function getSettings() {
    const s = typeof getPetState === 'function' ? getPetState() : {};
    return s?.settings || {};
  }

  function isSpriteAnimEnabled() {
    return getSettings().enableSpriteAnim !== false;
  }

  function applySprite(key) {
    if (!kiwiImg || !SPRITE_ASSETS[key]) return;
    if (kiwiWrapper && kiwiWrapper.classList) {
      kiwiWrapper.classList.toggle('kiwi-sniffing', key === 'sniff');
    }
    if (currentSpriteKey === key) return;
    currentSpriteKey = key;
    kiwiImg.src = SPRITE_ASSETS[key];
    if (typeof onSpriteChange === 'function') {
      onSpriteChange(key);
    }
  }

  function applyShadowState(visualState) {
    if (!kiwiShadow) return;
    const enabled = getSettings().enablePetShadow !== false;
    kiwiShadow.style.display = enabled ? 'block' : 'none';
    if (!enabled) return;

    kiwiShadow.classList.remove('shadow-idle', 'shadow-walking', 'shadow-jumping', 'shadow-dangling', 'shadow-sleeping');
    if (visualState === 'dangling') {
      kiwiShadow.classList.add('shadow-dangling');
    } else if (visualState === 'sleep') {
      kiwiShadow.classList.add('shadow-sleeping');
    } else if (visualState === 'jump' || visualState === 'happy') {
      kiwiShadow.classList.add('shadow-jumping');
    } else if (visualState === 'walking') {
      kiwiShadow.classList.add('shadow-walking');
    } else {
      kiwiShadow.classList.add('shadow-idle');
    }
  }

  function resolveVisualState(now = Date.now()) {
    if (previewPose && SPRITE_ASSETS[previewPose]) {
      return previewPose;
    }
    if (previewActionLoop && ALLOWED_ACTION_LOOPS.has(previewActionLoop)) {
      return previewActionLoop;
    }

    const dialogueActive = typeof getIsDialogueActive === 'function' && Boolean(getIsDialogueActive());
    if (dialogueActive) {
      wasDialogueActive = true;
      cpuSweatActiveUntil = 0;
    } else if (wasDialogueActive) {
      wasDialogueActive = false;
      dialogueGraceUntil = Math.max(dialogueGraceUntil, now + POST_DIALOGUE_GRACE_MS);
    }

    const action = typeof getCurrentAction === 'function' ? getCurrentAction() : 'idle';
    const dragging = typeof getIsDragging === 'function' && getIsDragging();
    if (action === 'grabbed' || dragging) return 'dangling';
    if (action === 'sleeping' || (kiwiWrapper && kiwiWrapper.classList.contains('sleeping'))) return 'sleep';
    if (action === 'eating') return 'eating';
    if (action === 'petting' || (kiwiWrapper && kiwiWrapper.classList.contains('kiwi-petting'))) return 'happy';
    if (action === 'ball-excited') return 'happy';
    if (kiwiWrapper && kiwiWrapper.classList.contains('jumping')) return 'jump';
    if (isThinking) return 'thinking';

    const alarmActive = typeof getIsAlarmActive === 'function' && getIsAlarmActive();
    if (alarmActive) return 'talking';
    if (now < talkUntil) return 'talking';

    if (action === 'laser-chase-up' || action === 'laser-look-up') return 'curious';
    if (action === 'laser-chase-down' || action === 'laser-look-down') return 'look_down';
    if (action === 'laser-look-level') return 'idle';

    if (
      action === 'moving' ||
      (kiwiWrapper && (kiwiWrapper.classList.contains('walking') || kiwiWrapper.classList.contains('kiwi-chasing')))
    ) {
      return 'walking';
    }

    if (action === 'ball' || action === 'ball-look-up') return 'curious';
    if (action === 'ball-look-down') return 'look_down';
    if (action === 'ball-look-level') return 'idle';

    // 對話或自言自語氣泡尚在顯示時，保持專注可愛的待機神情，不突然切換成流汗
    if (dialogueActive) {
      return 'idle';
    }

    const state = typeof getPetState === 'function' ? getPetState() : {};
    const settings = state?.settings || {};
    const hungerEnabled = settings.enableHungerSystem !== false;
    const cpuSweatEnabled = settings.enableCpuSweat !== false;
    const hunger = typeof state.hunger === 'number' ? state.hunger : 100;
    const cpu = typeof getCpuUsage === 'function' ? getCpuUsage() : 0;
    const isStressed = (hungerEnabled && hunger <= 20) || (cpuSweatEnabled && cpu > CPU_HIGH_THRESHOLD);

    if (isStressed) {
      if (now < dialogueGraceUntil) {
        return 'idle';
      }
      if (now < cpuSweatActiveUntil) {
        return 'tired';
      }
      if (now >= cpuSweatCooldownUntil) {
        cpuSweatActiveUntil = now + CPU_SWEAT_DURATION_MS;
        cpuSweatCooldownUntil = cpuSweatActiveUntil + CPU_SWEAT_COOLDOWN_MS;
        return 'tired';
      }
      return 'idle';
    }

    // 壓力解除時結束本次流汗，並保留短暫防抖冷卻避免在門檻邊緣反覆閃爍
    if (cpuSweatActiveUntil > 0) {
      cpuSweatActiveUntil = 0;
      cpuSweatCooldownUntil = Math.min(cpuSweatCooldownUntil, now + CPU_RECOVERY_HYSTERESIS_MS);
    }

    return 'idle';
  }

  function syncTiredEffects(state) {
    const isTired = state === 'tired';
    if (kiwiImg && kiwiImg.classList) {
      kiwiImg.classList.toggle('kiwi-tired', isTired);
    }
    if (isTired !== lastNotifiedTired) {
      lastNotifiedTired = isTired;
      if (typeof onTiredStateChange === 'function') {
        onTiredStateChange(isTired);
      }
    }
  }

  function tick(force = false) {
    if (isDestroyed) return;
    const now = Date.now();
    const state = resolveVisualState(now);
    const stateChanged = state !== currentVisualState;
    currentVisualState = state;
    applyShadowState(state);
    syncTiredEffects(state);

    // 離開 idle 時立即取消日常歪頭與探桌面狀態，避免切換其他動作後殘留
    if (state !== 'idle') {
      if (isCurious) {
        isCurious = false;
        if (curiousEndTimer) {
          clearTimeout(curiousEndTimer);
          curiousEndTimer = null;
        }
      }
      if (idleSniffPhase) {
        idleSniffPhase = null;
        if (sniffPhaseTimer) {
          clearTimeout(sniffPhaseTimer);
          sniffPhaseTimer = null;
        }
      }
      if (watchCursorActive) {
        stopWatchCursor({ skipTick: true });
      }
    }

    if (previewPose && SPRITE_ASSETS[previewPose]) {
      applySprite(previewPose);
      return;
    }

    const animOn = isSpriteAnimEnabled() || Boolean(previewActionLoop);

    if (state === 'curious') {
      applySprite('curious');
      return;
    }
    if (state === 'look_down') {
      applySprite('look_down');
      return;
    }
    if (state === 'sniff') {
      if (!animOn) {
        applySprite('sniff');
        return;
      }
      // 衣櫥試播完整 3 拍小劇場：低頭探桌面（帽子滑落）→ 抬頭歪頭（帽子在地上）→ 待機（帽子彈回頭上）
      const sniffLoopSeq = [
        { key: 'sniff', ms: IDLE_SNIFF_PROBE_MS },
        { key: 'curious', ms: 1150 },
        { key: 'idle', ms: 900 }
      ];
      const currentStep = sniffLoopSeq[sniffLoopPhase % sniffLoopSeq.length];
      if (stateChanged || force) {
        lastFrameTick = now;
        sniffLoopPhase = 0;
        applySprite('sniff');
      } else if (now - lastFrameTick >= currentStep.ms) {
        lastFrameTick = now;
        sniffLoopPhase = (sniffLoopPhase + 1) % sniffLoopSeq.length;
        applySprite(sniffLoopSeq[sniffLoopPhase].key);
      }
      return;
    }
    if (state === 'dangling') {
      applySprite('dangling');
      return;
    }
    if (state === 'sleep') {
      applySprite('sleep');
      return;
    }
    if (state === 'thinking') {
      applySprite('thinking');
      return;
    }
    if (state === 'jump') {
      applySprite('jump');
      return;
    }
    if (state === 'tired') {
      applySprite('tired');
      return;
    }
    if (state === 'eating') {
      if (!animOn) {
        applySprite('eating1');
        return;
      }
      if (stateChanged || force || now - lastFrameTick >= 360) {
        lastFrameTick = now;
        eatFrameIndex = (eatFrameIndex + 1) % 2;
        applySprite(eatFrameIndex === 0 ? 'eating1' : 'eating2');
      }
      return;
    }
    if (state === 'happy') {
      if (!animOn) {
        applySprite('happy');
        return;
      }
      if (stateChanged || force || now - lastFrameTick >= 280) {
        lastFrameTick = now;
        happyFrameIndex = (happyFrameIndex + 1) % 2;
        applySprite(happyFrameIndex === 0 ? 'happy' : 'jump');
      }
      return;
    }
    if (state === 'talking') {
      if (!animOn) {
        applySprite('talk');
        return;
      }
      if (stateChanged || force || now - lastFrameTick >= 180) {
        lastFrameTick = now;
        talkFrameIndex = (talkFrameIndex + 1) % 2;
        applySprite(talkFrameIndex === 0 ? 'talk' : 'idle');
      }
      return;
    }
    if (state === 'walking') {
      if (!animOn) {
        applySprite('walk1');
        return;
      }
      if (stateChanged || force || now - lastFrameTick >= 145) {
        lastFrameTick = now;
        walkStepIndex = (walkStepIndex + 1) % WALK_CYCLE.length;
        applySprite(WALK_CYCLE[walkStepIndex]);
      }
      return;
    }

    // Idle 待機：支援定時自然眨眼、奇異鳥專屬低頭探桌面再歪頭、偶爾停下來盯滑鼠看，以及偶發好奇歪頭反應
    if (animOn && watchCursorActive) {
      applySprite(watchCursorGazeKey || 'idle');
      return;
    }
    if (animOn && idleSniffPhase === 'sniff') {
      applySprite('sniff');
      return;
    }
    if (animOn && (idleSniffPhase === 'tilt' || isCurious)) {
      applySprite('curious');
      return;
    }
    applySprite(animOn && isBlinking ? 'blink' : 'idle');
  }

  function scheduleNextBlink() {
    if (blinkScheduleTimer) clearTimeout(blinkScheduleTimer);
    if (isDestroyed) return;
    const delay = 3000 + Math.round(Math.random() * 2800);
    blinkScheduleTimer = setTimeout(() => {
      if (isDestroyed) return;
      if (currentVisualState === 'idle' && isSpriteAnimEnabled() && !isCurious && !idleSniffPhase && !watchCursorActive) {
        isBlinking = true;
        tick(true);
        if (blinkEndTimer) clearTimeout(blinkEndTimer);
        blinkEndTimer = setTimeout(() => {
          isBlinking = false;
          tick(true);
        }, 150);
      }
      scheduleNextBlink();
    }, delay);
  }

  function scheduleNextCurious() {
    if (curiousScheduleTimer) clearTimeout(curiousScheduleTimer);
    if (isDestroyed) return;
    const span = IDLE_CURIOUS_MAX_MS - IDLE_CURIOUS_MIN_MS;
    const delay = IDLE_CURIOUS_MIN_MS + Math.round(Math.random() * span);
    curiousScheduleTimer = setTimeout(() => {
      if (isDestroyed) return;
      if (currentVisualState === 'idle' && isSpriteAnimEnabled() && !previewPose && !idleSniffPhase && !watchCursorActive) {
        isCurious = true;
        isBlinking = false;
        tick(true);
        if (curiousEndTimer) clearTimeout(curiousEndTimer);
        curiousEndTimer = setTimeout(() => {
          isCurious = false;
          curiousEndTimer = null;
          tick(true);
        }, IDLE_CURIOUS_DURATION_MS);
      }
      scheduleNextCurious();
    }, delay);
  }

  function triggerSniffSequence() {
    if (isDestroyed || !isSpriteAnimEnabled()) return false;
    if (currentVisualState !== 'idle' || previewPose || previewActionLoop) return false;
    if (sniffPhaseTimer) {
      clearTimeout(sniffPhaseTimer);
      sniffPhaseTimer = null;
    }
    if (curiousEndTimer) {
      clearTimeout(curiousEndTimer);
      curiousEndTimer = null;
    }
    isCurious = false;
    isBlinking = false;
    idleSniffPhase = 'sniff';
    tick(true);

    sniffPhaseTimer = setTimeout(() => {
      if (isDestroyed || idleSniffPhase !== 'sniff') return;
      idleSniffPhase = 'tilt';
      tick(true);
      sniffPhaseTimer = setTimeout(() => {
        if (isDestroyed) return;
        idleSniffPhase = null;
        sniffPhaseTimer = null;
        tick(true);
      }, IDLE_SNIFF_TILT_MS);
    }, IDLE_SNIFF_PROBE_MS);
    return true;
  }

  function scheduleNextSniff() {
    if (sniffScheduleTimer) clearTimeout(sniffScheduleTimer);
    if (isDestroyed) return;
    const span = IDLE_SNIFF_MAX_MS - IDLE_SNIFF_MIN_MS;
    const delay = IDLE_SNIFF_MIN_MS + Math.round(Math.random() * span);
    sniffScheduleTimer = setTimeout(() => {
      if (isDestroyed) return;
      if (
        currentVisualState === 'idle' &&
        isSpriteAnimEnabled() &&
        !previewPose &&
        !previewActionLoop &&
        !isCurious &&
        !idleSniffPhase &&
        !watchCursorActive
      ) {
        triggerSniffSequence();
      }
      scheduleNextSniff();
    }, delay);
  }

  function updateWatchCursorGaze() {
    if (!watchCursorActive || isDestroyed) return;
    if (typeof getCursorPos !== 'function' || typeof getKiwiCenter !== 'function') return;
    let cursor = null;
    let center = null;
    try {
      cursor = getCursorPos();
      center = getKiwiCenter();
    } catch (_) {
      return;
    }
    if (!cursor || !center || typeof cursor.x !== 'number' || typeof cursor.y !== 'number') return;

    const dx = cursor.x - center.centerX;
    const dy = cursor.y - center.centerY;
    const now = Date.now();

    if (Math.abs(dx) > 42 && now - lastWatchFlipAt >= 260) {
      const nextDir = dx < 0 ? -1 : 1;
      if (nextDir !== lastWatchFlipDir) {
        lastWatchFlipDir = nextDir;
        lastWatchFlipAt = now;
        if (typeof onFlipChange === 'function') {
          onFlipChange(nextDir);
        }
      }
    }

    const nextGaze = dy < -55 ? 'curious' : (dy > 55 ? 'look_down' : 'idle');
    if (nextGaze !== watchCursorGazeKey) {
      watchCursorGazeKey = nextGaze;
      tick(true);
    }
  }

  function stopWatchCursor({ skipTick = false } = {}) {
    if (!watchCursorActive) return;
    watchCursorActive = false;
    watchCursorGazeKey = 'idle';
    lastWatchFlipDir = null;
    if (watchEndTimer) {
      clearTimeout(watchEndTimer);
      watchEndTimer = null;
    }
    if (watchPollTimer) {
      clearInterval(watchPollTimer);
      watchPollTimer = null;
    }
    if (typeof onWatchCursorChange === 'function') {
      onWatchCursorChange(false);
    }
    if (!skipTick) tick(true);
  }

  function triggerWatchCursorSequence(durationMs, { force = false } = {}) {
    if (isDestroyed || !isSpriteAnimEnabled()) return false;
    if (typeof getCursorPos !== 'function' || typeof getKiwiCenter !== 'function') return false;
    if (force) {
      if (previewTimer) {
        clearTimeout(previewTimer);
        previewTimer = null;
      }
      previewPose = null;
      if (isCurious) {
        isCurious = false;
        if (curiousEndTimer) { clearTimeout(curiousEndTimer); curiousEndTimer = null; }
      }
      if (idleSniffPhase) {
        idleSniffPhase = null;
        if (sniffPhaseTimer) { clearTimeout(sniffPhaseTimer); sniffPhaseTimer = null; }
      }
      if (watchCursorActive) {
        stopWatchCursor({ skipTick: true });
      }
      currentVisualState = resolveVisualState(Date.now());
    }
    if (currentVisualState !== 'idle' || previewPose || previewActionLoop) return false;
    if (isCurious || idleSniffPhase || watchCursorActive) return false;

    const resolvedDuration = typeof durationMs === 'number' && durationMs > 0
      ? durationMs
      : IDLE_WATCH_CURSOR_DURATION_MIN_MS + Math.round(Math.random() * (IDLE_WATCH_CURSOR_DURATION_MAX_MS - IDLE_WATCH_CURSOR_DURATION_MIN_MS));

    watchCursorActive = true;
    isBlinking = false;
    lastWatchFlipAt = 0;
    lastWatchFlipDir = null;
    if (typeof onWatchCursorChange === 'function') {
      onWatchCursorChange(true);
    }
    updateWatchCursorGaze();
    tick(true);

    watchPollTimer = setInterval(updateWatchCursorGaze, IDLE_WATCH_POLL_MS);
    watchEndTimer = setTimeout(() => {
      stopWatchCursor();
    }, resolvedDuration);
    return true;
  }

  function scheduleNextWatchCursor() {
    if (watchScheduleTimer) clearTimeout(watchScheduleTimer);
    if (isDestroyed || typeof getCursorPos !== 'function') return;
    const span = IDLE_WATCH_CURSOR_MAX_MS - IDLE_WATCH_CURSOR_MIN_MS;
    const delay = IDLE_WATCH_CURSOR_MIN_MS + Math.round(Math.random() * span);
    watchScheduleTimer = setTimeout(() => {
      if (isDestroyed) return;
      if (
        currentVisualState === 'idle' &&
        isSpriteAnimEnabled() &&
        !previewPose &&
        !previewActionLoop &&
        !isCurious &&
        !idleSniffPhase &&
        !watchCursorActive
      ) {
        triggerWatchCursorSequence();
      }
      scheduleNextWatchCursor();
    }, delay);
  }

  function setThinking(val) {
    isThinking = Boolean(val);
    tick(true);
  }

  function triggerSpeakBurst(durationMs = 1400) {
    const now = Date.now();
    talkUntil = Math.max(talkUntil, now + durationMs);
    cpuSweatActiveUntil = 0;
    dialogueGraceUntil = Math.max(dialogueGraceUntil, talkUntil + POST_DIALOGUE_GRACE_MS);
    tick(true);
  }

  function triggerPosePreview(poseKey, durationMs = 3200) {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    if (watchCursorActive) {
      stopWatchCursor({ skipTick: true });
    }
    if (!poseKey || poseKey === 'clear' || !SPRITE_ASSETS[poseKey]) {
      previewPose = null;
      tick(true);
      return;
    }
    previewPose = poseKey;
    tick(true);
    if (durationMs > 0) {
      previewTimer = setTimeout(() => {
        previewPose = null;
        previewTimer = null;
        tick(true);
      }, durationMs);
    }
  }

  function setActionLoopPreview(mode) {
    if (!mode || mode === 'idle' || mode === 'clear' || !ALLOWED_ACTION_LOOPS.has(mode)) {
      previewActionLoop = null;
      tick(true);
      return;
    }
    // 啟動循環試播時清掉單幀預覽，避免彼此覆蓋
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    previewPose = null;
    previewActionLoop = mode;
    lastFrameTick = 0;
    tick(true);
  }

  const { defaultScheduler } = require('../../../utils/scheduler');

  // 每 90ms 輕量同步一次狀態機（零 DOM 重排，僅在圖片 key 變化時更新 src，註冊於統一排程器）
  const loopHandle = defaultScheduler.register(
    'pet:sprite-anim-loop',
    () => tick(false),
    { intervalMs: 90, description: '精靈圖狀態機與幀動畫循環' }
  );
  scheduleNextBlink();
  scheduleNextCurious();
  scheduleNextSniff();
  scheduleNextWatchCursor();
  tick(true);

  return {
    tick,
    setThinking,
    triggerSpeakBurst,
    triggerSniffSequence,
    triggerWatchCursorSequence,
    triggerPosePreview,
    setActionLoopPreview,
    getActionLoopPreview: () => previewActionLoop,
    getCurrentState: () => currentVisualState,
    getCurrentSpriteKey: () => currentSpriteKey,
    destroy: () => {
      isDestroyed = true;
      loopHandle.unregister();
      if (blinkScheduleTimer) clearTimeout(blinkScheduleTimer);
      if (blinkEndTimer) clearTimeout(blinkEndTimer);
      if (curiousScheduleTimer) clearTimeout(curiousScheduleTimer);
      if (curiousEndTimer) clearTimeout(curiousEndTimer);
      if (sniffScheduleTimer) clearTimeout(sniffScheduleTimer);
      if (sniffPhaseTimer) clearTimeout(sniffPhaseTimer);
      if (watchScheduleTimer) clearTimeout(watchScheduleTimer);
      stopWatchCursor({ skipTick: true });
      if (previewTimer) clearTimeout(previewTimer);
      if (kiwiWrapper && kiwiWrapper.classList) {
        kiwiWrapper.classList.remove('kiwi-sniffing');
      }
    }
  };
}

module.exports = {
  SPRITE_ASSETS,
  CPU_HIGH_THRESHOLD,
  CPU_SWEAT_DURATION_MS,
  CPU_SWEAT_COOLDOWN_MS,
  POST_DIALOGUE_GRACE_MS,
  IDLE_CURIOUS_MIN_MS,
  IDLE_CURIOUS_MAX_MS,
  IDLE_CURIOUS_DURATION_MS,
  IDLE_SNIFF_MIN_MS,
  IDLE_SNIFF_MAX_MS,
  IDLE_SNIFF_PROBE_MS,
  IDLE_SNIFF_TILT_MS,
  IDLE_WATCH_CURSOR_MIN_MS,
  IDLE_WATCH_CURSOR_MAX_MS,
  IDLE_WATCH_CURSOR_DURATION_MIN_MS,
  IDLE_WATCH_CURSOR_DURATION_MAX_MS,
  IDLE_WATCH_CURSOR_DURATION_MS,
  init
};
