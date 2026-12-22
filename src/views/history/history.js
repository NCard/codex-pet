require('../../utils/logger');
const { clipboard, shell, ipcRenderer } = require('electron');
const fs = require('fs');
const { pathToFileURL } = require('url');
const historyContainer = document.getElementById('history-container');
const { historyPath } = require('../../utils/paths');
const cryptoUtils = require('../../utils/crypto_utils');
const { resolveChatImagePath } = require('../../utils/chat_image_store');
const { renderMarkdown } = require('../../utils/markdown');
const { bindMarkdownInteractions } = require('../common/markdown_interactions');
const {
  groupHistorySessions,
  filterSessions,
  getDateStrFromItem,
  CATEGORY_META
} = require('../../utils/history_grouping');
const { getUiIconSvg, hydrateUiIcons } = require('../../utils/ui_icons');

hydrateUiIcons(document);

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
const btnResumeThread = document.getElementById('btn-resume-thread');
const btnExportMd = document.getElementById('btn-export-md');
const catTabBtns = Array.from(document.querySelectorAll('#category-tabs .cat-pill'));

if (historyContainer) {
  bindMarkdownInteractions(historyContainer, { clipboard, shell });
}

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

  const cleaned = String(rawText)
    .replace(/^\[高階模型:[^\]]+\]\s*/i, '')
    .replace(/<br\s*\/?>/gi, '\n');

  let formatted = renderMarkdown(cleaned);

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

function getCategoryIconKey(category) {
  if (category === 'pro') return 'ai';
  if (category === 'non_ai') return 'hud_sp';
  return 'chat';
}

function getRoleBadgeHtml(item) {
  if (item.role !== 'kiwi') return '';
  const cat = item.resolvedCategory || 'ai';
  if (cat === 'pro') {
    const label = item.agentName ? item.agentName : '深度思考';
    return `<span class="role-badge badge-pro">${getUiIconSvg('ai', { size: 11 })} ${escapeHtml(label)}</span>`;
  }
  if (cat === 'non_ai') {
    return `<span class="role-badge badge-non_ai">${getUiIconSvg('hud_sp', { size: 11 })} 指令</span>`;
  }
  return `<span class="role-badge">${getUiIconSvg('chat', { size: 11 })} AI</span>`;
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
    historyContainer.innerHTML = `<div class="empty-state-box">${getUiIconSvg('search', { size: 28 })}<span>目前這個分類還沒有符合條件的對話紀錄</span></div>`;
    if (floatingDatePill) floatingDatePill.classList.remove('visible');
    updateScrollBottomBtnVisibility();
    return;
  }

  let lastDateStr = '';
  messages.forEach((item, msgIdx) => {
    const currentDateStr = item.dateStr || getDateStrFromItem(item);
    if (currentDateStr && currentDateStr !== lastDateStr) {
      lastDateStr = currentDateStr;
      const dateDivider = document.createElement('div');
      dateDivider.className = 'date-divider';
      dateDivider.dataset.dateText = formatDateHeader(item.timestamp);
      dateDivider.innerHTML = `<span>${getUiIconSvg('calendar', { size: 12 })} ${formatDateHeader(item.timestamp)}</span>`;
      historyContainer.appendChild(dateDivider);
    }

    const chatRow = document.createElement('div');
    chatRow.className = `chat-row ${item.role}`;

    const isKiwi = item.role === 'kiwi';
    const avatarHtml = isKiwi
      ? '<div class="avatar kiwi-avatar"><img src="../../../assets/images/kiwi.png" alt="Kiwi"/></div>'
      : '<div class="avatar user-avatar">你</div>';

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
          <button type="button" class="msg-copy-btn" data-msg-idx="${msgIdx}" title="複製這則訊息">${getUiIconSvg('copy', { size: 12 })}</button>
        </div>
        <div class="msg-content">${formattedContent}${imagesHtml}</div>
        <div class="timestamp">${escapeHtml(fullTimeStr)}</div>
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
        <span class="session-cat-tag cat-${session.category}">${getUiIconSvg(getCategoryIconKey(session.category), { size: 11 })} ${escapeHtml(session.categoryShortLabel)}</span>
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
      const metaObj = CATEGORY_META[activeCategory] || { label: '全部時間軸' };
      threadBadge.className = `thread-cat-badge cat-${activeCategory}`;
      threadBadge.innerHTML = activeCategory === 'all'
        ? `${getUiIconSvg('history', { size: 12 })} 全部時間軸`
        : `${getUiIconSvg(getCategoryIconKey(activeCategory), { size: 12 })} ${escapeHtml(metaObj.label)}`;
      threadTitle.textContent = '依時間順序檢視全部對話';
      threadMeta.textContent = `${timelineMsgs.length} 則訊息`;
    }
    renderMessageList(timelineMsgs, keyword);
  } else {
    const activeSession = filteredSessions.find((s) => s.id === selectedSessionId) || filteredSessions[0];
    if (threadHeader) {
      threadHeader.style.display = 'flex';
      threadBadge.className = `thread-cat-badge cat-${activeSession.category}`;
      threadBadge.innerHTML = `${getUiIconSvg(getCategoryIconKey(activeSession.category), { size: 12 })} ${escapeHtml(activeSession.categoryLabel)}`;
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
    floatingDateText.innerHTML = `${getUiIconSvg('calendar', { size: 12 })} ${escapeHtml(activeDateText)}`;
    floatingDatePill.classList.add('visible');
  } else {
    floatingDatePill.classList.remove('visible');
  }
}

