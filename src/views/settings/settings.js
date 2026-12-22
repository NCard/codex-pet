const { ipcRenderer, shell, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const {
  petStatePath: statePath,
  dataDir,
  logDir,
  historyPath,
  usagePath
} = require('../../utils/paths');
const { getUsageSummary, loadUsageData, resetUsageData } = require('../../utils/usage_tracker');
const modelCache = require('../../utils/model_cache');
const cryptoUtils = require('../../utils/crypto_utils');
const { getScenarioPreset } = require('../../utils/scenarios');
const { getAdaptiveChatSize, resolveChatSize } = require('../../utils/chat_sizing');
const { playAlarmChirp, playHourlyChime } = require('../../utils/audio');
const { resolveThemeId } = require('../../utils/themes');
const { createDefaultSettings, normalizeShortcutDisplay } = require('../../utils/default_settings');
const { normalizeTopmostIgnoreRules, TOPMOST_RULE_PRESETS } = require('../../utils/topmost_rules');
const { calculateRecommendedWaterMl, normalizeWaterLog, getLocalDateKey } = require('../../utils/wellness_tracker');
const {
  normalizeCompanionStats,
  evaluateAchievements,
  computeLevelProgress,
  formatActiveDuration
} = require('../../utils/companion_stats');
const { hydrateUiIcons, getUiIconSvg } = require('../../utils/ui_icons');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });
const { AIProviderFactory } = require('../../services/ai_provider');

hydrateUiIcons(document);

// 預設設定（引用單一真相來源 src/utils/default_settings.js）
const defaultSettings = createDefaultSettings();

function cloneSettingsObject(obj) {
  try {
    return JSON.parse(JSON.stringify(obj || {}));
  } catch (_) {
    return { ...(obj || {}) };
  }
}

let petState = {};
let committedSettings = { ...defaultSettings };
let draftSettings = { ...defaultSettings };
let isDirty = false;
let isBedEditing = false;
let pendingClose = false;
let workingProviderConfigs = {};
let activeProviderId = 'gemini';
let workingTopmostIgnoreRules = [];

function loadCommittedStateFromDisk() {
  try {
    if (fs.existsSync(statePath)) {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        petState = parsed;
      }
    }
  } catch (e) {
    console.error('Error reading state:', e);
  }
  if (!petState.settings || typeof petState.settings !== 'object') {
    petState.settings = { ...defaultSettings };
  }
  if (petState.settings.summonShortcut) {
    petState.settings.summonShortcut = normalizeShortcutDisplay(petState.settings.summonShortcut);
  }
  committedSettings = cloneSettingsObject(petState.settings);
  draftSettings = cloneSettingsObject(committedSettings);
  petState.settings = draftSettings;
}

loadCommittedStateFromDisk();

const els = {
  theme: document.getElementById('setting-theme'),
  petScale: document.getElementById('setting-petScale'),
  enablePetShadow: document.getElementById('setting-enablePetShadow'),
  enableSpriteAnim: document.getElementById('setting-enableSpriteAnim'),
  keepAboveFullscreen: document.getElementById('setting-keepAboveFullscreen'),
  topmostIgnoreSnippingCapture: document.getElementById('setting-topmostIgnoreSnippingCapture'),
  topmostRuleType: document.getElementById('topmost-rule-type'),
  topmostRulePattern: document.getElementById('topmost-rule-pattern'),
  topmostRuleAddBtn: document.getElementById('topmost-rule-add-btn'),
  topmostRulePresets: document.getElementById('topmost-rule-presets'),
  topmostRulesList: document.getElementById('topmost-rules-list'),
  topmostRulesCountBadge: document.getElementById('topmost-rules-count-badge'),
  enableWandering: document.getElementById('setting-enableWandering'),
  wanderFrequency: document.getElementById('setting-wanderFrequency'),
  wanderSpeed: document.getElementById('setting-wanderSpeed'),
  wanderRange: document.getElementById('setting-wanderRange'),
  wanderOptionsGroup: document.getElementById('wander-options-group'),
  showStatusBars: document.getElementById('setting-showStatusBars'),
  showStatusBarNumbers: document.getElementById('setting-showStatusBarNumbers'),
  enableHungerSystem: document.getElementById('setting-enableHungerSystem'),
  enableCpuSweat: document.getElementById('setting-enableCpuSweat'),
  animSpeed: document.getElementById('anim-speed'),
  chatSizeMode: document.getElementById('setting-chatSizeMode'),
  chatWidth: document.getElementById('setting-chatWidth'),
  chatHeight: document.getElementById('setting-chatHeight'),
  chatAutoHideSeconds: document.getElementById('setting-chatAutoHideSeconds'),
  chatAutoHidePauseOnHover: document.getElementById('setting-chatAutoHidePauseOnHover'),
  enableMonologue: document.getElementById('setting-enableMonologue'),
  monologueFrequency: document.getElementById('setting-monologueFrequency'),
  monologueSleepDream: document.getElementById('setting-monologueSleepDream'),
  monologueUseAI: document.getElementById('setting-monologueUseAI'),
  aiProvider: document.getElementById('setting-aiProvider'),
  apiKey: document.getElementById('setting-apiKey'),
  baseUrl: document.getElementById('setting-baseUrl'),
  aiModel: document.getElementById('setting-aiModel'),
  customModel: document.getElementById('setting-customModel'),
  thinkingLevel: document.getElementById('setting-thinkingLevel'),
  enableHighTierAgent: document.getElementById('setting-enableHighTierAgent'),
  highTierAgent: document.getElementById('setting-highTierAgent'),
  highTierEffort: document.getElementById('setting-highTierEffort'),
  highTierModel: document.getElementById('setting-highTierModel'),
  highTierSandbox: document.getElementById('setting-highTierSandbox'),
  highTierWorkdir: document.getElementById('setting-highTierWorkdir'),
  highTierBinaryPath: document.getElementById('setting-highTierBinaryPath'),
  highTierBinaryHint: document.getElementById('high-tier-binary-hint'),
  highTierRecentWorkdirsList: document.getElementById('high-tier-recent-workdirs-list'),
  highTierOptionsGroup: document.getElementById('high-tier-options-group'),
  highTierDetectBadge: document.getElementById('high-tier-detect-badge'),
  highTierTestStatus: document.getElementById('high-tier-test-status'),
  aiScenario: document.getElementById('setting-aiScenario'),
  aiCustomScenario: document.getElementById('setting-customScenario'),
  aiPersonality: document.getElementById('ai-personality'),
  aiCustomPrompt: document.getElementById('custom-personality-input'),
  contextTimeout: document.getElementById('setting-contextTimeout'),
  summonShortcut: document.getElementById('setting-shortcut'),
  enableClipboard: document.getElementById('setting-enableClipboard'),
  enableClipboardSmartWatch: document.getElementById('setting-enableClipboardSmartWatch'),
  enableAlarmStalking: document.getElementById('setting-enableAlarmStalking'),
  enableAlarmScreenJump: document.getElementById('setting-enableAlarmScreenJump'),
  alarmStalkingDelay: document.getElementById('setting-alarmStalkingDelay'),
  enableAlarmSound: document.getElementById('setting-enableAlarmSound'),
  soundVolume: document.getElementById('setting-soundVolume'),
  soundOptionsGroup: document.getElementById('sound-options-group'),
  enableHourlyChime: document.getElementById('setting-enableHourlyChime'),
  enableHourlyChimeSound: document.getElementById('setting-enableHourlyChimeSound'),
  enableWaterReminder: document.getElementById('setting-enableWaterReminder'),
  waterIntervalMinutes: document.getElementById('setting-waterIntervalMinutes'),
  waterWeightKg: document.getElementById('setting-waterWeightKg'),
  waterActivityLevel: document.getElementById('setting-waterActivityLevel'),
  waterDailyGoalMl: document.getElementById('setting-waterDailyGoalMl'),
  waterCupMl: document.getElementById('setting-waterCupMl'),
  enableAgentHub: document.getElementById('setting-enableAgentHub'),
  enableAgentHubApproval: document.getElementById('setting-enableAgentHubApproval'),
  agentHubCompletedHideMode: document.getElementById('setting-agentHubCompletedHideMode')
};

const vals = {
  petScale: document.getElementById('val-pet-scale'),
  animSpeed: document.getElementById('val-anim-speed'),
  wanderSpeed: document.getElementById('val-wander-speed'),
  chatWidth: document.getElementById('val-chat-width'),
  chatHeight: document.getElementById('val-chat-height'),
  soundVolume: document.getElementById('val-sound-volume')
};

function getDetectedDisplaySize() {
  try {
    const info = ipcRenderer.sendSync('get-display-info');
    if (info && info.width > 0 && info.height > 0) {
      return info;
    }
  } catch (_) {}
  return {
    width: window.screen?.availWidth || window.screen?.width || 1920,
    height: window.screen?.availHeight || window.screen?.height || 1080,
    scaleFactor: window.devicePixelRatio || 1
  };
}

function updateChatSizeInfoBanner() {
  const infoEl = document.getElementById('chat-size-resolution-info');
  if (!infoEl) return;
  const display = getDetectedDisplaySize();
  const rec = getAdaptiveChatSize(display.width, display.height);
  const mode = els.chatSizeMode ? els.chatSizeMode.value : 'auto';
  const modeNote = mode === 'auto' ? '目前為自動適應模式' : '目前為手動自訂模式';
  infoEl.innerText = `🖥️ 偵測螢幕工作區：${display.width} × ${display.height}（${rec.tierLabel}）• 建議尺寸 ${rec.width} × ${rec.height} px（${modeNote}）`;
}

// 1. 分頁切換
const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');

function activateTab(targetTabId) {
  tabBtns.forEach(b => {
    b.classList.toggle('active', b.dataset.tab === targetTabId);
  });
  tabContents.forEach(c => {
    c.classList.toggle('active', c.id === targetTabId);
  });
  if (targetTabId === 'tab-appearance') {
    updateChatSizeInfoBanner();
  }
}

tabBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    activateTab(btn.dataset.tab);
  });
});

function getActiveProviderId() {
  return (els.aiProvider && els.aiProvider.value) ? els.aiProvider.value.toLowerCase() : 'gemini';
}

function getEffectiveModelId() {
  const customVal = els.customModel ? els.customModel.value.trim() : '';
  if (customVal) return customVal;
  const selectVal = els.aiModel ? els.aiModel.value : '';
  if (selectVal) return selectVal;
  return (committedSettings && committedSettings.aiModel) || defaultSettings.aiModel || 'gemini-3.5-flash-lite';
}

function getTestResultRecord(providerId, modelId) {
  return modelCache.getTestResult(providerId, modelId);
}

function saveTestResultRecord(providerId, modelId, record) {
  modelCache.saveTestResult(providerId, modelId, record);
  updateDataManagementUI();
}

function snapshotCurrentProviderInputs(targetProviderId) {
  const pid = targetProviderId || activeProviderId || 'gemini';
  const preset = AIProviderFactory.getPreset(pid);
  workingProviderConfigs[pid] = {
    apiKey: els.apiKey ? els.apiKey.value.trim() : '',
    baseUrl: els.baseUrl ? els.baseUrl.value.trim() : (preset.baseUrl || ''),
    model: els.aiModel ? els.aiModel.value : (preset.defaultModel || ''),
    customModel: els.customModel ? els.customModel.value.trim() : ''
  };
}

function populateDefaultModelsForProvider(providerId, preferredModel = '') {
  if (!els.aiModel) return;
  const preset = AIProviderFactory.getPreset(providerId);
  const cachedModels = modelCache.getCachedModels(providerId);
  const sourceModels = (cachedModels && cachedModels.length > 0) ? cachedModels : (preset.defaultModels || []);
  els.aiModel.innerHTML = '';

  const addedIds = new Set();
  sourceModels.forEach(m => {
    cachedModelsMetadata[`${providerId}:${m.id}`] = m;
    if (providerId === 'gemini') cachedModelsMetadata[m.id] = m;
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.innerText = m.displayName || m.id;
    els.aiModel.appendChild(opt);
    addedIds.add(m.id);
  });

  if (preferredModel && !addedIds.has(preferredModel)) {
    const opt = document.createElement('option');
    opt.value = preferredModel;
    opt.innerText = preferredModel;
    els.aiModel.appendChild(opt);
    addedIds.add(preferredModel);
  }

  if (addedIds.size === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.innerText = '請點擊「重新整理」或於下方手動輸入模型 ID';
    els.aiModel.appendChild(opt);
  }

  if (preferredModel && addedIds.has(preferredModel)) {
    els.aiModel.value = preferredModel;
  } else if (preset.defaultModel && addedIds.has(preset.defaultModel)) {
    els.aiModel.value = preset.defaultModel;
  }
}

function applyProviderUI(providerId, { loadSavedValues = true } = {}) {
  const preset = AIProviderFactory.getPreset(providerId);
  activeProviderId = preset.id;

  const labelApiKey = document.getElementById('label-apiKey');
  const providerDescHint = document.getElementById('provider-desc-hint');
  const apiKeyHint = document.getElementById('apikey-hint');
  const baseUrlGroup = document.getElementById('baseUrl-group');
  const customModelGroup = document.getElementById('custom-model-group');
  const btnOpenProviderKey = document.getElementById('btn-open-provider-key');

  if (labelApiKey) {
    labelApiKey.innerText = preset.requiresApiKey ? `${preset.name.split(' ')[0]} API Key` : `${preset.name.split(' ')[0]} API Key (選填)`;
  }
  if (els.apiKey) {
    els.apiKey.placeholder = preset.keyPlaceholder || '請填寫您的 API Key...';
  }
  if (providerDescHint) {
    providerDescHint.innerText = `* ${preset.description} 各服務商金鑰將獨立保存。`;
  }
  if (apiKeyHint) {
    apiKeyHint.innerText = preset.requiresApiKey
      ? '* 請填寫 API Key 以啟用 AI 對話與工具功能（切換服務商不會清除已填金鑰）。'
      : '* 此服務商無需強制填寫 API Key，若本機或中轉端點有設驗證密碼再填寫即可。';
  }
  if (baseUrlGroup) {
    baseUrlGroup.style.display = preset.allowCustomBaseUrl ? 'block' : 'none';
  }
  if (customModelGroup) {
    const showCustomInput = ['custom', 'ollama', 'openrouter'].includes(preset.id);
    customModelGroup.style.display = showCustomInput ? 'block' : 'none';
  }
  if (btnOpenProviderKey) {
    btnOpenProviderKey.style.display = preset.keyUrl ? 'inline-block' : 'none';
  }

  if (loadSavedValues) {
    const cfg = workingProviderConfigs[preset.id] || {};
    const defaultEnvKey = preset.id === 'gemini' ? (process.env.GEMINI_API_KEY || '') : '';
    if (els.apiKey) els.apiKey.value = cfg.apiKey || defaultEnvKey;
    if (els.baseUrl) els.baseUrl.value = cfg.baseUrl || preset.baseUrl || '';
    if (els.customModel) els.customModel.value = cfg.customModel || '';

    const preferredModel = cfg.model || preset.defaultModel || '';
    populateDefaultModelsForProvider(preset.id, preferredModel);
  }

  // 更新配額頁中的外部控制台按鈕文字
  const btnOpenDashboard = document.getElementById('btn-open-aistudio');
  if (btnOpenDashboard) {
    if (preset.id === 'gemini') {
      btnOpenDashboard.innerText = '🌐 前往 AI Studio';
      btnOpenDashboard.style.display = 'inline-block';
    } else if (preset.keyUrl) {
      btnOpenDashboard.innerText = `🌐 前往 ${preset.name.split(' ')[0]}`;
      btnOpenDashboard.style.display = 'inline-block';
    } else {
      btnOpenDashboard.style.display = 'none';
    }
  }
}

function updateThemePickerUI(themeId) {
  const resolved = resolveThemeId(themeId);
  if (els.theme) els.theme.value = resolved;
  document.documentElement.setAttribute('data-theme', resolved);
  document.querySelectorAll('#theme-picker-grid .theme-card').forEach((card) => {
    card.classList.toggle('active', card.getAttribute('data-theme-id') === resolved);
  });
}

