const { ipcRenderer, clipboard, shell } = require('electron');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { renderMarkdown } = require('../../utils/markdown');
const { bindMarkdownInteractions } = require('../common/markdown_interactions');
const { resolveChatImagePath } = require('../../utils/chat_image_store');
const { hydrateUiIcons, getUiIconSvg } = require('../../utils/ui_icons');
const { renderApprovalCardHtml } = require('../../utils/approval_card');
const { filterSlashSkills } = require('../../utils/slash_skills');
const { createChatInputHistory } = require('../../utils/chat_input_history');
const { createInPageFind } = require('../common/in_page_find');
const { createSmoothStream } = require('../common/smooth_stream');

hydrateUiIcons(document);

const contentEl = document.getElementById('inspector-content');
const lightboxEl = document.getElementById('img-lightbox');
const lightboxImg = document.getElementById('img-lightbox-img');
const lightboxClose = document.getElementById('img-lightbox-close');
const metaTimeEl = document.getElementById('meta-time');
const metaCharsEl = document.getElementById('meta-chars');
const copyAllBtn = document.getElementById('btn-copy-all');
const copyLatestBtn = document.getElementById('btn-copy-latest');
const openHistoryBtn = document.getElementById('btn-open-history');
const newTopicBtn = document.getElementById('btn-new-topic');
const inspectorInput = document.getElementById('inspector-input');
const inspectorStopBtn = document.getElementById('btn-inspector-stop');
const inspectorSlashPopover = document.getElementById('inspector-slash-popover');
const inspectorAiWrap = document.getElementById('inspector-ai-wrap');
const inspectorAiBtn = document.getElementById('inspector-ai-btn');
const inspectorAiIcon = document.getElementById('inspector-ai-icon');
const inspectorAiLabel = document.getElementById('inspector-ai-label');
const inspectorAiPopover = document.getElementById('inspector-ai-popover');
const inspectorWorkdirWrap = document.getElementById('inspector-workdir-wrap');
const inspectorWorkdirBtn = document.getElementById('inspector-workdir-btn');
const inspectorWorkdirPopover = document.getElementById('inspector-workdir-popover');
const bodyEl = document.querySelector('.inspector-body');
const inspectorFind = createInPageFind({
  containerEl: contentEl,
  hostEl: document.body,
  placeholder: '在檢閱板中搜尋... (Enter 下一筆)'
});

let latestModeState = {
  enableHighTierAgent: true,
  hasApiKey: true,
  useHighTierMode: false,
  highTierAgent: 'codex',
  workdir: '',
  workdirLabel: '暫存',
  recentWorkdirs: []
};

const reasoningContainer = document.getElementById('inspector-reasoning');
const reasoningLevelBadge = document.getElementById('reasoning-level-badge');
const reasoningStatusPill = document.getElementById('reasoning-status-pill');
const reasoningMeta = document.getElementById('reasoning-meta');
const reasoningBody = document.getElementById('reasoning-body');

let currentRawText = '';
let currentThreadCopyText = '';
let latestRenderedTurns = [];

const inspectorSmoothStream = createSmoothStream({
  onRender: (shownText) => {
    const liveBody = contentEl ? contentEl.querySelector('#inspector-live-stream-body') : null;
    if (!liveBody) return;
    liveBody.innerHTML = `${renderMarkdown(shownText)}<span class="streaming-cursor"></span>`;
  }
});

