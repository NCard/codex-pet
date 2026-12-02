require('../../utils/logger');
const { clipboard } = require('electron');
const fs = require('fs');
const { pathToFileURL } = require('url');
const historyContainer = document.getElementById('history-container');
const { historyPath } = require('../../utils/paths');
const cryptoUtils = require('../../utils/crypto_utils');
const { resolveChatImagePath } = require('../../utils/chat_image_store');
const {
  groupHistorySessions,
  filterSessions,
  getDateStrFromItem,
  CATEGORY_META
} = require('../../utils/history_grouping');

const lightboxEl = document.getElementById('img-lightbox');
const lightboxImg = document.getElementById('img-lightbox-img');
const lightboxClose = document.getElementById('img-lightbox-close');

const toggleSearchBtn = document.getElementById('toggle-search-btn');
const searchBox = document.getElementById('search-box');
const searchActiveDot = document.getElementById('search-active-dot');

const keywordInput = document.getElementById('keyword-input');
const dateSelect = document.getElementById('date-select');
const clearKeywordBtn = document.getElementById('clear-keyword-btn');
const resetFilterBtn = document.getElementById('reset-filter-btn');
const filterStatus = document.getElementById('filter-status');
const floatingDatePill = document.getElementById('floating-date-pill');
const floatingDateText = document.getElementById('floating-date-text');
const scrollBottomBtn = document.getElementById('scroll-bottom-btn');

const sessionListEl = document.getElementById('session-list');
const btnAllTimeline = document.getElementById('btn-all-timeline');
const threadHeader = document.getElementById('thread-header');
const threadBadge = document.getElementById('thread-badge');
const threadTitle = document.getElementById('thread-title');
const threadMeta = document.getElementById('thread-meta');
const btnCopyThread = document.getElementById('btn-copy-thread');
const catTabBtns = Array.from(document.querySelectorAll('#category-tabs .cat-pill'));

let allHistory = [];
let allSessions = [];
let activeCategory = 'all'; // 'all' | 'ai' | 'pro' | 'non_ai'
let viewMode = 'session'; // 'session' | 'timeline'
let selectedSessionId = null;
let currentVisibleMessages = [];
let scrollTimer = null;

if (toggleSearchBtn && searchBox) {
  toggleSearchBtn.addEventListener('click', () => {
    searchBox.classList.toggle('collapsed');
    if (!searchBox.classList.contains('collapsed') && keywordInput) {
      keywordInput.focus();
    }
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateHeader(timestamp) {
  if (!timestamp) return '更早的對話';
  const match = String(timestamp).match(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);
  if (match) {
    const yyyy = match[1];
    const mm = parseInt(match[2], 10);
    const dd = parseInt(match[3], 10);
    const dateObj = new Date(yyyy, mm - 1, dd);
    const days = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    const dayName = !Number.isNaN(dateObj.getTime()) ? days[dateObj.getDay()] : '';
    return `${yyyy} 年 ${mm} 月 ${dd} 日 ${dayName}`;
  }
  return timestamp;
}

function updateDateSelectOptions() {
  if (!dateSelect) return;
  const selectedVal = dateSelect.value;
  dateSelect.innerHTML = '<option value="">📅 所有日期</option>';

  const dateCounts = {};
  allHistory.forEach((item) => {
    const dStr = getDateStrFromItem(item);
    if (dStr) {
      dateCounts[dStr] = (dateCounts[dStr] || 0) + 1;
    }
  });

  Object.keys(dateCounts)
    .sort()
    .reverse()
    .forEach((dStr) => {
      const option = document.createElement('option');
      option.value = dStr;
      option.innerText = `${dStr.replace(/-/g, '/')} (${dateCounts[dStr]}則)`;
      if (dStr === selectedVal) option.selected = true;
      dateSelect.appendChild(option);
    });
}

function updateCategoryCounts() {
  const counts = {
    all: allSessions.length,
    ai: allSessions.filter((s) => s.isAI).length,
    pro: allSessions.filter((s) => s.category === 'pro').length,
    non_ai: allSessions.filter((s) => !s.isAI).length
  };
  for (const [k, v] of Object.entries(counts)) {
    const el = document.getElementById(`count-${k}`);
    if (el) el.textContent = String(v);
  }
}

function formatMessageContent(rawText, keyword) {
  if (!rawText) return '';

  let formatted = String(rawText)
    .replace(/^\[高階模型:[^\]]+\]\s*/i, '')
    .replace(/<br\s*\/?>/gi, '\n');

  formatted = formatted
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  formatted = formatted.replace(/```([\s\S]*?)```/g, (_match, code) => {
    return `<pre><code>${code.trim()}</code></pre>`;
  });
  formatted = formatted.replace(/`([^`]+)`/g, '<code>$1</code>');
  formatted = formatted.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  formatted = formatted.replace(/\n/g, '<br/>');

  if (keyword && keyword.trim()) {
    const escapedKw = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escapedKw})(?![^<]*>)`, 'gi');
    formatted = formatted.replace(regex, '<mark class="highlight">$1</mark>');
  }

  return formatted;
}

