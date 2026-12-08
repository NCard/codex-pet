const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('../src/utils/todo_store');

test('normalizeTodo preserves legacy fields and fills v2 defaults', () => {
  const legacy = { id: 'legacy-1', text: '  買牛奶  ', done: false, linkedAlarmId: 'alarm-9' };
  const t = normalizeTodo(legacy, 3);
  assert.equal(t.id, 'legacy-1');
  assert.equal(t.text, '買牛奶');
  assert.equal(t.done, false);
  assert.equal(t.linkedAlarmId, 'alarm-9');
  assert.equal(t.priority, 'medium');
  assert.equal(t.dueDate, '');
  assert.equal(t.tag, '');
  assert.equal(t.pinned, false);
  assert.equal(t.note, '');
  assert.deepEqual(t.subtasks, []);
  assert.equal(t.order, 3);
  assert.equal(t.completedAt, null);
});

test('normalizePriority & normalizeDueDate & normalizeSubtasks handle edge inputs', () => {
  assert.equal(normalizePriority('HIGH'), 'high');
  assert.equal(normalizePriority('高'), 'high');
  assert.equal(normalizePriority('low'), 'low');
  assert.equal(normalizePriority('unknown'), 'medium');

  assert.equal(normalizeDueDate('2026-12-08'), '2026-12-08');
  assert.equal(normalizeDueDate('2026/12/08'), '');
  assert.equal(normalizeDueDate(''), '');

  const subs = normalizeSubtasks(['步驟一', { text: '步驟二', done: true }, '   ', null]);
  assert.equal(subs.length, 2);
  assert.equal(subs[0].text, '步驟一');
  assert.equal(subs[0].done, false);
  assert.equal(subs[1].text, '步驟二');
  assert.equal(subs[1].done, true);
});

test('getDueStatus & getTodoStats compute overdue, today, active, done, percent', () => {
  const today = '2026-12-08';
  assert.equal(getDueStatus('2026-12-07', false, today), 'overdue');
  assert.equal(getDueStatus('2026-12-08', false, today), 'today');
  assert.equal(getDueStatus('2026-12-10', false, today), 'upcoming');
  assert.equal(getDueStatus('2026-12-07', true, today), 'done');
  assert.equal(getDueStatus('', false, today), 'none');

  const todos = [
    normalizeTodo({ id: '1', text: 'A', done: false, dueDate: '2026-12-07' }, 0),
    normalizeTodo({ id: '2', text: 'B', done: false, dueDate: '2026-12-08' }, 1),
    normalizeTodo({ id: '3', text: 'C', done: true, dueDate: '2026-12-08' }, 2),
    normalizeTodo({ id: '4', text: 'D', done: true }, 3)
  ];
  const stats = getTodoStats(todos, today);
  assert.deepEqual(stats, {
    total: 4,
    active: 2,
    done: 2,
    today: 1,
    overdue: 1,
    percent: 50
  });
});

test('getSubtaskProgress & collectAllTags work accurately', () => {
  const t = normalizeTodo({
    id: 't1',
    text: '專案發表',
    tag: '研究',
    subtasks: [{ text: '簡報', done: true }, { text: 'Demo', done: false }]
  });
  assert.deepEqual(getSubtaskProgress(t), { done: 1, total: 2 });

  const tags = collectAllTags([t]);
  assert.ok(tags.includes('工作'));
  assert.ok(tags.includes('研究'));
});

test('filterAndSortTodos sorts pinned -> priority -> dueDate -> undone above done and filters tabs/search/tags', () => {
  const today = '2026-12-08';
  const todos = [
    normalizeTodo({ id: 'done1', text: '已完成工作', done: true, priority: 'high', tag: '工作', order: 0 }, 0),
    normalizeTodo({ id: 'low1', text: '低優先看書', done: false, priority: 'low', dueDate: '2026-12-09', tag: '學習', order: 1 }, 1),
    normalizeTodo({ id: 'high1', text: '高優先修 Bug', done: false, priority: 'high', dueDate: '2026-12-08', tag: '工作', order: 2 }, 2),
    normalizeTodo({ id: 'pin1', text: '置頂事項', done: false, priority: 'low', pinned: true, tag: '個人', note: '記得帶鑰匙', order: 3 }, 3)
  ];

  const smart = filterAndSortTodos(todos, { tab: 'all', sortBy: 'smart', todayStr: today });
  assert.deepEqual(smart.map((t) => t.id), ['pin1', 'high1', 'low1', 'done1']);

  const todayList = filterAndSortTodos(todos, { tab: 'today', todayStr: today });
  assert.deepEqual(todayList.map((t) => t.id), ['high1']);

  const searchNote = filterAndSortTodos(todos, { query: '鑰匙', todayStr: today });
  assert.deepEqual(searchNote.map((t) => t.id), ['pin1']);

  const tagWork = filterAndSortTodos(todos, { tagFilter: '工作', todayStr: today });
  assert.deepEqual(tagWork.map((t) => t.id), ['high1', 'done1']);
});

test('reorderTodosByIds moves dragged item to target index and updates order', () => {
  const todos = [
    normalizeTodo({ id: 'a', text: 'A', order: 0 }, 0),
    normalizeTodo({ id: 'b', text: 'B', order: 1 }, 1),
    normalizeTodo({ id: 'c', text: 'C', order: 2 }, 2)
  ];
  const reordered = reorderTodosByIds(todos, 'c', 'a');
  assert.deepEqual(reordered.map((t) => t.id), ['c', 'a', 'b']);
  assert.deepEqual(reordered.map((t) => t.order), [0, 1, 2]);
});
