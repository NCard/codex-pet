const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const delegator = require('../src/services/cli_agent_delegator');

test('CLI Agent Delegator Unit Tests', async (t) => {
  await t.test('resolveDelegationConfig applies safe defaults and sanitizes invalid values', () => {
    const def = delegator.resolveDelegationConfig({});
    assert.equal(def.enableHighTierAgent, false);
    assert.equal(def.highTierAgent, 'codex');
    assert.equal(def.highTierEffort, 'medium');
    assert.equal(def.highTierSandbox, 'read-only');
    assert.equal(def.highTierModel, '');

    const sanitized = delegator.resolveDelegationConfig({
      enableHighTierAgent: true,
      highTierAgent: 'unknown-cli',
      highTierEffort: 'extreme',
      highTierSandbox: 'danger-full-access',
      highTierModel: '  gpt-6-luna  ',
      highTierWorkdir: '  D:\\work  '
    });
    assert.equal(sanitized.enableHighTierAgent, true);
    assert.equal(sanitized.highTierAgent, 'codex');
    assert.equal(sanitized.highTierEffort, 'medium');
    assert.equal(sanitized.highTierSandbox, 'read-only');
    assert.equal(sanitized.highTierModel, 'gpt-6-luna');
    assert.equal(sanitized.highTierWorkdir, 'D:\\work');
  });

  await t.test('buildDelegationPrompt includes persona, recent conversation context, and user question', () => {
    const prompt = delegator.buildDelegationPrompt({
      userMessage: '幫我分析這兩個方案的優缺點',
      personaInstruction: '傲嬌但可靠的小奇異鳥',
      recentContext: [
        { role: 'user', parts: [{ text: '嗨' }] },
        { role: 'model', parts: [{ text: '哼，有什麼事快說！' }] }
      ]
    });
    assert.match(prompt, /傲嬌但可靠的小奇異鳥/);
    assert.match(prompt, /主人: 嗨/);
    assert.match(prompt, /Wiki Wiki: 哼，有什麼事快說！/);
    assert.match(prompt, /幫我分析這兩個方案的優缺點/);
  });

  await t.test('buildCodexExecArgs builds safe ephemeral non-interactive arguments with stdin "-"', () => {
    const args = delegator.buildCodexExecArgs({
      workdir: 'C:\\tmp',
      sandboxMode: 'read-only',
      effort: 'high',
      model: 'gpt-6-luna',
      outputFile: 'C:\\tmp\\out.txt',
      imagePaths: ['C:\\tmp\\shot1.png']
    });
    assert.equal(args[0], 'exec');
    assert.ok(args.includes('--ephemeral'));
    assert.ok(args.includes('--skip-git-repo-check'));
    assert.ok(args.includes('read-only'));
    assert.ok(args.includes('-o'));
    assert.ok(args.includes('C:\\tmp\\out.txt'));
    assert.ok(args.includes('model_reasoning_effort="high"'));
    assert.ok(args.includes('-m'));
    assert.ok(args.includes('gpt-6-luna'));
    assert.ok(args.includes('-i'));
    assert.ok(args.includes('C:\\tmp\\shot1.png'));
    assert.equal(args[args.length - 1], '-');
  });

  await t.test('parseModelFromCodexOutput extracts model id cleanly', () => {
    const banner = 'OpenAI Codex v0.172.0\n--------\nworkdir: C:\\tmp\nmodel: gpt-6-luna\nprovider: openai';
    assert.equal(delegator.parseModelFromCodexOutput(banner), 'gpt-6-luna');
    assert.equal(delegator.parseModelFromCodexOutput('no model line'), '');
  });

  await t.test('runDelegatedTask returns helpful error when binary is missing', async () => {
    const fakeExecFile = (_bin, _args, _opts, cb) => cb(new Error('not found'), '');
    const emptyFs = { existsSync: () => false, readdirSync: () => [] };
    const res = await delegator.runDelegatedTask(
      { agentId: 'antigravity', prompt: 'hello' },
      { execFile: fakeExecFile, fs: emptyFs, env: {}, homedir: 'C:\\Users\\demo' }
    );
    assert.equal(res.ok, false);
    assert.match(res.error, /尚未安裝/);
  });

  await t.test('locateAgentBinary prioritizes custom path, env var, desktop app, IDE extension, and MSIX Store app', async () => {
    const failExec = (_bin, _args, _opts, cb) => cb(new Error('not found'), '');
    const makeMockFs = (existingFiles, dirEntries = {}) => ({
      existsSync: (p) => existingFiles.includes(p) || Object.prototype.hasOwnProperty.call(dirEntries, p),
      statSync: (p) => ({ isFile: () => existingFiles.includes(p) }),
      readdirSync: (p) => dirEntries[p] || []
    });

    // 1. Custom path wins over everything
    const customFile = 'D:\\MyTools\\codex.exe';
    const rCustom = await delegator.locateAgentBinary('codex', {
      customPath: customFile,
      execFile: failExec,
      fs: makeMockFs([customFile]),
      env: {},
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rCustom.available, true);
    assert.equal(rCustom.binaryPath, customFile);
    assert.equal(rCustom.source, 'custom');

    // 2. CODEX_CLI_PATH env var
    const envFile = 'C:\\Custom\\codex.exe';
    const rEnv = await delegator.locateAgentBinary('codex', {
      execFile: failExec,
      fs: makeMockFs([envFile]),
      env: { CODEX_CLI_PATH: envFile },
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rEnv.available, true);
    assert.equal(rEnv.binaryPath, envFile);
    assert.equal(rEnv.source, 'env');

    // 3. Standalone Codex Desktop app under LOCALAPPDATA
    const desktopFile = 'C:\\Users\\demo\\AppData\\Local\\Programs\\OpenAI\\Codex\\resources\\codex.exe';
    const rDesktop = await delegator.locateAgentBinary('codex', {
      execFile: failExec,
      fs: makeMockFs([desktopFile]),
      env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' },
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rDesktop.available, true);
    assert.equal(rDesktop.binaryPath, desktopFile);
    assert.equal(rDesktop.source, 'desktop');

    // 4. Antigravity Desktop / CLI paths under LOCALAPPDATA and ~/.gemini/bin
    const agyDesktopFile = 'C:\\Users\\demo\\AppData\\Local\\Programs\\Antigravity\\bin\\agy.cmd';
    const rAgyDesktop = await delegator.locateAgentBinary('antigravity', {
      execFile: failExec,
      fs: makeMockFs([agyDesktopFile]),
      env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' },
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rAgyDesktop.available, true);
    assert.equal(rAgyDesktop.binaryPath, agyDesktopFile);
    assert.equal(rAgyDesktop.source, 'desktop');

    const agyLocalBin = 'C:\\Users\\demo\\AppData\\Local\\agy\\bin\\agy.exe';
    const rAgyLocal = await delegator.locateAgentBinary('antigravity', {
      execFile: failExec,
      fs: makeMockFs([agyLocalBin]),
      env: { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' },
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rAgyLocal.available, true);
    assert.equal(rAgyLocal.binaryPath, agyLocalBin);

    const agyGeminiBin = 'C:\\Users\\demo\\.gemini\\bin\\agy.exe';
    const rAgyGemini = await delegator.locateAgentBinary('antigravity', {
      execFile: failExec,
      fs: makeMockFs([agyGeminiBin]),
      env: {},
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rAgyGemini.available, true);
    assert.equal(rAgyGemini.binaryPath, agyGeminiBin);

    // 5. VS Code Codex extension (picks newest version)
    const extRoot = 'C:\\Users\\demo\\.vscode\\extensions';
    const oldBin = `${extRoot}\\openai.chatgpt-0.4.10\\bin\\windows-x86_64\\codex.exe`;
    const newBin = `${extRoot}\\openai.chatgpt-0.5.2\\bin\\windows-x86_64\\codex.exe`;
    const rExt = await delegator.locateAgentBinary('codex', {
      execFile: failExec,
      fs: makeMockFs([oldBin, newBin], { [extRoot]: ['openai.chatgpt-0.4.10', 'openai.chatgpt-0.5.2'] }),
      env: {},
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rExt.available, true);
    assert.equal(rExt.binaryPath, newBin);
    assert.equal(rExt.source, 'ide_extension');

    // 6. Microsoft Store MSIX Codex Desktop (executable)
    const msixRoot = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0.0_x64__abc';
    const msixBin = `${msixRoot}\\app\\resources\\codex.exe`;
    const msixExecOk = (bin, args, _opts, cb) => {
      if (bin === 'powershell.exe') return cb(null, `${msixRoot}\r\n`);
      if (bin === msixBin && args.includes('--version')) return cb(null, 'codex 1.0.0');
      return cb(new Error('not found'), '');
    };
    const rMsixOk = await delegator.locateAgentBinary('codex', {
      execFile: msixExecOk,
      fs: makeMockFs([msixBin]),
      env: {},
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rMsixOk.available, true);
    assert.equal(rMsixOk.binaryPath, msixBin);
    assert.equal(rMsixOk.source, 'msix_desktop');

    // 7. Microsoft Store MSIX Codex Desktop (blocked by WindowsApps ACL -> helpful warning)
    const msixExecBlocked = (bin, _args, _opts, cb) => {
      if (bin === 'powershell.exe') return cb(null, `${msixRoot}\r\n`);
      return cb(new Error('EACCES'), '');
    };
    const rMsixBlocked = await delegator.locateAgentBinary('codex', {
      execFile: msixExecBlocked,
      fs: makeMockFs([msixBin]),
      env: {},
      platform: 'win32',
      homedir: 'C:\\Users\\demo'
    });
    assert.equal(rMsixBlocked.available, false);
    assert.match(rMsixBlocked.warning, /WindowsApps/);
  });

  await t.test('runDelegatedTask reads clean final output file and parses model from stdout', async () => {
    const fakeExecFile = (_bin, _args, _opts, cb) => cb(null, 'C:\\Program Files\\nodejs\\codex.cmd\r\n');
    let writtenStdin = '';

    const fakeSpawn = (_cmd, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = {
        write: (chunk) => { writtenStdin += chunk; },
        end: () => {}
      };
      child.kill = () => {};

      const oIdx = args.indexOf('-o');
      let outPath = oIdx >= 0 ? args[oIdx + 1] : null;
      if (!outPath) {
        const joined = args.join(' ');
        const m = joined.match(/"-o"\s+"([^"]+)"/);
        if (m) outPath = m[1];
      }

      setTimeout(() => {
        child.stdout.emit('data', Buffer.from('model: gpt-6-luna\n'));
        if (outPath) {
          fs.writeFileSync(outPath, '這是來自高階模型的完整分析回覆！', 'utf8');
        }
        child.emit('close', 0);
      }, 10);

      return child;
    };

    const res = await delegator.runDelegatedTask(
      { agentId: 'codex', prompt: '請分析架構', effort: 'high' },
      { execFile: fakeExecFile, spawn: fakeSpawn }
    );

    assert.equal(res.ok, true);
    assert.equal(res.text, '這是來自高階模型的完整分析回覆！');
    assert.equal(res.model, 'gpt-6-luna');
    assert.equal(res.agentName, 'Codex');
    assert.equal(writtenStdin, '請分析架構');
  });

  await t.test('extractUnsupportedCodexModel, getFallbackCodexModel, and auto-fallback retry on unsupported model', async () => {
    assert.equal(
      delegator.extractUnsupportedCodexModel("ERROR: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account."),
      'gpt-6.3-astra'
    );
    assert.equal(delegator.getFallbackCodexModel('gpt-6.3-astra'), 'gpt-6.2-sol');
    assert.equal(delegator.getFallbackCodexModel('gpt-6.2-sol'), 'gpt-6.2-astra');

    const hint = delegator.buildCliErrorHint("ERROR: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.", 'codex');
    assert.match(hint, /gpt-6\.2-sol/);

    const fakeExecFile = (_bin, _args, _opts, cb) => cb(null, 'C:\\Program Files\\nodejs\\codex.cmd\r\n');
    let callCount = 0;
    const seenArgs = [];

    const fakeSpawn = (_cmd, args) => {
      callCount++;
      seenArgs.push(args.join(' '));
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { write: () => {}, end: () => {} };
      child.kill = () => {};

      const joined = args.join(' ');
      const m = joined.match(/"-o"\s+"([^"]+)"/);
      const outPath = m ? m[1] : null;

      setTimeout(() => {
        if (callCount === 1) {
          child.stderr.emit('data', Buffer.from("ERROR: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.\n"));
          child.emit('close', 1);
        } else {
          child.stdout.emit('data', Buffer.from('model: gpt-6.2-sol\n'));
          if (outPath) fs.writeFileSync(outPath, '自動降級為 gpt-6.2-sol 成功！', 'utf8');
          child.emit('close', 0);
        }
      }, 10);

      return child;
    };

    const res = await delegator.runDelegatedTask(
      { agentId: 'codex', prompt: '測試自動降級' },
      { execFile: fakeExecFile, spawn: fakeSpawn }
    );
    assert.equal(callCount, 2);
    assert.equal(res.ok, true);
    assert.equal(res.model, 'gpt-6.2-sol');
    assert.equal(res.fallbackFrom, 'gpt-6.3-astra');
    assert.match(seenArgs[1], /gpt-6\.2-sol/);
  });

  await t.test('resolveDelegationConfig isolates settings independently per CLI agent (codex vs antigravity)', () => {
    const sharedSettings = {
      enableHighTierAgent: true,
      highTierAgent: 'antigravity',
      highTierModel: 'gpt-6.2-sol', // 舊欄位殘留 codex 模型
      highTierAgentConfigs: {
        codex: { model: 'gpt-6.2-sol', effort: 'high', sandbox: 'workspace-write', workdir: 'D:\\repo-a', binaryPath: 'C:\\codex.cmd' },
        antigravity: { model: '', effort: 'low', sandbox: 'read-only', workdir: 'D:\\repo-b', binaryPath: 'C:\\agy.cmd' }
      }
    };

    const agyCfg = delegator.resolveDelegationConfig(sharedSettings);
    assert.equal(agyCfg.highTierAgent, 'antigravity');
    assert.equal(agyCfg.highTierModel, ''); // 絕不能誤帶入 codex 的 gpt-6.2-sol
    assert.equal(agyCfg.highTierEffort, 'low');
    assert.equal(agyCfg.highTierSandbox, 'read-only');
    assert.equal(agyCfg.highTierWorkdir, 'D:\\repo-b');
    assert.equal(agyCfg.highTierBinaryPath, 'C:\\agy.cmd');

    const codexCfg = delegator.resolveDelegationConfig({ ...sharedSettings, highTierAgent: 'codex' });
    assert.equal(codexCfg.highTierAgent, 'codex');
    assert.equal(codexCfg.highTierModel, 'gpt-6.2-sol');
    assert.equal(codexCfg.highTierEffort, 'high');
    assert.equal(codexCfg.highTierSandbox, 'workspace-write');
    assert.equal(codexCfg.highTierWorkdir, 'D:\\repo-a');
    assert.equal(codexCfg.highTierBinaryPath, 'C:\\codex.cmd');

    // 跨代理殘留的不相容模型（例如 antigravity 內殘留 gpt-6.2-sol 或 codex 內殘留 gemini-3.5-pro）會自動清除
    const polluted = delegator.sanitizeAgentConfigsMap({
      antigravity: { model: 'gpt-6.2-sol' },
      codex: { model: 'gemini-3.5-pro' }
    });
    assert.equal(polluted.antigravity.model, '');
    assert.equal(polluted.codex.model, '');
  });

  await t.test('parseCliProgressLine extracts Codex JSONL progress events and ignores noisy banners', () => {
    assert.equal(delegator.parseCliProgressLine('OpenAI Codex v0.172.0', 'codex'), null);
    assert.equal(delegator.parseCliProgressLine('--------', 'codex'), null);

    const turnStart = delegator.parseCliProgressLine(JSON.stringify({ type: 'turn.started' }), 'codex');
    assert.equal(turnStart.phase, 'thinking');

    const reasoning = delegator.parseCliProgressLine(
      JSON.stringify({ type: 'item.completed', item: { type: 'reasoning', text: '**檢查 LOG_DB.csv 編碼與 NUL 字元**\n細節...' } }),
      'codex'
    );
    assert.equal(reasoning.icon, '🧠');
    assert.match(reasoning.label, /檢查 LOG_DB\.csv/);

    const cmdStart = delegator.parseCliProgressLine(
      JSON.stringify({ type: 'item.started', item: { type: 'command_execution', command: 'powershell -Command "python clean.py"' } }),
      'codex'
    );
    assert.equal(cmdStart.icon, '⚙️');
    assert.match(cmdStart.label, /python clean\.py/);

    const fileEdit = delegator.parseCliProgressLine(
      JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'C:\\work\\LOG_DB.csv', kind: 'update' }] } }),
      'codex'
    );
    assert.equal(fileEdit.icon, '📝');
    assert.match(fileEdit.label, /LOG_DB\.csv/);

    const agentMsg = delegator.parseCliProgressLine(
      JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '已清理完成！' } }),
      'codex'
    );
    assert.equal(agentMsg.agentMessage, '已清理完成！');
  });

  await t.test('runDelegatedTask streams real-time progress callbacks and returns progressSteps', async () => {
    const progressEvents = [];
    const fakeSpawn = () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { write: () => {}, end: () => {} };
      child.kill = () => {};
      setTimeout(() => {
        child.stdout.emit('data', Buffer.from(
          `${JSON.stringify({ type: 'turn.started' })}\n` +
          `${JSON.stringify({ type: 'item.started', item: { type: 'command_execution', command: 'python check.py' } })}\n` +
          `${JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '清理完畢，CSV 驗證通過！' } })}\n`
        ));
        child.emit('close', 0);
      }, 15);
      return child;
    };

    const res = await delegator.runDelegatedTask(
      {
        agentId: 'codex',
        prompt: '清理 LOG_DB.csv',
        binaryPath: 'C:\\codex.exe',
        model: 'gpt-6.2-sol',
        onProgress: (ev) => progressEvents.push(ev)
      },
      {
        spawn: fakeSpawn,
        fs: { existsSync: (p) => p === 'C:\\codex.exe', statSync: () => ({ isFile: () => true }) }
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.text, '清理完畢，CSV 驗證通過！');
    assert.ok(progressEvents.length >= 3);
    assert.ok(Array.isArray(res.progressSteps) && res.progressSteps.length >= 3);
    assert.match(progressEvents[1].label, /python check\.py/);
  });
});
