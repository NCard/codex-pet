require('../utils/logger');
process.on('uncaughtException', (error) => {
  console.error('[Main UncaughtException]:', error);
});
process.on('unhandledRejection', (reason) => {
  console.error('[Main UnhandledRejection]:', reason);
});
const { app, BrowserWindow, ipcMain, Tray, Menu, screen, dialog, globalShortcut, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { petStatePath, devPidPath } = require('../utils/paths');
const {
  terminateExistingDevInstance,
  registerCurrentDevInstance,
  cleanupCurrentDevInstance
} = require('../utils/dev_instance');
const { resolveChatSize, computeAnchoredWindowBounds } = require('../utils/chat_sizing');
const { Scheduler } = require('../utils/scheduler');
const { resolveThemeId, getThemeMeta } = require('../utils/themes');
const { DEFAULT_SUMMON_SHORTCUT, toElectronAccelerator } = require('../utils/default_settings');
const { AgentHub } = require('./agent_hub');
const { createForegroundWatcher } = require('./foreground_watcher');
const { shouldYieldTopmost, normalizeTopmostIgnoreRules } = require('../utils/topmost_rules');
const { PROTOCOL_VERSION, AGENT_STATUS, buildSetupSnippets } = require('../utils/agent_hub_protocol');
const mainScheduler = new Scheduler('main');
const { autoUpdater } = require('electron-updater');

// 停用 GPU Shader 硬碟快取，避免 Windows 環境下 GPUCache 鎖定衝突與 0x5 存取被拒錯誤
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

const PROJECT_ROOT = path.resolve(__dirname, '../..');

// 單一實例管理：
// - 打包安裝版：鎖定單一實例，重複開啟時聚焦並叫醒既有的奇異鳥
// - 開發測試版：若直接執行 npm start，會先自動結束舊的開發實例再啟動新版，避免長出第二隻
if (app.isPackaged) {
  const gotTheLock = app.requestSingleInstanceLock();
  if (!gotTheLock) {
    app.quit();
    process.exit(0);
  }

  app.on('second-instance', (_event, _commandLine, _workingDirectory) => {
    // 當使用者在安裝版試圖打開第二個實例時，自動聚焦到現有的主視窗
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      // 讓奇異鳥跳躍一下提示使用者「我已經在這裡囉！」
      mainWindow.webContents.send('play-action', 'jump');
    }
  });
} else {
  const isManagedByDevRunner = process.env.WIKI_DEV_RUNNER === '1';
  const runnerPid = parseInt(process.env.WIKI_DEV_RUNNER_PID, 10) || null;

  if (!isManagedByDevRunner) {
    const replaced = terminateExistingDevInstance({
      pidFilePath: devPidPath,
      currentPid: process.pid,
      workspace: PROJECT_ROOT
    });
    if (replaced.terminated) {
      console.log(`[Wiki Dev] 已結束舊的開發實例 (PID: ${replaced.terminatedPids.join(', ')})，啟動新版實例。`);
    }
  }

  registerCurrentDevInstance({
    pidFilePath: devPidPath,
    pid: process.pid,
    runnerPid,
    workspace: PROJECT_ROOT
  });

  // 接收來自 scripts/dev.js 熱重載監看器的指令
  process.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'dev-reload-renderer') {
      BrowserWindow.getAllWindows().forEach((win) => {
        if (!win || win.isDestroyed() || win === splashWindow) return;
        win.webContents.reloadIgnoringCache();
      });
    } else if (msg.type === 'dev-graceful-quit') {
      globalShortcut.unregisterAll();
      cleanupCurrentDevInstance({ pidFilePath: devPidPath, pid: process.pid });
      app.exit(0);
    }
  });
}

let mainWindow = null;
let outfitWin = null;
let alarmWin = null;
let todoWin = null;
let todoNormalBounds = { width: 540, height: 680 };
const DEFAULT_TODO_SHORTCUT = 'Alt+T';

function readTodoWindowPrefs() {
  try {
    if (fs.existsSync(petStatePath)) {
      const state = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
      const s = (state && state.settings) || {};
      return {
        pinned: Boolean(s.todoWindowPinned),
        mini: Boolean(s.todoWindowMini),
        shortcut: typeof s.todoShortcut === 'string' ? s.todoShortcut : DEFAULT_TODO_SHORTCUT
      };
    }
  } catch (e) {}
  return { pinned: false, mini: false, shortcut: DEFAULT_TODO_SHORTCUT };
}

function openOrToggleTodoWindow({ toggle = false, focusQuickInput = false } = {}) {
  if (todoWin && !todoWin.isDestroyed()) {
    if (toggle && todoWin.isVisible() && todoWin.isFocused()) {
      todoWin.hide();
      return;
    }
    if (!todoWin.isVisible()) todoWin.show();
    if (todoWin.isMinimized()) todoWin.restore();
    todoWin.focus();
    if (focusQuickInput) {
      todoWin.webContents.send('todo-focus-quick-input');
    }
    return;
  }

  const prefs = readTodoWindowPrefs();
  const isMini = prefs.mini;
  todoWin = new BrowserWindow({
    icon: path.join(__dirname, '../../assets/images/kiwi.png'),
    width: isMini ? 320 : todoNormalBounds.width,
    height: isMini ? 420 : todoNormalBounds.height,
    minWidth: isMini ? 270 : 460,
    minHeight: isMini ? 300 : 540,
    alwaysOnTop: prefs.pinned,
    title: 'Wiki Wiki 待辦事項',
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  todoWin.setMenu(null);
  todoWin.loadFile(path.join(__dirname, '../views/todo/todo.html'));
  todoWin.once('ready-to-show', () => {
    todoWin.show();
    if (prefs.pinned) {
      todoWin.setAlwaysOnTop(true, 'floating');
    }
    if (focusQuickInput) {
      todoWin.webContents.send('todo-focus-quick-input');
    }
  });
  todoWin.on('closed', () => { todoWin = null; });
}
let historyWin = null;
let settingsWindow = null;
let guideWindow = null;

let splashWindow = null;
const SPLASH_MIN_MS = 500; // Splash 最短顯示時間
let splashShownAt = 0;
let mainReady = false;
let keepAboveFullscreenEnabled = true;
let committedKeepAboveFullscreen = true;
let topmostIgnoreSnippingCapture = true;
let committedTopmostIgnoreSnippingCapture = true;
let topmostIgnoreRules = [];
let committedTopmostIgnoreRules = [];
let topmostYieldedByRule = false;
let committedTheme = 'kiwi';
let activeContextMenuWin = null;

function isContextMenuOpen() {
  return Boolean(activeContextMenuWin && !activeContextMenuWin.isDestroyed() && activeContextMenuWin.isVisible());
}

let mainForegroundWatcher = null;

function applyMainWindowTopmost({ forceSilentRaise = false } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    // 若目前前景視窗命中「截圖中」或白名單禮讓規則，維持暫時退讓最上層，避免擋到截圖或特定程式
    if (topmostYieldedByRule) {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setVisibleOnAllWorkspaces(false);
      return;
    }

    // 若右鍵選單正在顯示，或其他自有子視窗（設定／歷史／檢閱板等）持有焦點，絕不重排 mainWindow 以免蓋住自家人
    if (isContextMenuOpen()) return;
    const focusedWin = BrowserWindow.getFocusedWindow();
    const isOwnSubWindowFocused = Boolean(focusedWin && focusedWin !== mainWindow);
    if (forceSilentRaise && isOwnSubWindowFocused) return;

    if (keepAboveFullscreenEnabled) {
      // 僅靜默重申 TOPMOST 層級（不呼叫 moveTop()），維持壓過全螢幕與 RDP 同時不打斷一般下拉選單／IDE 提示
      mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
      mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } else {
      mainWindow.setAlwaysOnTop(true, 'floating');
      mainWindow.setVisibleOnAllWorkspaces(false);
    }
  } catch (_) {}
}

function shouldRunForegroundWatcher() {
  if (keepAboveFullscreenEnabled) return true;
  if (topmostIgnoreSnippingCapture) return true;
  return Array.isArray(topmostIgnoreRules) && topmostIgnoreRules.some((r) => r && r.enabled !== false);
}

function handleForegroundWindowChange(_hwnd, info) {
  const verdict = shouldYieldTopmost(info || {}, {
    ignoreSnippingCapture: topmostIgnoreSnippingCapture,
    rules: topmostIgnoreRules
  });

  if (verdict.yield) {
    if (!topmostYieldedByRule) {
      topmostYieldedByRule = true;
      applyMainWindowTopmost({ forceSilentRaise: false });
    }
    return;
  }

  if (topmostYieldedByRule) {
    topmostYieldedByRule = false;
    applyMainWindowTopmost({ forceSilentRaise: false });
    return;
  }

  if (keepAboveFullscreenEnabled) {
    applyMainWindowTopmost({ forceSilentRaise: true });
  }
}

function syncTopmostWatcher() {
  if (!mainForegroundWatcher) {
    mainForegroundWatcher = createForegroundWatcher({
      onForegroundChange: handleForegroundWindowChange,
      debounceMs: 25
    });
  }
  if (shouldRunForegroundWatcher()) {
    mainForegroundWatcher.start();
  } else {
    mainForegroundWatcher.stop();
    if (topmostYieldedByRule) {
      topmostYieldedByRule = false;
      applyMainWindowTopmost({ forceSilentRaise: false });
    }
  }
}

function createSplashWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: sw, height: sh } = primaryDisplay.workAreaSize;
  const splashW = 200;
  const splashH = 240;

  splashWindow = new BrowserWindow({
    width: splashW,
    height: splashH,
    x: Math.round((sw - splashW) / 2),
    y: Math.round((sh - splashH) / 2),
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });
  splashWindow.loadFile(path.join(__dirname, '../views/splash/splash.html'));
  splashShownAt = Date.now();
}

