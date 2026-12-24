require('../../utils/logger');
window.onerror = function (message, source, lineno, colno, error) {
  console.error('[Renderer Global Error]:', message, 'at', lineno + ':' + colno, error);
};
window.addEventListener('unhandledrejection', function (event) {
  console.error('[Renderer UnhandledRejection]:', event.reason);
});
const kiwi = document.getElementById('kiwi-sprite-wrapper');
const chatBubble = document.getElementById('chat-bubble');
const chatContent = document.getElementById('chat-content');
const chatClose = document.getElementById('chat-close');
const chatClear = document.getElementById('chat-clear');
const chatInput = document.getElementById('chat-input');
const chatEscHint = document.getElementById('chat-esc-hint');
const clipboardBadge = document.getElementById('clipboard-badge');
const clipboardBadgeIcon = document.getElementById('clipboard-badge-icon');
const clipboardBadgeText = document.getElementById('clipboard-badge-text');
const clipboardBadgeClose = document.getElementById('clipboard-badge-close');
const monologueBubble = document.getElementById('monologue-bubble');
const monologueText = document.getElementById('monologue-text');
const monologueClose = document.getElementById('monologue-close');
const customMenu = document.getElementById('custom-menu');
const menuSleep = document.getElementById('menu-sleep');
const menuClose = document.getElementById('menu-close');
const menuHistory = document.getElementById('menu-history');
const menuAlarm = document.getElementById('menu-alarm');
const menuTodo = document.getElementById('menu-todo');
const menuFeed = document.getElementById('menu-feed');
const menuPet = document.getElementById('menu-pet');
const menuLaser = document.getElementById('menu-laser');
const menuOutfit = document.getElementById('menu-outfit');
const menuSettings = document.getElementById('menu-settings');
const laserDot = document.getElementById('laser-dot');

const kiwiBed = document.getElementById('kiwi-bed');


const path = require('path');
const { petStatePath: statePath, historyPath, alarmsPath } = require('../../utils/paths');
const physics = require('./physics');
const state = require('./state');
const laser = require('./modules/laser');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const { ipcRenderer } = require('electron');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const { AIProviderFactory } = require('../../services/ai_provider');
const { resolveChatSize, MIN_CHAT_WIDTH, MAX_CHAT_WIDTH, MIN_CHAT_HEIGHT, MAX_CHAT_HEIGHT } = require('../../utils/chat_sizing');
const cryptoUtils = require('../../utils/crypto_utils');
const { getDialogue } = require('../../utils/dialogues');
const { spawn } = require('child_process');
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

function getCurrentDisplaySize() {
  try {
    const info = ipcRenderer.sendSync('get-display-info');
    if (info && info.width > 0 && info.height > 0) {
      return { width: info.width, height: info.height };
    }
  } catch (_) {}
  return {
    width: window.screen?.availWidth || window.screen?.width || 1920,
    height: window.screen?.availHeight || window.screen?.height || 1080
  };
}

let lastAppliedChatWidth = 0;
let lastAppliedChatHeight = 0;

function applyChatSize(settings) {
  const root = document.documentElement;
  const display = getCurrentDisplaySize();
  const resolved = resolveChatSize(settings || {}, display.width, display.height);
  root.style.setProperty('--chat-width', `${resolved.chatWidth}px`);
  root.style.setProperty('--chat-height', `${resolved.chatHeight}px`);

  if (resolved.chatWidth !== lastAppliedChatWidth || resolved.chatHeight !== lastAppliedChatHeight) {
    lastAppliedChatWidth = resolved.chatWidth;
    lastAppliedChatHeight = resolved.chatHeight;
    ipcRenderer.send('resize-main-window', {
      chatWidth: resolved.chatWidth,
      chatHeight: resolved.chatHeight
    });
  }
  return resolved;
}

let statusHudRef = null;
let spriteAnimatorRef = null;

// 載入設定檔套用 CSS 變數
function applySettings(settings) {
  if (!settings) return;
  const root = document.documentElement;
  if (settings.animSpeed !== undefined) root.style.setProperty('--anim-speed', settings.animSpeed);
  if (settings.petScale !== undefined) root.style.setProperty('--pet-scale', `${settings.petScale}px`);
  applyChatSize(settings);
  if (statusHudRef) statusHudRef.update();
  if (spriteAnimatorRef) spriteAnimatorRef.tick(true);
}

// 初始化 MCP Client
let mcpClient = null;
let mcpToolsList = [];
let geminiTools = [];

async function initMCP() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(__dirname, '../../mcp/mcp-server.js')],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  });

  mcpClient = new Client({ name: "wiki-wiki-client", version: "1.0.0" }, { capabilities: {} });
  await mcpClient.connect(transport);

  const toolsRes = await mcpClient.listTools();
  mcpToolsList = toolsRes.tools;

  if (mcpToolsList.length > 0) {
    geminiTools = [{
      functionDeclarations: mcpToolsList.map(t => ({
        name: t.name,
        description: t.description,
        parameters: t.inputSchema
      }))
    }];
  }
  console.log("MCP Client initialized, tools:", mcpToolsList.map(t => t.name));
}

// MCP 在背景初始化，不阻塞主要 UI
initMCP().catch(console.error);

const stateManager = require('./state.js');
let petState = stateManager.petState;

// 啟動時載入狀態
stateManager.loadPetState();

// 為了相容原本直接呼叫這幾個函式的地方，建立 alias
const loadPetState = () => {
  stateManager.loadPetState();
  if (statusHudRef) statusHudRef.update();
};
const savePetState = () => {
  stateManager.savePetState();
  if (statusHudRef) statusHudRef.update();
};
const saveChatHistory = (role, message) => stateManager.saveChatHistory(role, message);
const clearChatHistory = () => stateManager.clearChatHistory();
applySettings(petState.settings);
// 初始化待辦事項 UI
// (已經移至獨立視窗)
const outfitContainer = document.getElementById('outfit-container');
const outfitBackContainer = document.getElementById('outfit-back-container');
// 初始化裝扮

// 番茄鐘狀態
let pomodoroTimer = null;
let isWorking = false;

// 初始化 AI 客戶端（支援多供應商）
let ai = null;

function initAI() {
  const s = petState.settings || {};
  const providerId = (s.aiProvider || 'gemini').toLowerCase();
  const preset = AIProviderFactory.getPreset(providerId);
  const providerCfg = (s.providerConfigs && s.providerConfigs[providerId]) || {};
  const apiKey = s.apiKey || providerCfg.apiKey || (providerId === 'gemini' ? process.env.GEMINI_API_KEY : '') || '';
  const baseUrl = s.aiBaseUrl || providerCfg.baseUrl || preset.baseUrl || '';
  const modelName = s.aiModel || providerCfg.model || preset.defaultModel || 'gemini-3.5-flash-lite';

  const hasRequiredAuth = preset.requiresApiKey ? Boolean(apiKey) : Boolean(baseUrl || apiKey);
  if (hasRequiredAuth) {
    ai = AIProviderFactory.create(providerId, apiKey, modelName, { baseUrl });
  } else {
    ai = null;
  }
}
initAI();
const kiwiAccessory = document.getElementById('kiwi-accessory');