function formatFullDateTime(timestampStr) {
  if (!timestampStr) return '';
  const d = new Date(timestampStr);
  if (!Number.isNaN(d.getTime())) {
    return d.toLocaleString();
  }
  return timestampStr;
}

function updateScrollBottomBtnVisibility() {
  if (!scrollBottomBtn || !historyContainer) return;
  const threshold = 60;
  const isAtBottom = (historyContainer.scrollHeight - historyContainer.scrollTop - historyContainer.clientHeight) <= threshold;
  scrollBottomBtn.classList.toggle('visible', !isAtBottom);
}

function getRoleBadgeHtml(item) {
  if (item.role !== 'kiwi') return '';
  const cat = item.resolvedCategory || 'ai';
  if (cat === 'pro') {
    const label = item.agentName ? `✨ ${item.agentName}` : '✨ 深度思考';
    return `<span class="role-badge badge-pro">${escapeHtml(label)}</span>`;
  }
  if (cat === 'non_ai') {
    return '<span class="role-badge badge-non_ai">⚡ 指令</span>';
  }
  return '<span class="role-badge">🤖 AI</span>';
}

function renderHistoryImagesHtml(images) {
  if (!Array.isArray(images) || images.length === 0) return '';
  const items = images.map((name) => {
    const fullPath = resolveChatImagePath(name);
    if (fullPath && fs.existsSync(fullPath)) {
      const url = pathToFileURL(fullPath).href;
      return `<img class="chat-img-thumb" src="${escapeHtml(url)}" data-full-src="${escapeHtml(url)}" alt="附加截圖" title="點擊放大檢視" />`;
    }
    return '<span class="chat-img-missing">🖼️ 截圖已清理</span>';
  });
  return `<div class="chat-img-gallery">${items.join('')}</div>`;
}

function renderMessageList(messages, keyword) {
  currentVisibleMessages = messages;
  historyContainer.innerHTML = '';

  if (!messages || messages.length === 0) {
    historyContainer.innerHTML = '<div style="text-align: center; color: #888; padding: 36px 0; font-size: 14px;">目前這個分類還沒有符合條件的對話紀錄 🔍</div>';
    if (floatingDatePill) floatingDatePill.classList.remove('visible');
    updateScrollBottomBtnVisibility();
    return;
  }

  let lastDateStr = '';
  messages.forEach((item) => {
    const currentDateStr = item.dateStr || getDateStrFromItem(item);
    if (currentDateStr && currentDateStr !== lastDateStr) {
      lastDateStr = currentDateStr;
      const dateDivider = document.createElement('div');
      dateDivider.className = 'date-divider';
      dateDivider.dataset.dateText = formatDateHeader(item.timestamp);
      dateDivider.innerHTML = `<span>📅 ${formatDateHeader(item.timestamp)}</span>`;
      historyContainer.appendChild(dateDivider);
    }

    const chatRow = document.createElement('div');
    chatRow.className = `chat-row ${item.role}`;

    const isKiwi = item.role === 'kiwi';
    const avatarHtml = isKiwi
      ? '<div class="avatar kiwi-avatar"><img src="../../../assets/images/kiwi.png" alt="Kiwi"/></div>'
      : '<div class="avatar user-avatar"><div class="user-icon-inner">👤</div></div>';

    const formattedContent = formatMessageContent(item.message, keyword);
    const imagesHtml = renderHistoryImagesHtml(item.images);
    const fullTimeStr = formatFullDateTime(item.timestamp);
    const badgeHtml = getRoleBadgeHtml(item);

    chatRow.innerHTML = `
      ${avatarHtml}
      <div class="msg ${item.role}">
        <div class="msg-header">
          <span class="msg-sender ${item.role}-sender">${isKiwi ? 'Wiki Wiki' : '你'}</span>
          ${badgeHtml}
        </div>
        <div class="msg-content">${formattedContent}${imagesHtml}</div>
        <div class="timestamp"><span class="clock-icon">🕒</span> ${escapeHtml(fullTimeStr)}</div>
      </div>
    `;
    historyContainer.appendChild(chatRow);
  });

  updateScrollBottomBtnVisibility();
  updateFloatingDatePill();
}

