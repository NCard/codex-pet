const { ipcRenderer, shell, clipboard } = require('electron');
const fs = require('fs');
const { petStatePath } = require('../../utils/paths');
const { AIProviderFactory } = require('../../services/ai_provider');
const { getScenarioPreset } = require('../../utils/scenarios');
const { formatShortcutSpaced } = require('../../utils/default_settings');
const { getAntigravityIconSvg, getCodexIconSvg, getHubIconSvg, hydrateUiIcons } = require('../../utils/ui_icons');
const modelCache = require('../../utils/model_cache');

// 套用統一雙色向量圖示至導覽頁與多代理橋接頁籤
hydrateUiIcons(document);
const guideIconHub = document.getElementById('guide-icon-hub');
if (guideIconHub) guideIconHub.innerHTML = getHubIconSvg({ size: 16 });
const guideIconAgy = document.getElementById('guide-icon-agy');
if (guideIconAgy) guideIconAgy.innerHTML = getAntigravityIconSvg({ size: 14 });
const guideIconCodex = document.getElementById('guide-icon-codex');
if (guideIconCodex) guideIconCodex.innerHTML = getCodexIconSvg({ size: 14 });

const TOTAL_STEPS = 4;
let currentStep = 1;
let selectedScenario = 'general';
let petState = { settings: {} };

// 讀取版本號
try {
  const pkg = require('../../../package.json');
  const pillEl = document.getElementById('guide-version-pill');
  const subEl = document.getElementById('guide-version-sub');
  if (pillEl && pkg?.version) {
    pillEl.innerText = `v${pkg.version}`;
  }
  if (subEl && pkg?.version) {
    subEl.innerText = '你的桌面 AI 效率與療癒夥伴 🥝';
  }
} catch (_) {}

// 讀取現存設定
function loadCurrentState() {
  try {
    if (fs.existsSync(petStatePath)) {
      petState = JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
    }
  } catch (e) {
    console.error('Failed to load petState in guide:', e);
  }
  if (!petState || typeof petState !== 'object') petState = {};
  if (!petState.settings || typeof petState.settings !== 'object') petState.settings = {};

  // 動態套用目前生效（或預設）的召喚快捷鍵，確保導覽頁永不與設定脫節
  const shortcutLabel = formatShortcutSpaced(petState.settings.summonShortcut);
  document.querySelectorAll('[data-summon-shortcut]').forEach(el => {
    el.textContent = shortcutLabel;
  });
}

const providerSelect = document.getElementById('guide-provider');
const apiKeyInput = document.getElementById('guide-apikey');
const baseUrlRow = document.getElementById('guide-baseurl-row');
const baseUrlInput = document.getElementById('guide-baseurl');
const modelInput = document.getElementById('guide-model');
const providerDescEl = document.getElementById('guide-provider-desc');
const apiKeyLabelEl = document.getElementById('guide-label-apikey');
const btnGetKey = document.getElementById('guide-btn-get-key');
const btnQuickTest = document.getElementById('guide-btn-test');
const testResultEl = document.getElementById('guide-test-result');
const clipboardCheckbox = document.getElementById('guide-enable-clipboard');

function switchMode(mode) {
  const targetMode = ['onboarding', 'features', 'bridges'].includes(mode) ? mode : 'onboarding';
  document.querySelectorAll('.mode-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === targetMode);
  });
  document.getElementById('panel-onboarding')?.classList.toggle('active', targetMode === 'onboarding');
  document.getElementById('panel-features')?.classList.toggle('active', targetMode === 'features');
  document.getElementById('panel-bridges')?.classList.toggle('active', targetMode === 'bridges');
  if (targetMode === 'bridges') {
    loadBridgeGuideInfo();
  }
}

