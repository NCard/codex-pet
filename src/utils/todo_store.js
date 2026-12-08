/**
 * Wiki Wiki 待辦事項核心資料與查詢模組 (todo_store.js)
 *
 * 純邏輯模組（無 DOM 依賴），供待辦視窗 (todo.js)、MCP 伺服器 (mcp-server.js)
 * 與單元測試共用，確保 100% 向下相容舊版 { id, text, done, linkedAlarmId } 資料。
 */

const crypto = require('crypto');

const PRIORITY_ORDER = { high: 3, medium: 2, low: 1 };

const PRIORITIES = Object.freeze({
  high: { id: 'high', label: '高優先', shortLabel: '高', color: '#ef4444' },
  medium: { id: 'medium', label: '中優先', shortLabel: '中', color: '#f59e0b' },
  low: { id: 'low', label: '低優先', shortLabel: '低', color: '#22c55e' }
});

const DEFAULT_TAGS = Object.freeze(['工作', '個人', '學習', '生活']);

function formatLocalDate(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysLocal(baseDate = new Date(), days = 0) {
  const next = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + days);
  return formatLocalDate(next);
}

function normalizePriority(val) {
  const key = String(val || '').trim().toLowerCase();
  if (key === 'high' || key === '高') return 'high';
  if (key === 'low' || key === '低') return 'low';
  return 'medium';
}

function normalizeDueDate(val) {
  const str = String(val || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : '';
}

function normalizeSubtasks(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((s) => {
      if (typeof s === 'string') {
        const t = s.trim();
        return t ? { id: crypto.randomUUID(), text: t, done: false } : null;
      }
      if (s && typeof s.text === 'string' && s.text.trim()) {
        return {
          id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : crypto.randomUUID(),
          text: s.text.trim(),
          done: Boolean(s.done)
        };
      }
      return null;
    })
    .filter(Boolean);
}

function normalizeTodo(raw = {}, index = 0) {
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  const done = Boolean(raw.done);
  return {
    ...raw,
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : crypto.randomUUID(),
    text,
    done,
    priority: normalizePriority(raw.priority),
    dueDate: normalizeDueDate(raw.dueDate),
    tag: typeof raw.tag === 'string' ? raw.tag.trim().slice(0, 16) : '',
    pinned: Boolean(raw.pinned),
    note: typeof raw.note === 'string' ? raw.note : '',
    subtasks: normalizeSubtasks(raw.subtasks),
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : index,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
    completedAt: done ? (Number.isFinite(Number(raw.completedAt)) ? Number(raw.completedAt) : Date.now()) : null
  };
}

function getDueStatus(dueDate, done = false, todayStr = formatLocalDate()) {
  const clean = normalizeDueDate(dueDate);
  if (!clean) return 'none';
  if (done) return 'done';
  if (clean < todayStr) return 'overdue';
  if (clean === todayStr) return 'today';
  return 'upcoming';
}

function getSubtaskProgress(todo) {
  const list = Array.isArray(todo?.subtasks) ? todo.subtasks : [];
  const total = list.length;
  const done = list.filter((s) => s && s.done).length;
  return { done, total };
}

function getTodoStats(todos = [], todayStr = formatLocalDate()) {
  const list = Array.isArray(todos) ? todos : [];
  const total = list.length;
  let done = 0;
  let today = 0;
  let overdue = 0;
  for (const t of list) {
    if (t.done) {
      done += 1;
    } else {
      const ds = getDueStatus(t.dueDate, false, todayStr);
      if (ds === 'today') today += 1;
      else if (ds === 'overdue') overdue += 1;
    }
  }
  const active = total - done;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return { total, active, done, today, overdue, percent };
}

function collectAllTags(todos = []) {
  const set = new Set(DEFAULT_TAGS);
  for (const t of (Array.isArray(todos) ? todos : [])) {
    if (t && typeof t.tag === 'string' && t.tag.trim()) {
      set.add(t.tag.trim());
    }
  }
  return Array.from(set);
}

function filterAndSortTodos(todos = [], {
  tab = 'all',
  query = '',
  tagFilter = '',
  sortBy = 'smart',
  todayStr = formatLocalDate()
} = {}) {
  const q = String(query || '').trim().toLowerCase();
  const cleanTag = String(tagFilter || '').trim();

  const filtered = (Array.isArray(todos) ? todos : []).filter((t) => {
    if (tab === 'active' && t.done) return false;
    if (tab === 'done' && !t.done) return false;
    if (tab === 'today') {
      if (t.done) return false;
      const ds = getDueStatus(t.dueDate, false, todayStr);
      if (ds !== 'today' && ds !== 'overdue') return false;
    }
    if (cleanTag && (t.tag || '') !== cleanTag) return false;
    if (q) {
      const hay = [
        t.text || '',
        t.tag || '',
        t.note || '',
        ...(Array.isArray(t.subtasks) ? t.subtasks.map((s) => s.text || '') : [])
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.slice().sort((a, b) => {
    // 1. 未完成永遠置於已完成上方
    if (Boolean(a.done) !== Boolean(b.done)) {
      return a.done ? 1 : -1;
    }

    if (sortBy === 'manual') {
      return (a.order ?? 0) - (b.order ?? 0);
    }

    // 2. 釘選置頂
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }

    if (sortBy === 'due') {
      const da = a.dueDate || '9999-99-99';
      const db = b.dueDate || '9999-99-99';
      if (da !== db) return da.localeCompare(db);
    }

    // 3. 優先級高→中→低
    const pa = PRIORITY_ORDER[a.priority] || 2;
    const pb = PRIORITY_ORDER[b.priority] || 2;
    if (pa !== pb) return pb - pa;

    // 4. 較早截止日優先
    const da = a.dueDate || '9999-99-99';
    const db = b.dueDate || '9999-99-99';
    if (da !== db) return da.localeCompare(db);

    // 5. 手動順序 / 建立順序
    return (a.order ?? 0) - (b.order ?? 0);
  });
}

function reorderTodosByIds(todos = [], draggedId, targetId) {
  if (!draggedId || !targetId || draggedId === targetId) return todos;
  const list = todos.slice();
  const fromIdx = list.findIndex((t) => t.id === draggedId);
  const toIdx = list.findIndex((t) => t.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return list;
  const [moved] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, moved);
  list.forEach((item, idx) => {
    item.order = idx;
  });
  return list;
}

module.exports = {
  PRIORITIES,
  PRIORITY_ORDER,
  DEFAULT_TAGS,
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
};
