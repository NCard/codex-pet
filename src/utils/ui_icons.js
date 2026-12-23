/**
 * Wiki Wiki 統一雙色向量圖示庫 (ui_icons.js)
 *
 * 設計語言：
 * - 統一 24x24 viewBox、圓潤端點 (stroke-linecap="round" stroke-linejoin="round")
 * - 雙色質感（柔和半透明填色 + 清晰輪廓線），在淺色與深色主題下皆銳利耐看
 * - 與 agent_icons.js 共享 Antigravity / Codex / 多代理中樞圖示
 */

const {
  getAntigravityIconSvg,
  getCodexIconSvg,
  getHubIconSvg,
  getAgentIconSvg
} = require('./agent_icons');

function normalizeSize(size) {
  const n = Number(size);
  return Number.isFinite(n) && n >= 10 && n <= 48 ? Math.round(n) : 15;
}

function escapeAttr(val) {
  return String(val || '').replace(/"/g, '&quot;');
}

function wrapSvg(inner, { size = 15, className = '', label = '' } = {}) {
  const s = normalizeSize(size);
  const cls = escapeAttr(['ui-svg-icon', className].filter(Boolean).join(' '));
  const aria = label ? `role="img" aria-label="${escapeAttr(label)}"` : 'aria-hidden="true"';
  return `<svg class="${cls}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" ${aria}>${inner}</svg>`;
}

const ICON_PATHS = {
  // ── 效率工具與右鍵選單 ──
  todo: [
    '<rect x="5" y="4" width="14" height="17" rx="3" fill="rgba(56, 189, 248, 0.16)" stroke="#0284c7" stroke-width="1.8"/>',
    '<path d="M9 4.5V3.5C9 2.9 9.4 2.5 10 2.5H14C14.6 2.5 15 2.9 15 3.5V4.5" stroke="#0284c7" stroke-width="1.8" stroke-linecap="round"/>',
    '<path d="M8.5 11.2L10.6 13.3L15.5 8.8" stroke="#0ea5e9" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M9 16.5H15" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  alarm: [
    '<circle cx="12" cy="13" r="7.5" fill="rgba(251, 146, 60, 0.16)" stroke="#ea580c" stroke-width="1.8"/>',
    '<path d="M5.2 5.4L8 3.6M18.8 5.4L16 3.6" stroke="#f97316" stroke-width="1.8" stroke-linecap="round"/>',
    '<path d="M12 9.2V13.2L14.8 14.8" stroke="#ea580c" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  history: [
    '<path d="M6 5.5C6 4.4 6.9 3.5 8 3.5H16C17.1 3.5 18 4.4 18 5.5V19.5L15 17.6L12 19.5L9 17.6L6 19.5V5.5Z" fill="rgba(167, 139, 250, 0.16)" stroke="#7c3aed" stroke-width="1.8" stroke-linejoin="round"/>',
    '<path d="M9 8.5H15M9 12.2H13.5" stroke="#8b5cf6" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  focus: [
    '<circle cx="12" cy="12" r="8" fill="rgba(99, 102, 241, 0.14)" stroke="#4f46e5" stroke-width="1.8"/>',
    '<circle cx="12" cy="12" r="4.2" stroke="#6366f1" stroke-width="1.7"/>',
    '<circle cx="12" cy="12" r="1.6" fill="#4f46e5"/>'
  ].join(''),

  daily: [
    '<circle cx="12" cy="12" r="4.3" fill="rgba(251, 191, 36, 0.35)" stroke="#d97706" stroke-width="1.8"/>',
    '<path d="M12 3.2V5.2M12 18.8V20.8M3.2 12H5.2M18.8 12H20.8M5.8 5.8L7.2 7.2M16.8 16.8L18.2 18.2M18.2 5.8L16.8 7.2M7.2 16.8L5.8 18.2" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  play: [
    '<path d="M12 3.5L13.9 8.8L19.2 10.7L13.9 12.6L12 17.9L10.1 12.6L4.8 10.7L10.1 8.8L12 3.5Z" fill="rgba(250, 204, 21, 0.25)" stroke="#eab308" stroke-width="1.7" stroke-linejoin="round"/>',
    '<circle cx="18.2" cy="17.8" r="1.5" fill="#f59e0b"/>'
  ].join(''),

  feed: [
    '<circle cx="12" cy="13.2" r="6.8" fill="rgba(132, 204, 22, 0.22)" stroke="#65a30d" stroke-width="1.8"/>',
    '<circle cx="12" cy="13.2" r="2.2" fill="#fef08a" stroke="#84cc16" stroke-width="1.2"/>',
    '<path d="M12 6.4C12.3 4.4 13.8 3.2 15.6 3.2" stroke="#4d7c0f" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  pet: [
    '<path d="M12 19.6C12 19.6 4.8 15.1 4.8 9.8C4.8 7.4 6.6 5.6 8.9 5.6C10.3 5.6 11.4 6.3 12 7.4C12.6 6.3 13.7 5.6 15.1 5.6C17.4 5.6 19.2 7.4 19.2 9.8C19.2 15.1 12 19.6 12 19.6Z" fill="rgba(244, 114, 182, 0.24)" stroke="#db2777" stroke-width="1.8" stroke-linejoin="round"/>'
  ].join(''),

  sleep: [
    '<path d="M18.2 14.6A6.8 6.8 0 0 1 9.4 5.8A7.2 7.2 0 1 0 18.2 14.6Z" fill="rgba(129, 140, 248, 0.22)" stroke="#4f46e5" stroke-width="1.8" stroke-linejoin="round"/>',
    '<path d="M14.5 5.2H18.2L14.5 9H18.2" stroke="#818cf8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  laser: [
    '<circle cx="12" cy="12" r="7.5" fill="rgba(239, 68, 68, 0.14)" stroke="#ef4444" stroke-width="1.6" stroke-dasharray="2.5 2.5"/>',
    '<circle cx="12" cy="12" r="3.4" fill="#ef4444"/>',
    '<circle cx="11" cy="11" r="1" fill="#fecaca"/>'
  ].join(''),

  outfit: [
    '<path d="M5 17.2H19" stroke="#92400e" stroke-width="1.9" stroke-linecap="round"/>',
    '<path d="M7.5 17.2L8.8 7.4C9 6.3 9.9 5.5 11 5.5H13C14.1 5.5 15 6.3 15.2 7.4L16.5 17.2" fill="rgba(245, 158, 11, 0.2)" stroke="#b45309" stroke-width="1.8" stroke-linejoin="round"/>',
    '<path d="M8.1 13.6H15.9" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/>'
  ].join(''),

  guide: [
    '<path d="M4.5 6.2C4.5 5.3 5.3 4.6 6.2 4.6H10.5C11.3 4.6 12 5.3 12 6.1V18.8C12 18.8 10.6 17.8 9 17.8H6.2C5.3 17.8 4.5 17.1 4.5 16.2V6.2Z" fill="rgba(34, 197, 94, 0.16)" stroke="#16a34a" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M19.5 6.2C19.5 5.3 18.7 4.6 17.8 4.6H13.5C12.7 4.6 12 5.3 12 6.1V18.8C12 18.8 13.4 17.8 15 17.8H17.8C18.7 17.8 19.5 17.1 19.5 16.2V6.2Z" fill="rgba(34, 197, 94, 0.1)" stroke="#16a34a" stroke-width="1.7" stroke-linejoin="round"/>'
  ].join(''),

  settings: [
    '<circle cx="12" cy="12" r="3.2" fill="rgba(100, 116, 139, 0.2)" stroke="#475569" stroke-width="1.8"/>',
    '<path d="M12 3.8V5.6M12 18.4V20.2M3.8 12H5.6M18.4 12H20.2M6.2 6.2L7.5 7.5M16.5 16.5L17.8 17.8M17.8 6.2L16.5 7.5M7.5 16.5L6.2 17.8" stroke="#64748b" stroke-width="1.9" stroke-linecap="round"/>'
  ].join(''),

  // ── 對話框與動作 ──
  kiwi: [
    '<ellipse cx="10.8" cy="13" rx="6.4" ry="5.6" fill="rgba(180, 120, 70, 0.25)" stroke="#8d5524" stroke-width="1.8"/>',
    '<path d="M16.6 12.2L21 13.6L16.4 14.5" stroke="#d97706" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    '<circle cx="13.4" cy="11.2" r="1.15" fill="#4a2f1d"/>',
    '<path d="M9.4 18.6V20.4M12.6 18.6V20.4" stroke="#b45309" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  expand: [
    '<path d="M14.5 4.5H19.5V9.5M9.5 19.5H4.5V14.5" stroke="#0284c7" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M19.2 4.8L13.8 10.2M4.8 19.2L10.2 13.8" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  clear: [
    '<path d="M15.8 4.4L19.6 8.2L11.2 16.6C10.5 17.3 9.5 17.7 8.5 17.7H5.5V14.7C5.5 13.7 5.9 12.7 6.6 12L15.8 4.4Z" fill="rgba(249, 115, 22, 0.16)" stroke="#ea580c" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M4.5 19.8H19.5" stroke="#94a3b8" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  chat: [
    '<path d="M5 7C5 5.34 6.34 4 8 4H16C17.66 4 19 5.34 19 7V13C19 14.66 17.66 16 16 16H10.4L6.4 19.2V15.7C5.54 15.16 5 14.15 5 13V7Z" fill="rgba(56, 189, 248, 0.16)" stroke="#0284c7" stroke-width="1.8" stroke-linejoin="round"/>',
    '<circle cx="9" cy="10" r="1.05" fill="#0284c7"/><circle cx="12" cy="10" r="1.05" fill="#0284c7"/><circle cx="15" cy="10" r="1.05" fill="#0284c7"/>'
  ].join(''),

  folder: [
    '<path d="M3.8 7.5C3.8 6.4 4.7 5.5 5.8 5.5H9.6L11.4 7.5H18.2C19.3 7.5 20.2 8.4 20.2 9.5V17C20.2 18.1 19.3 19 18.2 19H5.8C4.7 19 3.8 18.1 3.8 17V7.5Z" fill="rgba(251, 191, 36, 0.22)" stroke="#d97706" stroke-width="1.7" stroke-linejoin="round"/>'
  ].join(''),

  // ── 設定與導覽分頁 ──
  ai: [
    '<path d="M12 3.6L14.2 9.4L20 11.6L14.2 13.8L12 19.6L9.8 13.8L4 11.6L9.8 9.4L12 3.6Z" fill="rgba(99, 102, 241, 0.2)" stroke="#6366f1" stroke-width="1.7" stroke-linejoin="round"/>',
    '<circle cx="18.4" cy="6.2" r="1.4" fill="#38bdf8"/>'
  ].join(''),

  palette: [
    '<path d="M12 4C7.5 4 4 7.4 4 11.8C4 16.2 7.4 19.5 11.6 19.5H13.4C14.7 19.5 15.5 18.6 15.5 17.5C15.5 16.8 15.1 16.2 15.1 15.6C15.1 14.9 15.7 14.4 16.4 14.4H17.6C19.2 14.4 20.2 13.1 20.2 11.4C20.2 7.2 16.6 4 12 4Z" fill="rgba(244, 114, 182, 0.16)" stroke="#db2777" stroke-width="1.7" stroke-linejoin="round"/>',
    '<circle cx="8.4" cy="10.2" r="1.1" fill="#f59e0b"/><circle cx="12" cy="8.2" r="1.1" fill="#10b981"/><circle cx="15.6" cy="9.8" r="1.1" fill="#3b82f6"/>'
  ].join(''),

  audio: [
    '<path d="M5 10V14H8.6L13.5 18V6L8.6 10H5Z" fill="rgba(16, 185, 129, 0.18)" stroke="#059669" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M16.5 9.2C17.8 10.6 17.8 13.4 16.5 14.8M19 7C21.4 9.6 21.4 14.4 19 17" stroke="#10b981" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  shield: [
    '<path d="M12 3.5L18.8 6.4V11.6C18.8 15.8 15.8 19.1 12 20.5C8.2 19.1 5.2 15.8 5.2 11.6V6.4L12 3.5Z" fill="rgba(34, 197, 94, 0.16)" stroke="#16a34a" stroke-width="1.8" stroke-linejoin="round"/>',
    '<path d="M9.3 12L11.2 13.9L15 10.1" stroke="#15803d" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  info: [
    '<circle cx="12" cy="12" r="8.2" fill="rgba(59, 130, 246, 0.14)" stroke="#2563eb" stroke-width="1.8"/>',
    '<path d="M12 11V16" stroke="#2563eb" stroke-width="1.9" stroke-linecap="round"/>',
    '<circle cx="12" cy="8" r="1.1" fill="#2563eb"/>'
  ].join(''),

  rocket: [
    '<path d="M14.8 4.4C17.8 4.4 19.6 6.2 19.6 9.2C17.2 11.6 14.6 13.8 11.8 15.2L8.8 12.2C10.2 9.4 12.4 6.8 14.8 4.4Z" fill="rgba(249, 115, 22, 0.2)" stroke="#ea580c" stroke-width="1.7" stroke-linejoin="round"/>',
    '<circle cx="14.6" cy="9.4" r="1.3" fill="#f97316"/>',
    '<path d="M8.8 12.2L5.6 13.4L7.2 16.8L10.6 18.4L11.8 15.2" stroke="#f59e0b" stroke-width="1.6" stroke-linejoin="round"/>'
  ].join(''),

  quota: [
    '<path d="M5 19H19" stroke="#64748b" stroke-width="1.8" stroke-linecap="round"/>',
    '<rect x="6.5" y="12.5" width="2.8" height="6.5" rx="1" fill="rgba(56, 189, 248, 0.3)" stroke="#0284c7" stroke-width="1.5"/>',
    '<rect x="10.8" y="8.5" width="2.8" height="10.5" rx="1" fill="rgba(99, 102, 241, 0.3)" stroke="#4f46e5" stroke-width="1.5"/>',
    '<rect x="15.1" y="5.5" width="2.8" height="13.5" rx="1" fill="rgba(16, 185, 129, 0.3)" stroke="#059669" stroke-width="1.5"/>'
  ].join(''),

  test: [
    '<path d="M9.5 4.5H14.5M10.5 4.5V9.2L6.2 16.8C5.6 17.8 6.3 19 7.5 19H16.5C17.7 19 18.4 17.8 17.8 16.8L13.5 9.2V4.5" fill="rgba(16, 185, 129, 0.16)" stroke="#059669" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M8.4 14.5H15.6" stroke="#10b981" stroke-width="1.6" stroke-linecap="round"/>'
  ].join(''),

  // ── 導覽中心專屬互動與功能圖示 ──
  mouse: [
    '<rect x="6.5" y="3.5" width="11" height="17" rx="5.5" fill="rgba(56, 189, 248, 0.16)" stroke="#0284c7" stroke-width="1.8"/>',
    '<path d="M12 7V10.5" stroke="#0ea5e9" stroke-width="2" stroke-linecap="round"/>'
  ].join(''),

  keyboard: [
    '<rect x="3.5" y="6" width="17" height="12" rx="2.8" fill="rgba(129, 140, 248, 0.16)" stroke="#4f46e5" stroke-width="1.8"/>',
    '<path d="M7 10H8.5M11.2 10H12.8M15.5 10H17M7.5 14H16.5" stroke="#6366f1" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  drag: [
    '<path d="M12 3.8V20.2M3.8 12H20.2" stroke="#16a34a" stroke-width="1.8" stroke-linecap="round"/>',
    '<path d="M9.5 6.3L12 3.8L14.5 6.3M9.5 17.7L12 20.2L14.5 17.7M6.3 9.5L3.8 12L6.3 14.5M17.7 9.5L20.2 12L17.7 14.5" stroke="#22c55e" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  key: [
    '<circle cx="8.5" cy="12" r="4.2" fill="rgba(251, 191, 36, 0.22)" stroke="#d97706" stroke-width="1.8"/>',
    '<path d="M12.7 12H20.2M17.4 12V15M20 12V14.4" stroke="#f59e0b" stroke-width="1.9" stroke-linecap="round"/>'
  ].join(''),

  code: [
    '<rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="rgba(16, 185, 129, 0.14)" stroke="#059669" stroke-width="1.7"/>',
    '<path d="M9.2 9.4L6.8 12L9.2 14.6M14.8 9.4L17.2 12L14.8 14.6M12.8 8.8L11.2 15.2" stroke="#10b981" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  pen: [
    '<path d="M15.8 4.6L19.4 8.2L9.6 18H6V14.4L15.8 4.6Z" fill="rgba(244, 114, 182, 0.18)" stroke="#db2777" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M13.6 6.8L17.2 10.4" stroke="#ec4899" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  bulb: [
    '<path d="M12 4C8.7 4 6.2 6.5 6.2 9.6C6.2 11.7 7.4 13.5 9 14.5V16.4C9 17.2 9.6 17.8 10.4 17.8H13.6C14.4 17.8 15 17.2 15 16.4V14.5C16.6 13.5 17.8 11.7 17.8 9.6C17.8 6.5 15.3 4 12 4Z" fill="rgba(250, 204, 21, 0.24)" stroke="#d97706" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M10 20.2H14" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  database: [
    '<ellipse cx="12" cy="6.5" rx="7" ry="2.8" fill="rgba(99, 102, 241, 0.2)" stroke="#4f46e5" stroke-width="1.7"/>',
    '<path d="M5 6.5V17.5C5 19 8.1 20.3 12 20.3C15.9 20.3 19 19 19 17.5V6.5" stroke="#4f46e5" stroke-width="1.7"/>',
    '<path d="M5 12C5 13.5 8.1 14.8 12 14.8C15.9 14.8 19 13.5 19 12" stroke="#818cf8" stroke-width="1.6"/>'
  ].join(''),

  copy: [
    '<rect x="8.5" y="8.5" width="11" height="11.5" rx="2.2" fill="rgba(56, 189, 248, 0.16)" stroke="#0284c7" stroke-width="1.7"/>',
    '<path d="M15.5 8.5V6.2C15.5 5.1 14.6 4.2 13.5 4.2H6.5C5.4 4.2 4.5 5.1 4.5 6.2V13.8C4.5 14.9 5.4 15.8 6.5 15.8H8.5" stroke="#38bdf8" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  trash: [
    '<path d="M5.5 7H18.5M9.5 7V5.2C9.5 4.5 10 4 10.7 4H13.3C14 4 14.5 4.5 14.5 5.2V7" stroke="#dc2626" stroke-width="1.7" stroke-linecap="round"/>',
    '<path d="M7.2 7L8 18.6C8.1 19.4 8.7 20 9.5 20H14.5C15.3 20 15.9 19.4 16 18.6L16.8 7" fill="rgba(239, 68, 68, 0.14)" stroke="#dc2626" stroke-width="1.7" stroke-linejoin="round"/>'
  ].join(''),

  refresh: [
    '<path d="M18.6 10.2A6.8 6.8 0 0 0 6.8 7.5L5 9.3M5.4 13.8A6.8 6.8 0 0 0 17.2 16.5L19 14.7" stroke="#0284c7" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M5 5.5V9.3H8.8M19 18.5V14.7H15.2" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  hourglass: [
    '<path d="M6.5 3.5H17.5M6.5 20.5H17.5" stroke="#d97706" stroke-width="1.9" stroke-linecap="round"/>',
    '<path d="M8 3.5V7.2C8 9.2 10.2 11 12 12C13.8 11 16 9.2 16 7.2V3.5" fill="rgba(251, 191, 36, 0.24)" stroke="#d97706" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M8 20.5V16.8C8 14.8 10.2 13 12 12C13.8 13 16 14.8 16 16.8V20.5" fill="rgba(251, 191, 36, 0.34)" stroke="#d97706" stroke-width="1.7" stroke-linejoin="round"/>'
  ].join(''),

  // ── 待辦事項 v2 專用圖示 ──
  pin: [
    '<path d="M14.5 4.5L19.5 9.5L16.2 11.4L14.2 15.8L8.2 9.8L12.6 7.8L14.5 4.5Z" fill="rgba(245, 158, 11, 0.22)" stroke="#d97706" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M11.2 12.8L5.2 18.8" stroke="#f59e0b" stroke-width="1.9" stroke-linecap="round"/>'
  ].join(''),

  plus: [
    '<circle cx="12" cy="12" r="8" fill="rgba(34, 197, 94, 0.16)" stroke="#16a34a" stroke-width="1.7"/>',
    '<path d="M12 8.2V15.8M8.2 12H15.8" stroke="#15803d" stroke-width="2" stroke-linecap="round"/>'
  ].join(''),

  search: [
    '<circle cx="10.8" cy="10.8" r="6" fill="rgba(56, 189, 248, 0.14)" stroke="#0284c7" stroke-width="1.8"/>',
    '<path d="M15.4 15.4L19.6 19.6" stroke="#0ea5e9" stroke-width="2" stroke-linecap="round"/>'
  ].join(''),

  calendar: [
    '<rect x="4" y="5.5" width="16" height="14.5" rx="2.8" fill="rgba(56, 189, 248, 0.14)" stroke="#0284c7" stroke-width="1.7"/>',
    '<path d="M8 3.6V6.8M16 3.6V6.8M4 10H20" stroke="#0284c7" stroke-width="1.7" stroke-linecap="round"/>',
    '<circle cx="9.2" cy="14.2" r="1.2" fill="#0ea5e9"/><circle cx="14.8" cy="14.2" r="1.2" fill="#0ea5e9"/>'
  ].join(''),

  subtask: [
    '<path d="M5.5 6.5H18.5M9.5 12H18.5M9.5 17.5H18.5" stroke="#4f46e5" stroke-width="1.8" stroke-linecap="round"/>',
    '<path d="M5.5 6.5V17.5H7.2" stroke="#818cf8" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    '<circle cx="5.5" cy="12" r="1.3" fill="#6366f1"/>'
  ].join(''),

  undo: [
    '<path d="M8.5 7.5L4.5 11.5L8.5 15.5" stroke="#0284c7" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M5 11.5H14.5C17.2 11.5 19.2 13.4 19.2 15.8C19.2 17.6 18 19 16 19.4" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  grip: [
    '<circle cx="9" cy="7" r="1.4" fill="#94a3b8"/><circle cx="15" cy="7" r="1.4" fill="#94a3b8"/>',
    '<circle cx="9" cy="12" r="1.4" fill="#94a3b8"/><circle cx="15" cy="12" r="1.4" fill="#94a3b8"/>',
    '<circle cx="9" cy="17" r="1.4" fill="#94a3b8"/><circle cx="15" cy="17" r="1.4" fill="#94a3b8"/>'
  ].join(''),

  tag: [
    '<path d="M4.5 11.4V5.8C4.5 5.1 5.1 4.5 5.8 4.5H11.4L19.2 12.3C19.8 12.9 19.8 13.9 19.2 14.5L14.5 19.2C13.9 19.8 12.9 19.8 12.3 19.2L4.5 11.4Z" fill="rgba(16, 185, 129, 0.16)" stroke="#059669" stroke-width="1.7" stroke-linejoin="round"/>',
    '<circle cx="8.6" cy="8.6" r="1.2" fill="#059669"/>'
  ].join(''),

  note: [
    '<rect x="5" y="4" width="14" height="16" rx="2.5" fill="rgba(251, 191, 36, 0.16)" stroke="#d97706" stroke-width="1.7"/>',
    '<path d="M8.5 9H15.5M8.5 12.5H15.5M8.5 16H12.8" stroke="#f59e0b" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  check: [
    '<circle cx="12" cy="12" r="8" fill="rgba(16, 185, 129, 0.18)" stroke="#059669" stroke-width="1.7"/>',
    '<path d="M8.4 12.2L10.8 14.6L15.8 9.6" stroke="#059669" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  // ── 桌寵狀態條 (HP / MP / SP) 精緻迷你圖示 ──
  hud_hp: [
    '<path d="M12 20C12 20 4.6 15.2 4.6 9.6C4.6 7.1 6.5 5.2 8.9 5.2C10.3 5.2 11.4 5.9 12 7C12.6 5.9 13.7 5.2 15.1 5.2C17.5 5.2 19.4 7.1 19.4 9.6C19.4 15.2 12 20 12 20Z" fill="rgba(74, 222, 128, 0.35)" stroke="#86efac" stroke-width="1.9" stroke-linejoin="round"/>'
  ].join(''),

  hud_mp: [
    '<path d="M12 3.4L14.2 9.4L20.2 11.6L14.2 13.8L12 19.8L9.8 13.8L3.8 11.6L9.8 9.4L12 3.4Z" fill="rgba(56, 189, 248, 0.35)" stroke="#7dd3fc" stroke-width="1.8" stroke-linejoin="round"/>'
  ].join(''),

  hud_sp: [
    '<path d="M13.2 3.2L6.2 13H11.8L10.6 20.8L17.8 11H12.2L13.2 3.2Z" fill="rgba(250, 204, 21, 0.35)" stroke="#fde047" stroke-width="1.8" stroke-linejoin="round"/>'
  ].join(''),

  ball: [
    '<circle cx="12" cy="12" r="8" fill="rgba(132, 204, 22, 0.25)" stroke="#65a30d" stroke-width="1.8"/>',
    '<path d="M5.4 9.2C8.5 7.2 15.5 7.2 18.6 9.2M5.4 14.8C8.5 16.8 15.5 16.8 18.6 14.8" stroke="#84cc16" stroke-width="1.6" stroke-linecap="round"/>'
  ].join(''),

  // ── 小工具、健康喝水、成就與技能專用雙色圖示 ──
  toolbox: [
    '<rect x="3.8" y="8" width="16.4" height="11.5" rx="2.6" fill="rgba(245, 158, 11, 0.18)" stroke="#b45309" stroke-width="1.8"/>',
    '<path d="M8.8 8V6.2C8.8 5.2 9.6 4.5 10.6 4.5H13.4C14.4 4.5 15.2 5.2 15.2 6.2V8" stroke="#b45309" stroke-width="1.8" stroke-linecap="round"/>',
    '<path d="M3.8 13H20.2M10.4 13V14.8H13.6V13" stroke="#d97706" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  pomodoro: [
    '<circle cx="12" cy="13.4" r="6.8" fill="rgba(239, 68, 68, 0.18)" stroke="#dc2626" stroke-width="1.8"/>',
    '<path d="M12 6.6C12 5 13 3.8 14.6 3.5M9.2 6.8C10.5 7.6 13.5 7.6 14.8 6.8" stroke="#16a34a" stroke-width="1.8" stroke-linecap="round"/>',
    '<path d="M12 10.2V13.6L14.4 15" stroke="#ef4444" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  stopwatch: [
    '<circle cx="12" cy="13.2" r="7.2" fill="rgba(56, 189, 248, 0.16)" stroke="#0284c7" stroke-width="1.8"/>',
    '<path d="M9.6 3.6H14.4M12 3.6V6M17.2 7.6L18.8 6" stroke="#0ea5e9" stroke-width="1.8" stroke-linecap="round"/>',
    '<path d="M12 13.2L15 10.4" stroke="#0284c7" stroke-width="1.9" stroke-linecap="round"/>'
  ].join(''),

  water: [
    '<path d="M12 3.6C12 3.6 6.2 10.2 6.2 14.2C6.2 17.5 8.8 20.2 12 20.2C15.2 20.2 17.8 17.5 17.8 14.2C17.8 10.2 12 3.6 12 3.6Z" fill="rgba(56, 189, 248, 0.24)" stroke="#0284c7" stroke-width="1.8" stroke-linejoin="round"/>',
    '<path d="M9.4 14.8C9.6 16.3 10.7 17.4 12.2 17.6" stroke="#38bdf8" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  trophy: [
    '<path d="M7.5 4.8H16.5V9.8C16.5 12.4 14.5 14.5 12 14.5C9.5 14.5 7.5 12.4 7.5 9.8V4.8Z" fill="rgba(250, 204, 21, 0.24)" stroke="#d97706" stroke-width="1.8" stroke-linejoin="round"/>',
    '<path d="M7.5 6.8H5C5 9.4 6 11 7.5 11.2M16.5 6.8H19C19 9.4 18 11 16.5 11.2" stroke="#f59e0b" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M12 14.5V18.2M8.8 19.2H15.2" stroke="#b45309" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  hash: [
    '<rect x="4.5" y="4.5" width="15" height="15" rx="3" fill="rgba(99, 102, 241, 0.14)" stroke="#4f46e5" stroke-width="1.7"/>',
    '<path d="M9.8 7.5L8.4 16.5M15.6 7.5L14.2 16.5M7 10.4H17M6.6 13.8H16.6" stroke="#6366f1" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  calc: [
    '<rect x="5" y="3.8" width="14" height="16.4" rx="2.8" fill="rgba(16, 185, 129, 0.14)" stroke="#059669" stroke-width="1.7"/>',
    '<rect x="7.8" y="6.4" width="8.4" height="3.2" rx="1" fill="rgba(16, 185, 129, 0.28)" stroke="#10b981" stroke-width="1.3"/>',
    '<circle cx="8.8" cy="13" r="1" fill="#059669"/><circle cx="12" cy="13" r="1" fill="#059669"/><circle cx="15.2" cy="13" r="1" fill="#059669"/>',
    '<circle cx="8.8" cy="16.4" r="1" fill="#059669"/><circle cx="12" cy="16.4" r="1" fill="#059669"/><circle cx="15.2" cy="16.4" r="1" fill="#059669"/>'
  ].join(''),

  paw: [
    '<circle cx="7.4" cy="9.2" r="1.7" fill="rgba(217, 119, 6, 0.24)" stroke="#b45309" stroke-width="1.5"/>',
    '<circle cx="12" cy="7.4" r="1.8" fill="rgba(217, 119, 6, 0.24)" stroke="#b45309" stroke-width="1.5"/>',
    '<circle cx="16.6" cy="9.2" r="1.7" fill="rgba(217, 119, 6, 0.24)" stroke="#b45309" stroke-width="1.5"/>',
    '<path d="M8 15.8C8 13.4 9.8 11.8 12 11.8C14.2 11.8 16 13.4 16 15.8C16 17.4 14.6 18.4 12 18.4C9.4 18.4 8 17.4 8 15.8Z" fill="rgba(217, 119, 6, 0.24)" stroke="#b45309" stroke-width="1.7"/>'
  ].join(''),

  pin: [
    '<path d="M14.8 4.4L19.6 9.2L17.4 11.4L15.6 10.6L12.6 13.6L13.4 16.4L11.8 18L8.4 14.6L4.6 18.4L5.6 14.6L2.2 11.2L3.8 9.6L6.6 10.4L9.6 7.4L8.8 5.6L11 3.4L14.8 4.4Z" fill="rgba(251, 191, 36, 0.3)" stroke="#f59e0b" stroke-width="1.7" stroke-linejoin="round"/>'
  ].join(''),

  folder: [
    '<path d="M3.8 7.2C3.8 6.1 4.7 5.2 5.8 5.2H9.6L11.4 7.2H18.2C19.3 7.2 20.2 8.1 20.2 9.2V17C20.2 18.1 19.3 19 18.2 19H5.8C4.7 19 3.8 18.1 3.8 17V7.2Z" fill="rgba(251, 191, 36, 0.22)" stroke="#d97706" stroke-width="1.7" stroke-linejoin="round"/>'
  ].join(''),

  export: [
    '<path d="M12 4.5V14.2M12 14.2L8.4 10.6M12 14.2L15.6 10.6" stroke="#0284c7" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M5 15.5V17.5C5 18.6 5.9 19.5 7 19.5H17C18.1 19.5 19 18.6 19 17.5V15.5" stroke="#0ea5e9" stroke-width="1.8" stroke-linecap="round"/>'
  ].join(''),

  resize_nwse: [
    '<path d="M5.5 5.5L18.5 18.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    '<path d="M5.5 11.2V5.5H11.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M18.5 12.8V18.5H12.8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  image: [
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5" fill="rgba(99, 102, 241, 0.14)" stroke="#4f46e5" stroke-width="1.7"/>',
    '<circle cx="8.5" cy="9.5" r="1.5" fill="#6366f1"/>',
    '<path d="M4.8 17L9.6 12.4L12.8 15.4L15.6 12.8L19.2 17" stroke="#4f46e5" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  monitor: [
    '<rect x="3.2" y="4.2" width="17.6" height="12.2" rx="2.2" fill="rgba(14, 165, 233, 0.15)" stroke="#0284c7" stroke-width="1.7"/>',
    '<path d="M9.2 19.6H14.8M12 16.4V19.6" stroke="#0284c7" stroke-width="1.7" stroke-linecap="round"/>',
    '<path d="M7.2 11.4L9.6 9.2L11.8 11.2L14.4 8.4L16.8 10.6" stroke="#0ea5e9" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'
  ].join(''),

  network: [
    '<circle cx="6.2" cy="12" r="2.2" fill="rgba(16, 185, 129, 0.2)" stroke="#059669" stroke-width="1.7"/>',
    '<circle cx="17.8" cy="7.2" r="2.2" fill="rgba(16, 185, 129, 0.2)" stroke="#059669" stroke-width="1.7"/>',
    '<circle cx="17.8" cy="16.8" r="2.2" fill="rgba(16, 185, 129, 0.2)" stroke="#059669" stroke-width="1.7"/>',
    '<path d="M8.3 11.1L15.7 8.1M8.3 12.9L15.7 15.9" stroke="#10b981" stroke-width="1.7" stroke-linecap="round"/>'
  ].join(''),

  stop: [
    '<rect x="6" y="6" width="12" height="12" rx="2.5" fill="rgba(239, 68, 68, 0.25)" stroke="currentColor" stroke-width="1.8"/>'
  ].join('')
};

function getUiIconSvg(name, opts = {}) {
  const key = String(name || '').toLowerCase();
  if (key === 'antigravity') return getAntigravityIconSvg(opts);
  if (key === 'codex') return getCodexIconSvg(opts);
  if (key === 'hub') return getHubIconSvg(opts);
  const inner = ICON_PATHS[key] || ICON_PATHS.ai;
  return wrapSvg(inner, { ...opts, className: `ui-icon-${key} ${opts.className || ''}`.trim() });
}

/**
 * 自動將指定容器內所有 [data-ui-icon] 佔位元素替換為向量 SVG 圖示
 */
function hydrateUiIcons(root = (typeof document !== 'undefined' ? document : null)) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  const nodes = root.querySelectorAll('[data-ui-icon]');
  let count = 0;
  nodes.forEach((el) => {
    const iconName = el.getAttribute('data-ui-icon');
    if (!iconName) return;
    const size = el.getAttribute('data-ui-size') || 15;
    el.innerHTML = getUiIconSvg(iconName, { size });
    count += 1;
  });
  return count;
}

module.exports = {
  ICON_PATHS,
  getUiIconSvg,
  hydrateUiIcons,
  getAgentIconSvg,
  getAntigravityIconSvg,
  getCodexIconSvg,
  getHubIconSvg
};
