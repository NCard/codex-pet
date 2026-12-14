require('../utils/logger');
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { ListToolsRequestSchema, CallToolRequestSchema } = require("@modelcontextprotocol/sdk/types.js");
const fs = require('fs');
const path = require('path');

const server = new Server(
  {
    name: "wiki-wiki-mcp",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Helper functions for reading/writing states
const { petStatePath, alarmsPath, historyPath } = require('../utils/paths');
const cryptoUtils = require('../utils/crypto_utils');
const { getUsageSummary } = require('../utils/usage_tracker');
const {
  generateUuids,
  evaluateMathExpression,
  searchChatHistoryFile,
  formatCompanionStatsReport,
  formatApiUsageReport
} = require('../utils/mcp_helpers');
const { applyOutfitSelection } = require('../utils/outfits_catalog');
const {
  normalizeTodo,
  normalizePriority,
  normalizeDueDate,
  normalizeSubtasks,
  getSubtaskProgress
} = require('../utils/todo_store');
const {
  EDITABLE_SETTING_SPECS,
  createSettingsProposalStore
} = require('../utils/settings_patch');
const {
  getLocalDateKey,
  calculateRecommendedWaterMl,
  normalizeWaterLog,
  recordWaterIntake
} = require('../utils/wellness_tracker');
const { incrementCompanionStat } = require('../utils/companion_stats');

const settingsProposalStore = createSettingsProposalStore();

function getPetState() {
  if (fs.existsSync(petStatePath)) {
    try {
      return JSON.parse(fs.readFileSync(petStatePath, 'utf8'));
    } catch (e) {}
  }
  return { hunger: 100, mood: 100, todos: [], outfit: '', outfitConfigs: {} };
}

function savePetState(state) {
  fs.writeFileSync(petStatePath, JSON.stringify(state, null, 2));
}

function getAlarms() {
  if (fs.existsSync(alarmsPath)) {
    try {
      return JSON.parse(fs.readFileSync(alarmsPath, 'utf8'));
    } catch (e) {}
  }
  return [];
}

function saveAlarms(alarms) {
  fs.writeFileSync(alarmsPath, JSON.stringify(alarms, null, 2));
}

// 註冊 Tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "add_todo",
        description: "新增一個待辦事項（支援優先度、截止日、分類標籤、備註、置頂與子任務）",
        inputSchema: {
          type: "object",
          properties: {
            text: { type: "string", description: "待辦事項的內容，例如 '買晚餐'" },
            reminderTime: { type: "string", description: "提醒時間，格式為 HH:MM，例如 '18:30'。如果不需提醒則留空。" },
            priority: { type: "string", enum: ["high", "medium", "low"], description: "優先度：high(高) / medium(中，預設) / low(低)" },
            dueDate: { type: "string", description: "截止日期，格式為 YYYY-MM-DD（選填）" },
            tag: { type: "string", description: "分類標籤，例如 '工作'、'個人'、'學習'、'生活' 或自訂標籤（選填）" },
            note: { type: "string", description: "補充備註說明（選填）" },
            pinned: { type: "boolean", description: "是否置頂顯示（選填）" },
            subtasks: {
              type: "array",
              description: "子任務清單（字串陣列或 { text, done } 物件陣列，選填）",
              items: { type: "string" }
            }
          },
          required: ["text"],
        },
      },
      {
        name: "update_todo",
        description: "修改現有的待辦事項內容、優先度、截止日、標籤、備註、置頂、子任務、提醒時間或完成狀態（請先呼叫 get_alarms_and_todos 取得 id）",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "目標待辦事項的 id（由 get_alarms_and_todos 取得）" },
            matchText: { type: "string", description: "若未提供 id，可用原待辦關鍵字進行比對" },
            text: { type: "string", description: "新的待辦事項內容（選填）" },
            done: { type: "boolean", description: "是否已完成（選填，true=已完成 / false=未完成）" },
            reminderTime: { type: "string", description: "新的提醒時間 HH:MM，傳空字串 '' 可取消提醒（選填）" },
            priority: { type: "string", enum: ["high", "medium", "low"], description: "新的優先度（選填）" },
            dueDate: { type: "string", description: "新的截止日期 YYYY-MM-DD，傳空字串 '' 可清除（選填）" },
            tag: { type: "string", description: "新的分類標籤，傳空字串 '' 可清除（選填）" },
            note: { type: "string", description: "新的備註內容（選填）" },
            pinned: { type: "boolean", description: "是否置頂（選填）" },
            subtasks: {
              type: "array",
              description: "取代整個子任務清單（字串陣列或 { text, done } 物件陣列，選填）",
              items: { type: "string" }
            }
          }
        },
      },
      {
        name: "delete_todo",
        description: "刪除指定的待辦事項（請先呼叫 get_alarms_and_todos 取得 id）",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "要刪除的待辦事項 id" },
            matchText: { type: "string", description: "若未提供 id，可用原待辦關鍵字進行比對" }
          }
        },
      },
      {
        name: "add_alarm",
        description: "新增一個鬧鐘",
        inputSchema: {
          type: "object",
          properties: {
            time: { type: "string", description: "鬧鐘時間，格式為 HH:MM，例如 '08:00'" },
            message: { type: "string", description: "鬧鐘標籤或提醒內容，例如 '起床'" }
          },
          required: ["time", "message"],
        },
      },
      {
        name: "update_alarm",
        description: "修改現有鬧鐘的時間、提醒內容或啟用/停用狀態（請先呼叫 get_alarms_and_todos 取得 id，勿用 add_alarm 重複新增）",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "目標鬧鐘的 id（由 get_alarms_and_todos 取得）" },
            matchTime: { type: "string", description: "若未提供 id，可用原鬧鐘時間 HH:MM 比對" },
            matchMessage: { type: "string", description: "若未提供 id，可用原鬧鐘標籤關鍵字比對" },
            time: { type: "string", description: "新的鬧鐘時間，格式為 HH:MM（選填）" },
            message: { type: "string", description: "新的鬧鐘標籤或提醒內容（選填）" },
            enabled: { type: "boolean", description: "是否啟用該鬧鐘（選填，true=開啟 / false=關閉）" }
          }
        },
      },
      {
        name: "delete_alarm",
        description: "刪除指定的鬧鐘（請先呼叫 get_alarms_and_todos 取得 id）",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "要刪除的鬧鐘 id" },
            matchTime: { type: "string", description: "若未提供 id，可用原鬧鐘時間 HH:MM 比對" },
            matchMessage: { type: "string", description: "若未提供 id，可用原鬧鐘標籤關鍵字比對" }
          }
        },
      },
      {
        name: "change_outfit",
        description: "為寵物更換、穿戴或脫下服飾配件。可依語意選擇合適的 mode。",
        inputSchema: {
          type: "object",
          properties: {
            outfit: {
              type: "string",
              description: "服飾的 emoji，支援 '🎩', '🕶️', '🎀', '👑', '🌸', '🎓', '🎃', '🎉', '🥽', '👓', '🎒', '👒', '🧢', '🎧'。若要脫下所有服飾，請傳入空字串 ''"
            },
            mode: {
              type: "string",
              enum: ["add", "replace", "remove", "clear"],
              description: "更換模式（務必依使用者語意選擇）：\n- 'add': 使用者說「戴上/穿上/加上XX」時使用，保留原有飾品並疊加新飾品。\n- 'replace': 使用者說「換成XX/只戴XX/改戴XX」時使用，移除其他飾品並僅保留該飾品。\n- 'remove': 使用者說「脫下/摘掉/拿下XX」時使用，只移除該特定飾品。\n- 'clear': 使用者說「脫掉全部/不穿了/全身脫光」時使用，清空所有飾品。"
            }
          },
          required: ["outfit"],
        },
      },
      {
        name: "get_pet_status",
        description: "取得寵物目前的飢餓度與心情",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "get_alarms_and_todos",
        description: "取得所有已設定的鬧鐘排程與待辦事項清單",
        inputSchema: { type: "object", properties: {} }
      },
      {
        name: "read_clipboard",
        description: "讀取使用者目前的系統剪貼簿文字內容。注意：此為高權限工具，需使用者在設定中啟用權限。",
        inputSchema: { type: "object", properties: {} }
      },
      {
        name: "compute_hash",
        description: "計算指定文字的雜湊值 (Hash) 或編碼/解碼。支援 md5, sha256, sha1, base64_encode, base64_decode。當主人要求計算 MD5、SHA256、雜湊或編碼時務必優先使用本工具以保證精準性。",
        inputSchema: {
          type: "object",
          properties: {
            text: {
              type: "string",
              description: "要進行計算或轉換的原始文字內容"
            },
            algorithm: {
              type: "string",
              enum: ["md5", "sha256", "sha1", "base64_encode", "base64_decode"],
              description: "演算法類型，預設為 'md5'"
            }
          },
          required: ["text"]
        }
      },
      {
        name: "get_app_info",
        description: "查詢 Wiki Wiki 應用程式自身的版本號、目前啟用的設定摘要（自動遮罩金鑰）、使用方法、快捷鍵、內建斜線指令、功能介紹與資料檔位置。當主人詢問版本、怎麼用、有哪些功能／指令／快捷鍵，或詢問目前設定狀態時，務必優先呼叫本工具以取得真實準確資訊。",
        inputSchema: {
          type: "object",
          properties: {
            topic: {
              type: "string",
              enum: ["all", "version", "settings", "usage", "shortcuts", "commands", "features", "paths"],
              description: "查詢主題：'version'(版本)、'settings'(目前設定摘要)、'usage'(基本操作教學)、'shortcuts'(快捷鍵)、'commands'(斜線指令)、'features'(功能介紹)、'paths'(本地資料位置)、'all'(完整總覽，預設)。"
            }
          }
        }
      },
      {
        name: "propose_settings_change",
        description: `【第一階段：預覽設定變更，不會寫入磁碟】當主人要求調整 Wiki Wiki 設定（例如主題、角色大小、散步、自言自語、對話自動隱藏、音效音量、整點報時、喝水計畫等）時，必須先呼叫本工具產生「變更清單與 proposalId」，並完整呈現給主人詢問是否同意。嚴禁在主人回覆同意前自行呼叫 apply_settings_change！可調整欄位：${Object.keys(EDITABLE_SETTING_SPECS).join(', ')}`,
        inputSchema: {
          type: "object",
          properties: {
            changes: {
              type: "object",
              description: "要變更的設定鍵值物件，例如 { \"theme\": \"midnight\", \"waterDailyGoalMl\": 2200, \"enableWaterReminder\": true }"
            }
          },
          required: ["changes"]
        }
      },
      {
        name: "apply_settings_change",
        description: "【第二階段：正式套用設定】僅可在主人於上一輪對話檢視過 propose_settings_change 的變更清單並明確回覆同意（如「好」「同意」「套用」）後呼叫！必須提供對應的 proposalId 且 userConfirmed 為 true。",
        inputSchema: {
          type: "object",
          properties: {
            proposalId: {
              type: "string",
              description: "由 propose_settings_change 回傳的變更提案編號（例如 cfg_a1b2c3d4）"
            },
            userConfirmed: {
              type: "boolean",
              description: "主人是否已明確同意此變更清單（必須為 true 才會套用）"
            }
          },
          required: ["proposalId", "userConfirmed"]
        }
      },
      {
        name: "log_water_intake",
        description: "幫主人記錄一次喝水量（ml）並累計到今日喝水進度與陪伴成就統計。當主人說「喝水 300」「剛喝了一杯水」「記錄喝水 500ml」時請直接呼叫本工具（不要誤呼叫 propose_settings_change）。若主人未指定毫升數，可省略 amountMl，系統會自動採用主人的預設單杯喝水量。",
        inputSchema: {
          type: "object",
          properties: {
            amountMl: {
              type: "number",
              description: "本次喝水量（毫升 ml，1～5000）；若省略則自動使用設定中的單杯預設喝水量（預設 250 ml）"
            }
          }
        }
      },
      {
        name: "get_water_progress",
        description: "查詢主人今日的喝水進度（已喝總量、每日目標、完成百分比、剩餘水量、今日飲水次數與建議喝水量）。",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "control_timer",
        description: "控制桌面迷你計時膠囊（番茄鐘倒數或碼表）。當主人說「幫我開 25 分鐘番茄鐘」「開始碼表計時」「暫停番茄鐘」「停止計時」時呼叫。",
        inputSchema: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["start_pomodoro", "start_stopwatch", "pause", "resume", "reset", "stop"],
              description: "計時操作：start_pomodoro（啟動番茄鐘）、start_stopwatch（啟動碼表）、pause（暫停）、resume（繼續）、reset（碼表歸零）、stop（結束）"
            },
            minutes: {
              type: "number",
              description: "番茄鐘倒數分鐘數（1～180，預設 25，僅 start_pomodoro 使用）"
            }
          },
          required: ["action"]
        }
      },
      {
        name: "set_companion_mode",
        description: "切換 Wiki Wiki 的陪伴模式（normal 一般模式、focus 專注模式、dnd 勿擾模式）。當主人說「我要專注 40 分鐘」「開啟勿擾」「切回一般模式」時呼叫。",
        inputSchema: {
          type: "object",
          properties: {
            mode: {
              type: "string",
              enum: ["normal", "focus", "dnd"],
              description: "目標陪伴模式：normal（一般）、focus（專注）、dnd（勿擾）"
            },
            durationMins: {
              type: "number",
              description: "專注模式持續分鐘數（5～180，可選，僅 focus 模式有效）"
            }
          },
          required: ["mode"]
        }
      },
      {
        name: "get_companion_stats",
        description: "查詢主人與 Wiki Wiki 的陪伴互動統計（累計對話數、喝水總量、完成番茄鐘與待辦數、餵食撫摸次數）以及 6 項陪伴成就的解鎖進度。",
        inputSchema: {
          type: "object",
          properties: {}
        }
      },
      {
        name: "interact_pet",
        description: "與 Wiki Wiki 進行即時互動動作（feed 餵食奇異果、pet 摸摸頭、sleep 乖乖睡覺、wake 叫醒起床）。當主人說「吃奇異果吧」「摸摸你」「去睡覺」「起床囉」時呼叫。",
        inputSchema: {
          type: "object",
          properties: {
            action: {
              type: "string",
              enum: ["feed", "pet", "sleep", "wake"],
              description: "互動動作：feed（餵食）、pet（撫摸）、sleep（睡覺）、wake（叫醒）"
            }
          },
          required: ["action"]
        }
      },
      {
        name: "generate_uuid",
        description: "精準產生 1～20 組標準 UUID v4，避免自行編造格式錯誤的 UUID。",
        inputSchema: {
          type: "object",
          properties: {
            count: {
              type: "number",
              description: "產生數量（1～20，預設 1）"
            },
            uppercase: {
              type: "boolean",
              description: "是否轉為大寫（預設 false）"
            },
            noHyphens: {
              type: "boolean",
              description: "是否移除連字號（32 碼連續 hex，預設 false）"
            }
          }
        }
      },
      {
        name: "evaluate_math",
        description: "精準計算數學算式（支援加減乘除、括號、次方 ^、取餘 %、小數、負數與 pi/e），避免心算浮點數誤差。",
        inputSchema: {
          type: "object",
          properties: {
            expression: {
              type: "string",
              description: "數學算式字串，例如 '(1280 * 1.05) / 12' 或 '2^10'"
            }
          },
          required: ["expression"]
        }
      },
      {
        name: "search_chat_history",
        description: "搜尋本地歷史對話回憶錄（自動解密查詢），幫主人找回過去聊過的程式碼、指令、筆記或決策。",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "搜尋關鍵字（支援空白分隔多關鍵字 AND 查詢）"
            },
            limit: {
              type: "number",
              description: "最多回傳筆數（1～20，預設 8）"
            }
          },
          required: ["query"]
        }
      },
      {
        name: "get_api_usage_summary",
        description: "查詢今日 AI API 的呼叫次數、Token 消耗量、目前模型剩餘額度與重設倒數時間。",
        inputSchema: {
          type: "object",
          properties: {}
        }
      }
    ],
  };
});

