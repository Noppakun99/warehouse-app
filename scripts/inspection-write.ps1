# ลงสถานะตรวจรับผ่าน Excel COM — เรียกจาก scripts/inspection-entry.py apply เท่านั้น (ห้ามรันตรง)
# -Path = สำเนาใน workdir (ห้ามไฟล์ใน OneDrive — AutoSave) · -PlanPath = plan.json · -Mode recv|master
#   recv   = ไฟล์รับยา ชีท รับยา P/Q
#   master = ไฟล์ยอดคลัง ชีท รับเข้า P/Q + Master C/AX
# ด่าน: แถวตามแผนต้องมี รหัส+lot+บิล ตรง และสถานะ รอตรวจรับ · หลัง Calculate แถว Master ที่แก้ต้องไม่มี error
#       + แถวสรุปใต้ Master (X ลงท้าย ':') ต้องไม่มี "ไม่ถูกต้อง" — ไม่ผ่าน = ไม่ Save
# แม่แบบ: insp_1209.ps1 (09/12/2569) · ข้อกำหนดทั้งหมดใน .claude/skills/excel-com/SKILL.md
param([string]$Path, [string]$PlanPath, [string]$Mode, [string]$LogPath)
$ErrorActionPreference = 'Stop'
$log = New-Object System.Collections.Generic.List[string]
function Write-Log([string]$m) { $log.Add($m); $log | Out-File -FilePath $LogPath -Encoding utf8 }
function ConvertTo-Key($v) {
  if ($null -eq $v) { return '' }
  if ($v -is [double]) {
    if ($v -eq [math]::Floor($v)) { return ('{0:F0}' -f $v) }
    return $v.ToString([Globalization.CultureInfo]::InvariantCulture)
  }
  return ([string]$v).Trim()
}
function Set-CellV($cell, $val) {
  for ($i = 0; $i -lt 10; $i++) {
    try { [void][System.__ComObject].InvokeMember('Value2', [Reflection.BindingFlags]::SetProperty, $null, $cell, @(,$val)); return }
    catch { Start-Sleep -Milliseconds 500 }
  }
  throw "write failed $($cell.Address(0,0))"
}
function Test-Row($ws, $r, $codeCol, $lotCol, $billCol, $statCol, $t) {
  $c = ConvertTo-Key $ws.Cells($r, $codeCol).Value2
  $l = ConvertTo-Key $ws.Cells($r, $lotCol).Value2
  $b = ConvertTo-Key $ws.Cells($r, $billCol).Value2
  $s = ([string]$ws.Cells($r, $statCol).Value2).Trim()
  if ($c -ne $t.code -or $l -ne $t.lot -or $b -ne $t.bill) { throw "$($ws.Name)!$r [$c|$l|$b] != plan [$($t.code)|$($t.lot)|$($t.bill)]" }
  if ($s -ne 'รอตรวจรับ') { throw "$($ws.Name)!$r status [$s] != รอตรวจรับ" }
}

$plan = Get-Content -Path $PlanPath -Raw -Encoding UTF8 | ConvertFrom-Json
$dateVal = [double]([datetime]::ParseExact($plan.date_iso, 'yyyy-MM-dd', $null)).ToOADate()
# [ชีท, คอลัมน์ รหัส, lot, บิล, สถานะ, วันที่, รูปแบบวันที่, ชื่อฟิลด์แถวใน plan]
if ($Mode -eq 'recv') {
  $jobs = @(, @('รับยา', 2, 6, 8, 16, 17, '[$-1070000]d/mm/yyyy;@', 'recv_row'))
} elseif ($Mode -eq 'master') {
  $jobs = @(@('รับเข้า', 2, 6, 8, 16, 17, '[$-1070000]d/mm/yyyy;@', 'stock_row'),
            @('Master', 6, 11, 18, 3, 50, 'mm-dd-yy', 'master_row'))
} else { throw "Mode ต้องเป็น recv หรือ master" }

Write-Log "start $(Get-Date -Format s) mode=$Mode file=$Path targets=$($plan.targets.Count)"
$xl = New-Object -ComObject Excel.Application
try {
  $xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.ScreenUpdating = $false
  $xl.AutomationSecurity = 3; $xl.EnableEvents = $false
  $blank = $xl.Workbooks.Add(); $xl.Calculation = -4135
  $wb = $xl.Workbooks.Open($Path, 0)
  foreach ($j in $jobs) {
    $ws = $wb.Worksheets.Item($j[0])
    foreach ($t in $plan.targets) { Test-Row $ws ([int]$t.($j[7])) $j[1] $j[2] $j[3] $j[4] $t }
  }
  foreach ($j in $jobs) {
    $ws = $wb.Worksheets.Item($j[0])
    foreach ($t in $plan.targets) {
      $r = [int]$t.($j[7])
      Set-CellV $ws.Cells($r, $j[4]) 'ตรวจรับแล้ว'
      Set-CellV $ws.Cells($r, $j[5]) $dateVal
      $ws.Cells($r, $j[5]).NumberFormat = $j[6]
      Write-Log "$($j[0])!$r $($t.code)|$($t.lot)|$($t.bill) -> ตรวจรับแล้ว $($plan.date_iso)"
    }
  }
  $xl.Calculation = -4105
  $xl.Calculate()
  if ($Mode -eq 'master') {
    $m = $wb.Worksheets.Item('Master')
    $fail = @()
    foreach ($t in $plan.targets) {
      $r = [int]$t.master_row
      foreach ($c in 1..52) { if ($m.Cells($r, $c).Value2 -is [int]) { $fail += "Master error row $r col $c" } }
    }
    $u = $m.UsedRange; $last = $u.Row + $u.Rows.Count - 1
    $x = $m.Range("X1:X$last").Value2
    for ($i = 1; $i -le $last; $i++) {
      $txt = "$($x[$i,1])"
      if ($txt -match ':\s*$' -and $txt.Length -lt 120) {
        $vals = @(); foreach ($c in 'Y','Z','AA','AB','AC','AD') { $vals += "$($m.Range("$c$i").Value2)" }
        Write-Log "sum $txt $($vals -join ' | ')"
        if (($vals -join ' ') -match 'ไม่ถูกต้อง') { $fail += "summary $txt" }
      }
    }
    if ($fail.Count) { throw "checks failed: $($fail -join ', ') - not saved" }
  }
  $wb.Save()
  Write-Log "SAVED $($plan.targets.Count) targets"
  $wb.Close($false); $blank.Close($false)
}
catch {
  Write-Log "ERROR: $($_.Exception.Message) @ line $($_.InvocationInfo.ScriptLineNumber)"
  try { foreach ($w in @($xl.Workbooks)) { $w.Close($false) } } catch {}
  $script:failed = $true
}
finally {
  try { $xl.Calculation = -4105 } catch {}
  $xl.Quit()
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
  Write-Log 'DONE'
}
if ($script:failed) { exit 1 }
