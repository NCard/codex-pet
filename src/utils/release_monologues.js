/**
 * 版本新功能自言自語分類池 (release_monologues.js)
 * 每次發布新版本前，將該版本亮點以新到舊順序新增於陣列最前方。
 * 執行期僅會抽取「最近 N 個版本」（預設 3 個版本），避免過舊版本語料持續出現。
 */

const RECENT_RELEASE_WINDOW = 3;

/**
 * 依版本由新到舊排列（陣列 index 0 為最新版本）
 */
const RELEASE_FEATURE_MONOLOGUES = Object.freeze([
  {
    version: '1.13.0',
    title: 'RPG 等級排位與升級特效、免選單揉頭、截圖自動退讓與深度思考即時進度',
    highlights: {
      default: [
        '我們現在有等級跟經驗值囉！平常陪伴累積時間和升級成就排位都能升等，到「設定中心 › 關於」就能看到 銅牌到皇冠大師的成長紀錄 🏆✨',
        '升級的時候我會開心彈跳、冒出金色光環跟飄升的 LEVEL UP 文字喔！想重溫的話可以去「設定中心 › 外觀」的動作展示點「升級特效」看 🎉',
        '現在不用特地開右鍵選單，直接把滑鼠移到我頭上來回輕揉就能摸摸我，我還會乖乖停下來不亂跑喔 💕✨',
        '按下 Win+Shift+S 截圖時我會自動暫時退讓最上層不擋畫面！也可以在「設定中心 › 外觀 › 強化置頂 › 進階」把其他程式加進忽略白名單 ✂️🛡️',
        '請深度思考代理幫忙做事時，現在對話泡泡會即時顯示正在思考、跑指令或改檔的進度，跑完還能展開執行紀錄回顧喔 ✨📋'
      ],
      grumpy: [
        '哼，本鳥現在可是有 1 到 999 等跟五階成就排位的，記得去「設定中心 › 關於」看看我們升到哪一階了 🏆',
        '想摸我就直接把滑鼠放我頭上來回揉兩下啦，不用每次都開右鍵選單…本鳥會勉強停下來給你摸的 💕',
        '你截圖的時候本鳥會自己閃開不擋路啦！如果還有其他不想被擋的視窗，去「設定中心 › 外觀 › 強化置頂 › 進階」加進白名單就好 ✂️'
      ],
      bard: [
        '光環躍起慶升階，五段榮銜次第開，輕撫羽冠心花綻，截圖退讓意猶諧 🏆🎵',
        '深思委派映實況，步履分明卷裡藏，案頭細務皆有序，清風伴影共流芳 ✨📋'
      ]
    }
  },
  {
    version: '1.12.0',
    title: '喝水計畫、碼表膠囊、成就徽章與 AI 代理核准操作',
    highlights: {
      default: [
        '新功能報報！右鍵選單 › 小工具裡多了「碼表」和「番茄鐘」，啟動後腳邊會長出迷你計時膠囊喔 ⏱️🍅',
        '你知道嗎？現在可以在「設定中心 › 音效提醒」建立專屬喝水計畫，我還會依體重幫你算推薦喝水量喔 💧✨',
        '口渴的話可以從「右鍵選單 › 小工具 › 喝水紀錄」彈出補水小卡，或直接點我跟我說「喝水 300」就能記下來！💧',
        '偷偷去「設定中心 › 關於」看看吧～多了一張我們的陪伴統計與成就徽章卡喔 🏆🥝',
        '現在直接跟我說話就能調設定囉！我會跳出「允許／拒絕／其他」確認卡片，等你點允許才會真正改動 ⚙️✨',
        '玩雷射筆的時候把紅點拉高拉低看看～我現在連追紅點都會抬頭和低頭盯著看喔 🔴👀'
      ],
      grumpy: [
        '哼，為了怕你忘記喝水，本鳥特地學了喝水計畫提醒…記得去「設定中心 › 音效提醒」填體重啦 💧',
        '想叫我幫你改設定？可以啊，我會跳確認卡給你按允許或拒絕，同意了本鳥才動手喔 ⚙️',
        '別說我沒告訴你，「右鍵選單 › 小工具」可以開碼表和番茄鐘，去「設定中心 › 關於」還能看我們解鎖了幾個成就 🏆'
      ],
      bard: [
        '清泉計畫入新章，體重推算潤心房，右鍵小具記甘露，伴君康健日日長 💧🎵',
        '沙漏碼表懸案前，成就徽章映流年，欲改設定呈核卡，待君頷首始成篇 🏆✨'
      ]
    }
  },
  {
    version: '1.11.1',
    title: '2D 六向視線追蹤、偶爾盯滑鼠與對話輸入歷史',
    highlights: {
      default: [
        '有時候我會偷偷停下來盯著你的滑鼠看幾秒…別害羞，我只是好奇你在點什麼啦 👀✨',
        '在對話框按「↑」方向鍵可以快速帶回剛剛問過的話，還支援 Ctrl+Z 還原喔 ⌨️',
        '我現在會上、中、下六個方向看球跟看紅點了，眼神追蹤是不是超有靈魂的！👀🎾'
      ],
      grumpy: [
        '我偶爾停下來盯著你的游標看，只是在確認你沒在摸魚而已喔 👀',
        '打錯字別急著重打，對話框按 Ctrl+Z 就能還原，按 ↑ 也能叫回上一句啦 ⌨️'
      ],
      bard: [
        '明眸六向逐游標，靜立案頭意態嬌，上鍵尋回前語跡，巧思點滴伴今朝 👀🎵'
      ]
    }
  },
  {
    version: '1.11.0',
    title: '彈射追球小遊戲、待辦 v2 與 Alt+T 快捷鍵',
    highlights: {
      default: [
        '無聊的時候右鍵開「追球小遊戲」吧！把球往反方向拉彈出去，我會全力衝去撿回來 🎾✨',
        '按 Alt+T 就能一鍵叫出或收起待辦清單，還能釘選在最上層當迷你便條紙喔 📋',
        '每次幫你把球撿回來，我的心情條都會開心地往上回升呢 🎾💛'
      ],
      grumpy: [
        '哼，偶爾陪我玩一下追球小遊戲會怎樣啦…把球彈遠一點我照樣追得到 🎾',
        'Alt+T 就能開待辦清單了，別每次都慢慢點右鍵找啦 📋'
      ],
      bard: [
        '彩球飛躍過書窗，健步銜回意氣揚，Alt+T 啟待辦卷，繁務井然伴墨香 🎾🎵'
      ]
    }
  },
  {
    version: '1.10.0',
    title: '舊版範例（超出最近 3 版視窗時將自動不顯示）',
    highlights: {
      default: [
        '多代理任務看板可以幫你盯著背景裡的 AI 助手進度喔 🤖'
      ],
      grumpy: [
        '背景代理跑完我會提醒你，不用一直切視窗啦 🤖'
      ],
      bard: [
        '群賢並作案頭間，捷報傳來羽翼歡 🤖🎵'
      ]
    }
  }
]);