function escapeHtml(str) {
  if (typeof str !== 'string') str = String(str || '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildReasoningBodyHtml(trajectory = {}) {
  const status = trajectory.status || 'completed';
  const isRunning = status === 'running';
  const duration = typeof trajectory.durationMs === 'number' ? `${(trajectory.durationMs / 1000).toFixed(1)}s` : '';
  let html = '';

  // 模型思維鏈摘要
  if (trajectory.thoughts && trajectory.thoughts.length > 0) {
    html += `
      <div class="reasoning-thoughts-card">
        <div class="thoughts-header">💭 內在思維鏈摘要 (Model Thoughts)</div>
        <div class="thoughts-content">${escapeHtml(trajectory.thoughts.join('\n\n'))}</div>
      </div>
    `;
  }

  // 各步驟與工具調用日誌
  if (!trajectory.steps || trajectory.steps.length === 0) {
    html += `
      <div class="reasoning-empty">
        ${isRunning ? '⏳ 奇異鳥正在規劃思考中...' : '⚡ 單輪直覺推導完成（無呼叫本地工具）。' + (duration ? '耗時約 ' + duration + '。' : '')}
      </div>
    `;
  } else {
    trajectory.steps.forEach(step => {
      const toolsNames = step.tools ? step.tools.map(t => t.name).join(', ') : '未命名工具';
      html += `
        <div class="reasoning-step-card">
          <div class="step-card-header">
            <span class="step-badge">Step ${step.step}</span>
            <span>呼叫工具：${escapeHtml(toolsNames)}</span>
          </div>
      `;
      if (step.tools && step.tools.length > 0) {
        step.tools.forEach((tool, idx) => {
          const resp = step.responses && step.responses[idx];
          html += `
            <div class="step-tool-item">
              <div class="tool-header">🛠️ <span>Tool Call:</span> <span class="tool-name">${escapeHtml(tool.name)}</span></div>
              <pre class="tool-code-block"><code>${escapeHtml(JSON.stringify(tool.args || {}, null, 2))}</code></pre>
          `;
          if (resp) {
            if (resp.error) {
              html += `
                <div class="tool-header">❌ <span style="color: #ef4444;">Error:</span></div>
                <pre class="tool-code-block error"><code>${escapeHtml(resp.error)}</code></pre>
              `;
            } else {
              html += `
                <div class="tool-header">📋 <span style="color: #10b981;">Output:</span></div>
                <pre class="tool-code-block output"><code>${escapeHtml(resp.result || '成功')}</code></pre>
              `;
            }
          } else if (isRunning) {
            html += `
              <div class="tool-pending">
                <span class="pulse-dot"></span> 正在執行工具中...
              </div>
            `;
          }
          html += `</div>`;
        });
      }
      html += `</div>`;
    });
  }

  return html;
}

function buildTurnReasoningHtml(trajectory, { open = false } = {}) {
  if (!trajectory || typeof trajectory !== 'object') return '';
  const level = (trajectory.thinkingLevel || 'medium').toLowerCase();
  const status = trajectory.status || 'completed';
  const isRunning = status === 'running';
  const isError = status === 'error';
  const stepCount = trajectory.steps ? trajectory.steps.length : 0;
  const duration = typeof trajectory.durationMs === 'number' ? `${(trajectory.durationMs / 1000).toFixed(1)}s` : '';

  const statusPillHtml = isRunning
    ? '<span class="live-status-pill running"><span class="pulse-dot"></span> 執行中</span>'
    : (isError
      ? '<span class="live-status-pill error"><span class="pulse-dot"></span> 失敗</span>'
      : '<span class="live-status-pill completed"><span class="pulse-dot"></span> 完成</span>');

  const metaText = isRunning
    ? `${stepCount} 輪決策 • 即時同步中...`
    : `${stepCount} 輪決策${duration ? ' • ' + duration : ''}`;

  const iconSvg = getUiIconSvg('ai', { size: 13 });
  return `
    <details class="turn-reasoning-details" ${open ? 'open' : ''}>
      <summary class="turn-reasoning-summary">
        <div class="turn-reasoning-left">
          <span class="turn-reasoning-icon">${iconSvg}</span>
          <span class="turn-reasoning-title">思考與推理過程</span>
          <span class="reasoning-badge badge-${escapeHtml(level)}">${escapeHtml(level.toUpperCase())}</span>
          ${statusPillHtml}
        </div>
        <div class="turn-reasoning-right">
          <span class="turn-reasoning-meta">${escapeHtml(metaText)}</span>
          <span class="turn-reasoning-arrow">▼</span>
        </div>
      </summary>
      <div class="turn-reasoning-body">
        ${buildReasoningBodyHtml(trajectory)}
      </div>
    </details>
  `;
}

function renderReasoning(trajectory = {}) {
  if (!reasoningBody) return;
  const level = (trajectory.thinkingLevel || 'medium').toLowerCase();
  
  if (reasoningLevelBadge) {
    reasoningLevelBadge.className = `reasoning-badge badge-${level}`;
    reasoningLevelBadge.innerText = level.toUpperCase();
  }

  const status = trajectory.status || 'completed';
  const isRunning = status === 'running';
  const isError = status === 'error';

  if (reasoningStatusPill) {
    if (isRunning) {
      reasoningStatusPill.className = 'live-status-pill running';
      reasoningStatusPill.innerHTML = '<span class="pulse-dot"></span> 執行中';
    } else if (isError) {
      reasoningStatusPill.className = 'live-status-pill error';
      reasoningStatusPill.innerHTML = '<span class="pulse-dot"></span> 失敗';
    } else {
      reasoningStatusPill.className = 'live-status-pill completed';
      reasoningStatusPill.innerHTML = '<span class="pulse-dot"></span> 完成';
    }
  }

  const stepCount = trajectory.steps ? trajectory.steps.length : 0;
  const duration = typeof trajectory.durationMs === 'number' ? `${(trajectory.durationMs / 1000).toFixed(1)}s` : '';
  
  if (reasoningMeta) {
    if (isRunning) {
      reasoningMeta.innerText = `${stepCount} 輪決策 • 即時同步中...`;
    } else {
      reasoningMeta.innerText = `${stepCount} 輪決策${duration ? ' • ' + duration : ''}`;
    }
  }

  reasoningBody.innerHTML = buildReasoningBodyHtml(trajectory);
}

function formatTurnTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function getTurnBadgeHtml(turn) {
  if (turn.role !== 'kiwi') return '';
  if (turn.category === 'pro') {
    const label = turn.agentName ? `✨ ${turn.agentName} 深度思考` : '✨ 深度思考';
    return `<span class="inspector-turn-badge badge-pro">${escapeHtml(label)}</span>`;
  }
  if (turn.category === 'command') {
    return '<span class="inspector-turn-badge badge-command">⚡ 指令</span>';
  }
  return '<span class="inspector-turn-badge badge-ai">🤖 AI</span>';
}

function renderTurnImagesHtml(images) {
  if (!Array.isArray(images) || images.length === 0) return '';
  const items = images.map((name) => {
    const fullPath = resolveChatImagePath(name);
    if (fullPath && fs.existsSync(fullPath)) {
      const url = pathToFileURL(fullPath).href;
      return `<img class="chat-img-thumb" src="${escapeHtml(url)}" data-full-src="${escapeHtml(url)}" alt="附加截圖" title="點擊放大檢視" />`;
    }
    return '<span class="chat-img-missing">🖼️ 截圖已清理</span>';
  });
  return `<div class="chat-img-gallery">${items.join('')}</div>`;
}

function renderConversationTurns(turns, isRunning, runningTrajectory = null, streamingText = '') {
  const parts = ['<div class="inspector-thread">'];
  turns.forEach((turn, idx) => {
    const isKiwi = turn.role === 'kiwi';
    const avatarHtml = isKiwi
      ? '<div class="inspector-turn-avatar"><img src="../../../assets/images/kiwi.png" alt="Wiki Wiki" /></div>'
      : '<div class="inspector-turn-avatar">👤</div>';
    const sender = isKiwi ? 'Wiki Wiki' : '你';
    const badgeHtml = getTurnBadgeHtml(turn);
    const timeStr = formatTurnTime(turn.timestamp);
    const reasoningHtml = isKiwi && turn.reasoningTrajectory
      ? buildTurnReasoningHtml(turn.reasoningTrajectory, { open: false })
      : '';
    const bodyHtml = isKiwi
      ? renderMarkdown(turn.text || '')
      : escapeHtml(turn.text || '').replace(/\n/g, '<br/>');
    const imagesHtml = renderTurnImagesHtml(turn.images);
    const approvalHtml = isKiwi && turn.pendingApproval
      ? renderApprovalCardHtml(turn.pendingApproval)
      : '';

    const disabledAttr = isRunning ? ' disabled' : '';
    const revertBtnHtml = !isKiwi
      ? `<button type="button" class="turn-action-icon-btn revert" data-turn-action="revert" data-turn-idx="${idx}" title="撤回此則與後續對話（並將提問帶回輸入框）"${disabledAttr}>
          ${getUiIconSvg('undo', { size: 13 })}
        </button>`
      : '';
    const actionsHtml = `
      <div class="inspector-turn-actions">
        <button type="button" class="turn-action-icon-btn copy" data-turn-action="copy" data-turn-idx="${idx}" title="複製此則內容">
          ${getUiIconSvg('copy', { size: 13 })}
        </button>
        ${revertBtnHtml}
      </div>
    `;

    parts.push(`
      <div class="inspector-turn ${isKiwi ? 'kiwi' : 'user'}">
        ${avatarHtml}
        <div class="inspector-turn-col">
          <div class="inspector-turn-bubble">
            <div class="inspector-turn-header">
              <span class="inspector-turn-sender">${sender}</span>
              ${badgeHtml}
              ${timeStr ? `<span class="inspector-turn-time">${escapeHtml(timeStr)}</span>` : ''}
            </div>
            ${reasoningHtml}
            <div class="inspector-turn-body">${bodyHtml}${imagesHtml}${approvalHtml}</div>
          </div>
          ${actionsHtml}
        </div>
      </div>
    `);
  });

  if (isRunning) {
    const liveReasoningHtml = runningTrajectory
      ? buildTurnReasoningHtml(runningTrajectory, { open: true })
      : '';
    const liveBodyHtml = streamingText
      ? `<div id="inspector-live-stream-body" class="inspector-turn-body">${renderMarkdown(streamingText)}<span class="streaming-cursor"></span></div>`
      : '<div id="inspector-live-stream-body" class="live-streaming-placeholder" style="padding: 4px 0;"><span class="pulse-dot"></span> 正在思考與整理回覆，完成後將即時顯示於此...</div>';
    parts.push(`
      <div class="inspector-turn kiwi">
        <div class="inspector-turn-avatar"><img src="../../../assets/images/kiwi_thinking.png" alt="Thinking" /></div>
        <div class="inspector-turn-bubble">
          <div class="inspector-turn-header">
            <span class="inspector-turn-sender">Wiki Wiki</span>
            <span class="inspector-turn-badge badge-ai">${streamingText ? '回覆中' : '思考中'}</span>
          </div>
          ${liveReasoningHtml}
          ${liveBodyHtml}
        </div>
      </div>
    `);
  }

  parts.push('</div>');
  return parts.join('');
}

function updateInspector(data = {}) {
  currentRawText = data.content || '';
  const turns = Array.isArray(data.conversationTurns) ? data.conversationTurns : [];
  const prevRenderedCount = latestRenderedTurns.length;
  latestRenderedTurns = turns.slice();
  const trajectory = data.reasoningTrajectory;
  const isRunning = Boolean(trajectory && trajectory.status === 'running');

  if (inspectorStopBtn) {
    inspectorStopBtn.style.display = isRunning ? 'inline-flex' : 'none';
  }
  if (typeof data.prefillInput === 'string' && inspectorInput) {
    inspectorInput.value = data.prefillInput;
    autoResizeInspectorInput();
    inspectorInput.focus();
  }

  if (turns.length > 0) {
    currentThreadCopyText = turns
      .map((t) => `${t.role === 'kiwi' ? 'Wiki Wiki' : '你'}：${t.text || ''}`)
      .join('\n\n');
    const lastKiwi = [...turns].reverse().find((t) => t.role === 'kiwi');
    if (lastKiwi && !currentRawText) {
      currentRawText = lastKiwi.text || '';
    }
  } else {
    currentThreadCopyText = currentRawText;
  }

  const streamingText = isRunning && typeof data.streamingText === 'string' ? data.streamingText : '';

  if (contentEl) {
    if (turns.length > 0) {
      const existingLiveEl = isRunning ? contentEl.querySelector('#inspector-live-stream-body') : null;
      if (isRunning && streamingText && existingLiveEl && prevRenderedCount === turns.length) {
        const badgeEl = contentEl.querySelector('.inspector-turn.kiwi:last-child .inspector-turn-badge');
        if (badgeEl) badgeEl.textContent = '回覆中';
        existingLiveEl.className = 'inspector-turn-body';
        inspectorSmoothStream.push(streamingText);
      } else {
        const prevBodyScrollTop = bodyEl ? bodyEl.scrollTop : 0;
        const lastTurnObj = turns[turns.length - 1];
        const isNewUserTurn = turns.length > prevRenderedCount && lastTurnObj && lastTurnObj.role === 'user';
        inspectorSmoothStream.cancel();
        const initialShown = isRunning && streamingText ? streamingText.slice(0, Math.min(4, streamingText.length)) : '';
        contentEl.innerHTML = renderConversationTurns(turns, isRunning, isRunning ? trajectory : null, initialShown);
        if (isRunning && streamingText) {
          inspectorSmoothStream.push(streamingText);
        }
        // 只在使用者剛送出新提問時捲入新輪次；AI 回覆完成寫入定稿時精準鎖定原本滾輪位置，完全不跳動
        if (bodyEl) {
          if (isNewUserTurn) {
            const lastTurnEl = contentEl.querySelector('.inspector-turn:last-child');
            if (lastTurnEl && typeof lastTurnEl.scrollIntoView === 'function') {
              lastTurnEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } else {
              bodyEl.scrollTop = bodyEl.scrollHeight;
            }
          } else if (prevRenderedCount > 0) {
            bodyEl.scrollTop = prevBodyScrollTop;
          }
        }
      }
    } else if (currentRawText) {
      inspectorSmoothStream.cancel();
      contentEl.innerHTML = renderMarkdown(currentRawText);
    } else if (isRunning) {
      inspectorSmoothStream.cancel();
      contentEl.innerHTML = '<div class="live-streaming-placeholder"><span class="pulse-dot"></span> 奇異鳥正在思考與執行工具中，結果將即時呈現在此...</div>';
    } else {
      inspectorSmoothStream.cancel();
      contentEl.innerHTML = '<div style="color: #94a3b8; font-style: italic; text-align: center; padding: 36px 16px;">目前沒有進行中的對話，可直接輸入開啟新話題，或點擊上方「歷史」接續先前的對話</div>';
    }
    if (!isRunning) inspectorFind.refresh();
  }

  if (metaCharsEl) {
    if (turns.length > 0) {
      metaCharsEl.innerText = `本次上下文共 ${turns.length} 則對話 • ${currentThreadCopyText.length} 字元`;
    } else {
      metaCharsEl.innerText = `${currentRawText.length} 字元`;
    }
  }

  if (metaTimeEl) {
    if (isRunning) {
      metaTimeEl.innerText = '即時同步中';
    } else {
      const timeStr = data.timestamp ? new Date(data.timestamp).toLocaleTimeString() : new Date().toLocaleTimeString();
      metaTimeEl.innerText = timeStr;
    }
  }

  // 有對話列表時，每則 AI 氣泡已各自內嵌專屬「思考與推理過程」，隱藏頂部全域面板避免位置錯亂
  if (reasoningContainer) {
    if (turns.length === 0 && trajectory) {
      renderReasoning(trajectory);
      reasoningContainer.style.display = 'block';
    } else {
      reasoningContainer.style.display = 'none';
    }
  }
  if (data && data.chatModeState) {
    syncInspectorModeUI(data.chatModeState);
  }

  // 若切換到新的對話上下文，將既有使用者發言帶入檢閱板輸入歷史，方便直接按 ↑ 回溯
  const incomingSessionId = String((data && data.sessionId) || '');
  if (Array.isArray(turns) && turns.length > 0 && incomingSessionId !== seededHistorySessionId) {
    seededHistorySessionId = incomingSessionId;
    inspectorInputHistory.clearContext();
    turns.forEach((t) => {
      if (t && t.role === 'user' && t.text) {
        inspectorInputHistory.recordSent(String(t.text));
      }
    });
  }
}

function closeInspectorAiPopover() {
  if (inspectorAiPopover) inspectorAiPopover.style.display = 'none';
}

function closeInspectorWorkdirPopover() {
  if (inspectorWorkdirPopover) inspectorWorkdirPopover.style.display = 'none';
}

function getShortWorkdirName(dirPath) {
  const clean = String(dirPath || '').trim().replace(/[\\/]+$/, '');
  if (!clean) return '暫存';
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function renderInspectorWorkdirPopover() {
  if (!inspectorWorkdirPopover) return;
  const currentDir = String(latestModeState.workdir || '').trim();
  const recentRaw = Array.isArray(latestModeState.recentWorkdirs) ? latestModeState.recentWorkdirs : [];
  const recentList = [...new Set([currentDir, ...recentRaw].filter(Boolean))].slice(0, 5);

  inspectorWorkdirPopover.innerHTML = '';
  const titleEl = document.createElement('div');
  titleEl.className = 'inspector-ai-popover-title';
  titleEl.innerHTML = `${getUiIconSvg('folder', { size: 13 })}<span>深度思考工作目錄</span>`;
  inspectorWorkdirPopover.appendChild(titleEl);

  recentList.forEach((dir) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `inspector-ai-popover-item${dir === currentDir ? ' active' : ''}`;
    item.title = dir;
    item.innerHTML = `<span class="inspector-ai-item-left">${getUiIconSvg('folder', { size: 12 })}<span>${escapeHtml(getShortWorkdirName(dir))}</span></span><span>${dir === currentDir ? '✓' : ''}</span>`;
    item.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ipcRenderer.send('inspector-set-mode', { workdir: dir });
      closeInspectorWorkdirPopover();
      if (inspectorInput) inspectorInput.focus();
    });
    inspectorWorkdirPopover.appendChild(item);
  });

  if (recentList.length > 0) {
    const div = document.createElement('div');
    div.className = 'inspector-ai-popover-divider';
    inspectorWorkdirPopover.appendChild(div);
  }

  const browseBtn = document.createElement('button');
  browseBtn.type = 'button';
  browseBtn.className = 'inspector-ai-popover-item';
  browseBtn.innerHTML = `<span class="inspector-ai-item-left">${getUiIconSvg('folder', { size: 12 })}<span>瀏覽其他資料夾...</span></span>`;
  browseBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeInspectorWorkdirPopover();
    const picked = await ipcRenderer.invoke('cli-agent-pick-workdir');
    if (picked) {
      ipcRenderer.send('inspector-set-mode', { workdir: picked });
    }
    if (inspectorInput) inspectorInput.focus();
  });
  inspectorWorkdirPopover.appendChild(browseBtn);

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = `inspector-ai-popover-item${!currentDir ? ' active' : ''}`;
  clearBtn.innerHTML = `<span class="inspector-ai-item-left">${getUiIconSvg('clear', { size: 12 })}<span>不指定（安全暫存）</span></span><span>${!currentDir ? '✓' : ''}</span>`;
  clearBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    ipcRenderer.send('inspector-set-mode', { workdir: '' });
    closeInspectorWorkdirPopover();
    if (inspectorInput) inspectorInput.focus();
  });
  inspectorWorkdirPopover.appendChild(clearBtn);
}

