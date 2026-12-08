/**
 * 對話輸入框同上下文歷史帶入 (ArrowUp / ArrowDown) 與復原／重做堆疊 (Ctrl+Z / Ctrl+Shift+Z)
 * 純邏輯模組（無 DOM 依賴），供 chat.js 與單元測試共用。
 */

function createChatInputHistory({ maxSent = 50, maxUndo = 100 } = {}) {
  let sentMessages = [];
  let browseIndex = -1;
  let draftBeforeBrowse = '';

  let undoStack = [{ value: '', selectionStart: 0, selectionEnd: 0 }];
  let undoCursor = 0;

  function pushSnapshot(value, selectionStart, selectionEnd) {
    const str = String(value ?? '');
    const start = Number.isFinite(selectionStart) ? selectionStart : str.length;
    const end = Number.isFinite(selectionEnd) ? selectionEnd : start;
    const current = undoStack[undoCursor];
    if (current && current.value === str) {
      current.selectionStart = start;
      current.selectionEnd = end;
      return;
    }
    undoStack = undoStack.slice(0, undoCursor + 1);
    undoStack.push({ value: str, selectionStart: start, selectionEnd: end });
    if (undoStack.length > maxUndo) {
      undoStack.shift();
    }
    undoCursor = undoStack.length - 1;
  }

  function pushEdit(value, selectionStart, selectionEnd) {
    browseIndex = -1;
    pushSnapshot(value, selectionStart, selectionEnd);
  }

  function recordSent(text) {
    const clean = String(text || '').trim();
    if (clean) {
      if (sentMessages.length === 0 || sentMessages[sentMessages.length - 1] !== clean) {
        sentMessages.push(clean);
        if (sentMessages.length > maxSent) {
          sentMessages.shift();
        }
      }
    }
    browseIndex = -1;
    draftBeforeBrowse = '';
    undoStack = [{ value: '', selectionStart: 0, selectionEnd: 0 }];
    undoCursor = 0;
  }

  function clearContext() {
    sentMessages = [];
    browseIndex = -1;
    draftBeforeBrowse = '';
  }

  function navigateUp(currentValue = '') {
    if (sentMessages.length === 0) return null;
    if (browseIndex === -1) {
      draftBeforeBrowse = String(currentValue ?? '');
      pushSnapshot(draftBeforeBrowse, draftBeforeBrowse.length, draftBeforeBrowse.length);
      browseIndex = sentMessages.length - 1;
    } else if (browseIndex > 0) {
      browseIndex -= 1;
    } else {
      return null;
    }
    const nextVal = sentMessages[browseIndex];
    pushSnapshot(nextVal, nextVal.length, nextVal.length);
    return { value: nextVal, selectionStart: nextVal.length, selectionEnd: nextVal.length };
  }

  function navigateDown() {
    if (browseIndex === -1) return null;
    let nextVal = '';
    if (browseIndex < sentMessages.length - 1) {
      browseIndex += 1;
      nextVal = sentMessages[browseIndex];
    } else {
      browseIndex = -1;
      nextVal = draftBeforeBrowse;
    }
    pushSnapshot(nextVal, nextVal.length, nextVal.length);
    return { value: nextVal, selectionStart: nextVal.length, selectionEnd: nextVal.length };
  }

  function undo() {
    if (undoCursor <= 0) return null;
    undoCursor -= 1;
    browseIndex = -1;
    const snap = undoStack[undoCursor];
    return { ...snap };
  }

  function redo() {
    if (undoCursor >= undoStack.length - 1) return null;
    undoCursor += 1;
    browseIndex = -1;
    const snap = undoStack[undoCursor];
    return { ...snap };
  }

  function isBrowsing() {
    return browseIndex !== -1;
  }

  function getSentMessages() {
    return sentMessages.slice();
  }

  return {
    pushEdit,
    recordSent,
    clearContext,
    navigateUp,
    navigateDown,
    undo,
    redo,
    isBrowsing,
    getSentMessages
  };
}

module.exports = {
  createChatInputHistory
};
