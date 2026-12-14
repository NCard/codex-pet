/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const spriteAnimator = require('../../src/views/main/modules/sprite_animator');

describe('Sprite Animator & Japanese Picture-Book Assets UI Tests', () => {
  let kiwiImg;
  let kiwiWrapper;
  let kiwiShadow;
  let currentAction;
  let petState;
  let cpuUsage;
  let isAlarmActive;
  let isDragging;
  let isDialogueActive;
  let tiredChanges;
  let controller;

  beforeEach(() => {
    jest.useFakeTimers();

    document.body.innerHTML = `
      <div id="kiwi-sprite-wrapper">
        <img id="kiwi-img" src="../../../assets/images/kiwi.png" />
      </div>
      <div id="kiwi-shadow" class="kiwi-shadow shadow-idle"></div>
    `;

    kiwiImg = document.getElementById('kiwi-img');
    kiwiWrapper = document.getElementById('kiwi-sprite-wrapper');
    kiwiShadow = document.getElementById('kiwi-shadow');

    currentAction = 'idle';
    petState = {
      hunger: 90,
      mood: 90,
      settings: {
        petScale: 180,
        enablePetShadow: true,
        enableSpriteAnim: true
      }
    };
    cpuUsage = 10;
    isAlarmActive = false;
    isDragging = false;
    isDialogueActive = false;
    tiredChanges = [];

    controller = spriteAnimator.init({
      kiwiImg,
      kiwiWrapper,
      kiwiShadow,
      getCurrentAction: () => currentAction,
      getPetState: () => petState,
      getCpuUsage: () => cpuUsage,
      getIsAlarmActive: () => isAlarmActive,
      getIsDragging: () => isDragging,
      getIsDialogueActive: () => isDialogueActive,
      onTiredStateChange: (val) => tiredChanges.push(val)
    });
  });

  afterEach(() => {
    if (controller) controller.destroy();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('all 16 sprite asset files referenced by SPRITE_ASSETS must exist on disk', () => {
    const imagesDir = path.resolve(__dirname, '../../assets/images');
    expect(Object.keys(spriteAnimator.SPRITE_ASSETS).length).toBe(16);
    Object.values(spriteAnimator.SPRITE_ASSETS).forEach((relPath) => {
      const fileName = path.basename(relPath);
      expect(fs.existsSync(path.join(imagesDir, fileName))).toBe(true);
    });
  });

  test('should resolve priority states and update ground shadow dynamically', () => {
    expect(controller.getCurrentSpriteKey()).toBe('idle');
    expect(kiwiShadow.classList.contains('shadow-idle')).toBe(true);

    // Thinking
    controller.setThinking(true);
    expect(controller.getCurrentSpriteKey()).toBe('thinking');

    // Integrated sleeping overrides thinking and widens shadow
    currentAction = 'sleeping';
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('sleep');
    expect(kiwiShadow.classList.contains('shadow-sleeping')).toBe(true);

    // Dragging / dangling has highest runtime priority and fades shadow
    isDragging = true;
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('dangling');
    expect(kiwiShadow.classList.contains('shadow-dangling')).toBe(true);

    // Clear back to idle -> tired when CPU high
    isDragging = false;
    currentAction = 'idle';
    controller.setThinking(false);
    cpuUsage = 85;
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('tired');
  });

  test('should cycle multi-frame animations for walking, eating, talking, and auto-blink', () => {
    // Walking cycles through idle / walk1 / walk2
    currentAction = 'moving';
    const walkKeys = new Set();
    for (let i = 0; i < 6; i++) {
      jest.advanceTimersByTime(180);
      walkKeys.add(controller.getCurrentSpriteKey());
    }
    expect(walkKeys.has('walk1')).toBe(true);
    expect(walkKeys.has('walk2')).toBe(true);

    // Eating alternates eating1 & eating2
    currentAction = 'eating';
    const eatKeys = new Set();
    for (let i = 0; i < 4; i++) {
      jest.advanceTimersByTime(400);
      eatKeys.add(controller.getCurrentSpriteKey());
    }
    expect(eatKeys.has('eating1')).toBe(true);
    expect(eatKeys.has('eating2')).toBe(true);

    // Speak burst alternates talk & idle
    currentAction = 'idle';
    controller.triggerSpeakBurst(800);
    expect(['talk', 'idle']).toContain(controller.getCurrentSpriteKey());
    jest.advanceTimersByTime(220);
    const secondTalkKey = controller.getCurrentSpriteKey();
    expect(['talk', 'idle']).toContain(secondTalkKey);

    // Auto-blink triggers during idle within 6 seconds
    jest.advanceTimersByTime(1000);
    let sawBlink = false;
    for (let i = 0; i < 80; i++) {
      jest.advanceTimersByTime(100);
      if (controller.getCurrentSpriteKey() === 'blink') {
        sawBlink = true;
        break;
      }
    }
    expect(sawBlink).toBe(true);
  });

  test('should support pose preview and shadow toggle', () => {
    controller.triggerPosePreview('sleep', 2000);
    expect(controller.getCurrentSpriteKey()).toBe('sleep');
    expect(kiwiShadow.classList.contains('shadow-sleeping')).toBe(true);

    jest.advanceTimersByTime(2100);
    expect(controller.getCurrentSpriteKey()).toBe('idle');

    petState.settings.enablePetShadow = false;
    controller.tick(true);
    expect(kiwiShadow.style.display).toBe('none');
  });

  test('sustained high CPU sweats intermittently instead of continuously and syncs .kiwi-tired class', () => {
    cpuUsage = 90;
    controller.tick(true);

    // Starts brief sweat pulse
    expect(controller.getCurrentState()).toBe('tired');
    expect(controller.getCurrentSpriteKey()).toBe('tired');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(true);
    expect(tiredChanges).toEqual([true]);

    // After sweat duration (~6s), cools down back to cute idle even though CPU is still 90%
    jest.advanceTimersByTime(spriteAnimator.CPU_SWEAT_DURATION_MS + 200);
    expect(controller.getCurrentState()).toBe('idle');
    expect(['idle', 'blink']).toContain(controller.getCurrentSpriteKey());
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(false);
    expect(tiredChanges).toEqual([true, false]);

    // Stays calm during cooldown (e.g. 30s later)
    jest.advanceTimersByTime(30000);
    expect(controller.getCurrentState()).toBe('idle');

    // Only triggers next brief pulse after full cooldown elapses
    jest.advanceTimersByTime(spriteAnimator.CPU_SWEAT_COOLDOWN_MS - 30000 + 200);
    expect(controller.getCurrentState()).toBe('tired');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(true);
  });

  test('never switches to sweating while dialogue/monologue bubble is visible or during post-dialogue grace period', () => {
    cpuUsage = 95;
    isDialogueActive = true;
    controller.triggerSpeakBurst(1200);

    expect(controller.getCurrentState()).toBe('talking');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(false);

    // After talking burst finishes, bubble is STILL visible -> must stay idle, NEVER sweat!
    jest.advanceTimersByTime(5000);
    expect(controller.getCurrentState()).toBe('idle');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(false);
    expect(tiredChanges).toEqual([]);

    // Bubble closes -> still protected during grace period
    isDialogueActive = false;
    jest.advanceTimersByTime(2000);
    expect(controller.getCurrentState()).toBe('idle');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(false);

    // After grace period ends -> allowed to pulse high-CPU sweat again
    jest.advanceTimersByTime(spriteAnimator.POST_DIALOGUE_GRACE_MS);
    expect(controller.getCurrentState()).toBe('tired');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(true);
  });

  test('low hunger (<= 20) also uses intermittent tired pulses instead of locking permanently', () => {
    cpuUsage = 20;
    petState.hunger = 10;
    controller.tick(true);

    expect(controller.getCurrentState()).toBe('tired');
    jest.advanceTimersByTime(spriteAnimator.CPU_SWEAT_DURATION_MS + 200);
    expect(controller.getCurrentState()).toBe('idle');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(false);
  });

  test('respects enableHungerSystem and enableCpuSweat settings toggles', () => {
    petState.settings.enableHungerSystem = false;
    petState.settings.enableCpuSweat = false;
    petState.hunger = 0;
    cpuUsage = 99;
    controller.tick(true);

    expect(controller.getCurrentState()).toBe('idle');
    expect(kiwiImg.classList.contains('kiwi-tired')).toBe(false);

    // Turning CPU sweat back on allows CPU trigger while hunger stays ignored
    petState.settings.enableCpuSweat = true;
    controller.tick(true);
    expect(controller.getCurrentState()).toBe('tired');
  });

  test('triggers occasional curious head-tilt reaction during idle and supports curious pose preview', () => {
    // Manual pose preview works immediately
    controller.triggerPosePreview('curious', 1500);
    expect(controller.getCurrentSpriteKey()).toBe('curious');
    jest.advanceTimersByTime(1600);
    expect(controller.getCurrentSpriteKey()).toBe('idle');

    // Occasional idle curious head-tilt triggers within IDLE_CURIOUS_MAX_MS and returns to idle
    let sawCurious = false;
    for (let i = 0; i < 420; i++) {
      jest.advanceTimersByTime(100);
      if (controller.getCurrentSpriteKey() === 'curious') {
        sawCurious = true;
        break;
      }
    }
    expect(sawCurious).toBe(true);

    jest.advanceTimersByTime(spriteAnimator.IDLE_CURIOUS_DURATION_MS + 200);
    expect(['idle', 'blink']).toContain(controller.getCurrentSpriteKey());
  });

  test('setActionLoopPreview cycles walking, eating, happy, curious loops and clears cleanly to idle', () => {
    controller.setActionLoopPreview('eating');
    expect(controller.getActionLoopPreview()).toBe('eating');
    expect(controller.getCurrentState()).toBe('eating');
    const eatFrames = new Set([controller.getCurrentSpriteKey()]);
    for (let i = 0; i < 6; i++) {
      jest.advanceTimersByTime(200);
      eatFrames.add(controller.getCurrentSpriteKey());
    }
    expect(eatFrames.has('eating1')).toBe(true);
    expect(eatFrames.has('eating2')).toBe(true);

    controller.setActionLoopPreview('walking');
    const walkFrames = new Set([controller.getCurrentSpriteKey()]);
    for (let i = 0; i < 8; i++) {
      jest.advanceTimersByTime(150);
      walkFrames.add(controller.getCurrentSpriteKey());
    }
    expect(walkFrames.has('walk1')).toBe(true);
    expect(walkFrames.has('walk2')).toBe(true);

    controller.setActionLoopPreview('happy');
    const happyFrames = new Set([controller.getCurrentSpriteKey()]);
    for (let i = 0; i < 6; i++) {
      jest.advanceTimersByTime(200);
      happyFrames.add(controller.getCurrentSpriteKey());
    }
    expect(happyFrames.has('happy')).toBe(true);
    expect(happyFrames.has('jump')).toBe(true);

    controller.setActionLoopPreview('curious');
    expect(controller.getCurrentSpriteKey()).toBe('curious');

    controller.setActionLoopPreview('look_down');
    expect(controller.getCurrentSpriteKey()).toBe('look_down');

    controller.setActionLoopPreview('sniff');
    expect(controller.getCurrentSpriteKey()).toBe('sniff');
    expect(kiwiWrapper.classList.contains('kiwi-sniffing')).toBe(true);
    jest.advanceTimersByTime(spriteAnimator.IDLE_SNIFF_PROBE_MS + 120);
    expect(controller.getCurrentSpriteKey()).toBe('curious');
    expect(kiwiWrapper.classList.contains('kiwi-sniffing')).toBe(false);

    controller.setActionLoopPreview('idle');
    expect(controller.getActionLoopPreview()).toBeNull();
    expect(controller.getCurrentState()).toBe('idle');
  });

  test('plays kiwi-specific desk-sniff then curious head-tilt sequence and cancels cleanly on movement', () => {
    const started = controller.triggerSniffSequence();
    expect(started).toBe(true);
    expect(controller.getCurrentSpriteKey()).toBe('sniff');
    expect(kiwiWrapper.classList.contains('kiwi-sniffing')).toBe(true);

    // Transitions from desk-sniff to curious head-tilt
    jest.advanceTimersByTime(spriteAnimator.IDLE_SNIFF_PROBE_MS + 50);
    expect(controller.getCurrentSpriteKey()).toBe('curious');
    expect(kiwiWrapper.classList.contains('kiwi-sniffing')).toBe(false);

    // Returns cleanly to idle after tilt
    jest.advanceTimersByTime(spriteAnimator.IDLE_SNIFF_TILT_MS + 50);
    expect(['idle', 'blink']).toContain(controller.getCurrentSpriteKey());

    // Interrupting mid-sniff with walking immediately cancels sniff and class
    expect(controller.triggerSniffSequence()).toBe(true);
    expect(controller.getCurrentSpriteKey()).toBe('sniff');
    currentAction = 'moving';
    controller.tick(true);
    expect(kiwiWrapper.classList.contains('kiwi-sniffing')).toBe(false);
    expect(controller.getCurrentState()).toBe('walking');
  });

  test('occasionally pauses to watch the mouse cursor in 2D (up/level/down + left/right) and resumes cleanly', () => {
    controller.destroy();
    let cursor = { x: 100, y: 120 }; // upper-left of center (250, 250)
    const flips = [];
    const watchStates = [];

    controller = spriteAnimator.init({
      kiwiImg,
      kiwiWrapper,
      kiwiShadow,
      getCurrentAction: () => currentAction,
      getPetState: () => petState,
      getCpuUsage: () => cpuUsage,
      getIsAlarmActive: () => isAlarmActive,
      getIsDragging: () => isDragging,
      getCursorPos: () => cursor,
      getKiwiCenter: () => ({ centerX: 250, centerY: 250 }),
      onFlipChange: (dir) => flips.push(dir),
      onWatchCursorChange: (active) => watchStates.push(active)
    });

    expect(controller.triggerWatchCursorSequence(1000)).toBe(true);
    expect(watchStates).toEqual([true]);
    expect(flips).toEqual([-1]);
    expect(controller.getCurrentSpriteKey()).toBe('curious');

    // Move cursor to lower-right (poll runs at 180ms & 360ms; flip cooldown is 260ms)
    cursor = { x: 420, y: 400 };
    jest.advanceTimersByTime(380);
    expect(flips).toEqual([-1, 1]);
    expect(controller.getCurrentSpriteKey()).toBe('look_down');

    // Move cursor level
    cursor = { x: 420, y: 255 };
    jest.advanceTimersByTime(220);
    expect(controller.getCurrentSpriteKey()).toBe('idle');

    // Ends after duration and resumes wandering
    jest.advanceTimersByTime(600);
    expect(watchStates).toEqual([true, false]);

    // Force-triggering from Settings pose preview overrides active static pose and stops cleanly on clear
    controller.triggerPosePreview('sleep', 5000);
    expect(controller.getCurrentSpriteKey()).toBe('sleep');
    expect(controller.triggerWatchCursorSequence(8000, { force: true })).toBe(true);
    expect(watchStates).toEqual([true, false, true]);
    controller.triggerPosePreview('clear');
    expect(watchStates).toEqual([true, false, true, false]);
  });

  test('applies vertical gaze (up/level/down) during both standing and chasing laser red-dot phases', () => {
    const laser = require('../../src/views/main/modules/laser');

    // Pure helper checks
    expect(laser.resolveLaserGazePose(-90, { chasing: false }).action).toBe('laser-look-up');
    expect(laser.resolveLaserGazePose(90, { chasing: false }).action).toBe('laser-look-down');
    expect(laser.resolveLaserGazePose(10, { chasing: false }).action).toBe('laser-look-level');
    expect(laser.resolveLaserGazePose(-90, { chasing: true }).action).toBe('laser-chase-up');
    expect(laser.resolveLaserGazePose(90, { chasing: true }).action).toBe('laser-chase-down');
    expect(laser.resolveLaserGazePose(10, { chasing: true }).action).toBe('chasing');

    // Standing laser gaze
    currentAction = 'laser-look-up';
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('curious');

    currentAction = 'laser-look-down';
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('look_down');

    currentAction = 'laser-look-level';
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('idle');

    // Chasing laser gaze takes priority over kiwi-chasing/walking classes for up/down,
    // while level chasing falls through to walking stride cycle
    kiwiWrapper.classList.add('kiwi-chasing', 'walking');

    currentAction = 'laser-chase-up';
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('curious');

    currentAction = 'laser-chase-down';
    controller.tick(true);
    expect(controller.getCurrentSpriteKey()).toBe('look_down');

    currentAction = 'chasing';
    controller.tick(true);
    expect(controller.getCurrentState()).toBe('walking');
  });
});
