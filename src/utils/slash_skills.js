/**
 * Wiki Wiki `/` 技能清單與前綴篩選引擎 (slash_skills.js)
 * 正式將 `/` 定義為技能觸發字元，供對話輸入框下拉選單與補全共用。
 */

const SLASH_SKILLS = Object.freeze([
  {
    cmd: '/pomodoro',
    icon: '🍅',
    iconName: 'pomodoro',
    name: '番茄鐘專注',
    usage: '/pomodoro [分鐘]',
    desc: '啟動迷你倒數膠囊（預設 25 分鐘）',
    insertText: '/pomodoro ',
    keywords: ['番茄', '倒數', '計時', 'timer', 'focus']
  },
  {
    cmd: '/stopwatch',
    aliases: ['/sw'],
    icon: '⏱️',
    iconName: 'stopwatch',
    name: '桌面碼表',
    usage: '/stopwatch',
    desc: '開啟底部迷你碼表計時器',
    insertText: '/stopwatch',
    keywords: ['碼表', '計時', 'sw', 'clock']
  },
  {
    cmd: '/water',
    icon: '💧',
    iconName: 'water',
    name: '喝水紀錄',
    usage: '/water [ml]',
    desc: '彈出補水小卡或直接輸入 ml 記錄',
    insertText: '/water ',
    keywords: ['喝水', '飲水', '補水', 'drink', 'hydration']
  },
  {
    cmd: '/todo',
    icon: '📋',
    iconName: 'todo',
    name: '新增待辦',
    usage: '/todo [事項]',
    desc: '快速記下一筆待辦事項',
    insertText: '/todo ',
    keywords: ['待辦', '任務', '清單', 'task']
  },
  {
    cmd: '/pro',
    icon: '✦',
    iconName: 'ai',
    name: '深度思考代理',
    usage: '/pro [問題]',
    desc: '委由本機高階 CLI 代理深度回答',
    insertText: '/pro ',
    keywords: ['深度', '思考', 'codex', 'agy', 'cli']
  },
  {
    cmd: '/cd',
    icon: '📁',
    iconName: 'folder',
    name: '切換工作目錄',
    usage: '/cd [clear]',
    desc: '挑選或清除深度思考的專案資料夾',
    insertText: '/cd ',
    keywords: ['目錄', '資料夾', 'workdir', 'dir']
  },
  {
    cmd: '/laser',
    icon: '🔴',
    iconName: 'laser',
    name: '雷射筆追逐',
    usage: '/laser',
    desc: '開啟／關閉雷射筆紅點追逐遊戲',
    insertText: '/laser',
    keywords: ['雷射', '紅點', '遊戲', 'play']
  },
  {
    cmd: '/focus',
    icon: '🧘',
    iconName: 'focus',
    name: '專注陪伴模式',
    usage: '/focus',
    desc: '暫停散步與碎碎念，安靜陪你專注',
    insertText: '/focus',
    keywords: ['專注', '安靜', '勿擾']
  },
  {
    cmd: '/daily',
    icon: '☀️',
    iconName: 'daily',
    name: '日常陪伴模式',
    usage: '/daily',
    desc: '恢復自由散步與自言自語',
    insertText: '/daily',
    keywords: ['日常', '恢復', '散步']
  },
  {
    cmd: '/md5',
    icon: '🔐',
    iconName: 'hash',
    name: 'MD5 雜湊',
    usage: '/md5 [字串]',
    desc: '計算 MD5 並複製（留空則取剪貼簿）',
    insertText: '/md5 ',
    keywords: ['雜湊', '加密', 'hash']
  },
  {
    cmd: '/base64',
    icon: '🔡',
    iconName: 'code',
    name: 'Base64 編解碼',
    usage: '/base64 encode|decode [字串]',
    desc: '進行 Base64 編碼或解碼',
    insertText: '/base64 ',
    keywords: ['編碼', '解碼', 'encode', 'decode']
  },
  {
    cmd: '/uuid',
    icon: '🔑',
    iconName: 'key',
    name: '隨機 UUID',
    usage: '/uuid',
    desc: '產生一組隨機 UUID 並複製',
    insertText: '/uuid',
    keywords: ['uuid', 'guid', 'id']
  },
  {
    cmd: '/calc',
    icon: '🧮',
    iconName: 'calc',
    name: '快速計算',
    usage: '/calc [算式]',
    desc: '即時計算數學算式（例 /calc 12*8）',
    insertText: '/calc ',
    keywords: ['計算', '算式', '數學', 'math']
  },
  {
    cmd: '/sys',
    icon: '🖥️',
    iconName: 'monitor',
    name: '本機環境摘要',
    usage: '/sys',
    desc: '純本機查看 CPU、記憶體、磁碟與內網 IP（不上傳雲端）',
    insertText: '/sys',
    keywords: ['系統', '電腦', '記憶體', '硬碟', '磁碟', 'ip', 'cpu', 'ram', 'sys']
  },
  {
    cmd: '/port',
    icon: '🔌',
    iconName: 'network',
    name: '埠號佔用查詢',
    usage: '/port [埠號]',
    desc: '純本機查詢指定 Port 被哪個程序佔用（留空列監聽埠）',
    insertText: '/port ',
    keywords: ['port', '埠', '端口', '佔用', 'netstat', 'pid']
  },
  {
    cmd: '/quota',
    aliases: ['/usage'],
    icon: '📊',
    iconName: 'quota',
    name: '查看 AI 用量',
    usage: '/quota',
    desc: '查看今日配額、Token 消耗與重置倒數',
    insertText: '/quota',
    keywords: ['用量', '額度', 'token', 'usage']
  },
  {
    cmd: '/clear',
    icon: '🧹',
    iconName: 'clear',
    name: '關閉目前對話',
    usage: '/clear',
    desc: '結束並關閉當下對話（保留於歷史紀錄，可隨時從歷史接續）',
    insertText: '/clear',
    keywords: ['清除', '關閉', '結束', '清理', '新話題', '上下文', '重置']
  },
  {
    cmd: '/help',
    icon: '📖',
    iconName: 'guide',
    name: '技能說明',
    usage: '/help',
    desc: '列出所有可用技能與語法',
    insertText: '/help',
    keywords: ['說明', '幫助', '指令', '技能']
  }
]);