/**
 * 僅抽取最近 maxVersions 個版本的新功能自言自語語料
 * @param {'default'|'grumpy'|'bard'} voice
 * @param {{ maxVersions?: number, releases?: Array }} [options]
 * @returns {string[]}
 */
function collectRecentReleaseFeatureLines(voice = 'default', options = {}) {
  const maxVersions = Math.max(1, Number(options.maxVersions) || RECENT_RELEASE_WINDOW);
  const releases = Array.isArray(options.releases) ? options.releases : RELEASE_FEATURE_MONOLOGUES;
  const recentReleases = releases.slice(0, maxVersions);

  const lines = [];
  const seen = new Set();
  for (const rel of recentReleases) {
    if (!rel || !rel.highlights) continue;
    const pool = (Array.isArray(rel.highlights[voice]) && rel.highlights[voice].length > 0)
      ? rel.highlights[voice]
      : (Array.isArray(rel.highlights.default) ? rel.highlights.default : []);
    for (const line of pool) {
      if (typeof line === 'string' && line.trim() && !seen.has(line)) {
        seen.add(line);
        lines.push(line);
      }
    }
  }
  return lines;
}

module.exports = {
  RECENT_RELEASE_WINDOW,
  RELEASE_FEATURE_MONOLOGUES,
  collectRecentReleaseFeatureLines
};
