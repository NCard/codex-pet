/**
 * @jest-environment jsdom
 */

jest.mock('electron', () => ({
  ipcRenderer: {
    send: jest.fn(),
    sendSync: jest.fn(() => null),
    invoke: jest.fn(() => Promise.resolve(null)),
    on: jest.fn()
  },
  clipboard: {
    writeText: jest.fn()
  },
  shell: {
    openExternal: jest.fn()
  }
}), { virtual: true });

const chatModule = require('../../src/views/main/modules/chat');

describe('Chat Auto-Hide on Blur / Idle with Draft Preservation Tests', () => {
  let chatBubble;
  let chatContent;
  let chatClose;
  let chatClear;
  let chatInput;
  let chatEscHint;
  let customMenu;
  let kiwi;
  let kiwiAccessory;
  let petState;
  let api;

  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = `
      <div id="chat-container">
        <span id="chat-esc-hint" style="display: none;"></span>
        <div id="chat-bubble" style="display: none;">
          <button id="chat-expand-btn"></button>
          <button id="chat-clear"></button>
          <button id="chat-close"></button>
          <div id="chat-content"></div>
        </div>
        <textarea id="chat-input" style="display: none;"></textarea>
      </div>
      <div id="custom-menu" style="display: none;"></div>
      <div id="kiwi"></div>
      <div id="kiwi-accessory"></div>
    `;
    chatBubble = document.getElementById('chat-bubble');
    chatContent = document.getElementById('chat-content');
    chatClose = document.getElementById('chat-close');
    chatClear = document.getElementById('chat-clear');
    chatInput = document.getElementById('chat-input');
    chatEscHint = document.getElementById('chat-esc-hint');
    customMenu = document.getElementById('custom-menu');
    kiwi = document.getElementById('kiwi');
    kiwiAccessory = document.getElementById('kiwi-accessory');
    petState = {
      settings: {
        chatAutoHideSeconds: 0,
        chatAutoHidePauseOnHover: true
      }
    };

    api = chatModule.init({
      chatBubble,
      chatContent,
      chatClose,
      chatClear,
      chatInput,
      chatEscHint,
      customMenu,
      kiwi,
      kiwiAccessory,
      namePrefix: 'Wiki Wiki：',
      petState,
      savePetState: jest.fn(),
      loadPetState: jest.fn(),
      applyOutfitPos: jest.fn(),
      getIsWorking: () => false,
      setIsWorking: jest.fn(),
      laser: { getIsLaserGameActive: () => false },
      getAI: () => null,
      getMcpClient: () => null,
      getGeminiTools: () => [],
      crypto: require('crypto'),
      saveChatHistory: jest.fn(),
      clearChatHistory: jest.fn(),
      resetIdle: jest.fn(),
      ipcRenderer: {
        send: jest.fn(),
        sendSync: jest.fn(() => null),
        invoke: jest.fn(() => Promise.resolve(null)),
        on: jest.fn()
      }
    });
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('auto-hides after 60s when blurred while preserving half-typed draft text on reopen', () => {
    api.openChat();
    expect(chatInput.style.display).toBe('block');

    chatInput.value = '幫我檢查這段程式碼的一半草稿';
    chatInput.dispatchEvent(new Event('input'));

    // User switches to another window (blur)
    chatInput.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('blur'));

    // Still open before 60s
    jest.advanceTimersByTime(55000);
    expect(chatInput.style.display).toBe('block');

    // Auto-hides at 60s, WITHOUT clearing draft text
    jest.advanceTimersByTime(6000);
    expect(chatInput.style.display).toBe('none');
    expect(chatBubble.style.display).toBe('none');
    expect(chatInput.value).toBe('幫我檢查這段程式碼的一半草稿');

    // Reopening chat preserves the exact draft text
    api.openChat();
    expect(chatInput.style.display).toBe('block');
    expect(chatInput.value).toBe('幫我檢查這段程式碼的一半草稿');
  });

  test('auto-hides after 180s idle while focused and resets timer when typing continues', () => {
    api.openChat();
    chatInput.value = '正在思考中...';
    chatInput.dispatchEvent(new Event('input'));

    // After 120s user types more -> resets the 180s idle timer
    jest.advanceTimersByTime(120000);
    expect(chatInput.style.display).toBe('block');
    chatInput.value = '正在思考中...繼續打字';
    chatInput.dispatchEvent(new Event('input'));

    // Another 120s (total 240s, but only 120s since last input) -> still open
    jest.advanceTimersByTime(120000);
    expect(chatInput.style.display).toBe('block');

    // After 61s more (181s since last input) -> auto-hides and preserves draft
    jest.advanceTimersByTime(61000);
    expect(chatInput.style.display).toBe('none');
    expect(chatInput.value).toBe('正在思考中...繼續打字');
  });

  test('routes hourly chime / auto temp bubbles to #pet-notice-toast while chat is open or AI is thinking', () => {
    const toast = document.createElement('div');
    toast.id = 'pet-notice-toast';
    toast.style.display = 'none';
    document.body.appendChild(toast);

    // Re-init with toast element present in DOM
    const chat2 = require('../../src/views/main/modules/chat');
    const api2 = chat2.init({
      chatBubble, chatContent, chatClose: document.getElementById('chat-close'),
      chatClear: document.getElementById('chat-clear'), chatInput,
      chatEscHint: document.getElementById('chat-esc-hint'),
      customMenu: document.getElementById('custom-menu'),
      kiwi: document.getElementById('kiwi'),
      kiwiAccessory: document.getElementById('kiwi-accessory'),
      namePrefix: '<b>Wiki Wiki：</b>',
      petState: { settings: { chatAutoHideEnabled: true, chatAutoHideBlurSec: 60, chatAutoHideIdleSec: 180 } },
      savePetState: jest.fn(), loadPetState: jest.fn(), applyOutfitPos: jest.fn(),
      getIsWorking: () => false, setIsWorking: jest.fn(),
      laser: { getIsLaserGameActive: () => false, toggleLaserGame: jest.fn() },
      ai: null, mcpClient: null, geminiTools: null, crypto: {},
      saveChatHistory: jest.fn(), resetIdle: jest.fn(),
      ipcRenderer: { on: jest.fn(), send: jest.fn(), invoke: jest.fn() },
      onThinkingChange: jest.fn(), onSpeakBurst: jest.fn()
    });

    // While chat is open, showTempBubble should NOT overwrite chatContent or close chatBubble
    api2.openChat();
    chatContent.innerHTML = '<b>Wiki Wiki：</b>深度思考中...';
    chatBubble.style.display = 'block';

    api2.showTempBubble('🔔 整點報時 10:00！記得喝口水喔～', 5000);
    expect(chatContent.innerHTML).toBe('<b>Wiki Wiki：</b>深度思考中...');
    expect(toast.style.display).toBe('block');
    expect(toast.innerHTML).toContain('整點報時 10:00');

    // After toast expires, chatBubble must STILL be open and intact
    jest.advanceTimersByTime(6000);
    expect(toast.style.display).toBe('none');
    expect(chatBubble.style.display).toBe('block');
    expect(chatContent.innerHTML).toBe('<b>Wiki Wiki：</b>深度思考中...');
  });
});