function closeSplashAndShowMain() {
  const elapsed = Date.now() - splashShownAt;
  const remaining = Math.max(0, SPLASH_MIN_MS - elapsed);
  setTimeout(() => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      applyMainWindowTopmost({ forceSilentRaise: false });
      // 開機交接時做一次性 moveTop() 保險，避免主視窗首次顯示被其他視窗遮住（日常運作仍維持零輪詢事件驅動）
      if (keepAboveFullscreenEnabled && typeof mainWindow.moveTop === 'function') {
        try { mainWindow.moveTop(); } catch (_) {}
      }
    }
  }, remaining);
}

function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width: screenWidth, height: screenHeight } = primaryDisplay.workAreaSize;
  let savedSettings = {};
  try {
    if (fs.existsSync(petStatePath)) {
      const parsed = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
      savedSettings = parsed.settings || {};
    }
  } catch (_) {}

  const resolvedSize = resolveChatSize(savedSettings, screenWidth, screenHeight);
  const winWidth = resolvedSize.windowWidth;
  const winHeight = resolvedSize.windowHeight;

  const randomX = Math.max(0, Math.floor(Math.random() * Math.max(1, screenWidth - winWidth)));
  const randomY = Math.max(0, Math.floor(Math.random() * Math.max(1, screenHeight - winHeight)));

  mainWindow = new BrowserWindow({
    icon: path.join(__dirname, '../../assets/images/kiwi.png'),
    width: winWidth,
    height: winHeight,
    x: randomX,
    y: randomY,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    show: false,   // 先隱藏，等 renderer 完成初始化後再顯示
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  keepAboveFullscreenEnabled = savedSettings.keepAboveFullscreen !== false;
  committedKeepAboveFullscreen = keepAboveFullscreenEnabled;
  topmostIgnoreSnippingCapture = savedSettings.topmostIgnoreSnippingCapture !== false;
  committedTopmostIgnoreSnippingCapture = topmostIgnoreSnippingCapture;
  topmostIgnoreRules = normalizeTopmostIgnoreRules(savedSettings.topmostIgnoreRules);
  committedTopmostIgnoreRules = topmostIgnoreRules.map((r) => ({ ...r }));
  committedTheme = savedSettings.theme || 'kiwi';
  applyMainWindowTopmost({ forceSilentRaise: false });
  syncTopmostWatcher();

  mainWindow.on('show', () => applyMainWindowTopmost({ forceSilentRaise: false }));
  mainWindow.on('closed', () => {
    if (mainForegroundWatcher) mainForegroundWatcher.stop();
  });

  // 設置初始穿透狀態 (讓透明區域穿透)
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  // 修復 Windows 下熱重載 (Reload) 導致 forward: true 失效的 Bug
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.setIgnoreMouseEvents(false);
    setTimeout(() => {
      if (mainWindow) {
        mainWindow.setIgnoreMouseEvents(true, { forward: true });
      }
    }, 50);
  });

  mainWindow.loadFile(path.join(__dirname, '../views/main/index.html'));
}

// 處理滑鼠穿透狀態切換
ipcMain.on('set-ignore-mouse-events', (event, ignore, options) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    const safeIgnore = Boolean(ignore);
    try {
      if (safeIgnore) {
        const safeOptions = (options && typeof options === 'object' && !Array.isArray(options)) ? options : { forward: true };
        win.setIgnoreMouseEvents(true, safeOptions);
      } else {
        win.setIgnoreMouseEvents(false);
      }
    } catch (e) {
      console.error('Error setting ignore mouse events:', e);
    }
  }
});

// 處理視窗拖曳 (允許超出螢幕)
ipcMain.on('window-move', (event, x, y) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    const targetX = parseInt(x, 10);
    const targetY = parseInt(y, 10);
    if (Number.isInteger(targetX) && Number.isInteger(targetY) && Math.abs(targetX) < 100000 && Math.abs(targetY) < 100000) {
      try {
        win.setPosition(targetX, targetY);
      } catch (e) {
        // 忽略極端螢幕邊界下的原生 C++ 警告
      }
    }
  }
});

ipcMain.on('get-window-pos', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    const [x, y] = win.getPosition();
    event.returnValue = { x, y };
  } else {
    event.returnValue = { x: 0, y: 0 };
  }
});

ipcMain.on('get-display-info', (event) => {
  try {
    const refWin = (mainWindow && !mainWindow.isDestroyed()) ? mainWindow : BrowserWindow.fromWebContents(event.sender);
    const display = refWin
      ? screen.getDisplayMatching(refWin.getBounds())
      : screen.getPrimaryDisplay();
    event.returnValue = {
      width: display.workAreaSize.width,
      height: display.workAreaSize.height,
      scaleFactor: display.scaleFactor || 1
    };
  } catch (_) {
    const primary = screen.getPrimaryDisplay();
    event.returnValue = {
      width: primary.workAreaSize.width,
      height: primary.workAreaSize.height,
      scaleFactor: primary.scaleFactor || 1
    };
  }
});

ipcMain.on('resize-main-window', (_event, { chatWidth, chatHeight } = {}) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const curBounds = mainWindow.getBounds();
    const display = screen.getDisplayMatching(curBounds);
    const resolved = resolveChatSize(
      { chatSizeMode: 'manual', chatWidth, chatHeight },
      display.workAreaSize.width,
      display.workAreaSize.height
    );
    if (curBounds.width === resolved.windowWidth && curBounds.height === resolved.windowHeight) {
      return;
    }
    const nextBounds = computeAnchoredWindowBounds(curBounds, resolved, display.workArea);
    mainWindow.setBounds(nextBounds);
  } catch (e) {
    console.error('Failed to resize main window:', e);
  }
});

function registerGlobalShortcut() {
  globalShortcut.unregisterAll();
  let shortcut = DEFAULT_SUMMON_SHORTCUT;
  try {
    if (fs.existsSync(petStatePath)) {
      const state = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
      if (state.settings && state.settings.summonShortcut) {
        shortcut = state.settings.summonShortcut;
      }
    }
  } catch (e) { }

  if (shortcut) {
    try {
      const electronShortcut = toElectronAccelerator(shortcut);
      globalShortcut.register(electronShortcut, () => {
        if (mainWindow) {
          const point = screen.getCursorScreenPoint();
          const [width, height] = mainWindow.getSize();
          // Teleport to mouse position
          mainWindow.setPosition(Math.round(point.x - width / 2), Math.round(point.y - height / 2));
          mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send('summon-kiwi');
        }
      });
    } catch (err) {
      console.error('Failed to register shortcut', err);
    }
  }

  // 全域快捷鍵：Alt+T 一鍵開關待辦事項視窗
  const todoPrefs = readTodoWindowPrefs();
  if (todoPrefs.shortcut) {
    try {
      const todoAccelerator = toElectronAccelerator(todoPrefs.shortcut);
      globalShortcut.register(todoAccelerator, () => {
        openOrToggleTodoWindow({ toggle: true, focusQuickInput: true });
      });
    } catch (err) {
      console.error('Failed to register todo shortcut', err);
    }
  }
}

