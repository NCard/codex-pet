const fs = require('fs');
const crypto = require('crypto');
const { ipcRenderer } = require('electron');
const { petStatePath, alarmsPath } = require('../../utils/paths');
const { mountMultiDateCalendar } = require('../../utils/multi_date_calendar');
const { getUiIconSvg, hydrateUiIcons } = require('../../utils/ui_icons');
const {
  PRIORITIES,
  formatLocalDate,
  addDaysLocal,
  normalizePriority,
  normalizeDueDate,
  normalizeSubtasks,
  normalizeTodo,
  getDueStatus,
  getSubtaskProgress,
  getTodoStats,
  collectAllTags,
  filterAndSortTodos,
  reorderTodosByIds
} = require('../../utils/todo_store');

let petState = { todos: [] };
let alarms = [];

// UI 篩選與互動狀態
let activeTab = 'all';
let searchQuery = '';
let tagFilter = '';
let sortBy = 'smart';
let quickPriority = 'medium';
let quickDuePreset = '';
let editingTodoId = null;
const expandedTodoIds = new Set();

// 拖曳與復原狀態
let draggedTodoId = null;
let undoPayload = null;
let undoTimer = null;
let quickCalendarApi = null;

// 視窗置頂與迷你便條貼模式狀態
let isWindowPinned = false;
let isMiniMode = false;

// DOM 參考
const todoListEl = document.getElementById('todo-list');
const btnPinWindow = document.getElementById('btn-pin-window');
const btnMiniMode = document.getElementById('btn-mini-mode');
const quickInputEl = document.getElementById('quick-todo-input');
const btnQuickAdd = document.getElementById('btn-quick-add');
const btnToggleAdvanced = document.getElementById('btn-toggle-advanced');
const quickAdvancedPanel = document.getElementById('quick-advanced-panel');
const quickDueInput = document.getElementById('quick-due-input');
const quickTagInput = document.getElementById('quick-tag-input');
const quickNoteInput = document.getElementById('quick-note-input');
const quickSubtasksInput = document.getElementById('quick-subtasks-input');
const quickEnableAlarm = document.getElementById('quick-enable-alarm');
const quickAlarmSettings = document.getElementById('quick-alarm-settings');
const quickAlarmTime = document.getElementById('quick-alarm-time');
const quickAlarmRepeat = document.getElementById('quick-alarm-repeat');
const quickAlarmDays = document.getElementById('quick-alarm-days');
const quickAlarmCalendarWrap = document.getElementById('quick-alarm-calendar');

const btnClearDone = document.getElementById('btn-clear-done');
const searchInputEl = document.getElementById('todo-search-input');
const btnClearSearch = document.getElementById('btn-clear-search');
const tagFilterSelect = document.getElementById('todo-tag-filter');
const sortSelect = document.getElementById('todo-sort-select');
const tagDatalist = document.getElementById('todo-tag-datalist');

const undoToastEl = document.getElementById('undo-toast');
const undoToastText = document.getElementById('undo-toast-text');
const btnUndoDelete = document.getElementById('btn-undo-delete');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadState() {
  if (fs.existsSync(petStatePath)) {
    try {
      petState = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
    } catch (e) {
      petState = { todos: [] };
    }
  } else {
    petState = { todos: [] };
  }
  if (!Array.isArray(petState.todos)) petState.todos = [];
  petState.todos = petState.todos.map((item, idx) => normalizeTodo(item, idx));
  if (!petState.settings || typeof petState.settings !== 'object') {
    petState.settings = {};
  }
  isWindowPinned = Boolean(petState.settings.todoWindowPinned);
  isMiniMode = Boolean(petState.settings.todoWindowMini);
  applyWindowModeUI();

  if (fs.existsSync(alarmsPath)) {
    try {
      alarms = JSON.parse(fs.readFileSync(alarmsPath, 'utf8'));
    } catch (e) {
      alarms = [];
    }
  } else {
    alarms = [];
  }
  if (!Array.isArray(alarms)) alarms = [];
}

function saveState({ notifyAlarms = false } = {}) {
  try {
    fs.writeFileSync(petStatePath, JSON.stringify(petState, null, 2));
    ipcRenderer.send('pet-state-changed');
    if (notifyAlarms) {
      fs.writeFileSync(alarmsPath, JSON.stringify(alarms, null, 2));
      ipcRenderer.send('alarms-changed');
    }
  } catch (e) {
    console.error('Failed to save todo state:', e);
  }
}