// 2. 初始化介面
function initUI() {
  const s = petState.settings;
  updateThemePickerUI(s.theme ?? defaultSettings.theme);
  if (els.petScale) els.petScale.value = s.petScale ?? defaultSettings.petScale;
  if (els.enablePetShadow) {
    els.enablePetShadow.checked = s.enablePetShadow !== undefined ? Boolean(s.enablePetShadow) : defaultSettings.enablePetShadow;
  }
  if (els.enableSpriteAnim) {
    els.enableSpriteAnim.checked = s.enableSpriteAnim !== undefined ? Boolean(s.enableSpriteAnim) : defaultSettings.enableSpriteAnim;
  }
  if (els.keepAboveFullscreen) {
    els.keepAboveFullscreen.checked = s.keepAboveFullscreen !== undefined ? Boolean(s.keepAboveFullscreen) : defaultSettings.keepAboveFullscreen;
  }
  if (els.topmostIgnoreSnippingCapture) {
    els.topmostIgnoreSnippingCapture.checked = s.topmostIgnoreSnippingCapture !== undefined
      ? Boolean(s.topmostIgnoreSnippingCapture)
      : defaultSettings.topmostIgnoreSnippingCapture;
  }
  workingTopmostIgnoreRules = normalizeTopmostIgnoreRules(s.topmostIgnoreRules);
  renderTopmostIgnoreRulesUI();
  if (els.enableWandering) {
    els.enableWandering.checked = s.enableWandering !== undefined ? Boolean(s.enableWandering) : defaultSettings.enableWandering;
  }
  if (els.wanderFrequency) {
    els.wanderFrequency.value = s.wanderFrequency ?? defaultSettings.wanderFrequency;
  }
  if (els.wanderSpeed) {
    els.wanderSpeed.value = s.wanderSpeed ?? defaultSettings.wanderSpeed;
  }
  if (els.wanderRange) {
    els.wanderRange.value = s.wanderRange ?? defaultSettings.wanderRange;
  }
  updateWanderOptionsUI();
  if (els.enableHighTierAgent) {
    els.enableHighTierAgent.checked = s.enableHighTierAgent !== undefined ? Boolean(s.enableHighTierAgent) : defaultSettings.enableHighTierAgent;
  }
  const initHighTierAgent = s.highTierAgent || defaultSettings.highTierAgent;
  activeHighTierAgentId = initHighTierAgent;
  if (els.highTierAgent) {
    els.highTierAgent.value = initHighTierAgent;
  }
  workingBinaryPaths = (s.highTierBinaryPaths && typeof s.highTierBinaryPaths === 'object')
    ? { ...s.highTierBinaryPaths }
    : {};
  workingHighTierConfigs = buildInitialHighTierConfigs(s, initHighTierAgent);
  committedHighTierConfigs = cloneSettingsObject(workingHighTierConfigs);
  loadHighTierInputsForAgent(initHighTierAgent);
  workingRecentWorkdirs = Array.isArray(s.highTierRecentWorkdirs)
    ? [...new Set(s.highTierRecentWorkdirs.map((d) => String(d || '').trim()).filter(Boolean))].slice(0, 5)
    : [];
  const activeWorkdirVal = (workingHighTierConfigs[initHighTierAgent]?.workdir || '').trim();
  if (activeWorkdirVal && !workingRecentWorkdirs.includes(activeWorkdirVal)) {
    workingRecentWorkdirs = [activeWorkdirVal, ...workingRecentWorkdirs].slice(0, 5);
  }
  committedRecentWorkdirs = [...workingRecentWorkdirs];
  renderRecentWorkdirsList();
  renderHighTierDetectBadge();
  updateHighTierOptionsUI();
  // 僅於尚未快取偵測結果時在背景執行，避免重複開啟設定視窗時狀態徽章閃爍
  if (!cachedCliDetection) {
    setTimeout(() => {
      refreshDetectedCliAgents();
    }, 60);
  }
  if (els.showStatusBars) {
    els.showStatusBars.checked = s.showStatusBars !== undefined ? Boolean(s.showStatusBars) : defaultSettings.showStatusBars;
  }
  if (els.showStatusBarNumbers) {
    els.showStatusBarNumbers.checked = s.showStatusBarNumbers !== undefined ? Boolean(s.showStatusBarNumbers) : defaultSettings.showStatusBarNumbers;
  }
  if (els.enableHungerSystem) {
    els.enableHungerSystem.checked = s.enableHungerSystem !== undefined ? Boolean(s.enableHungerSystem) : defaultSettings.enableHungerSystem;
  }
  if (els.enableCpuSweat) {
    els.enableCpuSweat.checked = s.enableCpuSweat !== undefined ? Boolean(s.enableCpuSweat) : defaultSettings.enableCpuSweat;
  }
  els.animSpeed.value = s.animSpeed ?? defaultSettings.animSpeed;

  const detectedDisplay = getDetectedDisplaySize();
  const resolvedChat = resolveChatSize(s, detectedDisplay.width, detectedDisplay.height);
  if (els.chatSizeMode) els.chatSizeMode.value = resolvedChat.mode;
  if (els.chatWidth) els.chatWidth.value = resolvedChat.chatWidth;
  if (els.chatHeight) els.chatHeight.value = resolvedChat.chatHeight;
  updateChatSizeInfoBanner();

  // 遷移舊版儲存在 pet_state.json 的測試紀錄至獨立 ai_model_cache.json
  if (s.modelTestResults && typeof s.modelTestResults === 'object') {
    modelCache.migrateLegacyTestResults(s.modelTestResults);
  }

  // 初始化多服務商獨立設定（向下相容舊版僅有 apiKey / aiModel 的結構）
  workingProviderConfigs = {};
  if (s.providerConfigs && typeof s.providerConfigs === 'object') {
    for (const [k, v] of Object.entries(s.providerConfigs)) {
      if (v && typeof v === 'object') {
        workingProviderConfigs[k] = { ...v };
      }
    }
  }
  const initialProvider = (s.aiProvider || 'gemini').toLowerCase();
  if (!workingProviderConfigs[initialProvider]) {
    workingProviderConfigs[initialProvider] = {
      apiKey: s.apiKey || '',
      baseUrl: s.aiBaseUrl || AIProviderFactory.getPreset(initialProvider).baseUrl || '',
      model: s.aiModel || AIProviderFactory.getPreset(initialProvider).defaultModel || '',
      customModel: ''
    };
  } else {
    if (!workingProviderConfigs[initialProvider].apiKey && s.apiKey) {
      workingProviderConfigs[initialProvider].apiKey = s.apiKey;
    }
    if (!workingProviderConfigs[initialProvider].model && s.aiModel) {
      workingProviderConfigs[initialProvider].model = s.aiModel;
    }
  }

  if (els.aiProvider) {
    els.aiProvider.value = initialProvider;
  }
  applyProviderUI(initialProvider, { loadSavedValues: true });

  if (els.thinkingLevel) els.thinkingLevel.value = s.thinkingLevel ?? defaultSettings.thinkingLevel;
  if (els.aiScenario) els.aiScenario.value = s.aiScenario ?? defaultSettings.aiScenario;
  if (els.aiCustomScenario) els.aiCustomScenario.value = s.aiCustomScenario ?? defaultSettings.aiCustomScenario;
  updateScenarioUI(els.aiScenario ? els.aiScenario.value : defaultSettings.aiScenario);
  els.aiPersonality.value = s.aiPersonality ?? defaultSettings.aiPersonality;
  els.aiCustomPrompt.value = s.aiCustomPrompt ?? defaultSettings.aiCustomPrompt;
  els.contextTimeout.value = s.contextTimeout ?? defaultSettings.contextTimeout;
  if (els.chatAutoHideSeconds) {
    els.chatAutoHideSeconds.value = String(s.chatAutoHideSeconds ?? defaultSettings.chatAutoHideSeconds);
  }
  if (els.chatAutoHidePauseOnHover) {
    els.chatAutoHidePauseOnHover.checked = s.chatAutoHidePauseOnHover !== undefined
      ? Boolean(s.chatAutoHidePauseOnHover)
      : defaultSettings.chatAutoHidePauseOnHover;
  }
  if (els.enableMonologue) {
    els.enableMonologue.checked = s.enableMonologue !== undefined
      ? Boolean(s.enableMonologue)
      : defaultSettings.enableMonologue;
  }
  if (els.monologueFrequency) {
    els.monologueFrequency.value = s.monologueFrequency ?? defaultSettings.monologueFrequency;
  }
  if (els.monologueSleepDream) {
    els.monologueSleepDream.checked = s.monologueSleepDream !== undefined
      ? Boolean(s.monologueSleepDream)
      : defaultSettings.monologueSleepDream;
  }
  if (els.monologueUseAI) {
    els.monologueUseAI.checked = s.monologueUseAI !== undefined
      ? Boolean(s.monologueUseAI)
      : defaultSettings.monologueUseAI;
  }
  els.summonShortcut.value = s.summonShortcut ?? defaultSettings.summonShortcut;
  els.enableClipboard.checked = s.enableClipboard !== undefined ? Boolean(s.enableClipboard) : defaultSettings.enableClipboard;
  els.enableClipboardSmartWatch.checked = s.enableClipboardSmartWatch !== undefined ? Boolean(s.enableClipboardSmartWatch) : defaultSettings.enableClipboardSmartWatch;
  els.enableAlarmStalking.checked = s.enableAlarmStalking !== undefined ? Boolean(s.enableAlarmStalking) : defaultSettings.enableAlarmStalking;
  if (els.enableAlarmScreenJump) {
    els.enableAlarmScreenJump.checked = s.enableAlarmScreenJump !== undefined ? Boolean(s.enableAlarmScreenJump) : defaultSettings.enableAlarmScreenJump;
  }
  els.alarmStalkingDelay.value = s.alarmStalkingDelay ?? defaultSettings.alarmStalkingDelay;
  els.enableAlarmSound.checked = s.enableAlarmSound !== undefined ? Boolean(s.enableAlarmSound) : defaultSettings.enableAlarmSound;
  if (els.soundVolume) {
    els.soundVolume.value = s.soundVolume !== undefined ? Number(s.soundVolume) : defaultSettings.soundVolume;
  }
  if (els.enableHourlyChime) {
    els.enableHourlyChime.checked = s.enableHourlyChime !== undefined ? Boolean(s.enableHourlyChime) : defaultSettings.enableHourlyChime;
  }
  if (els.enableHourlyChimeSound) {
    els.enableHourlyChimeSound.checked = s.enableHourlyChimeSound !== undefined ? Boolean(s.enableHourlyChimeSound) : defaultSettings.enableHourlyChimeSound;
  }
  if (els.enableWaterReminder) {
    els.enableWaterReminder.checked = s.enableWaterReminder !== undefined ? Boolean(s.enableWaterReminder) : defaultSettings.enableWaterReminder;
  }
  if (els.waterIntervalMinutes) {
    els.waterIntervalMinutes.value = String(s.waterIntervalMinutes ?? defaultSettings.waterIntervalMinutes);
  }
  if (els.waterWeightKg) {
    els.waterWeightKg.value = String(s.waterWeightKg ?? defaultSettings.waterWeightKg);
  }
  if (els.waterActivityLevel) {
    els.waterActivityLevel.value = s.waterActivityLevel || defaultSettings.waterActivityLevel;
  }
  if (els.waterDailyGoalMl) {
    els.waterDailyGoalMl.value = String(s.waterDailyGoalMl ?? defaultSettings.waterDailyGoalMl);
  }
  if (els.waterCupMl) {
    els.waterCupMl.value = String(s.waterCupMl ?? defaultSettings.waterCupMl);
  }
  updateWaterRecommendBanner();
  renderCompanionStatsCard();
  if (els.enableAgentHub) {
    els.enableAgentHub.checked = s.enableAgentHub !== undefined ? Boolean(s.enableAgentHub) : defaultSettings.enableAgentHub;
  }
  if (els.enableAgentHubApproval) {
    els.enableAgentHubApproval.checked = s.enableAgentHubApproval !== undefined ? Boolean(s.enableAgentHubApproval) : defaultSettings.enableAgentHubApproval;
  }
  if (els.agentHubCompletedHideMode) {
    els.agentHubCompletedHideMode.value = s.agentHubCompletedHideMode === 'manual' ? 'manual' : 'auto';
  }
  updateAlarmStalkingOptionsUI();
  updateSoundOptionsUI();
  
  if (els.aiPersonality.value === 'custom') {
    document.getElementById('custom-personality-group').style.display = 'block';
  } else {
    document.getElementById('custom-personality-group').style.display = 'none';
  }
  
  // 動態讀取 package.json 的當前版本，避免 HTML 寫死
  try {
    const pkg = require('../../../package.json');
    const aboutVerEl = document.getElementById('about-app-version');
    if (aboutVerEl && pkg && pkg.version) {
      aboutVerEl.innerText = `v${pkg.version}`;
    }
  } catch(e) {}

  updateLabels();
  updateBedEditUI();
  updateQuotaUI();
  updateModelSelectOptionsLabels();
  updateModelInfoCard();
  updateDataManagementUI();
  setDirty(false);
  
  // 若本機尚未快取此服務商模型清單，才自動靜默抓一次；已有快取則直接秒開顯示
  if (modelCache.getCachedModels(initialProvider).length === 0) {
    refreshModels(true);
  }
}

const cachedModelsMetadata = {
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash Lite',
    description: '輕量高性價比模型，兼顧極速回應與工具自主調用能力。',
    contextStr: '1M Tokens',
    outputTokenLimit: 8192,
    badge: '推薦免費使用 (15 RPM)',
    tier: 'flash',
    supportsTools: true
  },
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    description: '最新世代主力模型，速度極快且深度支援思考推理與 Agent 工具。',
    contextStr: '1M Tokens',
    outputTokenLimit: 8192,
    badge: '推薦免費使用 (15 RPM)',
    tier: 'flash',
    supportsTools: true
  },
  'gemini-2.0-flash': {
    id: 'gemini-2.0-flash',
    displayName: 'Gemini 2.0 Flash',
    description: '新一代多模態主力工作模型，具備優異的多步驟決策與工具調用能力。',
    contextStr: '1M Tokens',
    outputTokenLimit: 8192,
    badge: '推薦免費使用 (15 RPM)',
    tier: 'flash',
    supportsTools: true
  },
  'gemini-1.5-flash': {
    id: 'gemini-1.5-flash',
    displayName: 'Gemini 1.5 Flash',
    description: '速度與效率兼具的高吞吐量模型，穩定且免費額度充足。',
    contextStr: '1M Tokens',
    outputTokenLimit: 8192,
    badge: '推薦免費使用 (15 RPM)',
    tier: 'flash',
    supportsTools: true
  },
  'gemini-1.5-pro': {
    id: 'gemini-1.5-pro',
    displayName: 'Gemini 1.5 Pro',
    description: '高難度複雜問題推導旗艦模型。注意：免費層頻率限制較嚴格 (2 RPM)。',
    contextStr: '2M Tokens',
    outputTokenLimit: 8192,
    badge: '深度旗艦 (2 RPM)',
    tier: 'pro',
    supportsTools: true
  }
};