// 取得對話泡泡內部元素
// 右鍵點擊奇異鳥，顯示自訂右鍵選單
let isSettingsEditMode = false;
let isDraggingBed = false;
let bedDragStartX = 0;
let bedDragStartY = 0;
let bedStartMarginLeft = 0;
let bedStartMarginBottom = 0;


ipcRenderer.on('toggle-bed-edit', (event, isEditing) => {
  if (isEditing) {
    isSettingsEditMode = true;
    kiwi.classList.add('sleeping');
    document.getElementById('kiwi-img').src = '../../../assets/images/kiwi_sleep.png';
    kiwi.style.pointerEvents = 'none';
    kiwiBed.style.display = 'block';
    kiwiBed.style.pointerEvents = 'auto';
    kiwiBed.style.cursor = 'grab';
  } else {
    isSettingsEditMode = false;
    kiwiBed.style.pointerEvents = 'none';
    kiwiBed.style.cursor = 'default';
    kiwi.style.pointerEvents = 'auto';
    if (currentAction !== 'sleeping') {
      kiwiBed.style.display = 'none';
      kiwi.classList.remove('sleeping');
      document.getElementById('kiwi-img').src = '../../../assets/images/kiwi.png';
    }
  }
});

function refreshRuntimeFromSettings() {
  applySettings(petState.settings);
  initAI();
  if (typeof refreshChatAutoHide === 'function') refreshChatAutoHide();
  if (typeof refreshChatModeBar === 'function') refreshChatModeBar();
  if (typeof refreshMonologueSchedule === 'function') refreshMonologueSchedule();
  if (wandering && typeof wandering.refreshConfig === 'function') wandering.refreshConfig();
  if (typeof hourlyChimeModule !== 'undefined' && hourlyChimeModule && typeof hourlyChimeModule.refreshConfig === 'function') hourlyChimeModule.refreshConfig();
  if (typeof companionModeController !== 'undefined' && companionModeController && typeof companionModeController.refreshFromSettings === 'function') companionModeController.refreshFromSettings();
  if (typeof agentHubBadgeController !== 'undefined' && agentHubBadgeController && typeof agentHubBadgeController.refreshSettings === 'function') agentHubBadgeController.refreshSettings();
  if (spriteAnimatorRef) spriteAnimatorRef.tick(true);
}

ipcRenderer.on('settings-closed', () => {
  isSettingsEditMode = false;
  kiwiBed.style.pointerEvents = 'none';
  kiwiBed.style.cursor = 'default';
  kiwi.style.pointerEvents = 'auto';

  if (currentAction !== 'sleeping') {
    kiwiBed.style.display = 'none';
    kiwi.classList.remove('sleeping');
    document.getElementById('kiwi-img').src = '../../../assets/images/kiwi.png';
  }
  // 若設定視窗未儲存即關閉或異常關閉，立即還原暫存預覽（不寫入磁碟）
  if (stateManager.isPreviewingSettings) {
    stateManager.cancelPreviewSettings();
    refreshRuntimeFromSettings();
  }
});

let refreshChatAutoHide = null;
let refreshChatModeBar = null;
let refreshMonologueSchedule = null;

// 監聽設定正式套用（套用時才寫入）
ipcRenderer.on('update-settings', (event, newSettings) => {
  stateManager.commitSettings(newSettings || {});
  refreshRuntimeFromSettings();
  savePetState();
});

// 監聽設定暫存預覽（僅更新記憶體預覽層，絕不寫入硬碟）
ipcRenderer.on('preview-settings', (event, newSettings) => {
  stateManager.applyPreviewSettings(newSettings || {});
  refreshRuntimeFromSettings();
});

// 監聽取消暫存預覽（還原至已套用設定，不寫入硬碟）
ipcRenderer.on('preview-settings-cancel', () => {
  if (stateManager.isPreviewingSettings) {
    stateManager.cancelPreviewSettings();
    refreshRuntimeFromSettings();
  }
});


ipcRenderer.on('reload-data', () => {
  loadPetState();
  if (wandering && typeof wandering.refreshConfig === 'function') wandering.refreshConfig();
});

ipcRenderer.on('play-action', (event, action) => {
  if (action === 'jump' && kiwi) {
    kiwi.classList.add('jumping');
    setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
  }
});

ipcRenderer.on('todo-start-focus', (_event, payload = {}) => {
  const mins = Number(payload.durationMins) > 0 ? Math.round(Number(payload.durationMins)) : 25;
  const rawText = String(payload.text || '').trim();
  const shortText = rawText.length > 18 ? `${rawText.slice(0, 18)}…` : rawText;
  if (companionModeController && typeof companionModeController.setMode === 'function') {
    companionModeController.setMode('focus', { durationMins: mins, silent: true });
  }
  const msg = shortText
    ? `🎯 開始專注「${shortText}」（${mins} 分鐘）！我會安靜陪你加油，時間到再叫你喔～⏳`
    : `🎯 開始 ${mins} 分鐘專注模式！我會乖乖在旁邊陪你～⏳`;
  showTempBubble(msg, 5000);
});

ipcRenderer.on('todo-completed-reward', (_event, payload = {}) => {
  const rawText = String(payload.text || '').trim();
  const shortText = rawText.length > 18 ? `${rawText.slice(0, 18)}…` : rawText;
  const mpGain = statusHudModule.rollStatRecoveryAmount(3, 1);
  const prevMood = typeof petState.mood === 'number' ? petState.mood : 100;
  petState.mood = Math.min(100, prevMood + mpGain);
  savePetState();
  recordCompanionStat('todoDoneCount', 1);
  if (kiwi) {
    kiwi.classList.add('jumping');
    setTimeout(() => { kiwi.classList.remove('jumping'); }, 520);
  }
  const msg = shortText
    ? `🎉 完成「${shortText}」太棒了！心情 +${mpGain} 🥝✨`
    : `🎉 又完成一項待辦了！你好棒，心情 +${mpGain} 🥝✨`;
  showTempBubble(msg, 4200);
});




kiwiBed.addEventListener('mousedown', (e) => {
  if (!isSettingsEditMode) return;
  isDraggingBed = true;
  bedDragStartX = e.clientX;
  bedDragStartY = e.clientY;
  kiwiBed.style.cursor = 'grabbing';

  if (!petState.settings) petState.settings = {};
  bedStartMarginLeft = petState.settings.bedX ?? -4;
  bedStartMarginBottom = petState.settings.bedY ?? -15;

  e.preventDefault();
  e.stopPropagation();
});

window.addEventListener('mousemove', (e) => {
  // 加入翻轉參數來修正拖曳方向
  const flip = parseInt(document.getElementById('kiwi-wrapper').style.getPropertyValue('--flip')) || 1;

  if (isDraggingBed) {
    const flip = parseInt(document.getElementById('kiwi-wrapper').style.getPropertyValue('--flip')) || 1;
    const dx = (e.clientX - bedDragStartX) * flip;
    const dy = (e.clientY - bedDragStartY);
    const newBedX = bedStartMarginLeft + dx;
    const newBedY = bedStartMarginBottom - dy; // margin-bottom direction

    stateManager.applyPreviewSettings({ ...(petState.settings || {}), bedX: newBedX, bedY: newBedY });

    applySettings(petState.settings);
    ipcRenderer.send('settings-dragged', { bedX: newBedX, bedY: newBedY });
  }
});

