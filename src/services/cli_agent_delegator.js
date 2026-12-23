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
  highTierWorkdir: '',
  highTierBinaryPaths: {}
};

let activeChildProcess = null;
let activeCancelFinish = null;
let activeTaskCanceled = false;

function sanitizeBinaryPathsMap(rawMap) {
  const clean = {};
  if (!rawMap || typeof rawMap !== 'object') return clean;
  for (const id of Object.keys(CLI_AGENT_PRESETS)) {
    const val = rawMap[id];
    if (typeof val === 'string' && val.trim()) {
      clean[id] = val.trim();
    }
  }
  return clean;
}

const CODEX_SUGGESTED_MODELS = Object.freeze([
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
  { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
  { id: 'gpt-6-astra', label: 'GPT-6 Astra' },
  { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' }
]);

function extractUnsupportedCodexModel(rawErr) {
  const m = String(rawErr || '').match(/The\s+['"`]([a-z0-9._-]+)['"`]\s+model is not supported/i)
    || String(rawErr || '').match(/Model metadata for\s+['"`]([a-z0-9._-]+)['"`]\s+not found/i);
  return m ? m[1].toLowerCase() : '';
}

function getFallbackCodexModel(failedModel) {
  const norm = String(failedModel || '').trim().toLowerCase();
  const ids = CODEX_SUGGESTED_MODELS.map((m) => m.id);
  const idx = ids.indexOf(norm);
  if (idx >= 0 && idx + 1 < ids.length) {
    return ids[idx + 1];
  }
  if (norm && norm !== 'gpt-6.2-sol') {
    return 'gpt-6.2-sol';
  }
  return '';
}

const AGENT_SUGGESTED_MODELS = Object.freeze({
  codex: CODEX_SUGGESTED_MODELS,
  antigravity: Object.freeze([
    { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro' },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' }
  ])
});

function isModelIncompatibleWithAgent(agentId, modelName) {
  const m = String(modelName || '').trim().toLowerCase();
  if (!m) return false;
  if (agentId === 'antigravity' && /^(gpt-|o[1-9]|codex)/i.test(m)) return true;
  if (agentId === 'codex' && /^gemini-/i.test(m)) return true;
  return false;
}

function sanitizeAgentConfigsMap(raw) {
  const clean = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const agentId of Object.keys(CLI_AGENT_PRESETS)) {
    const entry = raw[agentId];
    if (!entry || typeof entry !== 'object') continue;
    const rawModel = typeof entry.model === 'string' ? entry.model.trim() : '';
    clean[agentId] = {
      model: isModelIncompatibleWithAgent(agentId, rawModel) ? '' : rawModel,
      effort: ['low', 'medium', 'high'].includes(entry.effort) ? entry.effort : DEFAULT_DELEGATION_SETTINGS.highTierEffort,
      sandbox: ['read-only', 'workspace-write'].includes(entry.sandbox) ? entry.sandbox : DEFAULT_DELEGATION_SETTINGS.highTierSandbox,
      workdir: typeof entry.workdir === 'string' ? entry.workdir.trim() : '',
      binaryPath: typeof entry.binaryPath === 'string' ? entry.binaryPath.trim() : ''
    };
  }
  return clean;
}

function resolveDelegationConfig(settings = {}) {
  const enableHighTierAgent = Boolean(settings.enableHighTierAgent);
  const highTierAgent = Object.prototype.hasOwnProperty.call(CLI_AGENT_PRESETS, settings.highTierAgent)
    ? settings.highTierAgent
    : DEFAULT_DELEGATION_SETTINGS.highTierAgent;

  const highTierAgentConfigs = sanitizeAgentConfigsMap(settings.highTierAgentConfigs);
  const agentCfg = highTierAgentConfigs[highTierAgent] || null;
  const hasAnyPerAgentConfig = Object.keys(highTierAgentConfigs).length > 0;

  const fallbackEffort = ['low', 'medium', 'high'].includes(settings.highTierEffort)
    ? settings.highTierEffort
    : DEFAULT_DELEGATION_SETTINGS.highTierEffort;
  const fallbackSandbox = ['read-only', 'workspace-write'].includes(settings.highTierSandbox)
    ? settings.highTierSandbox
    : DEFAULT_DELEGATION_SETTINGS.highTierSandbox;
  const fallbackModel = typeof settings.highTierModel === 'string' ? settings.highTierModel.trim() : '';
  const fallbackWorkdir = typeof settings.highTierWorkdir === 'string' ? settings.highTierWorkdir.trim() : '';

  const highTierEffort = agentCfg
    ? agentCfg.effort
    : (hasAnyPerAgentConfig ? DEFAULT_DELEGATION_SETTINGS.highTierEffort : fallbackEffort);
  const highTierSandbox = agentCfg
    ? agentCfg.sandbox
    : (hasAnyPerAgentConfig ? DEFAULT_DELEGATION_SETTINGS.highTierSandbox : fallbackSandbox);
  const highTierModel = agentCfg
    ? agentCfg.model
    : (hasAnyPerAgentConfig ? '' : fallbackModel);
  const highTierWorkdir = agentCfg
    ? agentCfg.workdir
    : (hasAnyPerAgentConfig ? '' : fallbackWorkdir);

  const highTierBinaryPaths = sanitizeBinaryPathsMap(settings.highTierBinaryPaths);
  const directCustomPath = typeof settings.highTierBinaryPath === 'string' ? settings.highTierBinaryPath.trim() : '';
  if (directCustomPath && !highTierBinaryPaths[highTierAgent]) {
    highTierBinaryPaths[highTierAgent] = directCustomPath;
  }
  const highTierBinaryPath = (agentCfg && agentCfg.binaryPath) || highTierBinaryPaths[highTierAgent] || '';

  return {
    enableHighTierAgent,
    highTierAgent,
    preset: CLI_AGENT_PRESETS[highTierAgent],
    highTierEffort,
    highTierModel,
    highTierSandbox,
    highTierWorkdir,
    highTierBinaryPaths,
    highTierBinaryPath,
    highTierAgentConfigs
  };
}

function isExistingFile(filePath, fsModule = fs) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    if (!fsModule.existsSync(filePath)) return false;
    if (typeof fsModule.statSync === 'function') {
      return fsModule.statSync(filePath).isFile();
    }
    return true;
  } catch (_) {
    return false;
  }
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

function verifyBinaryExecutable(binaryPath, execFileFn = execFile) {
  return new Promise((resolve) => {
    if (!binaryPath) {
      resolve(false);
      return;
    }
    const isWinCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath);
    const cmd = isWinCmd ? 'cmd.exe' : binaryPath;
    const args = isWinCmd ? ['/d', '/s', '/c', `"${binaryPath}" --version`] : ['--version'];
    execFileFn(cmd, args, { timeout: 5000, windowsHide: true }, (err) => {
      resolve(!err);
    });
  });
}

function getDesktopCandidatePaths(agentId, { platform = process.platform, env = process.env, homedir = os.homedir() } = {}) {
  const candidates = [];
  const localAppData = env.LOCALAPPDATA || (homedir ? path.join(homedir, 'AppData', 'Local') : '');
  const appData = env.APPDATA || (homedir ? path.join(homedir, 'AppData', 'Roaming') : '');
  const programFiles = env.ProgramFiles || 'C:\\Program Files';

  if (agentId === 'codex') {
    if (platform === 'win32') {
      if (localAppData) {
        candidates.push(
          { path: path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'resources', 'codex.exe'), source: 'desktop', sourceLabel: 'Codex 桌面版' },
          { path: path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'), source: 'desktop', sourceLabel: 'Codex 桌面版' },
          { path: path.join(localAppData, 'Programs', 'Codex', 'resources', 'codex.exe'), source: 'desktop', sourceLabel: 'Codex 桌面版' },
          { path: path.join(localAppData, 'Programs', 'Codex', 'bin', 'codex.exe'), source: 'desktop', sourceLabel: 'Codex 桌面版' }
        );
      }
      candidates.push(
        { path: path.join(programFiles, 'OpenAI', 'Codex', 'resources', 'codex.exe'), source: 'desktop', sourceLabel: 'Codex 桌面版' },
        { path: path.join(programFiles, 'OpenAI', 'Codex', 'bin', 'codex.exe'), source: 'desktop', sourceLabel: 'Codex 桌面版' }
      );
      if (appData) {
        candidates.push(
          { path: path.join(appData, 'npm', 'codex.cmd'), source: 'npm', sourceLabel: '全域 npm' },
          { path: path.join(appData, 'npm', 'codex.exe'), source: 'npm', sourceLabel: '全域 npm' }
        );
      }
    } else if (platform === 'darwin') {
      candidates.push(
        { path: '/Applications/Codex.app/Contents/Resources/codex', source: 'desktop', sourceLabel: 'Codex 桌面版' },
        { path: '/Applications/Codex.app/Contents/MacOS/codex', source: 'desktop', sourceLabel: 'Codex 桌面版' },
        { path: '/opt/homebrew/bin/codex', source: 'path', sourceLabel: 'Homebrew CLI' },
        { path: '/usr/local/bin/codex', source: 'path', sourceLabel: '系統 CLI' }
      );
    } else {
      if (homedir) {
        candidates.push({ path: path.join(homedir, '.local', 'bin', 'codex'), source: 'path', sourceLabel: '使用者 CLI' });
      }
      candidates.push({ path: '/usr/local/bin/codex', source: 'path', sourceLabel: '系統 CLI' });
    }
  } else if (agentId === 'antigravity') {
    if (platform === 'win32') {
      if (localAppData) {
        candidates.push(
          { path: path.join(localAppData, 'agy', 'bin', 'agy.exe'), source: 'desktop', sourceLabel: 'Antigravity CLI' },
          { path: path.join(localAppData, 'agy', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity CLI' },
          { path: path.join(localAppData, 'Programs', 'Antigravity IDE', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity IDE' },
          { path: path.join(localAppData, 'Programs', 'Antigravity IDE', 'bin', 'agy.exe'), source: 'desktop', sourceLabel: 'Antigravity IDE' },
          { path: path.join(localAppData, 'Programs', 'Antigravity', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity 桌面版' },
          { path: path.join(localAppData, 'Programs', 'Antigravity', 'bin', 'agy.exe'), source: 'desktop', sourceLabel: 'Antigravity 桌面版' },
          { path: path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'app', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity 桌面版' }
        );
      }
      if (homedir) {
        candidates.push(
          { path: path.join(homedir, '.gemini', 'bin', 'agy.exe'), source: 'desktop', sourceLabel: 'Antigravity CLI' },
          { path: path.join(homedir, '.gemini', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity CLI' },
          { path: path.join(homedir, '.antigravity', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity CLI' },
          { path: path.join(homedir, '.antigravity', 'bin', 'agy.exe'), source: 'desktop', sourceLabel: 'Antigravity CLI' }
        );
      }
      candidates.push(
        { path: path.join(programFiles, 'Antigravity IDE', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity IDE' },
        { path: path.join(programFiles, 'Antigravity IDE', 'bin', 'agy.exe'), source: 'desktop', sourceLabel: 'Antigravity IDE' },
        { path: path.join(programFiles, 'Antigravity', 'bin', 'agy.cmd'), source: 'desktop', sourceLabel: 'Antigravity 桌面版' },
        { path: path.join(programFiles, 'Antigravity', 'bin', 'agy.exe'), source: 'desktop', sourceLabel: 'Antigravity 桌面版' }
      );
      if (appData) {
        candidates.push({ path: path.join(appData, 'npm', 'agy.cmd'), source: 'npm', sourceLabel: '全域 npm' });
      }
    } else if (platform === 'darwin') {
      if (homedir) {
        candidates.push({ path: path.join(homedir, '.gemini', 'bin', 'agy'), source: 'desktop', sourceLabel: 'Antigravity CLI' });
      }
      candidates.push(
        { path: '/Applications/Antigravity.app/Contents/Resources/app/bin/agy', source: 'desktop', sourceLabel: 'Antigravity 桌面版' },
        { path: '/opt/homebrew/bin/agy', source: 'path', sourceLabel: 'Homebrew CLI' },
        { path: '/usr/local/bin/agy', source: 'path', sourceLabel: '系統 CLI' }
      );
    } else {
      if (homedir) {
        candidates.push(
          { path: path.join(homedir, '.gemini', 'bin', 'agy'), source: 'desktop', sourceLabel: 'Antigravity CLI' },
          { path: path.join(homedir, '.local', 'bin', 'agy'), source: 'path', sourceLabel: '使用者 CLI' }
        );
      }
      candidates.push({ path: '/usr/local/bin/agy', source: 'path', sourceLabel: '系統 CLI' });
    }
  }

  return candidates;
}

function findCodexInIdeExtensions({ platform = process.platform, homedir = os.homedir(), fsModule = fs } = {}) {
  if (!homedir || typeof fsModule.readdirSync !== 'function') return null;
  const ideRoots = [
    { dir: path.join(homedir, '.vscode', 'extensions'), label: 'VS Code 擴充套件' },
    { dir: path.join(homedir, '.cursor', 'extensions'), label: 'Cursor 擴充套件' },
    { dir: path.join(homedir, '.antigravity', 'extensions'), label: 'Antigravity 擴充套件' },
    { dir: path.join(homedir, '.windsurf', 'extensions'), label: 'Windsurf 擴充套件' }
  ];

  const relBinaries = platform === 'win32'
    ? [
        path.join('bin', 'windows-x86_64', 'codex.exe'),
        path.join('bin', 'win32-x64', 'codex.exe'),
        path.join('bin', 'codex.exe')
      ]
    : platform === 'darwin'
      ? [
          path.join('bin', 'macos-aarch64', 'codex'),
          path.join('bin', 'macos-x86_64', 'codex'),
          path.join('bin', 'codex')
        ]
      : [
          path.join('bin', 'linux-x86_64', 'codex'),
          path.join('bin', 'codex')
        ];

  for (const root of ideRoots) {
    if (!fsModule.existsSync(root.dir)) continue;
    let entries = [];
    try {
      entries = fsModule.readdirSync(root.dir)
        .filter((name) => /^openai\.chatgpt-/i.test(String(name)))
        .sort((a, b) => String(b).localeCompare(String(a), undefined, { numeric: true, sensitivity: 'base' }));
    } catch (_) {
      continue;
    }

    for (const extDir of entries) {
      for (const rel of relBinaries) {
        const candidate = path.join(root.dir, extDir, rel);
        if (isExistingFile(candidate, fsModule)) {
          return {
            binaryPath: candidate,
            source: 'ide_extension',
            sourceLabel: root.label
          };
        }
      }
    }
  }
  return null;
}

function locateWindowsStoreCodex(execFileFn = execFile, fsModule = fs) {
  return new Promise((resolve) => {
    const psCmd = "(Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty InstallLocation)";
    execFileFn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { timeout: 6000, windowsHide: true }, async (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      const installLoc = String(stdout).trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0];
      if (!installLoc) {
        resolve(null);
        return;
      }
      const candidates = [
        path.join(installLoc, 'app', 'resources', 'codex.exe'),
        path.join(installLoc, 'resources', 'codex.exe'),
        path.join(installLoc, 'codex.exe')
      ];
      for (const candidate of candidates) {
        if (!isExistingFile(candidate, fsModule)) continue;
        const runnable = await verifyBinaryExecutable(candidate, execFileFn);
        if (runnable) {
          resolve({
            available: true,
            binaryPath: candidate,
            source: 'msix_desktop',
            sourceLabel: 'Codex 桌面版 (Store)'
          });
          return;
        }
        resolve({
          available: false,
          binaryPath: '',
          blockedPath: candidate,
          warning: '偵測到 Microsoft Store 版 Codex 桌面版，但受 WindowsApps 權限保護無法直接呼叫；建議安裝 VS Code Codex 擴充套件、執行 npm i -g @openai/codex，或於下方手動指定執行檔路徑。'
        });
        return;
      }
      resolve(null);
    });
  });
}

async function locateAgentBinary(agentId, options = {}) {
  const preset = CLI_AGENT_PRESETS[agentId];
  if (!preset) {
    return { available: false, binaryPath: '', source: '', sourceLabel: '' };
  }

  const execFileFn = options.execFile || execFile;
  const fsModule = options.fs || fs;
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const homedir = options.homedir !== undefined ? options.homedir : os.homedir();
  const customPath = typeof options.customPath === 'string' ? options.customPath.trim() : '';

  // 1. 使用者於設定頁手動指定的執行檔路徑
  if (customPath && isExistingFile(customPath, fsModule)) {
    return {
      available: true,
      binaryPath: customPath,
      source: 'custom',
      sourceLabel: '自訂路徑'
    };
  }

  // 2. 環境變數覆寫（如 CODEX_CLI_PATH / AGY_CLI_PATH）
  const envKeys = agentId === 'codex'
    ? ['CODEX_CLI_PATH']
    : ['AGY_CLI_PATH', 'ANTIGRAVITY_CLI_PATH'];
  for (const key of envKeys) {
    const envPath = typeof env[key] === 'string' ? env[key].trim() : '';
    if (envPath && isExistingFile(envPath, fsModule)) {
      return {
        available: true,
        binaryPath: envPath,
        source: 'env',
        sourceLabel: `環境變數 ${key}`
      };
    }
  }

  // 3. 系統 PATH（where.exe / which）
  const fromPath = await locateBinary(preset.command, execFileFn);
  if (fromPath.available) {
    return {
      available: true,
      binaryPath: fromPath.binaryPath,
      source: 'path',
      sourceLabel: '系統 PATH'
    };
  }

  // 4. 桌面版獨立安裝路徑 / 全域 npm 目錄
  const desktopCandidates = getDesktopCandidatePaths(agentId, { platform, env, homedir });
  for (const item of desktopCandidates) {
    if (isExistingFile(item.path, fsModule)) {
      return {
        available: true,
        binaryPath: item.path,
        source: item.source,
        sourceLabel: item.sourceLabel
      };
    }
  }

  // 5. IDE 擴充套件內建的 codex 執行檔（VS Code / Cursor / Antigravity / Windsurf）
  if (agentId === 'codex') {
    const fromIde = findCodexInIdeExtensions({ platform, homedir, fsModule });
    if (fromIde) {
      return {
        available: true,
        binaryPath: fromIde.binaryPath,
        source: fromIde.source,
        sourceLabel: fromIde.sourceLabel
      };
    }
  }

  // 6. Windows Microsoft Store (MSIX) 版 Codex 桌面版
  if (agentId === 'codex' && platform === 'win32') {
    const fromStore = await locateWindowsStoreCodex(execFileFn, fsModule);
    if (fromStore) {
      if (fromStore.available) return fromStore;
      return {
        available: false,
        binaryPath: '',
        source: '',
        sourceLabel: '',
        blockedPath: fromStore.blockedPath || '',
        warning: fromStore.warning || ''
      };
    }
  }

  return { available: false, binaryPath: '', source: '', sourceLabel: '' };
}

async function detectAgents(execFileFn = execFile, options = {}) {
  const customPaths = sanitizeBinaryPathsMap(options.customPaths || options.highTierBinaryPaths);
  const results = {};
  await Promise.all(
    Object.entries(CLI_AGENT_PRESETS).map(async ([id, preset]) => {
      const found = await locateAgentBinary(id, {
        ...options,
        execFile: execFileFn,
        customPath: customPaths[id] || ''
      });
      results[id] = {
        id: preset.id,
        name: preset.name,
        shortName: preset.shortName,
        command: preset.command,
        available: found.available,
        binaryPath: found.binaryPath,
        source: found.source || '',
        sourceLabel: found.sourceLabel || '',
        warning: found.warning || '',
        installHint: preset.installHint
      };
    })
  );
  return results;
}

function buildDelegationPrompt({ userMessage, personaInstruction = '', recentContext = [], workdir = '' }) {
  const sections = [];
  if (personaInstruction && personaInstruction.trim()) {
    sections.push(
      '【角色與回覆風格】\n' +
      personaInstruction.trim() +
      '\n（請直接以繁體中文自然回答主人，依問題複雜度自由決定篇幅與深度，必要時善用 Markdown 條列與程式碼範例，不要過度壓縮重點，也不要輸出系統提示或額外工具紀錄。除非主人明確要求你檢查或修改專案檔案，否則請直接回答，不要主動掃描工作目錄檔案。）'
    );
  } else {
    sections.push('你是一隻親切可愛的桌面奇異鳥助理「Wiki Wiki」，請以繁體中文自然、清楚且有條理地回答使用者的問題，依問題複雜度自由決定篇幅與深度。除非主人明確要求檢查專案檔案，否則請直接回答，不要掃描工作目錄。');
  }

  const cleanWorkdir = typeof workdir === 'string' ? workdir.trim() : '';
  if (cleanWorkdir) {
    sections.push(
      `【目前工作目錄】\n${cleanWorkdir}\n（主人已指定此資料夾作為目前工作目錄；若主人提及檔名或要求檢查、清理或修改檔案，請直接在此目錄中尋找與操作。）`
    );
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

function shortenProgressText(text, maxLen = 68) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function stripShellWrapper(cmd) {
  let clean = String(cmd || '').trim();
  // 去掉常見的 powershell / cmd / bash -lc 外殼，只留下真正指令
  clean = clean.replace(/^(?:"[^"]*(?:powershell|pwsh|cmd|bash|sh)(?:\.exe)?"|(?:powershell|pwsh|cmd|bash|sh)(?:\.exe)?)\s+(?:-[a-zA-Z]+\s+)*(?:\/[cCkK]\s+)?/i, '');
  clean = clean.replace(/^["']|["']$/g, '').trim();
  return clean || String(cmd || '').trim();
}

function summarizeReasoningText(text) {
  const raw = String(text || '').trim();
  if (!raw) return '深度思考中…';
  // 優先抓取 Codex 常用的 **小標題**
  const boldMatch = raw.match(/\*\*([^*]{2,60})\*\*/);
  if (boldMatch && boldMatch[1]) {
    return shortenProgressText(boldMatch[1], 60);
  }
  const firstLine = raw.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean) || raw;
  return shortenProgressText(firstLine, 60);
}

function parseCliProgressLine(line, agentId = 'codex') {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  // 1. 優先解析 Codex --json 輸出的 JSONL 結構化事件
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const ev = JSON.parse(trimmed);
      if (!ev || typeof ev !== 'object') return null;
      const evType = String(ev.type || '');
      const modelHint = typeof ev.model === 'string' ? ev.model.trim() : '';

      if (evType === 'turn.started') {
        return { phase: 'thinking', icon: '🧠', label: '開始深度思考與規劃…', modelHint };
      }
      if (evType === 'turn.completed') {
        return { phase: 'done', icon: '✨', label: '思考與執行完成', modelHint };
      }
      if (evType === 'turn.failed' || evType === 'error') {
        const msg = ev.error?.message || ev.message || '執行遇到錯誤';
        return { phase: 'error', icon: '⚠️', label: shortenProgressText(msg, 64), modelHint };
      }

      if ((evType === 'item.started' || evType === 'item.completed' || evType === 'item.updated') && ev.item && typeof ev.item === 'object') {
        const item = ev.item;
        const itemType = String(item.type || '');
        const isCompleted = evType === 'item.completed';

        if (itemType === 'reasoning') {
          const summary = summarizeReasoningText(item.text || item.summary || '');
          return { phase: 'thinking', icon: '🧠', label: `思考：${summary}`, modelHint };
        }
        if (itemType === 'command_execution') {
          const cmd = shortenProgressText(stripShellWrapper(item.command || item.cmd || ''), 56);
          if (!cmd) return null;
          if (isCompleted) {
            const ok = item.exit_code === undefined || item.exit_code === 0;
            return { phase: 'exec_done', icon: ok ? '✅' : '⚠️', label: `完成指令：${cmd}`, modelHint };
          }
          return { phase: 'exec', icon: '⚙️', label: `執行指令：${cmd}`, modelHint };
        }
        if (itemType === 'file_change') {
          const changes = Array.isArray(item.changes) ? item.changes : [];
          const names = changes
            .map((c) => (c && c.path ? path.basename(String(c.path)) : ''))
            .filter(Boolean)
            .slice(0, 3);
          const desc = names.length > 0 ? names.join(', ') : '專案檔案';
          return {
            phase: 'file',
            icon: '📝',
            label: `${isCompleted ? '已修改' : '修改中'}：${shortenProgressText(desc, 56)}`,
            modelHint
          };
        }
        if (itemType === 'mcp_tool_call') {
          const toolName = item.tool || item.name || item.server || 'MCP 工具';
          return {
            phase: 'tool',
            icon: '🔧',
            label: `${isCompleted ? '工具完成' : '呼叫工具'}：${shortenProgressText(toolName, 56)}`,
            modelHint
          };
        }
        if (itemType === 'web_search') {
          const q = shortenProgressText(item.query || '', 56);
          return { phase: 'search', icon: '🔍', label: q ? `搜尋：${q}` : '網路查詢中…', modelHint };
        }
        if (itemType === 'agent_message') {
          const msgText = typeof item.text === 'string' ? item.text.trim() : '';
          return {
            phase: 'writing',
            icon: '💬',
            label: '整理最終回覆中…',
            agentMessage: msgText,
            modelHint
          };
        }
      }
      return null;
    } catch (_) {
      // 非 JSON 行則交給下方純文字解析
    }
  }

  // 2. 純文字進度行（相容 stderr 橫幅過濾與 Antigravity 等其他 CLI）
  if (
    /^(-{4,}|OpenAI Codex v|workdir:|model:|provider:|approval:|sandbox:|reasoning effort:|reasoning summaries:|session id:|tokens used|mcp startup:|user$|codex$)/i.test(trimmed)
  ) {
    return null;
  }

  if (agentId === 'codex') {
    if (/^thinking$/i.test(trimmed)) {
      return { phase: 'thinking', icon: '🧠', label: '深度思考中…' };
    }
    const execMatch = trimmed.match(/^exec\s+(.+)$/i);
    if (execMatch) {
      return { phase: 'exec', icon: '⚙️', label: `執行指令：${shortenProgressText(stripShellWrapper(execMatch[1]), 56)}` };
    }
    return null;
  }

  // Antigravity / 其他 CLI：取有意義的狀態行
  if (trimmed.length >= 4 && trimmed.length <= 140) {
    return { phase: 'status', icon: '⚡', label: shortenProgressText(trimmed, 60) };
  }
  return null;
}

function buildCodexExecArgs({ workdir, sandboxMode, effort, model, outputFile, imagePaths = [] }) {
  const args = [
    'exec',
    '-C', workdir,
    '-s', sandboxMode,
    '--skip-git-repo-check',
    '--ephemeral',
    '--json',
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
  binaryPath = '',
  imagePaths = [],
  timeoutMs = 120000,
  onProgress = null,
  _fallbackAttempted = false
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

  const found = await locateAgentBinary(agentId, {
    customPath: binaryPath,
    execFile: execFileFn,
    fs: deps.fs,
    env: deps.env,
    platform: deps.platform,
    homedir: deps.homedir
  });
  if (!found.available) {
    return {
      ok: false,
      agentId,
      errorCode: 'missing_cli',
      error: found.warning || `本機尚未安裝 ${preset.name}（找不到 \`${preset.command}\` 指令）。${preset.installHint}`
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
    let stdoutLineBuf = '';
    let stderrLineBuf = '';
    let lastAgentMessage = '';
    let streamedModel = '';
    const progressSteps = [];
    let settled = false;

    const emitProgress = (evt) => {
      if (!evt || !evt.label) return;
      if (evt.modelHint && !streamedModel) streamedModel = evt.modelHint;
      if (evt.agentMessage) lastAgentMessage = evt.agentMessage;
      const last = progressSteps[progressSteps.length - 1];
      if (!last || last.label !== evt.label) {
        progressSteps.push({
          phase: evt.phase || 'status',
          icon: evt.icon || '✨',
          label: evt.label,
          elapsedMs: Date.now() - startTime
        });
        if (progressSteps.length > 24) {
          progressSteps.shift();
        }
      }
      if (typeof onProgress === 'function') {
        try {
          onProgress({
            phase: evt.phase || 'status',
            icon: evt.icon || '✨',
            label: evt.label,
            elapsedMs: Date.now() - startTime,
            steps: progressSteps.slice(-6)
          });
        } catch (_) {
          // ignore progress callback errors
        }
      }
    };

    const feedStreamLines = (buf, chunkText) => {
      const combined = buf + chunkText;
      const lines = combined.split(/\r?\n/);
      const remainder = lines.pop() || '';
      for (const line of lines) {
        const parsed = parseCliProgressLine(line, agentId);
        if (parsed) emitProgress(parsed);
      }
      return remainder;
    };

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
        const text = chunk.toString('utf8');
        stdout += text;
        stdoutLineBuf = feedStreamLines(stdoutLineBuf, text);
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stderr += text;
        stderrLineBuf = feedStreamLines(stderrLineBuf, text);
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

      if (stdoutLineBuf.trim()) {
        const parsed = parseCliProgressLine(stdoutLineBuf, agentId);
        if (parsed) emitProgress(parsed);
      }
      if (stderrLineBuf.trim()) {
        const parsed = parseCliProgressLine(stderrLineBuf, agentId);
        if (parsed) emitProgress(parsed);
      }

      let finalMessage = '';
      try {
        if (agentId === 'codex' && fs.existsSync(tempOutputFile)) {
          finalMessage = fs.readFileSync(tempOutputFile, 'utf8').trim();
        }
      } catch (_) {
        // fallback to stdout
      }

      if (!finalMessage && lastAgentMessage) {
        finalMessage = lastAgentMessage;
      }

      if (!finalMessage && stdout.trim()) {
        finalMessage = stdout.trim();
      }

      const detectedModel = agentId === 'codex'
        ? (streamedModel || parseModelFromCodexOutput(stdout) || parseModelFromCodexOutput(stderr) || model || 'Codex Default')
        : (model || 'Antigravity Default');

      if (code !== 0 && !finalMessage) {
        const rawErr = (stderr || stdout || `Exit code ${code}`).trim();
        // Codex 遇到 ChatGPT 帳號不支援當前模型時，自動降一版模型重試一次（例如 gpt-6.3-astra -> gpt-6.2-sol）
        const isUnsupportedModel = agentId === 'codex'
          && !_fallbackAttempted
          && /not supported when using Codex with a ChatGPT account|model.*not found/i.test(rawErr);
        if (isUnsupportedModel) {
          const failedModel = extractUnsupportedCodexModel(rawErr) || model || detectedModel;
          const fallbackModel = getFallbackCodexModel(failedModel);
          if (fallbackModel && fallbackModel !== failedModel) {
            clearTimeout(timer);
            if (activeChildProcess === child) activeChildProcess = null;
            if (activeCancelFinish === finish) activeCancelFinish = null;
            cleanupTemp();
            settled = true;
            emitProgress({
              phase: 'retry',
              icon: '🔄',
              label: `模型 ${failedModel} 不支援，自動改用 ${fallbackModel} 重試…`
            });
            runDelegatedTask({
              agentId,
              prompt,
              workdir,
              sandboxMode,
              effort,
              model: fallbackModel,
              binaryPath,
              imagePaths,
              timeoutMs,
              onProgress,
              _fallbackAttempted: true
            }, deps).then((retryRes) => {
              if (retryRes && retryRes.ok) {
                resolve({
                  ...retryRes,
                  model: retryRes.model || fallbackModel,
                  fallbackFrom: failedModel,
                  elapsedMs: Date.now() - startTime
                });
              } else {
                resolve(retryRes);
              }
            }).catch((retryErr) => {
              resolve({ ok: false, errorCode: 'exec_failed', error: retryErr.message || String(retryErr) });
            });
            return;
          }
        }

        // Codex 會在 stderr 最上方印出版本與設定橫幅，真正的錯誤訊息在尾端，改取錯誤關鍵行與尾端 420 字元
        const lines = rawErr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const errorLines = lines.filter((l) => /(error|failed|denied|unauthorized|limit|quota|not found|invalid|exception|timed out)/i.test(l));
        const tailText = errorLines.length > 0
          ? errorLines.slice(-4).join('\n')
          : rawErr.slice(-420);
        const errDetail = tailText.slice(-420);
        const hint = buildCliErrorHint(rawErr, agentId);
        finish({
          ok: false,
          errorCode: 'exec_failed',
          model: detectedModel,
          hint,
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
        model: detectedModel,
        progressSteps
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

function buildCliErrorHint(rawErr, agentId = 'codex') {
  const text = String(rawErr || '');
  if (/not supported when using Codex with a ChatGPT account/i.test(text)) {
    const failed = extractUnsupportedCodexModel(text);
    const suggested = getFallbackCodexModel(failed) || 'gpt-6.2-sol';
    return `ChatGPT 訂閱帳號登入的 Codex 不支援「${failed || '目前指定的模型'}」。建議改用下方建議清單中的「${suggested}」，或檢查 ~/.codex/config.toml 的預設 model 設定。`;
  }
  if (/(usage limit|rate limit|too many requests|429|quota)/i.test(text)) {
    return '目前本機 CLI 代理已達使用頻率或額度上限，請稍候再試，或暫時切換成另一個代理／一般 API 模式。';
  }
  if (/(unauthorized|not logged in|please login|authentication|invalid api key|401)/i.test(text)) {
    const loginCmd = agentId === 'codex' ? 'codex login' : '重新登入對應 CLI 帳號';
    return `本機 CLI 尚未登入或憑證已過期，請先於終端機執行「${loginCmd}」後再測試。`;
  }
  if (/(model.*not found|unknown model|invalid model)/i.test(text)) {
    return '找不到指定的模型名稱，請檢查「模型覆寫」是否拼寫正確，或留空改用 CLI 預設模型。';
  }
  return '';
}

module.exports = {
  CLI_AGENT_PRESETS,
  CODEX_SUGGESTED_MODELS,
  AGENT_SUGGESTED_MODELS,
  DEFAULT_DELEGATION_SETTINGS,
  sanitizeAgentConfigsMap,
  resolveDelegationConfig,
  extractUnsupportedCodexModel,
  getFallbackCodexModel,
  locateBinary,
  locateAgentBinary,
  getDesktopCandidatePaths,
  findCodexInIdeExtensions,
  detectAgents,
  buildDelegationPrompt,
  buildCodexExecArgs,
  buildCliErrorHint,
  parseModelFromCodexOutput,
  parseCliProgressLine,
  runDelegatedTask,
  cancelCurrentTask
};
