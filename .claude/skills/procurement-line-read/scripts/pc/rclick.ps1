param([int]$X, [int]$Y, [string]$Out)
Add-Type @'
using System; using System.Runtime.InteropServices;
public class M { [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
 [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);
 [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
'@
[M]::SetProcessDPIAware() | Out-Null
[M]::SetCursorPos($X, $Y) | Out-Null; Start-Sleep -Milliseconds 150
[M]::mouse_event(8, 0, 0, 0, 0); [M]::mouse_event(16, 0, 0, 0, 0)
Start-Sleep -Milliseconds 1200
if ($Out) { & "$PSScriptRoot\shot.ps1" -Out $Out | Out-Null }
"clicked $X,$Y"