function formatDueBadgeText(dueDate, dueStatus) {
  if (!dueDate) return '';
  if (dueStatus === 'overdue') return `逾期 ${dueDate.slice(5)}`;
  if (dueStatus === 'today') return '今天到期';
  const tomorrow = addDaysLocal(new Date(), 1);
  if (dueDate === tomorrow) return '明天到期';
  return dueDate.slice(5);
}

function updateStatsAndFilters() {
  const todos = petState.todos || [];
  const todayStr = formatLocalDate();
  const stats = getTodoStats(todos, todayStr);

  const statActiveEl = document.getElementById('stat-active');
  const statTodayEl = document.getElementById('stat-today');
  const statTodayChip = document.getElementById('stat-today-chip');
  const statOverdueEl = document.getElementById('stat-overdue');
  const statOverdueChip = document.getElementById('stat-overdue-chip');
  const statPercentEl = document.getElementById('stat-percent');
  const progressFillEl = document.getElementById('todo-progress-fill');

  if (statActiveEl) statActiveEl.textContent = String(stats.active);
  if (statTodayEl) statTodayEl.textContent = String(stats.today);
  if (statTodayChip) statTodayChip.style.display = stats.today > 0 ? 'inline-flex' : 'none';
  if (statOverdueEl) statOverdueEl.textContent = String(stats.overdue);
  if (statOverdueChip) statOverdueChip.style.display = stats.overdue > 0 ? 'inline-flex' : 'none';
  if (statPercentEl) statPercentEl.textContent = `${stats.percent}%`;
  if (progressFillEl) progressFillEl.style.width = `${stats.percent}%`;

  if (btnClearDone) {
    btnClearDone.style.display = stats.done > 0 ? 'inline-flex' : 'none';
  }

  const setTabCount = (id, count) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(count);
  };
  setTabCount('tab-count-all', stats.total);
  setTabCount('tab-count-active', stats.active);
  setTabCount('tab-count-today', stats.today + stats.overdue);
  setTabCount('tab-count-done', stats.done);

  // 更新標籤下拉選單與 datalist
  const allTags = collectAllTags(todos);
  if (tagDatalist) {
    tagDatalist.innerHTML = allTags.map((t) => `<option value="${escapeHtml(t)}"></option>`).join('');
  }
  if (tagFilterSelect) {
    const prev = tagFilter;
    tagFilterSelect.innerHTML = `<option value="">全部標籤</option>` +
      allTags.map((t) => `<option value="${escapeHtml(t)}">#${escapeHtml(t)}</option>`).join('');
    tagFilterSelect.value = allTags.includes(prev) ? prev : '';
    if (!allTags.includes(prev)) tagFilter = '';
  }
}

function showUndoToast(todo, linkedAlarm, index) {
  if (undoTimer) clearTimeout(undoTimer);
  undoPayload = { todo, linkedAlarm, index };
  const label = todo.text.length > 20 ? `${todo.text.slice(0, 20)}…` : todo.text;
  if (undoToastText) undoToastText.textContent = `已刪除「${label}」`;
  if (undoToastEl) undoToastEl.style.display = 'flex';
  undoTimer = setTimeout(() => {
    hideUndoToast();
  }, 5000);
}

function hideUndoToast() {
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  undoPayload = null;
  if (undoToastEl) undoToastEl.style.display = 'none';
}

function restoreDeletedTodo() {
  if (!undoPayload) return;
  const { todo, linkedAlarm, index } = undoPayload;
  const insertAt = Math.min(Math.max(0, index), petState.todos.length);
  petState.todos.splice(insertAt, 0, todo);
  let restoredAlarm = false;
  if (linkedAlarm) {
    alarms.push(linkedAlarm);
    restoredAlarm = true;
  }
  hideUndoToast();
  saveState({ notifyAlarms: restoredAlarm });
  renderTodos();
}

function resolveDueFromPreset(preset) {
  const now = new Date();
  if (preset === 'today') return formatLocalDate(now);
  if (preset === 'tomorrow') return addDaysLocal(now, 1);
  if (preset === 'week') return addDaysLocal(now, 7);
  return '';
}

function syncQuickDueButtons(activePreset) {
  quickDuePreset = activePreset;
  document.querySelectorAll('[data-quick-due]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-quick-due') === activePreset);
  });
  if (quickDueInput) {
    quickDueInput.value = resolveDueFromPreset(activePreset);
  }
}