function renderSessionSidebar(filteredSessions) {
  if (!sessionListEl) return;
  sessionListEl.innerHTML = '';

  if (btnAllTimeline) {
    btnAllTimeline.classList.toggle('active', viewMode === 'timeline');
  }

  if (filteredSessions.length === 0) {
    sessionListEl.innerHTML = '<div style="text-align: center; color: #94a3b8; font-size: 12px; padding: 24px 8px;">沒有符合的對話話題</div>';
    return;
  }

  filteredSessions.forEach((session) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `session-card${viewMode === 'session' && session.id === selectedSessionId ? ' active' : ''}`;
    btn.innerHTML = `
      <div class="session-card-top">
        <span class="session-cat-tag cat-${session.category}">${session.categoryIcon} ${escapeHtml(session.categoryShortLabel)}</span>
        <span class="session-card-count">${session.messageCount} 則</span>
      </div>
      <div class="session-card-title">${escapeHtml(session.title)}</div>
      <div class="session-card-preview">${escapeHtml(session.preview)}</div>
      <div class="session-card-time">${escapeHtml(session.endTime || session.startTime || '')}</div>
    `;
    btn.addEventListener('click', () => {
      viewMode = 'session';
      selectedSessionId = session.id;
      renderHistory();
      if (historyContainer) historyContainer.scrollTop = historyContainer.scrollHeight;
    });
    sessionListEl.appendChild(btn);
  });
}

