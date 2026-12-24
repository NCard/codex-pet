
const { renderMarkdown, escapeHtml } = require('../../../utils/markdown');
const { bindMarkdownInteractions } = require('../../common/markdown_interactions');
let electronClipboard = null;
let electronShell = null;
try {
  const electronMod = require('electron');
  electronClipboard = electronMod && electronMod.clipboard ? electronMod.clipboard : null;
  electronShell = electronMod && electronMod.shell ? electronMod.shell : null;
} catch (_) {
  // 測試環境略過 electron 模組
}
const { recordUsage, getUsageSummary } = require('../../../utils/usage_tracker');
const { getDialogue } = require('../../../utils/dialogues');
const { buildScenarioPrompt } = require('../../../utils/scenarios');
const { createChatInputHistory } = require('../../../utils/chat_input_history');
const { filterSlashSkills, buildHelpMarkdown } = require('../../../utils/slash_skills');
const { getLocalSystemSummary, inspectLocalPort } = require('../../../utils/local_sys_tools');
const { createSmoothStream } = require('../../common/smooth_stream');
const { getUiIconSvg } = require('../../../utils/ui_icons');
const { parseProposalPreview } = require('../../../utils/settings_patch');
const { renderApprovalCardHtml } = require('../../../utils/approval_card');

let bubbleTimeout = null;
let chatAutoHideTimer = null;
let chatHoverPollTimer = null;
let isAlarmActive = false;
let currentAlarmDismissCallback = null;
let pomodoroTimer = null;

let sessionContext = [];
let currentSessionId = '';
let currentSessionTurns = [];
let lastInteractionTime = 0;
let lastRealReply = '';
let lastRealReplyRaw = '';
let lastReasoningTrajectory = null;
let pendingMonologueContext = '';
const MAX_HISTORY_MESSAGES = 20;
const inputHistory = createChatInputHistory();
const pendingApprovalsById = new Map();

function createSessionId(prefix = 'ctx') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function resetActiveSession() {
  sessionContext = [];
  currentSessionId = '';
  currentSessionTurns = [];
  pendingApprovalsById.clear();
  lastRealReply = '';
  lastRealReplyRaw = '';
  lastReasoningTrajectory = null;
  pendingMonologueContext = '';
  inputHistory.clearContext();
}

function ensureActiveSessionId() {
  if (!currentSessionId) {
    currentSessionId = createSessionId('ctx');
  }
  return currentSessionId;
}

function pushSessionTurn(turn) {
  currentSessionTurns.push({
    role: turn.role,
    text: String(turn.text || ''),
    timestamp: turn.timestamp || Date.now(),
    category: turn.category || 'ai',
    model: turn.model || '',
    agentName: turn.agentName || '',
    images: Array.isArray(turn.images) ? turn.images.slice() : [],
    pendingApproval: turn.pendingApproval || null,
    reasoningTrajectory: turn.reasoningTrajectory || null
  });
  if (currentSessionTurns.length > MAX_HISTORY_MESSAGES * 2) {
    currentSessionTurns.shift();
  }
}

function getThinkingStepLimit(thinkingLevel) {
  switch (thinkingLevel) {
    case 'low':
      return 3;
    case 'high':
      return 10;
    case 'medium':
    default:
      return 5;
  }
}

function getToolStatusHint(toolName) {
  switch (toolName) {
    case 'add_todo':
      return '正在記下待辦事項... (•ө•)✎';
    case 'update_todo':
      return '正在更新待辦事項... (•ө•)✎';
    case 'delete_todo':
      return '正在移除待辦事項... 🗑️';
    case 'add_alarm':
      return '正在設定鬧鐘... ⏰';
    case 'update_alarm':
      return '正在調整鬧鐘時間... ⏰';
    case 'delete_alarm':
      return '正在移除鬧鐘... ⏰';
    case 'change_outfit':
      return '正在挑選服飾配件... 🎀';
    case 'get_pet_status':
      return '正在確認我的狀態... (•ө•)?';
    case 'get_alarms_and_todos':
      return '正在翻閱鬧鐘與待辦清單... 📜';
    case 'read_clipboard':
      return '正在讀取剪貼簿... 📋';
    case 'compute_hash':
      return '正在用力計算雜湊與轉換... 🔐';
    case 'get_app_info':
      return '正在翻閱我的版本檔案與使用說明... 📖';
    case 'propose_settings_change':
      return '正在整理設定變更預覽清單... ⚙️';
    case 'apply_settings_change':
      return '正在為主人套用已確認的設定... ✨';
    case 'log_water_intake':
      return '正在幫主人記錄喝水量... 💧';
    case 'get_water_progress':
      return '正在查詢今日喝水進度... 💧';
    case 'control_timer':
      return '正在操作桌面計時膠囊... ⏱️';
    case 'set_companion_mode':
      return '正在切換陪伴模式... 🎯';
    case 'get_companion_stats':
      return '正在翻閱陪伴統計與成就紀錄... 🏆';
    case 'interact_pet':
      return '收到主人的互動指令囉！🥝';
    case 'generate_uuid':
      return '正在產生精準 UUID v4... 🆔';
    case 'evaluate_math':
      return '正在精準計算數學算式... 🧮';
    case 'search_chat_history':
      return '正在翻找歷史回憶錄... 🔍';
    case 'get_api_usage_summary':
      return '正在查詢今日 API 用量與額度... 📊';
    default:
      return `正在執行 ${toolName}... (•ө•)و`;
  }
}

function trimSessionContext(context, maxMessages = MAX_HISTORY_MESSAGES) {
  while (context.length > maxMessages) {
    context.shift();
  }
  // 確保開頭是合法的 user 對話，避免遺留孤立的 functionResponse 導致 API 報錯
  while (context.length > 0) {
    const first = context[0];
    const isUserTextMessage = first.role === 'user' && Array.isArray(first.parts) && first.parts.some(p => typeof p.text === 'string');
    if (isUserTextMessage) break;
    context.shift();
  }
}