function renderInspectorAiPopover() {
  if (!inspectorAiPopover) return;
  const st = latestModeState || {};
  const proEnabled = st.enableHighTierAgent !== false;
  const hasApiKey = st.hasApiKey !== false;
  const isPro = Boolean(st.useHighTierMode && proEnabled);
  const activeAgent = st.highTierAgent === 'antigravity' ? 'antigravity' : 'codex';

  inspectorAiPopover.innerHTML = '';
  const titleEl = document.createElement('div');
  titleEl.className = 'inspector-ai-popover-title';
  titleEl.innerHTML = `${getUiIconSvg('ai', { size: 13 })}<span>選擇對話 AI</span>`;
  inspectorAiPopover.appendChild(titleEl);

  const items = [
    {
      key: 'normal',
      icon: 'chat',
      label: hasApiKey ? '一般模式（預設 AI）' : '一般模式（未設金鑰）',
      active: !isPro,
      disabled: !hasApiKey,
      onSelect: () => ipcRenderer.send('inspector-set-mode', { useHighTierMode: false })
    },
    { divider: true },
    {
      key: 'codex',
      icon: 'codex',
      label: '深度思考 · Codex',
      active: isPro && activeAgent === 'codex',
      disabled: !proEnabled,
      onSelect: () => ipcRenderer.send('inspector-set-mode', { useHighTierMode: true, highTierAgent: 'codex' })
    },
    {
      key: 'antigravity',
      icon: 'antigravity',
      label: '深度思考 · Antigravity',
      active: isPro && activeAgent === 'antigravity',
      disabled: !proEnabled,
      onSelect: () => ipcRenderer.send('inspector-set-mode', { useHighTierMode: true, highTierAgent: 'antigravity' })
    }
  ];

  items.forEach((item) => {
    if (item.divider) {
      const div = document.createElement('div');
      div.className = 'inspector-ai-popover-divider';
      inspectorAiPopover.appendChild(div);
      return;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `inspector-ai-popover-item${item.active ? ' active' : ''}`;
    btn.disabled = Boolean(item.disabled);
    btn.innerHTML = `<span class="inspector-ai-item-left">${getUiIconSvg(item.icon, { size: 13 })}<span>${escapeHtml(item.label)}</span></span><span>${item.active ? '✓' : ''}</span>`;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (item.disabled) return;
      item.onSelect();
      closeInspectorAiPopover();
      if (inspectorInput) inspectorInput.focus();
    });
    inspectorAiPopover.appendChild(btn);
  });
}

