param([string]$Front = '')
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public class W {
  public delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP f, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public struct RECT { public int L, T, R, B; }
}
'@
[W]::SetProcessDPIAware() | Out-Null
$ids = (Get-Process LINE -ErrorAction SilentlyContinue).Id
$list = New-Object System.Collections.ArrayList
[W]::EnumWindows({ param($h, $l)
  $p = 0; [W]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
  if ($ids -contains $p -and [W]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 256; [W]::GetWindowText($h, $sb, 256) | Out-Null
    $r = New-Object W+RECT; [W]::GetWindowRect($h, [ref]$r) | Out-Null
    [void]$list.Add([pscustomobject]@{ H = $h; T = $sb.ToString(); R = "$($r.L),$($r.T),$($r.R),$($r.B)" })
  }; $true }, [IntPtr]::Zero) | Out-Null
$list | ForEach-Object { "$($_.H) | $($_.T) | $($_.R)" }
if ($Front) { foreach ($h in $Front.Split(',')) { $hp = [IntPtr][long]$h; [W]::ShowWindow($hp, 9) | Out-Null; [W]::SetForegroundWindow($hp) | Out-Null; Start-Sleep -Milliseconds 400 } }
