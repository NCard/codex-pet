/**
 * 全域預設設定單一真相來源 (default_settings.js / Single Source of Truth)
 * 集中管理所有跨視窗共用之預設設定值與快捷鍵格式轉換，
 * 避免 main / settings / guide / app_info / tests 各自重複硬編碼。
 */

const { DEFAULT_SOUND_VOLUME } = require('./audio');
const { DEFAULT_THEME_ID } = require('./themes');

const DEFAULT_SUMMON_SHORTCUT = 'Alt+Shift+W';

/**
 * 將設定中的快捷鍵正規化為使用者介面顯示格式（CommandOrControl → Ctrl）
 */
function normalizeShortcutDisplay(shortcut) {
  const raw = typeof shortcut === 'string' && shortcut.trim()
    ? shortcut.trim()
    : DEFAULT_SUMMON_SHORTCUT;
  return raw.replace(/CommandOrControl/g, 'Ctrl');
}

/**
 * 將快捷鍵格式化為帶空格的易讀標籤（例如 'Alt+Shift+W' → 'Alt + Shift + W'）
 */
function formatShortcutSpaced(shortcut) {
  return normalizeShortcutDisplay(shortcut).replace(/\s*\+\s*/g, ' + ');
}

/**
 * 將使用者設定的快捷鍵轉換為 Electron globalShortcut Accelerator 格式
 */
function toElectronAccelerator(shortcut) {
  const raw = typeof shortcut === 'string' && shortcut.trim()
    ? shortcut.trim()
    : DEFAULT_SUMMON_SHORTCUT;
  return raw.replace(/Ctrl/g, 'CommandOrControl');
}

const DEFAULT_SETTINGS = Object.freeze({
  theme: DEFAULT_THEME_ID,
  petScale: 180,
  enablePetShadow: true,
  enableSpriteAnim: true,
  keepAboveFullscreen: true,
  topmostIgnoreSnippingCapture: true,
  topmostIgnoreRules: [],
  enableWandering: true,
  wanderFrequency: 'normal',
  wanderSpeed: 2.5,
  wanderRange: 'medium',
  showStatusBars: true,
  showStatusBarNumbers: false,
  enableHungerSystem: true,
  enableCpuSweat: true,
  animSpeed: 1.0,
  chatSizeMode: 'auto',
  chatWidth: 350,
  chatHeight: 250,
  chatAutoHideSeconds: 0,
  chatAutoHidePauseOnHover: true,
  enableMonologue: true,
  monologueFrequency: 'normal',
  monologueSleepDream: true,
  monologueUseAI: false,
  aiProvider: 'gemini',
  apiKey: '',
  aiBaseUrl: '',
  aiModel: 'gemini-3.5-flash-lite',
  providerConfigs: Object.freeze({}),
  thinkingLevel: 'medium',
  enableHighTierAgent: false,
  highTierAgent: 'codex',
  highTierEffort: 'medium',
  highTierModel: '',
  highTierSandbox: 'read-only',
  highTierWorkdir: '',
  highTierRecentWorkdirs: Object.freeze([]),
  highTierBinaryPaths: Object.freeze({}),
  highTierAgentConfigs: Object.freeze({}),
  aiScenario: 'general',
  aiCustomScenario: '',
  aiPersonality: 'default',
  aiCustomPrompt: '',
  contextTimeout: 5,
  summonShortcut: DEFAULT_SUMMON_SHORTCUT,
  enableClipboard: false,
  enableClipboardSmartWatch: false,
  enableAlarmStalking: true,
  enableAlarmScreenJump: true,
  alarmStalkingDelay: 15,
  enableAlarmSound: true,
  soundVolume: DEFAULT_SOUND_VOLUME,
  enableHourlyChime: true,
  enableWaterReminder: true,
  waterIntervalMinutes: 60,
  waterWeightKg: 65,
  waterActivityLevel: 'normal',
  waterDailyGoalMl: 2150,
  waterCupMl: 250,
  enableHourlyChimeSound: true,
  enableAgentHub: true,
  enableAgentHubApproval: false,
  agentHubCompletedHideMode: 'auto'
});

function createDefaultSettings() {
  return {
    ...DEFAULT_SETTINGS,
    providerConfigs: {},
    highTierRecentWorkdirs: [],
    highTierBinaryPaths: {},
    highTierAgentConfigs: {}
  };
}

module.exports = {
  DEFAULT_SUMMON_SHORTCUT,
  DEFAULT_SETTINGS,
  createDefaultSettings,
  normalizeShortcutDisplay,
  formatShortcutSpaced,
  toElectronAccelerator
};