function init({
  chatBubble, chatContent, chatClose, chatClear, chatInput, chatEscHint, customMenu,
  kiwi, kiwiAccessory, namePrefix,
  petState, savePetState, loadPetState, applyOutfitPos,
  getIsWorking, setIsWorking,
  laser, ai, getAI, mcpClient, getMcpClient, geminiTools, getGeminiTools, crypto,
  saveChatHistory, trimSessionHistory, resetIdle, ipcRenderer,
  onThinkingChange, onSpeakBurst,
  getTimerWidget, getWaterReminder, getCompanionMode, onPetInteract, onStatIncrement
}) {
  const resolveAI = () => (typeof getAI === 'function' ? getAI() : ai);
  const resolveMcpClient = () => (typeof getMcpClient === 'function' ? getMcpClient() : mcpClient);
  const resolveGeminiTools = () => (typeof getGeminiTools === 'function' ? getGeminiTools() : geminiTools);

  // 對話窗自動消失狀態機（與鬧鐘、番茄鐘提醒、系統更新進度嚴格隔離）
  let bubbleKind = 'none'; // 'none' | 'chat' | 'temp' | 'alarm' | 'reminder' | 'system'
  let isAIThinking = false;
  let activeRequestSeq = 0;
  let activeRequestKind = 'none'; // 'none' | 'ai' | 'pro'
  let activeStreamAbortController = null;
  let activeSmoothStream = null;
  let activeRollbackContextLen = 0;
  let activeRequestFromInspector = false;
  let activeTurnSessionId = '';
  let isHoveringChat = false;

  // 快慢腦混合模式：高階 CLI 代理切換狀態與工作目錄快選
  const chatModeBar = typeof document !== 'undefined' ? document.getElementById('chat-mode-bar') : null;
  const chatProToggle = typeof document !== 'undefined' ? document.getElementById('chat-pro-toggle') : null;
  const chatWorkdirWrap = typeof document !== 'undefined' ? document.getElementById('chat-workdir-wrap') : null;
  const chatWorkdirBtn = typeof document !== 'undefined' ? document.getElementById('chat-workdir-btn') : null;
  const chatWorkdirPopover = typeof document !== 'undefined' ? document.getElementById('chat-workdir-popover') : null;
  const chatAttachmentsBar = typeof document !== 'undefined' ? document.getElementById('chat-attachments-bar') : null;
  const petNoticeToast = typeof document !== 'undefined' ? document.getElementById('pet-notice-toast') : null;
  let noticeToastTimeout = null;
  let lastThinkingHtml = '';
  let useHighTierMode = false;
  let pendingImages = []; // array of base64 dataURLs (max 3)

  function clearPendingImages() {
    pendingImages = [];
    renderPendingImages();
  }

  function renderPendingImages() {
    if (!chatAttachmentsBar) return;
    const inputOpen = chatInput && chatInput.style.display !== 'none';
    if (!inputOpen || pendingImages.length === 0) {
      chatAttachmentsBar.style.display = 'none';
      chatAttachmentsBar.innerHTML = '';
      return;
    }
    chatAttachmentsBar.style.display = 'flex';
    chatAttachmentsBar.innerHTML = '';
    pendingImages.forEach((dataUrl, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'chat-attachment-thumb';
      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = `截圖 ${idx + 1}`;
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'chat-attachment-remove';
      rmBtn.textContent = '✕';
      rmBtn.title = '移除這張截圖';
      rmBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        pendingImages.splice(idx, 1);
        renderPendingImages();
        if (chatInput && chatInput.style.display !== 'none') chatInput.focus();
      });
      wrap.appendChild(img);
      wrap.appendChild(rmBtn);
      chatAttachmentsBar.appendChild(wrap);
    });
    const label = document.createElement('span');
    label.className = 'chat-attachment-label';
    label.innerHTML = `${getUiIconSvg('image', { size: 13 })}<span>已附 ${pendingImages.length} 張截圖</span>`;
    chatAttachmentsBar.appendChild(label);
  }

  function addPendingImageDataUrl(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return;
    if (!resolveAI() && !isHighTierEnabled()) {
      showTempBubble('請先至「設定中心」設定一般模式 API Key 或開啟「深度思考代理」，就能傳送截圖分析喔！', 4500);
      return;
    }
    if (pendingImages.length >= 3) {
      pendingImages.shift();
    }
    pendingImages.push(dataUrl);
    syncChatModeBar();
    renderPendingImages();
    cancelChatAutoHide();
  }

  function getHighTierAgentLabel() {
    const id = petState.settings?.highTierAgent || 'codex';
    return id === 'antigravity' ? 'Antigravity' : 'Codex';
  }

  function isHighTierEnabled() {
    return Boolean(petState.settings?.enableHighTierAgent);
  }

  function getWorkdirDisplayName(dirPath) {
    const clean = String(dirPath || '').trim().replace(/[\\/]+$/, '');
    if (!clean) return '暫存';
    const parts = clean.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || clean;
  }

  function syncInputBoxPopoverLayer() {
    if (!chatInputBox) return;
    const workdirOpen = Boolean(chatWorkdirPopover && chatWorkdirPopover.style.display !== 'none');
    const modeOpen = Boolean(chatModePopover && chatModePopover.style.display !== 'none');
    chatInputBox.classList.toggle('has-open-popover', workdirOpen || modeOpen);
  }

  function closeWorkdirPopover() {
    if (chatWorkdirPopover) {
      chatWorkdirPopover.style.display = 'none';
    }
    syncInputBoxPopoverLayer();
  }

  function getActiveHighTierAgentId() {
    const raw = String(petState.settings?.highTierAgent || 'codex').trim();
    return raw || 'codex';
  }

  function getActiveHighTierWorkdir() {
    const settings = petState.settings || {};
    const agentId = getActiveHighTierAgentId();
    const agentCfg = settings.highTierAgentConfigs && settings.highTierAgentConfigs[agentId];
    if (agentCfg && typeof agentCfg.workdir === 'string') {
      return agentCfg.workdir.trim();
    }
    return String(settings.highTierWorkdir || '').trim();
  }

  function formatTooltipPath(dirPath) {
    const clean = String(dirPath || '').trim();
    if (clean.length <= 28) return clean;
    const sep = clean.includes('\\') ? '\\' : '/';
    const parts = clean.split(/[\\/]+/).filter(Boolean);
    const lines = [];
    let current = '';
    parts.forEach((part, idx) => {
      const piece = idx === 0 ? part : `${sep}${part}`;
      if (current && (current.length + piece.length) > 28) {
        lines.push(current);
        current = piece;
      } else {
        current += piece;
      }
    });
    if (current) lines.push(current);
    return lines.join('\n');
  }

  function setHighTierWorkdir(dirPath) {
    if (!petState.settings) petState.settings = {};
    const clean = String(dirPath || '').trim();
    petState.settings.highTierWorkdir = clean;
    const agentId = getActiveHighTierAgentId();
    if (!petState.settings.highTierAgentConfigs || typeof petState.settings.highTierAgentConfigs !== 'object') {
      petState.settings.highTierAgentConfigs = {};
    }
    const existingCfg = petState.settings.highTierAgentConfigs[agentId] && typeof petState.settings.highTierAgentConfigs[agentId] === 'object'
      ? petState.settings.highTierAgentConfigs[agentId]
      : {};
    petState.settings.highTierAgentConfigs[agentId] = {
      ...existingCfg,
      workdir: clean
    };
    if (clean) {
      const prev = Array.isArray(petState.settings.highTierRecentWorkdirs)
        ? petState.settings.highTierRecentWorkdirs.filter((p) => p && p !== clean)
        : [];
      petState.settings.highTierRecentWorkdirs = [clean, ...prev].slice(0, 5);
    }
    if (typeof savePetState === 'function') savePetState();
    syncChatModeBar();
  }

  function renderWorkdirPopover() {
    if (!chatWorkdirPopover) return;
    const currentDir = getActiveHighTierWorkdir();
    const recentRaw = Array.isArray(petState.settings?.highTierRecentWorkdirs)
      ? petState.settings.highTierRecentWorkdirs
      : [];
    const recentList = [...new Set([currentDir, ...recentRaw].filter(Boolean))].slice(0, 5);

    chatWorkdirPopover.innerHTML = '';
    const titleEl = document.createElement('div');
    titleEl.className = 'chat-workdir-popover-title';
    titleEl.textContent = '📁 深度思考工作目錄';
    chatWorkdirPopover.appendChild(titleEl);

    recentList.forEach((dir) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `chat-workdir-item${dir === currentDir ? ' active' : ''}`;
      item.title = dir;
      item.innerHTML = `<span class="chat-workdir-item-name">📁 ${escapeHtml(getWorkdirDisplayName(dir))}</span><span>${dir === currentDir ? '✓' : ''}</span>`;
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setHighTierWorkdir(dir);
        closeWorkdirPopover();
        if (chatInput && chatInput.style.display !== 'none') chatInput.focus();
      });
      chatWorkdirPopover.appendChild(item);
    });

    if (recentList.length > 0) {
      const divider = document.createElement('div');
      divider.className = 'chat-workdir-divider';
      chatWorkdirPopover.appendChild(divider);
    }

    const browseBtn = document.createElement('button');
    browseBtn.type = 'button';
    browseBtn.className = 'chat-workdir-item';
    browseBtn.innerHTML = '<span class="chat-workdir-item-name">📂 瀏覽其他資料夾...</span>';
    browseBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeWorkdirPopover();
      if (ipcRenderer && typeof ipcRenderer.invoke === 'function') {
        const picked = await ipcRenderer.invoke('cli-agent-pick-workdir');
        if (picked) {
          setHighTierWorkdir(picked);
        }
      }
      if (chatInput && chatInput.style.display !== 'none') chatInput.focus();
    });
    chatWorkdirPopover.appendChild(browseBtn);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = `chat-workdir-item${!currentDir ? ' active' : ''}`;
    clearBtn.innerHTML = `<span class="chat-workdir-item-name">🔒 不指定（安全暫存）</span><span>${!currentDir ? '✓' : ''}</span>`;
    clearBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setHighTierWorkdir('');
      closeWorkdirPopover();
      if (chatInput && chatInput.style.display !== 'none') chatInput.focus();
    });
    chatWorkdirPopover.appendChild(clearBtn);
  }

  const chatModePopover = document.getElementById('chat-mode-popover');
  const chatInputBox = document.getElementById('chat-input-box');
  const chatTopHistoryBtn = document.getElementById('chat-top-history-btn');
  const chatTopQuotaWrap = document.getElementById('chat-top-quota-wrap');
  const chatTopQuotaBtn = document.getElementById('chat-top-quota-btn');
  const chatTopQuotaDot = document.getElementById('chat-top-quota-dot');
  const chatTopQuotaPopover = document.getElementById('chat-top-quota-popover');
  let quotaHoverCloseTimer = null;

  function formatCompactTokens(n) {
    const num = Number(n) || 0;
    if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}K`;
    return String(num);
  }

  function renderTopQuotaPreview() {
    const activeModel = petState.settings?.aiModel || 'gemini-3.5-flash-lite';
    const activeProvider = petState.settings?.aiProvider || 'gemini';
    const summary = getUsageSummary(activeModel, activeProvider);
    const tierClass = summary.isUnlimited
      ? ''
      : (summary.percentUsed >= 90 || summary.isRateLimitClose ? 'danger' : (summary.percentUsed >= 70 ? 'warn' : ''));

    if (chatTopQuotaDot) {
      chatTopQuotaDot.className = `chat-top-quota-dot${tierClass ? ` ${tierClass}` : ''}`;
    }
    if (!chatTopQuotaPopover) return;
    const pct = summary.isUnlimited ? 0 : summary.percentUsed;
    const reqText = summary.isUnlimited
      ? `${summary.todayRequests} 次（本機無限）`
      : `${summary.todayRequests} / ${summary.limitRPD}（剩 ${summary.remainingRequests}）`;
    const rpmText = summary.isUnlimited
      ? `${summary.minuteRequests} RPM`
      : `${summary.minuteRequests} / ${summary.limitRPM} RPM`;
    const resetText = summary.resetInfo
      ? `${summary.resetInfo.resetTimeStr}（${summary.resetInfo.remainingHours}h ${summary.resetInfo.remainingMinutes}m）`
      : '-';

    chatTopQuotaPopover.innerHTML = `
      <div class="quota-pop-header">
        <span class="quota-pop-title">${getUiIconSvg('quota', { size: 12 })}<span>即時用量預覽</span></span>
        <span class="quota-pop-model" title="${escapeHtml(summary.model || activeModel)}">${escapeHtml(summary.model || activeModel)}</span>
      </div>
      <div class="quota-pop-bar-track"><div class="quota-pop-bar-fill${tierClass ? ` ${tierClass}` : ''}" style="width: ${pct}%;"></div></div>
      <div class="quota-pop-rows">
        <div class="quota-pop-row"><span class="quota-pop-label">今日請求</span><span class="quota-pop-val">${escapeHtml(reqText)}</span></div>
        <div class="quota-pop-row"><span class="quota-pop-label">今日 Token</span><span class="quota-pop-val">${escapeHtml(formatCompactTokens(summary.todayTokens))}</span></div>
        <div class="quota-pop-row"><span class="quota-pop-label">近 1 分鐘</span><span class="quota-pop-val">${escapeHtml(rpmText)}</span></div>
        <div class="quota-pop-row"><span class="quota-pop-label">配額重置</span><span class="quota-pop-val">${escapeHtml(resetText)}</span></div>
      </div>
    `;
  }

  function openTopQuotaPopover() {
    if (quotaHoverCloseTimer) {
      clearTimeout(quotaHoverCloseTimer);
      quotaHoverCloseTimer = null;
    }
    renderTopQuotaPreview();
    if (chatTopQuotaPopover) chatTopQuotaPopover.style.display = 'block';
  }

  function closeTopQuotaPopover(delayMs = 0) {
    if (quotaHoverCloseTimer) {
      clearTimeout(quotaHoverCloseTimer);
      quotaHoverCloseTimer = null;
    }
    if (delayMs > 0) {
      quotaHoverCloseTimer = setTimeout(() => {
        quotaHoverCloseTimer = null;
        if (chatTopQuotaPopover) chatTopQuotaPopover.style.display = 'none';
      }, delayMs);
    } else if (chatTopQuotaPopover) {
      chatTopQuotaPopover.style.display = 'none';
    }
  }

  if (chatTopQuotaWrap && chatTopQuotaBtn && chatTopQuotaPopover) {
    chatTopQuotaWrap.addEventListener('mouseenter', () => openTopQuotaPopover());
    chatTopQuotaWrap.addEventListener('mouseleave', () => closeTopQuotaPopover(120));
    chatTopQuotaBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (chatTopQuotaPopover.style.display === 'none') {
        openTopQuotaPopover();
      } else {
        closeTopQuotaPopover(0);
      }
    });
    window.addEventListener('blur', () => closeTopQuotaPopover(0));
    document.addEventListener('mouseleave', () => closeTopQuotaPopover(0));
  }

  if (chatTopHistoryBtn) {
    chatTopHistoryBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ipcRenderer.send('open-history');
    });
  }
  const HIGH_TIER_AGENTS = [
    { id: 'codex', label: 'Codex', desc: 'OpenAI Codex CLI' },
    { id: 'antigravity', label: 'Antigravity', desc: 'Google Antigravity CLI' }
  ];

  function getChatModeState() {
    const enabled = isHighTierEnabled();
    const hasApiKey = Boolean(resolveAI());
    const agentId = getActiveHighTierAgentId();
    const activeHighTier = enabled && (useHighTierMode || !hasApiKey);
    const workdir = getActiveHighTierWorkdir();
    const recentWorkdirs = Array.isArray(petState.settings?.highTierRecentWorkdirs)
      ? petState.settings.highTierRecentWorkdirs.filter(Boolean).slice(0, 5)
      : [];
    return {
      enableHighTierAgent: enabled,
      hasApiKey,
      useHighTierMode: activeHighTier,
      highTierAgent: agentId,
      workdir,
      workdirLabel: getWorkdirDisplayName(workdir),
      recentWorkdirs,
      aiModel: petState.settings?.aiModel || 'gemini-3.5-flash-lite',
      aiProvider: petState.settings?.aiProvider || 'gemini'
    };
  }

  function pushModeStateToInspector() {
    if (!ipcRenderer || typeof ipcRenderer.send !== 'function') return;
    try {
      ipcRenderer.send('update-inspector-live', {
        title: 'Wiki Wiki 對話展開檢閱',
        content: lastRealReplyRaw || '',
        sessionId: currentSessionId,
        conversationTurns: currentSessionTurns.slice(),
        reasoningTrajectory: lastReasoningTrajectory,
        chatModeState: getChatModeState(),
        timestamp: Date.now()
      });
    } catch (_) {}
  }

  function closeChatModePopover() {
    if (chatModePopover) {
      chatModePopover.style.display = 'none';
    }
    syncInputBoxPopoverLayer();
  }

  function applyChatModeSelection({ useHighTier, agentId, workdir } = {}) {
    if (!petState.settings) petState.settings = {};
    let settingsChanged = false;
    if (typeof agentId === 'string' && HIGH_TIER_AGENTS.some((a) => a.id === agentId)) {
      if (petState.settings.highTierAgent !== agentId) {
        petState.settings.highTierAgent = agentId;
        settingsChanged = true;
      }
    }
    if (typeof useHighTier === 'boolean') {
      useHighTierMode = useHighTier;
    }
    if (typeof workdir === 'string') {
      setHighTierWorkdir(workdir);
      pushModeStateToInspector();
      return;
    }
    if (settingsChanged && typeof savePetState === 'function') {
      savePetState();
    }
    syncChatModeBar();
    pushModeStateToInspector();
  }

  function renderChatModePopover() {
    if (!chatModePopover) return;
    const state = getChatModeState();
    chatModePopover.innerHTML = '';

    const titleEl = document.createElement('div');
    titleEl.className = 'chat-workdir-popover-title';
    titleEl.innerHTML = `${getUiIconSvg('ai', { size: 13 })}<span>選擇對話 AI</span>`;
    chatModePopover.appendChild(titleEl);

    const normalBtn = document.createElement('button');
    normalBtn.type = 'button';
    normalBtn.className = `chat-workdir-item chat-mode-item${!state.useHighTierMode ? ' active' : ''}`;
    normalBtn.disabled = !state.hasApiKey;
    normalBtn.title = state.hasApiKey ? '使用設定中心的預設 API 模型對話' : '尚未設定一般模式 API Key';
    normalBtn.innerHTML = `<span class="chat-workdir-item-name">${getUiIconSvg('chat', { size: 13 })}<span>一般模式（預設 AI）</span></span><span>${!state.useHighTierMode ? '✓' : ''}</span>`;
    normalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!state.hasApiKey) return;
      applyChatModeSelection({ useHighTier: false });
      closeChatModePopover();
      if (chatInput && chatInput.style.display !== 'none') chatInput.focus();
    });
    chatModePopover.appendChild(normalBtn);

    const divider = document.createElement('div');
    divider.className = 'chat-workdir-divider';
    chatModePopover.appendChild(divider);

    HIGH_TIER_AGENTS.forEach((ag) => {
      const isSelected = state.useHighTierMode && state.highTierAgent === ag.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chat-workdir-item chat-mode-item${isSelected ? ' active' : ''}`;
      btn.title = `即時切換為 ${ag.desc} 深度思考`;
      btn.innerHTML = `<span class="chat-workdir-item-name">${getUiIconSvg(ag.id, { size: 13 })}<span>深度思考 · ${escapeHtml(ag.label)}</span></span><span>${isSelected ? '✓' : ''}</span>`;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        applyChatModeSelection({ useHighTier: true, agentId: ag.id });
        closeChatModePopover();
        if (chatInput && chatInput.style.display !== 'none') chatInput.focus();
      });
      chatModePopover.appendChild(btn);
    });
  }

  function syncChatModeBar() {
    const inputOpen = chatInput && chatInput.style.display !== 'none';
    if (chatInputBox) {
      chatInputBox.style.display = inputOpen ? 'flex' : 'none';
      const bubbleOpen = chatBubble && chatBubble.style.display !== 'none';
      chatInputBox.classList.toggle('is-standalone', inputOpen && !bubbleOpen);
    }
    const enabled = isHighTierEnabled();
    const forcedByNoApiKey = !resolveAI();
    const activeHighTier = enabled && (useHighTierMode || forcedByNoApiKey);
    const showTopQuota = Boolean(inputOpen && !activeHighTier && !forcedByNoApiKey);
    if (chatTopQuotaWrap) {
      chatTopQuotaWrap.style.display = showTopQuota ? 'inline-flex' : 'none';
      if (showTopQuota) {
        renderTopQuotaPreview();
      } else {
        closeTopQuotaPopover(0);
      }
    }
    if (chatTopHistoryBtn) {
      chatTopHistoryBtn.style.display = inputOpen ? 'inline-flex' : 'none';
    }
    if (!chatModeBar || !chatProToggle) return;
    if (!enabled) {
      useHighTierMode = false;
      chatModeBar.style.display = 'none';
      if (chatWorkdirWrap) chatWorkdirWrap.style.display = 'none';
      closeWorkdirPopover();
      closeChatModePopover();
      if (typeof chatEscHint !== 'undefined' && chatEscHint) {
        chatEscHint.textContent = '按 ESC 退出對話';
      }
      return;
    }
    chatModeBar.style.display = inputOpen ? 'inline-flex' : 'none';
    if (!inputOpen) {
      closeWorkdirPopover();
      closeChatModePopover();
      renderPendingImages();
    } else {
      renderPendingImages();
    }
    const agentId = getActiveHighTierAgentId();
    const agentLabel = getHighTierAgentLabel();
    const active = activeHighTier;
    chatProToggle.classList.toggle('active', active);
    chatProToggle.innerHTML = active
      ? `${getUiIconSvg(agentId, { size: 13 })}<span class="mode-caret">▾</span>`
      : `${getUiIconSvg('chat', { size: 13 })}<span class="mode-caret">▾</span>`;
    chatProToggle.title = active
      ? `目前：深度思考 · ${agentLabel}（點一下即時切換對話 AI）`
      : '目前：一般模式（點一下即時切換對話 AI）';

    // 僅在深度思考模式時顯示精巧純圖示資料夾膠囊（移入顯示完整路徑，有指定目錄時亮色提示）
    if (chatWorkdirWrap && chatWorkdirBtn) {
      const showWorkdir = inputOpen && active;
      chatWorkdirWrap.style.display = showWorkdir ? 'inline-flex' : 'none';
      if (chatInputBox) {
        chatInputBox.classList.toggle('has-workdir-pill', showWorkdir);
      }
      if (showWorkdir) {
        const curDir = getActiveHighTierWorkdir();
        chatWorkdirBtn.innerHTML = getUiIconSvg('folder', { size: 13 });
        chatWorkdirBtn.classList.toggle('has-custom-dir', Boolean(curDir));
        chatWorkdirBtn.title = curDir
          ? `目前工作目錄：${getWorkdirDisplayName(curDir)}\n${formatTooltipPath(curDir)}\n（點擊快速切換）`
          : '目前使用安全暫存目錄\n（點擊快速指定專案資料夾）';
      } else {
        closeWorkdirPopover();
      }
    }
    if (typeof chatEscHint !== 'undefined' && chatEscHint) {
      chatEscHint.textContent = (inputOpen && active) ? 'ESC 退出' : '按 ESC 退出對話';
    }
  }

  if (chatProToggle) {
    chatProToggle.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isHighTierEnabled()) return;
      if (chatModePopover) {
        const isOpen = chatModePopover.style.display !== 'none';
        if (isOpen) {
          closeChatModePopover();
        } else {
          closeWorkdirPopover();
          renderChatModePopover();
          chatModePopover.style.display = 'flex';
          syncInputBoxPopoverLayer();
        }
      } else {
        useHighTierMode = !useHighTierMode;
        syncChatModeBar();
        pushModeStateToInspector();
      }
    });
  }

  if (chatWorkdirBtn && chatWorkdirPopover) {
    chatWorkdirBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeChatModePopover();
      const isOpen = chatWorkdirPopover.style.display !== 'none';
      if (isOpen) {
        closeWorkdirPopover();
      } else {
        renderWorkdirPopover();
        chatWorkdirPopover.style.display = 'flex';
        syncInputBoxPopoverLayer();
      }
    });
    window.addEventListener('click', (e) => {
      if (chatWorkdirPopover.style.display !== 'none' && chatWorkdirWrap && !chatWorkdirWrap.contains(e.target)) {
        closeWorkdirPopover();
      }
      const modeWrap = document.getElementById('chat-mode-wrap');
      if (chatModePopover && chatModePopover.style.display !== 'none' && modeWrap && !modeWrap.contains(e.target)) {
        closeChatModePopover();
      }
    });
  }

  if (chatAutoHideTimer) {
    clearTimeout(chatAutoHideTimer);
    chatAutoHideTimer = null;
  }
  if (chatHoverPollTimer) {
    clearInterval(chatHoverPollTimer);
    chatHoverPollTimer = null;
  }

  const DEFAULT_BLUR_AUTO_HIDE_MS = 60 * 1000;
  const DEFAULT_IDLE_AUTO_HIDE_MS = 180 * 1000;
  const MIN_DRAFT_AUTO_HIDE_MS = 45 * 1000;

  let isWindowFocused = (typeof document !== 'undefined' && typeof document.hasFocus === 'function')
    ? document.hasFocus()
    : true;
  let isInputFocused = false;

  function hasDraftText() {
    return Boolean(chatInput && typeof chatInput.value === 'string' && chatInput.value.trim().length > 0);
  }

  function getChatAutoHideMs() {
    const raw = Number(petState.settings?.chatAutoHideSeconds);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.round(raw * 1000);
  }

  /**
   * 計算本次自動隱藏延遲時間：
   * - 有設定 chatAutoHideSeconds (>0)：依設定值；若有輸入中草稿文字，至少給予 MIN_DRAFT_AUTO_HIDE_MS 緩衝
   * - 未設定 (0)：失焦過久 60s 自動收起；焦點在內但長時間無輸入 180s 自動收起
   */
  function getEffectiveAutoHideMs() {
    const configuredMs = getChatAutoHideMs();
    const draft = hasDraftText();
    const unfocused = !isWindowFocused || !isInputFocused;

    if (configuredMs > 0) {
      if (draft) {
        return Math.max(configuredMs * 2, MIN_DRAFT_AUTO_HIDE_MS);
      }
      return configuredMs;
    }

    return unfocused ? DEFAULT_BLUR_AUTO_HIDE_MS : DEFAULT_IDLE_AUTO_HIDE_MS;
  }

  function shouldPauseOnHover() {
    return petState.settings?.chatAutoHidePauseOnHover !== false;
  }

  function stopHoverWatch() {
    if (chatHoverPollTimer) {
      clearInterval(chatHoverPollTimer);
      chatHoverPollTimer = null;
    }
  }

  function cancelChatAutoHide() {
    if (chatAutoHideTimer) {
      clearTimeout(chatAutoHideTimer);
      chatAutoHideTimer = null;
    }
    stopHoverWatch();
  }

  function isPointInVisibleEl(el, relX, relY) {
    if (!el || el.style.display === 'none') return false;
    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (!rect || (rect.width === 0 && rect.height === 0)) return false;
    return relX >= rect.left && relX <= rect.right && relY >= rect.top && relY <= rect.bottom;
  }

  // 透過主行程取得真實作業系統游標位置，避免 Windows 透明穿透視窗漏發 mouseleave 導致永久判定為停留中
  function probeCursorOverChat() {
    if (!ipcRenderer || typeof ipcRenderer.sendSync !== 'function') return null;
    try {
      const info = ipcRenderer.sendSync('get-cursor-pos');
      if (!info || !info.windowBounds || typeof info.x !== 'number' || typeof info.y !== 'number') {
        return null;
      }
      const b = info.windowBounds;
      const relX = info.x - b.x;
      const relY = info.y - b.y;
      if (relX < 0 || relY < 0 || relX > b.width || relY > b.height) {
        return false;
      }
      return isPointInVisibleEl(chatBubble, relX, relY) || isPointInVisibleEl(chatInput, relX, relY);
    } catch {
      return null;
    }
  }

  function startHoverWatch() {
    if (chatHoverPollTimer) return;
    chatHoverPollTimer = setInterval(() => {
      if (isAlarmActive || isAIThinking || bubbleKind !== 'chat' || getEffectiveAutoHideMs() <= 0) {
        stopHoverWatch();
        return;
      }
      const probed = probeCursorOverChat();
      if (probed === false) {
        isHoveringChat = false;
        stopHoverWatch();
        scheduleChatAutoHide();
      }
    }, 500);
  }

  function executeChatAutoHide() {
    chatAutoHideTimer = null;
    // 嚴格防護：絕不隱藏鬧鐘、番茄鐘提醒、系統進度、思考中或滑鼠停留閱讀中的對話框
    if (isAlarmActive || isAIThinking || bubbleKind !== 'chat') return;
    const probed = probeCursorOverChat();
    if (probed !== null) {
      isHoveringChat = probed;
    }
    if (shouldPauseOnHover() && isHoveringChat) {
      startHoverWatch();
      return;
    }

    // 僅收起對話框與輸入框視覺顯示，完整保留 chatInput.value 草稿文字供下次開啟續寫
    chatInput.style.display = 'none';
    if (typeof chatEscHint !== 'undefined' && chatEscHint) chatEscHint.style.display = 'none';
    syncChatModeBar();
    chatBubble.style.display = 'none';
    bubbleKind = 'none';
    stopHoverWatch();
  }

  function scheduleChatAutoHide() {
    cancelChatAutoHide();
    if (isAlarmActive || isAIThinking || bubbleKind !== 'chat') return;
    const hideMs = getEffectiveAutoHideMs();
    if (hideMs <= 0) return;

    const probed = probeCursorOverChat();
    if (probed !== null) {
      isHoveringChat = probed;
    }
    if (shouldPauseOnHover() && isHoveringChat) {
      startHoverWatch();
      return;
    }

    chatAutoHideTimer = setTimeout(executeChatAutoHide, hideMs);
  }

  function refreshAutoHideTimer() {
    if (bubbleKind === 'chat' && !isAlarmActive && !isAIThinking) {
      scheduleChatAutoHide();
    } else {
      cancelChatAutoHide();
    }
  }
  
  // 監聽對話框狀態，更新父容器樣式以提高效能
  const container = chatBubble.parentElement;
  const updateContainerStyles = () => {
    const bVisible = chatBubble.style.display !== 'none';
    const iVisible = chatInput.style.display !== 'none';
    
    if (bVisible || iVisible) container.classList.add('show-arrow');
    else container.classList.remove('show-arrow');
    
    if (bVisible && iVisible) container.classList.add('unified-chat');
    else container.classList.remove('unified-chat');
  };
  
  const observer = new MutationObserver(updateContainerStyles);
  observer.observe(chatBubble, { attributes: true, attributeFilter: ['style'] });
  observer.observe(chatInput, { attributes: true, attributeFilter: ['style'] });
  updateContainerStyles();

  // 滑鼠停留、捲動、點擊或輸入時暫停／重設自動消失倒數，避免閱讀或打字到一半視窗消失
  function handleChatHoverChange(overNow) {
    if (overNow === isHoveringChat) return;
    isHoveringChat = overNow;
    if (bubbleKind !== 'chat') return;
    if (overNow && shouldPauseOnHover()) {
      cancelChatAutoHide();
      if (getEffectiveAutoHideMs() > 0) {
        startHoverWatch();
      }
    } else {
      stopHoverWatch();
      scheduleChatAutoHide();
    }
  }

  if (container) {
    container.addEventListener('mouseenter', () => handleChatHoverChange(true));
    container.addEventListener('mouseleave', () => handleChatHoverChange(false));
    container.addEventListener('mousedown', () => {
      if (bubbleKind === 'chat') {
        scheduleChatAutoHide();
      }
    });
  }

  // Windows 透明穿透視窗移出對話區或切換至其他應用程式時，可能不觸發 container mouseleave，
  // 透過全域 mousemove、document mouseleave 與 window blur 補齊離開偵測
  window.addEventListener('mousemove', (e) => {
    if (bubbleKind !== 'chat') return;
    const overChat = Boolean(e.target && typeof e.target.closest === 'function' && e.target.closest('#chat-bubble, #chat-input, #chat-mode-bar'));
    handleChatHoverChange(overChat);
  });

  document.addEventListener('mouseleave', () => {
    handleChatHoverChange(false);
  });

  window.addEventListener('focus', () => {
    isWindowFocused = true;
    if (bubbleKind === 'chat') {
      scheduleChatAutoHide();
    }
  });

  window.addEventListener('blur', () => {
    isWindowFocused = false;
    isInputFocused = false;
    if (bubbleKind !== 'chat') return;
    const probed = probeCursorOverChat();
    handleChatHoverChange(probed === true);
    scheduleChatAutoHide();
  });

  chatContent.addEventListener('scroll', () => {
    if (bubbleKind === 'chat') {
      scheduleChatAutoHide();
    }
  });

  chatInput.addEventListener('focus', () => {
    isInputFocused = true;
    isWindowFocused = true;
    if (bubbleKind === 'chat') {
      scheduleChatAutoHide();
    }
  });

  chatInput.addEventListener('blur', () => {
    isInputFocused = false;
    if (bubbleKind === 'chat') {
      scheduleChatAutoHide();
    }
  });

  chatInput.addEventListener('input', () => {
    inputHistory.pushEdit(chatInput.value, chatInput.selectionStart, chatInput.selectionEnd);
    if (bubbleKind !== 'chat') return;
    scheduleChatAutoHide();
  });
  
  // 點擊關閉按鈕隱藏泡泡
  chatClose.addEventListener('click', () => {
    if (isAlarmActive) {
      dismissAlarm('close');
    } else {
      cancelChatAutoHide();
      bubbleKind = 'none';
      chatBubble.style.display = 'none';
      chatInput.style.display = 'none';
      if (typeof chatEscHint !== 'undefined' && chatEscHint) chatEscHint.style.display = 'none';
      syncChatModeBar();
    }
  });

  const chatExpandBtn = document.getElementById('chat-expand-btn');

  // 統一綁定對話泡泡內的程式碼「📋 複製」按鈕與 Markdown 安全外部連結
  if (chatContent) {
    bindMarkdownInteractions(chatContent, {
      clipboard: electronClipboard,
      shell: electronShell
    });
  }

  if (chatExpandBtn) {
    chatExpandBtn.addEventListener('click', () => {
      const textToInspect = lastRealReplyRaw || chatContent.innerText || '';
      ipcRenderer.send('open-inspector', {
        title: 'Wiki Wiki 對話展開檢閱',
        content: textToInspect,
        sessionId: currentSessionId,
        conversationTurns: currentSessionTurns.slice(),
        reasoningTrajectory: lastReasoningTrajectory,
        chatModeState: getChatModeState(),
        timestamp: Date.now()
      });
    });
  }
  
  function hideMonologueIfPresent() {
    const monoEl = document.getElementById('monologue-bubble');
    if (monoEl) {
      monoEl.style.display = 'none';
      monoEl.classList.remove('dream-mode', 'visible');
    }
  }

  function closeActiveConversation({ keepInputOpen = true } = {}) {
    resetActiveSession();
    cancelChatAutoHide();
    bubbleKind = 'none';
    if (chatContent) chatContent.innerHTML = '';
    if (chatBubble) chatBubble.style.display = 'none';
    if (!keepInputOpen) {
      if (chatInput) {
        chatInput.style.display = 'none';
        chatInput.value = '';
      }
      if (typeof chatEscHint !== 'undefined' && chatEscHint) chatEscHint.style.display = 'none';
    }
    syncChatModeBar();
    pushModeStateToInspector();
  }

  if (chatClear) {
    chatClear.addEventListener('click', () => {
      const wasInputOpen = Boolean(chatInput && chatInput.style.display !== 'none');
      closeActiveConversation({ keepInputOpen: wasInputOpen });
      if (wasInputOpen && chatInput) {
        chatInput.focus();
      }
    });
  }
  
  // 按下 ESC 隱藏各種浮動面板與對話框 (全域監聽)
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (chatWorkdirPopover && chatWorkdirPopover.style.display !== 'none') {
        closeWorkdirPopover();
        return;
      }
      if (chatModePopover && chatModePopover.style.display !== 'none') {
        closeChatModePopover();
        return;
      }
      if (customMenu && customMenu.style.display !== 'none') {
        customMenu.style.display = 'none';
        return;
      }
      if (isAlarmActive) {
        dismissAlarm('escape');
        return;
      }
      if (chatInput.style.display !== 'none' || chatBubble.style.display !== 'none') {
        cancelChatAutoHide();
        bubbleKind = 'none';
        chatInput.style.display = 'none';
        if (typeof chatEscHint !== 'undefined' && chatEscHint) chatEscHint.style.display = 'none';
        syncChatModeBar();
        chatBubble.style.display = 'none';
        chatInput.value = '';
      }
      hideMonologueIfPresent();
    }
  });
  
  // 設定名稱前綴的 HTML
  

  function hideNoticeToast() {
    if (noticeToastTimeout) {
      clearTimeout(noticeToastTimeout);
      noticeToastTimeout = null;
    }
    if (petNoticeToast) {
      petNoticeToast.style.display = 'none';
      petNoticeToast.innerHTML = '';
    }
  }

  function showNoticeToast(htmlOrText, duration = 5000) {
    if (!petNoticeToast) return;
    if (noticeToastTimeout) clearTimeout(noticeToastTimeout);
    petNoticeToast.innerHTML = String(htmlOrText || '');
    petNoticeToast.style.display = 'block';
    if (duration > 0) {
      noticeToastTimeout = setTimeout(() => {
        hideNoticeToast();
      }, duration);
    }
  }

  if (petNoticeToast) {
    petNoticeToast.addEventListener('click', (e) => {
      e.stopPropagation();
      hideNoticeToast();
    });
  }

  function isMainChatProtected() {
    const inputVisible = Boolean(chatInput && chatInput.style.display !== 'none');
    const activeChatVisible = Boolean(chatBubble && chatBubble.style.display !== 'none' && bubbleKind === 'chat');
    return Boolean(isAIThinking || inputVisible || activeChatVisible);
  }

  function showTempBubble(text, duration = 5000) {
    if (isAlarmActive || bubbleKind === 'reminder' || bubbleKind === 'system') return; // 不要覆蓋提醒、鬧鐘或系統進度氣泡
    // 思考中或對話／輸入框開啟期間：徹底分流到獨立輕量 Toast，絕不覆蓋或關閉主氣泡
    if (isMainChatProtected()) {
      showNoticeToast(text, duration);
      return;
    }
    cancelChatAutoHide();
    bubbleKind = 'temp';
    chatBubble.style.display = 'block';
    chatContent.innerHTML = `${namePrefix}${text}`;
    syncChatModeBar();
    
    if (bubbleTimeout) clearTimeout(bubbleTimeout);
    bubbleTimeout = setTimeout(() => {
      if (isAlarmActive || isAIThinking || bubbleKind !== 'temp') return;
      chatBubble.style.display = 'none';
      bubbleKind = 'none';
      syncChatModeBar();
    }, duration);
  }
  
  ipcRenderer.on('summon-kiwi', () => {
    if (laser.getIsLaserGameActive()) {
      laser.toggleLaserGame(false);
    }
    resetIdle();
  
    const heart = document.getElementById('kiwi-heart');
    if (heart) {
      heart.style.display = 'block';
      heart.style.animation = 'none';
      heart.offsetHeight;
      heart.style.animation = 'floatHeart 1s ease-out forwards';
      setTimeout(() => { heart.style.display = 'none'; }, 1000);
    }
    
    kiwi.classList.add('jumping');
    setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
  
    const phrase = getDialogue('summon');
    showTempBubble(`✨ ${phrase}`, 3000);
  });
  
  ipcRenderer.on('show-update-progress', (event, { percent, speed, text }) => {
    if (isAlarmActive) return;
    const html = text || `📥 正在下載更新... <b>${percent}%</b> <span style="font-size:11px; opacity:0.85;">(${speed})</span>`;
    if (isMainChatProtected()) {
      showNoticeToast(html, 4500);
      return;
    }
    cancelChatAutoHide();
    bubbleKind = 'system';
    chatBubble.style.display = 'block';
    if (bubbleTimeout) clearTimeout(bubbleTimeout);
    chatContent.innerHTML = html;
  });
  


  
  let currentAlarm = null;

  function updateAlarmDialogue(extraText) {
    if (!isAlarmActive) return;
    const msgEl = document.getElementById('alarm-bubble-msg');
    if (msgEl && currentAlarm) {
      msgEl.innerHTML = `
        <div style="font-weight: bold;">${currentAlarm.message}</div>
        <div style="margin-top: 5px; font-size: 11px; color: #e65100; font-weight: bold; background: rgba(255, 238, 204, 0.6); padding: 3px 6px; border-radius: 4px;">${extraText}</div>
      `;
    }
  }

  function dismissAlarm(reason = 'ok') {
    if (!isAlarmActive) return;
    isAlarmActive = false;
    currentAlarm = null;
    bubbleKind = 'none';
    cancelChatAutoHide();
    chatBubble.style.display = 'none';
    if (bubbleTimeout) {
      clearTimeout(bubbleTimeout);
      bubbleTimeout = null;
    }
    if (typeof currentAlarmDismissCallback === 'function') {
      const cb = currentAlarmDismissCallback;
      currentAlarmDismissCallback = null;
      try { cb(reason); } catch (_) {}
    }
  }

  function showAlarmBubble(alarm, onSnooze, onDismiss) {
    isAlarmActive = true;
    currentAlarm = alarm;
    currentAlarmDismissCallback = onDismiss || null;
    bubbleKind = 'alarm';
    cancelChatAutoHide();
    hideMonologueIfPresent();
    chatBubble.style.display = 'block';
    if (bubbleTimeout) {
      clearTimeout(bubbleTimeout);
      bubbleTimeout = null;
    }
    
    const snoozeMins = alarm.snoozeInterval || 5;
    
    chatContent.innerHTML = `
      ${namePrefix}⏰ 提醒：<br>
      <div id="alarm-bubble-msg" style="margin: 5px 0; word-break: break-all;">${alarm.message}</div>
      <div style="display: flex; gap: 5px; margin-top: 8px;">
        <button id="btn-alarm-ok" style="flex:1; padding: 4px; border: none; background: #4caf50; color: white; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold; white-space: nowrap;">我知道了</button>
        <button id="btn-alarm-snooze" style="flex:1; padding: 4px; border: none; background: #ff9800; color: white; border-radius: 4px; cursor: pointer; font-size: 12px; font-weight: bold; white-space: nowrap;">稍後提醒 ${snoozeMins}分</button>
      </div>
    `;
    
    const btnOk = document.getElementById('btn-alarm-ok');
    if (btnOk) {
      btnOk.onclick = () => {
        dismissAlarm('ok');
      };
    }
    
    const btnSnooze = document.getElementById('btn-alarm-snooze');
    if (btnSnooze) {
      btnSnooze.onclick = () => {
        dismissAlarm('snooze');
        if (onSnooze) onSnooze(alarm, snoozeMins);
      };
    }
  }
  
  // 監聽輸入框貼上圖片（支援 Win+Shift+S / PrintScreen 截圖直接 Ctrl+V 貼給深度思考分析）
  chatInput.addEventListener('paste', (e) => {
    let handledImage = false;
    const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          handledImage = true;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              addPendingImageDataUrl(reader.result);
            }
          };
          reader.readAsDataURL(file);
        }
      }
    }
    if (!handledImage) {
      try {
        const { clipboard } = require('electron');
        if (clipboard && typeof clipboard.readImage === 'function') {
          const nativeImg = clipboard.readImage();
          if (nativeImg && !nativeImg.isEmpty()) {
            const hasText = Boolean((e.clipboardData && e.clipboardData.getData('text')) || '');
            if (!hasText) {
              handledImage = true;
              addPendingImageDataUrl(nativeImg.toDataURL());
            }
          }
        }
      } catch (_) {}
    }
    if (handledImage) {
      e.preventDefault();
    }
  });

  if (chatInputBox) {
    chatInputBox.addEventListener('dragover', (e) => {
      const types = e.dataTransfer && e.dataTransfer.types ? Array.from(e.dataTransfer.types) : [];
      if (types.includes('Files')) {
        e.preventDefault();
        chatInputBox.classList.add('is-dragover');
      }
    });
    chatInputBox.addEventListener('dragleave', () => {
      chatInputBox.classList.remove('is-dragover');
    });
    chatInputBox.addEventListener('drop', (e) => {
      chatInputBox.classList.remove('is-dragover');
      const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      let handled = false;
      files.forEach((file) => {
        if (file && file.type && file.type.startsWith('image/')) {
          handled = true;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              addPendingImageDataUrl(reader.result);
            }
          };
          reader.readAsDataURL(file);
        }
      });
      if (handled) {
        e.preventDefault();
        if (chatInput) chatInput.focus();
      }
    });
  }

  function applyInputSnapshot(snap, { suppressSlashMenu = false } = {}) {
    if (!snap) return;
    chatInput.value = snap.value;
    if (typeof chatInput.setSelectionRange === 'function') {
      const start = Math.min(snap.selectionStart ?? snap.value.length, snap.value.length);
      const end = Math.min(snap.selectionEnd ?? start, snap.value.length);
      chatInput.setSelectionRange(start, end);
    }
    if (suppressSlashMenu) {
      closeSlashSkillMenu();
    } else {
      updateSlashSkillMenu();
    }
    if (bubbleKind === 'chat') {
      scheduleChatAutoHide();
    }
  }

  // ⚡ `/` 技能下拉選單控制器（優先攔截上下鍵與 Enter，避免被輸入記憶搶走）
  const slashSkillPopover = typeof document !== 'undefined' ? document.getElementById('slash-skill-popover') : null;
  let slashMenuItems = [];
  let slashMenuActiveIndex = -1;

  function isSlashMenuOpen() {
    return Boolean(slashSkillPopover && slashMenuItems.length > 0 && slashSkillPopover.style.display !== 'none');
  }

  function closeSlashSkillMenu() {
    slashMenuItems = [];
    slashMenuActiveIndex = -1;
    if (slashSkillPopover) {
      slashSkillPopover.style.display = 'none';
      slashSkillPopover.innerHTML = '';
    }
  }

  function selectSlashSkill(skill) {
    if (!skill) return;
    chatInput.value = skill.insertText || `${skill.cmd} `;
    const pos = chatInput.value.length;
    if (typeof chatInput.setSelectionRange === 'function') {
      chatInput.setSelectionRange(pos, pos);
    }
    inputHistory.pushEdit(chatInput.value, pos, pos);
    closeSlashSkillMenu();
    if (typeof chatInput.focus === 'function') chatInput.focus();
  }

  function renderSlashSkillMenu() {
    if (!slashSkillPopover) return;
    if (slashMenuItems.length === 0) {
      closeSlashSkillMenu();
      return;
    }
    slashSkillPopover.innerHTML = '';
    const header = document.createElement('div');
    header.className = 'slash-skill-header';
    header.textContent = '⚡ 技能選單（↓ 選擇・Enter / Tab 填入・繼續輸入可篩選）';
    slashSkillPopover.appendChild(header);

    slashMenuItems.forEach((skill, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `slash-skill-item${idx === slashMenuActiveIndex ? ' is-active' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === slashMenuActiveIndex ? 'true' : 'false');
      btn.innerHTML = `
        <span class="slash-skill-icon">${getUiIconSvg(skill.iconName || 'ai', { size: 15 })}</span>
        <span class="slash-skill-main">
          <span class="slash-skill-top">
            <span class="slash-skill-cmd">${skill.cmd}</span>
            <span class="slash-skill-name">${skill.name}</span>
          </span>
          <span class="slash-skill-desc">${skill.desc}</span>
        </span>
      `;
      btn.addEventListener('mousedown', (ev) => {
        // 避免 mousedown 先搶走 textarea 焦點
        ev.preventDefault();
        selectSlashSkill(skill);
      });
      slashSkillPopover.appendChild(btn);
    });
    slashSkillPopover.style.display = 'flex';

    if (slashMenuActiveIndex >= 0) {
      const activeEl = slashSkillPopover.querySelectorAll('.slash-skill-item')[slashMenuActiveIndex];
      if (activeEl && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function updateSlashSkillMenu() {
    if (!slashSkillPopover) return;
    const matches = filterSlashSkills(chatInput.value);
    if (matches.length === 0) {
      closeSlashSkillMenu();
      return;
    }
    slashMenuItems = matches;
    if (slashMenuActiveIndex >= slashMenuItems.length) {
      slashMenuActiveIndex = slashMenuItems.length - 1;
    }
    renderSlashSkillMenu();
  }

  chatInput.addEventListener('input', () => {
    updateSlashSkillMenu();
  });

  // 監聽輸入框快捷鍵（`/` 技能選單優先、Ctrl+Z / Ctrl+Shift+Z、上下鍵帶入同上下文歷史、Tab 補全、Enter 送出）
  chatInput.addEventListener('keydown', async (e) => {
    if (e.isComposing) return;

    const isMod = Boolean(e.ctrlKey || e.metaKey);
    const keyLower = String(e.key || '').toLowerCase();

    // `/` 技能下拉選單開啟時，優先處理方向鍵、Tab、Enter 與 Escape，絕不被輸入記憶搶走
    if (isSlashMenuOpen() && !isMod && !e.altKey) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        slashMenuActiveIndex = slashMenuActiveIndex < 0 ? 0 : (slashMenuActiveIndex + 1) % slashMenuItems.length;
        renderSlashSkillMenu();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        slashMenuActiveIndex = slashMenuActiveIndex <= 0 ? slashMenuItems.length - 1 : slashMenuActiveIndex - 1;
        renderSlashSkillMenu();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSlashSkillMenu();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        selectSlashSkill(slashMenuItems[Math.max(0, slashMenuActiveIndex)]);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && slashMenuActiveIndex >= 0) {
        e.preventDefault();
        selectSlashSkill(slashMenuItems[slashMenuActiveIndex]);
        return;
      }
    }

    // Ctrl+Z 復原 / Ctrl+Shift+Z (或 Ctrl+Y) 重做
    if (isMod && !e.altKey && keyLower === 'z') {
      e.preventDefault();
      const snap = e.shiftKey ? inputHistory.redo() : inputHistory.undo();
      applyInputSnapshot(snap);
      return;
    }
    if (isMod && !e.altKey && !e.shiftKey && keyLower === 'y') {
      e.preventDefault();
      applyInputSnapshot(inputHistory.redo());
      return;
    }

    // 上鍵：在第一行時帶入同上下文前幾次送出的對話（瀏覽歷史時不自動綁入技能選單）
    if (e.key === 'ArrowUp' && !isMod && !e.altKey && !e.shiftKey) {
      const caret = typeof chatInput.selectionStart === 'number' ? chatInput.selectionStart : 0;
      const isOnFirstLine = !chatInput.value.slice(0, caret).includes('\n');
      if (isOnFirstLine) {
        const snap = inputHistory.navigateUp(chatInput.value);
        if (snap) {
          e.preventDefault();
          applyInputSnapshot(snap, { suppressSlashMenu: true });
        }
        return;
      }
    }

    // 下鍵：瀏覽歷史時在最後一行切回較新對話或原本草稿（瀏覽歷史時不自動綁入技能選單）
    if (e.key === 'ArrowDown' && !isMod && !e.altKey && !e.shiftKey && inputHistory.isBrowsing()) {
      const caretEnd = typeof chatInput.selectionEnd === 'number' ? chatInput.selectionEnd : chatInput.value.length;
      const isOnLastLine = !chatInput.value.slice(caretEnd).includes('\n');
      if (isOnLastLine) {
        const snap = inputHistory.navigateDown();
        if (snap) {
          e.preventDefault();
          applyInputSnapshot(snap, { suppressSlashMenu: true });
        }
        return;
      }
    }

    if (e.key === 'Tab') {
      const text = chatInput.value;
      if (text.startsWith('/')) {
        e.preventDefault(); // 防止失去焦點
        const commands = ['/help', '/pro', '/cd', '/laser', '/md5', '/base64', '/uuid', '/calc', '/sys', '/port', '/pomodoro', '/stopwatch', '/sw', '/water', '/todo', '/clear'];
        const match = commands.find(c => c.startsWith(text));
        if (match) {
          chatInput.value = match + ' ';
          inputHistory.pushEdit(chatInput.value, chatInput.value.length, chatInput.value.length);
        }
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault(); // 防止 textarea 換行
      closeSlashSkillMenu();
      const text = chatInput.value.trim();
      if (!text && pendingImages.length === 0) return;
      await sendMessage(text || '請幫我看看這張截圖並說明重點！');
    }
  });

  async function sendMessage(text, sendOptions = {}) {
    const fromInspector = Boolean(sendOptions && sendOptions.fromInspector);
    const originalDraftText = typeof text === 'string' ? text : '';
    const externalImages = Array.isArray(sendOptions && sendOptions.attachedImages)
      ? sendOptions.attachedImages.filter((s) => typeof s === 'string' && s.startsWith('data:image/')).slice(0, 3)
      : [];
    const attachedImages = externalImages.length > 0 ? externalImages : pendingImages.slice();
    if (!text && attachedImages.length === 0) return;

    function restoreDraftOnFailure() {
      if (chatInput && !chatInput.value.trim() && originalDraftText) {
        chatInput.value = originalDraftText;
        inputHistory.pushEdit(chatInput.value, chatInput.value.length, chatInput.value.length);
      }
      if (externalImages.length === 0 && attachedImages.length > 0 && pendingImages.length === 0) {
        pendingImages = attachedImages.slice();
      }
      renderPendingImages();
    }

    if (externalImages.length === 0) {
      clearPendingImages();
    }

    if (isAlarmActive) {
      dismissAlarm('message');
    }

    const currentAI = resolveAI();
    const isExplicitProCmd = /^\/(pro|codex)(\s|$)/i.test(text);
    const isOtherSlashCmd = text.startsWith('/') && !isExplicitProCmd;
    // 鬧鐘、待辦、換裝等桌寵專屬本機工具需由內建 Agent 執行，若非手動 /pro 且已設定一般 API，自動交由內建 Agent 處理避免交給外部 CLI 徒勞搜尋專案
    const isLocalPetToolIntent = Boolean(
      currentAI &&
      !isExplicitProCmd &&
      /(鬧鐘|提醒我|待辦|todo|換裝|戴上|穿上|脫下|摘掉|全部脫掉|喝水|飲水|補水|番茄鐘|碼表|計時|專注模式|勿擾|餵食|奇異果|摸摸|睡覺|起床|成就|陪伴統計|額度|歷史對話|回憶錄|uuid)/i.test(text)
    );
    const canRouteHighTier = Boolean(ipcRenderer && typeof ipcRenderer.invoke === 'function') && !isLocalPetToolIntent && (
      isExplicitProCmd || (isHighTierEnabled() && (useHighTierMode || !currentAI))
    );

    // 防呆：如果沒有設定 API Key 且未啟用高階代理模式（且非斜線指令）
    if (!currentAI && !canRouteHighTier && !isOtherSlashCmd) {
      cancelChatAutoHide();
      chatInput.value = '';
      chatInput.style.display = 'none';
      if(typeof chatEscHint !== 'undefined') chatEscHint.style.display = 'none';
      syncChatModeBar();
      bubbleKind = 'temp';
      chatBubble.innerHTML = `${namePrefix}${getDialogue('system', 'missingApiKey')}`;
      chatBubble.style.display = 'block';
      if (bubbleTimeout) clearTimeout(bubbleTimeout);
      bubbleTimeout = setTimeout(() => {
        if (isAlarmActive || bubbleKind !== 'temp') return;
        chatBubble.style.display = 'none';
        bubbleKind = 'none';
      }, 3000);
      return;
    }
    
    // 停用並隱藏輸入框，顯示思考中
    const myRequestSeq = ++activeRequestSeq;
    activeRequestKind = canRouteHighTier ? 'pro' : 'ai';
    activeRequestFromInspector = fromInspector;
    isAIThinking = true;
    if (typeof onThinkingChange === 'function') onThinkingChange(true);
    bubbleKind = 'chat';
    cancelChatAutoHide();
    if (bubbleTimeout) {
      clearTimeout(bubbleTimeout);
      bubbleTimeout = null;
    }
    chatInput.style.display = 'none';
    if(typeof chatEscHint !== 'undefined') chatEscHint.style.display = 'none';
    syncChatModeBar();
    chatInput.disabled = true;
    chatInput.value = '';
    chatBubble.style.display = 'block';
    lastThinkingHtml = `${namePrefix}${getDialogue('system', 'thinking')}<div class="high-tier-cancel-row"><button id="btn-cancel-general-ai" type="button" class="high-tier-cancel-btn">✕ 停止</button></div>`;
    chatContent.innerHTML = lastThinkingHtml;
    const generalCancelBtn = document.getElementById('btn-cancel-general-ai');
    if (generalCancelBtn) {
      generalCancelBtn.addEventListener('click', () => {
        cancelCurrentGeneration();
      });
    }
    
    // 指令模式與上下文逾時檢查（先決定本次的 sessionId 與分類，再寫入對話紀錄）
    const nowBeforeSend = Date.now();
    const timeoutMinsBeforeSend = petState.settings.contextTimeout !== undefined ? petState.settings.contextTimeout : 5;
    if (!isOtherSlashCmd && timeoutMinsBeforeSend > 0 && lastInteractionTime > 0 && nowBeforeSend - lastInteractionTime > timeoutMinsBeforeSend * 60 * 1000) {
      resetActiveSession();
    }
    inputHistory.recordSent(text);

    const isClearCmd = /^\/clear(\s|$)/i.test(text);
    const turnCategory = isOtherSlashCmd ? 'command' : (canRouteHighTier ? 'pro' : 'ai');
    // 除 /clear 之外，其餘技能指令（如 /calc、/uuid、/md5、/help 等）皆歸入目前對話上下文
    const turnSessionId = isClearCmd ? createSessionId('cmd') : ensureActiveSessionId();
    activeTurnSessionId = turnSessionId;

    // 若有附加截圖，壓縮暫存至 chat_images 供展開檢閱板、歷史對話與 Codex 共用
    let savedImageFiles = [];
    if (attachedImages.length > 0 && ipcRenderer && typeof ipcRenderer.invoke === 'function') {
      try {
        const saved = await ipcRenderer.invoke('chat-images-save', attachedImages);
        if (Array.isArray(saved)) savedImageFiles = saved;
      } catch (_) {}
    }

    // 儲存使用者對話（帶入上下文 sessionId、分類與壓縮後的截圖檔名；/clear 屬於關閉對話操作，不寫入歷史紀錄）
    const displayUserText = attachedImages.length > 0 && savedImageFiles.length === 0
      ? `${text}\n[🖼️ 已附上 ${attachedImages.length} 張截圖]`
      : text;
    if (!isClearCmd) {
      saveChatHistory('user', displayUserText, {
        sessionId: turnSessionId,
        category: turnCategory,
        images: savedImageFiles
      });
    }
    if (!isOtherSlashCmd && typeof onStatIncrement === 'function') {
      onStatIncrement('chatCount', 1);
    }
    if (!isOtherSlashCmd) {
      pushSessionTurn({
        role: 'user',
        text: displayUserText,
        timestamp: nowBeforeSend,
        category: turnCategory,
        images: savedImageFiles
      });
    }
      
      // 指令模式判斷（/pro 與 /codex 交由下方高階代理路由處理）
      if (isOtherSlashCmd) {
        const parts = text.split(' ');
        const cmd = parts[0];
        let argStr = parts.slice(1).join(' ').trim();
        
        let reply = '';
        let replyIsMarkdown = false;
        if (cmd === '/help') {
          reply = buildHelpMarkdown();
          replyIsMarkdown = true;
        } else if (cmd === '/laser') {
          try { laser.toggleLaserGame(); } catch (e) { require('fs').writeFileSync('error.log', e.stack); }
          isAIThinking = false;
          if (typeof onThinkingChange === 'function') onThinkingChange(false);
          cancelChatAutoHide();
          chatInput.disabled = false;
          return;
        } else if (cmd === '/md5') {
          // 如果前後有雙引號或單引號，則去除
          if ((argStr.startsWith('"') && argStr.endsWith('"')) || (argStr.startsWith("'") && argStr.endsWith("'"))) {
            argStr = argStr.substring(1, argStr.length - 1);
          }

          let fromClipboard = false;
          if (!argStr) {
            try {
              const { clipboard } = require('electron');
              const clipText = clipboard ? clipboard.readText() : '';
              if (clipText && clipText.trim()) {
                argStr = clipText.trim();
                fromClipboard = true;
              }
            } catch (_) {}
          }

          if (!argStr) {
            reply = '喵？沒有給要轉換的字串，且目前剪貼簿也是空的喔！<br>請用 <code>/md5 "字串"</code> 或先複製文字後直接輸入 <code>/md5</code>！';
          } else {
            const hash = crypto.createHash('md5').update(argStr).digest('hex');
            try {
              const { clipboard } = require('electron');
              if (clipboard) clipboard.writeText(hash);
            } catch (_) {}

            const displayTarget = argStr.length > 30 ? escapeHtml(argStr.substring(0, 30)) + '...' : escapeHtml(argStr);
            const sourceNote = fromClipboard ? '<br><small style="color: #64748b;">📋 已自動讀取剪貼簿文字</small>' : '';
            reply = `嗶嗶！Wiki Wiki 用力一啄！(•ө•)♡${sourceNote}<br><small style="color: #94a3b8;">原始文字：${displayTarget}</small><br><code>${hash}</code><br><span style="color: #16a34a; font-size: 11.5px; font-weight: bold;">✅ 已自動複製到剪貼簿！</span>`;
          }
        } else if (cmd === '/base64') {
          const subCmd = argStr.split(' ')[0];
          const textToConvert = argStr.substring(subCmd.length).trim();
          if (subCmd === 'encode') {
            reply = `Base64 編碼：<br><code>${Buffer.from(textToConvert).toString('base64')}</code>`;
          } else if (subCmd === 'decode') {
            reply = `Base64 解碼：<br><code>${Buffer.from(textToConvert, 'base64').toString('utf8')}</code>`;
          } else {
            reply = '喵？請輸入 `/base64 encode 字串` 或 `/base64 decode 字串`';
          }
        } else if (cmd === '/uuid') {
          reply = `送你一個熱騰騰的 UUID：<br><code>${crypto.randomUUID()}</code>`;
        } else if (cmd === '/quota' || cmd === '/usage' || text.trim() === '額度' || text.trim() === '剩餘額度') {
          const quotaSummary = getUsageSummary(petState.settings?.aiModel);
          const r = quotaSummary.resetInfo;
          reply = `📊 今日 AI 用量回報：<br>• 今日已用：<b>${quotaSummary.todayRequests} / ${quotaSummary.limitRPD} 次</b> (剩餘約 ${quotaSummary.remainingRequests} 次)<br>• 消耗 Token：<b>${Number(quotaSummary.todayTokens).toLocaleString()}</b><br>• 每日重設時間：<b>今日 ${r.resetTimeStr}</b> (倒數 ${r.remainingHours} 小時 ${r.remainingMinutes} 分)<br>• 當前頻率：<b>${quotaSummary.minuteRequests} / ${quotaSummary.limitRPM} RPM</b>`;
        } else if (cmd === '/calc') {
          try {
            // 簡易安全替換，避免注入
            const safeMath = argStr.replace(/[^0-9+\-*/().]/g, '');
            const result = new Function(`return ${safeMath}`)();
            reply = `Wiki Wiki 算出來了！<br><code>${argStr} = ${result}</code>`;
          } catch (e) {
            reply = '數學太難了，Wiki Wiki 腦袋打結惹 😵‍💫';
          }
        } else if (cmd === '/sys') {
          const sysInfo = getLocalSystemSummary();
          reply = sysInfo.markdown;
          replyIsMarkdown = true;
        } else if (cmd === '/port') {
          const portInfo = inspectLocalPort(argStr);
          reply = portInfo.markdown;
          replyIsMarkdown = true;
        } else if (cmd === '/focus') {
          const mins = parseInt(argStr, 10) || 0;
          const ctrl = typeof window !== 'undefined' ? window.__companionModeController : null;
          if (ctrl && typeof ctrl.setMode === 'function') {
            ctrl.setMode('focus', { silent: true, durationMins: mins });
          }
          reply = mins > 0
            ? `🎯 專注陪伴啟動（${mins} 分鐘）！我會乖乖待在原地少開口，時間到再叫你起來休息喔～⏳`
            : '🎯 已進入「專注陪伴」模式！我會安靜待在原地陪你專心工作，想切回日常輸入 `/daily` 或從右鍵選單點一下即可～';
        } else if (cmd === '/daily') {
          const ctrl = typeof window !== 'undefined' ? window.__companionModeController : null;
          if (ctrl && typeof ctrl.setMode === 'function') {
            ctrl.setMode('daily', { silent: true });
          }
          reply = '☀️ 已切回「日常陪伴」模式！又可以自由散步跟聊天啦～🥝';
        } else if (cmd === '/pomodoro') {
          const mins = Math.max(1, Math.min(180, parseInt(argStr, 10) || 25));
          reply = `🍅 番茄鐘啟動！Wiki Wiki 會陪你專注 ${mins} 分鐘，底部迷你膠囊可隨時暫停或結束！(๑•̀ㅂ•́)و✧`;
          const tw = typeof getTimerWidget === 'function' ? getTimerWidget() : null;
          if (tw && typeof tw.startPomodoro === 'function') {
            tw.startPomodoro(mins);
          } else {
            setIsWorking(true);
            kiwiAccessory.innerText = '⏳';
            kiwiAccessory.style.display = 'block';
            clearTimeout(pomodoroTimer);
            pomodoroTimer = setTimeout(() => {
              setIsWorking(false);
              kiwiAccessory.style.display = 'none';
              if (isAlarmActive) return;
              cancelChatAutoHide();
              if (bubbleTimeout) {
                clearTimeout(bubbleTimeout);
                bubbleTimeout = null;
              }
              bubbleKind = 'reminder';
              chatBubble.style.display = 'block';
              chatContent.innerHTML = `${namePrefix}${getDialogue('system', 'pomodoro', mins)}`;
            }, mins * 60 * 1000);
          }
        } else if (cmd === '/stopwatch' || cmd === '/sw') {
          const tw = typeof getTimerWidget === 'function' ? getTimerWidget() : null;
          if (tw && typeof tw.startStopwatch === 'function') {
            tw.startStopwatch();
            reply = '⏱️ 碼表已啟動！底部迷你膠囊會即時顯示經過時間，可隨時暫停、歸零或關閉喔～';
          } else {
            reply = '⏱️ 碼表元件尚未就緒，請稍後再試！';
          }
        } else if (cmd === '/water') {
          const wr = typeof getWaterReminder === 'function' ? getWaterReminder() : null;
          const ml = parseInt(argStr, 10);
          if (wr && Number.isFinite(ml) && ml > 0) {
            wr.logWater(ml);
            isAIThinking = false;
            return;
          } else if (wr && typeof wr.showCard === 'function') {
            wr.showCard();
            isAIThinking = false;
            return;
          } else {
            reply = '💧 請在設定中心開啟喝水計畫，或輸入 `/water 250` 直接記錄喝水量喔！';
          }
        } else if (cmd === '/todo') {
          if (!argStr) {
            reply = '喵？請告訴我要記下什麼待辦事項喔！例如 `/todo 買牛奶`';
          } else {
            petState.todos.push({ id: crypto.randomUUID(), text: argStr, done: false, reminderTime: null, snoozeInterval: 5 });
            savePetState();
            reply = `記下來啦！✍️<br>「${argStr}」<br>已經加到待辦清單囉！(你可以右鍵打開「待辦事項」管理喔)`;
          }
        } else if (cmd === '/cd') {
          if (argStr.toLowerCase() === 'clear' || argStr === '-') {
            setHighTierWorkdir('');
            reply = '已切回 🔒 安全暫存目錄囉！接下來深度思考不會讀取本機專案資料夾～';
          } else if (ipcRenderer && typeof ipcRenderer.invoke === 'function') {
            const picked = await ipcRenderer.invoke('cli-agent-pick-workdir');
            if (picked) {
              setHighTierWorkdir(picked);
              reply = `工作目錄已切換到 📁 <b>${escapeHtml(getWorkdirDisplayName(picked))}</b> 囉！<br><span style="font-size: 11px; color: #64748b;">${escapeHtml(picked)}</span>`;
            } else {
              reply = '保持原本的工作目錄不變喔～ (•ө•)';
            }
          } else {
            reply = '目前環境無法開啟資料夾選擇器喔～';
          }
        } else if (cmd === '/clear') {
          const fromInspector = Boolean(sendOptions && sendOptions.fromInspector);
          const keepInput = !fromInspector;
          closeActiveConversation({ keepInputOpen: keepInput });
          if (chatInput) {
            chatInput.disabled = false;
            chatInput.placeholder = '對話... (Shift+Enter 換行)';
            if (keepInput) {
              chatInput.style.display = 'block';
              if (typeof chatEscHint !== 'undefined' && chatEscHint) chatEscHint.style.display = 'block';
              syncChatModeBar();
              chatInput.focus();
            }
          }
          isAIThinking = false;
          if (typeof onThinkingChange === 'function') onThinkingChange(false);
          return;
        } else {
          reply = '這是什麼奇怪的指令呀？Wiki Wiki 聽不懂 (歪頭)<br>試試看 /help 吧！';
        }
        
        if (replyIsMarkdown) {
          lastRealReplyRaw = reply;
          lastRealReply = renderMarkdown(reply);
          chatContent.innerHTML = lastRealReply;
        } else {
          lastRealReply = reply;
          lastRealReplyRaw = reply.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
          chatContent.innerHTML = `${namePrefix}${reply}`;
        }
        if (cmd !== '/clear') {
          // /sys 與 /port 屬於純本機環境快查，不寫入送往雲端 AI 的 sessionContext，確保本機 IP / PID 不外洩
          const isLocalOnlyPrivacyCmd = cmd === '/sys' || cmd === '/port';
          if (!isLocalOnlyPrivacyCmd) {
            sessionContext.push({ role: 'user', parts: [{ text }] });
            sessionContext.push({ role: 'model', parts: [{ text: lastRealReplyRaw }] });
            trimSessionContext(sessionContext);
          }
          pushSessionTurn({
            role: 'kiwi',
            text: lastRealReplyRaw,
            timestamp: Date.now(),
            category: 'command'
          });
          saveChatHistory('kiwi', lastRealReplyRaw, { sessionId: turnSessionId, category: 'command' });
        }
        pushModeStateToInspector();
        
        if (!fromInspector) {
          chatInput.style.display = 'block';
          if(typeof chatEscHint !== 'undefined') chatEscHint.style.display = 'block';
          syncChatModeBar();
          chatInput.disabled = false;
          chatInput.placeholder = '對話... (Shift+Enter 換行)';
          chatInput.focus();
        } else {
          chatInput.disabled = false;
          chatInput.placeholder = '對話... (Shift+Enter 換行)';
        }
        isAIThinking = false;
        if (typeof onThinkingChange === 'function') onThinkingChange(false);
        if (typeof onSpeakBurst === 'function') onSpeakBurst(1500);
        bubbleKind = 'chat';
        scheduleChatAutoHide();
        
        kiwi.classList.add('jumping');
        setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
        return;
      }
      
      // 更新最後互動時間
      lastInteractionTime = Date.now();
      const contextLengthBeforeTurn = sessionContext.length;
      activeRollbackContextLen = contextLengthBeforeTurn;

      let currentTrajectory = null;
      function broadcastLiveInspector(content = '') {
        if (!ipcRenderer || typeof ipcRenderer.send !== 'function') return;
        const isStreamingRunning = Boolean(lastReasoningTrajectory && lastReasoningTrajectory.status === 'running');
        try {
          ipcRenderer.send('update-inspector-live', {
            title: 'Wiki Wiki 對話展開檢閱',
            content: content || lastRealReplyRaw || '',
            streamingText: isStreamingRunning ? String(content || '') : '',
            sessionId: currentSessionId,
            conversationTurns: currentSessionTurns.slice(),
            reasoningTrajectory: lastReasoningTrajectory,
            chatModeState: getChatModeState(),
            timestamp: Date.now()
          });
        } catch (_) {}
      }

      try {
        const p = petState.settings.aiPersonality || 'default';
        const customP = petState.settings.aiCustomPrompt || '';
        let personaText = getDialogue('personalityPrompts', 'default');
        if (p === 'bard') {
          personaText = getDialogue('personalityPrompts', 'bard');
        } else if (p === 'grumpy') {
          personaText = getDialogue('personalityPrompts', 'grumpy');
        } else if (p === 'custom' && customP) {
          personaText = getDialogue('personalityPrompts', 'custom', customP);
        }
  
        const scenarioId = petState.settings?.aiScenario || 'general';
        const customScenario = petState.settings?.aiCustomScenario || '';
        const scenarioText = buildScenarioPrompt(scenarioId, customScenario);
        const monologueNote = pendingMonologueContext
          ? `\n【剛才的自言自語】\n你剛剛在桌面上對自己嘀咕了一句：「${pendingMonologueContext}」，主人點了這句話來接話聊天，請自然接續這個話題！\n`
          : '';
        pendingMonologueContext = '';

        const sysInstruction = `你是生活在電腦桌面上的奇異鳥，名字叫 Wiki Wiki。
【性格與說話風格】
${personaText}
- 說話與自稱請完全自然地融入你的性格（例如平常自然用「我」或偶爾自稱「Wiki Wiki」，傲嬌時帶點懶洋洋的口吻，吟遊詩人時自然帶詩意），不要每句都硬塞制式自我介紹。
- 嚴禁在回答中唸出情境／模式名稱，也不要自稱「資深工程師、專業秘書、家教老師、某某模式上線」等出戲頭銜，直接自然地切入回應即可。
${monologueNote}
${scenarioText}

【Agent 行動準則】`;

        // 🧠 快慢腦混合模式：若本次選擇高階模式、使用 /pro|/codex、或未設 API Key 但啟用高階代理
        if (canRouteHighTier) {
          const cleanQuestion = isExplicitProCmd
            ? text.replace(/^\/(pro|codex)\s*/i, '').trim()
            : text;

          if (!cleanQuestion) {
            chatContent.innerHTML = `${namePrefix}請在 <code>/pro</code> 後面輸入你想交給高階模型思考的問題喔～例如：<code>/pro 幫我比較這兩個架構的優缺點</code>`;
            chatInput.style.display = 'block';
            if (typeof chatEscHint !== 'undefined') chatEscHint.style.display = 'block';
            syncChatModeBar();
            chatInput.disabled = false;
            chatInput.focus();
            isAIThinking = false;
            if (typeof onThinkingChange === 'function') onThinkingChange(false);
            bubbleKind = 'chat';
            scheduleChatAutoHide();
            return;
          }

          const agentLabel = getHighTierAgentLabel();
          const targetAgentId = /^\/codex(\s|$)/i.test(text) ? 'codex' : (petState.settings?.highTierAgent || 'codex');
          const startWaitMs = Date.now();
          const activeWorkdirName = getWorkdirDisplayName(getActiveHighTierWorkdir());
          const highTierEffortLevel = (petState.settings?.highTierAgentConfigs?.[targetAgentId]?.effort)
            || petState.settings?.highTierEffort
            || 'medium';
          const proTrajectory = {
            thinkingLevel: highTierEffortLevel,
            status: 'running',
            thoughts: [`⏳ 啟動 ${agentLabel}（工作目錄：${activeWorkdirName}）…`],
            steps: [],
            durationMs: 0
          };
          currentTrajectory = proTrajectory;
          lastReasoningTrajectory = proTrajectory;
          broadcastLiveInspector(`✨ 正在請 ${agentLabel} 深度思考中…`);

          chatContent.innerHTML = `${namePrefix}✨ 正在請 <b>${escapeHtml(agentLabel)}</b> 深度思考中... <span id="high-tier-elapsed" style="font-size: 11px; color: #64748b;">(0s)</span>`
            + `<div id="high-tier-progress-box" class="high-tier-progress-box">`
            + `<div id="high-tier-progress-current" class="high-tier-progress-current">⏳ 啟動代理（工作目錄：${escapeHtml(activeWorkdirName)}）…</div>`
            + `<div id="high-tier-progress-trail" class="high-tier-progress-trail"></div>`
            + `</div>`
            + `<div class="high-tier-cancel-row"><button id="btn-cancel-high-tier" type="button" class="high-tier-cancel-btn">✕ 取消</button></div>`;
          const cancelBtn = document.getElementById('btn-cancel-high-tier');
          if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
              ipcRenderer.send('cli-agent-cancel');
            });
          }
          const syncProTrajectoryFromSteps = (stepsList = [], fallbackLine = '') => {
            const lines = Array.isArray(stepsList) && stepsList.length > 0
              ? stepsList.map((st) => {
                const secTag = typeof st.elapsedMs === 'number' ? ` (${(st.elapsedMs / 1000).toFixed(1)}s)` : '';
                return `${st.icon || '•'} ${st.label}${secTag}`;
              })
              : (fallbackLine ? [fallbackLine] : []);
            if (lines.length > 0) {
              proTrajectory.thoughts = lines;
            }
          };
          const handleHighTierProgress = (_ev, progress) => {
            if (!progress || !progress.label) return;
            const curEl = document.getElementById('high-tier-progress-current');
            const trailEl = document.getElementById('high-tier-progress-trail');
            if (curEl) {
              curEl.textContent = `${progress.icon || '✨'} ${progress.label}`;
            }
            if (trailEl && Array.isArray(progress.steps) && progress.steps.length > 1) {
              const prevSteps = progress.steps.slice(0, -1).slice(-3);
              trailEl.innerHTML = prevSteps
                .map((st) => {
                  const secTag = typeof st.elapsedMs === 'number' ? ` (${(st.elapsedMs / 1000).toFixed(0)}s)` : '';
                  return `<div class="high-tier-progress-step">${escapeHtml(`${st.icon || '•'} ${st.label}${secTag}`)}</div>`;
                })
                .join('');
            }
            proTrajectory.durationMs = typeof progress.elapsedMs === 'number' ? progress.elapsedMs : (Date.now() - startWaitMs);
            syncProTrajectoryFromSteps(progress.steps, `${progress.icon || '✨'} ${progress.label}`);
            lastReasoningTrajectory = proTrajectory;
            broadcastLiveInspector(`${progress.icon || '✨'} ${progress.label}`);
          };
          if (ipcRenderer && typeof ipcRenderer.on === 'function') {
            ipcRenderer.on('cli-agent-progress', handleHighTierProgress);
          }
          const elapsedTimer = setInterval(() => {
            const el = document.getElementById('high-tier-elapsed');
            if (el) {
              const s = Math.max(1, Math.floor((Date.now() - startWaitMs) / 1000));
              el.textContent = `(${s}s)`;
            }
          }, 1000);

          let delegateRes = null;
          try {
            delegateRes = await ipcRenderer.invoke('cli-agent-delegate', {
              agentId: targetAgentId,
              workdir: getActiveHighTierWorkdir(),
              userMessage: cleanQuestion,
              personaInstruction: `${personaText}\n${scenarioText}`.trim(),
              recentContext: sessionContext.slice(-6),
              imageFiles: savedImageFiles,
              images: savedImageFiles.length === 0 ? attachedImages : [],
              settings: petState.settings || {}
            });
          } finally {
            clearInterval(elapsedTimer);
            if (ipcRenderer && typeof ipcRenderer.removeListener === 'function') {
              ipcRenderer.removeListener('cli-agent-progress', handleHighTierProgress);
            }
          }

          if (delegateRes && delegateRes.ok && delegateRes.text) {
            sessionContext.push({ role: 'user', parts: [{ text: cleanQuestion }] });
            sessionContext.push({ role: 'model', parts: [{ text: delegateRes.text }] });
            trimSessionContext(sessionContext);

            const sec = ((delegateRes.elapsedMs || 0) / 1000).toFixed(1);
            const agentBadgeIcon = getActiveHighTierAgentId() === 'antigravity' ? 'antigravity' : 'codex';
            const badgeHtml = `<div class="high-tier-badge">${getUiIconSvg(agentBadgeIcon, { size: 12 })}<span>${escapeHtml(delegateRes.agentName || agentLabel)} 深度思考 (${escapeHtml(delegateRes.model || 'Flagship')} • ${sec}s)</span></div>`;
            const traceSteps = Array.isArray(delegateRes.progressSteps) ? delegateRes.progressSteps : [];
            proTrajectory.status = 'completed';
            proTrajectory.durationMs = delegateRes.elapsedMs || (Date.now() - startWaitMs);
            syncProTrajectoryFromSteps(traceSteps, `✨ ${delegateRes.agentName || agentLabel} 深度思考完成（${sec}s）`);
            const finalProTrajectory = {
              ...proTrajectory,
              thoughts: proTrajectory.thoughts.slice(),
              steps: proTrajectory.steps.slice()
            };
            lastReasoningTrajectory = finalProTrajectory;
            const traceHtml = traceSteps.length > 0
              ? `<details class="high-tier-trace"><summary>${getUiIconSvg('note', { size: 12 })}<span>執行與推理過程（${traceSteps.length} 步）</span></summary><div class="high-tier-trace-list">${traceSteps.map((st) => {
                const secTag = typeof st.elapsedMs === 'number' ? ` <span class="high-tier-trace-sec">${(st.elapsedMs / 1000).toFixed(1)}s</span>` : '';
                return `<div class="high-tier-trace-item">${escapeHtml(`${st.icon || '•'} ${st.label}`)}${secTag}</div>`;
              }).join('')}</div></details>`
              : '';
            lastRealReplyRaw = delegateRes.text;
            const formattedHtml = badgeHtml + traceHtml + renderMarkdown(lastRealReplyRaw);
            lastRealReply = formattedHtml;
            chatContent.innerHTML = formattedHtml;
            pushSessionTurn({
              role: 'kiwi',
              text: delegateRes.text,
              timestamp: Date.now(),
              category: 'pro',
              model: delegateRes.model || '',
              agentName: delegateRes.agentName || agentLabel,
              reasoningTrajectory: finalProTrajectory
            });
            saveChatHistory('kiwi', delegateRes.text, {
              sessionId: turnSessionId,
              category: 'pro',
              model: delegateRes.model || '',
              agentName: delegateRes.agentName || agentLabel
            });
            broadcastLiveInspector(delegateRes.text);

            kiwi.classList.add('jumping');
            setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
            if (typeof onSpeakBurst === 'function') onSpeakBurst(1800);
          } else {
            if (delegateRes && delegateRes.error) {
              console.error('[HighTierAgent]', delegateRes.error);
            }
            const code = delegateRes && delegateRes.errorCode;
            const rawErr = String((delegateRes && delegateRes.error) || '');
            let personaError = `咕啾…剛才請 ${agentLabel} 幫忙想的時候好像卡住了 😵‍💫 已幫你保留原本的文字與附圖，調好後可直接按 Enter 重送！`;
            if (code === 'canceled' || (delegateRes && delegateRes.canceled)) {
              personaError = '好喔！已經停下來不繼續想囉～已保留剛才的文字與附圖 (•ө•)';
            } else if (code === 'missing_cli') {
              personaError = `咕啾？我好像還沒找到本機的 ${agentLabel} 幫手耶 🐥 主人可以先到「設定中心 › 深度思考代理」確認看看喔！（原文字與附圖已保留）`;
            } else if (code === 'timeout') {
              personaError = '呼～這題太燒腦，想太久超時啦 😵‍💫 已幫你保留原本的文字與附圖，可以調整後再重送喔！';
            } else if (delegateRes && delegateRes.hint) {
              personaError = `咕啾…剛才請 ${agentLabel} 處理失敗了 😵‍💫\n💡 建議：${delegateRes.hint}\n（原本的文字與附圖已幫你保留，調好後可直接按 Enter 重送！）`;
            } else if (/not supported when using Codex with a ChatGPT account/i.test(rawErr)) {
              personaError = '目前的 Codex 模型不支援 ChatGPT 帳號登入喔！請到「設定中心 › 深度思考代理」改選支援的模型，原本的文字與附圖已幫你保留，改完就能直接按 Enter 重送！⚙️';
            }
            chatContent.innerHTML = `${namePrefix}${escapeHtml(personaError)}`;
            proTrajectory.status = 'error';
            proTrajectory.error = rawErr || personaError;
            proTrajectory.durationMs = Date.now() - startWaitMs;
            lastReasoningTrajectory = proTrajectory;
            pushSessionTurn({
              role: 'kiwi',
              text: personaError,
              timestamp: Date.now(),
              category: 'pro',
              model: (delegateRes && delegateRes.model) || '',
              agentName: (delegateRes && delegateRes.agentName) || agentLabel,
              reasoningTrajectory: JSON.parse(JSON.stringify(proTrajectory))
            });
            saveChatHistory('kiwi', personaError, {
              sessionId: turnSessionId,
              category: 'pro',
              model: (delegateRes && delegateRes.model) || '',
              agentName: (delegateRes && delegateRes.agentName) || agentLabel
            });
            broadcastLiveInspector(personaError);
          }

          if (!fromInspector) {
            chatInput.style.display = 'block';
            if (typeof chatEscHint !== 'undefined') chatEscHint.style.display = 'block';
            syncChatModeBar();
            if (!delegateRes || !delegateRes.ok) {
              restoreDraftOnFailure();
            }
            chatInput.disabled = false;
            chatInput.placeholder = '對話... (Shift+Enter 換行)';
            chatInput.focus();
          } else {
            chatInput.disabled = false;
            chatInput.placeholder = '對話... (Shift+Enter 換行)';
          }
          isAIThinking = false;
          if (typeof onThinkingChange === 'function') onThinkingChange(false);
          bubbleKind = 'chat';
          scheduleChatAutoHide();
          return;
        }

        const fullSysInstruction = `${sysInstruction}
1. 你是一個具備自主規劃與執行能力的桌面寵物 Agent。面對主人的複雜需求（例如同時要記待辦、設定鬧鐘、更換飾品、讀取剪貼簿或查詢狀態），你可以自主規劃並分步驟呼叫工具來完成任務。
2. 當需要操作或查詢系統資料時，必須優先呼叫系統提供的工具 (Tools)。
3. 當主人詢問剪貼簿內容、要求讀取剪貼簿或依剪貼簿內容處理任務時，請優先呼叫 read_clipboard 工具。若工具回報權限未啟用，請依你的性格自然提醒主人可至右鍵「設定中心」開啟「允許讀取系統剪貼簿」權限。
4. 呼叫 change_outfit 工具時，請依使用者語意指定正確的 mode：
   - 使用者說「戴上/穿上/加個XX」時，mode 請用 "add"（疊加保留現有飾品）。
   - 使用者說「換成/只戴/改成XX」時，mode 請用 "replace"（換掉其他飾品）。
   - 使用者說「脫下/摘掉/拿下XX」時，mode 請用 "remove"。
   - 使用者說「全部脫掉/脫光」時，mode 請用 "clear"。
5. 當主人要求計算 MD5、SHA256、雜湊值 (Hash) 或進行字串編碼轉換時，嚴禁自行心算或臆測雜湊值，必須優先呼叫 compute_hash 工具以保證 100% 精準。若主人說「把剪貼簿的內容轉成 MD5」，請先呼叫 read_clipboard 取得文字，再呼叫 compute_hash。
6. 當主人詢問「你是什麼版本」「有哪些功能」「怎麼使用」「有哪些斜線指令或快捷鍵」「目前設定是什麼（例如哪個模型、資料存在哪裡）」等關於 Wiki Wiki 自身資訊與教學時，務必優先呼叫 get_app_info 工具取得真實資訊後再回覆，嚴禁憑空臆測版本號或不存在的功能。
7. 當主人要求調整 Wiki Wiki 的任何設定（例如換主題、調大小、調整喝水計畫目標、開關散步／自言自語／音量／整點報時等）時，必須嚴格遵守兩段式確認流程：
   - 第一步：先呼叫 propose_settings_change(changes) 產生變更清單與 proposalId，將「項目：目前值 → 變更後」完整列出給主人，並明確詢問「確定要套用以上變更嗎？」。
   - 第二步：嚴禁在同一輪直接呼叫 apply_settings_change！必須等主人在下一則訊息明確同意（例如「好」「同意」「確定」）後，才能呼叫 apply_settings_change(proposalId, userConfirmed=true) 正式寫入並生效。
8. 當主人說「喝水 300」「剛喝了一杯水」「記錄喝水 500ml」是在記錄本次喝水，請直接呼叫 log_water_intake（不要誤呼叫 propose_settings_change）；詢問今日喝水量時請呼叫 get_water_progress。
9. 當主人要求開番茄鐘／碼表／計時（control_timer）、切換專注或勿擾模式（set_companion_mode）、餵食／摸摸／睡覺／叫醒（interact_pet）、查陪伴成就（get_companion_stats）、查 API 額度（get_api_usage_summary）、找過去歷史對話（search_chat_history）、產生 UUID（generate_uuid）或做精準數學計算（evaluate_math）時，請優先呼叫對應工具，不要自行心算或編造 UUID。
10. 完成所有步驟後，請完全依你的性格自然且清晰地回覆執行結果。`;
        
        const userParts = [{ text: text }];
        if (attachedImages.length > 0) {
          for (const dataUrl of attachedImages) {
            const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(String(dataUrl || ''));
            if (match) {
              userParts.push({
                inlineData: {
                  mimeType: match[1],
                  data: match[2]
                }
              });
            }
          }
        }
        sessionContext.push({ role: 'user', parts: userParts });
        
        const activeAI = resolveAI();
        const activeTools = resolveGeminiTools();
        const activeMcpClient = resolveMcpClient();

        const thinkingLevel = petState.settings?.thinkingLevel || 'medium';
        const maxAgentSteps = getThinkingStepLimit(thinkingLevel);

        async function callAIWithThinkingFallback(payload, streamCallbacks = null) {
          const invokeAI = async (req) => {
            if (streamCallbacks && typeof activeAI.generateContentStream === 'function') {
              return await activeAI.generateContentStream(req, streamCallbacks);
            }
            return await activeAI.generateContent(req);
          };
          try {
            return await invokeAI(payload);
          } catch (err) {
            if (payload?.config?.thinkingConfig && err && err.message && /thinking/i.test(err.message)) {
              console.warn('[AI] Model does not support thinkingConfig, falling back without thinkingConfig:', err.message);
              const fallbackPayload = {
                ...payload,
                config: { ...payload.config }
              };
              delete fallbackPayload.config.thinkingConfig;
              return await invokeAI(fallbackPayload);
            }
            throw err;
          }
        }

        const streamAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
        activeStreamAbortController = streamAbortController;
        let lastStreamInspectorAt = 0;

        const paintStreamFrame = (shownText) => {
          if (myRequestSeq !== activeRequestSeq || !shownText) return;
          const prevScrollTop = chatContent.scrollTop;
          const html = `${renderMarkdown(shownText)}<span class="streaming-cursor"></span>`
            + '<div class="high-tier-cancel-row"><button id="btn-cancel-general-ai" type="button" class="high-tier-cancel-btn">✕ 停止</button></div>';
          lastThinkingHtml = html;
          chatContent.innerHTML = html;
          chatContent.scrollTop = prevScrollTop;
          const cancelBtn = document.getElementById('btn-cancel-general-ai');
          if (cancelBtn) {
            cancelBtn.addEventListener('click', () => cancelCurrentGeneration());
          }
        };

        const smoothStream = createSmoothStream({
          onRender: (shownText) => paintStreamFrame(shownText)
        });
        activeSmoothStream = smoothStream;

        const renderLiveStreamText = (fullText, force = false) => {
          if (myRequestSeq !== activeRequestSeq || !fullText) return;
          smoothStream.push(fullText);
          const nowTs = Date.now();
          if (force || nowTs - lastStreamInspectorAt >= 75) {
            lastStreamInspectorAt = nowTs;
            broadcastLiveInspector(fullText);
          }
        };

        currentTrajectory = {
          thinkingLevel: thinkingLevel,
          maxSteps: maxAgentSteps,
          startTime: Date.now(),
          status: 'running',
          steps: [],
          thoughts: [],
          finalResponse: ''
        };
        lastReasoningTrajectory = currentTrajectory;
        broadcastLiveInspector('');

        let stepCount = 0;
        let proposedSettingsThisTurn = false;
        let latestProposalForTurn = null;
        let finalResponseText = '';

        while (stepCount < maxAgentSteps) {
          const activeProvider = (petState.settings?.aiProvider || 'gemini').toLowerCase();
          const activeModel = petState.settings?.aiModel || 'gemini-3.5-flash-lite';
          const reqConfig = {
            systemInstruction: fullSysInstruction,
            tools: (activeTools && activeTools.length > 0) ? activeTools : undefined
          };
          if (activeProvider === 'gemini') {
            reqConfig.thinkingConfig = {
              thinkingLevel: thinkingLevel,
              includeThoughts: true
            };
          }
          let response = await callAIWithThinkingFallback(
            {
              model: activeModel,
              contents: sessionContext,
              config: reqConfig
            },
            {
              signal: streamAbortController ? streamAbortController.signal : undefined,
              onText: (fullText) => renderLiveStreamText(fullText, false)
            }
          );
          if (myRequestSeq !== activeRequestSeq) {
            smoothStream.cancel();
            return;
          }

          if (response && response.usageMetadata) {
            recordUsage({
              model: activeModel,
              promptTokens: response.usageMetadata.promptTokenCount || 0,
              candidateTokens: response.usageMetadata.candidatesTokenCount || 0,
              totalTokens: response.usageMetadata.totalTokenCount || 0
            });
          } else {
            recordUsage({ model: activeModel });
          }

          const candidate = response.candidates && response.candidates[0];
          if (candidate && candidate.content && Array.isArray(candidate.content.parts)) {
            for (const part of candidate.content.parts) {
              if (part.thought && part.text) {
                currentTrajectory.thoughts.push(part.text);
              }
            }
          }

          const functionCalls = response.functionCalls || [];

          if (functionCalls.length === 0) {
            // 沒有工具需要呼叫，代表已得到最終思考與回覆
            if (candidate && candidate.content && candidate.content.parts) {
              const cleanParts = candidate.content.parts.filter(p => !p.thought);
              if (cleanParts.length > 0) {
                sessionContext.push({ role: 'model', parts: cleanParts });
              }
            }
            finalResponseText = response.text || "";
            currentTrajectory.finalResponse = finalResponseText;
            currentTrajectory.status = 'completed';
            currentTrajectory.endTime = Date.now();
            currentTrajectory.durationMs = currentTrajectory.endTime - currentTrajectory.startTime;
            currentTrajectory.finalStepCount = stepCount;
            lastReasoningTrajectory = currentTrajectory;
            lastRealReplyRaw = finalResponseText;
            broadcastLiveInspector(finalResponseText);
            break;
          }

          // 記錄模型輸出的 function calls
          if (candidate && candidate.content && candidate.content.parts) {
            const cleanParts = candidate.content.parts.filter(p => !p.thought);
            if (cleanParts.length > 0) {
              sessionContext.push({ role: 'model', parts: cleanParts });
            }
          }

          stepCount++;
          const stepRecord = {
            step: stepCount,
            tools: functionCalls.map(c => ({ name: c.name, args: c.args })),
            responses: []
          };
          currentTrajectory.steps.push(stepRecord);
          broadcastLiveInspector('');

          const functionResponses = [];

          for (const call of functionCalls) {
            console.log(`[Agent Step ${stepCount}] Calling tool:`, call.name, call.args);
            const statusHint = getToolStatusHint(call.name);
            chatContent.innerHTML = `${namePrefix}${statusHint}`;

            if (call.name === 'read_clipboard') {
              const isEnabled = Boolean(petState.settings && petState.settings.enableClipboard);
              let textResult = "";
              if (!isEnabled) {
                textResult = "【權限未啟用】主人目前尚未在設定中心開啟「剪貼簿存取權限」。請用親切可愛的語氣提醒主人：若需要此功能，可以至右鍵選單的「設定中心」>「系統權限與隱私」中勾選啟用剪貼簿權限喔！";
              } else {
                try {
                  const { clipboard } = require('electron');
                  const clip = clipboard.readText();
                  textResult = clip && clip.trim() ? `剪貼簿目前的文字內容如下：\n${clip}` : "剪貼簿目前是空的（沒有文字內容）。";
                } catch (e) {
                  textResult = `讀取剪貼簿失敗: ${e.message}`;
                }
              }
              stepRecord.responses.push({
                name: call.name,
                result: textResult
              });
              broadcastLiveInspector('');
              const fnResp = {
                name: call.name,
                response: { result: textResult }
              };
              if (call.id) fnResp.id = call.id;
              functionResponses.push({ functionResponse: fnResp });
              continue;
            }

            if (call.name === 'compute_hash') {
              const targetText = String(call.args?.text ?? "");
              const algo = (call.args?.algorithm || "md5").toLowerCase();
              let textResult = "";
              try {
                const { computeHash } = require('../../../utils/crypto_utils');
                const computed = computeHash(targetText, algo);
                try {
                  const { clipboard } = require('electron');
                  if (clipboard) clipboard.writeText(computed);
                } catch (_) {}
                textResult = `【${algo.toUpperCase()} 計算成功】\n計算結果：${computed}\n（已自動將結果複製到主人剪貼簿）`;
              } catch (err) {
                textResult = `計算失敗: ${err.message}`;
              }
              stepRecord.responses.push({
                name: call.name,
                result: textResult
              });
              broadcastLiveInspector('');
              const fnResp = {
                name: call.name,
                response: { result: textResult }
              };
              if (call.id) fnResp.id = call.id;
              functionResponses.push({ functionResponse: fnResp });
              continue;
            }

            if (call.name === 'get_app_info') {
              let textResult = '';
              try {
                const { getAppInfo } = require('../../../utils/app_info');
                const topic = (call.args && call.args.topic) ? String(call.args.topic) : 'all';
                textResult = getAppInfo(topic, { state: petState });
              } catch (err) {
                textResult = `取得應用程式資訊失敗: ${err.message}`;
              }
              stepRecord.responses.push({
                name: call.name,
                result: textResult
              });
              broadcastLiveInspector('');
              const fnResp = {
                name: call.name,
                response: { result: textResult }
              };
              if (call.id) fnResp.id = call.id;
              functionResponses.push({ functionResponse: fnResp });
              continue;
            }

            if (call.name === 'propose_settings_change') {
              proposedSettingsThisTurn = true;
            }
            if (call.name === 'apply_settings_change' && proposedSettingsThisTurn) {
              const blockMsg = '❌ 安全攔截：禁止在同一輪對話中未經主人回覆同意就直接套用設定！請先將 propose_settings_change 的變更清單呈現給主人並詢問是否同意，等主人下一輪同意後再呼叫 apply_settings_change。';
              stepRecord.responses.push({ name: call.name, result: blockMsg });
              broadcastLiveInspector('');
              const fnResp = { name: call.name, response: { result: blockMsg } };
              if (call.id) fnResp.id = call.id;
              functionResponses.push({ functionResponse: fnResp });
              continue;
            }

            try {
              if (!activeMcpClient) {
                throw new Error("MCP Client 尚未連線或未初始化完成");
              }
              const result = await activeMcpClient.callTool({ name: call.name, arguments: call.args });
              const textResult = result.content ? result.content.map(c => c.text).join('\n') : "成功";
              
              stepRecord.responses.push({
                name: call.name,
                result: textResult
              });
              broadcastLiveInspector('');

              const fnResp = {
                name: call.name,
                response: { result: textResult }
              };
              if (call.id) fnResp.id = call.id;

              functionResponses.push({ functionResponse: fnResp });

              // 擷取設定提案結構，讓對話氣泡與檢閱板呈現「允許 / 拒絕 / 其他」代理核准卡
              if (call.name === 'propose_settings_change') {
                const parsedProposal = parseProposalPreview(textResult);
                if (parsedProposal) {
                  latestProposalForTurn = parsedProposal;
                  pendingApprovalsById.set(parsedProposal.proposalId, parsedProposal);
                }
              }

              // 即時反映本地狀態更新
              if (call.name === 'add_todo' || call.name === 'update_todo' || call.name === 'delete_todo' || call.name === 'change_outfit' || call.name === 'apply_settings_change' || call.name === 'log_water_intake') {
                loadPetState();
                if (call.name === 'change_outfit') {
                  if (typeof applyOutfitPos === 'function') {
                    applyOutfitPos();
                  }
                  ipcRenderer.send('update-outfit', petState.outfits || []);
                }
                if (call.name === 'apply_settings_change' && textResult.startsWith('✅')) {
                  ipcRenderer.send('settings-changed', petState.settings || {});
                }
                ipcRenderer.send('pet-state-changed');
              }
              if (call.name === 'add_alarm' || call.name === 'update_alarm' || call.name === 'delete_alarm') {
                ipcRenderer.send('alarms-changed');
              }
              if (call.name === 'control_timer') {
                const tw = typeof getTimerWidget === 'function' ? getTimerWidget() : null;
                const tAction = call.args && call.args.action;
                if (tw) {
                  if (tAction === 'start_pomodoro' && typeof tw.startPomodoro === 'function') {
                    tw.startPomodoro(Math.max(1, Math.min(180, Math.round(Number(call.args.minutes) || 25))));
                  } else if (tAction === 'start_stopwatch' && typeof tw.startStopwatch === 'function') {
                    tw.startStopwatch();
                  } else if ((tAction === 'pause' || tAction === 'resume') && typeof tw.togglePause === 'function') {
                    const snap = typeof tw.getSnapshot === 'function' ? tw.getSnapshot() : null;
                    if (!snap || (tAction === 'pause' && snap.running) || (tAction === 'resume' && !snap.running)) {
                      tw.togglePause();
                    }
                  } else if (tAction === 'reset' && typeof tw.reset === 'function') {
                    tw.reset();
                  } else if (tAction === 'stop' && typeof tw.stop === 'function') {
                    tw.stop();
                  }
                }
              }
              if (call.name === 'set_companion_mode') {
                const cm = typeof getCompanionMode === 'function' ? getCompanionMode() : null;
                if (cm && typeof cm.setMode === 'function' && call.args && call.args.mode) {
                  cm.setMode(call.args.mode, {
                    durationMins: call.args.durationMins ? Number(call.args.durationMins) : undefined,
                    silent: true
                  });
                }
              }
              if (call.name === 'interact_pet' && typeof onPetInteract === 'function' && call.args && call.args.action) {
                onPetInteract(call.args.action);
              }
            } catch (e) {
              console.error(`[Agent Step ${stepCount}] Tool execution error:`, e);
              stepRecord.responses.push({
                name: call.name,
                error: e.message
              });
              broadcastLiveInspector('');
              const errResp = {
                name: call.name,
                response: { error: e.message }
              };
              if (call.id) errResp.id = call.id;
              functionResponses.push({ functionResponse: errResp });
            }
          }

          sessionContext.push({ role: 'user', parts: functionResponses });

          // 如果達到最大步數，進行強制總結
          if (stepCount >= maxAgentSteps) {
            console.warn(`[Agent] Reached maxAgentSteps (${maxAgentSteps}), summarizing...`);
            chatContent.innerHTML = `${namePrefix}正在彙整最後結果... (•ө•)੭`;
            const summaryConfig = {
              systemInstruction: sysInstruction + "\n【重要指令】已完成所有可用步驟，請根據先前的執行結果做最後的完整結論與回覆，不要再調用任何工具。"
            };
            if (activeProvider === 'gemini') {
              summaryConfig.thinkingConfig = {
                thinkingLevel: thinkingLevel,
                includeThoughts: true
              };
            }
            const summaryResponse = await callAIWithThinkingFallback({
              model: activeModel,
              contents: sessionContext,
              config: summaryConfig
            });
            if (summaryResponse.candidates && summaryResponse.candidates[0]?.content?.parts) {
              const cleanParts = summaryResponse.candidates[0].content.parts.filter(p => !p.thought);
              if (cleanParts.length > 0) {
                sessionContext.push({ role: 'model', parts: cleanParts });
              }
            }
            if (summaryResponse.usageMetadata) {
              recordUsage({
                model: activeModel,
                promptTokens: summaryResponse.usageMetadata.promptTokenCount || 0,
                candidateTokens: summaryResponse.usageMetadata.candidatesTokenCount || 0,
                totalTokens: summaryResponse.usageMetadata.totalTokenCount || 0
              });
            } else {
              recordUsage({ model: activeModel });
            }
            finalResponseText = summaryResponse.text || "";
            currentTrajectory.finalResponse = finalResponseText;
            currentTrajectory.status = 'completed';
            currentTrajectory.endTime = Date.now();
            currentTrajectory.durationMs = currentTrajectory.endTime - currentTrajectory.startTime;
            currentTrajectory.finalStepCount = stepCount;
            currentTrajectory.isSummarized = true;
            lastReasoningTrajectory = currentTrajectory;
            lastRealReplyRaw = finalResponseText;
            broadcastLiveInspector(finalResponseText);
            break;
          }
        }

        if (myRequestSeq !== activeRequestSeq) return;
        if (finalResponseText && smoothStream.getShownText().length < finalResponseText.length) {
          await smoothStream.finish(finalResponseText, 450);
          if (myRequestSeq !== activeRequestSeq) return;
        }
        smoothStream.cancel();
        activeSmoothStream = null;
        activeStreamAbortController = null;
        activeRequestKind = 'none';
        // 確保不超過 MAX_HISTORY_MESSAGES 並維持 context 合法性
        trimSessionContext(sessionContext, MAX_HISTORY_MESSAGES);
  
        // 格式化 Markdown 排版（支援加粗、代碼塊、清單、段落分行），若有待核准設定提案則附上互動核准卡
        lastRealReplyRaw = finalResponseText || "";
        const approvalCardHtml = latestProposalForTurn ? renderApprovalCardHtml(latestProposalForTurn) : '';
        const formattedHtml = renderMarkdown(lastRealReplyRaw) + approvalCardHtml;
        lastRealReply = formattedHtml;
        const prevChatScrollTop = chatContent.scrollTop;
        chatContent.innerHTML = formattedHtml;
        chatContent.scrollTop = prevChatScrollTop;
        
        // 儲存奇異鳥回答
        const activeModelForLog = petState.settings?.aiModel || 'gemini-3.5-flash-lite';
        pushSessionTurn({
          role: 'kiwi',
          text: finalResponseText || '',
          timestamp: Date.now(),
          category: 'ai',
          model: activeModelForLog,
          pendingApproval: latestProposalForTurn || null,
          reasoningTrajectory: currentTrajectory ? JSON.parse(JSON.stringify(currentTrajectory)) : null
        });
        saveChatHistory('kiwi', finalResponseText || '', {
          sessionId: turnSessionId,
          category: 'ai',
          model: activeModelForLog
        });
        broadcastLiveInspector(finalResponseText || '');
        
        // 重新啟用輸入框（若由檢閱板發送則不搶焦點彈出泡泡輸入框）
        if (!fromInspector) {
          chatInput.style.display = 'block';
          if(typeof chatEscHint !== 'undefined') chatEscHint.style.display = 'block';
          syncChatModeBar();
          chatInput.disabled = false;
          chatInput.placeholder = '對話... (Shift+Enter 換行)';
          chatInput.focus();
        } else {
          chatInput.disabled = false;
          chatInput.placeholder = '對話... (Shift+Enter 換行)';
        }
        isAIThinking = false;
        if (typeof onThinkingChange === 'function') onThinkingChange(false);
        if (typeof onSpeakBurst === 'function') onSpeakBurst(1800);
        bubbleKind = 'chat';
        if (latestProposalForTurn) {
          // 等待主人點擊允許／拒絕／其他時，暫停自動隱藏氣泡
          cancelChatAutoHide();
        } else {
          scheduleChatAutoHide();
        }
        
        // 收到回答後開心地跳躍
        kiwi.classList.add('jumping');
        setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
      } catch (err) {
        if (myRequestSeq !== activeRequestSeq) return;
        if (activeSmoothStream) {
          activeSmoothStream.cancel();
          activeSmoothStream = null;
        }
        activeStreamAbortController = null;
        activeRequestKind = 'none';
        isAIThinking = false;
        if (typeof onThinkingChange === 'function') onThinkingChange(false);
        // 如果 API 呼叫失敗，安全回滾未完成的對話狀態，避免留存不完整的 user / function 訊息
        while (sessionContext.length > contextLengthBeforeTurn) {
          sessionContext.pop();
        }

        console.error(err);
        try { require('fs').writeFileSync('chat_error.log', err.stack || err.message || JSON.stringify(err)); } catch(e){}
        // 判斷是否為額度用盡的錯誤 (429 / RESOURCE_EXHAUSTED) 或 伺服器忙碌 (503)
        let friendlyErrorText = '咕啾？我的小腦袋打結了，網路連線好像怪怪的 😵‍💫';
        if (err.status === 429 || err.status === 'RESOURCE_EXHAUSTED' || (err.message && (err.message.includes('429') || err.message.includes('quota')))) {
          const quotaSummary = getUsageSummary(petState.settings?.aiModel);
          const r = quotaSummary.resetInfo;
          if (quotaSummary.isRateLimitClose || (err.message && err.message.includes('minute'))) {
            friendlyErrorText = '咕啾！主人您問得太快啦 (•ө•) 每分鐘有 15 次頻率限制，請稍候 30 秒再跟我聊喔！';
          } else {
            friendlyErrorText = `嗚嗚，今天的免費額度好像用完了 😭 預計將於今日 ${r.resetTimeStr}（倒數約 ${r.remainingHours} 小時 ${r.remainingMinutes} 分）自動重設！也可以至設定中心更換 API Key 喔！`;
          }
        } else if (err.status === 503 || err.status === 'UNAVAILABLE' || (err.message && err.message.includes('503'))) {
          friendlyErrorText = 'Google 伺服器現在大塞車，請等一下再跟我說話喔！ 😵‍💫';
        } else if (attachedImages.length > 0 && err.message && /image|vision|multimodal|inline_data|media/i.test(err.message)) {
          friendlyErrorText = '目前一般模式選擇的模型不支援圖片輸入，建議改用支援視覺的模型（如 Gemini）或切換到深度思考再試試喔！';
        }

        const activeModelForErr = petState.settings?.aiModel || 'gemini-3.5-flash-lite';
        lastRealReplyRaw = friendlyErrorText;
        lastRealReply = `${namePrefix}${escapeHtml(friendlyErrorText)}`;
        chatContent.innerHTML = lastRealReply;

        if (currentTrajectory) {
          currentTrajectory.status = 'error';
          currentTrajectory.error = err.message || '發生錯誤';
          currentTrajectory.endTime = Date.now();
          currentTrajectory.durationMs = currentTrajectory.endTime - currentTrajectory.startTime;
          lastReasoningTrajectory = currentTrajectory;
        }
        pushSessionTurn({
          role: 'kiwi',
          text: friendlyErrorText,
          timestamp: Date.now(),
          category: 'ai',
          model: activeModelForErr,
          reasoningTrajectory: currentTrajectory ? JSON.parse(JSON.stringify(currentTrajectory)) : null
        });
        saveChatHistory('kiwi', friendlyErrorText, {
          sessionId: turnSessionId,
          category: 'ai',
          model: activeModelForErr
        });
        broadcastLiveInspector(friendlyErrorText);

        if (!fromInspector) {
          chatInput.style.display = 'block';
          if(typeof chatEscHint !== 'undefined') chatEscHint.style.display = 'block';
          syncChatModeBar();
          restoreDraftOnFailure();
          chatInput.disabled = false;
          chatInput.placeholder = '對話... (Shift+Enter 換行)';
          chatInput.focus();
        } else {
          chatInput.disabled = false;
          chatInput.placeholder = '對話... (Shift+Enter 換行)';
        }
        bubbleKind = 'chat';
        scheduleChatAutoHide();
      }
    }

  function syncInspectorStateSnapshot(content = '') {
    if (!ipcRenderer || typeof ipcRenderer.send !== 'function') return;
    try {
      ipcRenderer.send('update-inspector-live', {
        title: 'Wiki Wiki 對話展開檢閱',
        content: content || lastRealReplyRaw || '',
        sessionId: currentSessionId,
        conversationTurns: currentSessionTurns.slice(),
        reasoningTrajectory: lastReasoningTrajectory,
        timestamp: Date.now()
      });
    } catch (_) {}
  }

  function refreshApprovalCardInChatBubble(proposal) {
    if (!chatContent || !proposal || !proposal.proposalId) return;
    const existingCard = chatContent.querySelector(`.agent-approval-card[data-proposal-id="${proposal.proposalId}"]`);
    if (existingCard) {
      const tempWrap = document.createElement('div');
      tempWrap.innerHTML = renderApprovalCardHtml(proposal).trim();
      const nextCard = tempWrap.firstElementChild;
      if (nextCard) {
        existingCard.replaceWith(nextCard);
        lastRealReply = chatContent.innerHTML;
      }
    }
  }

  async function handleApprovalAction({ proposalId, action, customText = '' } = {}) {
    if (!proposalId) return;
    const proposal = pendingApprovalsById.get(proposalId);
    if (!proposal || proposal.status !== 'pending') return;

    const turnSessionId = ensureActiveSessionId();
    const activeModelForLog = petState.settings?.aiModel || 'gemini-3.5-flash-lite';

    if (action === 'approve') {
      proposal.status = 'applying';
      refreshApprovalCardInChatBubble(proposal);
      syncInspectorStateSnapshot();

      try {
        const activeMcpClient = resolveMcpClient();
        if (!activeMcpClient) {
          throw new Error('MCP Client 尚未連線完成');
        }
        const result = await activeMcpClient.callTool({
          name: 'apply_settings_change',
          arguments: { proposalId, userConfirmed: true }
        });
        const textResult = result && result.content
          ? result.content.map((c) => c.text).join('\n')
          : '✅ 已套用設定變更';

        if (textResult.startsWith('✅')) {
          proposal.status = 'approved';
          loadPetState();
          if (ipcRenderer && typeof ipcRenderer.send === 'function') {
            ipcRenderer.send('settings-changed', petState.settings || {});
            ipcRenderer.send('pet-state-changed');
          }
          const summaryMsg = textResult;
          sessionContext.push({ role: 'user', parts: [{ text: `我已點擊「允許」套用設定變更（${proposalId}）。` }] });
          sessionContext.push({ role: 'model', parts: [{ text: summaryMsg }] });
          trimSessionContext(sessionContext, MAX_HISTORY_MESSAGES);
          pushSessionTurn({
            role: 'kiwi',
            text: summaryMsg,
            timestamp: Date.now(),
            category: 'ai',
            model: activeModelForLog
          });
          saveChatHistory('kiwi', summaryMsg, {
            sessionId: turnSessionId,
            category: 'ai',
            model: activeModelForLog
          });
          refreshApprovalCardInChatBubble(proposal);
          lastRealReplyRaw = summaryMsg;
          syncInspectorStateSnapshot(summaryMsg);
          if (kiwi) {
            kiwi.classList.add('jumping');
            setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
          }
          scheduleChatAutoHide();
        } else {
          proposal.status = 'error';
          proposal.errorMessage = textResult;
          refreshApprovalCardInChatBubble(proposal);
          syncInspectorStateSnapshot();
        }
      } catch (err) {
        proposal.status = 'error';
        proposal.errorMessage = err.message || '套用失敗';
        refreshApprovalCardInChatBubble(proposal);
        syncInspectorStateSnapshot();
      }
      return;
    }

    if (action === 'reject') {
      proposal.status = 'rejected';
      const cancelMsg = '好的，已取消這項設定變更，不會更動任何設定喔！👌';
      sessionContext.push({ role: 'user', parts: [{ text: `我已點擊「拒絕」，取消設定變更（${proposalId}）。` }] });
      sessionContext.push({ role: 'model', parts: [{ text: cancelMsg }] });
      trimSessionContext(sessionContext, MAX_HISTORY_MESSAGES);
      pushSessionTurn({
        role: 'kiwi',
        text: cancelMsg,
        timestamp: Date.now(),
        category: 'ai',
        model: activeModelForLog
      });
      saveChatHistory('kiwi', cancelMsg, {
        sessionId: turnSessionId,
        category: 'ai',
        model: activeModelForLog
      });
      refreshApprovalCardInChatBubble(proposal);
      lastRealReplyRaw = cancelMsg;
      syncInspectorStateSnapshot(cancelMsg);
      scheduleChatAutoHide();
      return;
    }

    if (action === 'other') {
      const trimmed = String(customText || '').trim();
      if (!trimmed) return;
      proposal.status = 'custom';
      proposal.customText = trimmed;
      refreshApprovalCardInChatBubble(proposal);
      syncInspectorStateSnapshot();
      await sendMessage(trimmed);
    }
  }

  // 桌面對話氣泡內的代理核准卡片互動委派
  if (chatContent) {
    function submitBubbleApprovalOther(proposalId) {
      const input = chatContent.querySelector(`.agent-approval-other-input[data-other-input="${proposalId}"]`);
      if (!input) return;
      const customText = input.value.trim();
      if (!customText) {
        input.focus();
        return;
      }
      handleApprovalAction({ proposalId, action: 'other', customText });
    }

    chatContent.addEventListener('click', (e) => {
      const approvalBtn = e.target.closest('[data-approval-action]');
      if (!approvalBtn) return;
      e.stopPropagation();
      const action = approvalBtn.getAttribute('data-approval-action');
      const proposalId = approvalBtn.getAttribute('data-proposal-id');
      if (!proposalId) return;
      if (action === 'toggle-other') {
        const box = chatContent.querySelector(`.agent-approval-other-box[data-other-box="${proposalId}"]`);
        if (box) {
          const isHidden = box.style.display === 'none';
          box.style.display = isHidden ? 'flex' : 'none';
          if (isHidden) {
            const input = box.querySelector('.agent-approval-other-input');
            if (input) input.focus();
          }
        }
        return;
      }
      if (action === 'submit-other') {
        submitBubbleApprovalOther(proposalId);
        return;
      }
      if (action === 'approve' || action === 'reject') {
        handleApprovalAction({ proposalId, action });
      }
    });

    chatContent.addEventListener('keydown', (e) => {
      const input = e.target.closest('.agent-approval-other-input');
      if (!input || e.isComposing) return;
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        const proposalId = input.getAttribute('data-other-input');
        if (proposalId) submitBubbleApprovalOther(proposalId);
      }
    });
  }

  function cancelCurrentGeneration() {
    if (!isAIThinking) return;
    if (activeRequestKind === 'pro') {
      if (ipcRenderer && typeof ipcRenderer.send === 'function') {
        ipcRenderer.send('cli-agent-cancel');
      }
      return;
    }
    // 一般模式即時中斷：中止串流連線、遞增請求序號忽略進行中回應，回滾未完成上下文並同步泡泡與檢閱板
    if (activeSmoothStream) {
      activeSmoothStream.cancel();
      activeSmoothStream = null;
    }
    if (activeStreamAbortController) {
      try { activeStreamAbortController.abort(); } catch (_) {}
      activeStreamAbortController = null;
    }
    activeRequestSeq += 1;
    activeRequestKind = 'none';
    isAIThinking = false;
    if (typeof onThinkingChange === 'function') onThinkingChange(false);
    while (sessionContext.length > activeRollbackContextLen) {
      sessionContext.pop();
    }
    const cancelText = '已停止本次回應。(•ө•)';
    lastRealReplyRaw = cancelText;
    lastRealReply = `${namePrefix}${escapeHtml(cancelText)}`;
    chatContent.innerHTML = lastRealReply;
    if (lastReasoningTrajectory && lastReasoningTrajectory.status === 'running') {
      lastReasoningTrajectory = {
        ...lastReasoningTrajectory,
        status: 'error',
        error: '使用者手動中斷',
        endTime: Date.now()
      };
    }
    pushSessionTurn({
      role: 'kiwi',
      text: cancelText,
      timestamp: Date.now(),
      category: 'ai',
      model: petState.settings?.aiModel || 'gemini-3.5-flash-lite',
      reasoningTrajectory: lastReasoningTrajectory ? JSON.parse(JSON.stringify(lastReasoningTrajectory)) : null
    });
    saveChatHistory('kiwi', cancelText, {
      sessionId: activeTurnSessionId || currentSessionId,
      category: 'ai',
      model: petState.settings?.aiModel || 'gemini-3.5-flash-lite'
    });
    if (!activeRequestFromInspector) {
      chatInput.style.display = 'block';
      if (typeof chatEscHint !== 'undefined' && chatEscHint) chatEscHint.style.display = 'block';
      syncChatModeBar();
      chatInput.disabled = false;
      chatInput.placeholder = '對話... (Shift+Enter 換行)';
      chatInput.focus();
    } else {
      chatInput.disabled = false;
      chatInput.placeholder = '對話... (Shift+Enter 換行)';
    }
    bubbleKind = 'chat';
    scheduleChatAutoHide();
    pushModeStateToInspector();
  }

  function revertToTurn(turnIndex) {
    if (isAIThinking || isAlarmActive) return;
    const idx = parseInt(turnIndex, 10);
    if (!Number.isFinite(idx) || idx < 0 || idx >= currentSessionTurns.length) return;

    // 找出該輪對應的 user 提問起點（點在 AI 回覆上也一併撤回該問答）
    let targetUserIdx = idx;
    while (targetUserIdx > 0 && currentSessionTurns[targetUserIdx].role !== 'user') {
      targetUserIdx -= 1;
    }
    const revertedTurn = currentSessionTurns[targetUserIdx];
    const revertedText = revertedTurn && revertedTurn.role === 'user' ? String(revertedTurn.text || '') : '';

    currentSessionTurns = currentSessionTurns.slice(0, targetUserIdx);
    if (typeof trimSessionHistory === 'function' && currentSessionId) {
      trimSessionHistory(currentSessionId, currentSessionTurns.length);
    }
    sessionContext = [];
    currentSessionTurns.forEach((t) => {
      const clean = String(t.text || '').trim();
      if (!clean) return;
      sessionContext.push({
        role: t.role === 'user' ? 'user' : 'model',
        parts: [{ text: clean }]
      });
    });
    trimSessionContext(sessionContext, MAX_HISTORY_MESSAGES);

    const lastKiwi = [...currentSessionTurns].reverse().find((t) => t.role === 'kiwi');
    if (lastKiwi) {
      lastRealReplyRaw = lastKiwi.text || '';
      lastRealReply = renderMarkdown(lastRealReplyRaw);
      lastReasoningTrajectory = lastKiwi.reasoningTrajectory || null;
      if (chatBubble && chatBubble.style.display !== 'none') {
        chatContent.innerHTML = lastRealReply;
      }
    } else {
      lastRealReplyRaw = '';
      lastRealReply = '';
      lastReasoningTrajectory = null;
      if (chatBubble) chatBubble.style.display = 'none';
      if (chatContent) chatContent.innerHTML = '';
      bubbleKind = 'none';
    }
    syncChatModeBar();

    if (ipcRenderer && typeof ipcRenderer.send === 'function') {
      try {
        ipcRenderer.send('update-inspector-live', {
          title: 'Wiki Wiki 對話展開檢閱',
          content: lastRealReplyRaw || '',
          sessionId: currentSessionId,
          conversationTurns: currentSessionTurns.slice(),
          reasoningTrajectory: lastReasoningTrajectory,
          chatModeState: getChatModeState(),
          prefillInput: revertedText,
          timestamp: Date.now()
        });
      } catch (_) {}
    }
  }

  // 監聽來自檢閱板的代理核准卡片操作
  if (ipcRenderer && typeof ipcRenderer.on === 'function') {
    ipcRenderer.on('agent-approval-action', (_event, payload) => {
      handleApprovalAction(payload || {});
    });

    ipcRenderer.on('inspector-send-message', (_event, payload) => {
      const msg = payload && typeof payload.text === 'string' ? payload.text.trim() : '';
      const images = Array.isArray(payload && payload.images)
        ? payload.images.filter((s) => typeof s === 'string' && s.startsWith('data:image/')).slice(0, 3)
        : [];
      if ((!msg && images.length === 0) || isAIThinking || isAlarmActive) return;
      hideMonologueIfPresent();
      if (bubbleTimeout) {
        clearTimeout(bubbleTimeout);
        bubbleTimeout = null;
      }
      sendMessage(msg || '請幫我看看這張截圖並說明重點！', { fromInspector: true, attachedImages: images });
    });

    const syncInspectorWindow = (content = '') => {
      if (!ipcRenderer || typeof ipcRenderer.send !== 'function') return;
      try {
        ipcRenderer.send('update-inspector-live', {
          title: 'Wiki Wiki 對話展開檢閱',
          content: content || lastRealReplyRaw || '',
          sessionId: currentSessionId,
          conversationTurns: currentSessionTurns.slice(),
          reasoningTrajectory: lastReasoningTrajectory,
          chatModeState: getChatModeState(),
          timestamp: Date.now()
        });
      } catch (_) {}
    };

    ipcRenderer.on('inspector-set-mode', (_event, payload) => {
      if (!payload || typeof payload !== 'object') return;
      applyChatModeSelection({
        useHighTier: typeof payload.useHighTierMode === 'boolean' ? payload.useHighTierMode : undefined,
        agentId: typeof payload.highTierAgent === 'string' ? payload.highTierAgent : undefined,
        workdir: typeof payload.workdir === 'string' ? payload.workdir : undefined
      });
    });

    ipcRenderer.on('inspector-new-topic', () => {
      if (isAIThinking || isAlarmActive) return;
      closeActiveConversation({ keepInputOpen: false });
    });

    ipcRenderer.on('inspector-cancel-generation', () => {
      cancelCurrentGeneration();
    });

    ipcRenderer.on('inspector-revert-turn', (_event, payload) => {
      revertToTurn(payload && payload.turnIndex);
    });

    ipcRenderer.on('history-resume-session', (_event, payload) => {
      if (isAIThinking || isAlarmActive) return;
      const messages = Array.isArray(payload && payload.messages) ? payload.messages : [];
      if (messages.length === 0) return;
      resetActiveSession();
      currentSessionId = (payload && typeof payload.sessionId === 'string' && payload.sessionId.trim())
        ? payload.sessionId.trim()
        : createSessionId('ctx');
      const recent = messages.slice(-MAX_HISTORY_MESSAGES);
      recent.forEach((m) => {
        const cleanText = String(m.text || '').replace(/^\[高階模型:[^\]]+\]\s*/i, '').trim();
        if (!cleanText) return;
        const isUser = m.role === 'user';
        sessionContext.push({
          role: isUser ? 'user' : 'model',
          parts: [{ text: cleanText }]
        });
        pushSessionTurn({
          role: isUser ? 'user' : 'kiwi',
          text: cleanText,
          timestamp: m.timestamp ? Date.parse(m.timestamp) || Date.now() : Date.now(),
          category: m.category || 'ai',
          model: m.model || '',
          agentName: m.agentName || '',
          images: Array.isArray(m.images) ? m.images : []
        });
      });
      trimSessionContext(sessionContext);
      lastInteractionTime = Date.now();
      bubbleKind = 'chat';

      const lastTurn = currentSessionTurns[currentSessionTurns.length - 1];
      const previewText = lastTurn ? lastTurn.text : '';
      lastRealReplyRaw = previewText;
      lastRealReply = `<div style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#0284c7;margin-bottom:4px;font-weight:600;">${getUiIconSvg('history', { size: 12 })}<span>已載入歷史上下文（${currentSessionTurns.length} 則），可直接繼續追問</span></div>`
        + renderMarkdown(previewText);
      chatContent.innerHTML = lastRealReply;
      chatBubble.style.display = 'block';
      chatInput.style.display = 'block';
      if (typeof chatEscHint !== 'undefined' && chatEscHint) {
        chatEscHint.style.display = 'block';
      }
      syncChatModeBar();
      chatInput.disabled = false;
      chatInput.placeholder = '已載入歷史上下文，繼續聊聊... (Shift+Enter 換行)';
      chatInput.focus();
      scheduleChatAutoHide();
      syncInspectorWindow(previewText);
    });
  }

  function openChat() {
    // 鬧鐘響起期間，點擊奇異鳥不應該隱藏鬧鐘，而是跳躍提醒使用者注意鬧鐘
    if (isAlarmActive) {
      if (kiwi) {
        kiwi.classList.add('jumping');
        setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
      }
      return;
    }

    // AI / 深度思考執行中：保留思考進度泡泡（若被隱藏則重新顯示），絕不顯示過期通知
    if (isAIThinking) {
      bubbleKind = 'chat';
      if (chatContent && !chatContent.innerHTML.trim() && lastThinkingHtml) {
        chatContent.innerHTML = lastThinkingHtml;
      }
      chatBubble.style.display = 'block';
      return;
    }

    hideMonologueIfPresent();
    if (bubbleTimeout) {
      clearTimeout(bubbleTimeout);
      bubbleTimeout = null;
    }
    bubbleKind = 'chat';

    const now = Date.now();
    let hasMemory = false;
    
    // Check if memory has expired
    const timeoutMins = petState.settings.contextTimeout !== undefined ? petState.settings.contextTimeout : 5;
    if (timeoutMins > 0 && now - lastInteractionTime > timeoutMins * 60 * 1000) {
      resetActiveSession();
    } else if (sessionContext.length > 0) {
      hasMemory = true;
    }
    
    // If there is memory, show the bubble with the last response
    if (hasMemory && lastRealReply) {
      chatContent.innerHTML = lastRealReply;
      chatBubble.style.display = 'block';
    } else {
      chatBubble.style.display = 'none';
    }
    
    chatInput.style.display = 'block';
    if (typeof chatEscHint !== 'undefined' && chatEscHint) {
      chatEscHint.style.display = 'block';
    }
    syncChatModeBar();
    chatInput.disabled = false;
    chatInput.placeholder = '對話... (Shift+Enter 換行)';
    chatInput.focus();
    isInputFocused = true;
    isWindowFocused = true;
    if (typeof chatInput.setSelectionRange === 'function' && typeof chatInput.value === 'string') {
      const len = chatInput.value.length;
      chatInput.setSelectionRange(len, len);
    }
    scheduleChatAutoHide();
  }

  function openChatWithSeed(seedText) {
    if (isAlarmActive) return;
    if (isAIThinking) {
      chatBubble.style.display = 'block';
      return;
    }
    hideMonologueIfPresent();
    if (bubbleTimeout) {
      clearTimeout(bubbleTimeout);
      bubbleTimeout = null;
    }
    const cleanSeed = String(seedText || '').trim();
    pendingMonologueContext = cleanSeed;
    lastInteractionTime = Date.now();
    bubbleKind = 'chat';

    if (cleanSeed) {
      const rendered = `${namePrefix}${escapeHtml(cleanSeed)}`;
      lastRealReply = rendered;
      lastRealReplyRaw = cleanSeed;
      chatContent.innerHTML = rendered;
      chatBubble.style.display = 'block';
    } else {
      chatBubble.style.display = 'none';
    }

    chatInput.style.display = 'block';
    if (typeof chatEscHint !== 'undefined' && chatEscHint) {
      chatEscHint.style.display = 'block';
    }
    syncChatModeBar();
    chatInput.disabled = false;
    chatInput.placeholder = '接續聊聊... (Shift+Enter 換行)';
    chatInput.focus();
    scheduleChatAutoHide();
  }
  
  return {
    showTempBubble,
    showAlarmBubble,
    updateAlarmDialogue,
    openChat,
    openChatWithSeed,
    sendMessage,
    refreshAutoHideTimer,
    refreshChatModeBar: syncChatModeBar,
    getIsAlarmActive: () => isAlarmActive,
    dismissAlarm
  };
}
module.exports = { init, getThinkingStepLimit };
