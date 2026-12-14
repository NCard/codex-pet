const { getUiIconSvg } = require('./ui_icons');

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getApprovalStatusMeta(status) {
  switch (status) {
    case 'approved':
      return { badge: '已允許', cls: 'status-approved', notePrefix: '✅ 已允許並套用設定變更' };
    case 'rejected':
      return { badge: '已拒絕', cls: 'status-rejected', notePrefix: '✕ 已拒絕此項設定變更' };
    case 'custom':
      return { badge: '其他指示', cls: 'status-custom', notePrefix: '✎ 已改為補充指示' };
    case 'applying':
      return { badge: '套用中...', cls: 'status-applying', notePrefix: '⏳ 正在套用設定變更...' };
    case 'error':
      return { badge: '套用失敗', cls: 'status-error', notePrefix: '⚠️ 無法套用變更' };
    default:
      return { badge: '等待核准', cls: 'status-pending', notePrefix: '' };
  }
}

function renderApprovalCardHtml(approval) {
  if (!approval || !approval.proposalId) return '';

  const proposalId = escapeHtml(approval.proposalId);
  const status = approval.status || 'pending';
  const meta = getApprovalStatusMeta(status);
  const diffs = Array.isArray(approval.diffs) ? approval.diffs : [];

  const diffsHtml = diffs.length > 0
    ? `<div class="agent-approval-diffs">${diffs.map((d) => `
        <div class="agent-approval-diff-row">
          <span class="agent-approval-diff-label">${escapeHtml(d.label || d.key)}</span>
          <span class="agent-approval-diff-values">
            <span class="agent-approval-val-from">${escapeHtml(d.fromText)}</span>
            <span class="agent-approval-val-arrow">→</span>
            <span class="agent-approval-val-to">${escapeHtml(d.toText)}</span>
          </span>
        </div>
      `).join('')}</div>`
    : '';

  const isPending = status === 'pending';
  const actionsHtml = isPending
    ? `
      <div class="agent-approval-actions">
        <button type="button" class="agent-approval-btn approve" data-approval-action="approve" data-proposal-id="${proposalId}">
          <span class="agent-approval-btn-ico">✓</span> 允許
        </button>
        <button type="button" class="agent-approval-btn reject" data-approval-action="reject" data-proposal-id="${proposalId}">
          <span class="agent-approval-btn-ico">✕</span> 拒絕
        </button>
        <button type="button" class="agent-approval-btn other" data-approval-action="toggle-other" data-proposal-id="${proposalId}">
          <span class="agent-approval-btn-ico">✎</span> 其他
        </button>
      </div>
      <div class="agent-approval-other-box" data-other-box="${proposalId}" style="display: none;">
        <input
          type="text"
          class="agent-approval-other-input"
          data-other-input="${proposalId}"
          placeholder="輸入其他指示或修正內容，按 Enter 送出..."
        />
        <button type="button" class="agent-approval-btn submit-other" data-approval-action="submit-other" data-proposal-id="${proposalId}">送出</button>
      </div>
    `
    : `
      <div class="agent-approval-result-note">
        ${escapeHtml(meta.notePrefix)}${approval.customText ? `：「${escapeHtml(approval.customText)}」` : ''}${approval.errorMessage ? `：${escapeHtml(approval.errorMessage)}` : ''}
      </div>
    `;

  const iconSvg = getUiIconSvg('settings', { size: 14 });
  return `
    <div class="agent-approval-card ${meta.cls}" data-proposal-id="${proposalId}">
      <div class="agent-approval-header">
        <div class="agent-approval-title">
          <span class="agent-approval-icon">${iconSvg}</span>
          <span>代理核准請求・變更設定</span>
        </div>
        <span class="agent-approval-status">${escapeHtml(meta.badge)}</span>
      </div>
      ${diffsHtml}
      ${actionsHtml}
    </div>
  `;
}

module.exports = {
  renderApprovalCardHtml
};