function handleQuickAdd() {
  const text = (quickInputEl?.value || '').trim();
  if (!text) {
    if (quickInputEl) quickInputEl.focus();
    return;
  }

  const dueDate = normalizeDueDate(quickDueInput?.value || resolveDueFromPreset(quickDuePreset));
  const tag = (quickTagInput?.value || '').trim().slice(0, 16);
  const note = (quickNoteInput?.value || '').trim();
  const rawSubLines = (quickSubtasksInput?.value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const subtasks = normalizeSubtasks(rawSubLines);

  const newTodoId = crypto.randomUUID();
  let linkedAlarmId = null;
  let createdAlarm = null;

  if (quickEnableAlarm && quickEnableAlarm.checked) {
    const timeVal = quickAlarmTime?.value || '18:00';
    const repeatType = quickAlarmRepeat?.value || 'once';
    let days = [];
    if (repeatType === 'daily') days = [0, 1, 2, 3, 4, 5, 6];
    else if (repeatType === 'weekdays') days = [1, 2, 3, 4, 5];
    else if (repeatType === 'weekly' && quickAlarmDays) {
      days = Array.from(quickAlarmDays.querySelectorAll('input:checked')).map((cb) => parseInt(cb.value, 10));
    }
    const targetDates = repeatType === 'once' && quickCalendarApi ? quickCalendarApi.getDates() : [];

    linkedAlarmId = crypto.randomUUID();
    createdAlarm = {
      id: linkedAlarmId,
      time: timeVal,
      label: text,
      repeatType,
      days,
      targetDate: targetDates[0] || '',
      targetDates,
      enabled: true,
      linkedTodoId: newTodoId
    };
    alarms.push(createdAlarm);
  }

  const newTodo = normalizeTodo({
    id: newTodoId,
    text,
    done: false,
    priority: quickPriority,
    dueDate,
    tag,
    note,
    subtasks,
    pinned: false,
    linkedAlarmId,
    order: petState.todos.length,
    createdAt: Date.now()
  }, petState.todos.length);

  petState.todos.push(newTodo);
  saveState({ notifyAlarms: Boolean(createdAlarm) });

  if (createdAlarm) {
    ipcRenderer.send('alarm-enabled-notify', createdAlarm);
  }

  // 重置快速輸入欄位
  if (quickInputEl) quickInputEl.value = '';
  if (quickNoteInput) quickNoteInput.value = '';
  if (quickSubtasksInput) quickSubtasksInput.value = '';
  if (quickEnableAlarm) quickEnableAlarm.checked = false;
  if (quickAlarmSettings) quickAlarmSettings.style.display = 'none';
  if (quickAdvancedPanel && quickAdvancedPanel.style.display !== 'none') {
    quickAdvancedPanel.style.display = 'none';
    if (btnToggleAdvanced) {
      btnToggleAdvanced.classList.remove('active');
      btnToggleAdvanced.setAttribute('aria-expanded', 'false');
    }
  }
  syncQuickDueButtons('');
  renderTodos();
  if (quickInputEl) quickInputEl.focus();
}

function buildEditFormCard(todo) {
  const linkedAlarm = todo.linkedAlarmId ? alarms.find((a) => a.id === todo.linkedAlarmId) : null;
  const card = document.createElement('div');
  card.className = 'inline-form-card';

  const existingSubLines = (todo.subtasks || []).map((s) => `${s.done ? '[x] ' : ''}${s.text}`).join('\n');

  card.innerHTML = `
    <div class="inline-form-row">
      <input type="text" class="adv-input edit-text" value="${escapeHtml(todo.text)}" placeholder="待辦內容..." />
    </div>
    <div class="adv-row">
      <label class="adv-label">
        <span>優先度</span>
        <select class="adv-input edit-priority">
          <option value="high" ${todo.priority === 'high' ? 'selected' : ''}>高優先</option>
          <option value="medium" ${todo.priority === 'medium' ? 'selected' : ''}>中優先</option>
          <option value="low" ${todo.priority === 'low' ? 'selected' : ''}>低優先</option>
        </select>
      </label>
      <label class="adv-label">
        <span>截止日</span>
        <input type="date" class="adv-input edit-due" value="${escapeHtml(todo.dueDate || '')}" />
      </label>
      <label class="adv-label">
        <span>標籤</span>
        <input type="text" class="adv-input edit-tag" list="todo-tag-datalist" value="${escapeHtml(todo.tag || '')}" placeholder="工作 / 個人..." maxlength="16" />
      </label>
    </div>
    <div class="adv-row">
      <label class="adv-label full">
        <span>備註</span>
        <textarea rows="2" class="adv-textarea edit-note" placeholder="補充說明...">${escapeHtml(todo.note || '')}</textarea>
      </label>
    </div>
    <div class="adv-row">
      <label class="adv-label full">
        <span>子任務（每行一項，開頭加 [x] 表示已完成）</span>
        <textarea rows="2" class="adv-textarea edit-subtasks" placeholder="每行輸入一個子步驟...">${escapeHtml(existingSubLines)}</textarea>
      </label>
    </div>
    <div class="adv-alarm-box">
      <label class="adv-checkbox-label">
        <input type="checkbox" class="edit-enable-alarm" ${linkedAlarm ? 'checked' : ''} />
        ${getUiIconSvg('alarm', { size: 14 })}
        <span>串聯鬧鐘提醒</span>
      </label>
      <div class="adv-alarm-settings edit-alarm-settings" style="display: ${linkedAlarm ? 'flex' : 'none'};">
        <div class="inline-form-row">
          <input type="time" class="adv-input edit-alarm-time" value="${escapeHtml(linkedAlarm ? linkedAlarm.time : '18:00')}" />
          <select class="adv-input edit-alarm-repeat">
            <option value="once" ${(!linkedAlarm || linkedAlarm.repeatType === 'once') ? 'selected' : ''}>單次提醒</option>
            <option value="daily" ${(linkedAlarm && linkedAlarm.repeatType === 'daily') ? 'selected' : ''}>每天重複</option>
            <option value="weekdays" ${(linkedAlarm && linkedAlarm.repeatType === 'weekdays') ? 'selected' : ''}>週一至週五</option>
            <option value="weekly" ${(linkedAlarm && linkedAlarm.repeatType === 'weekly') ? 'selected' : ''}>自訂星期</option>
          </select>
        </div>
        <div class="days-selector edit-alarm-days" style="display: ${(linkedAlarm && linkedAlarm.repeatType === 'weekly') ? 'flex' : 'none'};">
          ${[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const labels = ['日', '一', '二', '三', '四', '五', '六'];
            const checked = linkedAlarm && Array.isArray(linkedAlarm.days) && linkedAlarm.days.includes(d) ? 'checked' : '';
            return `<label class="day-chip"><input type="checkbox" value="${d}" ${checked}><span>${labels[d]}</span></label>`;
          }).join('')}
        </div>
        <div class="edit-alarm-calendar"></div>
      </div>
    </div>
    <div class="inline-error-tip edit-error">請輸入待辦內容！</div>
    <div class="inline-form-row">
      <div class="inline-form-actions">
        <button type="button" class="btn-cancel edit-cancel">取消</button>
        <button type="button" class="btn-confirm edit-save">儲存變更</button>
      </div>
    </div>
  `;

  const enableAlarmCb = card.querySelector('.edit-enable-alarm');
  const alarmSettingsEl = card.querySelector('.edit-alarm-settings');
  const repeatSelect = card.querySelector('.edit-alarm-repeat');
  const daysEl = card.querySelector('.edit-alarm-days');
  const calContainer = card.querySelector('.edit-alarm-calendar');

  const initDates = linkedAlarm
    ? (Array.isArray(linkedAlarm.targetDates) && linkedAlarm.targetDates.length ? linkedAlarm.targetDates : (linkedAlarm.targetDate ? [linkedAlarm.targetDate] : []))
    : [];
  const calApi = mountMultiDateCalendar(calContainer, initDates);

  const syncAlarmVisibility = () => {
    alarmSettingsEl.style.display = enableAlarmCb.checked ? 'flex' : 'none';
    const rType = repeatSelect.value;
    daysEl.style.display = rType === 'weekly' ? 'flex' : 'none';
    calContainer.style.display = rType === 'once' ? 'block' : 'none';
  };
  enableAlarmCb.addEventListener('change', syncAlarmVisibility);
  repeatSelect.addEventListener('change', syncAlarmVisibility);
  syncAlarmVisibility();

  card.querySelector('.edit-cancel').addEventListener('click', () => {
    editingTodoId = null;
    renderTodos();
  });

  card.querySelector('.edit-save').addEventListener('click', () => {
    const newText = card.querySelector('.edit-text').value.trim();
    const errEl = card.querySelector('.edit-error');
    if (!newText) {
      errEl.style.display = 'block';
      return;
    }

    const idx = petState.todos.findIndex((t) => t.id === todo.id);
    if (idx === -1) return;

    const rawLines = card.querySelector('.edit-subtasks').value
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsedSubtasks = rawLines.map((line) => {
      const doneMatch = /^\[x\]\s*/i.test(line);
      const cleanText = line.replace(/^\[[ xX]\]\s*/, '').trim();
      return { text: cleanText, done: doneMatch };
    });

    let alarmsChanged = false;
    let nextLinkedAlarmId = todo.linkedAlarmId || null;

    if (enableAlarmCb.checked) {
      const timeVal = card.querySelector('.edit-alarm-time').value || '18:00';
      const repeatType = repeatSelect.value;
      let days = [];
      if (repeatType === 'daily') days = [0, 1, 2, 3, 4, 5, 6];
      else if (repeatType === 'weekdays') days = [1, 2, 3, 4, 5];
      else if (repeatType === 'weekly') {
        days = Array.from(daysEl.querySelectorAll('input:checked')).map((cb) => parseInt(cb.value, 10));
      }
      const targetDates = repeatType === 'once' ? calApi.getDates() : [];

      if (linkedAlarm) {
        linkedAlarm.time = timeVal;
        linkedAlarm.label = newText;
        linkedAlarm.repeatType = repeatType;
        linkedAlarm.days = days;
        linkedAlarm.targetDate = targetDates[0] || '';
        linkedAlarm.targetDates = targetDates;
        alarmsChanged = true;
      } else {
        nextLinkedAlarmId = crypto.randomUUID();
        const created = {
          id: nextLinkedAlarmId,
          time: timeVal,
          label: newText,
          repeatType,
          days,
          targetDate: targetDates[0] || '',
          targetDates,
          enabled: true,
          linkedTodoId: todo.id
        };
        alarms.push(created);
        alarmsChanged = true;
        ipcRenderer.send('alarm-enabled-notify', created);
      }
    } else if (linkedAlarm) {
      alarms = alarms.filter((a) => a.id !== linkedAlarm.id);
      nextLinkedAlarmId = null;
      alarmsChanged = true;
    }

    petState.todos[idx] = normalizeTodo({
      ...petState.todos[idx],
      text: newText,
      priority: normalizePriority(card.querySelector('.edit-priority').value),
      dueDate: normalizeDueDate(card.querySelector('.edit-due').value),
      tag: card.querySelector('.edit-tag').value.trim().slice(0, 16),
      note: card.querySelector('.edit-note').value.trim(),
      subtasks: normalizeSubtasks(parsedSubtasks),
      linkedAlarmId: nextLinkedAlarmId
    }, idx);

    editingTodoId = null;
    saveState({ notifyAlarms: alarmsChanged });
    renderTodos();
  });

  return card;
}

function buildTodoCard(todo, todayStr) {
  const item = document.createElement('div');
  const dueStatus = getDueStatus(todo.dueDate, todo.done, todayStr);
  const subProgress = getSubtaskProgress(todo);
  const linkedAlarm = todo.linkedAlarmId ? alarms.find((a) => a.id === todo.linkedAlarmId) : null;
  const isExpanded = expandedTodoIds.has(todo.id);
  const prioMeta = PRIORITIES[todo.priority] || PRIORITIES.medium;

  item.className = [
    'todo-item',
    `priority-${todo.priority}`,
    todo.done ? 'done' : '',
    todo.pinned ? 'pinned' : ''
  ].filter(Boolean).join(' ');
  item.dataset.todoId = todo.id;
  item.draggable = true;

  // Drag & Drop 排序
  item.addEventListener('dragstart', (e) => {
    draggedTodoId = todo.id;
    item.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', todo.id); } catch (_) {}
    }
  });
  item.addEventListener('dragend', () => {
    draggedTodoId = null;
    item.classList.remove('dragging');
    document.querySelectorAll('.todo-item.drag-over').forEach((el) => el.classList.remove('drag-over'));
  });
  item.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (draggedTodoId && draggedTodoId !== todo.id) {
      item.classList.add('drag-over');
    }
  });
  item.addEventListener('dragleave', () => {
    item.classList.remove('drag-over');
  });
  item.addEventListener('drop', (e) => {
    e.preventDefault();
    item.classList.remove('drag-over');
    const sourceId = draggedTodoId || (e.dataTransfer ? e.dataTransfer.getData('text/plain') : '');
    if (!sourceId || sourceId === todo.id) return;
    petState.todos = reorderTodosByIds(petState.todos, sourceId, todo.id);
    if (sortBy !== 'manual') {
      sortBy = 'manual';
      if (sortSelect) sortSelect.value = 'manual';
    }
    saveState();
    renderTodos();
  });

  // Meta pills
  const metaPills = [];
  metaPills.push(`<span class="meta-pill prio-${todo.priority}">${prioMeta.shortLabel}</span>`);
  if (todo.dueDate) {
    metaPills.push(`<span class="meta-pill due-${dueStatus}">${getUiIconSvg('calendar', { size: 11 })} ${escapeHtml(formatDueBadgeText(todo.dueDate, dueStatus))}</span>`);
  }
  if (todo.tag) {
    metaPills.push(`<span class="meta-pill tag-pill">#${escapeHtml(todo.tag)}</span>`);
  }
  if (subProgress.total > 0) {
    metaPills.push(`<button type="button" class="meta-pill subtask-pill btn-toggle-details" title="展開/收合子任務">${getUiIconSvg('subtask', { size: 11 })} ${subProgress.done}/${subProgress.total}</button>`);
  }
  if (todo.note) {
    metaPills.push(`<button type="button" class="meta-pill note-pill btn-toggle-details" title="展開/收合備註">${getUiIconSvg('note', { size: 11 })} 備註</button>`);
  }
  if (linkedAlarm) {
    metaPills.push(`<button type="button" class="meta-pill alarm-pill btn-open-alarm" title="查看串聯鬧鐘">${getUiIconSvg('alarm', { size: 11 })} ${escapeHtml(linkedAlarm.time)}</button>`);
  }

  item.innerHTML = `
    <div class="todo-card-top">
      <div class="todo-content">
        <span class="drag-handle" title="拖曳調整順序">${getUiIconSvg('grip', { size: 14 })}</span>
        <input type="checkbox" class="todo-checkbox" ${todo.done ? 'checked' : ''} aria-label="標記完成" />
        <div class="todo-main-col">
          <div class="todo-text">${escapeHtml(todo.text)}</div>
          <div class="todo-meta-row">${metaPills.join('')}</div>
        </div>
      </div>
      <div class="todo-actions">
        ${!todo.done ? `<button type="button" class="card-action-btn focus-btn" title="針對這項待辦開始 25 分鐘專注模式">${getUiIconSvg('focus', { size: 15 })}</button>` : ''}
        <button type="button" class="card-action-btn pin-btn ${todo.pinned ? 'is-pinned' : ''}" title="${todo.pinned ? '取消置頂' : '置頂顯示'}">${getUiIconSvg('pin', { size: 14 })}</button>
        <button type="button" class="card-action-btn details-btn" title="${isExpanded ? '收合子任務與備註' : '展開子任務與備註'}">${getUiIconSvg('subtask', { size: 14 })}</button>
        <button type="button" class="card-action-btn edit-btn" title="編輯待辦">${getUiIconSvg('pen', { size: 14 })}</button>
        <button type="button" class="card-action-btn delete-btn" title="刪除待辦">${getUiIconSvg('trash', { size: 14 })}</button>
      </div>
    </div>
  `;

  // 展開區塊（備註 + 子任務清單）
  if (isExpanded) {
    const detailsEl = document.createElement('div');
    detailsEl.className = 'todo-details';

    if (todo.note) {
      const noteEl = document.createElement('div');
      noteEl.className = 'todo-note-box';
      noteEl.textContent = todo.note;
      detailsEl.appendChild(noteEl);
    }

    const subListEl = document.createElement('div');
    subListEl.className = 'subtask-list';
    (todo.subtasks || []).forEach((sub) => {
      const row = document.createElement('label');
      row.className = `subtask-row ${sub.done ? 'done' : ''}`;
      row.innerHTML = `
        <input type="checkbox" class="subtask-checkbox" ${sub.done ? 'checked' : ''} />
        <span>${escapeHtml(sub.text)}</span>
        <button type="button" class="subtask-del-btn" title="移除子任務">×</button>
      `;
      row.querySelector('.subtask-checkbox').addEventListener('change', (e) => {
        sub.done = e.target.checked;
        saveState();
        renderTodos();
      });
      row.querySelector('.subtask-del-btn').addEventListener('click', (e) => {
        e.preventDefault();
        todo.subtasks = (todo.subtasks || []).filter((s) => s.id !== sub.id);
        saveState();
        renderTodos();
      });
      subListEl.appendChild(row);
    });
    detailsEl.appendChild(subListEl);

    const addRow = document.createElement('div');
    addRow.className = 'subtask-add-row';
    addRow.innerHTML = `
      <input type="text" class="subtask-add-input" placeholder="新增子任務後按 Enter..." />
      <button type="button" class="subtask-add-btn">加入</button>
    `;
    const subInput = addRow.querySelector('.subtask-add-input');
    const addSub = () => {
      const val = subInput.value.trim();
      if (!val) return;
      if (!Array.isArray(todo.subtasks)) todo.subtasks = [];
      todo.subtasks.push({ id: crypto.randomUUID(), text: val, done: false });
      saveState();
      renderTodos();
    };
    addRow.querySelector('.subtask-add-btn').addEventListener('click', addSub);
    subInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addSub();
      }
    });
    detailsEl.appendChild(addRow);

    item.appendChild(detailsEl);
  }

  // 事件綁定
  item.querySelector('.todo-checkbox').addEventListener('change', (e) => {
    const nextDone = e.target.checked;
    const wasDone = Boolean(todo.done);
    todo.done = nextDone;
    todo.completedAt = nextDone ? Date.now() : null;
    saveState();
    if (!wasDone && nextDone) {
      ipcRenderer.send('todo-completed-reward', { id: todo.id, text: todo.text });
    }
    renderTodos();
  });

  const focusBtn = item.querySelector('.focus-btn');
  if (focusBtn) {
    focusBtn.addEventListener('click', () => {
      ipcRenderer.send('todo-start-focus', { id: todo.id, text: todo.text, durationMins: 25 });
    });
  }

  item.querySelector('.pin-btn').addEventListener('click', () => {
    todo.pinned = !todo.pinned;
    saveState();
    renderTodos();
  });

  const toggleDetails = () => {
    if (expandedTodoIds.has(todo.id)) expandedTodoIds.delete(todo.id);
    else expandedTodoIds.add(todo.id);
    renderTodos();
  };
  item.querySelector('.details-btn').addEventListener('click', toggleDetails);
  item.querySelectorAll('.btn-toggle-details').forEach((btn) => btn.addEventListener('click', toggleDetails));

  const alarmBtn = item.querySelector('.btn-open-alarm');
  if (alarmBtn) {
    alarmBtn.addEventListener('click', () => ipcRenderer.send('open-alarm'));
  }

  item.querySelector('.edit-btn').addEventListener('click', () => {
    editingTodoId = todo.id;
    renderTodos();
  });

  item.querySelector('.delete-btn').addEventListener('click', () => {
    const idx = petState.todos.findIndex((t) => t.id === todo.id);
    if (idx === -1) return;
    const [removed] = petState.todos.splice(idx, 1);
    let removedAlarm = null;
    if (removed.linkedAlarmId) {
      removedAlarm = alarms.find((a) => a.id === removed.linkedAlarmId) || null;
      if (removedAlarm) {
        alarms = alarms.filter((a) => a.id !== removed.linkedAlarmId);
      }
    }
    expandedTodoIds.delete(removed.id);
    if (editingTodoId === removed.id) editingTodoId = null;
    saveState({ notifyAlarms: Boolean(removedAlarm) });
    showUndoToast(removed, removedAlarm, idx);
    renderTodos();
  });

  return item;
}

