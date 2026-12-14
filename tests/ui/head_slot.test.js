const { createHeadSlotGuard } = require('../../src/views/main/modules/head_slot');

describe('Head Slot Single-Active-Card Mutual Exclusion', () => {
  let chatBubble;
  let waterCard;
  let agentDrawer;
  let monologueBubble;
  let onWaterSuppressed;
  let guard;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="water-reminder-card" style="display: none;"></div>
      <div id="agent-hub-drawer" style="display: none;"></div>
      <div id="monologue-bubble" style="display: none;"></div>
      <div id="chat-bubble" style="display: none;"></div>
    `;
    chatBubble = document.getElementById('chat-bubble');
    waterCard = document.getElementById('water-reminder-card');
    agentDrawer = document.getElementById('agent-hub-drawer');
    monologueBubble = document.getElementById('monologue-bubble');
    onWaterSuppressed = jest.fn();

    guard = createHeadSlotGuard({
      chatBubble,
      waterCard,
      agentDrawer,
      monologueBubble,
      onWaterSuppressed
    });
  });

  test('chatBubble takes top priority, suppresses waterCard to dock badge, and hides monologue', () => {
    waterCard.style.display = 'flex';
    monologueBubble.style.display = 'flex';
    chatBubble.style.display = 'block';

    guard.sync();

    expect(waterCard.style.display).toBe('none');
    expect(monologueBubble.style.display).toBe('none');
    expect(onWaterSuppressed).toHaveBeenCalledTimes(1);
  });

  test('waterCard hides monologue and temporarily pauses agentDrawer until waterCard closes', () => {
    agentDrawer.style.display = 'block';
    monologueBubble.style.display = 'flex';
    waterCard.style.display = 'flex';

    guard.sync();

    expect(monologueBubble.style.display).toBe('none');
    expect(agentDrawer.style.display).toBe('none');
    expect(agentDrawer.dataset.headSlotPaused).toBe('1');

    // Closing waterCard restores paused agentDrawer cleanly
    waterCard.style.display = 'none';
    guard.sync();

    expect(agentDrawer.style.display).toBe('block');
    expect(agentDrawer.dataset.headSlotPaused).toBeUndefined();
  });

  test('agentDrawer re-showing via live AgentHub update while waterCard is open stays suppressed', () => {
    waterCard.style.display = 'flex';
    guard.sync();

    // Simulate live AgentHub event setting agentDrawer back to display: block
    agentDrawer.style.display = 'block';
    guard.sync();

    expect(agentDrawer.style.display).toBe('none');
    expect(agentDrawer.dataset.headSlotPaused).toBe('1');
  });
});
