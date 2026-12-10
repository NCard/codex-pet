/**
 * @jest-environment jsdom
 */

const agentHubBadge = require('../../src/views/main/modules/agent_hub_badge');

describe('AgentHub Floating Card Stack & Approval UI Tests', () => {
  let drawerEl;
  let drawerListEl;
  let kiwi;
  let currentAction;
  let onOpenBoard;
  let onResolveApproval;
  let onPauseWander;
  let onActiveTasksChange;
  let ctrl;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="agent-hub-drawer" style="display: none;">
        <div id="agent-hub-drawer-list"></div>
      </div>
      <div id="kiwi"></div>
    `;
    drawerEl = document.getElementById('agent-hub-drawer');
    drawerListEl = document.getElementById('agent-hub-drawer-list');
    kiwi = document.getElementById('kiwi');
    currentAction = 'idle';
    onOpenBoard = jest.fn();
    onResolveApproval = jest.fn();
    onPauseWander = jest.fn();
    onActiveTasksChange = jest.fn();

    ctrl = agentHubBadge.init({
      drawerEl,
      drawerListEl,
      kiwi,
      getCurrentAction: () => currentAction,
      getPetState: () => ({ settings: { enableAlarmSound: false } }),
      onOpenBoard,
      onResolveApproval,
      onPauseWander,
      onActiveTasksChange
    });
  });

  test('auto-opens collapsed to top 1 card, expands all on hover, pauses monologue & wandering, and handles inline approve', () => {
    ctrl.handleStateUpdate({ counts: { total: 0, waiting: 0, running: 0, error: 0 }, tasks: [] });
    expect(drawerEl.style.display).toBe('none');
    expect(onActiveTasksChange).toHaveBeenLastCalledWith(false);

    // Two agents running -> auto-shows ONLY top 1 card with +1 badge & pauses monologue
    ctrl.handleStateUpdate({
      counts: { total: 2, waiting: 0, running: 2, error: 0 },
      tasks: [
        { agent: 'antigravity', agentLabel: 'Antigravity', agentIcon: '⚡', title: '修補測試', status: 'running', summary: '正在執行 npm test' },
        { agent: 'codex', agentLabel: 'Codex', agentIcon: '🧠', title: '調整樣式', status: 'running', summary: '編輯 style.css' }
      ]
    });
    expect(drawerEl.style.display).toBe('flex');
    expect(drawerListEl.querySelectorAll('.agent-drawer-item').length).toBe(1);
    expect(drawerListEl.textContent).toContain('修補測試');
    expect(drawerListEl.querySelector('.agent-drawer-more-pill')?.textContent).toBe('+1');
    expect(onActiveTasksChange).toHaveBeenLastCalledWith(true);

    // Hover expands all cards and pauses wandering
    drawerEl.dispatchEvent(new MouseEvent('mouseenter'));
    expect(drawerListEl.querySelectorAll('.agent-drawer-item').length).toBe(2);
    expect(drawerListEl.textContent).toContain('調整樣式');
    expect(onPauseWander).toHaveBeenLastCalledWith(true);

    // Mouseleave collapses back to 1 card and resumes wandering
    drawerEl.dispatchEvent(new MouseEvent('mouseleave'));
    expect(drawerListEl.querySelectorAll('.agent-drawer-item').length).toBe(1);
    expect(onPauseWander).toHaveBeenLastCalledWith(false);

    // Board shortcut button opens full board
    drawerListEl.querySelector('[data-action="open-board"]').click();
    expect(onOpenBoard).toHaveBeenCalledTimes(1);

    // Pending approval renders command preview & Allow/Deny right on top card and pauses wandering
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
      { counts: { total: 1, waiting: 1, running: 0, error: 0 }, tasks: [waitingEvent] },
      { newlyWaiting: true, event: waitingEvent }
    );
    expect(drawerListEl.querySelector('.agent-drawer-cmd')?.textContent).toBe('git commit');
    expect(onPauseWander).toHaveBeenLastCalledWith(true);

    drawerListEl.querySelector('.agent-approve-btn.allow').click();
    expect(onResolveApproval).toHaveBeenCalledWith('apr-123', 'allow');
  });

  test('auto-hides completed tasks from desktop head after COMPLETED_HEAD_TTL_MS while keeping snapshot intact for board', () => {
    jest.useFakeTimers();
    const now = Date.now();
    ctrl.handleStateUpdate({
      counts: { total: 1, waiting: 0, running: 0, error: 0 },
      tasks: [{
        agent: 'codex',
        agentLabel: 'Codex',
        title: '完成任務',
        status: 'completed',
        summary: '本輪對話已完成',
        updatedAt: now
      }]
    });

    // Initially visible briefly for feedback
    expect(drawerEl.style.display).toBe('flex');
    expect(drawerListEl.querySelectorAll('.agent-drawer-item').length).toBe(1);

    // After COMPLETED_HEAD_TTL_MS, automatically hidden on pet head
    jest.advanceTimersByTime(agentHubBadge.COMPLETED_HEAD_TTL_MS + 100);
    expect(drawerEl.style.display).toBe('none');
    expect(ctrl.getSnapshot().tasks.length).toBe(1);

    ctrl.destroy();
    jest.useRealTimers();
  });

  test('switches to compact SVG pill when chat bubble opens and expands downward overlay on hover/click (Scheme A)', () => {
    document.body.innerHTML = `
      <div id="agent-hub-drawer" style="display: none;">
        <div id="agent-hub-drawer-list"></div>
      </div>
      <div id="agent-hub-compact-wrap" style="display: none;">
        <button id="agent-hub-compact-pill"></button>
      </div>
      <div id="chat-bubble" style="display: none;"></div>
      <div id="kiwi"></div>
    `;
    const dEl = document.getElementById('agent-hub-drawer');
    const dlEl = document.getElementById('agent-hub-drawer-list');
    const cwEl = document.getElementById('agent-hub-compact-wrap');
    const cpEl = document.getElementById('agent-hub-compact-pill');
    const cbEl = document.getElementById('chat-bubble');

    const c = agentHubBadge.init({
      drawerEl: dEl,
      drawerListEl: dlEl,
      compactWrapEl: cwEl,
      compactPillEl: cpEl,
      chatBubbleEl: cbEl,
      kiwi: document.getElementById('kiwi'),
      getCurrentAction: () => 'idle',
      getPetState: () => ({ settings: { enableAlarmSound: false } }),
      onOpenBoard,
      onResolveApproval,
      onPauseWander,
      onActiveTasksChange
    });

    c.handleStateUpdate({
      counts: { total: 2, waiting: 1, running: 1, error: 0 },
      tasks: [
        { agent: 'antigravity', agentLabel: 'Antigravity', title: '任務 A', status: 'running', summary: '執行中' },
        { agent: 'codex', agentLabel: 'Codex', title: '任務 B', status: 'waiting_input', summary: '待核准' }
      ]
    });

    // Chat closed -> normal head card with custom SVG icon, compact pill hidden
    expect(dEl.style.display).toBe('flex');
    expect(dEl.classList.contains('is-overlay')).toBe(false);
    expect(cwEl.style.display).toBe('none');
    expect(dlEl.querySelector('svg.agent-icon-antigravity')).not.toBeNull();

    // Chat opens -> compact pill appears with both SVG icons & waiting class; top drawer hides until hover
    c.setCompactMode(true);
    expect(cwEl.style.display).toBe('inline-flex');
    expect(cpEl.classList.contains('is-waiting')).toBe(true);
    expect(cpEl.querySelector('svg.agent-icon-antigravity')).not.toBeNull();
    expect(cpEl.querySelector('svg.agent-icon-codex')).not.toBeNull();
    expect(dEl.style.display).toBe('none');
    expect(dEl.classList.contains('is-overlay')).toBe(true);

    // Hovering compact pill expands downward overlay with all cards
    cwEl.dispatchEvent(new MouseEvent('mouseenter'));
    expect(dEl.style.display).toBe('flex');
    expect(dEl.classList.contains('is-overlay')).toBe(true);
    expect(dlEl.querySelectorAll('.agent-drawer-item').length).toBe(2);

    // Chat closes -> restores normal head card mode
    c.setCompactMode(false);
    expect(cwEl.style.display).toBe('none');
    expect(dEl.classList.contains('is-overlay')).toBe(false);
    expect(dEl.style.display).toBe('flex');

    c.destroy();
  });

  test('in manual completed hide mode, completed tasks stay visible until user clicks confirm and still remain in board snapshot', () => {
    jest.useFakeTimers();
    const now = Date.now();
    const manualCtrl = agentHubBadge.init({
      drawerEl,
      drawerListEl,
      kiwi,
      getCurrentAction: () => 'idle',
      getPetState: () => ({ settings: { enableAlarmSound: false, agentHubCompletedHideMode: 'manual' } }),
      onOpenBoard,
      onResolveApproval,
      onPauseWander,
      onActiveTasksChange
    });

    manualCtrl.handleStateUpdate({
      counts: { total: 1, waiting: 0, running: 0, error: 0 },
      tasks: [{
        key: 'codex:s1',
        agent: 'codex',
        agentLabel: 'Codex',
        title: '完成部署',
        status: 'completed',
        summary: '本輪對話已完成',
        updatedAt: now
      }]
    }, { newlyCompleted: true, event: { key: 'codex:s1' } });

    // Stays visible well beyond auto-hide TTL
    jest.advanceTimersByTime(agentHubBadge.COMPLETED_HEAD_TTL_MS * 5);
    expect(drawerEl.style.display).toBe('flex');
    const ackBtn = drawerListEl.querySelector('.agent-ack-btn.is-manual');
    expect(ackBtn).not.toBeNull();

    // Clicking confirm hides from desktop head but keeps snapshot intact for board
    ackBtn.click();
    expect(drawerEl.style.display).toBe('none');
    expect(manualCtrl.getSnapshot().tasks.length).toBe(1);

    // Newer completion on the same session key reappears cleanly
    manualCtrl.handleStateUpdate({
      counts: { total: 1, waiting: 0, running: 0, error: 0 },
      tasks: [{
        key: 'codex:s1',
        agent: 'codex',
        agentLabel: 'Codex',
        title: '完成第二輪',
        status: 'completed',
        summary: '第二輪已完成',
        updatedAt: now + 90000
      }]
    });
    expect(drawerEl.style.display).toBe('flex');

    manualCtrl.destroy();
    jest.useRealTimers();
  });

  test('does not pop up floating head card or hop for internal Wiki Wiki CLI delegations', () => {
    ctrl.handleStateUpdate({
      counts: { total: 1, waiting: 0, running: 0, error: 0 },
      tasks: [{
        key: 'internal:wiki-cli-1',
        agent: 'internal',
        agentLabel: 'Wiki Wiki CLI',
        title: '委派 codex 任務完成',
        status: 'completed',
        summary: '委派 codex 任務完成',
        updatedAt: Date.now()
      }]
    }, { newlyCompleted: true, event: { key: 'internal:wiki-cli-1', agent: 'internal' } });

    expect(drawerEl.style.display).toBe('none');
    expect(drawerListEl.children.length).toBe(0);
    expect(kiwi.classList.contains('jumping')).toBe(false);
  });
});