function shouldShowSkillMenu(inputValue) {
  if (typeof inputValue !== 'string') return false;
  if (!inputValue.startsWith('/')) return false;
  if (inputValue.includes(' ') || inputValue.includes('\n')) return false;
  return true;
}

function filterSlashSkills(inputValue) {
  if (!shouldShowSkillMenu(inputValue)) return [];
  const raw = inputValue.trim().toLowerCase();
  if (raw === '/') return [...SLASH_SKILLS];

  const query = raw.slice(1);
  const prefixMatches = [];
  const fuzzyMatches = [];

  for (const skill of SLASH_SKILLS) {
    const cmdLower = skill.cmd.toLowerCase();
    const aliases = Array.isArray(skill.aliases) ? skill.aliases.map((a) => a.toLowerCase()) : [];
    if (cmdLower.startsWith(raw) || aliases.some((a) => a.startsWith(raw))) {
      prefixMatches.push(skill);
      continue;
    }
    const inName = skill.name.toLowerCase().includes(query);
    const inKeywords = Array.isArray(skill.keywords) && skill.keywords.some((k) => k.toLowerCase().includes(query));
    if (cmdLower.includes(query) || inName || inKeywords) {
      fuzzyMatches.push(skill);
    }
  }

  return [...prefixMatches, ...fuzzyMatches];
}

function buildHelpMarkdown() {
  const rows = SLASH_SKILLS.map((s) => `| \`${s.usage}\` | **${s.name}** | ${s.desc} |`).join('\n');
  return [
    '### Wiki Wiki 技能與操作指南',
    '',
    '| 技能指令 | 名稱 | 說明 |',
    '|---|---|---|',
    rows,
    '',
    '### 常用快捷操作',
    '- **輸入 `/`**：喚出技能選單（`↓` 進入清單、`Tab` / `Enter` 帶入、`Esc` 關閉）',
    '- **`↑` / `↓` 方向鍵**：快速帶回同上下文的歷史輸入（`Ctrl+Z` / `Ctrl+Y` 復原與重做）',
    '- **`Shift + Enter`**：對話框換行；**`Esc`**：收起對話氣泡',
    '- **`Alt + T`**：一鍵開關待辦事項視窗',
    '- **右下角切換列**：免進設定即時切換一般模式／Codex／Antigravity 與工作目錄',
    '- **直接揉頭**：將滑鼠移到 Wiki Wiki 頭上來回輕揉即可摸摸互動'
  ].join('\n');
}

module.exports = {
  SLASH_SKILLS,
  shouldShowSkillMenu,
  filterSlashSkills,
  buildHelpMarkdown
};