window.addEventListener('mouseup', (e) => {
  if (isDraggingBed) {
    isDraggingBed = false;
    kiwiBed.style.cursor = 'grab';
    // 床位調整僅留在暫存預覽，等設定中心按「儲存設定」才正式寫入磁碟
  }
});

// Note: outfit wheel event is now bound directly to the active element in applyOutfitPos

kiwiBed.addEventListener('wheel', (e) => {
  if (!isSettingsEditMode) return;
  e.preventDefault();

  if (!petState.settings) petState.settings = {};
  let currentScale = petState.settings.bedScale ?? 170;

  if (e.deltaY < 0) {
    currentScale += 5;
  } else {
    currentScale -= 5;
  }
  if (currentScale < 50) currentScale = 50;
  if (currentScale > 300) currentScale = 300;

  petState.settings.bedScale = currentScale;
  applySettings(petState.settings);
  savePetState();

  ipcRenderer.send('settings-dragged', { bedScale: currentScale });
});

function getRealWindowPos() {
  try {
    const pos = ipcRenderer.sendSync('get-window-pos');
    if (pos && typeof pos.x === 'number' && !isNaN(pos.x) && typeof pos.y === 'number' && !isNaN(pos.y)) {
      return { x: Math.round(pos.x), y: Math.round(pos.y) };
    }
  } catch (e) { }
  const sx = Math.round(Number(window.screenX)) || 0;
  const sy = Math.round(Number(window.screenY)) || 0;
  return { x: sx, y: sy };
}

function getResolutionScale() {
  const width = window.screen.bounds ? window.screen.bounds.width : window.screen.width;
  return width / 1920;
}

const initialPos = getRealWindowPos();
let x = initialPos.x;
let y = initialPos.y;

let currentAction = 'idle'; // 'idle', 'moving', 'eating', 'sleeping'
let idleTime = 0; // 閒置計時器
let ignoreWakeup = false;

// 重置閒置狀態
function resetIdle() {
  idleTime = 0;
  if (ignoreWakeup || isSettingsEditMode) return;

  if (currentAction === 'sleeping' || kiwi.classList.contains('sleeping')) {
    kiwi.classList.remove('sleeping');
    currentAction = 'idle'; // 醒來後恢復閒置
    const zzz = document.getElementById('kiwi-zzz');
    if (zzz) zzz.style.display = 'none';
    document.getElementById('kiwi-img').src = '../../../assets/images/kiwi.png';
    document.getElementById('kiwi-bed').style.display = 'none';
    if (typeof outfitContainer !== 'undefined' && outfitContainer) outfitContainer.style.display = 'block';
    if (typeof outfitBackContainer !== 'undefined' && outfitBackContainer) outfitBackContainer.style.display = 'block';
  }
}
window.addEventListener('mousemove', resetIdle);
window.addEventListener('mousedown', resetIdle);
window.addEventListener('keydown', resetIdle);

const { defaultScheduler: petScheduler } = require('../../utils/scheduler');

// 閒置檢查計時器 (每秒執行)
petScheduler.register(
  'pet:idle-sleep-check',
  () => {
    idleTime++;
    // 如果 60 秒沒有互動，就進入一體化毛絨小窩睡覺
    if (idleTime > 60 && currentAction === 'idle' && !kiwi.classList.contains('sleeping') && !isWorking && !physics.getIsDragging()) {
      currentAction = 'sleeping'; // 進入睡覺狀態
      kiwi.classList.add('sleeping');
      const zzz = document.getElementById('kiwi-zzz');
      if (zzz) zzz.style.display = 'block';
      document.getElementById('kiwi-img').src = '../../../assets/images/kiwi_sleep.png';
      if (typeof outfitContainer !== 'undefined' && outfitContainer) outfitContainer.style.display = 'none';
      if (typeof outfitBackContainer !== 'undefined' && outfitBackContainer) outfitBackContainer.style.display = 'none';
      if (spriteAnimatorRef) spriteAnimatorRef.tick(true);
    }
  },
  { intervalMs: 1000, description: '閒置 60 秒自動入睡檢查' }
);



const wandering = require('./modules/wandering');
const outfit = require('./modules/outfit');

const outfitController = outfit.init({
  outfitContainer, outfitBackContainer, kiwi,
  petState, savePetState, loadPetState,
  ipcRenderer
});
const { applyOutfitPos } = outfitController;
wandering.init({
  laser, getCurrentAction: () => currentAction, setCurrentAction: (action) => currentAction = action,
  getPetState: () => petState,
  kiwi, getIsWorking: () => isWorking, chatBubble, chatInput, getRealWindowPos, getResolutionScale,
  ipcRenderer, setWindowPos: (newX, newY) => { x = newX; y = newY; }
});
// CPU 監控與狀態隨時間遞減
let lastCpu = os.cpus();
let latestCpuUsage = 0;
let lastStatDecayAt = Date.now();
const STAT_DECAY_INTERVAL_MS = 3 * 60 * 1000; // 每 3 分鐘才扣 1 點飢餓與心情（100→20 約 4 小時）

petScheduler.register(
  'pet:cpu-and-stat-decay',
  () => {
    const currentCpu = os.cpus();
  let idle = 0, total = 0;
  for (let i = 0; i < currentCpu.length; i++) {
    for (let type in currentCpu[i].times) {
      total += currentCpu[i].times[type] - lastCpu[i].times[type];
      if (type === 'idle') idle += currentCpu[i].times[type] - lastCpu[i].times[type];
    }
  }
  const usage = total === 0 ? 0 : 100 - ~~(100 * idle / total);
  latestCpuUsage = usage;
  lastCpu = currentCpu;

  // 每 3 分鐘隨時間緩慢降低飢餓與心情 (若在設定中啟用飢餓系統)
  const now = Date.now();
  const hungerEnabled = petState.settings?.enableHungerSystem !== false;
  if (now - lastStatDecayAt >= STAT_DECAY_INTERVAL_MS) {
    lastStatDecayAt = now;
    if (hungerEnabled) {
      const prevHunger = typeof petState.hunger === 'number' ? petState.hunger : 100;
      const prevMood = typeof petState.mood === 'number' ? petState.mood : 100;
      const hpDecay = statusHudModule.rollStatDecayAmount();
      const mpDecay = statusHudModule.rollStatDecayAmount();
      petState.mood = Math.max(0, prevMood - mpDecay);

      if (prevHunger <= 1) {
        petState.hunger = 1;
        // HP 見底 (<= 1) 且仍嘗試下降時，極低機率自己偷吃一口私藏點心
        const alarmActive = typeof getIsAlarmActive === 'function' && getIsAlarmActive();
        if (
          typeof triggerAutoSelfFeed === 'function' &&
          statusHudModule.shouldAutoSelfFeed({
            hunger: prevHunger,
            hungerEnabled,
            action: currentAction,
            isWorking,
            isDragging: physics.getIsDragging(),
            isAlarmActive: alarmActive
          })
        ) {
          triggerAutoSelfFeed();
        } else {
          savePetState();
        }
      } else {
        petState.hunger = Math.max(1, prevHunger - hpDecay);
        savePetState();
      }
    }
  }

  // 更新底部 RPG 狀態條（HP / MP / CPU）
  if (statusHudRef) statusHudRef.update();

  // 由 sprite_animator 統一管理疲勞／高 CPU 間歇流汗節奏、對話保護期與 .kiwi-tired 視覺狀態
  if (spriteAnimatorRef) spriteAnimatorRef.tick(false);
  },
  { intervalMs: 10000, description: 'CPU 負載取樣與每 3 分鐘 HP/MP 隨機衰減' }
);