function shouldAutoOpenOnboarding() {
  try {
    if (fs.existsSync(petStatePath)) {
      const state = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
      if (state.onboardingCompleted) return false;
      const s = state.settings || {};
      if (s.apiKey && s.apiKey.trim()) return false;
      if (s.providerConfigs && typeof s.providerConfigs === 'object') {
        const hasAnyProviderKey = Object.values(s.providerConfigs).some(cfg => cfg && cfg.apiKey && cfg.apiKey.trim());
        if (hasAnyProviderKey) return false;
      }
    }
  } catch (_) {}
  return true;
}

function bringWindowToFront(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

function openGuideWindow(mode = 'features') {
  const safeMode = ['onboarding', 'features', 'bridges'].includes(mode) ? mode : 'features';
  if (guideWindow && !guideWindow.isDestroyed()) {
    bringWindowToFront(guideWindow);
    guideWindow.webContents.send('switch-guide-mode', safeMode);
    return;
  }
  guideWindow = new BrowserWindow({
    icon: path.join(__dirname, '../../assets/images/kiwi.png'),
    width: 720,
    height: 640,
    minWidth: 580,
    minHeight: 520,
    title: 'Wiki Wiki 新手導覽與功能介紹',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  guideWindow.loadFile(path.join(__dirname, '../views/guide/guide.html'), {
    query: { mode: safeMode }
  });
  guideWindow.once('ready-to-show', () => {
    if (guideWindow && !guideWindow.isDestroyed()) guideWindow.show();
  });
  guideWindow.on('closed', () => {
    // 若初次導覽被直接關閉，自動標記已完成避免每次啟動重複打擾
    if (safeMode === 'onboarding') {
      try {
        let state = {};
        if (fs.existsSync(petStatePath)) {
          state = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
        }
        if (!state.onboardingCompleted) {
          state.onboardingCompleted = true;
          fs.writeFileSync(petStatePath, JSON.stringify(state, null, 2), 'utf8');
        }
      } catch (_) {}
    }
    guideWindow = null;
  });
}

// Renderer 完成初始化後，關閉 Splash 顯示主視窗
ipcMain.once('app-ready', () => {
  closeSplashAndShowMain();
  if (shouldAutoOpenOnboarding()) {
    setTimeout(() => {
      openGuideWindow('onboarding');
    }, 650);
  }
});

app.whenReady().then(() => {
  createSplashWindow();
  registerGlobalShortcut();
  createWindow();

  let isAppQuitting = false;

  // ── 右鍵選單：預先建立隱藏視窗，每次關閉後立即在背景重建全新視窗，徹底避開 Windows 透明視窗 hide()->show() 的 DWM 二次閃爍 ──
  let contextMenuWin = null;
  let contextMenuReady = false;
  let contextMenuLastHideTime = 0;
  let lastContextMenuSize = { width: 184, height: 424 };
  let pendingMenuShow = null;
  let currentCompanionMode = 'daily';
  let agentHubWindow = null;

  const pkgMeta = (() => {
    try { return require('../../package.json'); } catch (_) { return { version: '1.0.0' }; }
  })();

  function getIntegrationsDir() {
    if (app.isPackaged) {
      const unpacked = path.join(process.resourcesPath, 'integrations');
      if (fs.existsSync(unpacked)) return unpacked;
    }
    return path.resolve(__dirname, '../../integrations');
  }

  function broadcastAgentHubState(snapshot, meta = {}) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('agent-hub-state', { snapshot, meta });
    }
    if (agentHubWindow && !agentHubWindow.isDestroyed()) {
      agentHubWindow.webContents.send('agent-hub-state', snapshot);
    }
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('agent-hub-state', snapshot);
    }
    if (guideWindow && !guideWindow.isDestroyed()) {
      guideWindow.webContents.send('agent-hub-state', snapshot);
    }
  }

  const agentHub = new AgentHub({
    appVersion: pkgMeta.version || '1.0.0',
    onStateChange: (snapshot, meta) => broadcastAgentHubState(snapshot, meta)
  });
  global.__agentHubInstance = agentHub;

  function readAgentHubSettings() {
    let enabled = true;
    let approvalEnabled = false;
    try {
      if (fs.existsSync(petStatePath)) {
        const st = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
        if (st?.settings && st.settings.enableAgentHub === false) enabled = false;
        if (st?.settings && st.settings.enableAgentHubApproval === true) approvalEnabled = true;
      }
    } catch (_) {}
    return { enabled, approvalEnabled };
  }

  async function syncAgentHubRunning(enabled, approvalEnabled) {
    try {
      if (approvalEnabled !== undefined) {
        agentHub.setRemoteApprovalEnabled(Boolean(approvalEnabled));
      }
      if (enabled) {
        if (!agentHub.isRunning) {
          await agentHub.start();
          broadcastAgentHubState(agentHub.getSnapshot());
        }
      } else if (agentHub.isRunning) {
        await agentHub.stop();
        broadcastAgentHubState(agentHub.getSnapshot());
      }
    } catch (err) {
      console.error('[AgentHub] Failed to sync running state:', err.message);
    }
  }

  const initHubCfg = readAgentHubSettings();
  syncAgentHubRunning(initHubCfg.enabled, initHubCfg.approvalEnabled);
  mainScheduler.register('main:agent-hub-ttl', () => agentHub.sweepTtl(), {
    intervalMs: 30000,
    description: '多 Agent 任務表 TTL 殭屍清理'
  });

  function openAgentHubWindow() {
    if (agentHubWindow && !agentHubWindow.isDestroyed()) {
      bringWindowToFront(agentHubWindow);
      return;
    }
    agentHubWindow = new BrowserWindow({
      width: 440,
      height: 540,
      minWidth: 360,
      minHeight: 400,
      title: 'Wiki Wiki 多代理任務看板',
      autoHideMenuBar: true,
      icon: path.join(__dirname, '../../assets/images/kiwi.png'),
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });
    agentHubWindow.loadFile(path.join(__dirname, '../views/agent_hub/agent_hub.html'));
    agentHubWindow.on('closed', () => {
      agentHubWindow = null;
    });
  }

  ipcMain.on('open-agent-hub', () => openAgentHubWindow());
  ipcMain.handle('agent-hub-get-snapshot', () => ({
    snapshot: agentHub.getSnapshot(),
    snippets: buildSetupSnippets({
      integrationsDir: getIntegrationsDir(),
      appVersion: pkgMeta.version || '1.0.0'
    })
  }));
  ipcMain.on('agent-hub-clear-task', (_e, key) => agentHub.clearTask(key));
  ipcMain.on('agent-hub-clear-completed', () => agentHub.clearCompleted());
  ipcMain.on('agent-hub-clear-all', () => agentHub.clearAll());
  ipcMain.on('agent-hub-demo', () => agentHub.emitDemoSequence());
  ipcMain.on('agent-hub-resolve-approval', (_e, payload = {}) => {
    if (!payload || !payload.approvalId) return;
    agentHub.resolveApproval(payload.approvalId, payload.decision || 'ask', payload.reason || '');
  });
  ipcMain.on('agent-hub-open-dir', (_e, target = 'root') => {
    const baseDir = getIntegrationsDir();
    const dir = target === 'antigravity'
      ? path.join(baseDir, 'antigravity-bridge')
      : target === 'codex'
        ? path.join(baseDir, 'codex-bridge')
        : baseDir;
    if (fs.existsSync(dir)) {
      shell.openPath(dir);
    }
  });

  const codexBridgeInstaller = require('../utils/codex_bridge_installer');

  ipcMain.handle('codex-bridge-status', (_event, opts = {}) => {
    return codexBridgeInstaller.getCodexBridgeStatus({
      integrationsDir: getIntegrationsDir(),
      electronExecPath: process.execPath,
      customNodePath: opts && opts.customNodePath ? opts.customNodePath : ''
    });
  });

  ipcMain.handle('codex-bridge-install', (_event, opts = {}) => {
    return codexBridgeInstaller.installCodexBridge({
      integrationsDir: getIntegrationsDir(),
      electronExecPath: process.execPath,
      enableConfigToml: opts?.enableConfigToml !== false,
      customNodePath: opts?.customNodePath || ''
    });
  });

  ipcMain.handle('codex-bridge-uninstall', (_event, opts = {}) => {
    return codexBridgeInstaller.uninstallCodexBridge({
      integrationsDir: getIntegrationsDir(),
      electronExecPath: process.execPath,
      restoreConfigToml: opts?.restoreConfigToml !== false
    });
  });

  ipcMain.handle('codex-bridge-pick-node', async (event) => {
    const parentWin = BrowserWindow.fromWebContents(event.sender);
    const filters = process.platform === 'win32'
      ? [
          { name: 'Node 執行檔 (node.exe)', extensions: ['exe'] },
          { name: '所有檔案', extensions: ['*'] }
        ]
      : [{ name: '所有檔案', extensions: ['*'] }];
    const res = await dialog.showOpenDialog(parentWin || undefined, {
      title: '選擇自訂 Node.js 執行檔（選填，留空則自動偵測或使用 Wiki Wiki 內建引擎）',
      properties: ['openFile'],
      filters
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  });

  ipcMain.on('companion-mode-updated', (_event, mode) => {
    currentCompanionMode = mode === 'focus' ? 'focus' : 'daily';
    if (contextMenuWin && !contextMenuWin.isDestroyed()) {
      contextMenuWin.webContents.send('companion-mode-sync', currentCompanionMode);
    }
  });

  function createContextMenuWin() {
    if (isAppQuitting) return;
    if (contextMenuWin && !contextMenuWin.isDestroyed()) return;

    const win = new BrowserWindow({
      width: lastContextMenuSize.width,
      height: lastContextMenuSize.height,
      show: false,             // 預先建立但隱藏
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      type: 'toolbar',
      resizable: false,
      movable: false,
      focusable: true,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });

    contextMenuWin = win;
    contextMenuReady = false;
    activeContextMenuWin = win;

    win.loadFile(path.join(__dirname, '../views/context_menu/menu.html'));
    win.setAlwaysOnTop(true, 'screen-saver', 2);

    win.once('ready-to-show', () => {
      if (contextMenuWin !== win || win.isDestroyed()) return;
      contextMenuReady = true;
      win.webContents.send('companion-mode-sync', currentCompanionMode);
      if (pendingMenuShow) {
        const bounds = pendingMenuShow;
        pendingMenuShow = null;
        win.setBounds(bounds);
        win.show();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('context-menu-visibility', true);
        }
      }
    });

    win.on('closed', () => {
      if (contextMenuWin === win) {
        contextMenuWin = null;
        activeContextMenuWin = null;
        contextMenuReady = false;
        pendingMenuShow = null;
        setTimeout(createContextMenuWin, 50);
      }
    });

    win.on('blur', () => {
      if (contextMenuWin === win && win.isVisible()) {
        hideContextMenu();
      }
    });
  }

  function hideContextMenu() {
    pendingMenuShow = null;
    const oldWin = contextMenuWin;
    if (!oldWin || oldWin.isDestroyed()) return;
    contextMenuWin = null;
    activeContextMenuWin = null;
    contextMenuReady = false;
    contextMenuLastHideTime = Date.now();
    try {
      if (oldWin.isVisible()) {
        oldWin.hide();
      }
      oldWin.destroy();
    } catch (_) {}
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('context-menu-visibility', false);
    }
    // 立即於背景預建下一個全新透明視窗，下次右鍵開啟與第一次一樣完全無閃爍
    setImmediate(() => {
      createContextMenuWin();
    });
  }

  // 啟動時就預建選單視窗（後台載入，右鍵時秒開）
  createContextMenuWin();

  ipcMain.on('show-context-menu', (event, screenX, screenY) => {
    if (Date.now() - contextMenuLastHideTime < 200) {
      return; // 防止連點時因 blur 隱藏後立刻又被觸發顯示
    }

    if (contextMenuWin && !contextMenuWin.isDestroyed() && contextMenuWin.isVisible()) {
      return;
    }

    // 取得滑鼠所在的螢幕（支援多螢幕）
    const display = screen.getDisplayNearestPoint({ x: screenX, y: screenY });
    const { x: dx, y: dy, width: dw, height: dh } = display.workArea;

    const estimatedW = lastContextMenuSize.width;
    const estimatedH = lastContextMenuSize.height;

    let x = screenX + 5;
    let y = screenY - 10;

    // 防止超出當前螢幕邊界
    if (x + estimatedW > dx + dw) x = screenX - estimatedW - 5;
    if (y + estimatedH > dy + dh) y = dy + dh - estimatedH - 10;
    if (x < dx) x = dx;
    if (y < dy) y = dy;

    const targetBounds = { x: Math.round(x), y: Math.round(y), width: estimatedW, height: estimatedH };

    if (!contextMenuWin || contextMenuWin.isDestroyed()) {
      pendingMenuShow = targetBounds;
      createContextMenuWin();
      return;
    }

    if (!contextMenuReady) {
      pendingMenuShow = targetBounds;
      return;
    }

    contextMenuWin.webContents.send('companion-mode-sync', currentCompanionMode);
    contextMenuWin.setBounds(targetBounds);
    contextMenuWin.show();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('context-menu-visibility', true);
    }
  });

  // 選單測量自己的尺寸後回報，讓視窗精確縮放
  ipcMain.on('menu-resize', (event, w, h) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;

    const newW = Math.ceil(w);
    const newH = Math.ceil(h);
    // 記憶主選單收合時的精確寬高，讓下次開啟直接定位不跳動
    if (newW <= 230 && newH >= 200) {
      lastContextMenuSize = { width: newW, height: newH };
    }
    const [curW, curH] = win.getSize();
    // 忽略高 DPI ±2px 捨入誤差，避免開啟瞬間二次重繪
    if (Math.abs(curW - newW) <= 2 && Math.abs(curH - newH) <= 2) return;
    const [curX, curY] = win.getPosition();

    const display = screen.getDisplayNearestPoint({ x: curX, y: curY });
    const { x: dx, y: dy, width: dw, height: dh } = display.workArea;

    let x = curX;
    let y = curY;
    if (x + newW > dx + dw) x = dx + dw - newW - 5;
    if (y + newH > dy + dh) y = dy + dh - newH - 5;
    if (x < dx) x = dx;
    if (y < dy) y = dy;

    win.setBounds({ x: Math.round(x), y: Math.round(y), width: newW, height: newH });
  });

  // 選單項目被點擊
  ipcMain.on('menu-item-clicked', (event, action) => {
    // 點擊後隱藏選單並收合子選單
    hideContextMenu();
    if (action === 'quit') {
      app.quit();
      return;
    }
    if (action !== 'cancel') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('menu-action', action);
      }
    }
  });


  ipcMain.on('open-history', () => {
    if (historyWin && !historyWin.isDestroyed()) {
      bringWindowToFront(historyWin);
      return;
    }
    historyWin = new BrowserWindow({
      icon: path.join(__dirname, '../../assets/images/kiwi.png'),
      width: 880,
      height: 720,
      minWidth: 560,
      minHeight: 500,
      title: 'Wiki Wiki 歷史對話紀錄',
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });
    historyWin.setMenu(null);
    historyWin.loadFile(path.join(__dirname, '../views/history/history.html'));
    historyWin.once('ready-to-show', () => historyWin.show());
    historyWin.on('closed', () => historyWin = null);
  });

  let inspectorWin = null;
  ipcMain.on('open-inspector', (event, data) => {
    if (inspectorWin && !inspectorWin.isDestroyed()) {
      bringWindowToFront(inspectorWin);
      inspectorWin.webContents.send('set-inspector-data', data);
      return;
    }
    inspectorWin = new BrowserWindow({
      icon: path.join(__dirname, '../../assets/images/kiwi.png'),
      width: 540,
      height: 680,
      minWidth: 420,
      minHeight: 450,
      title: 'Wiki Wiki Agent 檢閱板',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });
    inspectorWin.loadFile(path.join(__dirname, '../views/inspector/inspector.html'));
    inspectorWin.once('ready-to-show', () => {
      inspectorWin.show();
      inspectorWin.webContents.send('set-inspector-data', data);
    });
    inspectorWin.on('closed', () => { inspectorWin = null; });
  });

  // 即時動態同步檢閱板推理過程
  ipcMain.on('update-inspector-live', (event, data) => {
    if (inspectorWin && !inspectorWin.isDestroyed()) {
      inspectorWin.webContents.send('set-inspector-data', data);
    }
  });

  // 檢閱板內的代理核准卡片按鈕（允許 / 拒絕 / 其他）轉送至主視窗處理
  ipcMain.on('agent-approval-action', (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('agent-approval-action', payload);
    }
  });

  // 檢閱板底部直接追問與開啟新話題轉送至主視窗
  ipcMain.on('inspector-send-message', (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('inspector-send-message', payload);
    }
  });

  ipcMain.on('inspector-new-topic', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('inspector-new-topic');
    }
  });

  ipcMain.on('inspector-set-mode', (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('inspector-set-mode', payload);
    }
  });

  ipcMain.on('inspector-cancel-generation', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('inspector-cancel-generation');
    }
  });

  ipcMain.on('inspector-revert-turn', (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('inspector-revert-turn', payload);
    }
  });

  // 歷史視窗點擊「接續此對話」：載入該話題上下文回主對話框並聚焦
  ipcMain.on('history-resume-session', (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.webContents.send('history-resume-session', payload);
    }
  });

  // 歷史視窗匯出單段話題為 Markdown (.md) 檔
  ipcMain.handle('history-export-markdown', async (event, { suggestedName, content } = {}) => {
    const parentWin = BrowserWindow.fromWebContents(event.sender);
    const safeName = String(suggestedName || 'wiki-wiki-chat.md')
      .replace(/[<>:"/\\|?*]+/g, '_')
      .slice(0, 80);
    const res = await dialog.showSaveDialog(parentWin || undefined, {
      title: '匯出對話紀錄為 Markdown',
      defaultPath: safeName.endsWith('.md') ? safeName : `${safeName}.md`,
      filters: [
        { name: 'Markdown 文件 (*.md)', extensions: ['md'] },
        { name: '所有檔案 (*.*)', extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      fs.writeFileSync(res.filePath, String(content || ''), 'utf8');
      return { ok: true, filePath: res.filePath };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.on('open-alarm', () => {
    if (alarmWin && !alarmWin.isDestroyed()) {
      bringWindowToFront(alarmWin);
      return;
    }
    alarmWin = new BrowserWindow({
      icon: path.join(__dirname, '../../assets/images/kiwi.png'),
      width: 540,
      height: 720,
      minWidth: 480,
      minHeight: 650,
      title: 'Wiki Wiki 鬧鐘排程',
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });
    alarmWin.setMenu(null);
    alarmWin.loadFile(path.join(__dirname, '../views/alarm/alarm.html'));
    alarmWin.once('ready-to-show', () => alarmWin.show());
    alarmWin.on('closed', () => alarmWin = null);
  });

  ipcMain.on('open-todo', () => {
    openOrToggleTodoWindow({ toggle: false, focusQuickInput: true });
  });

  ipcMain.on('todo-set-always-on-top', (_event, pinned) => {
    if (todoWin && !todoWin.isDestroyed()) {
      todoWin.setAlwaysOnTop(Boolean(pinned), 'floating');
    }
  });

  ipcMain.on('todo-set-mini-mode', (_event, isMini) => {
    if (!todoWin || todoWin.isDestroyed()) return;
    const mini = Boolean(isMini);
    if (mini) {
      const [w, h] = todoWin.getSize();
      if (w >= 420 && h >= 480) {
        todoNormalBounds = { width: w, height: h };
      }
      todoWin.setMinimumSize(270, 300);
      todoWin.setSize(320, 420, true);
    } else {
      todoWin.setMinimumSize(460, 540);
      todoWin.setSize(
        Math.max(460, todoNormalBounds.width || 540),
        Math.max(540, todoNormalBounds.height || 680),
        true
      );
    }
  });

  ipcMain.on('open-outfit', () => {
    if (outfitWin && !outfitWin.isDestroyed()) {
      bringWindowToFront(outfitWin);
      return;
    }
    outfitWin = new BrowserWindow({
      icon: path.join(__dirname, '../../assets/images/kiwi.png'),
      width: 430,
      height: 640,
      title: 'Wiki Wiki 的衣櫥',
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });
    outfitWin.setMenu(null);
    outfitWin.loadFile(path.join(__dirname, '../views/outfit/outfit.html'));
    outfitWin.once('ready-to-show', () => outfitWin.show());
    outfitWin.on('closed', () => {
      outfitWin = null;
      if (mainWindow) mainWindow.webContents.send('outfit-closed');
    });
  });

  // Relay IPC events for outfit changes
  ipcMain.on('update-outfit', (event, data) => {
    if (mainWindow) mainWindow.webContents.send('update-outfit', data);
  });

  ipcMain.on('outfit-preview-action', (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('outfit-preview-action', payload);
    }
  });

  ipcMain.on('get-cursor-pos', (event) => {
    const point = screen.getCursorScreenPoint();
    const cursorDisplay = screen.getDisplayNearestPoint(point);
    const win = BrowserWindow.fromWebContents(event.sender);
    let windowDisplay = null;
    let windowBounds = null;
    if (win && !win.isDestroyed()) {
      try {
        windowBounds = win.getBounds();
        windowDisplay = screen.getDisplayNearestPoint({ x: windowBounds.x + 160, y: windowBounds.y + 450 });
      } catch { }
    }
    event.returnValue = {
      x: point.x,
      y: point.y,
      windowBounds,
      displayBounds: cursorDisplay ? cursorDisplay.bounds : null,
      displayWorkArea: cursorDisplay ? cursorDisplay.workArea : null,
      windowWorkArea: windowDisplay ? windowDisplay.workArea : null,
      cursorDisplayId: cursorDisplay ? cursorDisplay.id : null,
      windowDisplayId: windowDisplay ? windowDisplay.id : null
    };
  });

  let laserOverlayWindows = [];

  function createLaserOverlayWindows() {
    closeLaserOverlayWindows();
    const displays = screen.getAllDisplays();

    laserOverlayWindows = displays.map((display) => {
      const win = new BrowserWindow({
        icon: path.join(__dirname, '../../assets/images/kiwi.png'),
        width: display.bounds.width,
        height: display.bounds.height,
        x: display.bounds.x,
        y: display.bounds.y,
        transparent: true,
        frame: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        focusable: false,
        webPreferences: {
          nodeIntegration: true,
          contextIsolation: false
        }
      });

      win.setIgnoreMouseEvents(true, { forward: true });
      win.setAlwaysOnTop(true, 'screen-saver');
      win.loadFile(path.join(__dirname, '../views/main/laser_overlay.html'));
      return win;
    });
  }

  function closeLaserOverlayWindows() {
    laserOverlayWindows.forEach(win => {
      try {
        if (win && !win.isDestroyed()) win.close();
      } catch (e) { }
    });
    laserOverlayWindows = [];
  }

  ipcMain.on('toggle-laser-overlay', (event, enable) => {
    if (enable) {
      createLaserOverlayWindows();
    } else {
      closeLaserOverlayWindows();
    }
  });

  // ── 🎾 追球小遊戲全螢幕透明彈射視窗 ──
  let ballOverlayWin = null;

  function closeBallOverlayWindow() {
    if (ballOverlayWin && !ballOverlayWin.isDestroyed()) {
      try { ballOverlayWin.close(); } catch (e) {}
    }
    ballOverlayWin = null;
  }

  function createBallOverlayWindow(spawn = {}) {
    closeBallOverlayWindow();
    const targetDisplay = (mainWindow && !mainWindow.isDestroyed())
      ? screen.getDisplayMatching(mainWindow.getBounds())
      : screen.getPrimaryDisplay();

    const { x, y, width, height } = targetDisplay.bounds;
    ballOverlayWin = new BrowserWindow({
      icon: path.join(__dirname, '../../assets/images/kiwi.png'),
      x,
      y,
      width,
      height,
      transparent: true,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      hasShadow: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });

    ballOverlayWin.setIgnoreMouseEvents(true, { forward: true });
    ballOverlayWin.setAlwaysOnTop(true, 'screen-saver');
    ballOverlayWin.loadFile(path.join(__dirname, '../views/main/ball_overlay.html'));
    ballOverlayWin.webContents.once('did-finish-load', () => {
      if (ballOverlayWin && !ballOverlayWin.isDestroyed()) {
        ballOverlayWin.webContents.send('ball-overlay-init', {
          displayX: x,
          displayY: y,
          screenX: spawn.screenX,
          screenY: spawn.screenY
        });
      }
    });
    ballOverlayWin.on('closed', () => { ballOverlayWin = null; });
  }

  ipcMain.on('toggle-ball-overlay', (_event, enable, spawn) => {
    if (enable) {
      createBallOverlayWindow(spawn || {});
    } else {
      closeBallOverlayWindow();
    }
  });

  ipcMain.on('ball-overlay-ignore-mouse', (_event, ignore) => {
    if (!ballOverlayWin || ballOverlayWin.isDestroyed()) return;
    if (ignore) {
      ballOverlayWin.setIgnoreMouseEvents(true, { forward: true });
    } else {
      ballOverlayWin.setIgnoreMouseEvents(false);
    }
  });

  ipcMain.on('ball-game-event', (_event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ball-game-event', payload);
    }
  });

  ipcMain.on('ball-overlay-command', (_event, cmd) => {
    if (ballOverlayWin && !ballOverlayWin.isDestroyed()) {
      ballOverlayWin.webContents.send('ball-overlay-command', cmd);
    }
  });

  // 動態監聽螢幕插拔與解析度改變，自動重構多螢幕 Overlay 視窗
  screen.on('display-added', () => {
    if (laserOverlayWindows.length > 0) createLaserOverlayWindows();
  });
  screen.on('display-removed', () => {
    if (laserOverlayWindows.length > 0) createLaserOverlayWindows();
  });
  screen.on('display-metrics-changed', () => {
    if (laserOverlayWindows.length > 0) createLaserOverlayWindows();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('display-metrics-changed');
    }
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('display-metrics-changed');
    }
  });

  ipcMain.on('update-outfit-pos', (event, data) => {
    if (mainWindow) mainWindow.webContents.send('update-outfit-pos', data);
  });

  ipcMain.on('outfit-pos-updated', (event, data) => {
    if (outfitWin) outfitWin.webContents.send('outfit-pos-updated', data);
  });

  let settingsWindowReady = false;
  let showSettingsWhenReady = false;
  let settingsPrewarmTimer = null;

  function scheduleSettingsPrewarm(delayMs = 300) {
    if (settingsPrewarmTimer) {
      clearTimeout(settingsPrewarmTimer);
      settingsPrewarmTimer = null;
    }
    settingsPrewarmTimer = setTimeout(() => {
      settingsPrewarmTimer = null;
      if (!isAppQuitting && (!settingsWindow || settingsWindow.isDestroyed())) {
        ensureSettingsWindow({ showWhenReady: false });
      }
    }, delayMs);
  }

  function ensureSettingsWindow({ showWhenReady = false } = {}) {
    if (settingsPrewarmTimer) {
      clearTimeout(settingsPrewarmTimer);
      settingsPrewarmTimer = null;
    }

    if (settingsWindow && !settingsWindow.isDestroyed()) {
      if (showWhenReady) {
        if (settingsWindow.isVisible()) {
          bringWindowToFront(settingsWindow);
        } else if (settingsWindowReady) {
          // 預熱完成且從未 hide() 過的新視窗：先同步最新磁碟狀態到暫存草稿，再秒開
          settingsWindow.webContents.send('reload-data');
          settingsWindow.show();
        } else {
          showSettingsWhenReady = true;
        }
      }
      return;
    }

    settingsWindowReady = false;
    showSettingsWhenReady = showWhenReady;
    let savedTheme = 'kiwi';
    try {
      if (fs.existsSync(petStatePath)) {
        const parsed = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
        if (parsed && parsed.settings && parsed.settings.theme) {
          savedTheme = parsed.settings.theme;
        }
      }
    } catch (_) {}
    const activeThemeMeta = getThemeMeta(savedTheme);
    settingsWindow = new BrowserWindow({
      icon: path.join(__dirname, '../../assets/images/kiwi.png'),
      width: 480,
      height: 580,
      minWidth: 420,
      minHeight: 500,
      title: 'Wiki Wiki 設定中心',
      backgroundColor: activeThemeMeta.windowBg || '#f8fafc',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });
    settingsWindow.loadFile(path.join(__dirname, '../views/settings/settings.html'));
    settingsWindow.once('ready-to-show', () => {
      settingsWindowReady = true;
      if (showSettingsWhenReady && settingsWindow && !settingsWindow.isDestroyed()) {
        showSettingsWhenReady = false;
        settingsWindow.show();
      }
    });
    // 關閉時正常銷毀視窗，並在背景預熱一個全新視窗：
    // 避開 Windows Electron hide()->show() 的 DWM 表面重建閃爍，同時維持每次開啟皆秒開！
    settingsWindow.on('closed', () => {
      settingsWindow = null;
      settingsWindowReady = false;
      showSettingsWhenReady = false;
      // 若設定視窗未套用即關閉，還原主程序與主視窗的暫存預覽狀態
      restoreCommittedMainSettings();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('preview-settings-cancel');
        mainWindow.webContents.send('settings-closed');
      }
      if (!isAppQuitting) {
        scheduleSettingsPrewarm(300);
      }
    });
  }

  // 主視窗啟動後背景預熱設定視窗，讓第一次點擊設定也能秒開
  scheduleSettingsPrewarm(1500);

  app.on('before-quit', () => {
    isAppQuitting = true;
    if (settingsPrewarmTimer) {
      clearTimeout(settingsPrewarmTimer);
      settingsPrewarmTimer = null;
    }
  });

  ipcMain.on('open-settings', (_event, opts = null) => {
    ensureSettingsWindow({ showWhenReady: true });
    if (opts && opts.focusSection && settingsWindow && !settingsWindow.isDestroyed()) {
      const sendFocus = () => {
        if (settingsWindow && !settingsWindow.isDestroyed()) {
          settingsWindow.webContents.send('settings-focus-section', opts.focusSection);
        }
      };
      if (settingsWindowReady) {
        setTimeout(sendFocus, 80);
      } else {
        settingsWindow.once('ready-to-show', () => setTimeout(sendFocus, 120));
      }
    }
  });

  ipcMain.on('open-guide', (event, mode = 'features') => {
    openGuideWindow(mode);
  });

  ipcMain.on('onboarding-completed', (event, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('onboarding-completed', payload);
    }
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('reload-data');
    }
  });

  ipcMain.on('toggle-bed-edit', (event, isEditing) => {
    if (mainWindow) mainWindow.webContents.send('toggle-bed-edit', isEditing);
  });

  function broadcastTheme(themeId) {
    const resolved = resolveThemeId(themeId);
    BrowserWindow.getAllWindows().forEach((win) => {
      if (win && !win.isDestroyed() && win.webContents) {
        try {
          win.webContents.send('theme-changed', resolved);
        } catch (_) {}
      }
    });
  }

  function restoreCommittedMainSettings() {
    let topmostChanged = false;
    if (keepAboveFullscreenEnabled !== committedKeepAboveFullscreen) {
      keepAboveFullscreenEnabled = committedKeepAboveFullscreen;
      topmostChanged = true;
    }
    if (topmostIgnoreSnippingCapture !== committedTopmostIgnoreSnippingCapture) {
      topmostIgnoreSnippingCapture = committedTopmostIgnoreSnippingCapture;
      topmostChanged = true;
    }
    if (JSON.stringify(topmostIgnoreRules) !== JSON.stringify(committedTopmostIgnoreRules)) {
      topmostIgnoreRules = committedTopmostIgnoreRules.map((r) => ({ ...r }));
      topmostChanged = true;
    }
    if (topmostChanged) {
      applyMainWindowTopmost({ forceSilentRaise: false });
      syncTopmostWatcher();
    }
    broadcastTheme(committedTheme);
  }

  ipcMain.on('settings-changed', (event, settingsData) => {
    let topmostChanged = false;
    if (settingsData && settingsData.keepAboveFullscreen !== undefined) {
      committedKeepAboveFullscreen = Boolean(settingsData.keepAboveFullscreen);
      keepAboveFullscreenEnabled = committedKeepAboveFullscreen;
      topmostChanged = true;
    }
    if (settingsData && settingsData.topmostIgnoreSnippingCapture !== undefined) {
      committedTopmostIgnoreSnippingCapture = Boolean(settingsData.topmostIgnoreSnippingCapture);
      topmostIgnoreSnippingCapture = committedTopmostIgnoreSnippingCapture;
      topmostChanged = true;
    }
    if (settingsData && Array.isArray(settingsData.topmostIgnoreRules)) {
      committedTopmostIgnoreRules = normalizeTopmostIgnoreRules(settingsData.topmostIgnoreRules);
      topmostIgnoreRules = committedTopmostIgnoreRules.map((r) => ({ ...r }));
      topmostChanged = true;
    }
    if (topmostChanged) {
      applyMainWindowTopmost({ forceSilentRaise: false });
      syncTopmostWatcher();
    }
    if (settingsData && settingsData.theme) {
      committedTheme = settingsData.theme;
      broadcastTheme(committedTheme);
    }
    if (settingsData && (settingsData.enableAgentHub !== undefined || settingsData.enableAgentHubApproval !== undefined)) {
      const nextEnabled = settingsData.enableAgentHub !== undefined ? Boolean(settingsData.enableAgentHub) : agentHub.isRunning;
      const nextApproval = settingsData.enableAgentHubApproval !== undefined ? Boolean(settingsData.enableAgentHubApproval) : agentHub.enableRemoteApproval;
      syncAgentHubRunning(nextEnabled, nextApproval);
    }
    registerGlobalShortcut();
    if (mainWindow) mainWindow.webContents.send('update-settings', settingsData);
  });

  ipcMain.on('settings-preview', (event, settingsData) => {
    let topmostChanged = false;
    if (settingsData && settingsData.keepAboveFullscreen !== undefined) {
      keepAboveFullscreenEnabled = Boolean(settingsData.keepAboveFullscreen);
      topmostChanged = true;
    }
    if (settingsData && settingsData.topmostIgnoreSnippingCapture !== undefined) {
      topmostIgnoreSnippingCapture = Boolean(settingsData.topmostIgnoreSnippingCapture);
      topmostChanged = true;
    }
    if (settingsData && Array.isArray(settingsData.topmostIgnoreRules)) {
      topmostIgnoreRules = normalizeTopmostIgnoreRules(settingsData.topmostIgnoreRules);
      topmostChanged = true;
    }
    if (topmostChanged) {
      applyMainWindowTopmost({ forceSilentRaise: false });
      syncTopmostWatcher();
    }
    if (settingsData && settingsData.theme) {
      broadcastTheme(settingsData.theme);
    }
    if (mainWindow) mainWindow.webContents.send('preview-settings', settingsData);
  });

  ipcMain.on('settings-preview-cancel', () => {
    restoreCommittedMainSettings();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('preview-settings-cancel');
    }
  });

  ipcMain.on('trigger-monologue-now', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('trigger-monologue-now');
    }
  });

  ipcMain.on('preview-pet-pose', (_event, poseKey) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('preview-pet-pose', poseKey);
    }
  });

  ipcMain.on('test-water-reminder', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('test-water-reminder');
    }
  });

  ipcMain.on('settings-dragged', (event, settingsData) => {
    if (settingsWindow) settingsWindow.webContents.send('update-settings-ui', settingsData);
  });

  ipcMain.on('request-close-confirm', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    dialog.showMessageBox(win, {
      type: 'question',
      title: '關閉 Wiki Wiki',
      message: '確定要關閉奇異鳥小助手嗎？',
      buttons: ['確定關閉', '取消'],
      defaultId: 1,
      cancelId: 1
    }).then(result => {
      if (result.response === 0) {
        app.quit();
      }
    });
  });

  ipcMain.on('alarms-changed', () => {
    if (alarmWin) alarmWin.webContents.send('reload-data');
    if (mainWindow) mainWindow.webContents.send('reload-data');
  });

  ipcMain.on('alarm-enabled-notify', (event, alarm) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('alarm-enabled-notify', alarm);
    }
  });

  ipcMain.on('todo-start-focus', (_event, payload = {}) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('todo-start-focus', payload);
    }
  });

  ipcMain.on('todo-completed-reward', (_event, payload = {}) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('todo-completed-reward', payload);
    }
  });

  ipcMain.on('pet-state-changed', () => {
    if (todoWin) todoWin.webContents.send('reload-data');
    if (mainWindow) mainWindow.webContents.send('reload-data');
    if (settingsWindow) settingsWindow.webContents.send('reload-data');
  });

  // 僅即時同步陪伴統計與成就進度至設定中心（絕不重置未儲存的設定草稿）
  ipcMain.on('stats-updated', (_event, payload) => {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.webContents.send('stats-updated', payload);
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });


  if (app.isPackaged) {
    isManualCheck = false;
    setTimeout(() => {
      try {
        autoUpdater.checkForUpdates().catch(() => {});
      } catch (e) { }
    }, 5000);
  }
});

