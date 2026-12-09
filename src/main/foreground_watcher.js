/**
 * Windows 零輪詢前景視窗切換監聽器 (foreground_watcher.js)
 *
 * 透過 Windows 原生 SetWinEventHook(EVENT_SYSTEM_FOREGROUND) 阻塞等待前景視窗變更，
 * 平時 CPU 佔用接近 0%，僅在使用者真正切換至其他視窗（例如 Windows 遠端桌面 RDP 或全螢幕程式）
 * 時觸發一次回呼，完全取代高干擾的定時 moveTop() 輪詢。
 * 不需管理員權限、不讀取視窗標題或內容。
 */

const { spawn } = require('child_process');

const FOREGROUND_HOOK_PS = `
Add-Type @"
using System;
using System.Runtime.InteropServices;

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

  private static WinEventDelegate _proc;
  private static IntPtr _lastHwnd = IntPtr.Zero;

  public static void Run() {
    _proc = (hook, evt, hwnd, idObj, idChild, thread, time) => {
      if (hwnd != IntPtr.Zero && hwnd != _lastHwnd) {
        _lastHwnd = hwnd;
        Console.WriteLine("FG:" + hwnd.ToInt64());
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

function parseForegroundEventLine(line) {
  const m = String(line || '').trim().match(/^FG:(-?\d+)$/);
  return m ? m[1] : null;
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
    const hwnd = parseForegroundEventLine(line);
    if (!hwnd || hwnd === lastHwnd) return;
    lastHwnd = hwnd;
    clearDebounce();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!stopped && typeof onForegroundChange === 'function') {
        onForegroundChange(hwnd);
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
  parseForegroundEventLine
};