window.addEventListener('beforeunload', () => {
  petScheduler.stopAll();
});

// 強制切換一次穿透狀態，打破 Electron 內部快取，修復 Windows 熱重載失效的 Bug
ipcRenderer.send('set-ignore-mouse-events', false);
setTimeout(() => {
  ipcRenderer.send('set-ignore-mouse-events', true, { forward: true });
}, 100);


// 滑鼠穿透判定邏輯 (優化：進入互動區立即關閉穿透；離開時加入 80ms 防抖避免跨越邊框／間隙時 Windows 游標閃爍)
let lastIgnoreState = null;
let ignoreMouseTimer = null;

const INTERACTIVE_MOUSE_SELECTOR = [
  '#pet-notice-toast',
  '.pet-notice-toast',
  '.chat-bubble',
  '#chat-resize-handle',
  '#chat-input-resize-handle',
  '.chat-resize-handle',
  '.chat-top-hints',
  '#chat-esc-hint',
  '#chat-input-box',
  '.chat-input-box',
  '#chat-input',
  '#chat-attachments-bar',
  '.chat-attachment-remove',
  '#chat-mode-bar',
  '#chat-top-quota-wrap',
  '#chat-top-quota-btn',
  '#chat-top-quota-popover',
  '#chat-top-history-btn',
  '.chat-top-history-btn',
  '#chat-mode-wrap',
  '#chat-pro-toggle',
  '.chat-pro-toggle',
  '#chat-mode-popover',
  '.chat-mode-popover',
  '.chat-mode-item',
  '#chat-workdir-wrap',
  '#chat-workdir-btn',
  '#chat-workdir-popover',
  '.chat-workdir-item',
  '#custom-menu',
  '#kiwi-sprite-wrapper',
  '#kiwi-bed',
  '#chat-close',
  '#chat-expand-btn',
  '.chat-action-btn',
  '#clipboard-badge',
  '.clipboard-badge',
  '#monologue-bubble',
  '.monologue-bubble',
  '#agent-hub-badge',
  '.agent-hub-badge',
  '#agent-hub-drawer',
  '.agent-hub-drawer',
  '#agent-hub-compact-wrap',
  '.agent-hub-compact-wrap',
  '#agent-hub-compact-pill',
  '.agent-hub-compact-pill',
  '#pet-todo-badge',
  '.pet-todo-badge',
  '#pet-timer-capsule',
  '.pet-timer-capsule',
  '#pet-water-badge',
  '.pet-water-badge',
  '#water-reminder-card',
  '.water-reminder-card',
  '#slash-skill-popover',
  '.slash-skill-popover',
  '.slash-skill-item'
].join(', ');

function applyIgnoreMouseState(ignore) {
  if (lastIgnoreState === ignore) return;
  lastIgnoreState = ignore;
  if (ignore) {
    ipcRenderer.send('set-ignore-mouse-events', true, { forward: true });
  } else {
    ipcRenderer.send('set-ignore-mouse-events', false);
  }
}

window.addEventListener('mousemove', (event) => {
  if (physics.getIsDragging() || outfit.getIsDraggingOutfit() || isDraggingBed || isResizingChat) {
    if (ignoreMouseTimer) {
      clearTimeout(ignoreMouseTimer);
      ignoreMouseTimer = null;
    }
    applyIgnoreMouseState(false);
    return;
  }

  // 追球小遊戲進行中，主視窗保持穿透，避免奔跑移動時與全螢幕球視窗互搶游標造成閃爍
  if (typeof ballGame !== 'undefined' && ballGame && ballGame.getIsActive()) {
    if (ignoreMouseTimer) {
      clearTimeout(ignoreMouseTimer);
      ignoreMouseTimer = null;
    }
    applyIgnoreMouseState(true);
    return;
  }

  const targetEl = event.target && typeof event.target.closest === 'function'
    ? event.target
    : event.target?.parentElement;
  const isInteractive = Boolean(targetEl && targetEl.closest(INTERACTIVE_MOUSE_SELECTOR));

  if (isInteractive) {
    if (ignoreMouseTimer) {
      clearTimeout(ignoreMouseTimer);
      ignoreMouseTimer = null;
    }
    applyIgnoreMouseState(false);
  } else if (lastIgnoreState !== true && !ignoreMouseTimer) {
    ignoreMouseTimer = setTimeout(() => {
      ignoreMouseTimer = null;
      applyIgnoreMouseState(true);
    }, 80);
  }
});





const physicsCtx = {
  get kiwi() { return kiwi; },
  get kiwiAccessory() { return kiwiAccessory; },
  get chatInput() { return chatInput; },
  get chatEscHint() { return typeof chatEscHint !== 'undefined' ? chatEscHint : null; },
  get chatBubble() { return chatBubble; },
  getCurrentAction: () => currentAction,
  setCurrentAction: (val) => { currentAction = val; },
  setPos: (newX, newY) => { x = newX; y = newY; },
  getPetState: () => petState
};
physics.initDragging(physicsCtx);

const { createStatsManager } = require('./modules/stats_manager');
let statsManager = null;

function recordCompanionStat(key, delta = 1) {
  if (statsManager) {
    return statsManager.record(key, delta);
  }
  return null;
}

let timerWidgetRef = null;
let waterReminderRef = null;

const chat = require('./modules/chat');
const { showTempBubble, showAlarmBubble, updateAlarmDialogue, openChat, openChatWithSeed, sendMessage, refreshAutoHideTimer, refreshChatModeBar: syncChatModeBarFn, getIsAlarmActive, dismissAlarm } = chat.init({
  chatBubble, chatContent, chatClose, chatClear, chatInput, chatEscHint, customMenu,
  kiwi, kiwiAccessory, namePrefix: '<span style="color: #c97a2e; font-weight: 900;">Wiki Wiki：</span>',
  petState, savePetState, loadPetState, applyOutfitPos,
  getIsWorking: () => isWorking, setIsWorking: (v) => isWorking = v,
  laser,
  getAI: () => ai,
  getMcpClient: () => mcpClient,
  getGeminiTools: () => geminiTools,
  crypto,
  saveChatHistory: (role, message, meta) => stateManager.saveChatHistory(role, message, meta),
  trimSessionHistory: (sessionId, keepCount) => stateManager.trimSessionHistory(sessionId, keepCount),
  clearChatHistory: () => stateManager.clearChatHistory(),
  resetIdle, ipcRenderer,
  onThinkingChange: (val) => { if (spriteAnimatorRef) spriteAnimatorRef.setThinking(val); },
  onSpeakBurst: (ms) => { if (spriteAnimatorRef) spriteAnimatorRef.triggerSpeakBurst(ms); },
  getTimerWidget: () => timerWidgetRef,
  getWaterReminder: () => waterReminderRef,
  getCompanionMode: () => (typeof companionModeController !== 'undefined' ? companionModeController : window.__companionModeController),
  onPetInteract: (action) => {
    if (action === 'feed') {
      document.getElementById('menu-feed')?.click();
    } else if (action === 'pet') {
      document.getElementById('menu-pet')?.click();
    } else if (action === 'sleep') {
      if (currentAction !== 'sleeping') document.getElementById('menu-sleep')?.click();
    } else if (action === 'wake') {
      if (currentAction === 'sleeping') document.getElementById('menu-sleep')?.click();
    }
  },
  onStatIncrement: recordCompanionStat
});
refreshChatAutoHide = refreshAutoHideTimer;
refreshChatModeBar = syncChatModeBarFn;
physicsCtx.openChat = openChat;
physicsCtx.getIsAlarmActive = getIsAlarmActive;
physicsCtx.dismissAlarm = dismissAlarm;

