/**
 * @jest-environment jsdom
 */

const companionMode = require('../../src/views/main/modules/companion_mode');

describe('Companion Mode (Daily / Focus) UI Tests', () => {
  let petState;
  let savePetState;
  let wandering;
  let monologue;
  let kiwiAccessory;
  let showTempBubble;
  let onModeChange;
  let ctrl;

  beforeEach(() => {
    jest.useFakeTimers();
    petState = {
      settings: {
        enableWandering: true,
        enableMonologue: true,
        enableAlarmSound: false,
        companionMode: 'daily'
      }
    };
    savePetState = jest.fn();
    wandering = { setFocusPaused: jest.fn() };
    monologue = { setFocusPaused: jest.fn() };
    kiwiAccessory = document.createElement('div');
    kiwiAccessory.style.display = 'none';
    showTempBubble = jest.fn();
    onModeChange = jest.fn();

    ctrl = companionMode.init({
      getPetState: () => petState,
      savePetState,
      wandering,
      monologue,
      kiwiAccessory,
      showTempBubble,
      getIsAlarmActive: () => false,
      onModeChange
    });
  });

  afterEach(() => {
    ctrl.destroy();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('toggles between daily and focus mode while preserving original wandering/monologue settings', () => {
    expect(ctrl.getMode()).toBe('daily');
    expect(ctrl.isFocusMode()).toBe(false);

    ctrl.toggleMode();
    expect(ctrl.getMode()).toBe('focus');
    expect(ctrl.isFocusMode()).toBe(true);
    expect(wandering.setFocusPaused).toHaveBeenLastCalledWith(true);
    expect(monologue.setFocusPaused).toHaveBeenLastCalledWith(true);
    expect(kiwiAccessory.dataset.companionIcon).toBe('focus');
    expect(kiwiAccessory.querySelector('svg.ui-icon-focus')).not.toBeNull();
    expect(kiwiAccessory.style.display).toBe('block');
    expect(petState.settings.enableWandering).toBe(true);
    expect(petState.settings.enableMonologue).toBe(true);
    expect(savePetState).toHaveBeenCalled();
    expect(onModeChange).toHaveBeenLastCalledWith('focus', { durationMins: 0 });

    ctrl.toggleMode();
    expect(ctrl.getMode()).toBe('daily');
    expect(wandering.setFocusPaused).toHaveBeenLastCalledWith(false);
    expect(monologue.setFocusPaused).toHaveBeenLastCalledWith(false);
    expect(kiwiAccessory.style.display).toBe('none');
    expect(onModeChange).toHaveBeenLastCalledWith('daily', { durationMins: 0 });
  });

  test('timed focus mode displays hourglass and auto-returns to daily mode with reminder when done', () => {
    ctrl.setMode('focus', { durationMins: 25 });
    expect(ctrl.isFocusMode()).toBe(true);
    expect(kiwiAccessory.dataset.companionIcon).toBe('hourglass');
    expect(kiwiAccessory.querySelector('svg.ui-icon-hourglass')).not.toBeNull();
    expect(ctrl.getFocusRemainingMs()).toBeGreaterThan(0);

    // Advance 25 minutes
    jest.advanceTimersByTime(25 * 60 * 1000);

    expect(ctrl.getMode()).toBe('daily');
    expect(wandering.setFocusPaused).toHaveBeenLastCalledWith(false);
    expect(monologue.setFocusPaused).toHaveBeenLastCalledWith(false);
    expect(kiwiAccessory.style.display).toBe('none');
    const lastBubble = showTempBubble.mock.calls[showTempBubble.mock.calls.length - 1][0];
    expect(lastBubble).toContain('25 分鐘專注達成');
  });
});