function syncInspectorModeUI(modeState = {}) {
  if (!modeState || typeof modeState !== 'object') return;
  latestModeState = { ...latestModeState, ...modeState };
  const proEnabled = latestModeState.enableHighTierAgent !== false;
  const isPro = Boolean(latestModeState.useHighTierMode && proEnabled);
  const ag = latestModeState.highTierAgent === 'antigravity' ? 'antigravity' : 'codex';
  const agLabel = ag === 'antigravity' ? 'Antigravity' : 'Codex';

  if (inspectorAiBtn) {
    inspectorAiBtn.classList.toggle('is-pro', isPro);
    inspectorAiBtn.title = isPro
      ? `目前：深度思考 · ${agLabel}（點擊即時切換對話 AI）`
      : '目前：一般模式（點擊即時切換對話 AI）';
  }
  if (inspectorAiIcon) {
    inspectorAiIcon.innerHTML = getUiIconSvg(isPro ? ag : 'chat', { size: 13 });
  }
  if (inspectorAiLabel) {
    inspectorAiLabel.textContent = '';
    inspectorAiLabel.style.display = 'none';
  }
  if (inspectorAiPopover && inspectorAiPopover.style.display !== 'none') {
    renderInspectorAiPopover();
  }

  if (inspectorWorkdirWrap && inspectorWorkdirBtn) {
    inspectorWorkdirWrap.style.display = isPro ? 'inline-flex' : 'none';
    if (isPro) {
      inspectorWorkdirBtn.innerHTML = getUiIconSvg('folder', { size: 13 });
      inspectorWorkdirBtn.classList.toggle('has-custom-dir', Boolean(latestModeState.workdir));
      inspectorWorkdirBtn.title = latestModeState.workdir
        ? `目前工作目錄：${latestModeState.workdir}（點擊快速切換）`
        : '目前使用安全暫存目錄（點擊快速指定專案資料夾）';
      if (inspectorWorkdirPopover && inspectorWorkdirPopover.style.display !== 'none') {
        renderInspectorWorkdirPopover();
      }
    } else {
      closeInspectorWorkdirPopover();
    }
  }
}

