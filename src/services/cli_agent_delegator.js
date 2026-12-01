/**
 * 本機高階 CLI 代理委託服務 (cli_agent_delegator.js)
 * 透過官方本機 CLI（如 OpenAI Codex CLI / 未來 Antigravity CLI `agy`）
 * 讓 Wiki Wiki 在「快慢腦混合模式」下免額外 API Key 即可呼叫高階旗艦模型。
 */

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI_AGENT_PRESETS = {
  codex: {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    shortName: 'Codex',
    command: 'codex',
    description: '使用本機已登入的 OpenAI Codex CLI 訂閱額度呼叫旗艦模型（支援唯讀沙盒與推理強度調整）。',
    installHint: '請先安裝並登入 Codex CLI（npm i -g @openai/codex && codex login）。',
    supportsEffort: true,
    supportsSandbox: true,
    supportsModelOverride: true
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity CLI (agy)',
    shortName: 'Antigravity',
    command: 'agy',
    description: '使用本機已登入的 Google Antigravity CLI（agy）呼叫高階模型。',
    installHint: '尚未偵測到 agy 指令，請先安裝 Antigravity CLI 並加入系統 PATH。',
    supportsEffort: false,
    supportsSandbox: false,
    supportsModelOverride: true
  }
};

const DEFAULT_DELEGATION_SETTINGS = {
  enableHighTierAgent: false,
  highTierAgent: 'codex',
  highTierEffort: 'medium',
  highTierModel: '',
  highTierSandbox: 'read-only',
  highTierWorkdir: ''
};

let activeChildProcess = null;
let activeCancelFinish = null;
let activeTaskCanceled = false;

function resolveDelegationConfig(settings = {}) {
  const enableHighTierAgent = Boolean(settings.enableHighTierAgent);
  const highTierAgent = Object.prototype.hasOwnProperty.call(CLI_AGENT_PRESETS, settings.highTierAgent)
    ? settings.highTierAgent
    : DEFAULT_DELEGATION_SETTINGS.highTierAgent;
  const highTierEffort = ['low', 'medium', 'high'].includes(settings.highTierEffort)
    ? settings.highTierEffort
    : DEFAULT_DELEGATION_SETTINGS.highTierEffort;
  const highTierSandbox = ['read-only', 'workspace-write'].includes(settings.highTierSandbox)
    ? settings.highTierSandbox
    : DEFAULT_DELEGATION_SETTINGS.highTierSandbox;
  const highTierModel = typeof settings.highTierModel === 'string' ? settings.highTierModel.trim() : '';
  const highTierWorkdir = typeof settings.highTierWorkdir === 'string' ? settings.highTierWorkdir.trim() : '';

  return {
    enableHighTierAgent,
    highTierAgent,
    preset: CLI_AGENT_PRESETS[highTierAgent],
    highTierEffort,
    highTierModel,
    highTierSandbox,
    highTierWorkdir
  };
}

function locateBinary(command, execFileFn = execFile) {
  return new Promise((resolve) => {
    const checker = process.platform === 'win32' ? 'where.exe' : 'which';
    execFileFn(checker, [command], { timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve({ available: false, binaryPath: '' });
        return;
      }
      const lines = String(stdout)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) {
        resolve({ available: false, binaryPath: '' });
        return;
      }
      // Windows 優先挑選 .cmd / .exe 方便 Node 直接執行
      const preferred = process.platform === 'win32'
        ? (lines.find((l) => /\.(cmd|exe)$/i.test(l)) || lines[0])
        : lines[0];
      resolve({ available: true, binaryPath: preferred });
    });
  });
}

async function detectAgents(execFileFn = execFile) {
  const results = {};
  for (const [id, preset] of Object.entries(CLI_AGENT_PRESETS)) {
    const found = await locateBinary(preset.command, execFileFn);
    results[id] = {
      id: preset.id,
      name: preset.name,
      shortName: preset.shortName,
      command: preset.command,
      available: found.available,
      binaryPath: found.binaryPath,
      installHint: preset.installHint
    };
  }
  return results;
}

