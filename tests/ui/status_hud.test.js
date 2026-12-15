/**
 * @jest-environment jsdom
 */

const statusHud = require('../../src/views/main/modules/status_hud');
const interaction = require('../../src/views/main/modules/interaction');

describe('Pet RPG Status HUD Unit Tests (HP / MP / SP)', () => {
  let hudEl;
  let petState;
  let cpuUsage;
  let hud;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="pet-status-hud" class="pet-status-hud">
        <div class="hud-bar-row hud-hp" data-bar="hp">
          <span class="hud-label">HP</span>
          <div class="hud-track"><div id="hud-fill-hp" class="hud-fill"></div></div>
          <span id="hud-val-hp" class="hud-val">100</span>
        </div>
        <div class="hud-bar-row hud-mp" data-bar="mp">
          <span class="hud-label">MP</span>
          <div class="hud-track"><div id="hud-fill-mp" class="hud-fill"></div></div>
          <span id="hud-val-mp" class="hud-val">100</span>
        </div>
        <div class="hud-bar-row hud-sp" data-bar="sp">
          <span class="hud-label">SP</span>
          <div class="hud-track"><div id="hud-fill-sp" class="hud-fill"></div></div>
          <span id="hud-val-sp" class="hud-val">100</span>
        </div>
      </div>
    `;

    hudEl = document.getElementById('pet-status-hud');
    petState = {
      hunger: 85,
      mood: 70,
      settings: {
        showStatusBars: true,
        enableHungerSystem: true,
        enableCpuSweat: true
      }
    };
    cpuUsage = 24;

    hud = statusHud.init({
      hudEl,
      getPetState: () => petState,
      getCpuUsage: () => cpuUsage
    });
  });

  test('renders HP, MP, and SP (100 - CPU) as plain numbers without % and updates threshold states', () => {
    expect(hudEl.style.display).toBe('flex');
    expect(document.getElementById('hud-fill-hp').style.width).toBe('85%');
    expect(document.getElementById('hud-val-hp').textContent).toBe('85');
    expect(document.getElementById('hud-fill-mp').style.width).toBe('70%');
    expect(document.getElementById('hud-val-mp').textContent).toBe('70');
    expect(document.getElementById('hud-fill-sp').style.width).toBe('76%');
    expect(document.getElementById('hud-val-sp').textContent).toBe('76');
    expect(hudEl.textContent).not.toContain('%');

    // HP floors at 1 (never 0) and high CPU drops SP into danger (< 25)
    petState.hunger = 0;
    petState.mood = 20;
    cpuUsage = 88;
    hud.update();

    expect(document.getElementById('hud-val-hp').textContent).toBe('1');
    expect(document.getElementById('hud-fill-hp').style.width).toBe('1%');
    expect(hudEl.querySelector('[data-bar="hp"]').classList.contains('is-danger')).toBe(true);
    expect(hudEl.querySelector('[data-bar="mp"]').classList.contains('is-low')).toBe(true);
    expect(document.getElementById('hud-val-sp').textContent).toBe('12');
    expect(document.getElementById('hud-fill-sp').style.width).toBe('12%');
    expect(hudEl.querySelector('[data-bar="sp"]').classList.contains('is-danger')).toBe(true);
  });

  test('hides HP/MP rows when enableHungerSystem is false and hides entire HUD when showStatusBars is false', () => {
    petState.settings.enableHungerSystem = false;
    hud.update();

    expect(hudEl.style.display).toBe('flex');
    expect(hudEl.querySelector('[data-bar="hp"]').style.display).toBe('none');
    expect(hudEl.querySelector('[data-bar="mp"]').style.display).toBe('none');
    expect(hudEl.querySelector('[data-bar="sp"]').style.display).toBe('flex');

    petState.settings.showStatusBars = false;
    hud.update();
    expect(hudEl.style.display).toBe('none');
  });

  test('hides numbers by default and toggles visibility via showStatusBarNumbers setting', () => {
    expect(hudEl.classList.contains('hide-numbers')).toBe(true);
    expect(document.getElementById('hud-val-hp').style.display).toBe('none');
    expect(document.getElementById('hud-val-mp').style.display).toBe('none');
    expect(document.getElementById('hud-val-sp').style.display).toBe('none');

    petState.settings.showStatusBarNumbers = true;
    hud.update();

    expect(hudEl.classList.contains('hide-numbers')).toBe(false);
    expect(document.getElementById('hud-val-hp').style.display).toBe('');

    petState.settings.showStatusBarNumbers = false;
    hud.update();

    expect(hudEl.classList.contains('hide-numbers')).toBe(true);
    expect(document.getElementById('hud-val-hp').style.display).toBe('none');
  });

  test('shouldAutoSelfFeed triggers only when HP <= 1, idle/moving, uninterrupted, and rare roll succeeds', () => {
    expect(statusHud.shouldAutoSelfFeed({ hunger: 2, rng: () => 0.01 })).toBe(false);
    expect(statusHud.shouldAutoSelfFeed({ hunger: 1, hungerEnabled: false, rng: () => 0.01 })).toBe(false);
    expect(statusHud.shouldAutoSelfFeed({ hunger: 1, action: 'sleeping', rng: () => 0.01 })).toBe(false);
    expect(statusHud.shouldAutoSelfFeed({ hunger: 1, isAlarmActive: true, rng: () => 0.01 })).toBe(false);
    expect(statusHud.shouldAutoSelfFeed({ hunger: 1, rng: () => 0.5 })).toBe(false);
    expect(statusHud.shouldAutoSelfFeed({ hunger: 1, rng: () => 0.01 })).toBe(true);
    expect(statusHud.shouldAutoSelfFeed({ hunger: 0, rng: () => 0.01 })).toBe(true);
  });

  test('rollStatDecayAmount produces subtle randomness (0/1/2) with exact expected value 1.0', () => {
    expect(statusHud.rollStatDecayAmount(() => 0.0)).toBe(0);
    expect(statusHud.rollStatDecayAmount(() => 0.24)).toBe(0);
    expect(statusHud.rollStatDecayAmount(() => 0.25)).toBe(1);
    expect(statusHud.rollStatDecayAmount(() => 0.74)).toBe(1);
    expect(statusHud.rollStatDecayAmount(() => 0.75)).toBe(2);
    expect(statusHud.rollStatDecayAmount(() => 0.99)).toBe(2);

    // Uniform grid across [0, 1) verifies exact expected value = 1.0
    const samples = 1000;
    let sum = 0;
    for (let i = 0; i < samples; i++) {
      sum += statusHud.rollStatDecayAmount(() => i / samples);
    }
    expect(sum / samples).toBe(1.0);
  });

  test('petting interaction recovers +15 MP immediately on every stroke (not only on completion)', () => {
    jest.useFakeTimers();
    document.body.innerHTML += `
      <div id="kiwi-wrapper"></div>
      <div id="kiwi-heart" style="display:none;"></div>
    `;
    const kiwi = document.getElementById('kiwi-wrapper');
    let currentAction = 'idle';
    const moodState = { hunger: 50, mood: 40, settings: { showStatusBars: true, enableHungerSystem: true } };
    const savePetState = jest.fn();
    const showTempBubble = jest.fn();

    interaction.init({
      kiwi,
      getCurrentAction: () => currentAction,
      setCurrentAction: (a) => { currentAction = a; },
      physics: { getIsDragging: () => false },
      getIsDraggingOutfit: () => false,
      getIsDraggingBed: () => false,
      petState: moodState,
      savePetState,
      showTempBubble
    });

    interaction.startPettingMode();

    const triggerStroke = () => {
      const ev = new MouseEvent('mousemove');
      Object.defineProperty(ev, 'movementX', { value: 320 });
      Object.defineProperty(ev, 'movementY', { value: 0 });
      kiwi.dispatchEvent(ev);
    };

    // Stroke 1: recovers random 12~18 MP immediately, bubble not shown yet
    triggerStroke();
    const after1 = moodState.mood;
    expect(after1).toBeGreaterThanOrEqual(52);
    expect(after1).toBeLessThanOrEqual(58);
    expect(savePetState).toHaveBeenCalledTimes(1);
    expect(showTempBubble).not.toHaveBeenCalled();

    jest.advanceTimersByTime(850);

    // Stroke 2: recovers random 12~18 MP immediately
    triggerStroke();
    const after2 = moodState.mood;
    expect(after2 - after1).toBeGreaterThanOrEqual(12);
    expect(after2 - after1).toBeLessThanOrEqual(18);
    expect(savePetState).toHaveBeenCalledTimes(2);

    jest.advanceTimersByTime(850);

    // Stroke 3: recovers random 12~18 MP immediately, and completion dialogue fires after cooldown
    triggerStroke();
    const after3 = moodState.mood;
    expect(after3 - after2).toBeGreaterThanOrEqual(12);
    expect(after3 - after2).toBeLessThanOrEqual(18);
    expect(savePetState).toHaveBeenCalledTimes(3);

    jest.advanceTimersByTime(850);
    expect(showTempBubble).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  test('menu-free direct rubbing triggers petting on back-and-forth strokes without false-triggering on single pass-by', () => {
    jest.useFakeTimers();
    document.body.innerHTML += `
      <div id="kiwi-wrapper"></div>
      <div id="kiwi-heart" style="display:none;"></div>
    `;
    const kiwi = document.getElementById('kiwi-wrapper');
    let currentAction = 'idle';
    const moodState = { hunger: 50, mood: 40, settings: { showStatusBars: true, enableHungerSystem: true } };
    const savePetState = jest.fn();
    const showTempBubble = jest.fn();
    const onPettingStateChange = jest.fn();

    interaction.init({
      kiwi,
      getCurrentAction: () => currentAction,
      setCurrentAction: (a) => { currentAction = a; },
      physics: { getIsDragging: () => false },
      getIsDraggingOutfit: () => false,
      getIsDraggingBed: () => false,
      petState: moodState,
      savePetState,
      showTempBubble,
      onPettingStateChange
    });

    const moveMouse = (dx, dy = 0) => {
      const ev = new MouseEvent('mousemove', { clientX: 80, clientY: 60 });
      Object.defineProperty(ev, 'movementX', { value: dx });
      Object.defineProperty(ev, 'movementY', { value: dy });
      kiwi.dispatchEvent(ev);
    };

    // Casual single-direction pass-by and tiny hand jitter should NOT trigger petting
    moveMouse(180);
    moveMouse(180);
    moveMouse(10);
    moveMouse(-10);
    moveMouse(10);
    moveMouse(-10);
    expect(savePetState).not.toHaveBeenCalled();
    expect(moodState.mood).toBe(40);

    // Leaving or clicking should reset rub progress
    kiwi.dispatchEvent(new MouseEvent('mouseleave'));

    // Deliberate back-and-forth rubbing (>= 4 reversals with >= 22px segments & > 420px total) SHOULD trigger petting
    moveMouse(90);
    moveMouse(-90);
    moveMouse(90);
    moveMouse(-90);
    moveMouse(90);
    expect(savePetState).toHaveBeenCalledTimes(1);
    expect(moodState.mood).toBeGreaterThanOrEqual(52);
    expect(onPettingStateChange).toHaveBeenCalledWith(true);

    // Regression: petting triggered while walking must return to 'idle' (never restore stale 'moving')
    jest.advanceTimersByTime(850);
    currentAction = 'moving';
    kiwi.classList.add('walking');
    moveMouse(90);
    moveMouse(-90);
    moveMouse(90);
    moveMouse(-90);
    moveMouse(90);
    expect(currentAction).toBe('petting');
    expect(kiwi.classList.contains('walking')).toBe(false);
    jest.advanceTimersByTime(850);
    expect(currentAction).toBe('idle');

    jest.useRealTimers();
  });

  test('rollStatRecoveryAmount produces natural random spread around base with minimum 1', () => {
    expect(statusHud.rollStatRecoveryAmount(15, 3, () => 0.0)).toBe(12);
    expect(statusHud.rollStatRecoveryAmount(15, 3, () => 0.5)).toBe(15);
    expect(statusHud.rollStatRecoveryAmount(15, 3, () => 0.999)).toBe(18);
    expect(statusHud.rollStatRecoveryAmount(2, 5, () => 0.0)).toBe(1);
  });

  test('renders clickable Todo HUD badge with active, today, and overdue states', () => {
    const { formatLocalDate, addDaysLocal } = require('../../src/utils/todo_store');
    const today = formatLocalDate();
    const yesterday = addDaysLocal(new Date(), -1);
    const tomorrow = addDaysLocal(new Date(), 1);

    const todoBadgeEl = document.createElement('button');
    todoBadgeEl.id = 'pet-todo-badge';
    todoBadgeEl.innerHTML = '<span id="pet-todo-badge-text">待辦</span>';
    document.body.appendChild(todoBadgeEl);

    const onOpenTodo = jest.fn();
    const state = { settings: {}, hunger: 100, mood: 100, todos: [] };
    const badgeHud = statusHud.init({
      hudEl: null,
      todoBadgeEl,
      getPetState: () => state,
      getCpuUsage: () => 0,
      onOpenTodo
    });

    expect(todoBadgeEl.classList.contains('is-clear')).toBe(true);
    expect(todoBadgeEl.style.display).toBe('none');

    state.todos = [{ id: '1', text: '一般待辦', done: false, dueDate: tomorrow }];
    badgeHud.update();
    expect(todoBadgeEl.style.display).toBe('inline-flex');
    expect(todoBadgeEl.classList.contains('is-active')).toBe(true);
    expect(todoBadgeEl.querySelector('#pet-todo-badge-text').textContent).toBe('待辦 1');

    state.todos.push({ id: '2', text: '今日待辦', done: false, dueDate: today });
    badgeHud.update();
    expect(todoBadgeEl.classList.contains('is-today')).toBe(true);
    expect(todoBadgeEl.querySelector('#pet-todo-badge-text').textContent).toBe('今日 1 · 2');

    state.todos.push({ id: '3', text: '逾期待辦', done: false, dueDate: yesterday });
    badgeHud.update();
    expect(todoBadgeEl.classList.contains('is-overdue')).toBe(true);
    expect(todoBadgeEl.querySelector('#pet-todo-badge-text').textContent).toBe('逾期 1 · 3');

    todoBadgeEl.click();
    expect(onOpenTodo).toHaveBeenCalledTimes(1);
  });
});