function syncProviderFields(providerId, { loadFromSaved = false } = {}) {
  const preset = AIProviderFactory.getPreset(providerId);
  if (providerDescEl) providerDescEl.innerText = preset.description;
  if (apiKeyLabelEl) {
    apiKeyLabelEl.innerText = preset.requiresApiKey
      ? `${preset.name.split(' ')[0]} API Key`
      : `${preset.name.split(' ')[0]} API Key (選填)`;
  }
  if (apiKeyInput) {
    apiKeyInput.placeholder = preset.keyPlaceholder || '請填寫 API Key...';
  }
  if (baseUrlRow) {
    baseUrlRow.style.display = preset.allowCustomBaseUrl ? 'flex' : 'none';
  }
  if (btnGetKey) {
    btnGetKey.style.display = preset.keyUrl ? 'inline-block' : 'none';
  }

  const savedCfg = petState.settings?.providerConfigs?.[preset.id] || {};
  if (loadFromSaved) {
    if (apiKeyInput) {
      apiKeyInput.value = savedCfg.apiKey || (preset.id === (petState.settings.aiProvider || 'gemini') ? (petState.settings.apiKey || '') : '');
    }
    if (baseUrlInput) {
      baseUrlInput.value = savedCfg.baseUrl || preset.baseUrl || '';
    }
    if (modelInput) {
      modelInput.value = savedCfg.model || (preset.id === (petState.settings.aiProvider || 'gemini') ? (petState.settings.aiModel || preset.defaultModel) : preset.defaultModel) || '';
    }
  } else {
    if (apiKeyInput) apiKeyInput.value = savedCfg.apiKey || '';
    if (baseUrlInput) baseUrlInput.value = savedCfg.baseUrl || preset.baseUrl || '';
    if (modelInput) modelInput.value = savedCfg.model || preset.defaultModel || '';
  }

  if (testResultEl) testResultEl.style.display = 'none';
}

function updateScenarioCards(scenarioId) {
  const preset = getScenarioPreset(scenarioId);
  selectedScenario = preset.id;
  document.querySelectorAll('.guide-scenario-card').forEach(card => {
    card.classList.toggle('active', card.dataset.scenario === selectedScenario);
  });
}

function updateSummaryChips() {
  const chipsEl = document.getElementById('guide-summary-chips');
  if (!chipsEl) return;
  const providerId = providerSelect ? providerSelect.value : 'gemini';
  const preset = AIProviderFactory.getPreset(providerId);
  const scenarioPreset = getScenarioPreset(selectedScenario);
  const modelVal = (modelInput?.value || '').trim() || preset.defaultModel || '未指定';
  const hasKey = Boolean(apiKeyInput?.value.trim()) || !preset.requiresApiKey;
  const clipEnabled = Boolean(clipboardCheckbox?.checked);

  chipsEl.innerHTML = [
    `🤖 ${preset.name.split(' ')[0]}（${modelVal}）`,
    hasKey ? '🔑 已就緒' : '⏳ 金鑰稍後補填',
    `${scenarioPreset.icon} ${scenarioPreset.name}模式`,
    clipEnabled ? '💡 智慧剪貼簿：已開啟' : '🛡️ 智慧剪貼簿：關閉（隱私預設）'
  ].map(text => `<span class="summary-chip">${text}</span>`).join('');
}

function goToStep(stepNum) {
  currentStep = Math.max(1, Math.min(TOTAL_STEPS, stepNum));

  document.querySelectorAll('.step-pane').forEach(pane => {
    pane.classList.toggle('active', parseInt(pane.dataset.step, 10) === currentStep);
  });

  document.querySelectorAll('.step-pill').forEach(pill => {
    const num = parseInt(pill.dataset.step, 10);
    pill.classList.toggle('active', num === currentStep);
    pill.classList.toggle('done', num < currentStep);
  });

  const btnPrev = document.getElementById('btn-step-prev');
  const btnNext = document.getElementById('btn-step-next');
  const btnFinish = document.getElementById('btn-step-finish');

  if (btnPrev) btnPrev.style.display = currentStep > 1 ? 'inline-block' : 'none';
  if (btnNext) btnNext.style.display = currentStep < TOTAL_STEPS ? 'inline-block' : 'none';
  if (btnFinish) btnFinish.style.display = currentStep === TOTAL_STEPS ? 'inline-block' : 'none';

  if (currentStep === TOTAL_STEPS) {
    updateSummaryChips();
  }
}

