/** Owner: B4. PowerShell probe script run by a long-lived powershell.exe via -EncodedCommand. */
export const PROBE_SCRIPT = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class TitoProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
}
"@
while ($true) {
  $hwnd = [TitoProbe]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 1024
  [void][TitoProbe]::GetWindowText($hwnd, $sb, $sb.Capacity)
  $title = $sb.ToString()
  $procId = 0
  [void][TitoProbe]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  $procName = ''
  if ($hwnd -eq [IntPtr]::Zero) { $title = '' } else {
    try { $procName = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { $procName = '' }
  }
  $lii = [TitoProbe+LASTINPUTINFO]::new()
  $lii.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf([TitoProbe+LASTINPUTINFO])
  [void][TitoProbe]::GetLastInputInfo([ref]$lii)
  $idleMs = [Environment]::TickCount - [int64]$lii.dwTime
  if ($idleMs -lt 0) { $idleMs += 4294967296 }
  $result = [ordered]@{ process = $procName; title = $title; idleMs = $idleMs }
  $result | ConvertTo-Json -Compress
  Start-Sleep -Seconds 5
}`
