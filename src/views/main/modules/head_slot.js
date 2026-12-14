/**
 * 頭頂單一活躍卡片槽互斥管理器 (head_slot.js)
 * 確保頭頂氣泡區同一時間僅展開優先序最高的一張卡片，避免上下疊高：
 * 優先序：對話框 / 鬧鐘 (chatBubble) > 喝水提醒卡 (waterCard) > 多代理看板 (agentDrawer) > 自言自語 (monologueBubble)
 */

function isElementVisible(el) {
  return Boolean(el && el.style && el.style.display && el.style.display !== 'none');
}

function createHeadSlotGuard({
  chatBubble,
  waterCard,
  agentDrawer,
  monologueBubble,
  onWaterSuppressed
} = {}) {
  let isSyncing = false;

  function sync() {
    if (isSyncing) return;
    isSyncing = true;
    try {
      const chatOpen = isElementVisible(chatBubble);
      const waterOpen = isElementVisible(waterCard);

      if (chatOpen) {
        if (waterOpen && waterCard) {
          waterCard.style.display = 'none';
          if (typeof onWaterSuppressed === 'function') onWaterSuppressed();
        }
        if (isElementVisible(monologueBubble)) {
          monologueBubble.style.display = 'none';
        }
        return;
      }

      if (waterOpen) {
        if (isElementVisible(monologueBubble)) {
          monologueBubble.style.display = 'none';
        }
        if (isElementVisible(agentDrawer)) {
          agentDrawer.dataset.headSlotPaused = '1';
          agentDrawer.style.display = 'none';
        }
        return;
      }

      // 對話框與喝水卡皆關閉時，還原先前因喝水卡暫避的多代理看板
      if (agentDrawer && agentDrawer.dataset && agentDrawer.dataset.headSlotPaused === '1') {
        delete agentDrawer.dataset.headSlotPaused;
        agentDrawer.style.display = 'block';
      }
    } finally {
      isSyncing = false;
    }
  }

  return { sync };
}

module.exports = {
  createHeadSlotGuard,
  isElementVisible
};