let isManualCheck = false;
autoUpdater.autoDownload = false;

ipcMain.on('check-update-manual', () => {
  isManualCheck = true;
  try {
    autoUpdater.checkForUpdates().then(result => {
      if (result === null) {
        // App is not packed
        dialog.showMessageBox({
          type: 'info',
          title: '檢查更新 (開發模式)',
          message: '目前處於開發模式，已自動跳過更新檢查。若要測試更新功能，請先執行打包 (npm run dist)。',
          buttons: ['確定']
        });
        if (settingsWindow) settingsWindow.webContents.send('update-check-done');
      }
    }).catch(err => {
      dialog.showErrorBox('檢查更新失敗', err.toString());
      if (settingsWindow) settingsWindow.webContents.send('update-check-done');
    });
  } catch (e) {
    dialog.showErrorBox('檢查更新發生錯誤', e.toString());
    if (settingsWindow) settingsWindow.webContents.send('update-check-done');
  }
});

autoUpdater.on('update-available', (info) => {
  const version = info.version;
  let state = {};
  if (fs.existsSync(petStatePath)) {
    try { state = JSON.parse(fs.readFileSync(petStatePath, 'utf8')); } catch (e) { }
  }

  if (!isManualCheck) {
    if (state.skippedVersion === version) return;
    const today = new Date().toISOString().split('T')[0];
    if (state.snoozedVersion === version && state.snoozeDate === today) return;
  }

  dialog.showMessageBox({
    type: 'info',
    title: '檢查更新',
    message: `發佈了新版本 v${version}！`,
    detail: (info.releaseNotes || '修復了一些 Bug，並帶來了新功能！').toString().replace(/<[^>]*>?/gm, ''),
    buttons: ['更新', '下次提醒', '跳過這個版本'],
    defaultId: 0,
    cancelId: 1
  }).then(result => {
    if (result.response === 0) {
      autoUpdater.downloadUpdate();
      if (mainWindow) mainWindow.webContents.send('show-update-progress', { text: '🚀 準備下載新版本更新...' });
    } else if (result.response === 1) {
      state.snoozedVersion = version;
      state.snoozeDate = new Date().toISOString().split('T')[0];
      fs.writeFileSync(petStatePath, JSON.stringify(state, null, 2), 'utf8');
    } else if (result.response === 2) {
      state.skippedVersion = version;
      fs.writeFileSync(petStatePath, JSON.stringify(state, null, 2), 'utf8');
    }
    if (settingsWindow) settingsWindow.webContents.send('update-check-done');
  });
});