// 監聽 IPC 傳入之回覆資料
ipcRenderer.on('set-inspector-data', (event, data) => {
  updateInspector(data);
});

// 複製整段對話
if (copyAllBtn) {
  copyAllBtn.addEventListener('click', () => {
    const payload = currentThreadCopyText || currentRawText;
    if (!payload) return;
    clipboard.writeText(payload);
    const originText = copyAllBtn.innerHTML;
    copyAllBtn.innerHTML = '✅ 已複製！';
    copyAllBtn.style.background = '#16a34a';
    copyAllBtn.style.borderColor = '#16a34a';
    setTimeout(() => {
      copyAllBtn.innerHTML = originText;
      copyAllBtn.style.background = '#0284c7';
      copyAllBtn.style.borderColor = '#0284c7';
    }, 1500);
  });
}

// 複製最新一則回覆
if (copyLatestBtn) {
  copyLatestBtn.addEventListener('click', () => {
    if (!currentRawText) return;
    clipboard.writeText(currentRawText);
    const originText = copyLatestBtn.innerHTML;
    copyLatestBtn.innerHTML = '✅ 已複製！';
    setTimeout(() => {
      copyLatestBtn.innerHTML = originText;
    }, 1500);
  });
}

function openLightbox(src) {
  if (!lightboxEl || !lightboxImg || !src) return;
  lightboxImg.src = src;
  lightboxEl.style.display = 'flex';
}

function closeLightbox() {
  if (!lightboxEl) return;
  lightboxEl.style.display = 'none';
  if (lightboxImg) lightboxImg.src = '';
}

if (lightboxEl) {
  lightboxEl.addEventListener('click', (e) => {
    if (e.target === lightboxEl || e.target === lightboxClose) {
      closeLightbox();
    }
  });
}

// Ctrl+F 搜尋目前檢閱內容；ESC 依序關閉搜尋列、放大圖，再關閉視窗
window.addEventListener('keydown', (e) => {
  const isMod = Boolean(e.ctrlKey || e.metaKey);
  if (isMod && !e.shiftKey && !e.altKey && String(e.key || '').toLowerCase() === 'f') {
    e.preventDefault();
    inspectorFind.open();
    return;
  }
  if (e.key === 'Escape') {
    if (inspectorFind.isOpen()) {
      inspectorFind.close();
      return;
    }
    if (lightboxEl && lightboxEl.style.display !== 'none') {
      closeLightbox();
      return;
    }
    window.close();
  }
});

