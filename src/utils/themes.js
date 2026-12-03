/**
 * Wiki Wiki 全局主題目錄與解析工具 (themes.js)
 * 統一管理所有內建主題的 metadata、預覽色票與安全回退邏輯。
 */

const DEFAULT_THEME_ID = 'kiwi';

const THEME_CATALOG = [
  {
    id: 'kiwi',
    name: '奇異果森林',
    icon: '🥝',
    description: '清新嫩綠與暖白繪本風（預設）',
    isDark: false,
    previewBg: 'linear-gradient(135deg, #f7faf3 0%, #dcedc8 100%)',
    previewAccent: '#4caf50',
    windowBg: '#f7faf3'
  },
  {
    id: 'sakura',
    name: '櫻花茶屋',
    icon: '🌸',
    description: '柔和櫻粉與奶霜白，輕甜療癒',
    isDark: false,
    previewBg: 'linear-gradient(135deg, #fff7f9 0%, #ffdbe6 100%)',
    previewAccent: '#ec4899',
    windowBg: '#fff7f9'
  },
  {
    id: 'ocean',
    name: '晴空海鹽',
    icon: '🌊',
    description: '清爽天藍與薄荷白，專注俐落',
    isDark: false,
    previewBg: 'linear-gradient(135deg, #f0f9ff 0%, #bae6fd 100%)',
    previewAccent: '#0284c7',
    windowBg: '#f0f9ff'
  },
  {
    id: 'amber',
    name: '暖秋蜂蜜',
    icon: '🍯',
    description: '奶油杏與焦糖琥珀，溫暖護眼',
    isDark: false,
    previewBg: 'linear-gradient(135deg, #fffbeb 0%, #fde68a 100%)',
    previewAccent: '#d97706',
    windowBg: '#fffbeb'
  },
  {
    id: 'midnight',
    name: '星夜深色',
    icon: '🌙',
    description: '深邃夜藍與靛紫微光，夜間護眼',
    isDark: true,
    previewBg: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
    previewAccent: '#818cf8',
    windowBg: '#0f172a'
  }
];

const THEME_MAP = Object.fromEntries(THEME_CATALOG.map((t) => [t.id, t]));

function resolveThemeId(themeId) {
  const clean = typeof themeId === 'string' ? themeId.trim().toLowerCase() : '';
  return Object.prototype.hasOwnProperty.call(THEME_MAP, clean) ? clean : DEFAULT_THEME_ID;
}

function getThemeMeta(themeId) {
  return THEME_MAP[resolveThemeId(themeId)];
}

module.exports = {
  DEFAULT_THEME_ID,
  THEME_CATALOG,
  THEME_MAP,
  resolveThemeId,
  getThemeMeta
};
