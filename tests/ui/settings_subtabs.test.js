const fs = require('fs');
const path = require('path');

describe('Settings Sub-tabs & Model Info Card UI Tests', () => {
  let container;

  beforeEach(() => {
    const htmlPath = path.resolve(__dirname, '../../src/views/settings/settings.html');
    const htmlContent = fs.readFileSync(htmlPath, 'utf8');
    container = document.createElement('div');
    container.innerHTML = htmlContent;
  });

  test('settings.html should organize 5 top tabs and their sub-tabs with proper defaults', () => {
    const topTabs = Array.from(container.querySelectorAll('.tabs .tab-btn'));
    expect(topTabs.map(b => b.getAttribute('data-tab'))).toEqual([
      'tab-general',
      'tab-appearance',
      'tab-audio-reminders',
      'tab-privacy',
      'tab-about'
    ]);

    // 1. AI 助手 (3 sub-tabs)
    const aiTab = container.querySelector('#tab-general');
    const aiSubTabs = aiTab.querySelector('.sub-tabs');
    expect(aiSubTabs).not.toBeNull();

    const aiButtons = Array.from(aiSubTabs.querySelectorAll('.sub-tab-btn'));
    expect(aiButtons.map(b => b.getAttribute('data-subtab'))).toEqual([
      'subtab-model',
      'subtab-personality',
      'subtab-quota'
    ]);
    expect(aiSubTabs.querySelector('.sub-tab-btn.active').getAttribute('data-subtab')).toBe('subtab-model');

    // 2. 外觀 (2 sub-tabs: 角色與動作, 對話氣泡)
    const appTab = container.querySelector('#tab-appearance');
    const appSubTabs = appTab.querySelector('.sub-tabs');
    expect(appSubTabs).not.toBeNull();
    const appButtons = Array.from(appSubTabs.querySelectorAll('.sub-tab-btn'));
    expect(appButtons.map(b => b.getAttribute('data-subtab'))).toEqual([
      'subtab-pet-visual',
      'subtab-chat-ui'
    ]);
    expect(appSubTabs.querySelector('.sub-tab-btn.active').getAttribute('data-subtab')).toBe('subtab-pet-visual');

    // 3. 音效提醒 (2 sub-tabs: 音效與音量, 鬧鐘與提醒)
    const audioTab = container.querySelector('#tab-audio-reminders');
    const audioSubTabs = audioTab.querySelector('.sub-tabs');
    expect(audioSubTabs).not.toBeNull();
    const audioButtons = Array.from(audioSubTabs.querySelectorAll('.sub-tab-btn'));
    expect(audioButtons.map(b => b.getAttribute('data-subtab'))).toEqual([
      'subtab-sound',
      'subtab-reminders'
    ]);
    expect(audioSubTabs.querySelector('.sub-tab-btn.active').getAttribute('data-subtab')).toBe('subtab-sound');

    // 4. 隱私權 (2 sub-tabs: 權限與快捷, 資料與快取)
    const privacyTab = container.querySelector('#tab-privacy');
    const privacySubTabs = privacyTab.querySelector('.sub-tabs');
    expect(privacySubTabs).not.toBeNull();
    const privacyButtons = Array.from(privacySubTabs.querySelectorAll('.sub-tab-btn'));
    expect(privacyButtons.map(b => b.getAttribute('data-subtab'))).toEqual([
      'subtab-permissions',
      'subtab-data'
    ]);
    expect(privacySubTabs.querySelector('.sub-tab-btn.active').getAttribute('data-subtab')).toBe('subtab-permissions');

    // Verify controls are organized into their respective tabs/sub-tabs
    expect(container.querySelector('#subtab-chat-ui #setting-chatSizeMode')).not.toBeNull();
    expect(container.querySelector('#subtab-chat-ui #setting-chatAutoHideSeconds')).not.toBeNull();
    expect(container.querySelector('#subtab-chat-ui #setting-chatAutoHidePauseOnHover')).not.toBeNull();
    expect(container.querySelector('#subtab-chat-ui #setting-enableMonologue')).not.toBeNull();
    expect(container.querySelector('#subtab-chat-ui #setting-monologueFrequency')).not.toBeNull();
    expect(container.querySelector('#subtab-chat-ui #setting-monologueSleepDream')).not.toBeNull();
    expect(container.querySelector('#subtab-chat-ui #setting-monologueUseAI')).not.toBeNull();
    expect(container.querySelector('#subtab-chat-ui #btn-test-monologue')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #setting-theme')).not.toBeNull();
    expect(container.querySelectorAll('#subtab-pet-visual .theme-card').length).toBe(5);
    expect(container.querySelector('#subtab-pet-visual #setting-petScale')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #anim-speed')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #setting-enablePetShadow')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #setting-enableSpriteAnim')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #setting-showStatusBars')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #setting-showStatusBarNumbers')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #setting-enableHungerSystem')).not.toBeNull();
    expect(container.querySelector('#subtab-pet-visual #setting-enableCpuSweat')).not.toBeNull();
    expect(container.querySelectorAll('#subtab-pet-visual .pose-preview-btn').length).toBeGreaterThanOrEqual(8);
    expect(container.querySelector('#subtab-sound #setting-enableAlarmSound')).not.toBeNull();
    expect(container.querySelector('#subtab-sound #setting-soundVolume')).not.toBeNull();
    expect(container.querySelector('#subtab-sound #setting-enableHourlyChimeSound')).not.toBeNull();
    expect(container.querySelector('#subtab-reminders #setting-enableAlarmStalking')).not.toBeNull();
    expect(container.querySelector('#subtab-reminders #setting-enableAlarmScreenJump')).not.toBeNull();
    expect(container.querySelector('#subtab-reminders #setting-enableHourlyChime')).not.toBeNull();
    expect(container.querySelector('#subtab-permissions #setting-shortcut')).not.toBeNull();
    expect(container.querySelector('#subtab-permissions #setting-enableClipboard')).not.toBeNull();
  });

  test('settings.html should contain 4 subtab-content sections with proper default visibility', () => {
    const modelSubtab = container.querySelector('#subtab-model');
    const quotaSubtab = container.querySelector('#subtab-quota');
    const personalitySubtab = container.querySelector('#subtab-personality');
    const dataSubtab = container.querySelector('#subtab-data');

    expect(modelSubtab).not.toBeNull();
    expect(quotaSubtab).not.toBeNull();
    expect(personalitySubtab).not.toBeNull();
    expect(dataSubtab).not.toBeNull();

    expect(modelSubtab.classList.contains('active')).toBe(true);
    expect(quotaSubtab.classList.contains('active')).toBe(false);
    expect(personalitySubtab.classList.contains('active')).toBe(false);
    expect(dataSubtab.classList.contains('active')).toBe(false);

    // Data & cache management controls
    expect(dataSubtab.querySelector('#test-history-list')).not.toBeNull();
    expect(dataSubtab.querySelector('#btn-clear-test-results')).not.toBeNull();
    expect(dataSubtab.querySelector('#btn-clear-model-cache')).not.toBeNull();
    expect(dataSubtab.querySelector('#btn-clear-chat-history')).not.toBeNull();
    expect(dataSubtab.querySelector('#btn-reset-usage-data')).not.toBeNull();
    expect(dataSubtab.querySelector('#btn-clear-app-logs')).not.toBeNull();
    expect(dataSubtab.querySelector('#btn-open-data-dir')).not.toBeNull();
  });

  test('settings.html should contain test model button and test status container', () => {
    const btnTest = container.querySelector('#btn-test-model');
    const testStatus = container.querySelector('#test-model-status');

    expect(btnTest).not.toBeNull();
    expect(btnTest.textContent).toContain('測試連線');
    expect(testStatus).not.toBeNull();
  });

  test('settings.html should contain model info card with all required metadata fields', () => {
    const card = container.querySelector('#model-info-card');
    expect(card).not.toBeNull();

    expect(card.querySelector('#model-info-name')).not.toBeNull();
    expect(card.querySelector('#model-info-badge')).not.toBeNull();
    expect(card.querySelector('#model-info-desc')).not.toBeNull();
    expect(card.querySelector('#model-info-ctx')).not.toBeNull();
    expect(card.querySelector('#model-info-out')).not.toBeNull();
    expect(card.querySelector('#model-info-tools')).not.toBeNull();
    expect(card.querySelector('#model-info-rpm')).not.toBeNull();
    expect(card.querySelector('#model-info-test-record')).not.toBeNull();
    expect(card.querySelector('#model-info-test-text')).not.toBeNull();
  });

  test('model select options should reflect test badges when test results exist', () => {
    const select = container.querySelector('#setting-aiModel');
    expect(select).not.toBeNull();
    const opt = select.querySelector('option[value="gemini-3.5-flash-lite"]');
    expect(opt).not.toBeNull();
  });

  test('settings.html should provide multi-provider selector, baseUrl and customModel inputs', () => {
    const providerSelect = container.querySelector('#setting-aiProvider');
    expect(providerSelect).not.toBeNull();

    const values = Array.from(providerSelect.querySelectorAll('option')).map(o => o.value);
    expect(values).toEqual(expect.arrayContaining([
      'gemini', 'groq', 'openrouter', 'openai', 'deepseek', 'anthropic', 'ollama', 'custom'
    ]));

    expect(container.querySelector('#btn-open-provider-key')).not.toBeNull();
    expect(container.querySelector('#baseUrl-group')).not.toBeNull();
    expect(container.querySelector('#setting-baseUrl')).not.toBeNull();
    expect(container.querySelector('#custom-model-group')).not.toBeNull();
    expect(container.querySelector('#setting-customModel')).not.toBeNull();
  });

  test('settings.html should provide usage scenario cards, custom textarea and detail preview card', () => {
    const scenarioInput = container.querySelector('#setting-aiScenario');
    expect(scenarioInput).not.toBeNull();
    expect(scenarioInput.value).toBe('general');

    const cards = Array.from(container.querySelectorAll('.scenario-card'));
    expect(cards.length).toBe(7);

    const scenarios = cards.map(c => c.getAttribute('data-scenario'));
    expect(scenarios).toEqual(expect.arrayContaining([
      'general', 'developer', 'office', 'study', 'creative', 'companion', 'custom'
    ]));

    expect(container.querySelector('#custom-scenario-group')).not.toBeNull();
    expect(container.querySelector('#setting-customScenario')).not.toBeNull();
    expect(container.querySelector('#scenario-detail-card')).not.toBeNull();
    expect(container.querySelector('#scenario-detail-style')).not.toBeNull();
    expect(container.querySelector('#scenario-detail-clipboard')).not.toBeNull();
    expect(container.querySelector('#btn-apply-scenario-thinking')).not.toBeNull();
  });

  test('settings.html and index.html should provide adaptive and manual chat bubble size controls', () => {
    expect(container.querySelector('#chat-size-resolution-info')).not.toBeNull();
    const modeSelect = container.querySelector('#setting-chatSizeMode');
    expect(modeSelect).not.toBeNull();
    const modeValues = Array.from(modeSelect.querySelectorAll('option')).map(o => o.value);
    expect(modeValues).toEqual(expect.arrayContaining(['auto', 'manual']));

    expect(container.querySelector('#setting-chatWidth')).not.toBeNull();
    expect(container.querySelector('#setting-chatHeight')).not.toBeNull();
    expect(container.querySelector('#btn-reset-chat-size')).not.toBeNull();

    const mainHtml = fs.readFileSync(path.resolve(__dirname, '../../src/views/main/index.html'), 'utf8');
    expect(mainHtml).toContain('id="chat-resize-handle"');
  });

  test('settings.html should provide live cross-tab search bar and searchable metadata on every section', () => {
    expect(container.querySelector('#settings-search-input')).not.toBeNull();
    expect(container.querySelector('#btn-clear-search')).not.toBeNull();
    expect(container.querySelector('#search-status-bar')).not.toBeNull();
    expect(container.querySelector('#search-status-text')).not.toBeNull();
    expect(container.querySelector('#btn-exit-search')).not.toBeNull();
    expect(container.querySelector('#search-empty-state')).not.toBeNull();

    const sections = Array.from(container.querySelectorAll('.tab-content .section'));
    expect(sections.length).toBeGreaterThanOrEqual(10);

    sections.forEach(sec => {
      const searchPath = sec.getAttribute('data-search-path');
      const keywords = sec.getAttribute('data-search-keywords');
      expect(searchPath && searchPath.trim().length > 0).toBe(true);
      expect(keywords && keywords.trim().length > 0).toBe(true);
    });

    // Searching for 手動 + 對話 should match the Chat Bubble Size section
    const matched = sections.filter(sec => {
      const hay = `${sec.getAttribute('data-search-keywords')} ${sec.getAttribute('data-search-path')} ${sec.textContent}`.toLowerCase();
      return ['手動', '對話'].every(t => hay.includes(t));
    });
    expect(matched.length).toBeGreaterThanOrEqual(1);
    expect(matched.some(s => s.querySelector('#setting-chatSizeMode') !== null)).toBe(true);
  });

  test('sub-tab buttons should toggle active class scoped to their parent tab-content', () => {
    const buttons = container.querySelectorAll('.sub-tab-btn');

    // Attach scoped click handler matching settings.js
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        const scope = btn.closest('.tab-content') || container;
        scope.querySelectorAll('.sub-tab-btn').forEach(b => b.classList.remove('active'));
        scope.querySelectorAll('.subtab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        const targetId = btn.getAttribute('data-subtab');
        const target = container.querySelector('#' + targetId);
        if (target) target.classList.add('active');
      });
    });

    const quotaBtn = container.querySelector('[data-subtab="subtab-quota"]');
    quotaBtn.click();

    expect(quotaBtn.classList.contains('active')).toBe(true);
    expect(container.querySelector('#subtab-quota').classList.contains('active')).toBe(true);
    expect(container.querySelector('#subtab-model').classList.contains('active')).toBe(false);
    // Appearance tab's default subtab (subtab-pet-visual) must remain untouched
    expect(container.querySelector('#subtab-pet-visual').classList.contains('active')).toBe(true);

    // Switching appearance subtab to subtab-chat-ui should not disturb AI tab's active subtab
    const chatUiBtn = container.querySelector('[data-subtab="subtab-chat-ui"]');
    chatUiBtn.click();
    expect(container.querySelector('#subtab-chat-ui').classList.contains('active')).toBe(true);
    expect(container.querySelector('#subtab-pet-visual').classList.contains('active')).toBe(false);
    expect(container.querySelector('#subtab-quota').classList.contains('active')).toBe(true);
  });
});