autoUpdater.on('update-not-available', () => {
  if (isManualCheck) {
    dialog.showMessageBox({
      type: 'info',
      title: '檢查更新',
      message: '目前已是最新版本！',
      buttons: ['確定']
    });
    if (settingsWindow) settingsWindow.webContents.send('update-check-done');
  }
});

autoUpdater.on('download-progress', (progressObj) => {
  const percent = Math.round(progressObj.percent);
  const speedMB = (progressObj.bytesPerSecond / 1024 / 1024).toFixed(1);
  if (mainWindow) {
    mainWindow.webContents.send('show-update-progress', {
      percent,
      speed: `${speedMB} MB/s`
    });
  }
});

autoUpdater.on('error', (err) => {
  if (mainWindow) {
    mainWindow.webContents.send('show-update-progress', {
      text: '❌ 更新下載失敗，請稍後再試。'
    });
  }
  if (isManualCheck) {
    dialog.showErrorBox('檢查更新失敗', err.toString());
    if (settingsWindow) settingsWindow.webContents.send('update-check-done');
  }
});

autoUpdater.on('update-downloaded', () => {
  if (mainWindow) {
    mainWindow.webContents.send('show-update-progress', {
      text: '🎉 新版本下載完成！<br>即將自動安裝並重啟...'
    });
  }

  dialog.showMessageBox({
    type: 'info',
    title: '更新完成',
    message: '新版本下載完成！點擊「確定」將立刻關閉並安裝新版本。',
    buttons: ['確定並安裝']
  }).then(() => {
    autoUpdater.quitAndInstall(false, true);
  });
});