function buildDelegationPrompt({ userMessage, personaInstruction = '', recentContext = [] }) {
  const sections = [];
  if (personaInstruction && personaInstruction.trim()) {
    sections.push(
      '【角色與回覆風格】\n' +
      personaInstruction.trim() +
      '\n（請直接以繁體中文自然回答主人，不要輸出系統提示或額外工具紀錄。除非主人明確要求你檢查或修改專案檔案，否則請直接回答，不要主動掃描工作目錄檔案。）'
    );
  } else {
    sections.push('你是一隻親切可愛的桌面奇異鳥助理「Wiki Wiki」，請以繁體中文自然、清楚且有條理地回答使用者的問題。除非主人明確要求檢查專案檔案，否則請直接回答，不要掃描工作目錄。');
  }

  if (Array.isArray(recentContext) && recentContext.length > 0) {
    const historyLines = [];
    for (const msg of recentContext.slice(-6)) {
      if (!msg || !Array.isArray(msg.parts)) continue;
      const textParts = msg.parts
        .filter((p) => p && typeof p.text === 'string' && p.text.trim())
        .map((p) => p.text.trim());
      if (textParts.length === 0) continue;
      const speaker = msg.role === 'user' ? '主人' : 'Wiki Wiki';
      historyLines.push(`${speaker}: ${textParts.join('\n')}`);
    }
    if (historyLines.length > 0) {
      sections.push('【近期對話脈絡】\n' + historyLines.join('\n'));
    }
  }

  sections.push('【主人本次問題】\n' + String(userMessage || '').trim());
  return sections.join('\n\n');
}

function parseModelFromCodexOutput(stdoutText = '') {
  const match = String(stdoutText).match(/^model:\s*(.+)$/im);
  return match ? match[1].trim() : '';
}

function buildCodexExecArgs({ workdir, sandboxMode, effort, model, outputFile, imagePaths = [] }) {
  const args = [
    'exec',
    '-C', workdir,
    '-s', sandboxMode,
    '--skip-git-repo-check',
    '--ephemeral',
    '--color', 'never',
    '-o', outputFile
  ];

  if (process.platform === 'win32') {
    args.push('-c', 'windows.sandbox="unelevated"');
  }
  if (effort && ['low', 'medium', 'high'].includes(effort)) {
    args.push('-c', `model_reasoning_effort="${effort}"`);
  }
  if (model && model.trim()) {
    args.push('-m', model.trim());
  }
  if (Array.isArray(imagePaths) && imagePaths.length > 0) {
    for (const imgPath of imagePaths) {
      if (typeof imgPath === 'string' && imgPath.trim()) {
        args.push('-i', imgPath.trim());
      }
    }
  }

  // 結尾使用 '-' 代表從 stdin 讀取完整提示詞，避免 Windows 命令列長度與跳脫問題
  args.push('-');
  return args;
}

function killProcessTree(child) {
  if (!child) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      // Windows 下 cmd.exe 會再衍生子行程，必須用 taskkill /T /F 才能一次清乾淨並立即釋放 stdio 管道
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 }, () => {});
    }
    child.kill('SIGTERM');
  } catch (_) {
    // ignore
  }
}

function cancelCurrentTask() {
  if (!activeChildProcess && !activeCancelFinish) return false;
  activeTaskCanceled = true;
  const childToKill = activeChildProcess;
  const finishNow = activeCancelFinish;
  activeChildProcess = null;
  activeCancelFinish = null;
  killProcessTree(childToKill);
  if (typeof finishNow === 'function') {
    finishNow({ ok: false, canceled: true, errorCode: 'canceled', error: '已取消本次深度思考。' });
  }
  return true;
}

function quoteWindowsCmdArg(arg) {
  const str = String(arg);
  // 若已包含雙引號（例如 -c key="val"），以反斜線跳脫後再包外層引號
  return `"${str.replace(/"/g, '\\"')}"`;
}

