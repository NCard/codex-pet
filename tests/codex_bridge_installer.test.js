const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const installer = require('../src/utils/codex_bridge_installer');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Codex Bridge One-Click Installer & Runtime Detection Tests', async (t) => {
  await t.test('detectNodeRuntime supports custom, path, bundled, and electron fallback when no node exists', () => {
    const tmp = makeTempDir('wiki-node-detect-');
    try {
      const fakeCustomNode = path.join(tmp, 'custom-node.exe');
      const fakeBundledNode = path.join(tmp, 'bundled-node.exe');
      fs.writeFileSync(fakeCustomNode, 'mock', 'utf8');
      fs.writeFileSync(fakeBundledNode, 'mock', 'utf8');

      // 1. Custom missing -> ok: false
      const badCustom = installer.detectNodeRuntime({
        customNodePath: path.join(tmp, 'missing-node.exe'),
        whichNodeFn: () => null,
        bundledScannerFn: () => null
      });
      assert.equal(badCustom.ok, false);
      assert.equal(badCustom.source, 'custom');

      // 2. Custom valid -> source: custom
      const okCustom = installer.detectNodeRuntime({
        customNodePath: fakeCustomNode,
        whichNodeFn: () => null,
        bundledScannerFn: () => null
      });
      assert.equal(okCustom.ok, true);
      assert.equal(okCustom.source, 'custom');
      assert.equal(okCustom.nodePath, fakeCustomNode);

      // 3. No PATH, found bundled -> source: bundled
      const bundled = installer.detectNodeRuntime({
        whichNodeFn: () => null,
        bundledScannerFn: () => fakeBundledNode
      });
      assert.equal(bundled.ok, true);
      assert.equal(bundled.source, 'bundled');
      assert.equal(bundled.nodePath, fakeBundledNode);

      // 4. No PATH, no bundled -> source: electron fallback
      const fallback = installer.detectNodeRuntime({
        electronExecPath: 'C:\\Program Files\\Wiki Wiki\\Wiki Wiki.exe',
        whichNodeFn: () => null,
        bundledScannerFn: () => null
      });
      assert.equal(fallback.ok, true);
      assert.equal(fallback.source, 'electron');
      assert.equal(fallback.nodePath, null);
      assert.equal(fallback.electronFallbackPath, 'C:\\Program Files\\Wiki Wiki\\Wiki Wiki.exe');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await t.test('buildLauncherContent generates 3-tier fail-open launcher for Windows and POSIX', () => {
    const winCmd = installer.buildLauncherContent({
      bridgePath: 'D:\\Wiki Wiki\\integrations\\codex-bridge\\bridge.js',
      nodePath: '',
      electronExecPath: 'D:\\Wiki Wiki\\Wiki Wiki.exe',
      platform: 'win32'
    });
    assert.ok(winCmd.includes('ELECTRON_RUN_AS_NODE=1'));
    assert.ok(winCmd.includes('where node'));
    assert.ok(winCmd.includes('exit /b 0'));

    const posixSh = installer.buildLauncherContent({
      bridgePath: '/opt/wiki-wiki/integrations/codex-bridge/bridge.js',
      nodePath: '/opt/homebrew/bin/node',
      electronExecPath: '/opt/wiki-wiki/wiki-wiki',
      platform: 'darwin'
    });
    assert.ok(posixSh.includes('ELECTRON_RUN_AS_NODE=1'));
    assert.ok(posixSh.includes('command -v node'));
    assert.ok(posixSh.includes('/opt/homebrew/bin/node'));
  });

  await t.test('installCodexBridge merges hooks.json losslessly, upgrades legacy entries, and uninstalls cleanly', () => {
    const codexDir = makeTempDir('wiki-codex-hooks-');
    const integrationsDir = path.join(__dirname, '..', 'integrations');
    try {
      const hooksPath = path.join(codexDir, 'hooks.json');
      // 預先放入使用者其他 hook + 舊版直連 node 的 Wiki Wiki hook
      fs.writeFileSync(hooksPath, JSON.stringify({
        hooks: {
          PreToolUse: [
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-hook', timeout: 5 }] },
            { matcher: '.*', hooks: [{ type: 'command', command: 'node "D:/old/codex-bridge/bridge.js"', timeout: 5 }] }
          ]
        }
      }, null, 2), 'utf8');

      const preStatus = installer.getCodexBridgeStatus({
        codexDir,
        integrationsDir,
        platform: 'win32',
        whichNodeFn: () => null,
        bundledScannerFn: () => null
      });
      assert.equal(preStatus.installed, true);
      assert.equal(preStatus.usesLegacyDirectNode, true);

      const res = installer.installCodexBridge({
        codexDir,
        integrationsDir,
        platform: 'win32',
        electronExecPath: 'C:\\Apps\\Wiki Wiki.exe',
        enableConfigToml: false,
        whichNodeFn: () => null,
        bundledScannerFn: () => null
      });
      assert.equal(res.ok, true);
      assert.equal(res.runtime.source, 'electron');
      assert.equal(res.status.installed, true);
      assert.equal(res.status.hooksCount, installer.CODEX_EVENT_SPECS.length);
      assert.equal(res.status.usesLegacyDirectNode, false);
      assert.equal(res.status.hasLauncher, true);
      assert.equal(fs.existsSync(path.join(codexDir, 'hooks.json.wiki-wiki.bak')), true);

      // 確認使用者的 user-hook 完整保留，且沒有重複的 Wiki Wiki entry
      const merged = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
      assert.equal(merged.hooks.PreToolUse.length, 2);
      assert.equal(merged.hooks.PreToolUse[0].hooks[0].command, 'echo user-hook');
      assert.ok(merged.hooks.PreToolUse[1].hooks[0].command.includes('wiki-wiki-bridge.cmd'));

      // 一鍵移除後只剩下使用者的 user-hook，啟動器也已刪除
      const uninst = installer.uninstallCodexBridge({
        codexDir,
        integrationsDir,
        platform: 'win32',
        whichNodeFn: () => null,
        bundledScannerFn: () => null
      });
      assert.equal(uninst.ok, true);
      assert.equal(uninst.status.installed, false);
      assert.equal(uninst.status.hasLauncher, false);
      const afterHooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
      assert.equal(afterHooks.hooks.PreToolUse.length, 1);
      assert.equal(afterHooks.hooks.PreToolUse[0].hooks[0].command, 'echo user-hook');
      assert.equal(afterHooks.hooks.SessionEnd, undefined);
    } finally {
      fs.rmSync(codexDir, { recursive: true, force: true });
    }
  });

  await t.test('config.toml patching and restoration works across all 5 scenarios without clobbering user edits', () => {
    const integrationsDir = path.join(__dirname, '..', 'integrations');

    // Scenario A: config.toml 不存在 → 安裝建立 → 移除刪除
    {
      const codexDir = makeTempDir('wiki-toml-a-');
      try {
        const tomlPath = path.join(codexDir, 'config.toml');
        const res = installer.installCodexBridge({
          codexDir, integrationsDir, platform: 'win32', enableConfigToml: true,
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(res.ok, true);
        assert.equal(res.configTomlModified, true);
        assert.equal(installer.hasCodexHooksEnabled(fs.readFileSync(tomlPath, 'utf8')), true);

        const uninst = installer.uninstallCodexBridge({
          codexDir, integrationsDir, platform: 'win32',
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(uninst.configTomlRestored, true);
        assert.equal(fs.existsSync(tomlPath), false);
      } finally {
        fs.rmSync(codexDir, { recursive: true, force: true });
      }
    }

    // Scenario B: 已有 config.toml（無 [features]）→ 安裝附加區塊 → 使用者後續新增模型設定 → 移除只刪區塊不覆蓋使用者設定
    {
      const codexDir = makeTempDir('wiki-toml-b-');
      try {
        const tomlPath = path.join(codexDir, 'config.toml');
        fs.writeFileSync(tomlPath, 'model = "gpt-5.4"\n', 'utf8');

        installer.installCodexBridge({
          codexDir, integrationsDir, platform: 'win32', enableConfigToml: true,
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(fs.existsSync(path.join(codexDir, 'config.toml.wiki-wiki.bak')), true);
        // 模擬使用者安裝後又新增了自己的設定
        fs.appendFileSync(tomlPath, 'approval_policy = "on-request"\n', 'utf8');

        const uninst = installer.uninstallCodexBridge({
          codexDir, integrationsDir, platform: 'win32',
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(uninst.configTomlRestored, true);
        const finalToml = fs.readFileSync(tomlPath, 'utf8');
        assert.ok(finalToml.includes('model = "gpt-5.4"'));
        assert.ok(finalToml.includes('approval_policy = "on-request"'));
        assert.equal(installer.hasCodexHooksEnabled(finalToml), false);
      } finally {
        fs.rmSync(codexDir, { recursive: true, force: true });
      }
    }

    // Scenario C: 已有 [features] 但無 codex_hooks → 插入單行 → 移除只刪該行
    {
      const codexDir = makeTempDir('wiki-toml-c-');
      try {
        const tomlPath = path.join(codexDir, 'config.toml');
        fs.writeFileSync(tomlPath, '[features]\nweb_search = true\n', 'utf8');
        installer.installCodexBridge({
          codexDir, integrationsDir, platform: 'win32', enableConfigToml: true,
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(installer.hasCodexHooksEnabled(fs.readFileSync(tomlPath, 'utf8')), true);

        installer.uninstallCodexBridge({
          codexDir, integrationsDir, platform: 'win32',
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        const finalToml = fs.readFileSync(tomlPath, 'utf8');
        assert.ok(finalToml.includes('web_search = true'));
        assert.equal(installer.hasCodexHooksEnabled(finalToml), false);
      } finally {
        fs.rmSync(codexDir, { recursive: true, force: true });
      }
    }

    // Scenario D: 已有 [features] codex_hooks = false → 改為 true → 移除還原回 false
    {
      const codexDir = makeTempDir('wiki-toml-d-');
      try {
        const tomlPath = path.join(codexDir, 'config.toml');
        fs.writeFileSync(tomlPath, '[features]\ncodex_hooks = false\n', 'utf8');
        installer.installCodexBridge({
          codexDir, integrationsDir, platform: 'win32', enableConfigToml: true,
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(installer.hasCodexHooksEnabled(fs.readFileSync(tomlPath, 'utf8')), true);

        installer.uninstallCodexBridge({
          codexDir, integrationsDir, platform: 'win32',
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        const finalToml = fs.readFileSync(tomlPath, 'utf8');
        assert.ok(/codex_hooks\s*=\s*false/.test(finalToml));
        assert.equal(installer.hasCodexHooksEnabled(finalToml), false);
      } finally {
        fs.rmSync(codexDir, { recursive: true, force: true });
      }
    }

    // Scenario E: 使用者原本就已啟用 codex_hooks = true → 安裝與移除皆不動原設定
    {
      const codexDir = makeTempDir('wiki-toml-e-');
      try {
        const tomlPath = path.join(codexDir, 'config.toml');
        const original = '[features]\ncodex_hooks = true\n';
        fs.writeFileSync(tomlPath, original, 'utf8');
        const res = installer.installCodexBridge({
          codexDir, integrationsDir, platform: 'win32', enableConfigToml: true,
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(res.configTomlModified, false);

        const uninst = installer.uninstallCodexBridge({
          codexDir, integrationsDir, platform: 'win32',
          whichNodeFn: () => null, bundledScannerFn: () => null
        });
        assert.equal(uninst.configTomlRestored, false);
        assert.equal(fs.readFileSync(tomlPath, 'utf8'), original);
      } finally {
        fs.rmSync(codexDir, { recursive: true, force: true });
      }
    }

    // Scenario F: 新版 Codex 已原生啟用 [hooks.state.*] trusted_hash 且內含 NODE_REPL_NODE_PATH
    {
      const codexDir = makeTempDir('wiki-toml-f-');
      try {
        const fakeCodexNode = path.join(codexDir, 'codex-node.exe');
        fs.writeFileSync(fakeCodexNode, 'mock', 'utf8');
        const tomlPath = path.join(codexDir, 'config.toml');
        const modernToml = [
          'model = "gpt-6.2-sol"',
          '[mcp_servers.node_repl.env]',
          `NODE_REPL_NODE_PATH = '${fakeCodexNode}'`,
          '[hooks.state.\'C:\\Users\\demo\\.codex\\hooks.json:pre_tool_use:0:0\']',
          'trusted_hash = "sha256:0947d9f5cb0aa6ce9cfcc8f84b0f140d9e7206f26304503495c4063e23e8a729"',
          ''
        ].join('\n');
        fs.writeFileSync(tomlPath, modernToml, 'utf8');

        const status = installer.getCodexBridgeStatus({
          codexDir, integrationsDir, platform: 'win32',
          whichNodeFn: () => null
        });
        assert.equal(status.hasTrustedHooksState, true);
        assert.equal(status.hooksEffectivelyEnabled, true);
        assert.equal(status.runtime.source, 'bundled');
        assert.equal(status.runtime.nodePath, fakeCodexNode);

        // 安裝時不需多餘寫入舊版 codex_hooks = true
        const res = installer.installCodexBridge({
          codexDir, integrationsDir, platform: 'win32', enableConfigToml: true,
          whichNodeFn: () => null
        });
        assert.equal(res.ok, true);
        assert.equal(res.configTomlModified, false);
        assert.equal(fs.readFileSync(tomlPath, 'utf8'), modernToml);
      } finally {
        fs.rmSync(codexDir, { recursive: true, force: true });
      }
    }
  });
});
