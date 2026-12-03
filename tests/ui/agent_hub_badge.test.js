/**
 * @jest-environment jsdom
 */

const agentHubBadge = require('../../src/views/main/modules/agent_hub_badge');

describe('AgentHub Desktop Badge & Priority Alert UI Tests', () => {
  let badgeEl;
  let badgeIconEl;
  let badgeTextEl;
  let kiwi;
  let currentAction;
  let showTempBubble;
  let onOpenBoard;
  let ctrl;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="agent-hub-badge" class="agent-hub-badge" style="display: none;">
        <span id="agent-hub-badge-icon"></span>
        <span id="agent-hub-badge-text"></span>
      </div>
      <div id="kiwi"></div>
    `;
    badgeEl = document.getElementById('agent-hub-badge');
    badgeIconEl = document.getElementById('agent-hub-badge-icon');
    badgeTextEl = document.getElementById('agent-hub-badge-text');
    kiwi = document.getElementById('kiwi');
    currentAction = 'idle';
    showTempBubble = jest.fn();
    onOpenBoard = jest.fn();

    ctrl = agentHubBadge.init({
      badgeEl,
      badgeIconEl,
      badgeTextEl,
      kiwi,
      getCurrentAction: () => currentAction,
      getPetState: () => ({ settings: { enableAlarmSound: false } }),
      showTempBubble,
      onOpenBoard
    });
  });

  test('hides when empty, shows running count, and highlights waiting_input with bubble alert', () => {
    ctrl.handleStateUpdate({ counts: { total: 0, waiting: 0, running: 0, error: 0 }, tasks: [] });
    expect(badgeEl.style.display).toBe('none');

    // Two agents running
    ctrl.handleStateUpdate({
      counts: { total: 2, waiting: 0, running: 2, error: 0 },
      tasks: [
        { agent: 'antigravity', agentLabel: 'Antigravity', agentIcon: '⚡', status: 'running', summary: 'Running tests' },
        { agent: 'codex', agentLabel: 'Codex', agentIcon: '🧠', status: 'running', summary: 'Editing file' }
      ]
    });
    expect(badgeEl.style.display).toBe('inline-flex');
    expect(badgeTextEl.textContent).toContain('2 個 Agent 運作中');
    expect(badgeEl.classList.contains('is-waiting')).toBe(false);

    // Codex enters waiting_input -> highlights badge & pops bubble
    const waitingEvent = {
      agent: 'codex',
      agentLabel: 'Codex',
      agentIcon: '🧠',
      status: 'waiting_input',
      projectName: 'codex pet',
      summary: '等待你核准指令'
    };
    ctrl.handleStateUpdate(
      { counts: { total: 2, waiting: 1, running: 1, error: 0 }, tasks: [waitingEvent] },
      { newlyWaiting: true, event: waitingEvent }
    );
    expect(badgeEl.classList.contains('is-waiting')).toBe(true);
    expect(badgeTextEl.textContent).toBe('Codex 等待確認');
    expect(showTempBubble).toHaveBeenCalledTimes(1);
    expect(showTempBubble.mock.calls[0][0]).toContain('Codex [codex pet]');

    // Clicking badge opens board
    badgeEl.click();
    expect(onOpenBoard).toHaveBeenCalledTimes(1);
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
