/**
 * 頭頂單一活躍卡片槽總控中心 (head_slot.js)
 * 採宣告式註冊與優先序排序，註冊時自動掛載 MutationObserver，
 * 徹底避免個別元件漏監聽或互相疊高的問題。
 *
 * 行為規則：
 * - 同一時間僅保留 priority 最高的一張可見卡片。
 * - 較低優先序的可見卡片會自動隱藏：
 *   - 若設定 `resumable: true`，會記住原 display 值，待所有更高優先序卡片關閉後自動恢復。
 *   - 若設定 `onSuppress`，在被更高優先序卡片壓下時觸發回呼（例如轉為底部迷你徽章）。
 */

function isElementVisible(el) {
  return Boolean(el && el.style && el.style.display && el.style.display !== 'none');
}

function createHeadSlotManager({ autoObserve = true } = {}) {
  const slots = new Map();
  let sortedSlots = [];
  let isSyncing = false;
  let observer = null;

  function ensureObserver() {
    if (!autoObserve || observer || typeof MutationObserver !== 'function') return observer;
    observer = new MutationObserver(() => {
      sync();
    });
    return observer;
  }

  function rebuildOrder() {
    sortedSlots = Array.from(slots.values()).sort((a, b) => b.priority - a.priority);
  }

  function register(id, config = {}) {
    if (!id || !config || !config.el) return null;
    const entry = {
      id: String(id),
      el: config.el,
      priority: Number(config.priority) || 0,
      resumable: Boolean(config.resumable),
      defaultDisplay: config.defaultDisplay || 'block',
      onSuppress: typeof config.onSuppress === 'function' ? config.onSuppress : null,
      ignoreWhen: typeof config.ignoreWhen === 'function' ? config.ignoreWhen : null
    };
    slots.set(entry.id, entry);
    rebuildOrder();

    const obs = ensureObserver();
    if (obs && entry.el) {
      obs.observe(entry.el, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    return entry;
  }

  function sync() {
    if (isSyncing) return null;
    isSyncing = true;
    let activeSlot = null;

    try {
      for (const slot of sortedSlots) {
        // 若卡片處於獨立浮動覆蓋模式（例如對話展開時滑鼠移入 ⚡ 膠囊向下展開），不列入頭頂互斥壓制
        if (slot.ignoreWhen && slot.ignoreWhen(slot.el)) {
          if (slot.el.dataset && slot.el.dataset.headSlotPaused) {
            delete slot.el.dataset.headSlotPaused;
          }
          continue;
        }
        const visible = isElementVisible(slot.el);
        const pausedDisplay = slot.el.dataset ? slot.el.dataset.headSlotPaused : '';

        if (!activeSlot) {
          if (visible) {
            activeSlot = slot;
          } else if (slot.resumable && pausedDisplay) {
            delete slot.el.dataset.headSlotPaused;
            slot.el.style.display = pausedDisplay === '1' ? slot.defaultDisplay : pausedDisplay;
            activeSlot = slot;
          }
          continue;
        }

        // 已有更高優先序卡片顯示中，壓下本卡片
        if (visible) {
          const prevDisplay = slot.el.style.display || slot.defaultDisplay;
          if (slot.resumable && slot.el.dataset) {
            slot.el.dataset.headSlotPaused = prevDisplay;
          }
          slot.el.style.display = 'none';
          if (slot.onSuppress) {
            slot.onSuppress(activeSlot.id);
          }
        }
      }
    } finally {
      isSyncing = false;
    }

    return activeSlot ? activeSlot.id : null;
  }

  function getActiveSlotId() {
    for (const slot of sortedSlots) {
      if (isElementVisible(slot.el)) return slot.id;
    }
    return null;
  }

  function destroy() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    slots.clear();
    sortedSlots = [];
  }

  return {
    register,
    sync,
    getActiveSlotId,
    destroy
  };
}

module.exports = {
  createHeadSlotManager,
  isElementVisible
};