function applyWindowModeUI() {
  if (document.body) {
    document.body.classList.toggle('mini-mode', isMiniMode);
  }
  if (btnPinWindow) {
    btnPinWindow.classList.toggle('active', isWindowPinned);
    btnPinWindow.setAttribute('aria-pressed', String(isWindowPinned));
    btnPinWindow.title = isWindowPinned ? '取消視窗置頂' : '釘選視窗置頂（像便條貼一樣浮在最上層）';
  }
  if (btnMiniMode) {
    btnMiniMode.classList.toggle('active', isMiniMode);
    btnMiniMode.setAttribute('aria-pressed', String(isMiniMode));
    btnMiniMode.title = isMiniMode ? '還原完整待辦模式' : '切換迷你便條貼模式（精簡檢視進行中待辦）';
  }
}

function toggleWindowPin() {
  isWindowPinned = !isWindowPinned;
  if (!petState.settings) petState.settings = {};
  petState.settings.todoWindowPinned = isWindowPinned;
  applyWindowModeUI();
  ipcRenderer.send('todo-set-always-on-top', isWindowPinned);
  saveState();
}

function toggleMiniMode() {
  isMiniMode = !isMiniMode;
  if (!petState.settings) petState.settings = {};
  petState.settings.todoWindowMini = isMiniMode;
  applyWindowModeUI();
  ipcRenderer.send('todo-set-mini-mode', isMiniMode);
  saveState();
  renderTodos();
}

