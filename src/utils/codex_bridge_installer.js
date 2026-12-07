/**
 * Wiki Wiki Codex Bridge 一鍵安裝與環境偵測核心模組
 *
 * 設計原則：
 * 1. 僅於使用者主動點擊按鈕時寫入 ~/.codex/，絕不背景偷改外部設定。
 * 2. 三層執行環境策略：自訂 node.exe → 系統 PATH / 常見工具內建 node → Wiki Wiki Electron (ELECTRON_RUN_AS_NODE=1) 兜底。
 * 3. 無損合併 ~/.codex/hooks.json，完整保留使用者其他 hooks，並自動備份原檔。
 * 4. 可選同步於 ~/.codex/config.toml 啟用 [features] codex_hooks = true，且移除時能精準還原而不覆蓋使用者後續編輯。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CODEX_EVENT_SPECS = [
  { event: 'SessionStart', matcher: null, timeout: 5 },
  { event: 'UserPromptSubmit', matcher: null, timeout: 5 },
  { event: 'PreToolUse', matcher: '.*', timeout: 5 },
  { event: 'PostToolUse', matcher: '.*', timeout: 5 },
  { event: 'PermissionRequest', matcher: null, timeout: 60 },
  { event: 'Stop', matcher: null, timeout: 5 },
  { event: 'SessionEnd', matcher: null, timeout: 3 }
];

const LAUNCHER_BASENAME_WIN = 'wiki-wiki-bridge.cmd';
const LAUNCHER_BASENAME_POSIX = 'wiki-wiki-bridge.sh';
const INSTALL_META_FILENAME = '.wiki-wiki-install-meta.json';
const TOML_BLOCK_START = '# >>> wiki-wiki-codex-bridge >>>';
const TOML_BLOCK_END = '# <<< wiki-wiki-codex-bridge <<<';
const TOML_INLINE_TAG = '# wiki-wiki-codex-bridge';

function isFileSafe(filePath) {
  try {
    return Boolean(filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch (_) {
    return false;
  }
}

function defaultWhichNode(platform = process.platform) {
  try {
    const cmd = platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['node'], {
      encoding: 'utf8',
      timeout: 2500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const lines = String(out || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const candidate of lines) {
      if (isFileSafe(candidate)) return candidate;
    }
  } catch (_) {
    // PATH 中未安裝 node
  }
  return null;
}

function extractCodexBundledNodePath(tomlContent) {
  const match = String(tomlContent || '').match(/^\s*NODE_REPL_NODE_PATH\s*=\s*(['"])(.+?)\1/m);
  return match && match[2] ? match[2].trim() : null;
}

function scanBundledNodeCandidates({ platform = process.platform, env = process.env, homedir = os.homedir(), codexDir = '' } = {}) {
  const candidates = [];

  // 優先檢查 Codex Desktop App 在 config.toml 內記錄的隨附 node.exe（NODE_REPL_NODE_PATH）
  const resolvedCodexDir = codexDir || path.join(homedir, '.codex');
  try {
    const tomlPath = path.join(resolvedCodexDir, 'config.toml');
    if (fs.existsSync(tomlPath)) {
      const codexNode = extractCodexBundledNodePath(fs.readFileSync(tomlPath, 'utf8'));
      if (codexNode) candidates.push(codexNode);
    }
  } catch (_) {}

  if (platform === 'win32') {
    const pf = env.ProgramFiles || 'C:\\Program Files';
    const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
    const appData = env.APPDATA || path.join(homedir, 'AppData', 'Roaming');

    candidates.push(
      path.join(pf, 'nodejs', 'node.exe'),
      path.join(pf86, 'nodejs', 'node.exe'),
      path.join(localAppData, 'Programs', 'nodejs', 'node.exe')
    );

    if (env.NVM_SYMLINK) {
      candidates.push(path.join(env.NVM_SYMLINK, 'node.exe'));
    }

    candidates.push(
      path.join(homedir, '.volta', 'bin', 'node.exe'),
      path.join(homedir, 'scoop', 'shims', 'node.exe'),
      path.join(homedir, 'scoop', 'apps', 'nodejs', 'current', 'node.exe'),
      path.join(homedir, 'scoop', 'apps', 'nodejs-lts', 'current', 'node.exe'),
      path.join(appData, 'fnm', 'aliases', 'default', 'node.exe'),
      path.join(localAppData, 'fnm_multishells', 'default', 'node.exe')
    );

    // nvm-windows 版本目錄掃描（取最新版本）
    const nvmRoot = env.NVM_HOME || path.join(appData, 'nvm');
    try {
      if (fs.existsSync(nvmRoot)) {
        const dirs = fs.readdirSync(nvmRoot)
          .filter((d) => /^v?\d+\./.test(d))
          .sort()
          .reverse();
        for (const d of dirs) {
          candidates.push(path.join(nvmRoot, d, 'node.exe'));
        }
      }
    } catch (_) {}

    // 常見開發工具附帶路徑
    candidates.push(
      path.join(localAppData, 'Programs', 'Microsoft VS Code', 'bin', 'node.exe'),
      path.join(localAppData, 'Programs', 'cursor', 'resources', 'app', 'node.exe'),
      path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'app', 'node.exe')
    );
  } else {
    candidates.push(
      '/opt/homebrew/bin/node',
      '/usr/local/bin/node',
      '/usr/bin/node',
      path.join(homedir, '.volta', 'bin', 'node'),
      path.join(homedir, '.fnm', 'aliases', 'default', 'bin', 'node')
    );

    const nvmDir = path.join(homedir, '.nvm', 'versions', 'node');
    try {
      if (fs.existsSync(nvmDir)) {
        const dirs = fs.readdirSync(nvmDir).sort().reverse();
        for (const d of dirs) {
          candidates.push(path.join(nvmDir, d, 'bin', 'node'));
        }
      }
    } catch (_) {}
  }

  for (const c of candidates) {
    if (isFileSafe(c)) return c;
  }
  return null;
}

/**
 * 偵測最適合執行 Codex Bridge 的 Node 執行環境
 */
