/**
 * 本機環境唯讀快查工具 (local_sys_tools.js)
 * 純本機執行（0 Token、不經 AI、不上傳雲端），提供 /sys 系統摘要與 /port 埠號佔用查詢。
 */

const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = num;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

function formatUptime(seconds) {
  const totalSec = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const parts = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0 || days > 0) parts.push(`${hours} 小時`);
  parts.push(`${mins} 分鐘`);
  return parts.join(' ');
}

function getLocalIPv4List(osModule = os) {
  const list = [];
  try {
    const ifaces = osModule.networkInterfaces ? osModule.networkInterfaces() : {};
    for (const [name, addrs] of Object.entries(ifaces || {})) {
      for (const info of addrs || []) {
        const isV4 = info && (info.family === 'IPv4' || info.family === 4);
        if (isV4 && !info.internal && info.address) {
          list.push({ name, address: info.address });
        }
      }
    }
  } catch (_) {}
  return list;
}

function getDiskUsage(targetPath, fsModule = fs) {
  try {
    if (typeof fsModule.statfsSync !== 'function') return null;
    const root = path.parse(targetPath || process.cwd()).root || 'C:\\';
    const stat = fsModule.statfsSync(root);
    const total = Number(stat.blocks) * Number(stat.bsize);
    const free = Number(stat.bavail !== undefined ? stat.bavail : stat.bfree) * Number(stat.bsize);
    if (!Number.isFinite(total) || total <= 0) return null;
    const used = Math.max(0, total - free);
    const percent = Math.round((used / total) * 100);
    return { root, total, free, used, percent };
  } catch (_) {
    return null;
  }
}

function getLocalSystemSummary({ osModule = os, fsModule = fs, targetPath = process.cwd() } = {}) {
  const totalMem = typeof osModule.totalmem === 'function' ? osModule.totalmem() : 0;
  const freeMem = typeof osModule.freemem === 'function' ? osModule.freemem() : 0;
  const usedMem = Math.max(0, totalMem - freeMem);
  const memPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0;

  const cpus = typeof osModule.cpus === 'function' ? (osModule.cpus() || []) : [];
  const cpuModel = (cpus[0] && cpus[0].model ? cpus[0].model : 'Unknown CPU').replace(/\s+/g, ' ').trim();
  const cpuCores = cpus.length;
  const hostname = typeof osModule.hostname === 'function' ? osModule.hostname() : '-';
  const platform = typeof osModule.platform === 'function' ? osModule.platform() : process.platform;
  const release = typeof osModule.release === 'function' ? osModule.release() : '';
  const uptimeStr = formatUptime(typeof osModule.uptime === 'function' ? osModule.uptime() : 0);
  const disk = getDiskUsage(targetPath, fsModule);
  const ipv4List = getLocalIPv4List(osModule);

  const lines = [
    '### 本機環境即時摘要（純本機・不上傳雲端）',
    '',
    `- **主機 / 系統**：\`${hostname}\`（${platform} ${release}）`,
    `- **已開機時間**：${uptimeStr}`,
    `- **處理器**：${cpuModel}（${cpuCores} 核心）`,
    `- **記憶體**：已用 **${formatBytes(usedMem)}** / ${formatBytes(totalMem)}（**${memPercent}%**，剩餘 ${formatBytes(freeMem)}）`
  ];

  if (disk) {
    lines.push(`- **磁碟（\`${disk.root}\`）**：剩餘 **${formatBytes(disk.free)}** / ${formatBytes(disk.total)}（已用 ${disk.percent}%）`);
  }

  if (ipv4List.length > 0) {
    const ipStr = ipv4List.slice(0, 4).map((i) => `${i.name}: \`${i.address}\``).join('、');
    lines.push(`- **本機 IPv4**：${ipStr}`);
  } else {
    lines.push('- **本機 IPv4**：目前無外部網路介面');
  }

  return {
    hostname,
    platform,
    release,
    uptimeStr,
    cpuModel,
    cpuCores,
    memPercent,
    disk,
    ipv4List,
    markdown: lines.join('\n')
  };
}

function parseTasklistCsv(csvText = '') {
  const pidMap = new Map();
  const lines = String(csvText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('"')) continue;
    const cols = [];
    const re = /"([^"]*)"/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      cols.push(m[1]);
    }
    if (cols.length >= 2) {
      const procName = cols[0];
      const pid = parseInt(cols[1], 10);
      if (Number.isFinite(pid)) {
        pidMap.set(pid, procName);
      }
    }
  }
  return pidMap;
}