function markOnboardingCompleted({ saveWizardSettings = false } = {}) {
  loadCurrentState();
  petState.onboardingCompleted = true;

  if (saveWizardSettings) {
    const providerId = providerSelect ? providerSelect.value : 'gemini';
    const preset = AIProviderFactory.getPreset(providerId);
    const apiKey = apiKeyInput ? apiKeyInput.value.trim() : '';
    const baseUrl = baseUrlInput ? baseUrlInput.value.trim() : (preset.baseUrl || '');
    const model = (modelInput ? modelInput.value.trim() : '') || preset.defaultModel || 'gemini-3.5-flash-lite';
    const scenarioPreset = getScenarioPreset(selectedScenario);

    if (!petState.settings.providerConfigs || typeof petState.settings.providerConfigs !== 'object') {
      petState.settings.providerConfigs = {};
    }
    petState.settings.providerConfigs[providerId] = {
      ...(petState.settings.providerConfigs[providerId] || {}),
      apiKey,
      baseUrl,
      model
    };

    petState.settings.aiProvider = providerId;
    petState.settings.apiKey = apiKey;
    petState.settings.aiBaseUrl = baseUrl;
    petState.settings.aiModel = model;
    petState.settings.aiScenario = scenarioPreset.id;
    petState.settings.thinkingLevel = petState.settings.thinkingLevel || scenarioPreset.recommendedThinking || 'medium';

    if (clipboardCheckbox && clipboardCheckbox.checked) {
      petState.settings.enableClipboard = true;
      petState.settings.enableClipboardSmartWatch = true;
    }
  }

  try {
    fs.writeFileSync(petStatePath, JSON.stringify(petState, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save onboarding state:', e);
  }

  ipcRenderer.send('settings-changed', petState.settings);
  ipcRenderer.send('onboarding-completed', { saved: saveWizardSettings });
}

// 初始化畫面與事件綁定
loadCurrentState();

const initProvider = (petState.settings.aiProvider || 'gemini').toLowerCase();
if (providerSelect) providerSelect.value = initProvider;
syncProviderFields(initProvider, { loadFromSaved: true });

updateScenarioCards(petState.settings.aiScenario || 'general');
if (clipboardCheckbox) {
  clipboardCheckbox.checked = Boolean(petState.settings.enableClipboard && petState.settings.enableClipboardSmartWatch);
}

// 依據 URL 查詢參數切換初始模式 (?mode=features 或 ?mode=onboarding)
const urlParams = new URLSearchParams(window.location.search);
const initialMode = urlParams.get('mode') || 'onboarding';
switchMode(initialMode);
goToStep(1);

// 頂部模式分頁切換
document.querySelectorAll('.mode-tab-btn').forEach(btn => {
  btn.addEventListener('click', () => switchMode(btn.dataset.mode));
});

// 監聽主程序動態切換模式（例如視窗已開啟時點擊另一個入口）
ipcRenderer.on('switch-guide-mode', (_event, mode) => {
  switchMode(mode);
  if (mode === 'onboarding') goToStep(1);
});

// 步驟列點擊
document.querySelectorAll('.step-pill').forEach(pill => {
  pill.addEventListener('click', () => {
    goToStep(parseInt(pill.dataset.step, 10));
  });
});

document.getElementById('btn-step-prev')?.addEventListener('click', () => goToStep(currentStep - 1));
document.getElementById('btn-step-next')?.addEventListener('click', () => goToStep(currentStep + 1));

document.getElementById('btn-step-skip')?.addEventListener('click', () => {
  markOnboardingCompleted({ saveWizardSettings: false });
  window.close();
});

document.getElementById('btn-step-finish')?.addEventListener('click', () => {
  markOnboardingCompleted({ saveWizardSettings: true });
  window.close();
});

document.getElementById('guide-btn-go-features')?.addEventListener('click', () => {
  markOnboardingCompleted({ saveWizardSettings: true });
  switchMode('features');
});

// Provider 切換
providerSelect?.addEventListener('change', () => {
  syncProviderFields(providerSelect.value, { loadFromSaved: false });
});

btnGetKey?.addEventListener('click', () => {
  const preset = AIProviderFactory.getPreset(providerSelect?.value || 'gemini');
  if (preset.keyUrl) shell.openExternal(preset.keyUrl);
});

// 快速連線測試
btnQuickTest?.addEventListener('click', async () => {
  const providerId = providerSelect ? providerSelect.value : 'gemini';
  const preset = AIProviderFactory.getPreset(providerId);
  const apiKey = apiKeyInput ? apiKeyInput.value.trim() : '';
  const baseUrl = (baseUrlInput ? baseUrlInput.value.trim() : '') || preset.baseUrl || '';
  const model = (modelInput ? modelInput.value.trim() : '') || preset.defaultModel || '';

  if (preset.requiresApiKey && !apiKey) {
    alert(`請先填寫 ${preset.name} 的 API Key 才能測試連線！`);
    return;
  }
  if (!model) {
    alert('請先填寫要測試的模型 ID！');
    return;
  }

  const origHtml = btnQuickTest.innerHTML;
  btnQuickTest.disabled = true;
  btnQuickTest.textContent = '測試中...';
  if (testResultEl) {
    testResultEl.style.display = 'block';
    testResultEl.style.background = '#f1f5f9';
    testResultEl.style.color = '#475569';
    testResultEl.innerText = `正在測試 ${model} 連線與工具支援...`;
  }

  try {
    const provider = AIProviderFactory.create(providerId, apiKey, model, { baseUrl });
    const result = await provider.testModelAvailability(model, 10000);
    if (result.success) {
      testResultEl.style.background = '#dcfce7';
      testResultEl.style.color = '#15803d';
      testResultEl.innerText = `✅ 連線成功 (${result.latencyMs}ms)！模型已就緒並支援工具呼叫。`;
    } else {
      testResultEl.style.background = '#fee2e2';
      testResultEl.style.color = '#b91c1c';
      testResultEl.innerText = `❌ 測試失敗：${result.error}`;
    }
    modelCache.saveTestResult(providerId, model, {
      success: Boolean(result.success),
      supportsTools: Boolean(result.supportsTools),
      latencyMs: result.latencyMs,
      error: result.error || null,
      testedAt: Date.now()
    });
  } catch (err) {
    if (testResultEl) {
      testResultEl.style.background = '#fee2e2';
      testResultEl.style.color = '#b91c1c';
      testResultEl.innerText = `❌ 測試失敗：${err.message || String(err)}`;
    }
  } finally {
    btnQuickTest.disabled = false;
    btnQuickTest.innerHTML = origHtml;
  }
});

// 情境卡片選擇
document.querySelectorAll('.guide-scenario-card').forEach(card => {
  card.addEventListener('click', () => {
    updateScenarioCards(card.dataset.scenario);
  });
});

// 範例對話點擊複製
document.querySelectorAll('.try-item').forEach(item => {
  item.addEventListener('click', () => {
    const text = item.dataset.prompt || '';
    if (text && clipboard) {
      clipboard.writeText(text);
      const origBg = item.style.background;
      item.style.background = '#dcfce7';
      setTimeout(() => { item.style.background = origBg; }, 600);
    }
  });
});

// 功能介紹頁底部按鈕
document.getElementById('btn-features-open-settings')?.addEventListener('click', () => {
  ipcRenderer.send('open-settings');
});

document.getElementById('btn-features-restart-onboarding')?.addEventListener('click', () => {
  switchMode('onboarding');
  goToStep(1);
});

document.getElementById('btn-features-close')?.addEventListener('click', () => {
  window.close();
});

// ── 多代理橋接教學頁籤互動 (Antigravity / Codex 標準與手動匯入) ──
let cachedBridgeSnippets = null;

function renderGuideHubStatus(snapshot) {
  const pillEl = document.getElementById('guide-hub-pill');
  const summaryEl = document.getElementById('guide-hub-summary');
  if (!snapshot) return;

  if (pillEl) {
    if (snapshot.isRunning) {
      pillEl.textContent = `● 監聽中 :${snapshot.port}`;
      pillEl.classList.remove('offline');
    } else {
      pillEl.textContent = '○ 已停用';
      pillEl.classList.add('offline');
    }
  }

  if (summaryEl) {
    const bridges = Array.isArray(snapshot.bridges) ? snapshot.bridges : [];
    const approvalText = snapshot.enableRemoteApproval ? '遠端核准：已開啟' : '遠端核准：關閉（純唯讀監控）';
    const bridgeText = bridges.length > 0
      ? bridges.map((b) => `${b.agent} v${b.bridgeVersion} (${b.protocolCompatible ? '✅ 已配對' : '⚠️ 需更新'})`).join(' ｜ ')
      : '尚未收到外部橋接事件';
    summaryEl.textContent = `協議 v${snapshot.protocolVersion}（App v${snapshot.appVersion}）｜${approvalText}\n已連線橋接：${bridgeText}`;
  }
}

function renderCodexInstallerStatus(status, { syncInput = false } = {}) {
  if (!status) return;
  const hooksEl = document.getElementById('guide-codex-status-hooks');
  const tomlEl = document.getElementById('guide-codex-status-toml');
  const runtimeEl = document.getElementById('guide-codex-status-runtime');
  const customInput = document.getElementById('guide-codex-custom-node');
  const uninstallBtn = document.getElementById('guide-btn-codex-uninstall');

  if (syncInput && customInput && status.customNodePath !== undefined && !customInput.value) {
    customInput.value = status.customNodePath || '';
  }

  if (hooksEl) {
    if (!status.hooksJsonValid) {
      hooksEl.textContent = '⚠️ hooks.json 格式異常，請先檢查 JSON';
    } else if (status.installed) {
      const legacyHint = status.usesLegacyDirectNode ? '（舊版直連，可一鍵升級為免 Node 啟動器）' : '（免 Node 啟動器）';
      hooksEl.textContent = `✅ 已安裝（${status.hooksCount}/${status.totalEvents} 事件）${legacyHint}`;
    } else {
      hooksEl.textContent = '○ 尚未安裝';
    }
  }

  if (tomlEl) {
    const tomlCheck = document.getElementById('guide-codex-enable-toml');
    if (status.hasTrustedHooksState && !status.codexHooksEnabled) {
      tomlEl.textContent = '✅ 新版 Codex 已原生啟用並信任掛鉤（無需額外設定 codex_hooks）';
      if (syncInput && tomlCheck) tomlCheck.checked = false;
    } else if (status.codexHooksEnabled) {
      tomlEl.textContent = status.configTomlModifiedByWiki
        ? '✅ 已啟用 codex_hooks = true（由 Wiki Wiki 協助開啟，移除時可還原）'
        : '✅ 已啟用 codex_hooks = true';
    } else if (status.hasConfigToml) {
      tomlEl.textContent = 'ℹ️ 未設定舊版 codex_hooks（新版 Codex Desktop 已內建；舊版 CLI 可勾選下方啟用）';
    } else {
      tomlEl.textContent = '○ 尚未建立 config.toml（安裝時可自動建立）';
    }
  }

  if (runtimeEl) {
    if (status.runtime && !status.runtime.ok) {
      runtimeEl.textContent = `❌ ${status.runtime.error || '執行環境無效'}`;
    } else if (status.runtime) {
      runtimeEl.textContent = status.runtime.label;
    }
  }

  if (uninstallBtn) {
    uninstallBtn.disabled = !status.installed && !status.hasLauncher && !status.configTomlModifiedByWiki;
  }
}

function showCodexInstallFeedback(message, isError = false) {
  const el = document.getElementById('guide-codex-install-feedback');
  if (!el) return;
  el.style.display = 'block';
  el.classList.toggle('ok', !isError);
  el.classList.toggle('err', isError);
  el.textContent = message;
}

function loadCodexInstallerStatus({ syncInput = false } = {}) {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const customNodePath = (document.getElementById('guide-codex-custom-node')?.value || '').trim();
  ipcRenderer.invoke('codex-bridge-status', { customNodePath })
    .then((status) => {
      if (status) renderCodexInstallerStatus(status, { syncInput });
    })
    .catch(() => {});
}

function loadBridgeGuideInfo() {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  ipcRenderer.invoke('agent-hub-get-snapshot')
    .then((res) => {
      if (!res) return;
      if (res.snapshot) renderGuideHubStatus(res.snapshot);
      if (res.snippets) {
        cachedBridgeSnippets = res.snippets;
        const setEl = (id, val) => {
          const el = document.getElementById(id);
          if (el && val) el.textContent = val;
        };
        setEl('guide-agy-std-cmd', res.snippets.antigravity.standardCommand);
        setEl('guide-agy-target-dir', res.snippets.antigravity.targetDir);
        setEl('guide-agy-manual-cmd', res.snippets.antigravity.copyCommandWin);
        setEl('guide-codex-std-cmd', res.snippets.codex.standardInstallCommand);
        setEl('guide-codex-target-file', res.snippets.codex.targetHooksFile);
        setEl('guide-codex-manual-json', res.snippets.codex.hooksJsonSnippet);
      }
    })
    .catch(() => {});
  loadCodexInstallerStatus({ syncInput: true });
}

function copyBridgeSnippet(btn, text) {
  if (!text) return;
  if (clipboard && typeof clipboard.writeText === 'function') {
    clipboard.writeText(text);
  }
  if (btn) {
    if (!btn.dataset.origHtml) {
      btn.dataset.origHtml = btn.innerHTML;
    }
    btn.textContent = '✅ 已複製！';
    setTimeout(() => {
      if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    }, 1600);
  }
}

document.querySelectorAll('.bridge-subtab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.bridge;
    document.querySelectorAll('.bridge-subtab-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    document.getElementById('bridge-pane-antigravity')?.classList.toggle('active', target === 'antigravity');
    document.getElementById('bridge-pane-codex')?.classList.toggle('active', target === 'codex');
  });
});