// 🏆 啟動陪伴統計與成長管理器（單一入口計數、使用時間累計、成就升階與升級慶祝、設定頁即時刷新）
const { createLevelUpFxController } = require('./modules/levelup_fx');
const levelUpFx = createLevelUpFxController({
  fxEl: document.getElementById('kiwi-levelup-fx'),
  kiwi,
  getSpriteAnimator: () => spriteAnimatorRef
});

statsManager = createStatsManager({
  getPetState: () => petState,
  savePetState,
  onRankUp: (rankedList) => {
    if (!rankedList || rankedList.length === 0) return;
    const first = rankedList[0];
    if (kiwi && kiwi.classList) {
      kiwi.classList.add('jumping');
      setTimeout(() => kiwi.classList.remove('jumping'), 600);
    }
    if (!getIsAlarmActive()) {
      showTempBubble(`🏆 成就升階！「${first.title}」晉升為 ${first.rankBadge} ✨`, 4800);
    }
  },
  onLevelUp: ({ to }) => {
    levelUpFx.play({ level: to });
    if (!getIsAlarmActive()) {
      showTempBubble(`🎉 陪伴等級提升！Wiki Wiki 升到 Lv.${to} 啦！謝謝主人一直陪著我 🥝✨`, 5200);
    }
  },
  onStatsUpdated: (stats, waterLog) => {
    if (ipcRenderer && typeof ipcRenderer.send === 'function') {
      ipcRenderer.send('stats-updated', { stats, waterLog });
    }
  }
});
statsManager.startActiveTimeTracking();

// 📊 啟動底部 RPG 風格狀態條（HP 飽食 / MP 心情 / SP 剩餘 CPU 耐力）與待辦小徽章
const statusHudModule = require('./modules/status_hud');
statusHudRef = statusHudModule.init({
  hudEl: document.getElementById('pet-status-hud'),
  todoBadgeEl: document.getElementById('pet-todo-badge'),
  getPetState: () => petState,
  getCpuUsage: () => latestCpuUsage,
  onOpenTodo: () => ipcRenderer.send('open-todo')
});

// 🍅 啟動桌面迷你計時膠囊（番茄鐘倒數 / 碼表）
const timerWidgetModule = require('./modules/timer_widget');
timerWidgetRef = timerWidgetModule.init({
  capsuleEl: document.getElementById('pet-timer-capsule'),
  iconEl: document.getElementById('timer-capsule-icon'),
  timeEl: document.getElementById('timer-capsule-time'),
  pauseBtn: document.getElementById('timer-btn-pause'),
  resetBtn: document.getElementById('timer-btn-reset'),
  stopBtn: document.getElementById('timer-btn-stop'),
  kiwi,
  kiwiAccessory,
  setIsWorking: (v) => { isWorking = v; },
  onPomodoroFinish: (mins) => {
    recordCompanionStat('pomodoroDoneCount', 1);
    const mpGain = statusHudModule.rollStatRecoveryAmount(12, 3);
    petState.mood = Math.min(100, (typeof petState.mood === 'number' ? petState.mood : 100) + mpGain);
    savePetState();
    kiwi.classList.add('jumping');
    setTimeout(() => kiwi.classList.remove('jumping'), 700);
    if (!getIsAlarmActive()) {
      showTempBubble(`🍅 專注 ${mins} 分鐘大成功！辛苦啦～起來伸個懶腰喝口水吧 ✨（心情 +${mpGain}）`);
    }
  },
  onStopwatchStart: () => {
    recordCompanionStat('stopwatchRuns', 1);
  }
});

// 💧 啟動喝水計畫與互動提醒小卡 + 頭頂單一活躍卡片槽總控中心
const { createHeadSlotManager } = require('./modules/head_slot');
const waterCardEl = document.getElementById('water-reminder-card');
const agentDrawerEl = document.getElementById('agent-hub-drawer');
const headSlotManager = createHeadSlotManager();

const waterReminderModule = require('./modules/water_reminder');
waterReminderRef = waterReminderModule.init({
  cardEl: waterCardEl,
  badgeEl: document.getElementById('pet-water-badge'),
  badgeTextEl: document.getElementById('pet-water-badge-text'),
  progressTextEl: document.getElementById('water-progress-text'),
  progressFillEl: document.getElementById('water-progress-fill'),
  quickBtn: document.getElementById('water-quick-btn'),
  customInput: document.getElementById('water-custom-input'),
  submitBtn: document.getElementById('water-submit-btn'),
  snoozeBtn: document.getElementById('water-snooze-btn'),
  kiwi,
  getPetState: () => petState,
  savePetState,
  showTempBubble,
  getCurrentAction: () => currentAction,
  onStatIncrement: recordCompanionStat,
  onVisibilityChange: (visible) => {
    if (wandering && typeof wandering.setWaterCardPaused === 'function') {
      wandering.setWaterCardPaused(Boolean(visible));
    }
    headSlotManager.sync();
  }
});

// 宣告式註冊所有頭頂浮動卡片（註冊即自動納入 MutationObserver 監聽，絕不遺漏）
headSlotManager.register('chat', { el: chatBubble, priority: 100 });
headSlotManager.register('water', {
  el: waterCardEl,
  priority: 80,
  defaultDisplay: 'flex',
  onSuppress: () => {
    if (wandering && typeof wandering.setWaterCardPaused === 'function') {
      wandering.setWaterCardPaused(false);
    }
    if (waterReminderRef && typeof waterReminderRef.showBadge === 'function') {
      waterReminderRef.showBadge({ due: true });
    }
  }
});
headSlotManager.register('agentHub', {
  el: agentDrawerEl,
  priority: 60,
  resumable: true,
  defaultDisplay: 'flex',
  ignoreWhen: (el) => el.classList.contains('is-overlay')
});
headSlotManager.register('monologue', { el: monologueBubble, priority: 40, defaultDisplay: 'flex' });

ipcRenderer.on('test-water-reminder', () => {
  if (waterReminderRef) waterReminderRef.showCard();
});

const SELF_FEED_LINES = [
  '咕嚕…實在太餓了，偷偷啃了一口私藏的奇異果乾！(嚼嚼) 🥝',
  '肚子快抗議啦～自己翻出一小塊點心補充體力！(啄啄) 🍎',
  '趁你不注意偷偷加餐一口，元氣稍微回來一點了！✨'
];