function detectNodeRuntime({
  customNodePath = '',
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
  codexDir = '',
  electronExecPath = process.execPath,
  whichNodeFn = defaultWhichNode,
  bundledScannerFn = scanBundledNodeCandidates
} = {}) {
  const trimmedCustom = String(customNodePath || '').trim();
  if (trimmedCustom) {
    if (!isFileSafe(trimmedCustom)) {
      return {
        ok: false,
        source: 'custom',
        nodePath: trimmedCustom,
        electronFallbackPath: electronExecPath || '',
        label: '指定的 Node 執行檔不存在',
        error: `找不到指定的 Node 執行檔：${trimmedCustom}`
      };
    }
    return {
      ok: true,
      source: 'custom',
      nodePath: trimmedCustom,
      electronFallbackPath: electronExecPath || '',
      label: `自訂 Node（${trimmedCustom}）`
    };
  }

  const pathNode = typeof whichNodeFn === 'function' ? whichNodeFn(platform) : null;
  if (pathNode && isFileSafe(pathNode)) {
    return {
      ok: true,
      source: 'path',
      nodePath: pathNode,
      electronFallbackPath: electronExecPath || '',
      label: `系統 PATH Node（${pathNode}）`
    };
  }

  const bundledNode = typeof bundledScannerFn === 'function'
    ? bundledScannerFn({ platform, env, homedir, codexDir })
    : null;
  if (bundledNode && isFileSafe(bundledNode)) {
    return {
      ok: true,
      source: 'bundled',
      nodePath: bundledNode,
      electronFallbackPath: electronExecPath || '',
      label: `偵測到工具附帶 Node（${bundledNode}）`
    };
  }

  return {
    ok: true,
    source: 'electron',
    nodePath: null,
    electronFallbackPath: electronExecPath || '',
    label: 'Wiki Wiki 內建執行引擎（免裝系統 Node）'
  };
}

function isWikiBridgeEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const hooks = Array.isArray(entry.hooks) ? entry.hooks : [];
  return hooks.some((h) => {
    const cmd = typeof h?.command === 'string' ? h.command.replace(/\\/g, '/') : '';
    return cmd.includes('codex-bridge/bridge.js')
      || cmd.includes(LAUNCHER_BASENAME_WIN)
      || cmd.includes(LAUNCHER_BASENAME_POSIX);
  });
}

function isLegacyDirectNodeEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const hooks = Array.isArray(entry.hooks) ? entry.hooks : [];
  return hooks.some((h) => {
    const cmd = typeof h?.command === 'string' ? h.command.replace(/\\/g, '/') : '';
    return cmd.includes('codex-bridge/bridge.js')
      && !cmd.includes(LAUNCHER_BASENAME_WIN)
      && !cmd.includes(LAUNCHER_BASENAME_POSIX);
  });
}

function escapeBatchValue(str) {
  return String(str || '').replace(/%/g, '%%').replace(/"/g, '');
}

function escapeShellSingleQuote(str) {
  return String(str || '').replace(/'/g, "'\\''");
}

function buildLauncherContent({ bridgePath, nodePath = '', electronExecPath = '', platform = process.platform }) {
  if (platform === 'win32') {
    const winBridge = escapeBatchValue(path.win32.normalize(bridgePath));
    const winNode = nodePath ? escapeBatchValue(path.win32.normalize(nodePath)) : '';
    const winElectron = electronExecPath ? escapeBatchValue(path.win32.normalize(electronExecPath)) : '';
    return [
      '@echo off',
      'setlocal',
      'rem Auto-generated by Wiki Wiki Codex Bridge Installer (safe to regenerate)',
      `set "BRIDGE_JS=${winBridge}"`,
      'if not exist "%BRIDGE_JS%" exit /b 0',
      `set "NODE_BIN=${winNode}"`,
      'if defined NODE_BIN if exist "%NODE_BIN%" (',
      '  "%NODE_BIN%" "%BRIDGE_JS%" %*',
      '  exit /b %errorlevel%',
      ')',
      'where node >nul 2>nul',
      'if %errorlevel%==0 (',
      '  node "%BRIDGE_JS%" %*',
      '  exit /b %errorlevel%',
      ')',
      `set "ELECTRON_BIN=${winElectron}"`,
      'if defined ELECTRON_BIN if exist "%ELECTRON_BIN%" (',
      '  set "ELECTRON_RUN_AS_NODE=1"',
      '  "%ELECTRON_BIN%" "%BRIDGE_JS%" %*',
      '  exit /b %errorlevel%',
      ')',
      'exit /b 0',
      ''
    ].join('\r\n');
  }

  const shBridge = escapeShellSingleQuote(bridgePath);
  const shNode = nodePath ? escapeShellSingleQuote(nodePath) : '';
  const shElectron = electronExecPath ? escapeShellSingleQuote(electronExecPath) : '';
  return [
    '#!/usr/bin/env sh',
    '# Auto-generated by Wiki Wiki Codex Bridge Installer (safe to regenerate)',
    `BRIDGE_JS='${shBridge}'`,
    '[ -f "$BRIDGE_JS" ] || exit 0',
    `NODE_BIN='${shNode}'`,
    'if [ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ]; then',
    '  exec "$NODE_BIN" "$BRIDGE_JS" "$@"',
    'fi',
    'if command -v node >/dev/null 2>&1; then',
    '  exec node "$BRIDGE_JS" "$@"',
    'fi',
    `ELECTRON_BIN='${shElectron}'`,
    'if [ -n "$ELECTRON_BIN" ] && [ -x "$ELECTRON_BIN" ]; then',
    '  ELECTRON_RUN_AS_NODE=1 exec "$ELECTRON_BIN" "$BRIDGE_JS" "$@"',
    'fi',
    'exit 0',
    ''
  ].join('\n');
}

/**
 * 檢查 TOML 內容中是否有未註解的 [features] codex_hooks = true（舊版 Codex CLI 旗標）
 */
function hasCodexHooksEnabled(tomlContent) {
  const lines = String(tomlContent || '').split(/\r?\n/);
  let inFeatures = false;
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      inFeatures = secMatch[1].trim() === 'features';
      continue;
    }
    if (inFeatures && /^codex_hooks\s*=\s*true\b/i.test(line)) {
      return true;
    }
  }
  return false;
}

/**
 * 檢查是否為新版 Codex（Desktop App 26.x / 新版 CLI）已原生啟用並寫入 [hooks.state.*] trusted_hash
 */