function renderHistory() {
  updateCategoryCounts();

  if (allHistory.length === 0) {
    if (sessionListEl) {
      sessionListEl.innerHTML = '<div style="text-align: center; color: #94a3b8; font-size: 12px; padding: 24px 8px;">尚無對話話題</div>';
    }
    if (threadHeader) threadHeader.style.display = 'none';
    historyContainer.innerHTML = '<div style="text-align: center; color: #888; padding: 40px 0;">目前還沒有任何對話喔！快去跟 Wiki Wiki 聊天吧！</div>';
    if (filterStatus) filterStatus.innerText = '';
    if (searchActiveDot) searchActiveDot.style.display = 'none';
    if (floatingDatePill) floatingDatePill.classList.remove('visible');
    updateScrollBottomBtnVisibility();
    return;
  }

  const keyword = keywordInput ? keywordInput.value.trim() : '';
  const selectedDate = dateSelect ? dateSelect.value : '';
  const isFiltering = Boolean(keyword || selectedDate || activeCategory !== 'all');

  if (searchActiveDot) {
    searchActiveDot.style.display = (keyword || selectedDate) ? 'inline' : 'none';
  }
  if (clearKeywordBtn) {
    clearKeywordBtn.style.display = keyword ? 'inline-block' : 'none';
  }

  const filteredSessions = filterSessions(allSessions, {
    categoryFilter: activeCategory,
    keyword,
    dateStr: selectedDate
  });

  // 確保 selectedSessionId 指向有效的話題
  if (viewMode === 'session') {
    const exists = filteredSessions.some((s) => s.id === selectedSessionId);
    if (!exists) {
      selectedSessionId = filteredSessions.length > 0 ? filteredSessions[0].id : null;
    }
  }

  const totalFilteredMsgs = filteredSessions.reduce((sum, s) => sum + s.messageCount, 0);
  if (filterStatus) {
    filterStatus.innerText = isFiltering
      ? `🔍 共 ${filteredSessions.length} 個話題（${totalFilteredMsgs} / ${allHistory.length} 則紀錄）`
      : `💬 共 ${allSessions.length} 個上下文話題・${allHistory.length} 則歷史對話`;
  }

  renderSessionSidebar(filteredSessions);

  if (filteredSessions.length === 0) {
    if (threadHeader) threadHeader.style.display = 'none';
    renderMessageList([], keyword);
    return;
  }

  if (viewMode === 'timeline') {
    const timelineMsgs = [...filteredSessions]
      .reverse()
      .flatMap((s) => s.messages);
    if (threadHeader) {
      threadHeader.style.display = 'flex';
      const metaObj = CATEGORY_META[activeCategory] || { icon: '📜', label: '全部時間軸' };
      threadBadge.className = `thread-cat-badge cat-${activeCategory}`;
      threadBadge.textContent = activeCategory === 'all' ? '📜 全部時間軸' : `${metaObj.icon} ${metaObj.label}`;
      threadTitle.textContent = '依時間順序檢視全部對話';
      threadMeta.textContent = `${timelineMsgs.length} 則訊息`;
    }
    renderMessageList(timelineMsgs, keyword);
  } else {
    const activeSession = filteredSessions.find((s) => s.id === selectedSessionId) || filteredSessions[0];
    if (threadHeader) {
      threadHeader.style.display = 'flex';
      threadBadge.className = `thread-cat-badge cat-${activeSession.category}`;
      threadBadge.textContent = `${activeSession.categoryIcon} ${activeSession.categoryLabel}`;
      threadTitle.textContent = activeSession.title;
      threadMeta.textContent = `${activeSession.messageCount} 則連續對話`;
    }
    renderMessageList(activeSession.messages, keyword);
  }
}

let lastHistoryData = null;

function loadHistory() {
  if (!fs.existsSync(historyPath)) {
    if (lastHistoryData !== null) {
      lastHistoryData = null;
      allHistory = [];
      allSessions = [];
      updateDateSelectOptions();
      renderHistory();
    }
    return;
  }
  try {
    const data = fs.readFileSync(historyPath, 'utf8');
    if (data === lastHistoryData) return;
    lastHistoryData = data;

    if (data && data.trim() !== '') {
      try {
        const decrypted = cryptoUtils.decryptData(data);
        allHistory = JSON.parse(decrypted);
      } catch (_e1) {
        try {
          allHistory = JSON.parse(data);
        } catch (e2) {
          console.warn('History data parse failed, initializing empty list:', e2);
          allHistory = [];
        }
      }
    } else {
      allHistory = [];
    }
    if (!Array.isArray(allHistory)) allHistory = [];

    allSessions = groupHistorySessions(allHistory);
    updateDateSelectOptions();
    renderHistory();
  } catch (err) {
    console.error('loadHistory error:', err);
    allHistory = [];
    allSessions = [];
    updateDateSelectOptions();
    renderHistory();
  }
}

function updateFloatingDatePill() {
  updateScrollBottomBtnVisibility();
  if (!floatingDatePill || !floatingDateText || !historyContainer) return;

  const dividers = document.querySelectorAll('.date-divider');
  if (dividers.length === 0) {
    floatingDatePill.classList.remove('visible');
    return;
  }

  const containerRect = historyContainer.getBoundingClientRect();
  let activeDateText = '';
  let isAnyDividerVisibleInViewport = false;

  dividers.forEach((divider) => {
    const rect = divider.getBoundingClientRect();
    if (rect.bottom > containerRect.top + 5 && rect.top < containerRect.bottom - 5) {
      isAnyDividerVisibleInViewport = true;
    }
    if (rect.top <= containerRect.top + 20) {
      activeDateText = divider.dataset.dateText;
    }
  });

  if (activeDateText && !isAnyDividerVisibleInViewport) {
    floatingDateText.innerText = `📅 ${activeDateText}`;
    floatingDatePill.classList.add('visible');
  } else {
    floatingDatePill.classList.remove('visible');
  }
}