function triggerAutoSelfFeed() {
  const hpGain = statusHudModule.rollStatRecoveryAmount(statusHudModule.AUTO_SELF_FEED_RESTORE, 4);
  petState.hunger = Math.min(100, Math.max(1, petState.hunger) + hpGain);
  savePetState();
  currentAction = 'eating';
  const character = document.getElementById('kiwi-character');
  if (character) character.classList.add('kiwi-pecking');
  if (spriteAnimatorRef) spriteAnimatorRef.tick(true);

  setTimeout(() => {
    if (character) character.classList.remove('kiwi-pecking');
    const line = SELF_FEED_LINES[Math.floor(Math.random() * SELF_FEED_LINES.length)];
    showTempBubble(line, 4000);
    if (kiwi) kiwi.classList.add('jumping');
    setTimeout(() => {
      if (kiwi) kiwi.classList.remove('jumping');
      if (currentAction === 'eating') currentAction = 'idle';
      if (spriteAnimatorRef) spriteAnimatorRef.tick(true);
    }, 500);
  }, 2400);
}

// 🎨 啟動統一精靈圖動畫狀態機（自然眨眼、邁步走路、啄食雙幀、AI 思考、說話與動態陰影）
const spriteAnimatorModule = require('./modules/sprite_animator');
spriteAnimatorRef = spriteAnimatorModule.init({
  kiwiImg: document.getElementById('kiwi-img'),
  kiwiWrapper: kiwi,
  kiwiShadow: document.getElementById('kiwi-shadow'),
  getCurrentAction: () => currentAction,
  getPetState: () => petState,
  getCpuUsage: () => latestCpuUsage,
  getIsAlarmActive,
  getIsDragging: () => physics.getIsDragging(),
  getIsDialogueActive: () => {
    const chatOpen = Boolean(chatBubble && chatBubble.style.display !== 'none');
    const inputOpen = Boolean(chatInput && chatInput.style.display !== 'none');
    const monologueOpen = Boolean(
      monologueBubble &&
      (monologueBubble.classList.contains('visible') || (monologueBubble.style.display && monologueBubble.style.display !== 'none'))
    );
    return chatOpen || inputOpen || monologueOpen;
  },
  getCursorPos: () => ipcRenderer.sendSync('get-cursor-pos'),
  getKiwiCenter: () => {
    const winPos = getRealWindowPos();
    const rect = kiwi ? kiwi.getBoundingClientRect() : { left: 140, top: 180, width: 120, height: 120 };
    return {
      centerX: winPos.x + rect.left + rect.width / 2,
      centerY: winPos.y + rect.top + rect.height / 2
    };
  },
  onFlipChange: (dir) => {
    const wrapper = document.getElementById('kiwi-wrapper');
    if (wrapper) wrapper.style.setProperty('--flip', String(dir));
  },
  onWatchCursorChange: (active) => {
    if (wandering && typeof wandering.setWatchCursorPaused === 'function') {
      wandering.setWatchCursorPaused(Boolean(active));
    }
  },
  onSpriteChange: (spriteKey) => {
    if (outfitController && typeof outfitController.setActivePose === 'function') {
      outfitController.setActivePose(spriteKey);
    }
  }
});

ipcRenderer.on('preview-pet-pose', (_event, poseKey) => {
  if (poseKey === 'level_up') {
    const { computeLevelProgress } = require('../../utils/companion_stats');
    const curLv = computeLevelProgress(petState?.stats).level;
    levelUpFx.play({ level: curLv });
    return;
  }
  if (!spriteAnimatorRef) return;
  if (poseKey === 'watch_cursor') {
    if (typeof spriteAnimatorRef.triggerWatchCursorSequence === 'function') {
      spriteAnimatorRef.triggerWatchCursorSequence(8000, { force: true });
    }
    return;
  }
  const duration = poseKey === 'sleep' ? 5000 : 3200;
  spriteAnimatorRef.triggerPosePreview(poseKey, duration);
});

ipcRenderer.on('outfit-preview-action', (_event, payload = {}) => {
  if (!payload || typeof payload !== 'object') return;
  const character = document.getElementById('kiwi-character');
  const kiwiWrapper = document.getElementById('kiwi-wrapper');
  if (payload.action !== undefined && spriteAnimatorRef && typeof spriteAnimatorRef.setActionLoopPreview === 'function') {
    const nextAction = payload.action && payload.action !== 'idle' ? payload.action : null;
    if (outfitController && typeof outfitController.setActionPreviewing === 'function') {
      outfitController.setActionPreviewing(Boolean(nextAction));
    }
    spriteAnimatorRef.setActionLoopPreview(nextAction);
    if (kiwi) {
      // 待機模式保持靜止方便拖曳飾品；播放動態循環時恢復自然律動
      kiwi.style.animation = nextAction ? '' : 'none';
      kiwi.classList.toggle('walking', nextAction === 'walking');
    }
    if (character) {
      character.classList.toggle('kiwi-pecking', nextAction === 'eating');
    }
  }
  if (payload.flip !== undefined && kiwiWrapper) {
    const dir = Number(payload.flip) < 0 ? -1 : 1;
    kiwiWrapper.style.setProperty('--flip', dir);
  }
});

ipcRenderer.on('outfit-closed', () => {
  const character = document.getElementById('kiwi-character');
  if (wandering && typeof wandering.setOutfitPaused === 'function') {
    wandering.setOutfitPaused(false);
  }
  if (outfitController && typeof outfitController.setActionPreviewing === 'function') {
    outfitController.setActionPreviewing(false);
  }
  if (spriteAnimatorRef && typeof spriteAnimatorRef.setActionLoopPreview === 'function') {
    spriteAnimatorRef.setActionLoopPreview(null);
  }
  if (kiwi) {
    kiwi.classList.remove('walking');
  }
  if (character) {
    character.classList.remove('kiwi-pecking');
  }
});

// 💭 啟動 Wiki Wiki 自言自語模組
const monologueModule = require('./modules/monologue');
const monologueController = monologueModule.init({
  bubbleEl: monologueBubble,
  textEl: monologueText,
  closeEl: monologueClose,
  chatBubble,
  chatInput,
  customMenu,
  clipboardBadge,
  getPetState: () => petState,
  getCurrentAction: () => currentAction,
  getCpuUsage: () => latestCpuUsage,
  getIsAlarmActive,
  getIsWorking: () => isWorking,
  getIsDragging: () => physics.getIsDragging() || outfit.getIsDraggingOutfit() || isDraggingBed || isResizingChat,
  getIsLaserActive: () => laser.getIsLaserGameActive(),
  getAI: () => ai,
  onClickContinueChat: (seedText) => openChatWithSeed(seedText),
  onSpeakBurst: (ms) => { if (spriteAnimatorRef) spriteAnimatorRef.triggerSpeakBurst(ms); }
});
refreshMonologueSchedule = monologueController.refreshSchedule;

ipcRenderer.on('trigger-monologue-now', () => {
  monologueController.triggerNow({ force: true });
});

