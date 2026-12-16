/**
 * Windows 零輪詢前景視窗切換監聽器 (foreground_watcher.js)
 *
 * 透過 Windows 原生 SetWinEventHook(EVENT_SYSTEM_FOREGROUND) 阻塞等待前景視窗變更，
 * 平時 CPU 佔用接近 0%，僅在使用者真正切換至其他視窗（例如 Windows 遠端桌面 RDP、
 * 剪取工具截圖覆蓋層或白名單視窗）時觸發一次回呼，完全取代高干擾的定時 moveTop() 輪詢。
 * 僅回報視窗控制碼、程序名稱、視窗類別與標題，不讀取視窗內容、不需管理員權限。
 */

const { spawn } = require('child_process');

const FOREGROUND_HOOK_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class FgWatcher {
  public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

  [StructLayout(LayoutKind.Sequential)]
  public struct MSG {
    public IntPtr hwnd;
    public uint message;
    public UIntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public int ptX;
    public int ptY;
  }

  [DllImport("user32.dll")]
  public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

  [DllImport("user32.dll")]
  public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

  [DllImport("user32.dll")]
  public static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  private static WinEventDelegate _proc;
  private static IntPtr _lastHwnd = IntPtr.Zero;

  private static string EscapeJson(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    StringBuilder sb = new StringBuilder(s.Length + 8);
    foreach (char c in s) {
      if (c == '\\\\') sb.Append("\\\\\\\\");
      else if (c == '"') sb.Append("\\\\\\"");
      else if (c == '\\r') sb.Append("\\\\r");
      else if (c == '\\n') sb.Append("\\\\n");
      else if (c == '\\t') sb.Append("\\\\t");
      else if (c >= 32) sb.Append(c);
    }
    return sb.ToString();
  }

  public static void Run() {
    _proc = (hook, evt, hwnd, idObj, idChild, thread, time) => {
      if (hwnd != IntPtr.Zero && hwnd != _lastHwnd) {
        _lastHwnd = hwnd;
        string procName = "";
        string clsName = "";
        string title = "";
        try {
          uint pid = 0;
          GetWindowThreadProcessId(hwnd, out pid);
          if (pid != 0) {
            using (Process p = Process.GetProcessById((int)pid)) {
              procName = p.ProcessName ?? "";
            }
          }
        } catch {}
        try {
          StringBuilder sbCls = new StringBuilder(256);
          if (GetClassName(hwnd, sbCls, sbCls.Capacity) > 0) clsName = sbCls.ToString();
        } catch {}
        try {
          StringBuilder sbTitle = new StringBuilder(256);
          if (GetWindowText(hwnd, sbTitle, sbTitle.Capacity) > 0) title = sbTitle.ToString();
        } catch {}
        Console.WriteLine("FGJSON:{\\"hwnd\\":\\"" + hwnd.ToInt64() + "\\",\\"processName\\":\\"" + EscapeJson(procName) + "\\",\\"className\\":\\"" + EscapeJson(clsName) + "\\",\\"title\\":\\"" + EscapeJson(title) + "\\"}");
        Console.Out.Flush();
      }
    };
    IntPtr hHook = SetWinEventHook(0x0003, 0x0003, IntPtr.Zero, _proc, 0, 0, 0x0000);
    if (hHook == IntPtr.Zero) return;
    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {}
    UnhookWinEvent(hHook);
  }
}
"@
[FgWatcher]::Run()
`.trim();

function parseForegroundEvent(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('FGJSON:')) {
    try {
      const parsed = JSON.parse(trimmed.slice(7));
      if (!parsed || parsed.hwnd === undefined || parsed.hwnd === null) return null;
      const hwnd = String(parsed.hwnd).trim();
      if (!/^-?\d+$/.test(hwnd)) return null;
      return {
        hwnd,
        processName: typeof parsed.processName === 'string' ? parsed.processName : '',
        className: typeof parsed.className === 'string' ? parsed.className : '',
        title: typeof parsed.title === 'string' ? parsed.title : ''
      };
    } catch (_) {
      return null;
    }
  }

  const m = trimmed.match(/^FG:(-?\d+)$/);
  if (!m) return null;
  return {
    hwnd: m[1],
    processName: '',
    className: '',
    title: ''
  };
}

function parseForegroundEventLine(line) {
  const evt = parseForegroundEvent(line);
  return evt ? evt.hwnd : null;
}

function createForegroundWatcher({
  onForegroundChange,
  debounceMs = 90,
  platform = process.platform,
  spawnFn = spawn
} = {}) {
  let child = null;
  let stopped = true;
  let debounceTimer = null;
  let lastHwnd = '';
  let buffer = '';

  function clearDebounce() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function handleLine(line) {
    const evt = parseForegroundEvent(line);
    if (!evt || !evt.hwnd || evt.hwnd === lastHwnd) return;
    lastHwnd = evt.hwnd;
    clearDebounce();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!stopped && typeof onForegroundChange === 'function') {
        onForegroundChange(evt.hwnd, evt);
      }
    }, debounceMs);
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    if (platform !== 'win32') return;

    try {
      const encoded = Buffer.from(FOREGROUND_HOOK_PS, 'utf16le').toString('base64');
      child = spawnFn('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle', 'Hidden',
        '-EncodedCommand', encoded
      ], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });

      if (child.stdout) {
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
          buffer += chunk;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            handleLine(line);
          }
        });
      }

      child.on('error', () => {
        child = null;
      });
      child.on('exit', () => {
        child = null;
      });
    } catch (_) {
      child = null;
    }
  }

  function stop() {
    stopped = true;
    clearDebounce();
    buffer = '';
    if (child) {
      try {
        child.kill();
      } catch (_) {}
      child = null;
    }
  }

  return {
    start,
    stop,
    isRunning: () => !stopped && Boolean(child)
  };
}

module.exports = {
  createForegroundWatcher,
  parseForegroundEvent,
  parseForegroundEventLine
};