function updateModelInfoCard(modelId = '') {
  const card = document.getElementById('model-info-card');
  if (!card) return;
  const providerId = getActiveProviderId();
  const preset = AIProviderFactory.getPreset(providerId);
  const id = modelId || getEffectiveModelId() || preset.defaultModel || 'gemini-3.5-flash-lite';
  const meta = cachedModelsMetadata[`${providerId}:${id}`] || cachedModelsMetadata[id] || {
    id,
    displayName: id || '尚未指定模型',
    description: `${preset.name} 模型，支援智慧對話與工具調用。`,
    contextStr: '標準上下文',
    outputTokenLimit: 8192,
    badge: providerId === 'ollama'
      ? '本機免費無上限'
      : (id.includes('pro') ? '深度旗艦' : (id.includes('flash') || id.includes('lite') ? '推薦主力' : preset.name.split(' ')[0])),
    tier: id.includes('pro') ? 'pro' : (id.includes('1.0') ? 'legacy' : 'flash'),
    supportsTools: !id.includes('1.0')
  };

  const nameEl = document.getElementById('model-info-name');
  const badgeEl = document.getElementById('model-info-badge');
  const descEl = document.getElementById('model-info-desc');
  const ctxEl = document.getElementById('model-info-ctx');
  const outEl = document.getElementById('model-info-out');
  const toolsEl = document.getElementById('model-info-tools');
  const rpmEl = document.getElementById('model-info-rpm');

  if (nameEl) nameEl.innerText = meta.displayName || meta.id;
  if (badgeEl) {
    badgeEl.innerText = meta.badge || (meta.tier === 'pro' ? '深度旗艦' : '推薦使用');
    badgeEl.className = `model-info-badge ${meta.tier || 'flash'}`;
  }
  if (descEl) descEl.innerText = meta.description || preset.description;
  if (ctxEl) ctxEl.innerText = meta.contextStr || (meta.inputTokenLimit ? `${Math.round(meta.inputTokenLimit / 1000)}k Tokens` : '標準上下文');
  if (outEl) outEl.innerText = meta.outputTokenLimit ? `${Number(meta.outputTokenLimit).toLocaleString()} Tokens` : '依模型上限';
  if (toolsEl) {
    toolsEl.innerText = meta.supportsTools ? '✅ 完整支援' : '⚠️ 可能不支援';
    toolsEl.style.color = meta.supportsTools ? '#15803d' : '#b91c1c';
  }
  if (rpmEl) {
    if (providerId === 'ollama') {
      rpmEl.innerText = '無上限 (本機)';
    } else if (providerId === 'groq') {
      rpmEl.innerText = '30 RPM';
    } else if (providerId === 'gemini') {
      rpmEl.innerText = meta.tier === 'pro' ? '2 RPM' : '15 RPM';
    } else {
      rpmEl.innerText = '依方案而定';
    }
  }

  // 更新上次測試紀錄
  const testRecordEl = document.getElementById('model-info-test-record');
  const testRecordTextEl = document.getElementById('model-info-test-text');
  const test = getTestResultRecord(providerId, id);

  if (testRecordEl && testRecordTextEl) {
    if (test) {
      const d = new Date(test.testedAt || Date.now());
      const dateStr = `${d.getFullYear()}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getDate().toString().padStart(2, '0')} ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
      if (test.success && test.supportsTools) {
        testRecordEl.className = 'model-info-test-record success';
        testRecordTextEl.innerText = `上次測試：${dateStr} (✅ 連線正常，延遲 ${test.latencyMs}ms，支援 Agent 工具)`;
      } else if (test.success && !test.supportsTools) {
        testRecordEl.className = 'model-info-test-record warning';
        testRecordTextEl.innerText = `上次測試：${dateStr} (⚠️ 連線正常但無 Agent 工具支援，延遲 ${test.latencyMs}ms)`;
      } else {
        testRecordEl.className = 'model-info-test-record error';
        testRecordTextEl.innerText = `上次測試：${dateStr} (❌ 測試失敗：${test.error || '連線錯誤'})`;
      }
    } else {
      testRecordEl.className = 'model-info-test-record';
      testRecordTextEl.innerText = '尚未進行連線測試 (可點擊上方「🧪 測試連線」即時檢測)';
    }
  }
}

function updateModelSelectOptionsLabels() {
  const select = els.aiModel;
  if (!select) return;
  const providerId = getActiveProviderId();

  const currentVal = select.value;
  const optionsArr = Array.from(select.options);

  optionsArr.forEach(opt => {
    const modelId = opt.value;
    if (!modelId) return;
    const meta = cachedModelsMetadata[`${providerId}:${modelId}`] || cachedModelsMetadata[modelId] || {};
    const baseName = meta.displayName || modelId;
    const test = getTestResultRecord(providerId, modelId);

    if (!test) {
      opt.innerText = baseName;
    } else if (test.success && test.supportsTools) {
      opt.innerText = `✅ ${baseName} (${test.latencyMs}ms)`;
    } else if (test.success && !test.supportsTools) {
      opt.innerText = `⚠️ ${baseName} (無工具 • ${test.latencyMs}ms)`;
    } else {
      const errBrief = (test.error || '').includes('429') ? '配額超限' : '不可用';
      opt.innerText = `❌ ${baseName} (${errBrief})`;
    }
  });

  // 智慧排序：可用模型 (✅) 自動置頂，尚未測試居中，不可用模型 (❌) 排在最後
  optionsArr.sort((a, b) => {
    const getScore = (opt) => {
      const t = getTestResultRecord(providerId, opt.value);
      if (!t) return 2; // 未測試
      if (t.success && t.supportsTools) return 0; // 最優先置頂
      if (t.success && !t.supportsTools) return 1;
      return 3; // 不可用置底
    };
    return getScore(a) - getScore(b);
  });

  select.innerHTML = '';
  optionsArr.forEach(opt => select.appendChild(opt));
  select.value = currentVal;
}

async function refreshModels(silent = false) {
  const providerId = getActiveProviderId();
  const preset = AIProviderFactory.getPreset(providerId);
  const apiKey = els.apiKey.value.trim() || (providerId === 'gemini' ? (process.env.GEMINI_API_KEY || '') : '');
  const baseUrl = (els.baseUrl && els.baseUrl.value.trim()) || preset.baseUrl || '';

  if (preset.requiresApiKey && !apiKey) {
    if (!silent) alert(`請先填寫 ${preset.name} 的 API Key 才能獲取模型列表！`);
    return;
  }
  if (!preset.requiresApiKey && !baseUrl && providerId === 'custom') {
    if (!silent) alert('請先填寫自訂端點的 Base URL！');
    return;
  }
  
  const btnRefreshModels = document.getElementById('btn-refresh-models');
  if (btnRefreshModels) {
    btnRefreshModels.disabled = true;
    btnRefreshModels.innerText = '載入中...';
  }
  
  try {
    const provider = AIProviderFactory.create(providerId, apiKey, '', { baseUrl });
    const models = await provider.getAvailableModels();
    
    if (models && models.length > 0) {
      modelCache.setCachedModels(providerId, models);
      const currentVal = els.aiModel.value;
      els.aiModel.innerHTML = '';
      models.forEach(m => {
        cachedModelsMetadata[`${providerId}:${m.id}`] = m;
        if (providerId === 'gemini') cachedModelsMetadata[m.id] = m;
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.innerText = m.displayName || m.id;
        els.aiModel.appendChild(opt);
      });
      const hasCurrent = models.some(m => m.id === currentVal);
      if (hasCurrent) {
        els.aiModel.value = currentVal;
      } else {
        const savedModel = workingProviderConfigs[providerId]?.model || petState.settings.aiModel;
        els.aiModel.value = models.some(m => m.id === savedModel) ? savedModel : models[0].id;
      }
      updateModelSelectOptionsLabels();
      updateModelInfoCard(getEffectiveModelId());
      updateDataManagementUI();
    }
  } catch (e) {
    console.error('Failed to fetch models', e);
    if (!silent) {
      alert('獲取失敗: ' + (e.message || String(e)));
    }
  } finally {
    if (btnRefreshModels) {
      btnRefreshModels.disabled = false;
      btnRefreshModels.innerText = '🔄 重新整理';
    }
  }
}

document.getElementById('btn-refresh-models')?.addEventListener('click', () => {
  refreshModels(false);
});

document.getElementById('btn-open-provider-key')?.addEventListener('click', () => {
  const preset = AIProviderFactory.getPreset(getActiveProviderId());
  if (preset.keyUrl) {
    shell.openExternal(preset.keyUrl);
  }
});

// 測試連線按鈕
const btnTestModel = document.getElementById('btn-test-model');
const testStatusEl = document.getElementById('test-model-status');
btnTestModel?.addEventListener('click', async () => {
  const providerId = getActiveProviderId();
  const preset = AIProviderFactory.getPreset(providerId);
  const apiKey = els.apiKey.value.trim() || (providerId === 'gemini' ? (process.env.GEMINI_API_KEY || '') : '');
  const baseUrl = (els.baseUrl && els.baseUrl.value.trim()) || preset.baseUrl || '';

  if (preset.requiresApiKey && !apiKey) {
    alert(`請先填寫 ${preset.name} 的 API Key 才能進行連線測試！`);
    return;
  }
  if (providerId === 'custom' && !baseUrl) {
    alert('請先填寫自訂端點的 Base URL 才能進行連線測試！');
    return;
  }

  const currentModel = getEffectiveModelId();
  if (!currentModel) {
    alert('請先選擇或手動輸入要測試的模型 ID！');
    return;
  }

  btnTestModel.disabled = true;
  btnTestModel.innerText = '測試中 (0s)...';
  let elapsedSec = 0;
  if (testStatusEl) {
    testStatusEl.style.display = 'block';
    testStatusEl.style.background = '#f1f5f9';
    testStatusEl.style.color = '#475569';
    testStatusEl.innerText = `正在測試 [${preset.name.split(' ')[0]}] ${currentModel} 連線與工具呼叫能力... (已耗時 0 秒)`;
  }

  const timerInterval = setInterval(() => {
    elapsedSec += 1;
    btnTestModel.innerText = `測試中 (${elapsedSec}s)...`;
    if (testStatusEl && testStatusEl.style.color === '#475569') {
      testStatusEl.innerText = `正在測試 [${preset.name.split(' ')[0]}] ${currentModel} 連線與工具呼叫能力... (已耗時 ${elapsedSec} 秒)`;
    }
  }, 1000);

  try {
    const provider = AIProviderFactory.create(providerId, apiKey, currentModel, { baseUrl });
    const result = await provider.testModelAvailability(currentModel, 10000);
    clearInterval(timerInterval);
    if (result.success) {
      testStatusEl.style.background = '#dcfce7';
      testStatusEl.style.color = '#15803d';
      testStatusEl.innerText = `✅ 測試成功 (${result.latencyMs}ms)：模型連線正常且支援 Agent 工具呼叫！`;
    } else {
      testStatusEl.style.background = '#fee2e2';
      testStatusEl.style.color = '#b91c1c';
      testStatusEl.innerText = `❌ 測試失敗 (${result.latencyMs}ms)：${result.error}`;
    }

    // 儲存測試結果紀錄
    saveTestResultRecord(providerId, currentModel, {
      success: Boolean(result.success),
      supportsTools: Boolean(result.supportsTools),
      latencyMs: result.latencyMs,
      error: result.error || null,
      testedAt: Date.now()
    });

    updateModelSelectOptionsLabels();
    updateModelInfoCard(currentModel);
  } catch (err) {
    testStatusEl.style.background = '#fee2e2';
    testStatusEl.style.color = '#b91c1c';
    testStatusEl.innerText = `❌ 測試失敗：${err.message || String(err)}`;

    saveTestResultRecord(providerId, currentModel, {
      success: false,
      supportsTools: false,
      latencyMs: 0,
      error: err.message || String(err),
      testedAt: Date.now()
    });

    updateModelSelectOptionsLabels();
    updateModelInfoCard(currentModel);
  } finally {
    clearInterval(timerInterval);
    btnTestModel.disabled = false;
    btnTestModel.innerText = '🧪 測試連線';
  }
});

// 內頁膠囊小頁籤 (Sub-tabs) 切換委派（依所屬父分頁隔離，互不干擾）
function activateSubTab(targetId, scopeEl) {
  const scope = scopeEl || document;
  scope.querySelectorAll('.sub-tab-btn').forEach(b => {
    b.classList.toggle('active', b.getAttribute('data-subtab') === targetId);
  });
  scope.querySelectorAll('.subtab-content').forEach(c => {
    c.classList.toggle('active', c.id === targetId);
  });
  if (targetId === 'subtab-data') {
    updateDataManagementUI();
  } else if (targetId === 'subtab-quota') {
    updateQuotaUI();
  } else if (targetId === 'subtab-chat-ui') {
    updateChatSizeInfoBanner();
  }
}

document.querySelectorAll('.sub-tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const parentTab = btn.closest('.tab-content') || document;
    const targetId = btn.getAttribute('data-subtab');
    activateSubTab(targetId, parentTab);
  });
});

// 🔍 即時跨分頁搜尋設定 (Settings Live Search)
function initSettingsSearch() {
  const searchInput = document.getElementById('settings-search-input');
  const clearBtn = document.getElementById('btn-clear-search');
  const statusBar = document.getElementById('search-status-bar');
  const statusText = document.getElementById('search-status-text');
  const exitBtn = document.getElementById('btn-exit-search');
  const emptyState = document.getElementById('search-empty-state');

  if (!searchInput) return;

  const allSections = Array.from(document.querySelectorAll('.tab-content .section'));

  function navigateToSection(sectionEl) {
    if (!sectionEl) return;
    // 離開搜尋模式並切換至對應頂層分頁與子分頁
    searchInput.value = '';
    applySearch('');

    const parentTab = sectionEl.closest('.tab-content');
    if (parentTab && parentTab.id) {
      activateTab(parentTab.id);
    }
    const parentSubTab = sectionEl.closest('.subtab-content');
    if (parentSubTab && parentSubTab.id) {
      activateSubTab(parentSubTab.id, parentTab || document);
    }

    if (typeof sectionEl.scrollIntoView === 'function') {
      sectionEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    sectionEl.classList.remove('section-jump-highlight');
    // 觸發重排以重播動畫
    void sectionEl.offsetWidth;
    sectionEl.classList.add('section-jump-highlight');
    setTimeout(() => sectionEl.classList.remove('section-jump-highlight'), 1200);
  }

  // 為每個設定區塊準備可點擊的來源位置標籤（僅在搜尋模式顯示）
  allSections.forEach(section => {
    const locationPath = section.getAttribute('data-search-path') || '';
    if (!locationPath || section.querySelector('.search-location-chip')) return;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'search-location-chip';
    chip.title = '點擊離開搜尋並定位至此分頁';
    chip.innerText = `📍 ${locationPath}  ↗`;
    chip.addEventListener('click', () => navigateToSection(section));
    section.insertBefore(chip, section.firstChild);
  });

  function applySearch(rawQuery) {
    const query = String(rawQuery || '').trim().toLowerCase();
    const tokens = query ? query.split(/\s+/).filter(Boolean) : [];

    if (tokens.length === 0) {
      document.body.classList.remove('is-searching');
      allSections.forEach(s => s.classList.remove('search-match'));
      if (clearBtn) clearBtn.style.display = 'none';
      if (statusBar) statusBar.style.display = 'none';
      if (emptyState) emptyState.style.display = 'none';
      return;
    }

    document.body.classList.add('is-searching');
    if (clearBtn) clearBtn.style.display = 'inline-flex';
    if (statusBar) statusBar.style.display = 'flex';

    let matchCount = 0;
    let matchedData = false;
    let matchedQuota = false;
    let matchedChatUi = false;

    allSections.forEach(section => {
      const keywords = (section.getAttribute('data-search-keywords') || '').toLowerCase();
      const locPath = (section.getAttribute('data-search-path') || '').toLowerCase();
      const visibleText = (section.textContent || '').toLowerCase();
      const haystack = `${keywords} ${locPath} ${visibleText}`;

      const isMatch = tokens.every(token => haystack.includes(token));
      section.classList.toggle('search-match', isMatch);

      if (isMatch) {
        matchCount += 1;
        if (section.closest('#subtab-data')) matchedData = true;
        if (section.closest('#subtab-quota')) matchedQuota = true;
        if (section.closest('#subtab-chat-ui')) matchedChatUi = true;
      }
    });

    if (matchedData) updateDataManagementUI();
    if (matchedQuota) updateQuotaUI();
    if (matchedChatUi) updateChatSizeInfoBanner();

    if (statusText) {
      statusText.innerText = matchCount > 0
        ? `找到 ${matchCount} 個相關設定（可直接調整，或點位置標籤前往分頁）`
        : '找不到符合條件的設定';
    }
    if (emptyState) {
      emptyState.style.display = matchCount === 0 ? 'block' : 'none';
    }
  }

  searchInput.addEventListener('input', () => {
    applySearch(searchInput.value);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      searchInput.value = '';
      applySearch('');
      searchInput.blur();
    }
  });

  clearBtn?.addEventListener('click', () => {
    searchInput.value = '';
    applySearch('');
    searchInput.focus();
  });

  exitBtn?.addEventListener('click', () => {
    searchInput.value = '';
    applySearch('');
  });

  // 支援 Ctrl+F 快速聚焦搜尋列
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });
}

initSettingsSearch();

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileSizeSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return fs.statSync(filePath).size;
    }
  } catch (_) {}
  return 0;
}

function escapeHtmlBasic(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function updateDataManagementUI() {
  const listEl = document.getElementById('test-history-list');
  const countBadge = document.getElementById('test-records-count-badge');
  const records = modelCache.getAllTestResults();

  if (countBadge) {
    countBadge.innerText = `${records.length} 筆紀錄`;
  }

  if (listEl) {
    if (records.length === 0) {
      listEl.innerHTML = '<div class="test-history-empty">尚無連線測試紀錄。請至「模型 API」分頁點擊「🧪 測試連線」。</div>';
    } else {
      listEl.innerHTML = records.map(rec => {
        const d = new Date(rec.testedAt || Date.now());
        const timeStr = `${d.getFullYear()}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getDate().toString().padStart(2, '0')} ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
        let cls = 'error';
        let statusLabel = '❌ 失敗';
        if (rec.success && rec.supportsTools) {
          cls = 'success';
          statusLabel = `✅ 可用 (${rec.latencyMs}ms)`;
        } else if (rec.success && !rec.supportsTools) {
          cls = 'warning';
          statusLabel = `⚠️ 無工具 (${rec.latencyMs}ms)`;
        }
        const errHtml = (!rec.success && rec.error)
          ? `<div class="test-history-err">${escapeHtmlBasic(rec.error)}</div>`
          : '';
        return `
          <div class="test-history-item ${cls}">
            <div class="test-history-top">
              <span class="test-history-model" title="${escapeHtmlBasic(rec.modelId)}">${escapeHtmlBasic(rec.modelId)}</span>
              <span class="test-history-provider">${escapeHtmlBasic(rec.providerId)}</span>
            </div>
            <div class="test-history-meta">
              <span>${statusLabel}</span>
              <span>🕒 ${timeStr}</span>
            </div>
            ${errHtml}
          </div>
        `;
      }).join('');
    }
  }

  // 更新本地資料檔案大小與統計
  const cacheStats = modelCache.getCacheStats();
  const statModelCache = document.getElementById('stat-model-cache');
  if (statModelCache) {
    statModelCache.innerText = `測試紀錄 ${cacheStats.testCount} 筆 / 快取 ${cacheStats.totalCachedModels} 個模型 (${formatBytes(cacheStats.sizeBytes)})`;
  }

  const statChatHistory = document.getElementById('stat-chat-history');
  if (statChatHistory) {
    const histSize = getFileSizeSafe(historyPath);
    statChatHistory.innerText = histSize > 0 ? `檔案大小：${formatBytes(histSize)}` : '目前無對話紀錄 (0 B)';
  }

  const statChatImages = document.getElementById('stat-chat-images');
  if (statChatImages && ipcRenderer && typeof ipcRenderer.invoke === 'function') {
    ipcRenderer.invoke('chat-images-stats').then((imgStats) => {
      if (!imgStats) return;
      statChatImages.innerText = imgStats.count > 0
        ? `共 ${imgStats.count} 張壓縮截圖（${imgStats.formattedSize}）`
        : '目前無暫存截圖 (0 B)';
    }).catch(() => {});
  }

  const statUsage = document.getElementById('stat-usage-data');
  if (statUsage) {
    const uData = loadUsageData();
    const uSize = getFileSizeSafe(usagePath);
    statUsage.innerText = `累計 ${uData.totalRequests || 0} 次請求 / ${Number(uData.totalTokens || 0).toLocaleString()} Tokens (${formatBytes(uSize)})`;
  }

  const statLogs = document.getElementById('stat-app-logs');
  if (statLogs) {
    const logPath = path.join(logDir, 'app.log');
    const logSize = getFileSizeSafe(logPath);
    statLogs.innerText = logSize > 0 ? `日誌大小：${formatBytes(logSize)}` : '目前無日誌檔案 (0 B)';
  }
}