ipcRenderer.on('alarm-enabled-notify', (event, alarm) => {
  if (kiwi) {
    kiwi.classList.add('jumping');
    setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
  }

  let timeDesc = '';
  if (alarm && alarm.type === 'once') {
    const targetPrefix = alarm.targetDate ? `${alarm.targetDate} ` : '一次性 ';
    timeDesc = `${targetPrefix}${alarm.time}`;
  } else if (alarm && alarm.type === 'date') {
    const datesList = Array.isArray(alarm.dates) && alarm.dates.length > 0
      ? alarm.dates
      : (alarm.date ? [alarm.date] : []);
    if (datesList.length > 1) {
      timeDesc = `${datesList[0]} 等 ${datesList.length} 天 ${alarm.time}`;
    } else {
      timeDesc = `${datesList[0] || ''} ${alarm.time}`.trim();
    }
  } else if (alarm) {
    if (alarm.days && alarm.days.length === 7) {
      timeDesc = `每天 ${alarm.time}`;
    } else if (alarm.days && alarm.days.length > 0) {
      const dayMap = ['日', '一', '二', '三', '四', '五', '六'];
      timeDesc = `每週 ${alarm.days.map(d => dayMap[d]).join(', ')} ${alarm.time}`;
    } else {
      timeDesc = alarm.time || '';
    }
  }

  const cleanMsg = (alarm && alarm.message ? alarm.message : '').replace(/^📋 待辦提醒：/, '');
  const phrase = getDialogue('alarm', 'enabled', cleanMsg, timeDesc);
  showTempBubble(phrase, 4000);
});

const alarmStalker = require('./modules/alarm_stalker');
alarmStalker.init({
  kiwi,
  kiwiAccessory,
  ipcRenderer,
  getRealWindowPos,
  setWindowPos: (newX, newY) => { x = newX; y = newY; },
  getPetState: () => petState,
  getCurrentAction: () => currentAction,
  setCurrentAction: (action) => { currentAction = action; },
  getResolutionScale,
  getIsWorking: () => isWorking,
  updateAlarmDialogue,
  showTempBubble,
  triggerWalk: (opts) => wandering.triggerWalk(opts),
  walkToCorner: (opts) => wandering.walkToCorner(opts),
  setSnoozing: (v) => wandering.setSnoozing(v)
});

// 啟動智慧剪貼簿主動感知模組
const clipboardWatcher = require('./modules/clipboard_watcher');
clipboardWatcher.init({
  badgeEl: clipboardBadge,
  badgeIconEl: clipboardBadgeIcon,
  badgeTextEl: clipboardBadgeText,
  badgeCloseEl: clipboardBadgeClose,
  getPetState: () => petState,
  sendMessage,
  kiwi,
  getIsAlarmActive
});

// Update menus and interaction dependency injections
const menus = require('./modules/menus');
const interaction = require('./modules/interaction');
const ballGameModule = require('./modules/ball_game');

laser.init({
  ipcRenderer, kiwi, laserDot,
  customMenu, showTempBubble, getRealWindowPos, physics,
  setCurrentAction: (action) => currentAction = action,
  getCurrentAction: () => currentAction,
  setWindowPos: (newX, newY) => { x = newX; y = newY; },
  onCatch: () => recordCompanionStat('laserCatchCount', 1)
});

const ballGame = ballGameModule.init({
  ipcRenderer, kiwi, petState, savePetState,
  showTempBubble, getRealWindowPos, physics, laser,
  setCurrentAction: (action) => currentAction = action,
  getCurrentAction: () => currentAction,
  setWindowPos: (newX, newY) => { x = newX; y = newY; },
  onStatIncrement: recordCompanionStat
});

menus.init({
  kiwi, customMenu, ipcRenderer, petState, savePetState,
  getCurrentAction: () => currentAction, setCurrentAction: (act) => currentAction = act,
  showTempBubble, kiwiAccessory, getIsWorking: () => isWorking,
  setOutfitEditMode: (v) => {
    outfit.setOutfitEditMode(v);
    if (wandering && typeof wandering.setOutfitPaused === 'function') {
      wandering.setOutfitPaused(Boolean(v));
    }
  },
  setIgnoreWakeup: (v) => ignoreWakeup = v,
  elements: {
    menuTodo, menuFeed, menuPet, menuOutfit, menuSettings,
    menuSleep, menuHistory, menuAlarm, menuClose, menuLaser,
    outfitContainer
  },
  laser, interaction,
  onStatIncrement: recordCompanionStat
});

interaction.init({
  kiwi,
  getCurrentAction: () => currentAction,
  setCurrentAction: (action) => currentAction = action,
  physics,
  getIsDraggingOutfit: () => outfit.getIsDraggingOutfit(),
  getIsDraggingBed: () => typeof isDraggingBed !== 'undefined' ? isDraggingBed : false,
  petState,
  savePetState,
  showTempBubble,
  onStatIncrement: recordCompanionStat,
  onPettingStateChange: (active) => {
    if (wandering && typeof wandering.setPettingPaused === 'function') {
      wandering.setPettingPaused(Boolean(active));
    }
  }
});


const alarmModule = require('./modules/alarm');
alarmModule.init({
  alarmsPath, laser, resetIdle, showAlarmBubble, kiwi, ipcRenderer, alarmStalker,
  triggerWalk: (opts) => wandering.triggerWalk(opts),
  walkToCorner: (opts) => wandering.walkToCorner(opts),
  setSnoozing: (v) => wandering.setSnoozing(v)
});

const hourlyChimeModule = require('./modules/hourly_chime');
hourlyChimeModule.init({
  getPetState: () => petState,
  getCurrentAction: () => currentAction,
  getIsWorking: () => isWorking,
  getIsAlarmActive,
  laser,
  chatInput,
  kiwi,
  showTempBubble
});

const companionModeModule = require('./modules/companion_mode');
const companionModeController = companionModeModule.init({
  getPetState: () => petState,
  savePetState,
  wandering,
  monologue: monologueController,
  kiwiAccessory,
  showTempBubble,
  getIsAlarmActive,
  onModeChange: (mode) => {
    ipcRenderer.send('companion-mode-updated', mode);
  }
});
window.__companionModeController = companionModeController;

const agentHubBadgeModule = require('./modules/agent_hub_badge');
const { hydrateUiIcons } = require('../../utils/ui_icons');
hydrateUiIcons(document);
const agentHubBadgeController = agentHubBadgeModule.init({
  drawerEl: document.getElementById('agent-hub-drawer'),
  drawerListEl: document.getElementById('agent-hub-drawer-list'),
  compactWrapEl: document.getElementById('agent-hub-compact-wrap'),
  compactPillEl: document.getElementById('agent-hub-compact-pill'),
  chatBubbleEl: chatBubble,
  chatInputEl: chatInput,
  kiwi,
  getCurrentAction: () => currentAction,
  getPetState: () => petState,
  onOpenBoard: () => ipcRenderer.send('open-agent-hub'),
  onResolveApproval: (approvalId, decision) => {
    ipcRenderer.send('agent-hub-resolve-approval', { approvalId, decision });
  },
  onPauseWander: (paused) => {
    if (wandering && typeof wandering.setAgentHubPaused === 'function') {
      wandering.setAgentHubPaused(Boolean(paused));
    }
  },
  onActiveTasksChange: (hasActive) => {
    if (monologueController && typeof monologueController.setAgentHubPaused === 'function') {
      monologueController.setAgentHubPaused(Boolean(hasActive));
    }
  }
});

ipcRenderer.on('agent-hub-state', (_event, payload) => {
  if (!payload) return;
  agentHubBadgeController.handleStateUpdate(payload.snapshot || payload, payload.meta || {});
});

