/**
 * @jest-environment jsdom
 */

const ballGameModule = require('../../src/views/main/modules/ball_game');

describe('Fetch Ball Mini-Game UI Tests', () => {
  let ipcSend;
  let ipcListeners;
  let petState;
  let savePetState;
  let showTempBubble;
  let winPos;
  let currentAction;
  let ctrl;

  beforeEach(() => {
    jest.useFakeTimers();
    ipcListeners = {};
    ipcSend = jest.fn();
    petState = { mood: 60, hunger: 90, settings: {} };
    savePetState = jest.fn();
    showTempBubble = jest.fn();
    winPos = { x: 100, y: 100 };
    currentAction = 'idle';

    document.body.innerHTML = `
      <div id="kiwi-wrapper">
        <div id="kiwi-heart" style="display: none;">❤️</div>
        <img id="kiwi-img" src="../../../assets/images/kiwi.png" />
      </div>
    `;
    const kiwi = document.getElementById('kiwi-img');
    kiwi.getBoundingClientRect = () => ({ left: 100, top: 100, width: 100, height: 100 });

    global.requestAnimationFrame = (cb) => setTimeout(cb, 16);
    global.cancelAnimationFrame = (id) => clearTimeout(id);

    ctrl = ballGameModule.init({
      ipcRenderer: {
        send: ipcSend,
        on: (ch, fn) => { ipcListeners[ch] = fn; }
      },
      kiwi,
      petState,
      savePetState,
      showTempBubble,
      getRealWindowPos: () => ({ ...winPos }),
      physics: { getIsDragging: () => false },
      laser: { getIsLaserGameActive: () => false, toggleLaserGame: jest.fn() },
      setCurrentAction: (a) => { currentAction = a; },
      getCurrentAction: () => currentAction,
      setWindowPos: (nx, ny) => { winPos = { x: nx, y: ny }; }
    });
  });

  afterEach(() => {
    if (ctrl && ctrl.getIsActive()) ctrl.toggleBallGame(false);
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('starts overlay with curious pose, gets excited right before/at stop, chases, restores MP, and respawns ball', () => {
    ctrl.toggleBallGame(true);
    expect(ctrl.getIsActive()).toBe(true);
    expect(ipcSend).toHaveBeenCalledWith('toggle-ball-overlay', true, expect.any(Object));
    expect(document.getElementById('kiwi-img').src).toContain('kiwi_curious.png');

    // Ball slowing down right before stopping -> excited jump + happy sprite
    ipcListeners['ball-game-event'](null, { type: 'ball-slowing', screenX: 370, screenY: 250 });
    expect(currentAction).toBe('ball-excited');
    expect(document.getElementById('kiwi-img').src).toContain('kiwi_happy.png');

    // Ball stops 120px away from Kiwi center (250, 250) -> at (370, 250)
    ipcListeners['ball-game-event'](null, { type: 'ball-stopped', screenX: 370, screenY: 250 });

    // Advance animation frames until Kiwi reaches the ball
    jest.advanceTimersByTime(700);

    expect(ctrl.getScore()).toBe(1);
    expect(petState.mood).toBeGreaterThanOrEqual(69); // 60 + (9..15)
    expect(petState.mood).toBeLessThanOrEqual(75);
    expect(savePetState).toHaveBeenCalled();
    expect(ipcSend).toHaveBeenCalledWith('ball-overlay-command', expect.objectContaining({
      type: 'ball-picked-up',
      score: 1
    }));
    expect(showTempBubble).toHaveBeenCalledWith(expect.stringMatching(/心情 \+\d+/), expect.any(Number));

    // After celebration delay, ball respawns near Kiwi
    jest.advanceTimersByTime(900);
    expect(ipcSend).toHaveBeenCalledWith('ball-overlay-command', expect.objectContaining({
      type: 'respawn-ball'
    }));
  });

  test('exits cleanly on exit-requested event', () => {
    ctrl.toggleBallGame(true);
    ipcListeners['ball-game-event'](null, { type: 'exit-requested' });
    expect(ctrl.getIsActive()).toBe(false);
    expect(ipcSend).toHaveBeenCalledWith('toggle-ball-overlay', false);
  });

  test('tracks flying ball in 2D (left/right flip + up/level/down gaze sprites)', () => {
    ctrl.toggleBallGame(true);
    const wrapper = document.getElementById('kiwi-wrapper');
    const kiwiImg = document.getElementById('kiwi-img');

    // Ball flies upper-left of Kiwi center (250, 250) -> flip -1, look up (curious)
    ipcListeners['ball-game-event'](null, { type: 'ball-moved', screenX: 120, screenY: 120 });
    jest.advanceTimersByTime(180);
    expect(wrapper.style.getPropertyValue('--flip')).toBe('-1');
    expect(currentAction).toBe('ball-look-up');
    expect(kiwiImg.src).toContain('kiwi_curious.png');

    // After cooldown, ball moves level-right -> flip 1, look level (kiwi.png)
    jest.advanceTimersByTime(320);
    ipcListeners['ball-game-event'](null, { type: 'ball-moved', screenX: 460, screenY: 255 });
    jest.advanceTimersByTime(180);
    expect(wrapper.style.getPropertyValue('--flip')).toBe('1');
    expect(currentAction).toBe('ball-look-level');
    expect(kiwiImg.src).toContain('kiwi.png');

    // Ball drops lower-right -> look down (kiwi_look_down.png)
    ipcListeners['ball-game-event'](null, { type: 'ball-moved', screenX: 460, screenY: 410 });
    jest.advanceTimersByTime(180);
    expect(currentAction).toBe('ball-look-down');
    expect(kiwiImg.src).toContain('kiwi_look_down.png');
  });
});
