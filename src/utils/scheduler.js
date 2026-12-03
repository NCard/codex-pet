/**
 * 統一排程管理器 (scheduler.js)
 * 提供跨主程序與渲染程序共用的背景排程註冊中心：
 * - 集中註冊 / 註銷 / 重設週期 / 暫停與恢復 / 立即觸發 / 全部停止
 * - 內建防重疊執行 (preventOverlap) 與例外隔離，避免單一排程錯誤影響其他任務
 * - 記錄執行次數、上次執行時間、耗時與最後錯誤，方便追蹤與除錯
 */

class Scheduler {
  constructor(name = 'default') {
    this.name = name;
    this.tasks = new Map();
  }

  /**
   * 註冊一個週期性排程任務（若同 id 已存在，會先安全註銷舊排程再重新註冊）
   * @param {string} id 唯一任務識別碼（建議格式 `domain:task-name`）
   * @param {Function} handler 排程執行的回呼函式（支援同步與 async）
   * @param {object} options 設定選項
   * @param {number} options.intervalMs 執行間隔（毫秒，須 > 0）
   * @param {string} [options.description=''] 任務說明
   * @param {boolean} [options.immediate=false] 註冊時是否立即執行一次
   * @param {boolean} [options.preventOverlap=true] 上一次非同步執行未完成前是否略過本次觸發
   * @param {boolean} [options.autoStart=true] 是否自動啟動
   * @param {Function} [options.onError] 發生未捕獲例外時的自訂錯誤處理器
   * @returns {object} 任務控制物件
   */
  register(id, handler, options = {}) {
    if (!id || typeof id !== 'string') {
      throw new Error('Scheduler.register requires a non-empty string id');
    }
    if (typeof handler !== 'function') {
      throw new Error(`Scheduler.register("${id}") requires a function handler`);
    }
    const intervalMs = Number(options.intervalMs);
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
      throw new Error(`Scheduler.register("${id}") requires a positive intervalMs`);
    }

    if (this.tasks.has(id)) {
      this.unregister(id);
    }

    const record = {
      id,
      handler,
      intervalMs,
      description: String(options.description || ''),
      preventOverlap: options.preventOverlap !== false,
      onError: typeof options.onError === 'function' ? options.onError : null,
      timer: null,
      paused: false,
      running: false,
      runCount: 0,
      errorCount: 0,
      lastRunAt: null,
      lastDurationMs: 0,
      lastError: null,
      createdAt: Date.now()
    };

    this.tasks.set(id, record);

    if (options.autoStart !== false) {
      this._startTimer(record);
      if (options.immediate) {
        this._execute(record);
      }
    } else {
      record.paused = true;
    }

    return this._createHandle(id);
  }

  _startTimer(record) {
    if (record.timer) {
      clearInterval(record.timer);
      record.timer = null;
    }
    record.paused = false;
    // 透過全域 setInterval 確保測試環境（如 Jest fake timers）可完全攔截
    record.timer = setInterval(() => {
      this._execute(record);
    }, record.intervalMs);
  }

  _execute(record) {
    if (record.paused) return Promise.resolve(false);
    if (record.preventOverlap && record.running) return Promise.resolve(false);

    record.running = true;
    const startTime = Date.now();
    record.lastRunAt = startTime;

    const finalize = (err) => {
      record.running = false;
      record.lastDurationMs = Date.now() - startTime;
      record.runCount += 1;
      if (err) {
        record.errorCount += 1;
        record.lastError = err && err.message ? err.message : String(err);
        if (record.onError) {
          try {
            record.onError(err, record.id);
          } catch (_) {
            // ignore secondary error
          }
        }
      }
    };

    try {
      const result = record.handler();
      if (result && typeof result.then === 'function') {
        return result.then(
          () => {
            finalize(null);
            return true;
          },
          (err) => {
            finalize(err);
            return false;
          }
        );
      }
      finalize(null);
      return Promise.resolve(true);
    } catch (err) {
      finalize(err);
      return Promise.resolve(false);
    }
  }

  _createHandle(id) {
    return {
      id,
      pause: () => this.pause(id),
      resume: () => this.resume(id),
      reschedule: (ms) => this.reschedule(id, ms),
      triggerNow: () => this.triggerNow(id),
      unregister: () => this.unregister(id),
      getStatus: () => this.get(id)
    };
  }

  /**
   * 註銷並停止指定排程
   */
  unregister(id) {
    const record = this.tasks.get(id);
    if (!record) return false;
    if (record.timer) {
      clearInterval(record.timer);
      record.timer = null;
    }
    record.paused = true;
    this.tasks.delete(id);
    return true;
  }

  /**
   * 暫停指定排程（保留註冊資訊與統計）
   */
  pause(id) {
    const record = this.tasks.get(id);
    if (!record) return false;
    if (record.timer) {
      clearInterval(record.timer);
      record.timer = null;
    }
    record.paused = true;
    return true;
  }

  /**
   * 恢復指定排程
   */
  resume(id) {
    const record = this.tasks.get(id);
    if (!record) return false;
    if (!record.paused && record.timer) return true;
    this._startTimer(record);
    return true;
  }

  /**
   * 動態調整排程執行間隔
   */
  reschedule(id, newIntervalMs) {
    const record = this.tasks.get(id);
    if (!record) return false;
    const ms = Number(newIntervalMs);
    if (!Number.isFinite(ms) || ms <= 0) return false;
    record.intervalMs = ms;
    if (!record.paused) {
      this._startTimer(record);
    }
    return true;
  }

  /**
   * 立即手動觸發一次排程任務
   */
  triggerNow(id) {
    const record = this.tasks.get(id);
    if (!record) return Promise.resolve(false);
    const wasPaused = record.paused;
    record.paused = false;
    const p = this._execute(record);
    record.paused = wasPaused;
    return p;
  }

  has(id) {
    return this.tasks.has(id);
  }

  get(id) {
    const record = this.tasks.get(id);
    if (!record) return null;
    return {
      id: record.id,
      description: record.description,
      intervalMs: record.intervalMs,
      paused: record.paused,
      running: record.running,
      runCount: record.runCount,
      errorCount: record.errorCount,
      lastRunAt: record.lastRunAt,
      lastDurationMs: record.lastDurationMs,
      lastError: record.lastError,
      createdAt: record.createdAt
    };
  }

  /**
   * 列出所有已註冊排程的狀態快照
   */
  list() {
    return Array.from(this.tasks.keys()).map((id) => this.get(id));
  }

  /**
   * 暫停所有排程（保留註冊）
   */
  pauseAll() {
    for (const id of this.tasks.keys()) {
      this.pause(id);
    }
  }

  /**
   * 恢復所有排程
   */
  resumeAll() {
    for (const id of this.tasks.keys()) {
      this.resume(id);
    }
  }

  /**
   * 停止並清空所有已註冊排程（適用於視窗關閉或程式退出）
   */
  stopAll() {
    for (const record of this.tasks.values()) {
      if (record.timer) {
        clearInterval(record.timer);
        record.timer = null;
      }
      record.paused = true;
    }
    this.tasks.clear();
  }
}

const defaultScheduler = new Scheduler('global');

module.exports = {
  Scheduler,
  defaultScheduler
};