if (historyContainer) {
  historyContainer.addEventListener('click', (e) => {
    const thumb = e.target.closest('.chat-img-thumb');
    if (thumb && lightboxEl && lightboxImg) {
      lightboxImg.src = thumb.getAttribute('data-full-src') || thumb.src;
      lightboxEl.style.display = 'flex';
    }
  });
  historyContainer.addEventListener('scroll', () => {
    updateFloatingDatePill();
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      if (floatingDatePill) floatingDatePill.classList.remove('visible');
    }, 1500);
  });
}

if (scrollBottomBtn) {
  scrollBottomBtn.addEventListener('click', () => {
    historyContainer.scrollTo({ top: historyContainer.scrollHeight, behavior: 'smooth' });
  });
}

catTabBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    activeCategory = btn.getAttribute('data-cat') || 'all';
    catTabBtns.forEach((b) => b.classList.toggle('active', b === btn));
    renderHistory();
  });
});

if (btnAllTimeline) {
  btnAllTimeline.addEventListener('click', () => {
    viewMode = viewMode === 'timeline' ? 'session' : 'timeline';
    renderHistory();
    if (historyContainer) historyContainer.scrollTop = historyContainer.scrollHeight;
  });
}

if (btnCopyThread) {
  btnCopyThread.addEventListener('click', () => {
    if (!currentVisibleMessages || currentVisibleMessages.length === 0) return;
    const text = currentVisibleMessages
      .map((m) => {
        const cleanMsg = String(m.message || '').replace(/^\[高階模型:[^\]]+\]\s*/i, '').replace(/<br\s*\/?>/gi, '\n');
        return `${m.role === 'kiwi' ? 'Wiki Wiki' : '你'}：${cleanMsg}`;
      })
      .join('\n\n');
    clipboard.writeText(text);
    const orig = btnCopyThread.textContent;
    btnCopyThread.textContent = '✅ 已複製！';
    setTimeout(() => { btnCopyThread.textContent = orig; }, 1400);
  });
}

if (keywordInput) keywordInput.addEventListener('input', renderHistory);
if (dateSelect) dateSelect.addEventListener('change', renderHistory);

if (clearKeywordBtn) {
  clearKeywordBtn.addEventListener('click', () => {
    keywordInput.value = '';
    keywordInput.focus();
    renderHistory();
  });
}

if (resetFilterBtn) {
  resetFilterBtn.addEventListener('click', () => {
    keywordInput.value = '';
    dateSelect.value = '';
    activeCategory = 'all';
    catTabBtns.forEach((b) => b.classList.toggle('active', b.getAttribute('data-cat') === 'all'));
    renderHistory();
  });
}

document.getElementById('clear-history-btn').addEventListener('click', () => {
  if (confirm('確定要清空所有與 Wiki Wiki 的歷史對話紀錄嗎？清空後無法復原喔！')) {
    try {
      const encryptedStr = cryptoUtils.encryptData('[]');
      fs.writeFileSync(historyPath, encryptedStr, 'utf8');
      lastHistoryData = null;
      allHistory = [];
      allSessions = [];
      selectedSessionId = null;
      updateDateSelectOptions();
      renderHistory();
    } catch (e) {
      alert('清空失敗: ' + e.message);
    }
  }
});

if (lightboxEl) {
  lightboxEl.addEventListener('click', (e) => {
    if (e.target === lightboxEl || e.target === lightboxClose) {
      lightboxEl.style.display = 'none';
      if (lightboxImg) lightboxImg.src = '';
    }
  });
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && lightboxEl && lightboxEl.style.display !== 'none') {
    lightboxEl.style.display = 'none';
    if (lightboxImg) lightboxImg.src = '';
  }
});

const { defaultScheduler: historyScheduler } = require('../../utils/scheduler');

loadHistory();
setTimeout(() => {
  if (historyContainer) historyContainer.scrollTop = historyContainer.scrollHeight;
  updateScrollBottomBtnVisibility();
}, 100);

historyScheduler.register(
  'history:auto-refresh',
  loadHistory,
  { intervalMs: 2000, description: '歷史對話視窗每 2 秒自動同步' }
);
window.addEventListener('beforeunload', () => historyScheduler.stopAll());