document.getElementById('guide-btn-open-board')?.addEventListener('click', () => ipcRenderer.send('open-agent-hub'));
document.getElementById('guide-btn-test-hub')?.addEventListener('click', () => ipcRenderer.send('agent-hub-demo'));
document.getElementById('guide-btn-open-bridges-dir')?.addEventListener('click', () => ipcRenderer.send('agent-hub-open-dir', 'root'));
document.getElementById('guide-btn-open-agy-dir')?.addEventListener('click', () => ipcRenderer.send('agent-hub-open-dir', 'antigravity'));
document.getElementById('guide-btn-open-codex-dir')?.addEventListener('click', () => ipcRenderer.send('agent-hub-open-dir', 'codex'));

document.getElementById('guide-btn-copy-agy-std')?.addEventListener('click', (e) => {
  copyBridgeSnippet(e.currentTarget, cachedBridgeSnippets?.antigravity?.standardCommand, '📋 複製標準匯入指令');
});
document.getElementById('guide-btn-copy-agy-manual')?.addEventListener('click', (e) => {
  copyBridgeSnippet(e.currentTarget, cachedBridgeSnippets?.antigravity?.copyCommandWin, '📋 複製手動複製指令');
});
document.getElementById('guide-btn-copy-codex-std')?.addEventListener('click', (e) => {
  copyBridgeSnippet(e.currentTarget, cachedBridgeSnippets?.codex?.standardInstallCommand, '📋 複製 CLI 安裝指令');
});
document.getElementById('guide-btn-copy-codex-uninst')?.addEventListener('click', (e) => {
  copyBridgeSnippet(e.currentTarget, cachedBridgeSnippets?.codex?.standardUninstallCommand, '🗑️ 複製 CLI 移除指令');
});
document.getElementById('guide-btn-copy-codex-manual')?.addEventListener('click', (e) => {
  copyBridgeSnippet(e.currentTarget, cachedBridgeSnippets?.codex?.hooksJsonSnippet, '📋 複製 hooks.json 範本');
});

