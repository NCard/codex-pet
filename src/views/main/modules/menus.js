const { getDialogue } = require('../../../utils/dialogues');
const { rollStatRecoveryAmount } = require('./status_hud');
const { incrementCompanionStat } = require('../../../utils/companion_stats');

const FULL_HUNGER_THRESHOLD = 95;

function init({
  kiwi, customMenu, ipcRenderer, petState, savePetState, 
  getCurrentAction, setCurrentAction, showTempBubble, kiwiAccessory, getIsWorking,
  setOutfitEditMode, setIgnoreWakeup,
  elements: {
    menuTodo, menuFeed, menuPet, menuOutfit, menuSettings,
    menuSleep, menuHistory, menuAlarm, menuClose, menuLaser,
    outfitContainer
  },
  laser, interaction,
  onStatIncrement
}) {
  // 右鍵點擊奇異鳥，顯示自訂選單視窗
  kiwi.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    ipcRenderer.send('show-context-menu', e.screenX, e.screenY);
  });

  // 綁定選單功能
  menuTodo.addEventListener('click', () => {
    customMenu.style.display = 'none';
    ipcRenderer.send('open-todo');
  });

  menuFeed.addEventListener('click', () => {
    const currentAction = getCurrentAction();
    if (currentAction !== 'idle' && currentAction !== 'moving') return; // 只有閒置或走動時可以餵食

    customMenu.style.display = 'none';

    const hungerEnabled = petState.settings?.enableHungerSystem !== false;
    const currentHunger = typeof petState.hunger === 'number' ? petState.hunger : 100;
    if (hungerEnabled && currentHunger >= FULL_HUNGER_THRESHOLD) {
      showTempBubble(getDialogue('interactions', 'feedFull'));
      kiwi.classList.add('jumping');
      setTimeout(() => { kiwi.classList.remove('jumping'); }, 420);
      return;
    }

    const hpGain = rollStatRecoveryAmount(30, 5);
    petState.hunger = Math.min(100, currentHunger + hpGain);
    if (typeof onStatIncrement === 'function') {
      onStatIncrement('feedCount', 1);
    } else {
      petState.stats = incrementCompanionStat(petState.stats, 'feedCount', 1);
      savePetState();
    }
    
    setCurrentAction('eating'); // 進入吃飯狀態
    
    const character = document.getElementById('kiwi-character');
    character.classList.add('kiwi-pecking');
    
    setTimeout(() => {
      character.classList.remove('kiwi-pecking');
      showTempBubble(getDialogue('interactions', 'feed'));
      kiwi.classList.add('jumping');
      setTimeout(() => { 
        kiwi.classList.remove('jumping'); 
        if (getCurrentAction() === 'eating') setCurrentAction('idle'); // 恢復閒置
      }, 500);
    }, 2400);
  });

  menuPet.addEventListener('click', () => {
    customMenu.style.display = 'none';
    
    // Instead of instantly petting, we start the petting mode
    if (interaction && interaction.startPettingMode) {
      interaction.startPettingMode();
      showTempBubble(getDialogue('interactions', 'petReady'));
    } else {
      petState.mood = Math.min(100, petState.mood + rollStatRecoveryAmount(35, 5));
      savePetState();
      showTempBubble(getDialogue('interactions', 'petComfort'));
      kiwiAccessory.innerText = '❤️';
      kiwiAccessory.style.display = 'block';
      setTimeout(() => { if(!getIsWorking()) kiwiAccessory.style.display = 'none'; }, 2000);
      kiwi.classList.add('jumping');
      setTimeout(() => { kiwi.classList.remove('jumping'); }, 500);
    }
  });

  menuOutfit.addEventListener('click', () => {
    customMenu.style.display = 'none';
    ipcRenderer.send('open-outfit');
    setOutfitEditMode(true);
    if (outfitContainer) {
      Array.from(outfitContainer.children).forEach(child => {
        child.style.pointerEvents = 'auto';
        child.style.cursor = 'grab';
      });
    }
    kiwi.style.animation = 'none'; // 換裝模式暫停呼吸動畫，避免座標跳動
  });

  menuSettings.addEventListener('click', () => {
    customMenu.style.display = 'none';
    ipcRenderer.send('open-settings');
  });

  menuSleep.addEventListener('click', () => {
    customMenu.style.display = 'none';
    setCurrentAction('sleeping');
    kiwi.classList.add('sleeping');
    const zzz = document.getElementById('kiwi-zzz');
    if (zzz) zzz.style.display = 'block';
    const kiwiImg = document.getElementById('kiwi-img');
    if (kiwiImg) kiwiImg.src = '../../../assets/images/kiwi_sleep.png';
    if (outfitContainer) outfitContainer.style.display = 'none';
    
    showTempBubble(getDialogue('interactions', 'sleep'));

    // 延遲解除忽略喚醒，避免點擊選單後滑鼠微動立刻喚醒
    setIgnoreWakeup(true);
    setTimeout(() => { setIgnoreWakeup(false); }, 1000);
  });

  menuHistory.addEventListener('click', () => {
    customMenu.style.display = 'none';
    ipcRenderer.send('open-history');
  });

  menuAlarm.addEventListener('click', () => {
    customMenu.style.display = 'none';
    ipcRenderer.send('open-alarm');
  });

  menuClose.addEventListener('click', () => {
    customMenu.style.display = 'none';
    ipcRenderer.send('request-close-confirm');
  });

  if (menuLaser) {
    menuLaser.addEventListener('click', () => {
      customMenu.style.display = 'none';
      laser.toggleLaserGame();
    });
  }
}

module.exports = { init, FULL_HUNGER_THRESHOLD };
