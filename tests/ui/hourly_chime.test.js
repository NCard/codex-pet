/**
 * @jest-environment jsdom
 */

const hourlyChime = require('../../src/views/main/modules/hourly_chime');
const { defaultScheduler } = require('../../src/utils/scheduler');
const audio = require('../../src/utils/audio');

describe('Hourly Chime Module UI Tests', () => {
  let kiwi;
  let petState;
  let showTempBubble;
  let playHourlyChime;
  let isAlarmActive;
  let chatInput;

  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '<div id="kiwi"></div>';
    kiwi = document.getElementById('kiwi');
    chatInput = { style: { display: 'none' } };
    isAlarmActive = false;
    showTempBubble = jest.fn();
    playHourlyChime = jest.fn();
    petState = {
      settings: {
        enableHourlyChime: true,
        enableAlarmSound: true
      }
    };

    hourlyChime.init({
      getPetState: () => petState,
      getCurrentAction: () => 'idle',
      getIsWorking: () => false,
      getIsAlarmActive: () => isAlarmActive,
      laser: { getIsLaserGameActive: () => false },
      chatInput,
      kiwi,
      showTempBubble,
      playHourlyChime
    });
  });

  afterEach(() => {
    hourlyChime.destroy();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('registers pet:hourly-chime in unified Scheduler when enabled and unregisters when disabled', () => {
    expect(defaultScheduler.has(hourlyChime.TASK_ID)).toBe(true);

    petState.settings.enableHourlyChime = false;
    hourlyChime.refreshConfig();
    expect(defaultScheduler.has(hourlyChime.TASK_ID)).toBe(false);

    petState.settings.enableHourlyChime = true;
    hourlyChime.refreshConfig();
    expect(defaultScheduler.has(hourlyChime.TASK_ID)).toBe(true);
  });

  test('getHourlyChimeMessage formats time-of-day friendly greetings', () => {
    expect(hourlyChime.getHourlyChimeMessage(0)).toContain('00:00');
    expect(hourlyChime.getHourlyChimeMessage(8)).toContain('08:00');
    expect(hourlyChime.getHourlyChimeMessage(12)).toContain('12:00');
    expect(hourlyChime.getHourlyChimeMessage(15)).toContain('15:00');
    expect(hourlyChime.getHourlyChimeMessage(18)).toContain('18:00');
    expect(hourlyChime.getHourlyChimeMessage(23)).toContain('23:00');
  });

  test('chimes strictly once per top-of-the-hour and skips non-:00 minutes', () => {
    // Non-top-of-hour -> does not fire
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 15, 30, 0))).toBe(false);
    expect(showTempBubble).not.toHaveBeenCalled();

    // Top of the hour 15:00 -> fires bubble, sound, and jump
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 15, 0, 5))).toBe(true);
    expect(showTempBubble).toHaveBeenCalledTimes(1);
    expect(showTempBubble.mock.calls[0][0]).toContain('15:00');
    expect(playHourlyChime).toHaveBeenCalledTimes(1);
    expect(kiwi.classList.contains('jumping')).toBe(true);

    // Second check in same hour (15:00:20) -> deduplicated
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 15, 0, 20))).toBe(false);
    expect(showTempBubble).toHaveBeenCalledTimes(1);

    // Next hour 16:00 -> fires again
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 16, 0, 0))).toBe(true);
    expect(showTempBubble).toHaveBeenCalledTimes(2);
    expect(showTempBubble.mock.calls[1][0]).toContain('16:00');
  });

  test('respects enableHourlyChime=false, enableAlarmSound=false, and busy states', () => {
    petState.settings.enableHourlyChime = false;
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 10, 0, 0))).toBe(false);
    expect(showTempBubble).not.toHaveBeenCalled();

    // Re-enable, mute sound
    petState.settings.enableHourlyChime = true;
    petState.settings.enableAlarmSound = false;
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 10, 0, 0))).toBe(true);
    expect(showTempBubble).toHaveBeenCalledTimes(1);
    expect(playHourlyChime).not.toHaveBeenCalled();

    // Skip when alarm is ringing or chat input is open
    isAlarmActive = true;
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 11, 0, 0))).toBe(false);
    isAlarmActive = false;
    chatInput.style.display = 'block';
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 12, 0, 0))).toBe(false);
    expect(showTempBubble).toHaveBeenCalledTimes(1);
  });

  test('passes soundVolume to audio and respects enableHourlyChimeSound=false', () => {
    petState.settings.enableAlarmSound = true;
    petState.settings.enableHourlyChimeSound = true;
    petState.settings.soundVolume = 40;

    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 14, 0, 0))).toBe(true);
    expect(playHourlyChime).toHaveBeenCalledWith(0.18, 40);

    // Muting hourly chime sound independently still shows bubble without playing sound
    petState.settings.enableHourlyChimeSound = false;
    expect(hourlyChime.checkNow(new Date(2026, 11, 2, 15, 0, 0))).toBe(true);
    expect(showTempBubble).toHaveBeenCalledTimes(2);
    expect(playHourlyChime).toHaveBeenCalledTimes(1);

    // Volume helper scales cleanly and mutes at 0
    expect(audio.resolveEffectiveVolume(0.25, 0)).toBe(0);
    expect(audio.resolveEffectiveVolume(0.25, 70)).toBeCloseTo(0.25, 5);
    expect(audio.resolveEffectiveVolume(0.25, 100)).toBeGreaterThan(0.25);
    expect(audio.resolveEffectiveVolume(0.25, 999)).toBeLessThanOrEqual(0.5);
  });
});
