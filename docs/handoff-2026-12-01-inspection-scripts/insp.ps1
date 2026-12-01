param([string]$Dir, [string]$Mode)
$ErrorActionPreference = 'Stop'
$targets = @(
  @('1680032','269516','IV70/00559'),
  @('1501106','L690646','3001275237'),
  @('1501106','L690638','3001275237'),
  @('1600019','L690822','3001295140'),
  @('1570025','1174','IV261137458'),
  @('1670092','0726TZ10','IU6911258'),
  @('1430901','26T02145','112611006090'),
  @('1560001','AN-388','IV6911827')
)
$dateVal = [double]([datetime]'2026-12-01').ToOADate()
$log = Join-Path $Dir ("log_" + $Mode + ".txt")
"start $(Get-Date)" | Out-File $log -Encoding utf8
function Write-Log($m) { $m | Out-File $log -Append -Encoding utf8; Write-Host $m }
function ConvertTo-Key($v) {
  if ($null -eq $v) { return '' }
  if ($v -is [double]) { return ('{0:F0}' -f $v) }
  return ([string]$v).Trim()
}
function Set-CellV($cell, $val) {
  for ($i = 0; $i -lt 8; $i++) {
    try { [void][System.__ComObject].InvokeMember('Value2', [Reflection.BindingFlags]::SetProperty, $null, $cell, @(,$val)); return }
    catch { Start-Sleep -Milliseconds 500 }
  }
  throw "write failed $($cell.Address(0,0))"
}
function Update-Sheet($ws, $codeCol, $lotCol, $billCol, $statCol, $dateCol, $dateFmt) {
  $last = $ws.Cells($ws.Rows.Count, $codeCol).End(-4162).Row
  $codes = $ws.Range($ws.Cells(1,$codeCol), $ws.Cells($last,$codeCol)).Value2
  $lots  = $ws.Range($ws.Cells(1,$lotCol),  $ws.Cells($last,$lotCol)).Value2
  $bills = $ws.Range($ws.Cells(1,$billCol), $ws.Cells($last,$billCol)).Value2
  $plan = @()
  foreach ($t in $targets) {
    $hits = @()
    for ($r = 2; $r -le $last; $r++) {
      if ((ConvertTo-Key $codes[$r,1]) -eq $t[0] -and (ConvertTo-Key $lots[$r,1]) -eq $t[1] -and (ConvertTo-Key $bills[$r,1]) -eq $t[2]) { $hits += $r }
    }
    if ($hits.Count -ne 1) { throw "$($ws.Name) $($t -join '|') hits=$($hits.Count)" }
    $r = $hits[0]
    $st = [string]$ws.Cells($r, $statCol).Value2
    if ($st -ne 'รอตรวจรับ') { throw "$($ws.Name) row $r status=$st" }
    $plan += $r
    Write-Log "$($ws.Name) row $r $($t -join '|') status=$st"
  }
  foreach ($r in $plan) {
    Set-CellV $ws.Cells($r, $statCol) 'ตรวจรับแล้ว'
    Set-CellV $ws.Cells($r, $dateCol) $dateVal
    $ws.Cells($r, $dateCol).NumberFormat = $dateFmt
  }
  return ,$plan
}
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false
$xl.AutomationSecurity = 3
try {
  if ($Mode -eq 'recv') {
    $wb = $xl.Workbooks.Open((Join-Path $Dir 'work\รับจากการซื้อ_ยืม_ตุลา2567-2569.xlsm'))
    $xl.Calculation = -4135; $xl.EnableEvents = $false
    $ws = $wb.Worksheets.Item('รับยา')
    $plan = Update-Sheet $ws 2 6 8 16 17 '[$-1070000]d/mm/yyyy;@'
  } else {
    $wb = $xl.Workbooks.Open((Join-Path $Dir 'work\ยอดคลังยา_69.xlsm'))
    $xl.Calculation = -4135; $xl.EnableEvents = $false
    $plan = Update-Sheet $wb.Worksheets.Item('รับเข้า') 2 6 8 16 17 '[$-1070000]d/mm/yyyy;@'
    $planM = Update-Sheet $wb.Worksheets.Item('Master') 6 11 18 3 50 'mm-dd-yy'
  }
  $xl.Calculation = -4105
  $xl.Calculate()
  if ($Mode -eq 'master') {
    $m = $wb.Worksheets.Item('Master')
    foreach ($r in $planM) {
      foreach ($c in 1..52) { $v = $m.Cells($r,$c).Value2; if ($v -is [int]) { throw "error value Master row $r col $c" } }
    }
  }
  $wb.Save()
  Write-Log "saved"
  $wb.Close($false)
} finally {
  $xl.EnableEvents = $true
  $xl.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
}