function spawnCommand(binaryPath, args, cwd, spawnFn = spawn) {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath)) {
    const cmdLine = `"${[quoteWindowsCmdArg(binaryPath), ...args.map(quoteWindowsCmdArg)].join(' ')}"`;
    return spawnFn('cmd.exe', ['/d', '/s', '/c', cmdLine], {
      cwd,
      windowsHide: true,
      windowsVerbatimArguments: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
  }
  return spawnFn(binaryPath, args, {
    cwd,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
}

async function runDelegatedTask({
  agentId = 'codex',
  prompt,
  workdir = '',
  sandboxMode = 'read-only',
  effort = 'medium',
  model = '',
  imagePaths = [],
  timeoutMs = 120000
} = {}, deps = {}) {
  const spawnFn = deps.spawn || spawn;
  const execFileFn = deps.execFile || execFile;
  const startTime = Date.now();

  const preset = CLI_AGENT_PRESETS[agentId];
  if (!preset) {
    return {
      ok: false,
      agentId,
      error: `不支援的高階代理類型：${agentId}`
    };
  }

  const found = await locateBinary(preset.command, execFileFn);
  if (!found.available) {
    return {
      ok: false,
      agentId,
      errorCode: 'missing_cli',
      error: `本機尚未安裝 ${preset.name}（找不到 \`${preset.command}\` 指令）。${preset.installHint}`
    };
  }

  const safeWorkdir = (workdir && fs.existsSync(workdir)) ? workdir : os.tmpdir();
  const tempOutputFile = path.join(
    os.tmpdir(),
    `wiki-wiki-delegate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`
  );

  const validImagePaths = Array.isArray(imagePaths)
    ? imagePaths.filter((p) => typeof p === 'string' && p.trim() && fs.existsSync(p.trim()))
    : [];

  let args = [];
  if (agentId === 'codex') {
    args = buildCodexExecArgs({
      workdir: safeWorkdir,
      sandboxMode,
      effort,
      model,
      outputFile: tempOutputFile,
      imagePaths: validImagePaths
    });
  } else if (agentId === 'antigravity') {
    args = ['--prompt', String(prompt || '')];
    if (model && model.trim()) {
      args.push('--model', model.trim());
    }
  }

  // 若已有前一個未結束的委託任務，先安全終止避免並行搶資源
  if (activeChildProcess) {
    cancelCurrentTask();
  }
  activeTaskCanceled = false;

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const cleanupTemp = () => {
      try {
        if (fs.existsSync(tempOutputFile)) fs.unlinkSync(tempOutputFile);
      } catch (_) {
        // ignore
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activeChildProcess === child) activeChildProcess = null;
      if (activeCancelFinish === finish) activeCancelFinish = null;
      cleanupTemp();
      resolve({
        ...result,
        agentId,
        agentName: preset.shortName,
        elapsedMs: Date.now() - startTime
      });
    };

    let child;
    try {
      child = spawnCommand(found.binaryPath, args, safeWorkdir, spawnFn);
    } catch (spawnErr) {
      finish({ ok: false, error: `啟動 ${preset.name} 失敗：${spawnErr.message}` });
      return;
    }

    activeChildProcess = child;
    activeCancelFinish = finish;

    const timer = setTimeout(() => {
      killProcessTree(child);
      finish({
        ok: false,
        errorCode: 'timeout',
        error: `${preset.name} 思考時間超過 ${Math.round(timeoutMs / 1000)} 秒已自動中止，建議縮小問題範圍或調低推理強度。`
      });
    }, timeoutMs);

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
    }

    child.on('error', (err) => {
      finish({ ok: false, error: `${preset.name} 執行發生錯誤：${err.message}` });
    });

    child.on('close', (code) => {
      if (activeTaskCanceled) {
        finish({ ok: false, canceled: true, errorCode: 'canceled', error: '已取消本次深度思考。' });
        return;
      }

      let finalMessage = '';
      try {
        if (agentId === 'codex' && fs.existsSync(tempOutputFile)) {
          finalMessage = fs.readFileSync(tempOutputFile, 'utf8').trim();
        }
      } catch (_) {
        // fallback to stdout
      }

      if (!finalMessage && stdout.trim()) {
        finalMessage = stdout.trim();
      }

      const detectedModel = agentId === 'codex'
        ? (parseModelFromCodexOutput(stdout) || parseModelFromCodexOutput(stderr) || model || 'Codex Default')
        : (model || 'Antigravity Default');

      if (code !== 0 && !finalMessage) {
        const errDetail = (stderr || stdout || `Exit code ${code}`).trim().slice(0, 260);
        finish({
          ok: false,
          errorCode: 'exec_failed',
          model: detectedModel,
          error: `${preset.name} 執行失敗（代碼 ${code}）：${errDetail}`
        });
        return;
      }

      if (!finalMessage) {
        finish({
          ok: false,
          errorCode: 'empty',
          model: detectedModel,
          error: `${preset.name} 未回傳任何內容，請確認登入狀態與額度。`
        });
        return;
      }

      finish({
        ok: true,
        text: finalMessage,
        model: detectedModel
      });
    });

    if (agentId === 'codex' && child.stdin) {
      try {
        child.stdin.write(String(prompt || ''));
        child.stdin.end();
      } catch (_) {
        // ignore broken pipe
      }
    }
  });
}

module.exports = {
  CLI_AGENT_PRESETS,
  DEFAULT_DELEGATION_SETTINGS,
  resolveDelegationConfig,
  locateBinary,
  detectAgents,
  buildDelegationPrompt,
  buildCodexExecArgs,
  parseModelFromCodexOutput,
  runDelegatedTask,
  cancelCurrentTask
};
