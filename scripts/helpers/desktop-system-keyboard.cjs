const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const powershell = String.raw`
$ErrorActionPreference = 'Stop'
$WindowHandle = $env:OFMP_KEY_TEST_HWND
$KeyName = $env:OFMP_KEY_TEST_MODIFIER
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OfmpNativeKeyboard {
  [StructLayout(LayoutKind.Sequential)] public struct KeyboardInput {
    public ushort virtualKey;
    public ushort scanCode;
    public uint flags;
    public uint time;
    public UIntPtr extraInfo;
  }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public KeyboardInput keyboard;
    [FieldOffset(0)] public MouseInput mouse;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MouseInput {
    public int x, y;
    public uint data, flags, time;
    public UIntPtr extraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct Input {
    public uint type;
    public InputUnion union;
  }
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int command);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint attach, uint attachTo, bool attachState);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hwnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int count);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder name, int count);
  public static string DescribeForeground() {
    var hwnd = GetForegroundWindow();
    var name = new System.Text.StringBuilder(128);
    var title = new System.Text.StringBuilder(128);
    GetClassName(hwnd, name, name.Capacity);
    GetWindowText(hwnd, title, title.Capacity);
    uint pid;
    GetWindowThreadProcessId(hwnd, out pid);
    return hwnd + " class=" + name + " process=" + pid + " title=" + title;
  }
  public static Input Key(ushort vk, bool up) {
    var item = new Input(); item.type = 1;
    item.union.keyboard.virtualKey = vk;
    item.union.keyboard.flags = up ? 2u : 0u;
    return item;
  }
  public static uint Chord(ushort[] modifiers, ushort trigger, bool modifierFirst) {
    var events = new System.Collections.Generic.List<Input>();
    foreach (var modifier in modifiers) events.Add(Key(modifier, false));
    events.Add(Key(trigger, false));
    if (!modifierFirst) events.Add(Key(trigger, true));
    for (int index = modifiers.Length - 1; index >= 0; index--) events.Add(Key(modifiers[index], true));
    if (modifierFirst) events.Add(Key(trigger, true));
    uint sent = 0;
    foreach (var key in events) {
      if (SendInput(1, new[] { key }, Marshal.SizeOf(typeof(Input))) != 1)
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      sent++;
      System.Threading.Thread.Sleep(35);
    }
    return sent;
  }
}
'@
$hwnd = [IntPtr]::new([Int64]$WindowHandle)
[void][OfmpNativeKeyboard]::ShowWindow($hwnd, 9)
$foregroundBefore = [OfmpNativeKeyboard]::GetForegroundWindow()
$currentThread = [OfmpNativeKeyboard]::GetCurrentThreadId()
[uint32]$foregroundProcess = 0
$foregroundThread = [OfmpNativeKeyboard]::GetWindowThreadProcessId($foregroundBefore, [ref]$foregroundProcess)
[uint32]$targetProcess = 0
$targetThread = [OfmpNativeKeyboard]::GetWindowThreadProcessId($hwnd, [ref]$targetProcess)
[void][OfmpNativeKeyboard]::AttachThreadInput($currentThread, $foregroundThread, $true)
[void][OfmpNativeKeyboard]::AttachThreadInput($currentThread, $targetThread, $true)
[void][OfmpNativeKeyboard]::SetForegroundWindow($hwnd)
[void][OfmpNativeKeyboard]::BringWindowToTop($hwnd)
Start-Sleep -Milliseconds 80
$foreground = [OfmpNativeKeyboard]::GetForegroundWindow()
if ($foreground -ne $hwnd) {
  [void][OfmpNativeKeyboard]::AttachThreadInput($currentThread, $targetThread, $false)
  [void][OfmpNativeKeyboard]::AttachThreadInput($currentThread, $foregroundThread, $false)
  throw "Native keyboard refused to type: target window is not foreground (target=$hwnd foreground=$foreground)"
}
[void][OfmpNativeKeyboard]::AttachThreadInput($currentThread, $targetThread, $false)
[void][OfmpNativeKeyboard]::AttachThreadInput($currentThread, $foregroundThread, $false)
$modifiers = foreach ($name in ($KeyName -split '\+')) {
  switch ($name) { 'Shift' { 0xA0 } 'Control' { 0xA2 } 'Alt' { 0xA4 } default { throw "Unsupported modifier $name" } }
}
$sent = [OfmpNativeKeyboard]::Chord([uint16[]]$modifiers, [uint16]$env:OFMP_KEY_TEST_TRIGGER, $env:OFMP_KEY_TEST_RELEASE_ORDER -eq 'modifier')
Start-Sleep -Milliseconds 120
Write-Output "NATIVE_KEY_SENT modifier=$KeyName target=$hwnd foreground=$([OfmpNativeKeyboard]::DescribeForeground()) events=$sent"
`;

async function sendNativeSpaceChord(browserWindow, modifier, { modifierFirst = false, trigger = 32 } = {}) {
  if (!modifier.split('+').every(key => ['Shift', 'Control', 'Alt'].includes(key))) throw new Error(`Unsupported modifier: ${modifier}`);
  const handle = browserWindow.getNativeWindowHandle().readBigUInt64LE().toString();
  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', powershell,
  ], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, OFMP_KEY_TEST_HWND: handle, OFMP_KEY_TEST_MODIFIER: modifier,
      OFMP_KEY_TEST_TRIGGER: String(trigger),
      OFMP_KEY_TEST_RELEASE_ORDER: modifierFirst ? 'modifier' : 'trigger' },
  });
  return stdout.trim();
}

module.exports = { sendNativeSpaceChord };