function renderTodos() {
  updateStatsAndFilters();
  if (!todoListEl) return;
  todoListEl.innerHTML = '';

  const todayStr = formatLocalDate();
  const visible = filterAndSortTodos(petState.todos, {
    tab: isMiniMode ? 'active' : activeTab,
    query: isMiniMode ? '' : searchQuery,
    tagFilter: isMiniMode ? '' : tagFilter,
    sortBy,
    todayStr
  });

  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'todo-empty-state';
    empty.textContent = (petState.todos || []).length === 0
      ? '目前還沒有待辦事項，在上方輸入後按 Enter 就可以開始囉！'
      : '沒有符合目前篩選條件的待辦事項。';
    todoListEl.appendChild(empty);
    return;
  }

  visible.forEach((todo) => {
    if (editingTodoId === todo.id) {
      todoListEl.appendChild(buildEditFormCard(todo));
    } else {
      todoListEl.appendChild(buildTodoCard(todo, todayStr));
    }
  });
}

function bindStaticEvents() {
  hydrateUiIcons(document);

  if (quickAlarmCalendarWrap) {
    quickCalendarApi = mountMultiDateCalendar(quickAlarmCalendarWrap, []);
  }

  if (btnQuickAdd) {
    btnQuickAdd.addEventListener('click', handleQuickAdd);
  }
  if (quickInputEl) {
    quickInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        handleQuickAdd();
      }
    });
  }

  document.querySelectorAll('[data-quick-priority]').forEach((btn) => {
    btn.addEventListener('click', () => {
      quickPriority = normalizePriority(btn.getAttribute('data-quick-priority'));
      document.querySelectorAll('[data-quick-priority]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });
  });

  document.querySelectorAll('[data-quick-due]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncQuickDueButtons(btn.getAttribute('data-quick-due') || '');
    });
  });

  if (quickDueInput) {
    quickDueInput.addEventListener('change', () => {
      document.querySelectorAll('[data-quick-due]').forEach((b) => b.classList.remove('active'));
      quickDuePreset = '';
    });
  }

  if (btnToggleAdvanced && quickAdvancedPanel) {
    btnToggleAdvanced.addEventListener('click', () => {
      const isOpen = quickAdvancedPanel.style.display !== 'none';
      quickAdvancedPanel.style.display = isOpen ? 'none' : 'flex';
      btnToggleAdvanced.classList.toggle('active', !isOpen);
      btnToggleAdvanced.setAttribute('aria-expanded', String(!isOpen));
    });
  }

  if (quickEnableAlarm && quickAlarmSettings) {
    quickEnableAlarm.addEventListener('change', () => {
      quickAlarmSettings.style.display = quickEnableAlarm.checked ? 'flex' : 'none';
    });
  }

  if (quickAlarmRepeat && quickAlarmDays && quickAlarmCalendarWrap) {
    const syncQuickRepeat = () => {
      quickAlarmDays.style.display = quickAlarmRepeat.value === 'weekly' ? 'flex' : 'none';
      quickAlarmCalendarWrap.style.display = quickAlarmRepeat.value === 'once' ? 'block' : 'none';
    };
    quickAlarmRepeat.addEventListener('change', syncQuickRepeat);
    syncQuickRepeat();
  }

  document.querySelectorAll('.filter-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      activeTab = tabBtn.getAttribute('data-tab') || 'all';
      document.querySelectorAll('.filter-tab').forEach((b) => b.classList.toggle('active', b === tabBtn));
      renderTodos();
    });
  });

  if (searchInputEl) {
    searchInputEl.addEventListener('input', () => {
      searchQuery = searchInputEl.value;
      if (btnClearSearch) btnClearSearch.style.display = searchQuery ? 'inline-flex' : 'none';
      renderTodos();
    });
  }
  if (btnClearSearch && searchInputEl) {
    btnClearSearch.addEventListener('click', () => {
      searchQuery = '';
      searchInputEl.value = '';
      btnClearSearch.style.display = 'none';
      renderTodos();
    });
  }

  if (tagFilterSelect) {
    tagFilterSelect.addEventListener('change', () => {
      tagFilter = tagFilterSelect.value;
      renderTodos();
    });
  }

  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      sortBy = sortSelect.value || 'smart';
      renderTodos();
    });
  }

  if (btnClearDone) {
    btnClearDone.addEventListener('click', () => {
      const doneIds = new Set(petState.todos.filter((t) => t.done).map((t) => t.id));
      if (doneIds.size === 0) return;
      const linkedAlarmIds = new Set(
        petState.todos.filter((t) => t.done && t.linkedAlarmId).map((t) => t.linkedAlarmId)
      );
      petState.todos = petState.todos.filter((t) => !t.done);
      let alarmsChanged = false;
      if (linkedAlarmIds.size > 0) {
        alarms = alarms.filter((a) => !linkedAlarmIds.has(a.id));
        alarmsChanged = true;
      }
      saveState({ notifyAlarms: alarmsChanged });
      renderTodos();
    });
  }

  if (btnUndoDelete) {
    btnUndoDelete.addEventListener('click', restoreDeletedTodo);
  }

  if (btnPinWindow) {
    btnPinWindow.addEventListener('click', toggleWindowPin);
  }

  if (btnMiniMode) {
    btnMiniMode.addEventListener('click', toggleMiniMode);
  }
}

ipcRenderer.on('reload-data', () => {
  loadState();
  renderTodos();
});

ipcRenderer.on('todo-focus-quick-input', () => {
  if (quickInputEl) {
    quickInputEl.focus();
    quickInputEl.select();
  }
});

bindStaticEvents();
loadState();
renderTodos();