function hasTrustedHooksState(tomlContent) {
  const text = String(tomlContent || '');
  return /^\s*\[hooks\.state\./m.test(text) && /^\s*trusted_hash\s*=\s*["']sha256:/m.test(text);
}

/**
 * 無損將 [features] codex_hooks = true 合併進 config.toml，並回傳可精準還原的操作紀錄
 */
function patchCodexConfigToml(rawContent) {
  const existed = rawContent !== null && rawContent !== undefined;
  const original = existed ? String(rawContent) : '';
  const eol = original.includes('\r\n') ? '\r\n' : '\n';

  if (hasCodexHooksEnabled(original)) {
    return { content: original, modified: false, action: 'unchanged' };
  }

  // 先檢查 [features] 區塊內是否已有 codex_hooks = false
  const lines = original ? original.split(/\r?\n/) : [];
  let featuresHeaderIdx = -1;
  let falseLineIdx = -1;
  let inFeatures = false;

  for (let i = 0; i < lines.length; i += 1) {
    const stripped = lines[i].replace(/#.*$/, '').trim();
    const secMatch = stripped.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      inFeatures = secMatch[1].trim() === 'features';
      if (inFeatures && featuresHeaderIdx === -1) {
        featuresHeaderIdx = i;
      }
      continue;
    }
    if (inFeatures && /^codex_hooks\s*=\s*false\b/i.test(stripped)) {
      falseLineIdx = i;
      break;
    }
  }

  if (falseLineIdx !== -1) {
    lines[falseLineIdx] = lines[falseLineIdx].replace(/false/i, 'true') + (lines[falseLineIdx].includes(TOML_INLINE_TAG) ? '' : ` ${TOML_INLINE_TAG}`);
    return {
      content: lines.join(eol),
      modified: true,
      action: 'updated_false_to_true'
    };
  }

  if (featuresHeaderIdx !== -1) {
    lines.splice(featuresHeaderIdx + 1, 0, `codex_hooks = true ${TOML_INLINE_TAG}`);
    return {
      content: lines.join(eol),
      modified: true,
      action: 'added_key'
    };
  }

  const block = [
    TOML_BLOCK_START,
    '[features]',
    'codex_hooks = true',
    TOML_BLOCK_END
  ].join(eol);

  const trimmedEnd = original.replace(/\s+$/, '');
  const nextContent = trimmedEnd ? `${trimmedEnd}${eol}${eol}${block}${eol}` : `${block}${eol}`;

  return {
    content: nextContent,
    modified: true,
    action: existed ? 'added_section' : 'created'
  };
}

/**
 * 精準還原 Wiki Wiki 對 config.toml 的改動，同時保留使用者後續對其他欄位的修改
 */
function revertCodexConfigToml(currentContent, action) {
  const text = String(currentContent || '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';

  if (action === 'created' || action === 'added_section') {
    const blockRegex = new RegExp(
      `(?:\\r?\\n)*${TOML_BLOCK_START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${TOML_BLOCK_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?`,
      'g'
    );
    const cleaned = text.replace(blockRegex, '').replace(/\s+$/, '');
    if (!cleaned) {
      return { deleteFile: action === 'created', content: '' };
    }
    return { deleteFile: false, content: `${cleaned}${eol}` };
  }

  if (action === 'added_key') {
    const lines = text.split(/\r?\n/).filter((line) => !(line.includes(TOML_INLINE_TAG) && /codex_hooks\s*=\s*true/i.test(line)));
    return { deleteFile: false, content: lines.join(eol) };
  }

  if (action === 'updated_false_to_true') {
    const lines = text.split(/\r?\n/).map((line) => {
      if (line.includes(TOML_INLINE_TAG) && /codex_hooks\s*=\s*true/i.test(line)) {
        return line
          .replace(new RegExp(`\\s*${TOML_INLINE_TAG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '')
          .replace(/true/i, 'false');
      }
      return line;
    });
    return { deleteFile: false, content: lines.join(eol) };
  }

  return { deleteFile: false, content: text };
}

function resolvePaths({ codexDir, integrationsDir, platform = process.platform } = {}) {
  const dir = codexDir || path.join(os.homedir(), '.codex');
  const launcherName = platform === 'win32' ? LAUNCHER_BASENAME_WIN : LAUNCHER_BASENAME_POSIX;
  const bridgePath = integrationsDir
    ? path.join(integrationsDir, 'codex-bridge', 'bridge.js')
    : path.join(__dirname, '..', '..', 'integrations', 'codex-bridge', 'bridge.js');
  return {
    codexDir: dir,
    hooksPath: path.join(dir, 'hooks.json'),
    hooksBackupPath: path.join(dir, 'hooks.json.wiki-wiki.bak'),
    configTomlPath: path.join(dir, 'config.toml'),
    configTomlBackupPath: path.join(dir, 'config.toml.wiki-wiki.bak'),
    launcherPath: path.join(dir, launcherName),
    metaPath: path.join(dir, INSTALL_META_FILENAME),
    bridgePath
  };
}

function readInstallMeta(metaPath) {
  try {
    if (!fs.existsSync(metaPath)) return null;
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch (_) {
    return null;
  }
}

function getCodexBridgeStatus(options = {}) {
  const platform = options.platform || process.platform;
  const paths = resolvePaths({ ...options, platform });
  const meta = readInstallMeta(paths.metaPath);
  const runtime = detectNodeRuntime({
    customNodePath: options.customNodePath || meta?.customNodePath || '',
    platform,
    env: options.env,
    homedir: options.homedir,
    codexDir: paths.codexDir,
    electronExecPath: options.electronExecPath || process.execPath,
    whichNodeFn: options.whichNodeFn,
    bundledScannerFn: options.bundledScannerFn
  });

  let hooksCount = 0;
  let usesLegacyDirectNode = false;
  let hooksJsonValid = true;
  if (fs.existsSync(paths.hooksPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(paths.hooksPath, 'utf8'));
      const hooksObj = parsed && typeof parsed.hooks === 'object' ? parsed.hooks : {};
      for (const spec of CODEX_EVENT_SPECS) {
        const list = Array.isArray(hooksObj[spec.event]) ? hooksObj[spec.event] : [];
        if (list.some((item) => isWikiBridgeEntry(item))) {
          hooksCount += 1;
        }
        if (list.some((item) => isLegacyDirectNodeEntry(item))) {
          usesLegacyDirectNode = true;
        }
      }
    } catch (_) {
      hooksJsonValid = false;
    }
  }

  const hasConfigToml = fs.existsSync(paths.configTomlPath);
  const rawConfigToml = hasConfigToml ? fs.readFileSync(paths.configTomlPath, 'utf8') : '';
  const codexHooksEnabled = hasConfigToml ? hasCodexHooksEnabled(rawConfigToml) : false;
  const trustedHooksState = hasConfigToml ? hasTrustedHooksState(rawConfigToml) : false;

  return {
    installed: hooksCount > 0,
    hooksCount,
    totalEvents: CODEX_EVENT_SPECS.length,
    usesLegacyDirectNode,
    hooksJsonValid,
    hasLauncher: fs.existsSync(paths.launcherPath),
    hasConfigToml,
    codexHooksEnabled,
    hasTrustedHooksState: trustedHooksState,
    hooksEffectivelyEnabled: codexHooksEnabled || trustedHooksState,
    configTomlModifiedByWiki: Boolean(meta?.configTomlModified),
    configTomlAction: meta?.configTomlAction || 'unchanged',
    customNodePath: meta?.customNodePath || '',
    installedRuntimeLabel: meta?.runtimeLabel || '',
    hasBackups: {
      hooks: fs.existsSync(paths.hooksBackupPath),
      configToml: fs.existsSync(paths.configTomlBackupPath)
    },
    runtime,
    paths: {
      codexDir: paths.codexDir,
      hooksPath: paths.hooksPath,
      configTomlPath: paths.configTomlPath,
      launcherPath: paths.launcherPath,
      bridgePath: paths.bridgePath
    }
  };
}

function installCodexBridge(options = {}) {
  const platform = options.platform || process.platform;
  const enableConfigToml = options.enableConfigToml !== false;
  const customNodePath = String(options.customNodePath || '').trim();
  const paths = resolvePaths({ ...options, platform });

  if (!fs.existsSync(paths.bridgePath)) {
    return {
      ok: false,
      error: `找不到隨附橋接腳本：${paths.bridgePath}`
    };
  }

  const runtime = detectNodeRuntime({
    customNodePath,
    platform,
    env: options.env,
    homedir: options.homedir,
    codexDir: paths.codexDir,
    electronExecPath: options.electronExecPath || process.execPath,
    whichNodeFn: options.whichNodeFn,
    bundledScannerFn: options.bundledScannerFn
  });

  if (!runtime.ok) {
    return { ok: false, error: runtime.error || 'Node 執行環境驗證失敗' };
  }

  fs.mkdirSync(paths.codexDir, { recursive: true });

  // 1. 解析並安全備份現有 hooks.json
  const hooksExistedBefore = fs.existsSync(paths.hooksPath);
  let config = { hooks: {} };
  if (hooksExistedBefore) {
    const rawHooks = fs.readFileSync(paths.hooksPath, 'utf8');
    if (!fs.existsSync(paths.hooksBackupPath)) {
      fs.writeFileSync(paths.hooksBackupPath, rawHooks, 'utf8');
    }
    fs.writeFileSync(`${paths.hooksPath}.bak`, rawHooks, 'utf8');
    try {
      const parsed = JSON.parse(rawHooks);
      if (parsed && typeof parsed === 'object') config = parsed;
    } catch (err) {
      return {
        ok: false,
        error: `無法解析現有 ${paths.hooksPath}，請先確認 JSON 語法正確：${err.message}`
      };
    }
  }
  if (!config.hooks || typeof config.hooks !== 'object') {
    config.hooks = {};
  }

  // 2. 產生三層 fallback 啟動器（免依賴系統 Node）
  const launcherContent = buildLauncherContent({
    bridgePath: paths.bridgePath,
    nodePath: runtime.nodePath || '',
    electronExecPath: runtime.electronFallbackPath || '',
    platform
  });
  fs.writeFileSync(paths.launcherPath, launcherContent, 'utf8');
  if (platform !== 'win32') {
    try { fs.chmodSync(paths.launcherPath, 0o755); } catch (_) {}
  }

  const launcherCmd = `"${paths.launcherPath.replace(/\\/g, '/')}"`;

  // 3. 無損合併 7 個生命週期事件
  for (const spec of CODEX_EVENT_SPECS) {
    const existingList = Array.isArray(config.hooks[spec.event]) ? config.hooks[spec.event] : [];
    const cleaned = existingList.filter((item) => !isWikiBridgeEntry(item));
    cleaned.push({
      ...(spec.matcher ? { matcher: spec.matcher } : {}),
      hooks: [{ type: 'command', command: launcherCmd, timeout: spec.timeout }]
    });
    config.hooks[spec.event] = cleaned;
  }

  fs.writeFileSync(paths.hooksPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  // 4. 若使用者勾選，安全啟用 config.toml 的 [features] codex_hooks = true（含原始備份）
  const prevMeta = readInstallMeta(paths.metaPath);
  let configTomlModified = Boolean(prevMeta?.configTomlModified);
  let configTomlAction = prevMeta?.configTomlAction || 'unchanged';
  let configTomlExistedBefore = prevMeta?.configTomlExistedBefore;

  if (enableConfigToml) {
    const existsNow = fs.existsSync(paths.configTomlPath);
    if (configTomlExistedBefore === undefined) {
      configTomlExistedBefore = existsNow;
    }
    const rawToml = existsNow ? fs.readFileSync(paths.configTomlPath, 'utf8') : null;
    // 若新版 Codex 已原生寫入 [hooks.state.*] trusted_hash，則無需多餘改動 config.toml
    if (!existsNow || !hasTrustedHooksState(rawToml)) {
      const patched = patchCodexConfigToml(rawToml);
      if (patched.modified) {
        if (existsNow && !fs.existsSync(paths.configTomlBackupPath)) {
          fs.writeFileSync(paths.configTomlBackupPath, rawToml, 'utf8');
        }
        if (existsNow) {
          fs.writeFileSync(`${paths.configTomlPath}.bak`, rawToml, 'utf8');
        }
        fs.writeFileSync(paths.configTomlPath, patched.content, 'utf8');
        if (!configTomlModified) {
          configTomlModified = true;
          configTomlAction = patched.action;
        }
      }
    }
  }

  // 5. 寫入安裝中繼資訊以便日後乾淨還原
  const meta = {
    installedAt: new Date().toISOString(),
    customNodePath,
    runtimeSource: runtime.source,
    runtimeLabel: runtime.label,
    nodePath: runtime.nodePath || '',
    bridgePath: paths.bridgePath,
    launcherPath: paths.launcherPath,
    hooksExistedBefore: prevMeta?.hooksExistedBefore !== undefined ? prevMeta.hooksExistedBefore : hooksExistedBefore,
    configTomlModified,
    configTomlAction,
    configTomlExistedBefore: Boolean(configTomlExistedBefore)
  };
  fs.writeFileSync(paths.metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

  return {
    ok: true,
    runtime,
    configTomlModified,
    configTomlAction,
    status: getCodexBridgeStatus({ ...options, customNodePath, platform })
  };
}

function uninstallCodexBridge(options = {}) {
  const platform = options.platform || process.platform;
  const restoreConfigToml = options.restoreConfigToml !== false;
  const paths = resolvePaths({ ...options, platform });
  const meta = readInstallMeta(paths.metaPath);

  // 1. 自 hooks.json 移除 Wiki Wiki 項目（保留使用者其他 hooks）
  let removedEvents = 0;
  if (fs.existsSync(paths.hooksPath)) {
    try {
      const raw = fs.readFileSync(paths.hooksPath, 'utf8');
      const config = JSON.parse(raw);
      if (config && typeof config.hooks === 'object') {
        for (const eventName of Object.keys(config.hooks)) {
          const list = Array.isArray(config.hooks[eventName]) ? config.hooks[eventName] : [];
          const cleaned = list.filter((item) => !isWikiBridgeEntry(item));
          if (cleaned.length !== list.length) {
            removedEvents += 1;
          }
          if (cleaned.length > 0) {
            config.hooks[eventName] = cleaned;
          } else {
            delete config.hooks[eventName];
          }
        }
        fs.writeFileSync(paths.hooksPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
      }
    } catch (err) {
      return {
        ok: false,
        error: `無法解析現有 ${paths.hooksPath}：${err.message}`
      };
    }
  }

  // 2. 移除啟動器腳本
  for (const name of [LAUNCHER_BASENAME_WIN, LAUNCHER_BASENAME_POSIX]) {
    const p = path.join(paths.codexDir, name);
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch (_) {}
    }
  }

  // 3. 精準還原 Wiki Wiki 對 config.toml 的修改（不動使用者其他設定）
  let configTomlRestored = false;
  if (restoreConfigToml && meta?.configTomlModified && fs.existsSync(paths.configTomlPath)) {
    const currentToml = fs.readFileSync(paths.configTomlPath, 'utf8');
    const reverted = revertCodexConfigToml(currentToml, meta.configTomlAction);
    if (reverted.deleteFile) {
      try { fs.unlinkSync(paths.configTomlPath); } catch (_) {}
      configTomlRestored = true;
    } else if (reverted.content !== currentToml) {
      fs.writeFileSync(paths.configTomlPath, reverted.content, 'utf8');
      configTomlRestored = true;
    }
  }

  // 4. 清除安裝中繼檔
  if (fs.existsSync(paths.metaPath)) {
    try { fs.unlinkSync(paths.metaPath); } catch (_) {}
  }

  return {
    ok: true,
    removedEvents,
    configTomlRestored,
    status: getCodexBridgeStatus({ ...options, platform })
  };
}

module.exports = {
  CODEX_EVENT_SPECS,
  LAUNCHER_BASENAME_WIN,
  LAUNCHER_BASENAME_POSIX,
  detectNodeRuntime,
  scanBundledNodeCandidates,
  extractCodexBundledNodePath,
  buildLauncherContent,
  hasCodexHooksEnabled,
  hasTrustedHooksState,
  patchCodexConfigToml,
  revertCodexConfigToml,
  isWikiBridgeEntry,
  getCodexBridgeStatus,
  installCodexBridge,
  uninstallCodexBridge
};