// 代碼區塊內部複製按鈕、截圖縮圖點擊放大、以及代理核准卡片互動委派
if (contentEl) {
  function submitApprovalOther(proposalId) {
    const input = contentEl.querySelector(`.agent-approval-other-input[data-other-input="${proposalId}"]`);
    if (!input) return;
    const customText = input.value.trim();
    if (!customText) {
      input.focus();
      return;
    }
    ipcRenderer.send('agent-approval-action', {
      proposalId,
      action: 'other',
      customText
    });
  }

  contentEl.addEventListener('click', (e) => {
    const turnActionBtn = e.target.closest('[data-turn-action]');
    if (turnActionBtn) {
      const action = turnActionBtn.getAttribute('data-turn-action');
      const idx = parseInt(turnActionBtn.getAttribute('data-turn-idx'), 10);
      if (action === 'copy' && Number.isFinite(idx) && latestRenderedTurns[idx]) {
        const rawText = String(latestRenderedTurns[idx].text || '');
        clipboard.writeText(rawText);
        const origHtml = turnActionBtn.innerHTML;
        turnActionBtn.innerHTML = getUiIconSvg('check', { size: 13 });
        setTimeout(() => { turnActionBtn.innerHTML = origHtml; }, 1200);
        return;
      }
      if (action === 'revert' && Number.isFinite(idx) && !turnActionBtn.disabled) {
        ipcRenderer.send('inspector-revert-turn', { turnIndex: idx });
        return;
      }
    }

    const approvalBtn = e.target.closest('[data-approval-action]');
    if (approvalBtn) {
      const action = approvalBtn.getAttribute('data-approval-action');
      const proposalId = approvalBtn.getAttribute('data-proposal-id');
      if (!proposalId) return;
      if (action === 'toggle-other') {
        const box = contentEl.querySelector(`.agent-approval-other-box[data-other-box="${proposalId}"]`);
        if (box) {
          const isHidden = box.style.display === 'none';
          box.style.display = isHidden ? 'flex' : 'none';
          if (isHidden) {
            const input = box.querySelector('.agent-approval-other-input');
            if (input) input.focus();
          }
        }
        return;
      }
      if (action === 'submit-other') {
        submitApprovalOther(proposalId);
        return;
      }
      if (action === 'approve' || action === 'reject') {
        ipcRenderer.send('agent-approval-action', { proposalId, action });
      }
      return;
    }

    const thumb = e.target.closest('.chat-img-thumb');
    if (thumb) {
      openLightbox(thumb.getAttribute('data-full-src') || thumb.src);
      return;
    }
  });

  // 統一綁定程式碼區塊 📋 複製按鈕與 Markdown 安全外部連結
  bindMarkdownInteractions(contentEl, { clipboard, shell });

  contentEl.addEventListener('keydown', (e) => {
    const input = e.target.closest('.agent-approval-other-input');
    if (!input || e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const proposalId = input.getAttribute('data-other-input');
      if (proposalId) submitApprovalOther(proposalId);
    }
  });
}


if (openHistoryBtn) {
  openHistoryBtn.addEventListener('click', () => {
    ipcRenderer.send('open-history');
  });
}

if (inspectorStopBtn) {
  inspectorStopBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    ipcRenderer.send('inspector-cancel-generation');
  });
}

if (newTopicBtn) {
  newTopicBtn.addEventListener('click', () => {
    ipcRenderer.send('inspector-new-topic');
    inspectorInputHistory.clearContext();
    seededHistorySessionId = '';
    clearInspectorPendingImages();
    closeInspectorSlashMenu();
    currentRawText = '';
    currentThreadCopyText = '';
    if (contentEl) {
      contentEl.innerHTML = '<div style="padding: 28px 16px; text-align: center; color: #64748b;">目前沒有進行中的對話，可直接輸入開啟新話題，或點擊上方「歷史」接續先前的對話</div>';
    }
    if (reasoningContainer) reasoningContainer.style.display = 'none';
    if (metaCharsEl) metaCharsEl.textContent = '0 字元';
    if (inspectorInput) inspectorInput.focus();
  });
}

const inspectorFloatingCard = document.getElementById('inspector-floating-card');
const inspectorAttachmentsBar = document.getElementById('inspector-attachments-bar');
let inspectorPendingImages = [];
let inspectorAttachNoticeTimer = null;

function clearInspectorPendingImages() {
  inspectorPendingImages = [];
  renderInspectorPendingImages();
}

function showInspectorAttachNotice(msg) {
  if (!inspectorAttachmentsBar) return;
  if (inspectorAttachNoticeTimer) clearTimeout(inspectorAttachNoticeTimer);
  inspectorAttachmentsBar.style.display = 'flex';
  inspectorAttachmentsBar.innerHTML = `<span class="inspector-attachment-notice">${escapeHtml(msg)}</span>`;
  inspectorAttachNoticeTimer = setTimeout(() => {
    inspectorAttachNoticeTimer = null;
    renderInspectorPendingImages();
  }, 4200);
}

function renderInspectorPendingImages() {
  if (!inspectorAttachmentsBar) return;
  if (inspectorPendingImages.length === 0) {
    inspectorAttachmentsBar.style.display = 'none';
    inspectorAttachmentsBar.innerHTML = '';
    return;
  }
  inspectorAttachmentsBar.style.display = 'flex';
  inspectorAttachmentsBar.innerHTML = '';
  inspectorPendingImages.forEach((dataUrl, idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'inspector-attachment-thumb';
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = `截圖 ${idx + 1}`;
    img.title = '點擊放大預覽';
    img.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (lightboxEl && lightboxImg) {
        lightboxImg.src = dataUrl;
        lightboxEl.style.display = 'flex';
      }
    });
    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'inspector-attachment-remove';
    rmBtn.textContent = '✕';
    rmBtn.title = '移除這張截圖';
    rmBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      inspectorPendingImages.splice(idx, 1);
      renderInspectorPendingImages();
      if (inspectorInput) inspectorInput.focus();
    });
    wrap.appendChild(img);
    wrap.appendChild(rmBtn);
    inspectorAttachmentsBar.appendChild(wrap);
  });
  const label = document.createElement('span');
  label.className = 'inspector-attachment-label';
  label.innerHTML = `${getUiIconSvg('image', { size: 13 })}<span>已附 ${inspectorPendingImages.length} 張截圖</span>`;
  inspectorAttachmentsBar.appendChild(label);
}

function addInspectorPendingImageDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return;
  if (inspectorPendingImages.length >= 3) {
    inspectorPendingImages.shift();
  }
  inspectorPendingImages.push(dataUrl);
  renderInspectorPendingImages();
}

function handleInspectorImageFiles(files) {
  let handled = false;
  Array.from(files || []).forEach((file) => {
    if (file && file.type && file.type.startsWith('image/')) {
      handled = true;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          addInspectorPendingImageDataUrl(reader.result);
        }
      };
      reader.readAsDataURL(file);
    }
  });
  return handled;
}

const inspectorInputHistory = createChatInputHistory();
let inspectorSlashItems = [];
let inspectorSlashActiveIdx = -1;
let seededHistorySessionId = '';

function isInspectorSlashOpen() {
  return Boolean(inspectorSlashPopover && inspectorSlashItems.length > 0 && inspectorSlashPopover.style.display !== 'none');
}

function closeInspectorSlashMenu() {
  inspectorSlashItems = [];
  inspectorSlashActiveIdx = -1;
  if (inspectorSlashPopover) {
    inspectorSlashPopover.style.display = 'none';
    inspectorSlashPopover.innerHTML = '';
  }
}

function renderInspectorSlashMenu() {
  if (!inspectorSlashPopover) return;
  if (inspectorSlashItems.length === 0) {
    closeInspectorSlashMenu();
    return;
  }
  inspectorSlashPopover.innerHTML = '';
  const header = document.createElement('div');
  header.className = 'inspector-slash-header';
  header.textContent = '技能選單（↓ 選擇 • Tab / Enter 帶入 • Esc 關閉）';
  inspectorSlashPopover.appendChild(header);

  inspectorSlashItems.forEach((skill, idx) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `inspector-slash-item${idx === inspectorSlashActiveIdx ? ' active' : ''}`;
    const iconSvg = getUiIconSvg(skill.iconName || 'ai', { size: 13 });
    item.innerHTML = `<span class="inspector-slash-icon">${iconSvg}</span><span class="inspector-slash-cmd">${escapeHtml(skill.cmd)}</span><span class="inspector-slash-desc">${escapeHtml(skill.desc)}</span>`;
    item.addEventListener('mousedown', (e) => {
      e.preventDefault();
      selectInspectorSlashSkill(skill);
    });
    inspectorSlashPopover.appendChild(item);
  });
  inspectorSlashPopover.style.display = 'flex';
  const activeEl = inspectorSlashPopover.querySelector('.inspector-slash-item.active');
  if (activeEl && typeof activeEl.scrollIntoView === 'function') {
    activeEl.scrollIntoView({ block: 'nearest' });
  }
}

function updateInspectorSlashMenu() {
  if (!inspectorInput || !inspectorSlashPopover) return;
  const matches = filterSlashSkills(inspectorInput.value);
  if (matches.length === 0) {
    closeInspectorSlashMenu();
    return;
  }
  inspectorSlashItems = matches;
  if (inspectorSlashActiveIdx >= inspectorSlashItems.length) {
    inspectorSlashActiveIdx = inspectorSlashItems.length - 1;
  }
  renderInspectorSlashMenu();
}

function selectInspectorSlashSkill(skill) {
  if (!skill || !inspectorInput) return;
  inspectorInput.value = skill.insertText || `${skill.cmd} `;
  const pos = inspectorInput.value.length;
  if (typeof inspectorInput.setSelectionRange === 'function') {
    inspectorInput.setSelectionRange(pos, pos);
  }
  inspectorInputHistory.pushEdit(inspectorInput.value, pos, pos);
  closeInspectorSlashMenu();
  autoResizeInspectorInput();
  inspectorInput.focus();
}

function applyInspectorInputSnapshot(snap, { suppressSlashMenu = false } = {}) {
  if (!snap || !inspectorInput) return;
  inspectorInput.value = snap.value;
  if (typeof inspectorInput.setSelectionRange === 'function') {
    const start = Math.min(snap.selectionStart ?? snap.value.length, snap.value.length);
    const end = Math.min(snap.selectionEnd ?? start, snap.value.length);
    inspectorInput.setSelectionRange(start, end);
  }
  autoResizeInspectorInput();
  if (suppressSlashMenu) {
    closeInspectorSlashMenu();
  } else {
    updateInspectorSlashMenu();
  }
}

const INSPECTOR_INPUT_MIN_HEIGHT = 28;
const INSPECTOR_INPUT_MAX_HEIGHT = 180;

function autoResizeInspectorInput() {
  if (!inspectorInput) return;
  inspectorInput.style.height = 'auto';
  const scrollH = inspectorInput.scrollHeight;
  const nextH = Math.min(INSPECTOR_INPUT_MAX_HEIGHT, Math.max(INSPECTOR_INPUT_MIN_HEIGHT, scrollH));
  inspectorInput.style.height = `${nextH}px`;
  inspectorInput.style.overflowY = scrollH > INSPECTOR_INPUT_MAX_HEIGHT ? 'auto' : 'hidden';
}

autoResizeInspectorInput();

function submitInspectorMessage() {
  if (!inspectorInput) return;
  const text = inspectorInput.value.trim();
  const images = inspectorPendingImages.slice();
  if (!text && images.length === 0) return;
  const finalText = text || '請幫我看看這張截圖並說明重點！';
  if (text) inspectorInputHistory.recordSent(text);
  closeInspectorSlashMenu();
  inspectorInput.value = '';
  clearInspectorPendingImages();
  autoResizeInspectorInput();
  ipcRenderer.send('inspector-send-message', { text: finalText, images });
}

