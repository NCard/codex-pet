/**
 * @jest-environment jsdom
 */

const wandering = require('../../src/views/main/modules/wandering');

describe('Wandering Toggle & Settings UI Tests', () => {
  let kiwi;
  let kiwiWrapper;
  let currentAction;
  let petState;
  let pos;
  let movedCoords;
  let randomSpy;

  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = `
      <div id="kiwi-wrapper">
        <div id="kiwi"></div>
      </div>
    `;
    kiwi = document.getElementById('kiwi');
    kiwiWrapper = document.getElementById('kiwi-wrapper');
    currentAction = 'idle';
    pos = { x: 500, y: 300 };
    movedCoords = [];
    petState = {
      settings: {
        enableWandering: true,
        wanderFrequency: 'normal',
        wanderSpeed: 2.5,
        wanderRange: 'medium'
      }
    };

    wandering.init({
      laser: { getIsLaserGameActive: () => false },
      getCurrentAction: () => currentAction,
      setCurrentAction: (a) => { currentAction = a; },
      getPetState: () => petState,
      kiwi,
      getIsWorking: () => false,
      chatBubble: { style: { display: 'none' } },
      chatInput: { style: { display: 'none' } },
      getRealWindowPos: () => ({ ...pos }),
      getResolutionScale: () => 1,
      ipcRenderer: {
        send: (ch, nx, ny) => {
          if (ch === 'window-move') movedCoords.push({ x: nx, y: ny });
        }
      },
      setWindowPos: (nx, ny) => {
        pos = { x: nx, y: ny };
      }
    });
  });

  afterEach(() => {
    wandering.destroy();
    if (randomSpy) {
      randomSpy.mockRestore();
      randomSpy = null;
    }
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('resolveWanderConfig applies defaults, validates presets, and clamps speed', () => {
    const def = wandering.resolveWanderConfig({});
    expect(def.enableWandering).toBe(true);
    expect(def.wanderFrequency).toBe('normal');
    expect(def.wanderSpeed).toBe(2.5);
    expect(def.wanderRange).toBe('medium');

    const clamped = wandering.resolveWanderConfig({
      enableWandering: false,
      wanderFrequency: 'invalid',
      wanderSpeed: 99,
      wanderRange: 'horizontal'
    });
    expect(clamped.enableWandering).toBe(false);
    expect(clamped.wanderFrequency).toBe('normal');
    expect(clamped.wanderSpeed).toBe(5.0);
    expect(clamped.wanderRange).toBe('horizontal');
    expect(clamped.rangePreset.horizontalOnly).toBe(true);
  });

  test('disabling enableWandering prevents autonomous walks and stops an active walk on refreshConfig', () => {
    randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.1);

    // Autonomous walk starts on normal interval (3000ms)
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('moving');
    expect(kiwi.classList.contains('walking')).toBe(true);

    // Turning off wandering immediately stops the ongoing autonomous walk
    petState.settings.enableWandering = false;
    wandering.refreshConfig();
    expect(currentAction).toBe('idle');
    expect(kiwi.classList.contains('walking')).toBe(false);

    // Further time passes with no new autonomous walks
    const countBefore = movedCoords.length;
    jest.advanceTimersByTime(15000);
    expect(currentAction).toBe('idle');
    expect(movedCoords.length).toBe(countBefore);
  });

  test('explicit triggerWalk still works when autonomous wandering is disabled', () => {
    petState.settings.enableWandering = false;
    wandering.refreshConfig();

    const started = wandering.triggerWalk();
    expect(started).toBe(true);
    expect(currentAction).toBe('moving');
    expect(kiwiWrapper.style.getPropertyValue('--flip')).toMatch(/^-?1$/);
  });

  test('horizontal range mode moves along X without changing Y', () => {
    petState.settings.wanderRange = 'horizontal';
    petState.settings.wanderSpeed = 5.0;
    wandering.refreshConfig();

    randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.1);
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('moving');

    jest.advanceTimersByTime(2000);
    expect(currentAction).toBe('idle');
    expect(movedCoords.length).toBeGreaterThan(0);
    expect(pos.y).toBe(300);
    expect(pos.x).not.toBe(500);
  });

  test('rare frequency uses longer interval than active frequency', () => {
    randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.1);

    petState.settings.wanderFrequency = 'rare';
    wandering.refreshConfig();

    // At 3000ms rare (6000ms) has not fired yet
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('idle');

    // At 6000ms rare fires
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('moving');
  });

  test('medium wanderRange strictly stays inside the current display workArea without crossing to neighbor monitor', () => {
    const def = wandering.resolveWanderConfig({ wanderRange: 'medium' });
    expect(def.rangePreset.stayInCurrentDisplay).toBe(true);
    expect(def.rangePreset.longRoamChance).toBe(0);

    // Secondary monitor starts at x = 1920, width = 1920; pet starts near left edge of monitor 2
    wandering.destroy();
    pos = { x: 1930, y: 300 };
    movedCoords = [];
    currentAction = 'idle';
    wandering.init({
      laser: { getIsLaserGameActive: () => false },
      getCurrentAction: () => currentAction,
      setCurrentAction: (a) => { currentAction = a; },
      getPetState: () => petState,
      kiwi,
      getIsWorking: () => false,
      chatBubble: { style: { display: 'none' } },
      chatInput: { style: { display: 'none' } },
      getRealWindowPos: () => ({ ...pos }),
      getResolutionScale: () => 1,
      ipcRenderer: {
        send: (ch, nx, ny) => {
          if (ch === 'window-move') movedCoords.push({ x: nx, y: ny });
        },
        sendSync: (ch) => {
          if (ch === 'get-cursor-pos') {
            return {
              windowBounds: { x: pos.x, y: pos.y, width: 320, height: 560 },
              windowWorkArea: { x: 1920, y: 0, width: 1920, height: 1080 }
            };
          }
          return null;
        }
      },
      setWindowPos: (nx, ny) => {
        pos = { x: nx, y: ny };
      }
    });

    // Force random = 0 so moveX tries to go strongly left (towards monitor 1)
    randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.0);
    jest.advanceTimersByTime(3000);
    jest.advanceTimersByTime(3000);

    expect(movedCoords.length).toBeGreaterThan(0);
    for (const c of movedCoords) {
      expect(c.x).toBeGreaterThanOrEqual(1920);
      expect(c.x).toBeLessThanOrEqual(1920 + 1920 - 320);
    }
  });

  test('setMenuPaused(true) stops active walk immediately and resumes after setMenuPaused(false)', () => {
    randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.1);

    // Start an autonomous walk
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('moving');
    expect(kiwi.classList.contains('walking')).toBe(true);

    // Right-click menu opens -> immediately pauses wandering
    wandering.setMenuPaused(true);
    expect(currentAction).toBe('idle');
    expect(kiwi.classList.contains('walking')).toBe(false);

    // While menu stays open, no new autonomous walks start
    const countWhileOpen = movedCoords.length;
    jest.advanceTimersByTime(9000);
    expect(currentAction).toBe('idle');
    expect(movedCoords.length).toBe(countWhileOpen);

    // Closing menu resumes wandering
    wandering.setMenuPaused(false);
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('moving');
  });

  test('setOutfitPaused(true) stops active walk immediately and resumes after setOutfitPaused(false)', () => {
    randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0.1);

    // Start an autonomous walk
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('moving');
    expect(kiwi.classList.contains('walking')).toBe(true);

    // Opening wardrobe pauses wandering immediately
    wandering.setOutfitPaused(true);
    expect(currentAction).toBe('idle');
    expect(kiwi.classList.contains('walking')).toBe(false);

    // While wardrobe stays open, no new autonomous walks start
    const countWhileOpen = movedCoords.length;
    jest.advanceTimersByTime(9000);
    expect(currentAction).toBe('idle');
    expect(movedCoords.length).toBe(countWhileOpen);

    // Closing wardrobe resumes wandering automatically
    wandering.setOutfitPaused(false);
    jest.advanceTimersByTime(3000);
    expect(currentAction).toBe('moving');
  });
});