// --- 本機高階 CLI 代理委託與對話截圖快取 IPC ---
const cliAgentDelegator = require('../services/cli_agent_delegator');
const chatImageStore = require('../utils/chat_image_store');

ipcMain.handle('chat-images-save', (_event, dataUrls = []) => {
  return chatImageStore.saveChatImages(dataUrls);
});

ipcMain.handle('chat-images-stats', () => {
  return chatImageStore.getChatImageCacheStats();
});

ipcMain.handle('chat-images-clear', () => {
  return chatImageStore.clearChatImageCache();
});

ipcMain.handle('cli-agent-detect', async (_event, options = {}) => {
  return cliAgentDelegator.detectAgents(undefined, options || {});
});

ipcMain.handle('cli-agent-pick-binary', async (event) => {
  const parentWin = BrowserWindow.fromWebContents(event.sender);
  const filters = process.platform === 'win32'
    ? [
        { name: '執行檔 (*.exe, *.cmd, *.bat)', extensions: ['exe', 'cmd', 'bat'] },
        { name: '所有檔案', extensions: ['*'] }
      ]
    : [{ name: '所有檔案', extensions: ['*'] }];
  const res = await dialog.showOpenDialog(parentWin || undefined, {
    title: '選擇高階代理 CLI 執行檔（例如 codex.exe / agy.cmd）',
    properties: ['openFile'],
    filters
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return null;
  }
  return res.filePaths[0];
});

ipcMain.handle('cli-agent-pick-workdir', async (event) => {
  const parentWin = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(parentWin || undefined, {
    title: '選擇高階代理預設工作目錄',
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return null;
  }
  return res.filePaths[0];
});

ipcMain.handle('cli-agent-test', async (_event, options = {}) => {
  const cfg = cliAgentDelegator.resolveDelegationConfig({
    ...options,
    enableHighTierAgent: true
  });
  return cliAgentDelegator.runDelegatedTask({
    agentId: cfg.highTierAgent,
    prompt: '請只回覆「OK」兩個英文字母，不要加上任何其他文字。',
    workdir: cfg.highTierWorkdir,
    sandboxMode: 'read-only',
    effort: 'low',
    model: cfg.highTierModel,
    binaryPath: cfg.highTierBinaryPath,
    timeoutMs: 60000
  });
});

ipcMain.handle('cli-agent-delegate', async (event, payload = {}) => {
  const cfg = cliAgentDelegator.resolveDelegationConfig({
    ...(payload.settings || {}),
    enableHighTierAgent: true
  });
  const delegatedWorkdir = payload.workdir !== undefined ? payload.workdir : cfg.highTierWorkdir;
  const prompt = cliAgentDelegator.buildDelegationPrompt({
    userMessage: payload.userMessage || '',
    personaInstruction: payload.personaInstruction || '',
    recentContext: payload.recentContext || [],
    workdir: delegatedWorkdir
  });

  // 優先使用已儲存於 chat_images 的壓縮圖檔，否則降級將 DataURL 寫入暫存檔並在結束後清理
  const persistedImagePaths = [];
  if (Array.isArray(payload.imageFiles) && payload.imageFiles.length > 0) {
    payload.imageFiles.slice(0, 3).forEach((name) => {
      const p = chatImageStore.resolveChatImagePath(name);
      if (p && fs.existsSync(p)) persistedImagePaths.push(p);
    });
  }

  const tempImagePaths = [];
  if (persistedImagePaths.length === 0 && Array.isArray(payload.images) && payload.images.length > 0) {
    const tmpDir = require('os').tmpdir();
    payload.images.slice(0, 3).forEach((dataUrl, idx) => {
      if (typeof dataUrl !== 'string') return;
      const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
      if (!m) return;
      const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
      const filePath = path.join(tmpDir, `wiki-wiki-paste-${Date.now()}-${idx}.${ext}`);
      try {
        fs.writeFileSync(filePath, Buffer.from(m[2], 'base64'));
        tempImagePaths.push(filePath);
      } catch (_) {}
    });
  }

  const allImagePaths = persistedImagePaths.length > 0 ? persistedImagePaths : tempImagePaths;

  const delegatedAgent = payload.agentId || cfg.highTierAgent || 'codex';
  const delegatedTaskId = `wiki-cli-${Date.now()}`;
  const hubRef = global.__agentHubInstance;

  if (hubRef) {
    hubRef.ingestEvent({
      protocolVersion: PROTOCOL_VERSION,
      agent: 'internal',
      sessionId: delegatedTaskId,
      taskId: delegatedTaskId,
      status: AGENT_STATUS.RUNNING,
      toolName: delegatedAgent,
      summary: `Wiki Wiki 委派 ${delegatedAgent}：${String(prompt || '').slice(0, 60)}`,
      cwd: delegatedWorkdir
    });
  }

  try {
    const result = await cliAgentDelegator.runDelegatedTask({
      agentId: delegatedAgent,
      prompt,
      workdir: delegatedWorkdir,
      sandboxMode: cfg.highTierSandbox,
      effort: cfg.highTierEffort,
      model: cfg.highTierModel,
      binaryPath: cfg.highTierBinaryPath,
      imagePaths: allImagePaths,
      timeoutMs: payload.timeoutMs || 120000,
      onProgress: (progress) => {
        try {
          if (event && event.sender && !event.sender.isDestroyed()) {
            event.sender.send('cli-agent-progress', {
              taskId: delegatedTaskId,
              agentId: delegatedAgent,
              ...progress
            });
          }
        } catch (_) {}
        if (hubRef && progress && progress.label) {
          hubRef.ingestEvent({
            protocolVersion: PROTOCOL_VERSION,
            agent: 'internal',
            sessionId: delegatedTaskId,
            taskId: delegatedTaskId,
            status: AGENT_STATUS.RUNNING,
            toolName: delegatedAgent,
            summary: `${progress.icon || '✨'} ${progress.label}`,
            cwd: delegatedWorkdir
          });
        }
      }
    });
    if (hubRef) {
      hubRef.ingestEvent({
        protocolVersion: PROTOCOL_VERSION,
        agent: 'internal',
        sessionId: delegatedTaskId,
        taskId: delegatedTaskId,
        status: result && result.ok === false ? AGENT_STATUS.ERROR : AGENT_STATUS.COMPLETED,
        toolName: delegatedAgent,
        summary: result && result.ok === false
          ? `委派失敗：${result.error || '執行異常'}`
          : `委派 ${delegatedAgent} 任務完成`,
        cwd: delegatedWorkdir
      });
    }
    return result;
  } catch (err) {
    if (hubRef) {
      hubRef.ingestEvent({
        protocolVersion: PROTOCOL_VERSION,
        agent: 'internal',
        sessionId: delegatedTaskId,
        taskId: delegatedTaskId,
        status: AGENT_STATUS.ERROR,
        toolName: delegatedAgent,
        summary: `委派例外：${err.message}`,
        cwd: delegatedWorkdir
      });
    }
    throw err;
  } finally {
    tempImagePaths.forEach((p) => {
      try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
    });
  }
});

ipcMain.on('cli-agent-cancel', () => {
  cliAgentDelegator.cancelCurrentTask();
});

ipcMain.handle('scheduler-list-main', () => {
  return mainScheduler.list();
});

app.on('will-quit', () => {
  mainScheduler.stopAll();
  if (mainForegroundWatcher) {
    mainForegroundWatcher.stop();
  }
  if (global.__agentHubInstance) {
    global.__agentHubInstance.stop();
  }
  cliAgentDelegator.cancelCurrentTask();
  globalShortcut.unregisterAll();
  if (!app.isPackaged) {
    cleanupCurrentDevInstance({ pidFilePath: devPidPath, pid: process.pid });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
