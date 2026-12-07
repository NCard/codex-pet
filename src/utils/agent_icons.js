/**
 * Wiki Wiki 多代理專屬向量圖示庫 (agent_icons.js)
 *
 * 統一提供高解析度 inline SVG，取代制式 emoji（🧠 / 🤖 / ⚡）：
 * - codex: 幾何六角終端碼標（圓潤六角外框 + >_ 程式碼提示符，翡翠青色）
 * - hub / internal: 三節點互聯星叢（中心核心連接三個衛星代理節點，展現多代理匯流）
 * - antigravity: 優化版流光閃電＋微弧軌道（保留閃電辨識度並提升銳利質感）
 */

function normalizeSize(size) {
  const n = Number(size);
  return Number.isFinite(n) && n >= 10 && n <= 48 ? Math.round(n) : 15;
}

function escapeAttr(val) {
  return String(val || '').replace(/"/g, '&quot;');
}

function buildSvg(inner, { size = 15, className = '', label = '' } = {}) {
  const s = normalizeSize(size);
  const cls = escapeAttr(['agent-svg-icon', className].filter(Boolean).join(' '));
  const aria = label
    ? `role="img" aria-label="${escapeAttr(label)}"`
    : 'aria-hidden="true"';
  return `<svg class="${cls}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" ${aria}>${inner}</svg>`;
}

/**
 * 優化版 Antigravity：俐落流光閃電 + 軌道微弧
 */
function getAntigravityIconSvg(opts = {}) {
  const inner = [
    '<path d="M4.2 14.8C2.9 10.6 5.6 5.8 10.2 4.6" stroke="#FCD34D" stroke-width="1.5" stroke-linecap="round" opacity="0.65"/>',
    '<path d="M19.8 9.2C21.1 13.4 18.4 18.2 13.8 19.4" stroke="#F59E0B" stroke-width="1.5" stroke-linecap="round" opacity="0.55"/>',
    '<path d="M13.6 2.8L6.4 12.4H11.5L10.3 21.2L17.8 11.4H12.7L13.6 2.8Z" fill="#FBBF24" stroke="#FEF08A" stroke-width="1.1" stroke-linejoin="round"/>'
  ].join('');
  return buildSvg(inner, { ...opts, className: `agent-icon-antigravity ${opts.className || ''}`.trim() });
}

/**
 * 全新設計 Codex：圓潤六角幾何徽章 + 終端程式碼 `>_`
 */
function getCodexIconSvg(opts = {}) {
  const inner = [
    '<path d="M12 2.4L19.8 6.9V17.1L12 21.6L4.2 17.1V6.9L12 2.4Z" fill="rgba(16, 185, 129, 0.16)" stroke="#34D399" stroke-width="1.7" stroke-linejoin="round"/>',
    '<path d="M8.3 9.4L11.4 12L8.3 14.6" stroke="#6EE7B7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    '<path d="M13 14.6H16.2" stroke="#A7F3D0" stroke-width="2" stroke-linecap="round"/>'
  ].join('');
  return buildSvg(inner, { ...opts, className: `agent-icon-codex ${opts.className || ''}`.trim() });
}

/**
 * 全新設計 多代理中樞：三節點互聯星叢 (Multi-Agent Hub Constellation)
 */
function getHubIconSvg(opts = {}) {
  const inner = [
    '<path d="M12 12L12 4.8M12 12L5.6 16.4M12 12L18.4 16.4" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round" opacity="0.85"/>',
    '<circle cx="12" cy="4.4" r="2.5" fill="#FBBF24" stroke="#FEF08A" stroke-width="1"/>',
    '<circle cx="5.2" cy="16.8" r="2.5" fill="#34D399" stroke="#A7F3D0" stroke-width="1"/>',
    '<circle cx="18.8" cy="16.8" r="2.5" fill="#38BDF8" stroke="#BAE6FD" stroke-width="1"/>',
    '<circle cx="12" cy="12" r="3.2" fill="#818CF8" stroke="#E0E7FF" stroke-width="1.3"/>'
  ].join('');
  return buildSvg(inner, { ...opts, className: `agent-icon-hub ${opts.className || ''}`.trim() });
}

/**
 * 依據代理類型回傳對應的 inline SVG 圖示
 */
function getAgentIconSvg(agentId, opts = {}) {
  const key = String(agentId || '').toLowerCase();
  if (key === 'antigravity') return getAntigravityIconSvg(opts);
  if (key === 'codex') return getCodexIconSvg(opts);
  return getHubIconSvg(opts);
}

module.exports = {
  getAgentIconSvg,
  getAntigravityIconSvg,
  getCodexIconSvg,
  getHubIconSvg
};
