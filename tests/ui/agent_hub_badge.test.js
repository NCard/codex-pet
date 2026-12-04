/**
 * @jest-environment jsdom
 */

const agentHubBadge = require('../../src/views/main/modules/agent_hub_badge');

describe('AgentHub Desktop Badge & Priority Alert UI Tests', () => {
  let badgeEl;
  let badgeIconEl;
  let badgeTextEl;
  let drawerEl;
  let drawerListEl;
  let drawerBoardBtn;
  let drawerCloseBtn;
  let kiwi;
  let currentAction;
  let showTempBubble;
  let onOpenBoard;
  let onResolveApproval;
  let ctrl;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="agent-hub-drawer" style="display: none;">
        <button id="agent-hub-drawer-board"></button>
        <button id="agent-hub-drawer-close"></button>
        <div id="agent-hub-drawer-list"></div>
      </div>
      <div id="agent-hub-badge" class="agent-hub-badge" style="display: none;">
        <span id="agent-hub-badge-icon"></span>
        <span id="agent-hub-badge-text"></span>
      </div>
      <div id="kiwi"></div>
    `;
    badgeEl = document.getElementById('agent-hub-badge');
    badgeIconEl = document.getElementById('agent-hub-badge-icon');
    badgeTextEl = document.getElementById('agent-hub-badge-text');
    drawerEl = document.getElementById('agent-hub-drawer');
    drawerListEl = document.getElementById('agent-hub-drawer-list');
    drawerBoardBtn = document.getElementById('agent-hub-drawer-board');
    drawerCloseBtn = document.getElementById('agent-hub-drawer-close');
    kiwi = document.getElementById('kiwi');
    currentAction = 'idle';
    showTempBubble = jest.fn();
    onOpenBoard = jest.fn();
    onResolveApproval = jest.fn();

    ctrl = agentHubBadge.init({
      badgeEl,
      badgeIconEl,
      badgeTextEl,
      drawerEl,
      drawerListEl,
      drawerBoardBtn,
      drawerCloseBtn,
      kiwi,
      getCurrentAction: () => currentAction,
      getPetState: () => ({ settings: { enableAlarmSound: false } }),
      showTempBubble,
      onOpenBoard,
      onResolveApproval
    });
  });

  test('hides when empty, renders every conversation in drawer, and handles inline approve/deny clicks', () => {
    ctrl.handleStateUpdate({ counts: { total: 0, waiting: 0, running: 0, error: 0 }, tasks: [] });
    expect(badgeEl.style.display).toBe('none');
    expect(drawerEl.style.display).toBe('none');

    // Two agents running
    ctrl.handleStateUpdate({
      counts: { total: 2, waiting: 0, running: 2, error: 0 },
      tasks: [
        { agent: 'antigravity', agentLabel: 'Antigravity', agentIcon: '⚡', title: '修補測試', status: 'running', summary: '正在執行 npm test' },
        { agent: 'codex', agentLabel: 'Codex', agentIcon: '🧠', title: '調整樣式', status: 'running', summary: '編輯 style.css' }
      ]
    });
    expect(badgeEl.style.display).toBe('inline-flex');
    expect(badgeTextEl.textContent).toContain('2 個對話運作中');

    // Clicking badge expands inline conversation list
    badgeEl.click();
    expect(drawerEl.style.display).toBe('flex');
    expect(drawerListEl.querySelectorAll('.agent-drawer-item').length).toBe(2);
    expect(drawerListEl.textContent).toContain('修補測試');
    expect(drawerListEl.textContent).toContain('調整樣式');

    // Clicking board button opens full board
    drawerBoardBtn.click();
    expect(onOpenBoard).toHaveBeenCalledTimes(1);

    // Collapse drawer, then incoming pendingApproval auto-opens drawer with Allow/Deny buttons
    drawerCloseBtn.click();
    expect(drawerEl.style.display).toBe('none');

    const waitingEvent = {
      agent: 'codex',
      agentLabel: 'Codex',
      agentIcon: '🧠',
      title: '提交變更',
      status: 'waiting_input',
      projectName: 'codex pet',
      summary: '等待你核准指令',
      pendingApproval: { approvalId: 'apr-123', commandPreview: 'git commit' }
    };
    ctrl.handleStateUpdate(
      { counts: { total: 2, waiting: 1, running: 1, error: 0 }, tasks: [waitingEvent] },
      { newlyWaiting: true, event: waitingEvent }
    );
    expect(badgeEl.classList.contains('is-waiting')).toBe(true);
    expect(drawerEl.style.display).toBe('flex');
    expect(showTempBubble).toHaveBeenCalledTimes(1);

    // Click Approve -> invokes onResolveApproval('apr-123', 'allow')
    const cmdEl = drawerListEl.querySelector('.agent-drawer-cmd');
    expect(cmdEl).not.toBeNull();
    expect(cmdEl.textContent).toContain('git commit');
    const allowBtn = drawerListEl.querySelector('.agent-approve-btn.allow');
    expect(allowBtn).not.toBeNull();
    allowBtn.click();
    expect(onResolveApproval).toHaveBeenCalledWith('apr-123', 'allow');
  });

  test('pauses wandering while hovering preview badge or while drawer is open', () => {
    const onPauseWander = jest.fn();
    const ctrl2 = agentHubBadge.init({
      badgeEl,
      badgeIconEl,
      badgeTextEl,
      drawerEl,
      drawerListEl,
      drawerBoardBtn,
      drawerCloseBtn,
      kiwi,
      getCurrentAction: () => 'idle',
      getPetState: () => ({ settings: { enableAlarmSound: false } }),
      showTempBubble,
      onOpenBoard,
      onResolveApproval,
      onPauseWander
    });

    ctrl2.handleStateUpdate({
      counts: { total: 1, waiting: 0, running: 1, error: 0 },
      tasks: [{ agent: 'antigravity', agentLabel: 'Antigravity', status: 'running', summary: 'Running' }]
    });

    badgeEl.dispatchEvent(new MouseEvent('mouseenter'));
    expect(onPauseWander).toHaveBeenLastCalledWith(true);
    badgeEl.dispatchEvent(new MouseEvent('mouseleave'));
    expect(onPauseWander).toHaveBeenLastCalledWith(false);
  });

  test('does not wake up sleeping pet on waiting_input alert', () => {
    currentAction = 'sleeping';
    const ev = { agent: 'codex', agentLabel: 'Codex', status: 'waiting_input', summary: 'Needs approval' };
    ctrl.handleStateUpdate(
      { counts: { total: 1, waiting: 1, running: 0, error: 0 }, tasks: [ev] },
      { newlyWaiting: true, event: ev }
    );
    expect(badgeEl.classList.contains('is-waiting')).toBe(true);
    expect(showTempBubble).not.toHaveBeenCalled();
  });
});