document.getElementById('guide-btn-codex-pick-node')?.addEventListener('click', async () => {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  try {
    const picked = await ipcRenderer.invoke('codex-bridge-pick-node');
    const input = document.getElementById('guide-codex-custom-node');
    if (picked && input) {
      input.value = picked;
      loadCodexInstallerStatus();
    }
  } catch (_) {}
});

document.getElementById('guide-btn-codex-clear-node')?.addEventListener('click', () => {
  const input = document.getElementById('guide-codex-custom-node');
  if (input) input.value = '';
  loadCodexInstallerStatus();
});

document.getElementById('guide-codex-custom-node')?.addEventListener('change', () => {
  loadCodexInstallerStatus();
});

document.getElementById('guide-btn-codex-refresh')?.addEventListener('click', () => {
  loadCodexInstallerStatus();
});

document.getElementById('guide-btn-codex-install')?.addEventListener('click', async (e) => {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const btn = e.currentTarget;
  const origHtml = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = '安裝中...';
  try {
    const enableConfigToml = Boolean(document.getElementById('guide-codex-enable-toml')?.checked);
    const customNodePath = (document.getElementById('guide-codex-custom-node')?.value || '').trim();
    const res = await ipcRenderer.invoke('codex-bridge-install', {
      enableConfigToml,
      customNodePath
    });
    if (res && res.ok) {
      renderCodexInstallerStatus(res.status);
      const tomlMsg = res.configTomlModified
        ? '\n• 已同步於 ~/.codex/config.toml 啟用 codex_hooks = true（原檔已備份，移除時可還原）'
        : '';
      showCodexInstallFeedback(
        `✅ 安裝完成！執行環境：${res.runtime?.label || '已就緒'}${tomlMsg}\n👉 請在 Codex Desktop App「Settings → Hooks」或 CLI 輸入 /hooks 信任橋接腳本。`,
        false
      );
    } else {
      showCodexInstallFeedback(`❌ 安裝失敗：${res?.error || '未知錯誤'}`, true);
    }
  } catch (err) {
    showCodexInstallFeedback(`❌ 安裝發生例外：${err?.message || String(err)}`, true);
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
});

document.getElementById('guide-btn-codex-uninstall')?.addEventListener('click', async (e) => {
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const btn = e.currentTarget;
  const origHtml = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = '移除中...';
  try {
    const res = await ipcRenderer.invoke('codex-bridge-uninstall', { restoreConfigToml: true });
    if (res && res.ok) {
      renderCodexInstallerStatus(res.status);
      const restoreMsg = res.configTomlRestored
        ? '\n• 已精準還原 Wiki Wiki 對 ~/.codex/config.toml 所做的修改（保留您其他設定）'
        : '';
      showCodexInstallFeedback(
        `✅ 已乾淨移除 Wiki Wiki Codex 橋接與啟動器（保留您原有的其他 hooks）。${restoreMsg}`,
        false
      );
    } else {
      showCodexInstallFeedback(`❌ 移除失敗：${res?.error || '未知錯誤'}`, true);
    }
  } catch (err) {
    showCodexInstallFeedback(`❌ 移除發生例外：${err?.message || String(err)}`, true);
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHtml;
  }
});

document.getElementById('btn-bridges-open-settings')?.addEventListener('click', () => {
  ipcRenderer.send('open-settings', { focusSection: 'agent-hub' });
});
document.getElementById('btn-bridges-close')?.addEventListener('click', () => window.close());

ipcRenderer.on('agent-hub-state', (_event, snapshot) => {
  renderGuideHubStatus(snapshot);
});
