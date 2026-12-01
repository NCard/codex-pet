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
    const res = await delegator.runDelegatedTask(
      { agentId: 'antigravity', prompt: 'hello' },
      { execFile: fakeExecFile }
    );
    assert.equal(res.ok, false);
    assert.match(res.error, /尚未安裝/);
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
});
