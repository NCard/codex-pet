const { createHeadSlotManager } = require('../../src/views/main/modules/head_slot');

describe('Head Slot Declarative Manager (Single-Active-Card Registry)', () => {
  let chatBubble;
  let waterCard;
  let agentDrawer;
  let monologueBubble;
  let onWaterSuppressed;
  let manager;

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

    manager = createHeadSlotManager({ autoObserve: true });
    manager.register('chat', { el: chatBubble, priority: 100 });
    manager.register('water', { el: waterCard, priority: 80, defaultDisplay: 'flex', onSuppress: onWaterSuppressed });
    manager.register('agentHub', {
      el: agentDrawer,
      priority: 60,
      resumable: true,
      defaultDisplay: 'flex',
      ignoreWhen: (el) => el.classList.contains('is-overlay')
    });
    manager.register('monologue', { el: monologueBubble, priority: 40, defaultDisplay: 'flex' });
  });

  afterEach(() => {
    manager.destroy();
  });

  test('chatBubble takes top priority, suppresses waterCard to dock badge, and hides monologue', () => {
    waterCard.style.display = 'flex';
    monologueBubble.style.display = 'flex';
    chatBubble.style.display = 'block';

    expect(manager.sync()).toBe('chat');
    expect(waterCard.style.display).toBe('none');
    expect(monologueBubble.style.display).toBe('none');
    expect(onWaterSuppressed).toHaveBeenCalledWith('chat');
  });

  test('waterCard hides monologue and temporarily pauses resumable agentDrawer until waterCard closes', () => {
    agentDrawer.style.display = 'block';
    monologueBubble.style.display = 'flex';
    waterCard.style.display = 'flex';

    expect(manager.sync()).toBe('water');
    expect(monologueBubble.style.display).toBe('none');
    expect(agentDrawer.style.display).toBe('none');
    expect(agentDrawer.dataset.headSlotPaused).toBe('block');

    // Closing waterCard automatically restores resumable agentDrawer
    waterCard.style.display = 'none';
    expect(manager.sync()).toBe('agentHub');
    expect(agentDrawer.style.display).toBe('block');
    expect(agentDrawer.dataset.headSlotPaused).toBeUndefined();
  });

  test('auto-registered MutationObserver suppresses live agentDrawer updates while waterCard is open', async () => {
    waterCard.style.display = 'flex';
    manager.sync();

    // Simulate live AgentHub update mutating agentDrawer.style.display directly
    agentDrawer.style.display = 'block';
    await Promise.resolve();

    expect(agentDrawer.style.display).toBe('none');
    expect(agentDrawer.dataset.headSlotPaused).toBe('block');
    expect(manager.getActiveSlotId()).toBe('water');
  });

  test('agentDrawer in compact .is-overlay popover mode is NOT suppressed when chatBubble is open', async () => {
    chatBubble.style.display = 'block';
    manager.sync();

    // Hovering compact ⚡ pill adds .is-overlay and shows drawer
    agentDrawer.classList.add('is-overlay');
    agentDrawer.style.display = 'flex';
    await Promise.resolve();

    expect(agentDrawer.style.display).toBe('flex');
    expect(chatBubble.style.display).toBe('block');
  });
});
