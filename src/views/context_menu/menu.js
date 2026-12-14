const { ipcRenderer } = require('electron');
const { hydrateUiIcons, getUiIconSvg } = require('../../utils/ui_icons');

window.addEventListener('DOMContentLoaded', () => {
  hydrateUiIcons(document);
  const wrapper = document.getElementById('app-wrapper');
  const menuRoot = document.getElementById('menu-root');
  const submenuTriggers = Array.from(document.querySelectorAll('[data-submenu]'));
  const sidePanels = Array.from(document.querySelectorAll('.side-panel'));
  let hideTimer = null;

  const hideAllPanels = () => {
    submenuTriggers.forEach((t) => t.classList.remove('active'));
    sidePanels.forEach((p) => p.classList.remove('visible'));
  };

  // 顯示對應側邊子選單，並動態對齊觸發列（同時確保不超出主選單底部）
  const showPanel = (triggerEl) => {
    const panelId = triggerEl.getAttribute('data-submenu');
    const targetPanel = panelId ? document.getElementById(panelId) : null;
    if (!targetPanel) return;
    clearTimeout(hideTimer);
    hideAllPanels();
    triggerEl.classList.add('active');
    targetPanel.classList.add('visible');
    const triggerTop = triggerEl.offsetTop;
    const rootHeight = menuRoot ? menuRoot.offsetHeight : 0;
    const panelHeight = targetPanel.offsetHeight || 0;
    const maxOffset = rootHeight > panelHeight ? rootHeight - panelHeight : triggerTop;
    const alignedTop = Math.max(0, Math.min(triggerTop - 8, maxOffset));
    targetPanel.style.marginTop = `${alignedTop}px`;
  };

  // 隱藏側邊子選單（帶延遲，讓滑鼠移到子選單時不閃爍）
  const scheduleHide = () => {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideAllPanels, 120);
  };

  submenuTriggers.forEach((triggerEl) => {
    triggerEl.addEventListener('mouseenter', () => showPanel(triggerEl));
    triggerEl.addEventListener('mouseleave', scheduleHide);
  });
  sidePanels.forEach((panelEl) => {
    panelEl.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    panelEl.addEventListener('mouseleave', scheduleHide);
  });

  // 動態追蹤整體尺寸（含子選單展開後）
  const resizeObserver = new ResizeObserver(() => {
    const w = wrapper.offsetWidth + 4;
    const h = wrapper.offsetHeight + 4;
    ipcRenderer.send('menu-resize', w, h);
  });
  resizeObserver.observe(wrapper);

  // 點擊事件（主選單和子選單都適用）
  wrapper.addEventListener('click', (e) => {
    const item = e.target.closest('[data-action]');
    if (!item) return;
    ipcRenderer.send('menu-item-clicked', item.dataset.action);
  });

  // 接收重置選單狀態指令（隱藏時背景收合子選單，下次開啟零閃爍）
  ipcRenderer.on('reset-menu', () => {
    clearTimeout(hideTimer);
    hideAllPanels();
  });

  // 同步陪伴模式顯示文字（日常陪伴 <-> 專注陪伴）
  const companionItem = document.getElementById('menu-companion-mode');
  ipcRenderer.on('companion-mode-sync', (_event, mode) => {
    if (!companionItem) return;
    if (mode === 'focus') {
      companionItem.innerHTML = `<span data-ui-icon="daily">${getUiIconSvg('daily', { size: 15 })}</span>切回日常陪伴`;
      companionItem.classList.add('active');
    } else {
      companionItem.innerHTML = `<span data-ui-icon="focus">${getUiIconSvg('focus', { size: 15 })}</span>進入專注陪伴`;
      companionItem.classList.remove('active');
    }
  });
});
