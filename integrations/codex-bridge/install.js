#!/usr/bin/env node
/**
 * Wiki Wiki Codex Bridge 安全合併安裝腳本 (install.js)
 * 由使用者主動於終端機執行：無損合併 Wiki Wiki hooks 至 ~/.codex/hooks.json，
 * 自動備份原檔並保留既有其他 hooks；支援 --uninstall 乾淨移除。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const codexDir = path.join(os.homedir(), '.codex');
const hooksPath = path.join(codexDir, 'hooks.json');
const bridgePath = path.join(__dirname, 'bridge.js').replace(/\\/g, '/');
const bridgeCmd = `node "${bridgePath}"`;
const isUninstall = process.argv.includes('--uninstall');

const EVENT_SPECS = [
  { event: 'SessionStart', matcher: null, timeout: 5 },
  { event: 'UserPromptSubmit', matcher: null, timeout: 5 },
  { event: 'PreToolUse', matcher: '.*', timeout: 5 },
  { event: 'PostToolUse', matcher: '.*', timeout: 5 },
  { event: 'PermissionRequest', matcher: null, timeout: 60 },
  { event: 'Stop', matcher: null, timeout: 5 },
  { event: 'SessionEnd', matcher: null, timeout: 3 }
];

function isWikiBridgeEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const hooks = Array.isArray(entry.hooks) ? entry.hooks : [];
  return hooks.some((h) => {
    const cmd = typeof h?.command === 'string' ? h.command.replace(/\\/g, '/') : '';
    return cmd.includes('codex-bridge/bridge.js')
      || cmd.includes('wiki-wiki-bridge.cmd')
      || cmd.includes('wiki-wiki-bridge.sh');
  });
}

function main() {
  fs.mkdirSync(codexDir, { recursive: true });

  let config = { hooks: {} };
  if (fs.existsSync(hooksPath)) {
    const raw = fs.readFileSync(hooksPath, 'utf8');
    fs.writeFileSync(`${hooksPath}.bak`, raw, 'utf8');
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') config = parsed;
    } catch (err) {
      console.error(`無法解析現有 ${hooksPath}，請先檢查 JSON 格式：${err.message}`);
      process.exit(1);
    }
  }

  if (!config.hooks || typeof config.hooks !== 'object') {
    config.hooks = {};
  }

  for (const spec of EVENT_SPECS) {
    const existingList = Array.isArray(config.hooks[spec.event]) ? config.hooks[spec.event] : [];
    const cleaned = existingList.filter((item) => !isWikiBridgeEntry(item));

    if (!isUninstall) {
      const entry = {
        ...(spec.matcher ? { matcher: spec.matcher } : {}),
        hooks: [{ type: 'command', command: bridgeCmd, timeout: spec.timeout }]
      };
      cleaned.push(entry);
    }

    if (cleaned.length > 0) {
      config.hooks[spec.event] = cleaned;
    } else {
      delete config.hooks[spec.event];
    }
  }

  fs.writeFileSync(hooksPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  if (isUninstall) {
    console.log(`✅ 已自 ${hooksPath} 乾淨移除 Wiki Wiki Codex Bridge。`);
  } else {
    const configTomlPath = path.join(codexDir, 'config.toml');
    const hasFeatureFlag = fs.existsSync(configTomlPath) && /codex_hooks\s*=\s*true/i.test(fs.readFileSync(configTomlPath, 'utf8'));
    console.log(`✅ 已將 Wiki Wiki Codex Bridge 安全合併寫入 ${hooksPath}`);
    if (!hasFeatureFlag) {
      console.log(`⚠️ 偵測到 ${configTomlPath} 尚未啟用 codex_hooks，請確認檔案內有：`);
      console.log('   [features]');
      console.log('   codex_hooks = true');
    }
    console.log('👉 下一步（二擇一）：');
    console.log('   • Codex Desktop App：開啟 Settings → Hooks（或點輸入框的 Review hooks）將橋接腳本設為 Trusted / Enabled');
    console.log('   • Codex CLI：在互動對話輸入 /hooks 將橋接腳本標記為 Trusted');
  }
}

main();