if (historyContainer) {
  historyContainer.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('.msg-copy-btn');
    if (copyBtn) {
      const idx = parseInt(copyBtn.getAttribute('data-msg-idx'), 10);
      const item = currentVisibleMessages[idx];
      if (item) {
        const cleanMsg = String(item.message || '')
          .replace(/^\[高階模型:[^\]]+\]\s*/i, '')
          .replace(/<br\s*\/?>/gi, '\n');
        clipboard.writeText(cleanMsg);
        copyBtn.innerHTML = getUiIconSvg('check', { size: 12 });
        setTimeout(() => { copyBtn.innerHTML = getUiIconSvg('copy', { size: 12 }); }, 1200);
      }
      return;
    }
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

if (btnResumeThread) {
  btnResumeThread.addEventListener('click', () => {
    if (!currentVisibleMessages || currentVisibleMessages.length === 0) return;
    const payloadMessages = currentVisibleMessages.map((m) => ({
      role: m.role === 'user' ? 'user' : 'kiwi',
      text: String(m.message || '').replace(/^\[高階模型:[^\]]+\]\s*/i, '').replace(/<br\s*\/?>/gi, '\n'),
      timestamp: m.timestamp || '',
      category: m.resolvedCategory || m.category || 'ai',
      model: m.model || '',
      agentName: m.agentName || '',
      images: Array.isArray(m.images) ? m.images : []
    }));
    ipcRenderer.send('history-resume-session', {
      sessionId: selectedSessionId || '',
      messages: payloadMessages
    });
    const origHtml = btnResumeThread.innerHTML;
    btnResumeThread.innerHTML = `${getUiIconSvg('check', { size: 13 })}<span>已載入</span>`;
    setTimeout(() => { btnResumeThread.innerHTML = origHtml; }, 1400);
  });
}

if (btnExportMd) {
  btnExportMd.addEventListener('click', async () => {
    if (!currentVisibleMessages || currentVisibleMessages.length === 0) return;
    const title = (threadTitle && threadTitle.textContent) ? threadTitle.textContent.trim() : 'Wiki Wiki 對話紀錄';
    const mdLines = [`# ${title}`, ''];
    currentVisibleMessages.forEach((m) => {
      const speaker = m.role === 'kiwi' ? '🐦 Wiki Wiki' : '👤 你';
      const timeTag = m.timestamp ? ` (${m.timestamp})` : '';
      const body = String(m.message || '').replace(/^\[高階模型:[^\]]+\]\s*/i, '').replace(/<br\s*\/?>/gi, '\n').trim();
      mdLines.push(`### ${speaker}${timeTag}`, '', body, '');
    });
    const res = await ipcRenderer.invoke('history-export-markdown', {
      suggestedName: `${title}.md`,
      content: mdLines.join('\n')
    });
    if (res && res.ok) {
      const origHtml = btnExportMd.innerHTML;
      btnExportMd.innerHTML = '<span>✅ 已匯出</span>';
      setTimeout(() => { btnExportMd.innerHTML = origHtml; }, 1600);
    }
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
    const origHtml = btnCopyThread.innerHTML;
    btnCopyThread.innerHTML = `${getUiIconSvg('check', { size: 13 })}<span>已複製</span>`;
    setTimeout(() => { btnCopyThread.innerHTML = origHtml; }, 1400);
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
