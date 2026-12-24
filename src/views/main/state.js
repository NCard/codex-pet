const fs = require('fs');
const { petStatePath: statePath, historyPath } = require('../../utils/paths');
const cryptoUtils = require('../../utils/crypto_utils');

function cloneSettings(obj) {
  try {
    return JSON.parse(JSON.stringify(obj || {}));
  } catch (_) {
    return { ...(obj || {}) };
  }
}

class StateManager {
  constructor(customStatePath = null) {
    this.statePath = customStatePath || statePath;
    this.petState = {
      hunger: 100,
      mood: 100,
      outfits: [],
      outfitConfigs: {},
      todos: [],
      settings: {}
    };
    // 永久設定真相（永遠只存放磁碟已套用或正式儲存的設定，絕不受未儲存預覽污染）
    this.committedSettings = {};
    this.isPreviewingSettings = false;
  }

  loadPetState() {
    try {
      if (fs.existsSync(this.statePath)) {
        const data = fs.readFileSync(this.statePath, 'utf8');
        const parsedData = JSON.parse(data);
        // Preserve object reference for UI bindings
        Object.assign(this.petState, parsedData);
        
        if (this.petState.outfit !== undefined) {
          if (this.petState.outfit && typeof this.petState.outfit === 'string') {
            if (!this.petState.outfits) this.petState.outfits = [];
            if (!this.petState.outfits.includes(this.petState.outfit)) {
              this.petState.outfits.push(this.petState.outfit);
            }
          }
          delete this.petState.outfit;
        }
        
        if (!this.petState.outfits) this.petState.outfits = [];
        if (!this.petState.outfitConfigs) this.petState.outfitConfigs = {};
        if (typeof this.petState.hunger === 'number' && this.petState.hunger < 1) {
          this.petState.hunger = 1;
        }
        
        // Migrate obsolete AI models to the lowest cost model (gemini-3.5-flash-lite)
        if (this.petState.settings && this.petState.settings.aiModel) {
          const obsoleteModels = ['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-2.0-flash', 'gemini-2.5-flash'];
          if (obsoleteModels.includes(this.petState.settings.aiModel)) {
            this.petState.settings.aiModel = 'gemini-3.5-flash-lite';
          }
        }
        if (!this.petState.settings) this.petState.settings = {};
        if (this.petState.settings.enableClipboard === undefined) {
          this.petState.settings.enableClipboard = false;
        }
        if (this.petState.settings.enableClipboardSmartWatch === undefined) {
          this.petState.settings.enableClipboardSmartWatch = false;
        }
        this.committedSettings = cloneSettings(this.petState.settings);
        this.isPreviewingSettings = false;
      }
    } catch (e) {
      console.error('載入寵物狀態失敗:', e);
    }
  }

  /**
   * 僅在記憶體中套用暫存預覽設定，絕不修改 committedSettings 也不寫入硬碟。
   * 即使預覽期間觸發背景 savePetState()（如飽食度衰減、互動、待辦獎勵），
   * 磁碟上仍會維持 committedSettings，避免意外重啟或當機導致強迫寫入。
   */
  applyPreviewSettings(previewPatch) {
    if (!this.isPreviewingSettings) {
      this.committedSettings = cloneSettings(this.petState.settings);
      this.isPreviewingSettings = true;
    }
    this.petState.settings = {
      ...cloneSettings(this.committedSettings),
      ...cloneSettings(previewPatch)
    };
    return this.petState.settings;
  }

  /**
   * 正式套用設定：將暫存變更合併進 committedSettings 並解除預覽狀態。
   */
  commitSettings(newSettings) {
    const base = this.isPreviewingSettings
      ? cloneSettings(this.committedSettings)
      : cloneSettings(this.petState.settings);
    const merged = {
      ...base,
      ...cloneSettings(newSettings)
    };
    this.committedSettings = cloneSettings(merged);
    this.petState.settings = merged;
    this.isPreviewingSettings = false;
    return this.petState.settings;
  }

  /**
   * 取消暫存預覽：立刻還原為最後一次正式套用的 committedSettings（不寫入磁碟）。
   */
  cancelPreviewSettings() {
    if (this.isPreviewingSettings) {
      this.petState.settings = cloneSettings(this.committedSettings);
      this.isPreviewingSettings = false;
    }
    return this.petState.settings;
  }

  savePetState() {
    try {
      const payload = this.isPreviewingSettings
        ? { ...this.petState, settings: cloneSettings(this.committedSettings) }
        : this.petState;
      fs.writeFileSync(this.statePath, JSON.stringify(payload, null, 2), 'utf8');
    } catch (e) {
      console.error('儲存寵物狀態失敗:', e);
    }
  }

  saveChatHistory(role, message, meta = {}) {
    let history = [];
    try {
      if (fs.existsSync(historyPath)) {
        const data = fs.readFileSync(historyPath, 'utf8');
        if (data.trim() !== '') {
          try {
            const decrypted = cryptoUtils.decryptData(data);
            history = JSON.parse(decrypted);
          } catch (e) {
            history = JSON.parse(data);
          }
        }
      }
    } catch (e) {
      console.error('Failed to read history:', e);
    }

    const entry = {
      role,
      message,
      timestamp: new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }),
      createdAt: Date.now()
    };
    if (meta && typeof meta === 'object') {
      if (meta.sessionId) entry.sessionId = meta.sessionId;
      if (meta.category) entry.category = meta.category;
      if (meta.model) entry.model = meta.model;
      if (meta.agentName) entry.agentName = meta.agentName;
      if (Array.isArray(meta.images) && meta.images.length > 0) entry.images = meta.images;
    }

    history.push(entry);

    try {
      const jsonStr = JSON.stringify(history, null, 2);
      const encryptedStr = cryptoUtils.encryptData(jsonStr);
      fs.writeFileSync(historyPath, encryptedStr, 'utf8');
    } catch (e) {
      console.error('Failed to save history:', e);
    }
  }

  clearChatHistory() {
    try {
      const encryptedStr = cryptoUtils.encryptData("[]");
      fs.writeFileSync(historyPath, encryptedStr, 'utf8');
    } catch (e) {
      console.error('Failed to clear history:', e);
    }
  }

  trimSessionHistory(sessionId, keepCount = 0) {
    if (!sessionId || typeof sessionId !== 'string') return;
    const limit = Math.max(0, parseInt(keepCount, 10) || 0);
    let history = [];
    try {
      if (fs.existsSync(historyPath)) {
        const data = fs.readFileSync(historyPath, 'utf8');
        if (data && data.trim() !== '') {
          try {
            history = JSON.parse(cryptoUtils.decryptData(data));
          } catch (_) {
            history = JSON.parse(data);
          }
        }
      }
    } catch (e) {
      console.error('Failed to read history for trim:', e);
      return;
    }
    if (!Array.isArray(history) || history.length === 0) return;

    let seenForSession = 0;
    const nextHistory = history.filter((entry) => {
      if (entry && entry.sessionId === sessionId) {
        seenForSession += 1;
        return seenForSession <= limit;
      }
      return true;
    });

    if (nextHistory.length === history.length) return;
    try {
      const jsonStr = JSON.stringify(nextHistory, null, 2);
      const encryptedStr = cryptoUtils.encryptData(jsonStr);
      fs.writeFileSync(historyPath, encryptedStr, 'utf8');
    } catch (e) {
      console.error('Failed to write trimmed history:', e);
    }
  }
}

const defaultInstance = new StateManager();
defaultInstance.StateManager = StateManager;
module.exports = defaultInstance;
