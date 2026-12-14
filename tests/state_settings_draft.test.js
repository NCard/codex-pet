const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { StateManager } = require('../src/views/main/state');

function createTempStateFile(initialData) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-state-draft-'));
  const filePath = path.join(dir, 'pet_state.json');
  fs.writeFileSync(filePath, JSON.stringify(initialData, null, 2), 'utf8');
  return { dir, filePath };
}

test('previewing settings never leaks to disk during background savePetState()', () => {
  const { dir, filePath } = createTempStateFile({
    hunger: 80,
    mood: 75,
    outfits: ['crown'],
    todos: [],
    settings: {
      theme: 'kiwi',
      petScale: 180,
      enableAlarmSound: true
    }
  });

  try {
    const manager = new StateManager(filePath);
    manager.loadPetState();
    assert.equal(manager.isPreviewingSettings, false);
    assert.equal(manager.petState.settings.theme, 'kiwi');

    // 使用者在設定中心調整暫存草稿並觸發即時預覽
    manager.applyPreviewSettings({ theme: 'midnight', petScale: 240, enableAlarmSound: false });
    assert.equal(manager.isPreviewingSettings, true);
    assert.equal(manager.petState.settings.theme, 'midnight');
    assert.equal(manager.petState.settings.petScale, 240);

    // 預覽期間主視窗發生背景存檔（例如飢餓度變化、待辦完成獎勵）
    manager.petState.hunger = 72;
    manager.petState.mood = 82;
    manager.savePetState();

    // 檢查硬碟檔案：飢餓與心情有更新，但未儲存的設定絕不能被寫入！
    const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(onDisk.hunger, 72);
    assert.equal(onDisk.mood, 82);
    assert.equal(onDisk.settings.theme, 'kiwi');
    assert.equal(onDisk.settings.petScale, 180);
    assert.equal(onDisk.settings.enableAlarmSound, true);

    // 取消預覽（或設定視窗未儲存關閉）應還原為已套用設定
    manager.cancelPreviewSettings();
    assert.equal(manager.isPreviewingSettings, false);
    assert.equal(manager.petState.settings.theme, 'kiwi');
    assert.equal(manager.petState.settings.petScale, 180);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('commitSettings() persists the new settings to disk only when applied', () => {
  const { dir, filePath } = createTempStateFile({
    hunger: 90,
    mood: 90,
    settings: {
      theme: 'kiwi',
      petScale: 180
    }
  });

  try {
    const manager = new StateManager(filePath);
    manager.loadPetState();

    manager.applyPreviewSettings({ theme: 'sakura', petScale: 210 });
    manager.commitSettings({ theme: 'sakura', petScale: 210 });
    assert.equal(manager.isPreviewingSettings, false);

    manager.savePetState();

    const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.equal(onDisk.settings.theme, 'sakura');
    assert.equal(onDisk.settings.petScale, 210);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