document.getElementById('btn-refresh-data-stats')?.addEventListener('click', () => {
  updateDataManagementUI();
  const btn = document.getElementById('btn-refresh-data-stats');
  if (btn) {
    const orig = btn.innerText;
    btn.innerText = '✅ 已更新';
    setTimeout(() => { btn.innerText = orig; }, 900);
  }
});

document.getElementById('btn-clear-test-results')?.addEventListener('click', () => {
  if (!confirm('確定要清除所有模型的「連線測試紀錄」嗎？（不會影響您的 API Key 與設定）')) return;
  modelCache.clearTestResults();
  if (petState.settings && petState.settings.modelTestResults) {
    delete petState.settings.modelTestResults;
  }
  updateModelSelectOptionsLabels();
  updateModelInfoCard(getEffectiveModelId());
  updateDataManagementUI();
  alert('✅ 已清除所有連線測試紀錄！');
});

document.getElementById('btn-clear-model-cache')?.addEventListener('click', () => {
  if (!confirm('確定要清除本機快取的「模型清單」嗎？下次點擊「重新整理」會重新向 API 抓取最新清單。')) return;
  modelCache.clearModelsCache();
  populateDefaultModelsForProvider(getActiveProviderId(), getEffectiveModelId());
  updateModelSelectOptionsLabels();
  updateModelInfoCard(getEffectiveModelId());
  updateDataManagementUI();
  alert('✅ 已清除模型清單快取！');
});

document.getElementById('btn-clear-all-model-cache')?.addEventListener('click', () => {
  if (!confirm('確定要同時清除所有「模型清單快取」與「連線測試紀錄」嗎？')) return;
  modelCache.clearAllCache();
  if (petState.settings && petState.settings.modelTestResults) {
    delete petState.settings.modelTestResults;
  }
  populateDefaultModelsForProvider(getActiveProviderId(), getEffectiveModelId());
  updateModelSelectOptionsLabels();
  updateModelInfoCard(getEffectiveModelId());
  updateDataManagementUI();
  alert('✅ 已清空所有模型快取與測試紀錄！');
});

document.getElementById('btn-clear-chat-history')?.addEventListener('click', () => {
  if (!confirm('確定要永久清除所有「加密對話歷史紀錄」嗎？此操作無法復原。')) return;
  try {
    const encryptedEmpty = cryptoUtils.encryptData('[]');
    fs.writeFileSync(historyPath, encryptedEmpty, 'utf8');
    ipcRenderer.send('pet-state-changed');
    updateDataManagementUI();
    alert('✅ 已清除所有對話歷史紀錄！');
  } catch (err) {
    alert('❌ 清除對話紀錄失敗：' + (err.message || String(err)));
  }
});

document.getElementById('btn-clear-chat-images')?.addEventListener('click', async () => {
  if (!confirm('確定要清理所有「對話暫存截圖」嗎？清理後歷史對話文字仍會保留，但截圖縮圖將無法再檢視。')) return;
  try {
    const res = await ipcRenderer.invoke('chat-images-clear');
    updateDataManagementUI();
    alert(`✅ 已清理 ${res?.removedCount || 0} 張暫存截圖（釋放 ${res?.formattedFreed || '0 B'}）！`);
  } catch (err) {
    alert('❌ 清理暫存截圖失敗：' + (err.message || String(err)));
  }
});

document.getElementById('btn-reset-usage-data')?.addEventListener('click', () => {
  if (!confirm('確定要手動重置所有「AI 用量與配額統計」嗎？（提醒：此動作會將今日與累計統計歸零）')) return;
  resetUsageData();
  updateQuotaUI();
  updateDataManagementUI();
  alert('✅ 已手動重置 AI 用量統計！');
});

document.getElementById('btn-clear-app-logs')?.addEventListener('click', () => {
  if (!confirm('確定要清空本機應用程式執行日誌 (app.log) 嗎？')) return;
  try {
    const logPath = path.join(logDir, 'app.log');
    if (fs.existsSync(logPath)) {
      fs.writeFileSync(logPath, '', 'utf8');
    }
    updateDataManagementUI();
    alert('✅ 已清空應用程式日誌！');
  } catch (err) {
    alert('❌ 清空日誌失敗：' + (err.message || String(err)));
  }
});

document.getElementById('btn-open-data-dir')?.addEventListener('click', () => {
  if (shell && typeof shell.openPath === 'function') {
    shell.openPath(dataDir);
  }
});

function updateQuotaUI() {
  const providerId = getActiveProviderId();
  const currentModel = getEffectiveModelId() || 'gemini-3.5-flash-lite';
  const summary = getUsageSummary(currentModel, providerId);
  const reset = summary.resetInfo;

  const modelTargetEl = document.getElementById('quota-model-target');
  if (modelTargetEl) {
    modelTargetEl.innerText = `【${currentModel}】今日請求`;
  }

  const reqText = document.getElementById('quota-req-text');
  const progressBar = document.getElementById('quota-progress-bar');
  const resetTime = document.getElementById('quota-reset-time');
  const countdown = document.getElementById('quota-reset-countdown');
  const todayTokens = document.getElementById('quota-today-tokens');
  const totalTokens = document.getElementById('quota-total-tokens');
  const badge = document.getElementById('quota-status-badge');

  if (reqText) {
    reqText.innerText = summary.isUnlimited
      ? `${summary.todayRequests} 次（本機無上限）`
      : `${summary.todayRequests} / ${summary.limitRPD} 次 (剩餘 ${summary.remainingRequests})`;
  }

  if (progressBar) {
    progressBar.style.width = summary.isUnlimited ? '0%' : `${summary.percentUsed}%`;
    progressBar.className = 'quota-progress-fill';
    if (!summary.isUnlimited) {
      if (summary.percentUsed >= 90) progressBar.classList.add('danger');
      else if (summary.percentUsed >= 70) progressBar.classList.add('warning');
    }
  }

  if (resetTime) {
    resetTime.innerText = `每日 ${reset.resetTimeStr}`;
  }

  if (countdown) {
    countdown.innerText = `倒數 ${reset.remainingHours} 小時 ${reset.remainingMinutes} 分`;
  }

  if (todayTokens) {
    todayTokens.innerText = Number(summary.todayTokens).toLocaleString();
  }

  if (totalTokens) {
    totalTokens.innerText = `累計 ${Number(summary.totalTokens).toLocaleString()}`;
  }

  if (badge) {
    if (summary.isUnlimited) {
      badge.className = 'quota-badge safe';
      badge.innerText = `本機離線 (${summary.minuteRequests} RPM)`;
    } else if (summary.isRateLimitClose) {
      badge.className = 'quota-badge warning';
      badge.innerText = `頻率高 (${summary.minuteRequests}/${summary.limitRPM} RPM)`;
    } else {
      badge.className = 'quota-badge safe';
      badge.innerText = `正常 (${summary.minuteRequests}/${summary.limitRPM} RPM)`;
    }
  }
}

document.getElementById('btn-refresh-quota')?.addEventListener('click', () => {
  updateQuotaUI();
  const btn = document.getElementById('btn-refresh-quota');
  if (btn) {
    const orig = btn.innerText;
    btn.innerText = '✅ 已更新';
    setTimeout(() => { btn.innerText = orig; }, 1000);
  }
});

document.getElementById('btn-open-aistudio')?.addEventListener('click', () => {
  const providerId = getActiveProviderId();
  if (providerId === 'gemini') {
    shell.openExternal('https://aistudio.google.com/app/plan_and_billing');
  } else {
    const preset = AIProviderFactory.getPreset(providerId);
    if (preset.keyUrl) shell.openExternal(preset.keyUrl);
  }
});

function formatWanderSpeedLabel(speed) {
  const num = parseFloat(speed);
  const val = Number.isFinite(num) ? num : defaultSettings.wanderSpeed;
  if (val <= 1.5) return `${val.toFixed(1)} (悠閒慢步)`;
  if (val >= 4.0) return `${val.toFixed(1)} (快步衝刺)`;
  if (val >= 3.0) return `${val.toFixed(1)} (輕快)`;
  return `${val.toFixed(1)} (標準)`;
}

function updateWanderOptionsUI() {
  const enabled = els.enableWandering ? Boolean(els.enableWandering.checked) : true;
  if (els.wanderOptionsGroup) {
    els.wanderOptionsGroup.style.opacity = enabled ? '1' : '0.45';
  }
  if (els.wanderFrequency) els.wanderFrequency.disabled = !enabled;
  if (els.wanderSpeed) els.wanderSpeed.disabled = !enabled;
  if (els.wanderRange) els.wanderRange.disabled = !enabled;
}

let cachedCliDetection = null;
let workingRecentWorkdirs = [];
let committedRecentWorkdirs = [];
let workingBinaryPaths = {};
let workingHighTierConfigs = {};
let committedHighTierConfigs = {};
let activeHighTierAgentId = 'codex';