ipcRenderer.invoke('agent-hub-get-snapshot')
  .then((res) => {
    if (res && res.snapshot) {
      agentHubBadgeController.handleStateUpdate(res.snapshot, {});
    }
  })
  .catch(() => {});

// 所有模組初始化完成，通知 main.js 關閉 Splash 並顯示主視窗
ipcRenderer.send('app-ready');

ipcRenderer.on('context-menu-visibility', (_event, visible) => {
  if (wandering && typeof wandering.setMenuPaused === 'function') {
    wandering.setMenuPaused(Boolean(visible));
  }
});

kiwi.addEventListener('contextmenu', () => {
  if (wandering && typeof wandering.setMenuPaused === 'function') {
    wandering.setMenuPaused(true);
  }
});

ipcRenderer.on('menu-action', (event, action) => {
  switch (action) {
    case 'todo': document.getElementById('menu-todo')?.click(); break;
    case 'alarm': document.getElementById('menu-alarm')?.click(); break;
    case 'history': document.getElementById('menu-history')?.click(); break;
    case 'agent-hub': ipcRenderer.send('open-agent-hub'); break;
    case 'toggle-focus':
      if (companionModeController) companionModeController.toggleMode();
      break;
    case 'pomodoro':
      if (timerWidgetRef) {
        timerWidgetRef.startPomodoro(25);
        showTempBubble('🍅 番茄鐘啟動！Wiki Wiki 陪你專注 25 分鐘，底部迷你膠囊可隨時暫停或結束！');
      }
      break;
    case 'stopwatch':
      if (timerWidgetRef) {
        timerWidgetRef.startStopwatch();
        showTempBubble('⏱️ 碼表已啟動！底部迷你膠囊可隨時暫停、歸零或結束喔～');
      }
      break;
    case 'water':
      if (waterReminderRef) waterReminderRef.showCard();
      break;
    case 'uuid': {
      const id = crypto.randomUUID();
      try {
        const { clipboard } = require('electron');
        if (clipboard) clipboard.writeText(id);
      } catch (_) {}
      showTempBubble(`🔑 已產生並複製隨機 UUID：<br><code>${id}</code>`);
      break;
    }
    case 'feed': document.getElementById('menu-feed')?.click(); break;
    case 'pet': document.getElementById('menu-pet')?.click(); break;
    case 'sleep': document.getElementById('menu-sleep')?.click(); break;
    case 'laser': document.getElementById('menu-laser')?.click(); break;
    case 'ball':
      if (ballGame) ballGame.toggleBallGame();
      break;
    case 'outfit': document.getElementById('menu-outfit')?.click(); break;
    case 'settings': document.getElementById('menu-settings')?.click(); break;
    case 'guide': ipcRenderer.send('open-guide', 'features'); break;
  }
});

document.getElementById('menu-guide')?.addEventListener('click', () => {
  customMenu.style.display = 'none';
  ipcRenderer.send('open-guide', 'features');
});

ipcRenderer.on('onboarding-completed', () => {
  loadPetState();
  initAI();
  showTempBubble('🎉 歡迎來到桌面！點我隨時聊天，右鍵可開啟工具與導覽喔～🥝', 6000);
});

ipcRenderer.on('display-metrics-changed', () => {
  if (!petState.settings || (petState.settings.chatSizeMode || 'auto') === 'auto') {
    applyChatSize(petState.settings || {});
  }
});

// ── 對話氣泡左上角手動拖曳縮放控制 (Direct Resize Handle) ──
const chatResizeHandle = document.getElementById('chat-resize-handle');
const chatInputResizeHandle = document.getElementById('chat-input-resize-handle');
const chatResizeHandles = [chatResizeHandle, chatInputResizeHandle].filter(Boolean);
let isResizingChat = false;
let chatResizeStartX = 0;
let chatResizeStartY = 0;
let chatResizeStartW = 320;
let chatResizeStartH = 240;
let chatResizeDraftW = 320;
let chatResizeDraftH = 240;
let chatResizeRaf = null;

if (chatResizeHandles.length > 0) {
  const clearResizeHandleHover = () => {
    chatResizeHandles.forEach((h) => h.classList.remove('is-hovered'));
  };

  chatResizeHandles.forEach((handleEl) => {
    handleEl.addEventListener('mouseenter', () => {
      handleEl.classList.add('is-hovered');
    });
    handleEl.addEventListener('mouseleave', () => {
      handleEl.classList.remove('is-hovered');
    });
    handleEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      isResizingChat = true;
      handleEl.classList.add('resizing');
      chatResizeStartX = e.screenX;
      chatResizeStartY = e.screenY;

      const currentResolved = applyChatSize(petState.settings || {});
      chatResizeStartW = currentResolved.chatWidth;
      chatResizeStartH = currentResolved.chatHeight;
      chatResizeDraftW = chatResizeStartW;
      chatResizeDraftH = chatResizeStartH;
    });
  });

  // 透明穿透視窗中滑鼠快速移出到空白處或他視窗時，CSS :hover 容易卡住，改由全域移動與離焦即時清除高亮
  window.addEventListener('mousemove', (e) => {
    if (!isResizingChat) {
      const targetHandle = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('.chat-resize-handle')
        : null;
      chatResizeHandles.forEach((h) => {
        h.classList.toggle('is-hovered', h === targetHandle);
      });
      return;
    }
    const dx = e.screenX - chatResizeStartX;
    const dy = e.screenY - chatResizeStartY;

    // 左上角往左拉寬度增加（因水平置中對稱放大 x2），往上拉高度增加
    const nextW = Math.max(MIN_CHAT_WIDTH, Math.min(MAX_CHAT_WIDTH, Math.round(chatResizeStartW - dx * 2)));
    const nextH = Math.max(MIN_CHAT_HEIGHT, Math.min(MAX_CHAT_HEIGHT, Math.round(chatResizeStartH - dy)));

    chatResizeDraftW = nextW;
    chatResizeDraftH = nextH;

    if (!chatResizeRaf) {
      chatResizeRaf = requestAnimationFrame(() => {
        chatResizeRaf = null;
        document.documentElement.style.setProperty('--chat-width', `${chatResizeDraftW}px`);
        document.documentElement.style.setProperty('--chat-height', `${chatResizeDraftH}px`);
        lastAppliedChatWidth = chatResizeDraftW;
        lastAppliedChatHeight = chatResizeDraftH;
        ipcRenderer.send('resize-main-window', {
          chatWidth: chatResizeDraftW,
          chatHeight: chatResizeDraftH
        });
      });
    }
  });

  const finishChatResize = () => {
    clearResizeHandleHover();
    if (!isResizingChat) return;
    isResizingChat = false;
    chatResizeHandles.forEach((h) => h.classList.remove('resizing'));
    if (!petState.settings) petState.settings = {};
    petState.settings.chatSizeMode = 'manual';
    petState.settings.chatWidth = chatResizeDraftW;
    petState.settings.chatHeight = chatResizeDraftH;
    savePetState();
    ipcRenderer.send('settings-dragged', {
      chatSizeMode: 'manual',
      chatWidth: chatResizeDraftW,
      chatHeight: chatResizeDraftH
    });
  };

  window.addEventListener('mouseup', finishChatResize);
  window.addEventListener('blur', finishChatResize);
  document.addEventListener('mouseleave', clearResizeHandleHover);
}