function extractPortFromEndpoint(endpoint = '') {
  const clean = String(endpoint || '').trim();
  const idx = clean.lastIndexOf(':');
  if (idx < 0) return null;
  const p = parseInt(clean.slice(idx + 1), 10);
  return Number.isFinite(p) ? p : null;
}

function parseNetstatOutput(stdout = '', filterPort = null) {
  const results = [];
  const seen = new Set();
  const lines = String(stdout || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!/^(TCP|UDP)\s+/i.test(line)) continue;
    const parts = line.split(/\s+/);
    const proto = parts[0].toUpperCase();
    const localAddr = parts[1] || '';
    const port = extractPortFromEndpoint(localAddr);
    if (port === null) continue;
    if (filterPort !== null && port !== filterPort) continue;

    let state = '';
    let pidStr = '';
    if (proto === 'TCP' && parts.length >= 5) {
      state = parts[3];
      pidStr = parts[4];
    } else if (proto === 'UDP' && parts.length >= 4) {
      state = 'UDP';
      pidStr = parts[3];
    } else {
      continue;
    }

    // 未指定埠號時，只列 LISTENING 服務避免雜訊過多
    if (filterPort === null && state !== 'LISTENING') continue;

    const pid = parseInt(pidStr, 10);
    const dedupKey = `${proto}|${localAddr}|${state}|${pid}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    results.push({
      proto,
      localAddr,
      port,
      state,
      pid: Number.isFinite(pid) ? pid : 0
    });
  }

  return results;
}

function inspectLocalPort(portArg = '', { execFileSyncFn = execFileSync } = {}) {
  const rawArg = String(portArg || '').trim();
  let targetPort = null;

  if (rawArg) {
    if (!/^\d{1,5}$/.test(rawArg)) {
      return {
        ok: false,
        port: null,
        entries: [],
        markdown: '請輸入有效的埠號（`1`～`65535`），例如：`/port 8080`；或直接輸入 `/port` 查看目前監聽中的埠號。'
      };
    }
    const parsed = parseInt(rawArg, 10);
    if (parsed < 1 || parsed > 65535) {
      return {
        ok: false,
        port: null,
        entries: [],
        markdown: '埠號範圍需介於 `1`～`65535`，例如：`/port 3000`。'
      };
    }
    targetPort = parsed;
  }

  try {
    const netstatOut = execFileSyncFn('netstat.exe', ['-ano'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    });

    const entries = parseNetstatOutput(netstatOut, targetPort);
    if (entries.length === 0) {
      return {
        ok: true,
        port: targetPort,
        entries: [],
        markdown: targetPort !== null
          ? `### Port \`${targetPort}\` 查詢結果（純本機）\n\n目前沒有任何程序佔用 **Port ${targetPort}**！`
          : '### 本機監聽埠號（純本機）\n\n目前未偵測到監聽中的 TCP 埠號。'
      };
    }

    let pidMap = new Map();
    try {
      const taskOut = execFileSyncFn('tasklist.exe', ['/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      });
      pidMap = parseTasklistCsv(taskOut);
    } catch (_) {}

    const enriched = entries.map((item) => ({
      ...item,
      processName: pidMap.get(item.pid) || (item.pid === 0 ? 'System Idle' : (item.pid === 4 ? 'System' : '未知程序'))
    }));

    const displayList = targetPort === null ? enriched.slice(0, 15) : enriched.slice(0, 20);
    const header = targetPort !== null
      ? `### Port \`${targetPort}\` 佔用查詢（純本機・不上傳雲端）`
      : `### 本機監聽中埠號（前 ${displayList.length} / ${enriched.length} 筆・純本機）`;

    const rows = displayList.map((e) =>
      `| \`${e.proto}\` | \`${e.localAddr}\` | ${e.state} | \`${e.pid}\` | **${e.processName}** |`
    );

    const markdown = [
      header,
      '',
      '| 協定 | 本機位址 | 狀態 | PID | 程序名稱 |',
      '|---|---|---|---|---|',
      ...rows
    ].join('\n');

    return {
      ok: true,
      port: targetPort,
      entries: enriched,
      markdown
    };
  } catch (err) {
    return {
      ok: false,
      port: targetPort,
      entries: [],
      markdown: `本機埠號查詢失敗：\`${err && err.message ? err.message : String(err)}\``
    };
  }
}

module.exports = {
  formatBytes,
  formatUptime,
  getLocalSystemSummary,
  parseTasklistCsv,
  parseNetstatOutput,
  inspectLocalPort
};