if (inspectorInput) {
  inspectorInput.addEventListener('paste', (e) => {
    let handledImage = false;
    const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          handledImage = true;
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              addInspectorPendingImageDataUrl(reader.result);
            }
          };
          reader.readAsDataURL(file);
        }
      }
    }
    if (!handledImage) {
      try {
        const { clipboard } = require('electron');
        if (clipboard && typeof clipboard.readImage === 'function') {
          const nativeImg = clipboard.readImage();
          if (nativeImg && !nativeImg.isEmpty()) {
            const hasText = Boolean((e.clipboardData && e.clipboardData.getData('text')) || '');
            if (!hasText) {
              handledImage = true;
              addInspectorPendingImageDataUrl(nativeImg.toDataURL());
            }
          }
        }
      } catch (_) {}
    }
    if (handledImage) {
      e.preventDefault();
    }
  });

  if (inspectorFloatingCard) {
    inspectorFloatingCard.addEventListener('dragover', (e) => {
      const types = e.dataTransfer && e.dataTransfer.types ? Array.from(e.dataTransfer.types) : [];
      if (types.includes('Files')) {
        e.preventDefault();
        inspectorFloatingCard.classList.add('is-dragover');
      }
    });
    inspectorFloatingCard.addEventListener('dragleave', () => {
      inspectorFloatingCard.classList.remove('is-dragover');
    });
    inspectorFloatingCard.addEventListener('drop', (e) => {
      inspectorFloatingCard.classList.remove('is-dragover');
      const files = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files : [];
      if (handleInspectorImageFiles(files)) {
        e.preventDefault();
        if (inspectorInput) inspectorInput.focus();
      }
    });
  }

  inspectorInput.addEventListener('input', () => {
    inspectorInputHistory.pushEdit(inspectorInput.value, inspectorInput.selectionStart, inspectorInput.selectionEnd);
    autoResizeInspectorInput();
    updateInspectorSlashMenu();
  });
  inspectorInput.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const isMod = Boolean(e.ctrlKey || e.metaKey);
    const keyLower = String(e.key || '').toLowerCase();

    if (isInspectorSlashOpen() && !isMod && !e.altKey) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        inspectorSlashActiveIdx = inspectorSlashActiveIdx < 0 ? 0 : (inspectorSlashActiveIdx + 1) % inspectorSlashItems.length;
        renderInspectorSlashMenu();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        inspectorSlashActiveIdx = inspectorSlashActiveIdx <= 0 ? inspectorSlashItems.length - 1 : inspectorSlashActiveIdx - 1;
        renderInspectorSlashMenu();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeInspectorSlashMenu();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        selectInspectorSlashSkill(inspectorSlashItems[Math.max(0, inspectorSlashActiveIdx)]);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && inspectorSlashActiveIdx >= 0) {
        e.preventDefault();
        selectInspectorSlashSkill(inspectorSlashItems[inspectorSlashActiveIdx]);
        return;
      }
    }

    // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y 復原與重做
    if (isMod && !e.altKey && keyLower === 'z') {
      e.preventDefault();
      const snap = e.shiftKey ? inspectorInputHistory.redo() : inspectorInputHistory.undo();
      applyInspectorInputSnapshot(snap);
      return;
    }
    if (isMod && !e.altKey && !e.shiftKey && keyLower === 'y') {
      e.preventDefault();
      applyInspectorInputSnapshot(inspectorInputHistory.redo());
      return;
    }

    // ↑/↓ 歷史瀏覽（跳出 / 開頭時不自動綁入技能選單）
    if (e.key === 'ArrowUp' && !isMod && !e.altKey && !e.shiftKey) {
      const caret = typeof inspectorInput.selectionStart === 'number' ? inspectorInput.selectionStart : 0;
      if (!inspectorInput.value.slice(0, caret).includes('\n')) {
        const snap = inspectorInputHistory.navigateUp(inspectorInput.value);
        if (snap) {
          e.preventDefault();
          applyInspectorInputSnapshot(snap, { suppressSlashMenu: true });
        }
        return;
      }
    }
    if (e.key === 'ArrowDown' && !isMod && !e.altKey && !e.shiftKey && inspectorInputHistory.isBrowsing()) {
      const caretEnd = typeof inspectorInput.selectionEnd === 'number' ? inspectorInput.selectionEnd : inspectorInput.value.length;
      if (!inspectorInput.value.slice(caretEnd).includes('\n')) {
        const snap = inspectorInputHistory.navigateDown();
        if (snap) {
          e.preventDefault();
          applyInspectorInputSnapshot(snap, { suppressSlashMenu: true });
        }
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitInspectorMessage();
    }
  });
}

if (inspectorAiBtn && inspectorAiPopover) {
  inspectorAiBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeInspectorWorkdirPopover();
    const isOpen = inspectorAiPopover.style.display !== 'none';
    if (isOpen) {
      closeInspectorAiPopover();
    } else {
      renderInspectorAiPopover();
      inspectorAiPopover.style.display = 'flex';
    }
  });
  window.addEventListener('click', (e) => {
    if (inspectorAiPopover.style.display !== 'none' && inspectorAiWrap && !inspectorAiWrap.contains(e.target)) {
      closeInspectorAiPopover();
    }
    if (inspectorWorkdirPopover && inspectorWorkdirPopover.style.display !== 'none' && inspectorWorkdirWrap && !inspectorWorkdirWrap.contains(e.target)) {
      closeInspectorWorkdirPopover();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeInspectorAiPopover();
      closeInspectorWorkdirPopover();
    }
  });
}

if (inspectorWorkdirBtn && inspectorWorkdirPopover) {
  inspectorWorkdirBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeInspectorAiPopover();
    const isOpen = inspectorWorkdirPopover.style.display !== 'none';
    if (isOpen) {
      closeInspectorWorkdirPopover();
    } else {
      renderInspectorWorkdirPopover();
      inspectorWorkdirPopover.style.display = 'flex';
    }
  });
}