// 處理 Tool 呼叫
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  
  if (name === "add_todo") {
    const state = getPetState();
    if (!Array.isArray(state.todos)) state.todos = [];
    const newTodo = normalizeTodo({
      id: Date.now().toString(),
      text: args.text,
      done: false,
      reminderTime: args.reminderTime || '',
      snoozeInterval: 5,
      priority: args.priority,
      dueDate: args.dueDate,
      tag: args.tag,
      note: args.note,
      pinned: Boolean(args.pinned),
      subtasks: args.subtasks,
      order: state.todos.length
    }, state.todos.length);
    state.todos.push(newTodo);
    savePetState(state);
    const meta = [
      `優先度: ${newTodo.priority}`,
      newTodo.dueDate ? `截止日: ${newTodo.dueDate}` : '',
      newTodo.tag ? `標籤: #${newTodo.tag}` : '',
      newTodo.pinned ? '置頂' : '',
      newTodo.subtasks.length ? `子任務: ${newTodo.subtasks.length} 項` : ''
    ].filter(Boolean).join(', ');
    return {
      content: [{ type: "text", text: `成功新增待辦事項 [id: ${newTodo.id}]: ${newTodo.text} (${meta})` }]
    };
  }

  if (name === "update_todo") {
    const state = getPetState();
    if (!Array.isArray(state.todos) || state.todos.length === 0) {
      return { content: [{ type: "text", text: "目前沒有任何待辦事項可供修改。" }] };
    }
    const targetId = args && args.id ? String(args.id).trim() : '';
    const matchText = args && args.matchText ? String(args.matchText).trim().toLowerCase() : '';
    const idx = state.todos.findIndex((t) => {
      if (targetId && String(t.id) === targetId) return true;
      if (!targetId && matchText && String(t.text || '').toLowerCase().includes(matchText)) return true;
      return false;
    });
    if (idx === -1) {
      return { content: [{ type: "text", text: "找不到符合條件的待辦事項，請先呼叫 get_alarms_and_todos 確認 id。" }] };
    }
    const todo = normalizeTodo(state.todos[idx], idx);
    if (typeof args.text === 'string' && args.text.trim()) todo.text = args.text.trim();
    if (typeof args.done === 'boolean') {
      todo.done = args.done;
      todo.completedAt = args.done ? Date.now() : null;
    }
    if (typeof args.reminderTime === 'string') todo.reminderTime = args.reminderTime.trim();
    if (typeof args.priority === 'string') todo.priority = normalizePriority(args.priority);
    if (typeof args.dueDate === 'string') todo.dueDate = normalizeDueDate(args.dueDate);
    if (typeof args.tag === 'string') todo.tag = args.tag.trim();
    if (typeof args.note === 'string') todo.note = args.note.trim();
    if (typeof args.pinned === 'boolean') todo.pinned = args.pinned;
    if (Array.isArray(args.subtasks)) todo.subtasks = normalizeSubtasks(args.subtasks);
    state.todos[idx] = todo;
    savePetState(state);
    const details = [
      `完成狀態: ${todo.done}`,
      `優先度: ${todo.priority}`,
      todo.dueDate ? `截止日: ${todo.dueDate}` : '',
      todo.tag ? `標籤: #${todo.tag}` : '',
      todo.pinned ? '置頂' : '',
      todo.reminderTime ? `提醒時間: ${todo.reminderTime}` : ''
    ].filter(Boolean).join(', ');
    return {
      content: [{ type: "text", text: `成功更新待辦事項 [id: ${todo.id}]: ${todo.text} (${details})` }]
    };
  }

  if (name === "delete_todo") {
    const state = getPetState();
    if (!Array.isArray(state.todos) || state.todos.length === 0) {
      return { content: [{ type: "text", text: "目前沒有任何待辦事項可供刪除。" }] };
    }
    const targetId = args && args.id ? String(args.id).trim() : '';
    const matchText = args && args.matchText ? String(args.matchText).trim().toLowerCase() : '';
    const idx = state.todos.findIndex((t) => {
      if (targetId && String(t.id) === targetId) return true;
      if (!targetId && matchText && String(t.text || '').toLowerCase().includes(matchText)) return true;
      return false;
    });
    if (idx === -1) {
      return { content: [{ type: "text", text: "找不到符合條件的待辦事項可供刪除。" }] };
    }
    const [removed] = state.todos.splice(idx, 1);
    savePetState(state);
    return {
      content: [{ type: "text", text: `已成功刪除待辦事項 [id: ${removed.id}]: ${removed.text}` }]
    };
  }
  
  if (name === "add_alarm") {
    const alarms = getAlarms();
    const newAlarm = {
      id: Date.now().toString(),
      time: args.time,
      message: args.message,
      snoozeInterval: 5,
      enabled: true
    };
    alarms.push(newAlarm);
    saveAlarms(alarms);
    return {
      content: [{ type: "text", text: `成功設定鬧鐘 [id: ${newAlarm.id}]: ${args.time} - ${args.message}` }]
    };
  }

  if (name === "update_alarm") {
    const alarms = getAlarms();
    if (alarms.length === 0) {
      return { content: [{ type: "text", text: "目前沒有任何鬧鐘可供修改。" }] };
    }
    const targetId = args && args.id ? String(args.id).trim() : '';
    const matchTime = args && args.matchTime ? String(args.matchTime).trim() : '';
    const matchMessage = args && args.matchMessage ? String(args.matchMessage).trim().toLowerCase() : '';
    const idx = alarms.findIndex((a) => {
      if (targetId && String(a.id) === targetId) return true;
      if (!targetId && matchTime && String(a.time || '').trim() === matchTime) return true;
      if (!targetId && matchMessage && String(a.message || '').toLowerCase().includes(matchMessage)) return true;
      return false;
    });
    if (idx === -1) {
      return { content: [{ type: "text", text: "找不到符合條件的鬧鐘，請先呼叫 get_alarms_and_todos 確認 id。" }] };
    }
    const alarm = alarms[idx];
    const oldDesc = `${alarm.time} (${alarm.message})`;
    if (typeof args.time === 'string' && args.time.trim()) alarm.time = args.time.trim();
    if (typeof args.message === 'string' && args.message.trim()) alarm.message = args.message.trim();
    if (typeof args.enabled === 'boolean') alarm.enabled = args.enabled;
    saveAlarms(alarms);
    return {
      content: [{ type: "text", text: `成功更新鬧鐘 [id: ${alarm.id}]：原 ${oldDesc} → 現為 ${alarm.time} - ${alarm.message} (啟用狀態: ${alarm.enabled})` }]
    };
  }

  if (name === "delete_alarm") {
    const alarms = getAlarms();
    if (alarms.length === 0) {
      return { content: [{ type: "text", text: "目前沒有任何鬧鐘可供刪除。" }] };
    }
    const targetId = args && args.id ? String(args.id).trim() : '';
    const matchTime = args && args.matchTime ? String(args.matchTime).trim() : '';
    const matchMessage = args && args.matchMessage ? String(args.matchMessage).trim().toLowerCase() : '';
    const idx = alarms.findIndex((a) => {
      if (targetId && String(a.id) === targetId) return true;
      if (!targetId && matchTime && String(a.time || '').trim() === matchTime) return true;
      if (!targetId && matchMessage && String(a.message || '').toLowerCase().includes(matchMessage)) return true;
      return false;
    });
    if (idx === -1) {
      return { content: [{ type: "text", text: "找不到符合條件的鬧鐘可供刪除。" }] };
    }
    const [removed] = alarms.splice(idx, 1);
    saveAlarms(alarms);
    return {
      content: [{ type: "text", text: `已成功刪除鬧鐘 [id: ${removed.id}]: ${removed.time} - ${removed.message}` }]
    };
  }
  
  if (name === "change_outfit") {
    const state = getPetState();
    if (!state.outfits) state.outfits = [];
    const targetOutfit = args.outfit || '';
    const mode = args.mode || 'replace';

    if (!targetOutfit || mode === 'clear') {
      state.outfits = [];
      state.outfit = '';
    } else if (mode === 'add') {
      const freeStack = Boolean(state.settings && state.settings.outfitFreeStack);
      state.outfits = applyOutfitSelection(state.outfits, targetOutfit, { freeStack });
      state.outfit = targetOutfit;
    } else if (mode === 'remove') {
      state.outfits = state.outfits.filter(o => o !== targetOutfit);
      state.outfit = state.outfits.length > 0 ? state.outfits[state.outfits.length - 1] : '';
    } else {
      // replace (預設)
      state.outfits = [targetOutfit];
      state.outfit = targetOutfit;
    }

    savePetState(state);
    return {
      content: [{ type: "text", text: `成功更換服飾為: ${state.outfits.length > 0 ? state.outfits.join(', ') : '無'}` }]
    };
  }
  
  if (name === "get_pet_status") {
    const state = getPetState();
    return {
      content: [{ type: "text", text: `飢餓度: ${state.hunger}/100, 心情: ${state.mood}/100` }]
    };
  }
  
  if (name === "get_alarms_and_todos") {
    let resultText = "";
    
    // Alarms
    const alarms = getAlarms();
    if (alarms.length === 0) {
      resultText += "目前沒有任何鬧鐘排程。\n";
    } else {
      const alarmsText = alarms.map(a => `- [id: ${a.id}] ${a.time}: ${a.message} (啟用狀態: ${a.enabled})`).join('\n');
      resultText += `目前的鬧鐘有：\n${alarmsText}\n`;
    }
    
    // Todos
    const state = getPetState();
    if (!state.todos || state.todos.length === 0) {
      resultText += "目前沒有任何待辦事項。";
    } else {
      const todosText = state.todos.map((raw, idx) => {
        const t = normalizeTodo(raw, idx);
        const sub = getSubtaskProgress(t);
        const parts = [
          `完成狀態: ${t.done}`,
          `優先度: ${t.priority}`,
          t.dueDate ? `截止日: ${t.dueDate}` : '',
          t.tag ? `標籤: #${t.tag}` : '',
          t.pinned ? '置頂' : '',
          sub.total > 0 ? `子任務: ${sub.done}/${sub.total}` : '',
          t.note ? `備註: ${t.note}` : '',
          t.reminderTime ? `提醒時間: ${t.reminderTime}` : ''
        ].filter(Boolean).join(', ');
        return `- [id: ${t.id}] ${t.text} (${parts})`;
      }).join('\n');
      resultText += `目前的待辦事項有：\n${todosText}`;
    }
    
    return { content: [{ type: "text", text: resultText }] };
  }

  if (name === "read_clipboard") {
    const state = getPetState();
    if (!state.settings || !state.settings.enableClipboard) {
      return {
        content: [{
          type: "text",
          text: "【權限未啟用】主人目前尚未在設定中開啟「剪貼簿存取權限」。請用親切可愛的語氣提醒主人：若需要此功能，可以至右鍵選單的「設定中心」>「系統權限與隱私」中勾選啟用剪貼簿權限喔！"
        }]
      };
    }
    let text = "";
    try {
      if (process.platform === 'win32') {
        text = require('child_process').execSync('powershell.exe -NoProfile -Command "Get-Clipboard"', { encoding: 'utf8' }).trim();
      } else if (process.platform === 'darwin') {
        text = require('child_process').execSync('pbpaste', { encoding: 'utf8' }).trim();
      } else {
        text = require('child_process').execSync('xclip -selection clipboard -o', { encoding: 'utf8' }).trim();
      }
    } catch (e) {
      return { content: [{ type: "text", text: `讀取剪貼簿失敗: ${e.message}` }] };
    }
    return {
      content: [{ type: "text", text: text ? `剪貼簿內容為：\n${text}` : "剪貼簿目前是空的。" }]
    };
  }

  if (name === "compute_hash") {
    const text = String(args.text || "");
    const algo = (args.algorithm || "md5").toLowerCase();
    const { computeHash } = require("../utils/crypto_utils");
    try {
      const result = computeHash(text, algo);
      return {
        content: [
          {
            type: "text",
            text: `【${algo.toUpperCase()} 計算成功】\n計算結果: ${result}`
          }
        ]
      };
    } catch (err) {
      return {
        content: [{ type: "text", text: `計算失敗: ${err.message}` }]
      };
    }
  }

  if (name === "get_app_info") {
    const { getAppInfo } = require("../utils/app_info");
    const topic = (args && args.topic) ? String(args.topic) : "all";
    return {
      content: [{ type: "text", text: getAppInfo(topic) }]
    };
  }

  if (name === "propose_settings_change") {
    const state = getPetState();
    const currentSettings = (state && state.settings) || {};
    const res = settingsProposalStore.propose(currentSettings, args && args.changes);
    if (!res.ok) {
      return {
        content: [{ type: "text", text: `無法建立設定變更清單：${res.error}` }]
      };
    }
    return {
      content: [{ type: "text", text: res.previewText }]
    };
  }

  if (name === "apply_settings_change") {
    const proposalId = args && args.proposalId ? String(args.proposalId) : "";
    const userConfirmed = Boolean(args && args.userConfirmed === true);
    const res = settingsProposalStore.apply(proposalId, { userConfirmed });
    if (!res.ok) {
      return {
        content: [{ type: "text", text: `套用設定失敗：${res.error}` }]
      };
    }
    const state = getPetState();
    state.settings = { ...(state.settings || {}), ...res.changes };
    savePetState(state);
    const appliedList = res.diffs.map((d) => `- ${d.label}：${d.fromText} → ${d.toText}`).join('\n');
    return {
      content: [{ type: "text", text: `✅ 已正式套用設定變更：\n${appliedList}` }]
    };
  }

  if (name === "log_water_intake") {
    const state = getPetState();
    const s = (state && state.settings) || {};
    const defaultCupMl = Math.max(50, Math.min(1000, Number(s.waterCupMl) || 250));
    const dailyGoalMl = Math.max(500, Math.min(6000, Number(s.waterDailyGoalMl) || 2150));
    const rawAmount = (args && args.amountMl !== undefined && args.amountMl !== null && args.amountMl !== '')
      ? Number(args.amountMl)
      : defaultCupMl;

    const result = recordWaterIntake(state.waterLog, rawAmount, {
      dailyGoalMl,
      todayKey: getLocalDateKey()
    });
    if (!result.ok) {
      return {
        content: [{ type: "text", text: `無法記錄喝水量：${result.error}` }]
      };
    }

    state.waterLog = result.log;
    state.stats = incrementCompanionStat(state.stats, 'waterTotalMl', result.addedMl);
    if (result.justReachedGoal) {
      state.stats = incrementCompanionStat(state.stats, 'waterDaysMetGoal', 1);
    }
    const hpGain = 4 + Math.floor(Math.random() * 5);
    const mpGain = 6 + Math.floor(Math.random() * 5);
    state.hunger = Math.min(100, (typeof state.hunger === 'number' ? state.hunger : 100) + hpGain);
    state.mood = Math.min(100, (typeof state.mood === 'number' ? state.mood : 100) + mpGain);
    savePetState(state);

    const remainingMl = Math.max(0, result.dailyGoalMl - result.totalMl);
    const goalLine = result.justReachedGoal
      ? '🎉 恭喜！今日喝水目標剛剛達標！'
      : (result.goalReached ? '✨ 今日目標已達標，繼續保持水分充足！' : `距離今日目標還差 ${remainingMl} ml`);

    return {
      content: [
        {
          type: "text",
          text: `💧 已成功記錄喝水 +${result.addedMl} ml！\n今日進度：${result.totalMl} / ${result.dailyGoalMl} ml（${result.percent}%，共 ${result.log.entries.length} 次）\n${goalLine}`
        }
      ]
    };
  }

  if (name === "get_water_progress") {
    const state = getPetState();
    const s = (state && state.settings) || {};
    const dailyGoalMl = Math.max(500, Math.min(6000, Number(s.waterDailyGoalMl) || 2150));
    const cupMl = Math.max(50, Math.min(1000, Number(s.waterCupMl) || 250));
    const log = normalizeWaterLog(state.waterLog, getLocalDateKey());
    const pct = Math.min(100, Math.round((log.totalMl / dailyGoalMl) * 100));
    const remainingMl = Math.max(0, dailyGoalMl - log.totalMl);
    const rec = calculateRecommendedWaterMl(s.waterWeightKg || 65, s.waterActivityLevel || 'normal');
    const recentEntries = log.entries.slice(-5).map((e) => {
      const t = new Date(e.at);
      const hm = Number.isNaN(t.getTime()) ? '' : `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      return `${hm ? `${hm} ` : ''}+${e.ml}ml`;
    });

    const lines = [
      `💧 今日喝水進度（${log.date}）：${log.totalMl} / ${dailyGoalMl} ml（${pct}%）`,
      remainingMl > 0 ? `- 距離目標尚需：${remainingMl} ml（約 ${Math.ceil(remainingMl / cupMl)} 杯，預設單杯 ${cupMl} ml）` : '- 🎉 今日喝水目標已達標！',
      `- 今日紀錄次數：${log.entries.length} 次${recentEntries.length > 0 ? `（最近：${recentEntries.join('、')}）` : ''}`,
      `- 依體重 ${rec.weightKg}kg / ${rec.activityLabel} 建議：${rec.recommendedMl} ml（區間 ${rec.minMl}～${rec.maxMl} ml）`
    ];
    return {
      content: [{ type: "text", text: lines.join('\n') }]
    };
  }

  if (name === "control_timer") {
    const action = String((args && args.action) || '').trim();
    const mins = Math.max(1, Math.min(180, Math.round(Number(args && args.minutes) || 25)));
    const labels = {
      start_pomodoro: `🍅 已通知桌面計時膠囊啟動 ${mins} 分鐘番茄鐘！`,
      start_stopwatch: '⏱️ 已通知桌面計時膠囊啟動碼表計時！',
      pause: '⏸️ 已通知桌面計時膠囊暫停計時。',
      resume: '▶️ 已通知桌面計時膠囊繼續計時。',
      reset: '🔄 已通知桌面計時膠囊將碼表歸零。',
      stop: '⏹️ 已通知桌面計時膠囊停止並關閉計時。'
    };
    if (!labels[action]) {
      return { content: [{ type: "text", text: `不支援的計時操作：${action}` }] };
    }
    return { content: [{ type: "text", text: labels[action] }] };
  }

  if (name === "set_companion_mode") {
    const mode = String((args && args.mode) || '').trim();
    const durationMins = args && args.durationMins ? Math.max(5, Math.min(180, Math.round(Number(args.durationMins)))) : 0;
    const modeNames = {
      normal: '一般陪伴模式',
      focus: durationMins > 0 ? `專注模式（${durationMins} 分鐘）` : '專注模式',
      dnd: '勿擾模式'
    };
    if (!modeNames[mode]) {
      return { content: [{ type: "text", text: `不支援的陪伴模式：${mode}` }] };
    }
    return {
      content: [{ type: "text", text: `✅ 已為主人切換至「${modeNames[mode]}」。` }]
    };
  }

  if (name === "get_companion_stats") {
    const state = getPetState();
    return {
      content: [{ type: "text", text: formatCompanionStatsReport(state) }]
    };
  }

  if (name === "interact_pet") {
    const action = String((args && args.action) || '').trim();
    const actionLabels = {
      feed: '🥝 已觸發餵食奇異果互動，補充飽食度囉！',
      pet: '✨ 已觸發摸摸頭互動，心情變好了！',
      sleep: '💤 已讓 Wiki Wiki 乖乖去睡覺休息囉～',
      wake: '☀️ 已叫醒 Wiki Wiki 起床精神滿滿！'
    };
    if (!actionLabels[action]) {
      return { content: [{ type: "text", text: `不支援的互動動作：${action}` }] };
    }
    return {
      content: [{ type: "text", text: actionLabels[action] }]
    };
  }

  if (name === "generate_uuid") {
    const uuids = generateUuids({
      count: args && args.count,
      uppercase: Boolean(args && args.uppercase),
      noHyphens: Boolean(args && args.noHyphens)
    });
    return {
      content: [{ type: "text", text: `🆔 已產生 ${uuids.length} 組 UUID v4：\n${uuids.join('\n')}` }]
    };
  }

  if (name === "evaluate_math") {
    const res = evaluateMathExpression(args && args.expression);
    if (!res.ok) {
      return { content: [{ type: "text", text: `計算失敗：${res.error}` }] };
    }
    return {
      content: [{ type: "text", text: `🧮 計算結果：${res.expression} = ${res.formatted}` }]
    };
  }

  if (name === "search_chat_history") {
    const res = searchChatHistoryFile(historyPath, args && args.query, {
      limit: args && args.limit,
      decryptFn: cryptoUtils.decryptData
    });
    if (!res.ok) {
      return { content: [{ type: "text", text: res.error }] };
    }
    if (res.totalMatches === 0) {
      return { content: [{ type: "text", text: `🔍 在歷史回憶錄中找不到包含「${res.query}」的對話紀錄。` }] };
    }
    const items = res.matches.map((m, idx) => `${idx + 1}. [${m.timestamp || '未知時間'}] ${m.role}：${m.snippet}`);
    return {
      content: [{
        type: "text",
        text: `🔍 歷史回憶錄搜尋「${res.query}」共找到 ${res.totalMatches} 筆（顯示最新 ${res.matches.length} 筆）：\n${items.join('\n')}`
      }]
    };
  }

  if (name === "get_api_usage_summary") {
    const state = getPetState();
    const activeModel = (state && state.settings && state.settings.aiModel) || 'gemini-3.5-flash-lite';
    const summary = getUsageSummary(activeModel);
    return {
      content: [{ type: "text", text: formatApiUsageReport(summary, activeModel) }]
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Wiki Wiki MCP Server running on stdio");
}

main().catch(console.error);