const HIGH_TIER_MODEL_SUGGESTIONS = {
  codex: [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol（推薦）' },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
    { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
    { id: 'gpt-6-astra', label: 'GPT-6 Astra' },
    { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
    { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
    { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' }
  ],
  antigravity: [
    { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro' },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' }
  ]
};

function createEmptyHighTierAgentConfig(agentId = 'codex') {
  return {
    model: '',
    effort: defaultSettings.highTierEffort,
    sandbox: defaultSettings.highTierSandbox,
    workdir: '',
    binaryPath: workingBinaryPaths[agentId] || ''
  };
}

function sanitizeModelForHighTierAgent(agentId, modelVal) {
  const m = typeof modelVal === 'string' ? modelVal.trim() : '';
  if (!m) return '';
  if (agentId === 'antigravity' && /^(gpt-|o[1-9]|codex)/i.test(m)) return '';
  if (agentId === 'codex' && /^gemini-/i.test(m)) return '';
  return m;
}

function buildInitialHighTierConfigs(settingsObj = {}, activeAgent = 'codex') {
  const rawMap = (settingsObj.highTierAgentConfigs && typeof settingsObj.highTierAgentConfigs === 'object')
    ? settingsObj.highTierAgentConfigs
    : {};
  const hasSavedMap = Object.keys(rawMap).length > 0;
  const result = {};
  for (const agentId of ['codex', 'antigravity']) {
    const saved = rawMap[agentId];
    if (saved && typeof saved === 'object') {
      const savedModelStr = typeof saved.model === 'string' ? saved.model.trim() : '';
      const legacyModelStr = sanitizeModelForHighTierAgent(agentId, settingsObj.highTierModel || '');
      const fallbackModel = savedModelStr || legacyModelStr;
      result[agentId] = {
        model: sanitizeModelForHighTierAgent(agentId, fallbackModel),
        effort: saved.effort || (agentId === activeAgent ? settingsObj.highTierEffort : '') || defaultSettings.highTierEffort,
        sandbox: saved.sandbox || (agentId === activeAgent ? settingsObj.highTierSandbox : '') || defaultSettings.highTierSandbox,
        workdir: typeof saved.workdir === 'string' ? saved.workdir.trim() : '',
        binaryPath: (typeof saved.binaryPath === 'string' && saved.binaryPath.trim())
          ? saved.binaryPath.trim()
          : (workingBinaryPaths[agentId] || '')
      };
    } else if (!hasSavedMap && agentId === activeAgent) {
      // 舊版設定移轉：僅套用到原本選取的那一個代理，並排除跨代理不相容模型
      result[agentId] = {
        model: sanitizeModelForHighTierAgent(agentId, settingsObj.highTierModel || defaultSettings.highTierModel),
        effort: settingsObj.highTierEffort || defaultSettings.highTierEffort,
        sandbox: settingsObj.highTierSandbox || defaultSettings.highTierSandbox,
        workdir: settingsObj.highTierWorkdir || defaultSettings.highTierWorkdir,
        binaryPath: workingBinaryPaths[agentId] || ''
      };
    } else {
      result[agentId] = createEmptyHighTierAgentConfig(agentId);
    }
  }
  return result;
}

function snapshotCurrentHighTierInputs(targetAgentId) {
  const agentId = targetAgentId || activeHighTierAgentId || 'codex';
  const prev = workingHighTierConfigs[agentId] || createEmptyHighTierAgentConfig(agentId);
  const binVal = els.highTierBinaryPath ? els.highTierBinaryPath.value.trim() : prev.binaryPath;
  workingHighTierConfigs[agentId] = {
    model: els.highTierModel ? els.highTierModel.value.trim() : prev.model,
    effort: els.highTierEffort ? els.highTierEffort.value : prev.effort,
    sandbox: els.highTierSandbox ? els.highTierSandbox.value : prev.sandbox,
    workdir: els.highTierWorkdir ? els.highTierWorkdir.value.trim() : prev.workdir,
    binaryPath: binVal
  };
  if (binVal) {
    workingBinaryPaths[agentId] = binVal;
  } else {
    delete workingBinaryPaths[agentId];
  }
}

function populateHighTierModelDatalist(agentId) {
  const datalist = document.getElementById('high-tier-model-list');
  if (!datalist) return;
  const list = HIGH_TIER_MODEL_SUGGESTIONS[agentId] || [];
  datalist.innerHTML = '';
  list.forEach((item) => {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = item.label;
    datalist.appendChild(opt);
  });
}

function loadHighTierInputsForAgent(agentId) {
  const id = agentId || 'codex';
  const cfg = workingHighTierConfigs[id] || createEmptyHighTierAgentConfig(id);
  workingHighTierConfigs[id] = cfg;
  if (els.highTierModel) {
    els.highTierModel.value = sanitizeModelForHighTierAgent(id, cfg.model);
    els.highTierModel.placeholder = id === 'antigravity'
      ? '留空則使用 Antigravity CLI 預設模型（可選 Gemini 清單）'
      : '留空則自動使用 Codex CLI 預設模型（不支援時會自動降一版重試）';
  }
  if (els.highTierEffort) els.highTierEffort.value = cfg.effort || defaultSettings.highTierEffort;
  if (els.highTierSandbox) els.highTierSandbox.value = cfg.sandbox || defaultSettings.highTierSandbox;
  if (els.highTierWorkdir) els.highTierWorkdir.value = cfg.workdir || '';
  if (els.highTierBinaryPath) els.highTierBinaryPath.value = cfg.binaryPath || workingBinaryPaths[id] || '';
  populateHighTierModelDatalist(id);
}

function getWorkdirShortName(dirPath) {
  const clean = String(dirPath || '').trim().replace(/[\\/]+$/, '');
  if (!clean) return '暫存';
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function addRecentWorkdirItem(dirPath) {
  const clean = String(dirPath || '').trim();
  if (!clean) return;
  workingRecentWorkdirs = [clean, ...workingRecentWorkdirs.filter((d) => d !== clean)].slice(0, 5);
  renderRecentWorkdirsList();
}

function renderRecentWorkdirsList() {
  const container = els.highTierRecentWorkdirsList;
  if (!container) return;
  container.innerHTML = '';

  const activeDir = els.highTierWorkdir ? els.highTierWorkdir.value.trim() : '';
  if (workingRecentWorkdirs.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size: 11.5px; color: #94a3b8; padding: 8px 10px; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 6px; text-align: center;';
    empty.textContent = '目前尚未建立快速目錄（點右上角「➕ 新增目錄」或在對話框選擇資料夾即可加入）';
    container.appendChild(empty);
    return;
  }

  workingRecentWorkdirs.forEach((dir) => {
    const isCurrent = dir === activeDir;
    const row = document.createElement('div');
    row.style.cssText = `display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; border-radius: 6px; border: 1px solid ${isCurrent ? '#818cf8' : '#e2e8f0'}; background: ${isCurrent ? '#eef2ff' : '#ffffff'};`;

    const info = document.createElement('div');
    info.style.cssText = 'min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px;';
    info.title = dir;

    const nameRow = document.createElement('div');
    nameRow.style.cssText = 'font-size: 12px; font-weight: 700; color: #1e293b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
    nameRow.textContent = `📁 ${getWorkdirShortName(dir)}${isCurrent ? '（目前使用）' : ''}`;

    const pathRow = document.createElement('div');
    pathRow.style.cssText = 'font-size: 10.5px; color: #64748b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
    pathRow.textContent = dir;

    info.appendChild(nameRow);
    info.appendChild(pathRow);

    const actions = document.createElement('div');
    actions.style.cssText = 'display: flex; align-items: center; gap: 4px; flex-shrink: 0;';

    if (!isCurrent) {
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'btn-mini';
      useBtn.style.cssText = 'font-size: 11px; padding: 2px 7px; cursor: pointer;';
      useBtn.textContent = '套用';
      useBtn.addEventListener('click', () => {
        if (els.highTierWorkdir) els.highTierWorkdir.value = dir;
        renderRecentWorkdirsList();
        checkDirty();
        previewBroadcast();
      });
      actions.appendChild(useBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.style.cssText = 'font-size: 11px; padding: 2px 7px; border-radius: 5px; border: 1px solid #fecaca; background: #fef2f2; color: #dc2626; cursor: pointer;';
    delBtn.textContent = '✕ 移除';
    delBtn.title = '從快速目錄清單移除';
    delBtn.addEventListener('click', () => {
      workingRecentWorkdirs = workingRecentWorkdirs.filter((d) => d !== dir);
      if (els.highTierWorkdir && els.highTierWorkdir.value.trim() === dir) {
        els.highTierWorkdir.value = '';
      }
      renderRecentWorkdirsList();
      checkDirty();
      previewBroadcast();
    });
    actions.appendChild(delBtn);

    row.appendChild(info);
    row.appendChild(actions);
    container.appendChild(row);
  });
}

function renderHighTierDetectBadge() {
  const selectedId = els.highTierAgent ? els.highTierAgent.value : 'codex';
  const codexCard = document.getElementById('cli-guide-codex');
  const agyCard = document.getElementById('cli-guide-antigravity');
  const guideSummary = document.getElementById('cli-install-guide-summary');

  if (codexCard) codexCard.style.display = selectedId === 'codex' ? 'block' : 'none';
  if (agyCard) agyCard.style.display = selectedId === 'antigravity' ? 'block' : 'none';
  if (guideSummary) {
    guideSummary.textContent = selectedId === 'antigravity'
      ? '📖 Google Antigravity CLI（agy）安裝與登入引導'
      : '📖 OpenAI Codex CLI（codex）安裝與登入引導';
  }

  if (!els.highTierDetectBadge) return;
  const info = cachedCliDetection && cachedCliDetection[selectedId];
  if (!info) {
    els.highTierDetectBadge.textContent = '偵測中...';
    els.highTierDetectBadge.className = 'quota-badge safe';
    if (els.highTierBinaryHint) els.highTierBinaryHint.textContent = '';
    return;
  }
  if (info.available) {
    const srcText = info.sourceLabel ? `（${info.sourceLabel}）` : '';
    els.highTierDetectBadge.textContent = `✅ 已偵測 ${info.command}${srcText}`;
    els.highTierDetectBadge.className = 'quota-badge safe';
    els.highTierDetectBadge.title = info.binaryPath || '';
    if (els.highTierBinaryHint) {
      els.highTierBinaryHint.style.color = '#0f766e';
      els.highTierBinaryHint.textContent = info.binaryPath ? `目前使用：${info.binaryPath}` : '';
    }
  } else {
    els.highTierDetectBadge.textContent = `⚠️ 未安裝 ${info.command}`;
    els.highTierDetectBadge.className = 'quota-badge warning';
    els.highTierDetectBadge.title = info.warning || info.installHint || '';
    if (els.highTierBinaryHint) {
      els.highTierBinaryHint.style.color = '#b45309';
      els.highTierBinaryHint.textContent = info.warning || '未自動偵測到執行檔，可依下方引導安裝，或直接點「📂 瀏覽」手動指定執行檔。';
    }
    const guideEl = document.getElementById('cli-install-guide');
    if (guideEl) guideEl.open = true;
  }
}

async function refreshDetectedCliAgents() {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const detectBtn = document.getElementById('btn-detect-cli-agents');
  if (els.highTierDetectBadge) {
    els.highTierDetectBadge.textContent = '偵測中...';
    els.highTierDetectBadge.className = 'quota-badge safe';
  }
  if (detectBtn) {
    detectBtn.disabled = true;
  }
  try {
    cachedCliDetection = await ipcRenderer.invoke('cli-agent-detect', {
      highTierBinaryPaths: { ...workingBinaryPaths }
    });
    renderHighTierDetectBadge();
  } catch (_) {
    if (els.highTierDetectBadge) {
      els.highTierDetectBadge.textContent = '偵測失敗';
    }
  } finally {
    if (detectBtn) {
      detectBtn.disabled = false;
    }
  }
}

function updateHighTierOptionsUI() {
  const enabled = els.enableHighTierAgent ? Boolean(els.enableHighTierAgent.checked) : false;
  if (els.highTierOptionsGroup) {
    els.highTierOptionsGroup.style.opacity = enabled ? '1' : '0.5';
  }
  if (els.highTierAgent) els.highTierAgent.disabled = !enabled;
  if (els.highTierBinaryPath) els.highTierBinaryPath.disabled = !enabled;
  const pickBinBtn = document.getElementById('btn-pick-high-tier-binary');
  if (pickBinBtn) pickBinBtn.disabled = !enabled;
  if (els.highTierEffort) els.highTierEffort.disabled = !enabled;
  if (els.highTierModel) els.highTierModel.disabled = !enabled;
  if (els.highTierSandbox) els.highTierSandbox.disabled = !enabled;
  if (els.highTierWorkdir) els.highTierWorkdir.disabled = !enabled;
}

function updateLabels() {
  if (vals.petScale && els.petScale) vals.petScale.innerText = els.petScale.value + 'px';
  vals.animSpeed.innerText = parseFloat(els.animSpeed.value).toFixed(1) + 'x';
  if (vals.wanderSpeed && els.wanderSpeed) vals.wanderSpeed.innerText = formatWanderSpeedLabel(els.wanderSpeed.value);
  if (vals.chatWidth && els.chatWidth) vals.chatWidth.innerText = els.chatWidth.value + 'px';
  if (vals.chatHeight && els.chatHeight) vals.chatHeight.innerText = els.chatHeight.value + 'px';
  if (vals.soundVolume && els.soundVolume) vals.soundVolume.innerText = els.soundVolume.value + '%';
}

function checkDirty() {
  const s = committedSettings;
  const current = getFormValues();
  const bedChanged = (
    (draftSettings.bedX !== undefined && draftSettings.bedX !== s.bedX) ||
    (draftSettings.bedY !== undefined && draftSettings.bedY !== s.bedY)
  );
  const hasChanged = (
    bedChanged ||
    current.theme !== resolveThemeId(s.theme ?? defaultSettings.theme) ||
    current.petScale !== (s.petScale ?? defaultSettings.petScale) ||
    current.enablePetShadow !== (s.enablePetShadow ?? defaultSettings.enablePetShadow) ||
    current.enableSpriteAnim !== (s.enableSpriteAnim ?? defaultSettings.enableSpriteAnim) ||
    current.keepAboveFullscreen !== (s.keepAboveFullscreen ?? defaultSettings.keepAboveFullscreen) ||
    current.topmostIgnoreSnippingCapture !== (s.topmostIgnoreSnippingCapture ?? defaultSettings.topmostIgnoreSnippingCapture) ||
    JSON.stringify(current.topmostIgnoreRules) !== JSON.stringify(normalizeTopmostIgnoreRules(s.topmostIgnoreRules)) ||
    current.enableWandering !== (s.enableWandering ?? defaultSettings.enableWandering) ||
    current.wanderFrequency !== (s.wanderFrequency ?? defaultSettings.wanderFrequency) ||
    current.wanderSpeed !== (s.wanderSpeed ?? defaultSettings.wanderSpeed) ||
    current.wanderRange !== (s.wanderRange ?? defaultSettings.wanderRange) ||
    current.showStatusBars !== (s.showStatusBars ?? defaultSettings.showStatusBars) ||
    current.showStatusBarNumbers !== (s.showStatusBarNumbers ?? defaultSettings.showStatusBarNumbers) ||
    current.enableHungerSystem !== (s.enableHungerSystem ?? defaultSettings.enableHungerSystem) ||
    current.enableCpuSweat !== (s.enableCpuSweat ?? defaultSettings.enableCpuSweat) ||
    current.animSpeed !== (s.animSpeed ?? defaultSettings.animSpeed) ||
    current.chatSizeMode !== (s.chatSizeMode ?? defaultSettings.chatSizeMode) ||
    (current.chatSizeMode === 'manual' && (
      current.chatWidth !== (s.chatWidth ?? defaultSettings.chatWidth) ||
      current.chatHeight !== (s.chatHeight ?? defaultSettings.chatHeight)
    )) ||
    current.chatAutoHideSeconds !== (s.chatAutoHideSeconds ?? defaultSettings.chatAutoHideSeconds) ||
    current.chatAutoHidePauseOnHover !== (s.chatAutoHidePauseOnHover ?? defaultSettings.chatAutoHidePauseOnHover) ||
    current.enableMonologue !== (s.enableMonologue ?? defaultSettings.enableMonologue) ||
    current.monologueFrequency !== (s.monologueFrequency ?? defaultSettings.monologueFrequency) ||
    current.monologueSleepDream !== (s.monologueSleepDream ?? defaultSettings.monologueSleepDream) ||
    current.monologueUseAI !== (s.monologueUseAI ?? defaultSettings.monologueUseAI) ||
    current.aiProvider !== (s.aiProvider ?? defaultSettings.aiProvider) ||
    current.apiKey !== (s.apiKey ?? defaultSettings.apiKey) ||
    current.aiBaseUrl !== (s.aiBaseUrl ?? defaultSettings.aiBaseUrl) ||
    current.aiModel !== (s.aiModel ?? defaultSettings.aiModel) ||
    current.thinkingLevel !== (s.thinkingLevel ?? defaultSettings.thinkingLevel) ||
    current.enableHighTierAgent !== (s.enableHighTierAgent ?? defaultSettings.enableHighTierAgent) ||
    JSON.stringify(current.highTierRecentWorkdirs) !== JSON.stringify(committedRecentWorkdirs) ||
    JSON.stringify(current.highTierAgentConfigs) !== JSON.stringify(committedHighTierConfigs) ||
    current.aiScenario !== (s.aiScenario ?? defaultSettings.aiScenario) ||
    current.aiCustomScenario !== (s.aiCustomScenario ?? defaultSettings.aiCustomScenario) ||
    current.aiPersonality !== (s.aiPersonality ?? defaultSettings.aiPersonality) ||
    current.aiCustomPrompt !== (s.aiCustomPrompt ?? defaultSettings.aiCustomPrompt) ||
    current.contextTimeout !== (s.contextTimeout ?? defaultSettings.contextTimeout) ||
    current.summonShortcut !== (s.summonShortcut ?? defaultSettings.summonShortcut) ||
    current.enableClipboard !== (s.enableClipboard ?? defaultSettings.enableClipboard) ||
    current.enableClipboardSmartWatch !== (s.enableClipboardSmartWatch ?? defaultSettings.enableClipboardSmartWatch) ||
    current.enableAlarmStalking !== (s.enableAlarmStalking ?? defaultSettings.enableAlarmStalking) ||
    current.enableAlarmScreenJump !== (s.enableAlarmScreenJump ?? defaultSettings.enableAlarmScreenJump) ||
    current.alarmStalkingDelay !== (s.alarmStalkingDelay ?? defaultSettings.alarmStalkingDelay) ||
    current.enableAlarmSound !== (s.enableAlarmSound ?? defaultSettings.enableAlarmSound) ||
    current.soundVolume !== (s.soundVolume ?? defaultSettings.soundVolume) ||
    current.enableHourlyChime !== (s.enableHourlyChime ?? defaultSettings.enableHourlyChime) ||
    current.enableHourlyChimeSound !== (s.enableHourlyChimeSound ?? defaultSettings.enableHourlyChimeSound) ||
    current.enableWaterReminder !== (s.enableWaterReminder ?? defaultSettings.enableWaterReminder) ||
    current.waterIntervalMinutes !== (s.waterIntervalMinutes ?? defaultSettings.waterIntervalMinutes) ||
    current.waterWeightKg !== (s.waterWeightKg ?? defaultSettings.waterWeightKg) ||
    current.waterActivityLevel !== (s.waterActivityLevel ?? defaultSettings.waterActivityLevel) ||
    current.waterDailyGoalMl !== (s.waterDailyGoalMl ?? defaultSettings.waterDailyGoalMl) ||
    current.waterCupMl !== (s.waterCupMl ?? defaultSettings.waterCupMl) ||
    current.enableAgentHub !== (s.enableAgentHub ?? defaultSettings.enableAgentHub) ||
    current.enableAgentHubApproval !== (s.enableAgentHubApproval ?? defaultSettings.enableAgentHubApproval) ||
    current.agentHubCompletedHideMode !== (s.agentHubCompletedHideMode || defaultSettings.agentHubCompletedHideMode)
  );
  setDirty(hasChanged);
}

function setDirty(dirty) {
  isDirty = dirty;
  const dirtyStatus = document.getElementById('dirty-status');
  if (dirtyStatus) {
    dirtyStatus.style.visibility = isDirty ? 'visible' : 'hidden';
  }
}

function getFormValues() {
  const providerId = getActiveProviderId();
  snapshotCurrentProviderInputs(providerId);
  const currentHighTierAgent = els.highTierAgent ? els.highTierAgent.value : activeHighTierAgentId;
  snapshotCurrentHighTierInputs(currentHighTierAgent);
  const persistedHighTierAgent = (committedSettings && committedSettings.highTierAgent) || currentHighTierAgent || defaultSettings.highTierAgent;
  const activeAgentCfg = workingHighTierConfigs[persistedHighTierAgent] || createEmptyHighTierAgentConfig(persistedHighTierAgent);
  return {
    theme: els.theme ? resolveThemeId(els.theme.value) : defaultSettings.theme,
    petScale: els.petScale ? parseInt(els.petScale.value, 10) : defaultSettings.petScale,
    enablePetShadow: els.enablePetShadow ? Boolean(els.enablePetShadow.checked) : defaultSettings.enablePetShadow,
    enableSpriteAnim: els.enableSpriteAnim ? Boolean(els.enableSpriteAnim.checked) : defaultSettings.enableSpriteAnim,
    keepAboveFullscreen: els.keepAboveFullscreen ? Boolean(els.keepAboveFullscreen.checked) : defaultSettings.keepAboveFullscreen,
    topmostIgnoreSnippingCapture: els.topmostIgnoreSnippingCapture ? Boolean(els.topmostIgnoreSnippingCapture.checked) : defaultSettings.topmostIgnoreSnippingCapture,
    topmostIgnoreRules: normalizeTopmostIgnoreRules(workingTopmostIgnoreRules),
    enableWandering: els.enableWandering ? Boolean(els.enableWandering.checked) : defaultSettings.enableWandering,
    wanderFrequency: els.wanderFrequency ? els.wanderFrequency.value : defaultSettings.wanderFrequency,
    wanderSpeed: els.wanderSpeed ? parseFloat(els.wanderSpeed.value) : defaultSettings.wanderSpeed,
    wanderRange: els.wanderRange ? els.wanderRange.value : defaultSettings.wanderRange,
    showStatusBars: els.showStatusBars ? Boolean(els.showStatusBars.checked) : defaultSettings.showStatusBars,
    showStatusBarNumbers: els.showStatusBarNumbers ? Boolean(els.showStatusBarNumbers.checked) : defaultSettings.showStatusBarNumbers,
    enableHungerSystem: els.enableHungerSystem ? Boolean(els.enableHungerSystem.checked) : defaultSettings.enableHungerSystem,
    enableCpuSweat: els.enableCpuSweat ? Boolean(els.enableCpuSweat.checked) : defaultSettings.enableCpuSweat,
    animSpeed: parseFloat(els.animSpeed.value),
    chatSizeMode: els.chatSizeMode ? els.chatSizeMode.value : 'auto',
    chatWidth: els.chatWidth ? parseInt(els.chatWidth.value, 10) : defaultSettings.chatWidth,
    chatHeight: els.chatHeight ? parseInt(els.chatHeight.value, 10) : defaultSettings.chatHeight,
    chatAutoHideSeconds: els.chatAutoHideSeconds ? (parseInt(els.chatAutoHideSeconds.value, 10) || 0) : defaultSettings.chatAutoHideSeconds,
    chatAutoHidePauseOnHover: els.chatAutoHidePauseOnHover ? Boolean(els.chatAutoHidePauseOnHover.checked) : defaultSettings.chatAutoHidePauseOnHover,
    enableMonologue: els.enableMonologue ? Boolean(els.enableMonologue.checked) : defaultSettings.enableMonologue,
    monologueFrequency: els.monologueFrequency ? els.monologueFrequency.value : defaultSettings.monologueFrequency,
    monologueSleepDream: els.monologueSleepDream ? Boolean(els.monologueSleepDream.checked) : defaultSettings.monologueSleepDream,
    monologueUseAI: els.monologueUseAI ? Boolean(els.monologueUseAI.checked) : defaultSettings.monologueUseAI,
    aiProvider: providerId,
    apiKey: els.apiKey.value.trim(),
    aiBaseUrl: els.baseUrl ? els.baseUrl.value.trim() : '',
    aiModel: getEffectiveModelId(),
    providerConfigs: JSON.parse(JSON.stringify(workingProviderConfigs)),
    thinkingLevel: els.thinkingLevel ? els.thinkingLevel.value : 'medium',
    enableHighTierAgent: els.enableHighTierAgent ? Boolean(els.enableHighTierAgent.checked) : defaultSettings.enableHighTierAgent,
    highTierAgent: persistedHighTierAgent,
    highTierEffort: activeAgentCfg.effort || defaultSettings.highTierEffort,
    highTierModel: activeAgentCfg.model || '',
    highTierSandbox: activeAgentCfg.sandbox || defaultSettings.highTierSandbox,
    highTierWorkdir: activeAgentCfg.workdir || '',
    highTierRecentWorkdirs: [...workingRecentWorkdirs],
    highTierBinaryPaths: { ...workingBinaryPaths },
    highTierAgentConfigs: cloneSettingsObject(workingHighTierConfigs),
    aiScenario: els.aiScenario ? els.aiScenario.value : 'general',
    aiCustomScenario: els.aiCustomScenario ? els.aiCustomScenario.value.trim() : '',
    aiPersonality: els.aiPersonality.value,
    aiCustomPrompt: els.aiCustomPrompt.value.trim(),
    contextTimeout: parseInt(els.contextTimeout.value, 10),
    summonShortcut: els.summonShortcut.value.trim(),
    enableClipboard: Boolean(els.enableClipboard.checked),
    enableClipboardSmartWatch: Boolean(els.enableClipboardSmartWatch.checked),
    enableAlarmStalking: Boolean(els.enableAlarmStalking.checked),
    enableAlarmScreenJump: els.enableAlarmScreenJump ? Boolean(els.enableAlarmScreenJump.checked) : defaultSettings.enableAlarmScreenJump,
    alarmStalkingDelay: parseInt(els.alarmStalkingDelay.value, 10) || 15,
    enableAlarmSound: Boolean(els.enableAlarmSound.checked),
    soundVolume: els.soundVolume ? parseInt(els.soundVolume.value, 10) : defaultSettings.soundVolume,
    enableHourlyChime: els.enableHourlyChime ? Boolean(els.enableHourlyChime.checked) : defaultSettings.enableHourlyChime,
    enableHourlyChimeSound: els.enableHourlyChimeSound ? Boolean(els.enableHourlyChimeSound.checked) : defaultSettings.enableHourlyChimeSound,
    enableWaterReminder: els.enableWaterReminder ? Boolean(els.enableWaterReminder.checked) : defaultSettings.enableWaterReminder,
    waterIntervalMinutes: els.waterIntervalMinutes ? parseInt(els.waterIntervalMinutes.value, 10) : defaultSettings.waterIntervalMinutes,
    waterWeightKg: els.waterWeightKg ? (parseInt(els.waterWeightKg.value, 10) || defaultSettings.waterWeightKg) : defaultSettings.waterWeightKg,
    waterActivityLevel: els.waterActivityLevel ? els.waterActivityLevel.value : defaultSettings.waterActivityLevel,
    waterDailyGoalMl: els.waterDailyGoalMl ? (parseInt(els.waterDailyGoalMl.value, 10) || defaultSettings.waterDailyGoalMl) : defaultSettings.waterDailyGoalMl,
    waterCupMl: els.waterCupMl ? (parseInt(els.waterCupMl.value, 10) || defaultSettings.waterCupMl) : defaultSettings.waterCupMl,
    enableAgentHub: els.enableAgentHub ? Boolean(els.enableAgentHub.checked) : defaultSettings.enableAgentHub,
    enableAgentHubApproval: els.enableAgentHubApproval ? Boolean(els.enableAgentHubApproval.checked) : defaultSettings.enableAgentHubApproval,
    agentHubCompletedHideMode: (els.agentHubCompletedHideMode && els.agentHubCompletedHideMode.value === 'manual') ? 'manual' : 'auto'
  };
}

// 即時預覽廣播（僅更新暫存草稿並通知預覽層，絕不寫入硬碟）
function previewBroadcast() {
  draftSettings = {
    ...cloneSettingsObject(committedSettings),
    ...getFormValues()
  };
  petState.settings = draftSettings;
  ipcRenderer.send('settings-preview', draftSettings);
}

// 正式套用並寫入磁碟（先重讀最新 pet_state.json，避免覆蓋主視窗期間變動的飢餓/心情/待辦/喝水資料）
function saveSettings() {
  const formValues = getFormValues();
  let latestDiskState = {};
  try {
    if (fs.existsSync(statePath)) {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (parsed && typeof parsed === 'object') latestDiskState = parsed;
    }
  } catch (e) {
    console.error('Error reading latest state before saving:', e);
    latestDiskState = { ...petState };
  }

  const nextSettings = {
    ...(latestDiskState.settings || committedSettings || {}),
    ...(draftSettings.bedX !== undefined ? { bedX: draftSettings.bedX } : {}),
    ...(draftSettings.bedY !== undefined ? { bedY: draftSettings.bedY } : {}),
    ...formValues
  };
  latestDiskState.settings = nextSettings;
  fs.writeFileSync(statePath, JSON.stringify(latestDiskState, null, 2), 'utf8');

  petState = latestDiskState;
  committedSettings = cloneSettingsObject(nextSettings);
  committedHighTierConfigs = cloneSettingsObject(workingHighTierConfigs);
  committedRecentWorkdirs = [...workingRecentWorkdirs];
  draftSettings = cloneSettingsObject(committedSettings);
  petState.settings = draftSettings;
  ipcRenderer.send('settings-changed', committedSettings);
  setDirty(false);
}

// 放棄暫存草稿並還原預覽（不寫入硬碟、不覆寫 pet_state.json）
function revertSettings() {
  loadCommittedStateFromDisk();
  initUI();
  ipcRenderer.send('settings-preview-cancel');
  setDirty(false);
}

const THINKING_LABEL_MAP = {
  low: 'Low (輕量快速，最多 3 輪)',
  medium: 'Medium (平衡模式，最多 5 輪)',
  high: 'High (深度推理，最多 10 輪)'
};

function updateCustomScenarioCount() {
  const countEl = document.getElementById('custom-scenario-count');
  if (countEl && els.aiCustomScenario) {
    countEl.innerText = `${els.aiCustomScenario.value.length} / 200 字`;
  }
}

function updateScenarioUI(scenarioId = 'general') {
  const preset = getScenarioPreset(scenarioId);
  if (els.aiScenario) els.aiScenario.value = preset.id;

  document.querySelectorAll('.scenario-card').forEach(card => {
    card.classList.toggle('active', card.dataset.scenario === preset.id);
  });

  const customGroup = document.getElementById('custom-scenario-group');
  if (customGroup) {
    customGroup.style.display = preset.id === 'custom' ? 'block' : 'none';
  }
  updateCustomScenarioCount();

  const titleEl = document.getElementById('scenario-detail-title');
  const tagsEl = document.getElementById('scenario-detail-tags');
  const descEl = document.getElementById('scenario-detail-desc');
  const styleEl = document.getElementById('scenario-detail-style');
  const clipEl = document.getElementById('scenario-detail-clipboard');
  const thinkEl = document.getElementById('scenario-detail-thinking');
  const applyThinkBtn = document.getElementById('btn-apply-scenario-thinking');

  if (titleEl) titleEl.innerText = `${preset.icon} ${preset.name}`;
  if (tagsEl) {
    tagsEl.innerHTML = (preset.tags || [])
      .map(tag => `<span class="scenario-tag">${escapeHtmlBasic(tag)}</span>`)
      .join('');
  }
  if (descEl) descEl.innerText = preset.shortDesc;
  if (styleEl) styleEl.innerText = preset.responseStyle;
  if (clipEl) clipEl.innerText = preset.clipboardFocus;
  if (thinkEl) {
    const rec = preset.recommendedThinking || 'medium';
    thinkEl.innerHTML = `${getUiIconSvg('ai', { size: 13 })} 推薦思考層級：${THINKING_LABEL_MAP[rec] || rec}`;
  }
  if (applyThinkBtn) {
    const currentThink = els.thinkingLevel ? els.thinkingLevel.value : 'medium';
    const isMatched = currentThink === (preset.recommendedThinking || 'medium');
    applyThinkBtn.innerText = isMatched ? '✅ 已套用' : '套用推薦層級';
    applyThinkBtn.disabled = isMatched;
  }
}

document.querySelectorAll('.scenario-card').forEach(card => {
  card.addEventListener('click', () => {
    const nextScenario = card.dataset.scenario || 'general';
    updateScenarioUI(nextScenario);
    checkDirty();
    previewBroadcast();
  });
});

document.getElementById('btn-apply-scenario-thinking')?.addEventListener('click', () => {
  const preset = getScenarioPreset(els.aiScenario ? els.aiScenario.value : 'general');
  if (els.thinkingLevel && preset.recommendedThinking) {
    els.thinkingLevel.value = preset.recommendedThinking;
    updateScenarioUI(preset.id);
    checkDirty();
    previewBroadcast();
  }
});

// 監聽變更
Object.keys(els).forEach(key => {
  if (key === 'summonShortcut' || key === 'aiProvider' || key === 'aiScenario' || !els[key]) {
    return; // 獨立處理
  }
  els[key].addEventListener('input', () => {
    if (key === 'aiPersonality') {
      document.getElementById('custom-personality-group').style.display = els.aiPersonality.value === 'custom' ? 'block' : 'none';
    }
    if (key === 'aiCustomScenario') {
      updateCustomScenarioCount();
    }
    if (key === 'thinkingLevel') {
      updateScenarioUI(els.aiScenario ? els.aiScenario.value : 'general');
    }
    if (key === 'chatWidth' || key === 'chatHeight') {
      if (els.chatSizeMode && els.chatSizeMode.value !== 'manual') {
        els.chatSizeMode.value = 'manual';
      }
      updateChatSizeInfoBanner();
    }
    if (key === 'chatSizeMode') {
      if (els.chatSizeMode.value === 'auto') {
        const display = getDetectedDisplaySize();
        const rec = getAdaptiveChatSize(display.width, display.height);
        if (els.chatWidth) els.chatWidth.value = rec.width;
        if (els.chatHeight) els.chatHeight.value = rec.height;
      }
      updateChatSizeInfoBanner();
    }
    if (key === 'customModel') {
      updateQuotaUI();
      updateModelInfoCard(getEffectiveModelId());
    }
    updateLabels();
    checkDirty();
    previewBroadcast(); // 即時預覽
  });
});

if (els.aiProvider) {
  els.aiProvider.addEventListener('change', () => {
    // 切換前先保存原服務商已填寫的金鑰、端點與模型
    snapshotCurrentProviderInputs(activeProviderId);
    const nextProviderId = els.aiProvider.value;
    applyProviderUI(nextProviderId, { loadSavedValues: true });
    if (testStatusEl) testStatusEl.style.display = 'none';
    updateModelSelectOptionsLabels();
    updateModelInfoCard(getEffectiveModelId());
    updateQuotaUI();
    checkDirty();
    previewBroadcast();
    if (modelCache.getCachedModels(nextProviderId).length === 0) {
      refreshModels(true);
    }
  });
}

els.enableClipboard.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.enableClipboardSmartWatch.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

function updateAlarmStalkingOptionsUI() {
  const enabled = els.enableAlarmStalking ? Boolean(els.enableAlarmStalking.checked) : true;
  const screenJumpGroup = document.getElementById('group-alarm-screen-jump');
  const delayGroup = document.getElementById('group-alarm-stalking-delay');
  if (screenJumpGroup) screenJumpGroup.style.opacity = enabled ? '1' : '0.5';
  if (delayGroup) delayGroup.style.opacity = enabled ? '1' : '0.5';
  if (els.enableAlarmScreenJump) els.enableAlarmScreenJump.disabled = !enabled;
  if (els.alarmStalkingDelay) els.alarmStalkingDelay.disabled = !enabled;
}

els.enableAlarmStalking.addEventListener('change', () => {
  updateAlarmStalkingOptionsUI();
  checkDirty();
  previewBroadcast();
});

els.enableAlarmScreenJump?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.enableHourlyChime?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

document.querySelectorAll('#theme-picker-grid .theme-card').forEach((card) => {
  card.addEventListener('click', () => {
    const pickedTheme = resolveThemeId(card.getAttribute('data-theme-id'));
    updateThemePickerUI(pickedTheme);
    checkDirty();
    previewBroadcast();
  });
});

function updateSoundOptionsUI() {
  const enabled = els.enableAlarmSound ? Boolean(els.enableAlarmSound.checked) : true;
  if (els.soundOptionsGroup) {
    els.soundOptionsGroup.style.opacity = enabled ? '1' : '0.5';
  }
  if (els.soundVolume) els.soundVolume.disabled = !enabled;
  if (els.enableHourlyChimeSound) els.enableHourlyChimeSound.disabled = !enabled;
  const btnTestAlarm = document.getElementById('btn-test-alarm-sound');
  const btnTestChime = document.getElementById('btn-test-chime-sound');
  if (btnTestAlarm) btnTestAlarm.disabled = !enabled;
  if (btnTestChime) btnTestChime.disabled = !enabled;
}

els.enableAlarmSound.addEventListener('change', () => {
  updateSoundOptionsUI();
  checkDirty();
  previewBroadcast();
});

els.soundVolume?.addEventListener('input', () => {
  updateLabels();
  checkDirty();
  previewBroadcast();
});

els.enableHourlyChimeSound?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

function updateWaterRecommendBanner() {
  const textEl = document.getElementById('water-recommend-text');
  if (!textEl) return;
  const weight = els.waterWeightKg ? parseInt(els.waterWeightKg.value, 10) : defaultSettings.waterWeightKg;
  const act = els.waterActivityLevel ? els.waterActivityLevel.value : defaultSettings.waterActivityLevel;
  const rec = calculateRecommendedWaterMl(weight, act);
  textEl.textContent = `💡 依 ${rec.weightKg}kg（${rec.activityLabel}）推薦每日：${rec.recommendedMl} ml（建議 ${rec.minMl}～${rec.maxMl} ml）`;
}

function renderCompanionStatsCard(overrideStats = null, overrideWaterLog = null) {
  const levelBanner = document.getElementById('companion-level-banner');
  const statsGrid = document.getElementById('companion-stats-grid');
  const achGrid = document.getElementById('companion-achievements-grid');
  if (!statsGrid || !achGrid) return;
  const stats = normalizeCompanionStats(overrideStats || petState?.stats);
  const todayWater = normalizeWaterLog(overrideWaterLog || petState?.waterLog, getLocalDateKey());
  const lvl = computeLevelProgress(stats);

  if (levelBanner) {
    const xpLabel = lvl.isMaxLevel
      ? `MAX (${lvl.totalXp.toLocaleString()} XP)`
      : `${lvl.currentLevelXp.toLocaleString()} / ${lvl.nextLevelXp.toLocaleString()} XP`;
    levelBanner.innerHTML = `
      <div style="background: linear-gradient(135deg, rgba(16,185,129,0.12) 0%, rgba(56,189,248,0.12) 100%); border: 1px solid rgba(16,185,129,0.35); border-radius: 10px; padding: 9px 11px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <div style="display:flex; align-items:baseline; gap:6px;">
            <span style="font-size:15px; font-weight:900; color:#047857;">Lv.${lvl.level}</span>
            <span style="font-size:10.5px; color:#64748b; font-weight:600;">/ ${lvl.maxLevel}</span>
            <span style="font-size:10.5px; color:#0369a1; font-weight:600;">⏱️ 陪伴 ${formatActiveDuration(lvl.activeMinutes)}</span>
          </div>
          <span style="font-size:10.5px; font-weight:700; color:#334155;">${xpLabel}</span>
        </div>
        <div style="margin-top:6px; height:7px; border-radius:999px; background:rgba(148,163,184,0.22); overflow:hidden;">
          <div style="height:100%; width:${lvl.percent}%; background:linear-gradient(90deg, #10b981, #0ea5e9); border-radius:999px; transition:width 0.25s ease;"></div>
        </div>
        <div style="margin-top:4px; font-size:10px; color:#64748b; display:flex; justify-content:space-between;">
          <span>總經驗 ${lvl.totalXp.toLocaleString()} XP（陪伴 +${lvl.activeTimeXp.toLocaleString()} / 成就 +${lvl.achievementXp.toLocaleString()}）</span>
          <span>${lvl.percent}%</span>
        </div>
      </div>
    `;
  }

  const tiles = [
    { icon: getUiIconSvg('chat', { size: 15 }), label: '累計對話', val: `${stats.chatCount} 次` },
    { icon: getUiIconSvg('ball', { size: 15 }), label: '追球/雷射', val: `${stats.ballCatchCount + stats.laserCatchCount} 次` },
    { icon: getUiIconSvg('water', { size: 15 }), label: '今日喝水', val: `${todayWater.totalMl} ml` },
    { icon: getUiIconSvg('pomodoro', { size: 15 }), label: '番茄鐘', val: `${stats.pomodoroDoneCount} 次` }
  ];
  statsGrid.innerHTML = tiles.map((t) => `
    <div style="background: rgba(148,163,184,0.1); border-radius: 8px; padding: 7px 6px; text-align: center;">
      <div style="font-size: 14px;">${t.icon}</div>
      <div style="font-size: 12px; font-weight: 800; margin-top: 2px;">${t.val}</div>
      <div style="font-size: 10px; color: #64748b;">${t.label}</div>
    </div>
  `).join('');

  const achievements = evaluateAchievements(stats);
  achGrid.innerHTML = achievements.map((a) => {
    const nextHint = a.isMaxRank
      ? `最高排位達成（${a.value.toLocaleString()} ${a.unit}）`
      : `下一階 ${a.nextRankLabel}：${a.value.toLocaleString()} / ${a.target.toLocaleString()} ${a.unit}`;
    return `
      <div style="border: 1px solid ${a.rankBorder}; background: ${a.rankBg}; border-radius: 8px; padding: 7px 8px; font-size: 11px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:4px; font-weight:700;">
          <span>${a.icon} ${a.title}</span>
          <span style="font-size:10px; padding:1px 6px; border-radius:999px; background:rgba(255,255,255,0.75); color:${a.rankColor}; white-space:nowrap;">${a.rankBadge}</span>
        </div>
        <div style="margin-top:5px; height:4px; border-radius:999px; background:rgba(148,163,184,0.24); overflow:hidden;">
          <div style="height:100%; width:${a.percent}%; background:${a.rankColor}; border-radius:999px;"></div>
        </div>
        <div style="font-size: 10px; color: #475569; margin-top: 4px; display:flex; justify-content:space-between; gap:4px;">
          <span>${nextHint}</span>
          <span style="color:#64748b; white-space:nowrap;">+${a.earnedXp} XP</span>
        </div>
      </div>
    `;
  }).join('');
}

// 非破壞性即時刷新統計與等級進度（絕不覆蓋未儲存的設定草稿）
ipcRenderer.on('stats-updated', (_event, payload = {}) => {
  if (payload && payload.stats) {
    petState.stats = payload.stats;
  }
  if (payload && payload.waterLog) {
    petState.waterLog = payload.waterLog;
  }
  renderCompanionStatsCard(payload?.stats, payload?.waterLog);
});

[els.enableWaterReminder, els.waterIntervalMinutes, els.waterDailyGoalMl, els.waterCupMl].forEach((el) => {
  el?.addEventListener('change', () => {
    checkDirty();
    previewBroadcast();
  });
});

[els.waterWeightKg, els.waterActivityLevel].forEach((el) => {
  el?.addEventListener('input', () => {
    updateWaterRecommendBanner();
    checkDirty();
  });
  el?.addEventListener('change', () => {
    updateWaterRecommendBanner();
    checkDirty();
    previewBroadcast();
  });
});

document.getElementById('btn-apply-water-recommend')?.addEventListener('click', () => {
  const weight = els.waterWeightKg ? parseInt(els.waterWeightKg.value, 10) : defaultSettings.waterWeightKg;
  const act = els.waterActivityLevel ? els.waterActivityLevel.value : defaultSettings.waterActivityLevel;
  const rec = calculateRecommendedWaterMl(weight, act);
  if (els.waterDailyGoalMl) els.waterDailyGoalMl.value = String(rec.recommendedMl);
  updateWaterRecommendBanner();
  checkDirty();
  previewBroadcast();
});

document.getElementById('btn-test-water-reminder')?.addEventListener('click', () => {
  ipcRenderer.send('test-water-reminder');
});

document.getElementById('btn-test-alarm-sound')?.addEventListener('click', () => {
  const vol = els.soundVolume ? parseInt(els.soundVolume.value, 10) : defaultSettings.soundVolume;
  playAlarmChirp(0.25, vol);
});

document.getElementById('btn-test-chime-sound')?.addEventListener('click', () => {
  const vol = els.soundVolume ? parseInt(els.soundVolume.value, 10) : defaultSettings.soundVolume;
  playHourlyChime(0.18, vol);
});

els.chatAutoHideSeconds?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.chatAutoHidePauseOnHover?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.enableMonologue?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.monologueFrequency?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.monologueSleepDream?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.monologueUseAI?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

document.getElementById('btn-test-monologue')?.addEventListener('click', () => {
  previewBroadcast();
  ipcRenderer.send('trigger-monologue-now');
});

els.aiModel.addEventListener('change', () => {
  if (els.customModel && els.customModel.value.trim()) {
    els.customModel.value = '';
  }
  updateQuotaUI();
  updateModelInfoCard(getEffectiveModelId());
});

let prevShortcut = '';
els.summonShortcut.addEventListener('focus', () => {
  prevShortcut = els.summonShortcut.value;
  els.summonShortcut.value = '請按下快捷鍵...';
  els.summonShortcut.style.backgroundColor = '#e3f2fd';
  els.summonShortcut.style.color = '#1976d2';
});

els.summonShortcut.addEventListener('blur', () => {
  if (els.summonShortcut.value === '請按下快捷鍵...') {
    els.summonShortcut.value = prevShortcut;
  }
  els.summonShortcut.style.backgroundColor = '#f5f5f5';
  els.summonShortcut.style.color = '';
});

els.summonShortcut.addEventListener('keydown', (e) => {
  e.preventDefault();
  const key = e.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) {
    return;
  }
  if (key === 'Backspace' || key === 'Escape') {
    els.summonShortcut.value = '';
  } else {
    const modifiers = [];
    if (e.ctrlKey || e.metaKey) modifiers.push('Ctrl');
    if (e.altKey) modifiers.push('Alt');
    if (e.shiftKey) modifiers.push('Shift');
    
    let electronKey = key.length === 1 ? key.toUpperCase() : key;
    if (electronKey === ' ') electronKey = 'Space';
    // Electron's globalShortcut formatting expects specific key names, but single chars work fine.
    
    if (modifiers.length > 0) {
      els.summonShortcut.value = modifiers.join('+') + '+' + electronKey;
    } else {
      els.summonShortcut.value = electronKey;
    }
  }
  updateLabels();
  checkDirty();
  previewBroadcast();
});

document.getElementById('btn-reset-shortcut').addEventListener('click', () => {
  els.summonShortcut.value = defaultSettings.summonShortcut;
  updateLabels();
  checkDirty();
  previewBroadcast();
});

els.enablePetShadow?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.enableSpriteAnim?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.keepAboveFullscreen?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

const TOPMOST_MATCH_TYPE_LABELS = {
  process: '程序名稱',
  title: '視窗標題',
  class: '視窗類別'
};

function renderTopmostIgnoreRulesUI() {
  if (els.topmostRulesCountBadge) {
    const enabledCount = workingTopmostIgnoreRules.filter((r) => r.enabled !== false).length;
    els.topmostRulesCountBadge.textContent = enabledCount > 0 ? `已啟用 ${enabledCount} 條規則` : '預設僅截圖退讓';
  }
  if (els.topmostRulePresets && els.topmostRulePresets.children.length <= 1) {
    TOPMOST_RULE_PRESETS.forEach((preset) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = `+ ${preset.label}`;
      chip.style.cssText = 'padding: 2px 7px; border-radius: 999px; border: 1px solid #cbd5e1; background: #f8fafc; color: #334155; font-size: 11px; cursor: pointer;';
      chip.addEventListener('click', () => {
        addTopmostIgnoreRule(preset.matchType, preset.pattern);
      });
      els.topmostRulePresets.appendChild(chip);
    });
  }
  if (!els.topmostRulesList) return;
  els.topmostRulesList.innerHTML = '';
  if (workingTopmostIgnoreRules.length === 0) {
    const emptyEl = document.createElement('div');
    emptyEl.style.cssText = 'font-size: 11px; color: #94a3b8; padding: 4px 2px;';
    emptyEl.textContent = '尚未新增自訂白名單規則（支援程序名稱如 ShareX、視窗標題或視窗類別）。';
    els.topmostRulesList.appendChild(emptyEl);
    return;
  }

  workingTopmostIgnoreRules.forEach((rule, idx) => {
    const row = document.createElement('div');
    row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 8px; border-radius: 7px; border: 1px solid rgba(148,163,184,0.3); background: #fff; font-size: 12px;';

    const left = document.createElement('label');
    left.style.cssText = 'display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; cursor: pointer;';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = rule.enabled !== false;
    cb.addEventListener('change', () => {
      workingTopmostIgnoreRules[idx] = { ...rule, enabled: cb.checked };
      renderTopmostIgnoreRulesUI();
      checkDirty();
      previewBroadcast();
    });

    const tag = document.createElement('span');
    tag.textContent = TOPMOST_MATCH_TYPE_LABELS[rule.matchType] || '程序名稱';
    tag.style.cssText = 'font-size: 10px; padding: 1px 6px; border-radius: 999px; background: #e0f2fe; color: #0369a1; white-space: nowrap;';

    const text = document.createElement('span');
    text.textContent = rule.pattern;
    text.style.cssText = `overflow: hidden; text-overflow: ellipsis; white-space: nowrap; ${rule.enabled === false ? 'text-decoration: line-through; color: #94a3b8;' : 'color: #1e293b;'}`;

    left.appendChild(cb);
    left.appendChild(tag);
    left.appendChild(text);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = '刪除';
    delBtn.style.cssText = 'padding: 2px 7px; border-radius: 6px; border: 1px solid #fecaca; background: #fef2f2; color: #dc2626; font-size: 11px; cursor: pointer; white-space: nowrap;';
    delBtn.addEventListener('click', () => {
      workingTopmostIgnoreRules = workingTopmostIgnoreRules.filter((_, i) => i !== idx);
      renderTopmostIgnoreRulesUI();
      checkDirty();
      previewBroadcast();
    });

    row.appendChild(left);
    row.appendChild(delBtn);
    els.topmostRulesList.appendChild(row);
  });
}

function addTopmostIgnoreRule(matchType, pattern) {
  const clean = String(pattern || '').trim();
  if (!clean) return;
  const next = normalizeTopmostIgnoreRules([
    ...workingTopmostIgnoreRules,
    {
      id: `topmost_rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      matchType,
      pattern: clean,
      enabled: true
    }
  ]);
  workingTopmostIgnoreRules = next;
  renderTopmostIgnoreRulesUI();
  checkDirty();
  previewBroadcast();
}

els.topmostIgnoreSnippingCapture?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.topmostRuleAddBtn?.addEventListener('click', () => {
  const type = els.topmostRuleType ? els.topmostRuleType.value : 'process';
  const pattern = els.topmostRulePattern ? els.topmostRulePattern.value : '';
  if (!String(pattern || '').trim()) return;
  addTopmostIgnoreRule(type, pattern);
  if (els.topmostRulePattern) {
    els.topmostRulePattern.value = '';
    els.topmostRulePattern.focus();
  }
});

els.topmostRulePattern?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    els.topmostRuleAddBtn?.click();
  }
});

els.enableWandering?.addEventListener('change', () => {
  updateWanderOptionsUI();
  checkDirty();
  previewBroadcast();
});

els.wanderFrequency?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.wanderSpeed?.addEventListener('input', () => {
  updateLabels();
  checkDirty();
  previewBroadcast();
});

els.wanderRange?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.enableHighTierAgent?.addEventListener('change', () => {
  updateHighTierOptionsUI();
  checkDirty();
  previewBroadcast();
});

els.highTierAgent?.addEventListener('change', () => {
  snapshotCurrentHighTierInputs(activeHighTierAgentId);
  const nextAgent = els.highTierAgent.value || 'codex';
  activeHighTierAgentId = nextAgent;
  loadHighTierInputsForAgent(nextAgent);
  renderHighTierDetectBadge();
  if (els.highTierTestStatus) els.highTierTestStatus.style.display = 'none';
  checkDirty();
});

els.highTierBinaryPath?.addEventListener('input', () => {
  const activeAgent = els.highTierAgent ? els.highTierAgent.value : 'codex';
  const val = els.highTierBinaryPath.value.trim();
  if (val) {
    workingBinaryPaths[activeAgent] = val;
  } else {
    delete workingBinaryPaths[activeAgent];
  }
  checkDirty();
  previewBroadcast();
});

els.highTierBinaryPath?.addEventListener('blur', () => {
  refreshDetectedCliAgents();
});

document.getElementById('btn-pick-high-tier-binary')?.addEventListener('click', async () => {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const picked = await ipcRenderer.invoke('cli-agent-pick-binary');
  if (picked && els.highTierBinaryPath) {
    const activeAgent = els.highTierAgent ? els.highTierAgent.value : 'codex';
    els.highTierBinaryPath.value = picked;
    workingBinaryPaths[activeAgent] = picked;
    checkDirty();
    previewBroadcast();
    refreshDetectedCliAgents();
  }
});

els.highTierEffort?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.highTierModel?.addEventListener('input', () => {
  checkDirty();
  previewBroadcast();
});

els.highTierSandbox?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.highTierWorkdir?.addEventListener('input', () => {
  renderRecentWorkdirsList();
  checkDirty();
  previewBroadcast();
});

document.getElementById('btn-detect-cli-agents')?.addEventListener('click', () => {
  refreshDetectedCliAgents();
});

document.getElementById('btn-open-agy-docs')?.addEventListener('click', () => {
  shell.openExternal('https://antigravity.google/docs/getting-started');
});

document.querySelectorAll('.btn-copy-cli-cmd').forEach((btn) => {
  btn.addEventListener('click', () => {
    const cmd = btn.getAttribute('data-cmd') || '';
    if (!cmd) return;
    try {
      const { clipboard } = require('electron');
      if (clipboard) clipboard.writeText(cmd);
    } catch (_) {}
    const orig = btn.textContent;
    btn.textContent = '✅ 已複製';
    setTimeout(() => { btn.textContent = orig; }, 1200);
  });
});

document.getElementById('btn-pick-high-tier-workdir')?.addEventListener('click', async () => {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const picked = await ipcRenderer.invoke('cli-agent-pick-workdir');
  if (picked && els.highTierWorkdir) {
    els.highTierWorkdir.value = picked;
    addRecentWorkdirItem(picked);
    checkDirty();
    previewBroadcast();
  }
});

document.getElementById('btn-add-recent-workdir')?.addEventListener('click', async () => {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const picked = await ipcRenderer.invoke('cli-agent-pick-workdir');
  if (picked) {
    addRecentWorkdirItem(picked);
    checkDirty();
    previewBroadcast();
  }
});

document.getElementById('btn-test-cli-agent')?.addEventListener('click', async () => {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const btn = document.getElementById('btn-test-cli-agent');
  const statusEl = els.highTierTestStatus;
  if (btn) btn.disabled = true;
  if (statusEl) {
    statusEl.style.display = 'block';
    statusEl.style.background = '#eef2ff';
    statusEl.style.color = '#3730a3';
    statusEl.textContent = '⏳ 正在呼叫本機高階 CLI 進行連線測試（約需數秒）...';
  }
  try {
    const activeAgent = els.highTierAgent ? els.highTierAgent.value : 'codex';
    snapshotCurrentHighTierInputs(activeAgent);
    const res = await ipcRenderer.invoke('cli-agent-test', {
      highTierAgent: activeAgent,
      highTierModel: els.highTierModel ? els.highTierModel.value.trim() : '',
      highTierWorkdir: els.highTierWorkdir ? els.highTierWorkdir.value.trim() : '',
      highTierBinaryPaths: { ...workingBinaryPaths },
      highTierAgentConfigs: cloneSettingsObject(workingHighTierConfigs)
    });
    if (statusEl) {
      if (res && res.ok) {
        const sec = ((res.elapsedMs || 0) / 1000).toFixed(1);
        statusEl.style.background = '#ecfdf5';
        statusEl.style.color = '#065f46';
        statusEl.style.whiteSpace = 'pre-wrap';
        let fallbackNote = '';
        if (res.fallbackFrom && res.model) {
          if (els.highTierModel) {
            els.highTierModel.value = res.model;
            checkDirty();
            previewBroadcast();
          }
          fallbackNote = `（原 ${res.fallbackFrom} 不支援，已自動降級並填入下方「指定模型名稱」，按「儲存設定」即可固定使用）`;
        }
        statusEl.textContent = `✅ 測試成功！使用模型：${res.model || 'Default'}${fallbackNote}（耗時 ${sec}s，回覆：${String(res.text || '').slice(0, 40)}）`;
      } else {
        statusEl.style.background = '#fef2f2';
        statusEl.style.color = '#991b1b';
        statusEl.style.whiteSpace = 'pre-wrap';
        statusEl.style.userSelect = 'text';
        const errMsg = (res && res.error) || '未知錯誤';
        const hintLine = (res && res.hint) ? `\n💡 建議：${res.hint}` : '';
        const fullText = `❌ 測試失敗：${errMsg}${hintLine}`;
        statusEl.innerHTML = '';
        const textSpan = document.createElement('div');
        textSpan.style.userSelect = 'text';
        textSpan.style.cursor = 'text';
        textSpan.textContent = fullText;
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.textContent = '📋 複製錯誤訊息';
        copyBtn.style.cssText = 'margin-top: 6px; padding: 3px 9px; font-size: 11px; border-radius: 5px; border: 1px solid #fca5a5; background: #ffffff; color: #991b1b; cursor: pointer; font-weight: 600;';
        copyBtn.addEventListener('click', () => {
          try {
            clipboard.writeText(fullText);
            copyBtn.textContent = '✅ 已複製！';
            setTimeout(() => { copyBtn.textContent = '📋 複製錯誤訊息'; }, 1500);
          } catch (_) {}
        });
        statusEl.appendChild(textSpan);
        statusEl.appendChild(copyBtn);
      }
    }
  } catch (err) {
    if (statusEl) {
      statusEl.style.background = '#fef2f2';
      statusEl.style.color = '#991b1b';
      statusEl.textContent = `❌ 測試發生例外：${err.message}`;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});

els.showStatusBars?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.showStatusBarNumbers?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.enableHungerSystem?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

els.enableCpuSweat?.addEventListener('change', () => {
  checkDirty();
  previewBroadcast();
});

// 3. 角色動作與一體化睡姿展演預覽
const posePreviewBtns = document.querySelectorAll('.pose-preview-btn');
posePreviewBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const pose = btn.getAttribute('data-pose') || 'clear';
    posePreviewBtns.forEach((b) => b.classList.remove('active'));
    if (pose !== 'clear') btn.classList.add('active');
    ipcRenderer.send('preview-pet-pose', pose);
  });
});

function updateBedEditUI() {
  // 一體化睡姿圖已取代舊版手動床鋪對齊，保留空函式以確保向下相容
}

document.getElementById('btn-reset-chat-size')?.addEventListener('click', () => {
  const display = getDetectedDisplaySize();
  const rec = getAdaptiveChatSize(display.width, display.height);
  if (els.chatSizeMode) els.chatSizeMode.value = 'auto';
  if (els.chatWidth) els.chatWidth.value = rec.width;
  if (els.chatHeight) els.chatHeight.value = rec.height;
  updateChatSizeInfoBanner();
  updateLabels();
  checkDirty();
  previewBroadcast();
});

// 桌面對話框縮放或床位拖曳時收到的廣播（僅更新暫存草稿，不直接寫入硬碟）
ipcRenderer.on('update-settings-ui', (event, data) => {
  if (!data || typeof data !== 'object') return;
  if (data.chatSizeMode !== undefined && els.chatSizeMode) {
    els.chatSizeMode.value = data.chatSizeMode;
    draftSettings.chatSizeMode = data.chatSizeMode;
  }
  if (data.chatWidth !== undefined && els.chatWidth) {
    els.chatWidth.value = data.chatWidth;
    draftSettings.chatWidth = data.chatWidth;
  }
  if (data.chatHeight !== undefined && els.chatHeight) {
    els.chatHeight.value = data.chatHeight;
    draftSettings.chatHeight = data.chatHeight;
  }
  if (data.bedX !== undefined) {
    draftSettings.bedX = data.bedX;
  }
  if (data.bedY !== undefined) {
    draftSettings.bedY = data.bedY;
  }
  petState.settings = draftSettings;
  updateChatSizeInfoBanner();
  updateLabels();
  checkDirty();
});

ipcRenderer.on('display-metrics-changed', () => {
  if (els.chatSizeMode && els.chatSizeMode.value === 'auto') {
    const display = getDetectedDisplaySize();
    const rec = getAdaptiveChatSize(display.width, display.height);
    if (els.chatWidth) els.chatWidth.value = rec.width;
    if (els.chatHeight) els.chatHeight.value = rec.height;
  }
  updateChatSizeInfoBanner();
  updateLabels();
});

// 4. 按鈕行為
document.getElementById('btn-save-all').addEventListener('click', () => {
  saveSettings();
  alert('✅ 設定已成功儲存並套用！');
  if (pendingClose) {
    pendingClose = false;
    window.close();
  }
});

document.getElementById('btn-reset').addEventListener('click', () => {
  if (confirm('確定要將所有設定還原為預設值嗎？（會先套用到暫存草稿，點擊「儲存設定」才會正式寫入）')) {
    draftSettings = cloneSettingsObject(defaultSettings);
    petState.settings = draftSettings;
    initUI();
    previewBroadcast();
    setDirty(true);
  }
});

// 5. 關於與外部連結
document.getElementById('link-github').addEventListener('click', (e) => {
  e.preventDefault();
  shell.openExternal('https://github.com/NCard/codex-pet');
});

document.getElementById('link-issues').addEventListener('click', (e) => {
  e.preventDefault();
  shell.openExternal('https://github.com/NCard/codex-pet/issues');
});

document.getElementById('btn-open-onboarding')?.addEventListener('click', () => {
  ipcRenderer.send('open-guide', 'onboarding');
});

document.getElementById('btn-open-features')?.addEventListener('click', () => {
  ipcRenderer.send('open-guide', 'features');
});

// 檢查更新
const btnCheckUpdate = document.getElementById('btn-check-update');
const updateMsg = document.getElementById('update-msg');

btnCheckUpdate.addEventListener('click', () => {
  updateMsg.style.display = 'block';
  btnCheckUpdate.disabled = true;
  btnCheckUpdate.innerText = '檢查中...';
  ipcRenderer.send('check-update-manual');
});

ipcRenderer.on('update-check-done', () => {
  updateMsg.style.display = 'none';
  btnCheckUpdate.disabled = false;
  btnCheckUpdate.innerText = '手動檢查更新';
});

// 6. 離開關閉確認 (Modal)
const confirmModal = document.getElementById('confirm-modal');
const btnModalSave = document.getElementById('btn-modal-save');
const btnModalDiscard = document.getElementById('btn-modal-discard');
const btnModalCancel = document.getElementById('btn-modal-cancel');

window.addEventListener('beforeunload', (e) => {
  if (isBedEditing) {
    ipcRenderer.send('toggle-bed-edit', false);
  }
  if (isDirty && !pendingClose) {
    e.returnValue = false; // 阻止預設關閉
    confirmModal.style.display = 'flex';
  }
});

btnModalSave.addEventListener('click', () => {
  saveSettings();
  confirmModal.style.display = 'none';
  pendingClose = true;
  window.close();
});

btnModalDiscard.addEventListener('click', () => {
  revertSettings();
  confirmModal.style.display = 'none';
  pendingClose = true;
  window.close();
});

btnModalCancel.addEventListener('click', () => {
  confirmModal.style.display = 'none';
});

ipcRenderer.on('reload-data', () => {
  pendingClose = false;
  if (confirmModal) confirmModal.style.display = 'none';
  loadCommittedStateFromDisk();
  initUI();
  setDirty(false);
});

// ── 多 Agent 桌面監控狀態顯示與導覽頁跳轉 (AgentHub) ──
function renderAgentHubStatus(snapshot) {
  const badgeEl = document.getElementById('agent-hub-status-badge');
  const summaryEl = document.getElementById('agent-hub-status-summary');
  if (!snapshot) return;

  if (badgeEl) {
    if (snapshot.isRunning) {
      badgeEl.textContent = `監聽中 :${snapshot.port}`;
      badgeEl.className = 'quota-badge safe';
    } else {
      badgeEl.textContent = '已停用';
      badgeEl.className = 'quota-badge';
    }
  }

  if (summaryEl) {
    const bridges = Array.isArray(snapshot.bridges) ? snapshot.bridges : [];
    const bridgeInfo = bridges.length > 0
      ? bridges.map((b) => {
        const tag = !b.protocolCompatible
          ? '⚠️ 協議不符'
          : (b.versionMatched ? `✅ 已配對 v${b.bridgeVersion}` : `🔄 v${b.bridgeVersion}（可更新至 v${snapshot.appVersion}）`);
        return `${b.agent}: ${tag}`;
      }).join(' ｜ ')
      : '尚未收到外部橋接事件（請點「📖 前往橋接安裝教學」完成設定）';
    summaryEl.textContent = `協議版本：v${snapshot.protocolVersion}（App v${snapshot.appVersion}）｜活躍任務：${snapshot.counts?.total || 0} 筆\n已連線橋接：${bridgeInfo}`;
    summaryEl.style.whiteSpace = 'pre-line';
  }
}

function loadAgentHubInfo() {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  ipcRenderer.invoke('agent-hub-get-snapshot')
    .then((res) => {
      if (res && res.snapshot) renderAgentHubStatus(res.snapshot);
    })
    .catch(() => {});
}

document.getElementById('btn-open-agent-hub')?.addEventListener('click', () => {
  ipcRenderer.send('open-agent-hub');
});
document.getElementById('btn-test-agent-hub')?.addEventListener('click', () => {
  ipcRenderer.send('agent-hub-demo');
});
document.getElementById('btn-open-bridge-guide')?.addEventListener('click', () => {
  ipcRenderer.send('open-guide', 'bridges');
});
els.enableAgentHub?.addEventListener('change', () => {
  checkDirty();
});
els.enableAgentHubApproval?.addEventListener('change', () => {
  checkDirty();
});
els.agentHubCompletedHideMode?.addEventListener('change', () => {
  checkDirty();
});

ipcRenderer.on('agent-hub-state', (_e, snapshot) => {
  renderAgentHubStatus(snapshot);
});

ipcRenderer.on('settings-focus-section', (_e, sectionId) => {
  if (sectionId === 'agent-hub') {
    document.querySelector('.tab-btn[data-tab="tab-general"]')?.click();
    document.querySelector('.sub-tab-btn[data-subtab="subtab-model"]')?.click();
    setTimeout(() => {
      const targetSec = document.getElementById('section-agent-hub');
      if (targetSec) {
        targetSec.classList.remove('is-collapsed');
        targetSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 80);
  }
});

// 每個設定區塊標題支援點擊收合／展開（同頁籤手風琴模式：一次只展開一項；搜尋時自動展開命中區塊）
function initCollapsibleSections() {
  const sections = Array.from(document.querySelectorAll('.section'));
  const groups = new Map();

  sections.forEach((section) => {
    if (section.dataset.collapsibleInit === '1') return;
    const directTitle = Array.from(section.children).find((el) => el.classList && el.classList.contains('section-title'));
    const headerRow = directTitle || (section.firstElementChild && section.firstElementChild.querySelector('.section-title') ? section.firstElementChild : null);
    if (!headerRow) return;

    const groupEl = section.closest('.subtab-content') || section.closest('.tab-content') || section.parentElement;
    if (!groups.has(groupEl)) groups.set(groupEl, []);
    groups.get(groupEl).push(section);

    section.dataset.collapsibleInit = '1';
    section.classList.add('is-collapsible');
    headerRow.classList.add('section-collapse-header');
    headerRow.title = '點擊收合或展開此設定區塊';

    const arrow = document.createElement('span');
    arrow.className = 'section-collapse-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '▾';
    headerRow.appendChild(arrow);

    headerRow.addEventListener('click', (e) => {
      if (e.target && e.target.closest('button, input, select, textarea, a, label')) return;
      const willExpand = section.classList.contains('is-collapsed');
      if (willExpand) {
        const siblings = groups.get(groupEl) || [];
        siblings.forEach((sib) => {
          if (sib !== section) sib.classList.add('is-collapsed');
        });
        section.classList.remove('is-collapsed');

        // 展開後微調滾輪位置：避免上方區塊收合造成跳動過頭，或展開內容被下方懸浮列遮住
        window.requestAnimationFrame(() => {
          const rect = section.getBoundingClientRect();
          const topMargin = 12;
          const bottomSafe = window.innerHeight - 78; // 預留底部懸浮操作列高度
          let targetTop = null;

          if (rect.top < topMargin) {
            targetTop = Math.max(0, window.scrollY + rect.top - topMargin);
          } else if (rect.bottom > bottomSafe) {
            const neededDown = rect.bottom - bottomSafe;
            const maxDown = Math.max(0, rect.top - topMargin);
            const delta = Math.min(neededDown, maxDown);
            if (delta > 2) {
              targetTop = Math.max(0, window.scrollY + delta);
            }
          }

          if (targetTop !== null && typeof window.scrollTo === 'function') {
            window.scrollTo({ top: targetTop, behavior: 'smooth' });
          }
        });
      } else {
        section.classList.add('is-collapsed');
      }
    });
  });

  // 初始狀態：每個頁籤／子頁籤預設只展開第一項，其餘收合保持專注
  groups.forEach((list) => {
    list.forEach((sec, idx) => {
      if (idx > 0) sec.classList.add('is-collapsed');
    });
  });

  const searchInputEl = document.getElementById('settings-search-input');
  if (searchInputEl) {
    searchInputEl.addEventListener('input', () => {
      if (searchInputEl.value.trim()) {
        document.querySelectorAll('.section.is-collapsed').forEach((sec) => {
          sec.classList.remove('is-collapsed');
        });
      } else {
        groups.forEach((list) => {
          list.forEach((sec, idx) => {
            sec.classList.toggle('is-collapsed', idx > 0);
          });
        });
      }
    });
  }
}

initCollapsibleSections();
initUI();
loadAgentHubInfo();
