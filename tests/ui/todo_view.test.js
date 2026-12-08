/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const htmlSource = fs.readFileSync(
  path.join(__dirname, '../../src/views/todo/todo.html'),
  'utf8'
);

describe('Todo v2 View UI Tests', () => {
  let tmpDir;
  let tmpPetStatePath;
  let tmpAlarmsPath;
  let ipcSendMock;
  let ipcOnMock;

  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-todo-test-'));
    tmpPetStatePath = path.join(tmpDir, 'pet_state.json');
    tmpAlarmsPath = path.join(tmpDir, 'alarms.json');

    fs.writeFileSync(tmpPetStatePath, JSON.stringify({
      hunger: 100,
      mood: 80,
      todos: [
        {
          id: 'todo-1',
          text: '準備週會簡報',
          done: false,
          priority: 'high',
          dueDate: '2026-12-08',
          tag: '工作',
          note: '補上 Q4 圖表',
          pinned: false,
          subtasks: [{ id: 'sub-1', text: '彙整數據', done: false }]
        },
        {
          id: 'todo-2',
          text: '已完成的舊待辦',
          done: true,
          priority: 'low',
          tag: '個人'
        }
      ]
    }, null, 2));
    fs.writeFileSync(tmpAlarmsPath, JSON.stringify([], null, 2));

    ipcSendMock = jest.fn();
    ipcOnMock = jest.fn();

    jest.doMock('electron', () => ({
      ipcRenderer: {
        send: ipcSendMock,
        on: ipcOnMock
      }
    }), { virtual: true });

    jest.doMock('../../src/utils/paths', () => ({
      petStatePath: tmpPetStatePath,
      alarmsPath: tmpAlarmsPath
    }));

    const bodyMatch = htmlSource.match(/<body>([\s\S]*?)<\/body>/i);
    document.body.innerHTML = bodyMatch ? bodyMatch[1].replace(/<script[\s\S]*?<\/script>/gi, '') : '';

    require('../../src/views/todo/todo.js');
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  });

  test('renders initial todos with stats, progress bar, and SVG icons', () => {
    expect(document.querySelectorAll('.todo-item').length).toBe(2);
    expect(document.getElementById('stat-active').textContent).toBe('1');
    expect(document.getElementById('stat-percent').textContent).toBe('50%');
    expect(document.querySelector('.header-icon svg')).not.toBeNull();
    expect(document.getElementById('btn-clear-done').style.display).toBe('inline-flex');
  });

  test('Quick-Add creates a new todo on Enter and updates list', () => {
    const input = document.getElementById('quick-todo-input');
    document.querySelector('[data-quick-priority="high"]').click();
    input.value = '寄出專案報告';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    const cards = document.querySelectorAll('.todo-item');
    expect(cards.length).toBe(3);
    const saved = JSON.parse(fs.readFileSync(tmpPetStatePath, 'utf8'));
    const added = saved.todos.find((t) => t.text === '寄出專案報告');
    expect(added).toBeDefined();
    expect(added.priority).toBe('high');
  });

  test('checking a todo sends todo-completed-reward IPC and clicking focus sends todo-start-focus IPC', () => {
    const focusBtn = document.querySelector('[data-todo-id="todo-1"] .focus-btn');
    focusBtn.click();
    expect(ipcSendMock).toHaveBeenCalledWith('todo-start-focus', {
      id: 'todo-1',
      text: '準備週會簡報',
      durationMins: 25
    });

    const checkbox = document.querySelector('[data-todo-id="todo-1"] .todo-checkbox');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    expect(ipcSendMock).toHaveBeenCalledWith('todo-completed-reward', {
      id: 'todo-1',
      text: '準備週會簡報'
    });
  });

  test('delete shows Undo Toast and clicking Undo restores the deleted todo', () => {
    const delBtn = document.querySelector('[data-todo-id="todo-1"] .delete-btn');
    delBtn.click();

    expect(document.querySelectorAll('.todo-item').length).toBe(1);
    const toast = document.getElementById('undo-toast');
    expect(toast.style.display).toBe('flex');

    document.getElementById('btn-undo-delete').click();
    expect(document.querySelectorAll('.todo-item').length).toBe(2);
    expect(toast.style.display).toBe('none');
  });

  test('filter tabs, live search, clear completed, and subtasks expansion work', () => {
    // Expand details and toggle subtask
    document.querySelector('[data-todo-id="todo-1"] .details-btn').click();
    const subCb = document.querySelector('[data-todo-id="todo-1"] .subtask-checkbox');
    expect(subCb).not.toBeNull();
    subCb.checked = true;
    subCb.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.querySelector('[data-todo-id="todo-1"] .subtask-pill').textContent).toContain('1/1');

    // Search filter
    const searchInput = document.getElementById('todo-search-input');
    searchInput.value = 'Q4';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.querySelectorAll('.todo-item').length).toBe(1);

    document.getElementById('btn-clear-search').click();
    expect(document.querySelectorAll('.todo-item').length).toBe(2);

    // Clear completed
    document.getElementById('btn-clear-done').click();
    expect(document.querySelectorAll('.todo-item').length).toBe(1);
  });

  test('Pin-on-Top and Mini Sticky Mode toggle classes, persist settings, and emit IPC', () => {
    const pinBtn = document.getElementById('btn-pin-window');
    const miniBtn = document.getElementById('btn-mini-mode');

    pinBtn.click();
    expect(pinBtn.classList.contains('active')).toBe(true);
    expect(ipcSendMock).toHaveBeenCalledWith('todo-set-always-on-top', true);

    miniBtn.click();
    expect(document.body.classList.contains('mini-mode')).toBe(true);
    expect(ipcSendMock).toHaveBeenCalledWith('todo-set-mini-mode', true);
    // Mini mode shows only active todos (1 active out of 2 total)
    expect(document.querySelectorAll('.todo-item').length).toBe(1);

    const saved = JSON.parse(fs.readFileSync(tmpPetStatePath, 'utf8'));
    expect(saved.settings.todoWindowPinned).toBe(true);
    expect(saved.settings.todoWindowMini).toBe(true);
  });
});
