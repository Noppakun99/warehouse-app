# ลงบิลยาผ่าน Excel COM — เรียกจาก scripts/bill-entry.py apply เท่านั้น (ห้ามรันตรง)
# -RecvPath/-StockPath = สำเนาใน workdir (ห้ามไฟล์ใน OneDrive — AutoSave) · -PlanPath = plan.json · -LogPath = log utf8
# ลำดับ (ตามกับดัก /excel-com): ไฟล์รับยา ชีท รับยา ต่อท้ายตาราง → Save ปิด → ยอดคลัง Master แทรกแถวใต้แถวต้นแบบ
#   (ListRows.Add + Formula2R1C1) → Calculate → รับเข้า เขียนค่าใต้ตาราง (ห้าม ListRows.Add) → ด่าน → Save
# แถวต้นแบบ/แถวปลายทางคิดใน bill-entry.py ที่เดียว — ที่นี่แค่ assert ว่าตรงแผนแล้วเขียน · ด่านไม่ผ่าน = ไม่ Save (exit 1)
# แม่แบบ: bill1214.ps1 (ลงบิลจริง 14/12/2569) · ข้อกำหนดทั้งหมดใน .claude/skills/excel-com/SKILL.md
param([string]$RecvPath, [string]$StockPath, [string]$PlanPath, [string]$LogPath)
$ErrorActionPreference = 'Stop'
$log = New-Object System.Collections.Generic.List[string]
function Write-Log([string]$msg) { $log.Add($msg); $log | Out-File -FilePath $LogPath -Encoding utf8 }
function Set-CellV($rng, $v) {
  if ($v -is [int] -or $v -is [long] -or $v -is [decimal]) { $v = [double]$v }
  $lastErr = $null
  for ($try = 0; $try -lt 25; $try++) {
    try { [void][System.__ComObject].InvokeMember('Value2', [Reflection.BindingFlags]::SetProperty, $null, $rng, @(,$v)); return } catch { $lastErr = $_ }
    Start-Sleep -Milliseconds 500
  }
  throw "cannot write $($rng.Address()) : $($lastErr.Exception.Message)"
}
function Set-Fmt($rng, [string]$f) {
  for ($try = 0; $try -lt 10; $try++) { try { $rng.NumberFormat = $f; return } catch { Start-Sleep -Milliseconds 500 } }
  throw "cannot format $($rng.Address())"
}
function Invoke-Calc($app) {
  for ($try = 0; $try -lt 10; $try++) { try { $app.Calculate(); return } catch { Start-Sleep -Milliseconds 700 } }
  throw 'cannot calculate'
}
function Test-XlErr($v) { return ($v -is [int]) -and ($v -lt -2146820000) }
function ConvertTo-Key($v) {
  if ($null -eq $v) { return '' }
  if ($v -is [double]) {
    if ($v -eq [math]::Floor($v)) { return ('{0:F0}' -f $v) }
    return $v.ToString([Globalization.CultureInfo]::InvariantCulture)
  }
  return ([string]$v).Trim()
}
function ConvertTo-Serial([string]$iso) { return [double]([datetime]::ParseExact($iso, 'yyyy-MM-dd', $null)).ToOADate() }
function ConvertTo-CellV($v) { if ($v -match '^\d{4}-\d{2}-\d{2}$') { return (ConvertTo-Serial $v) } return [string]$v }
function Get-Summary($ws) {
  $u = $ws.UsedRange; $lastRow = $u.Row + $u.Rows.Count - 1
  $x = $ws.Range("X1:X$lastRow").Value2
  $out = [ordered]@{}
  for ($i = 1; $i -le $lastRow; $i++) {
    $txt = "$($x[$i,1])"
    if ($txt -match ':\s*$' -and $txt.Length -lt 120) {
      $vals = @(); foreach ($c in 'Y','Z','AA','AB','AC','AD','AE','AF','AG','AH','AI','AJ') { $vals += $ws.Range("$c$i").Value2 }
      $out["$txt"] = $vals
    }
  }
  return $out
}
function Test-SummaryChanged($oldVals, $newVals) {
  for ($i = 0; $i -lt $oldVals.Count; $i++) {
    $p = $oldVals[$i]; $q = $newVals[$i]
    if ($p -is [double] -and $q -is [double]) { if ([math]::Abs($p - $q) -gt 0.005) { return $true } }
    elseif ("$p" -ne "$q") { return $true }
  }
  return $false
}

$plan = Get-Content -Path $PlanPath -Raw -Encoding UTF8 | ConvertFrom-Json
$RECV_DATE = ConvertTo-Serial $plan.recv_date_iso
$EXPECT_LAST = [int]$plan.recv_last_row
$BILL_TOTAL = [double]$plan.grand_total
# Y รวมที่ควรเพิ่ม — ชนิด คืน Y = 0 ตามสูตร (plan เก่าไม่มี grand_y = เท่ายอดบิล)
$Y_TOTAL = if ($null -ne $plan.grand_y) { [double]$plan.grand_y } else { $BILL_TOTAL }
$SNAP = [string]$plan.snapshot_sheet
$lines = @($plan.lines | Sort-Object { [int]$_.idx })
Write-Log "start $(Get-Date -Format s) lines=$($lines.Count) total=$BILL_TOTAL snapshot=$SNAP"

$xl = New-Object -ComObject Excel.Application
$autoFillOld = $null
try {
  $xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.ScreenUpdating = $false
  $xl.AutomationSecurity = 3; $xl.EnableEvents = $false
  $blank = $xl.Workbooks.Add(); $xl.Calculation = -4135
  $autoFillOld = $xl.AutoCorrect.AutoFillFormulasInLists
  $xl.AutoCorrect.AutoFillFormulasInLists = $false

  # ===== ไฟล์รับยา (ทำก่อน แล้วปิด) =====
  $wbR = $xl.Workbooks.Open($RecvPath, 0)
  $wsR = $wbR.Worksheets.Item('รับยา')
  $loR = $wsR.ListObjects.Item(1)
  $scan = $EXPECT_LAST + 300
  $dv = $wsR.Range("D1:D$scan").Value2
  $lastR = 0; for ($i = 2; $i -le $scan; $i++) { if ("$($dv[$i,1])" -ne '') { $lastR = $i } }
  if ($lastR -ne $EXPECT_LAST) { throw "แถวสุดท้ายรับยา $lastR ไม่ใช่ $EXPECT_LAST ตามแผน" }
  # แถวต้นแบบรูปแบบ = แถวสุดท้ายของตาราง (บิลที่ลงล่าสุด)
  $src = $lastR
  $FMT_BILL = ConvertTo-Key $wsR.Range("H$src").Value2; $FMT_CODE = ConvertTo-Key $wsR.Range("B$src").Value2
  Write-Log "รับยา แถวต้นแบบรูปแบบ $src ($FMT_BILL / $FMT_CODE) · ตาราง $($loR.Range.Address($false,$false))"

  $rr = $lastR + 1
  foreach ($ln in $lines) {
    if ($rr -ne [int]$ln.rr) { throw "รับยา แถวใหม่ $rr ไม่ตรงแผน $($ln.rr)" }
    foreach ($c in 1..20) { Set-Fmt ($wsR.Cells.Item($rr, $c)) ($wsR.Cells.Item($src, $c).NumberFormat) }
    foreach ($col in 'K','L','N','S') { $cel = $wsR.Range("$col$rr"); if ($cel.HasArray) { $cel.CurrentArray.ClearContents() | Out-Null } }
    Set-CellV ($wsR.Range("A$rr")) (ConvertTo-CellV $ln.req)
    Set-CellV ($wsR.Range("B$rr")) ([string]$ln.code)
    Set-CellV ($wsR.Range("C$rr")) ([string]$ln.form)
    Set-CellV ($wsR.Range("D$rr")) ([string]$ln.name)
    Set-CellV ($wsR.Range("E$rr")) ([string]$ln.etype)
    Set-Fmt ($wsR.Range("F$rr")) '@'
    Set-CellV ($wsR.Range("F$rr")) ([string]$ln.lot)
    Set-CellV ($wsR.Range("G$rr")) (ConvertTo-Serial $ln.exp)
    Set-Fmt ($wsR.Range("H$rr")) '@'
    Set-CellV ($wsR.Range("H$rr")) ([string]$ln.bill)
    Set-CellV ($wsR.Range("I$rr")) ([string]$ln.po)
    Set-CellV ($wsR.Range("J$rr")) ([double]$ln.qty)
    Set-CellV ($wsR.Range("K$rr")) ([string]$ln.unit)
    Set-CellV ($wsR.Range("L$rr")) ([double]$ln.price)
    Set-CellV ($wsR.Range("M$rr")) ([double]$ln.total)
    Set-CellV ($wsR.Range("O$rr")) ($RECV_DATE)
    Set-CellV ($wsR.Range("P$rr")) ([string]$ln.pstat)
    Set-CellV ($wsR.Range("Q$rr")) ('-')
    Set-CellV ($wsR.Range("R$rr")) ([string]$ln.co)
    Set-CellV ($wsR.Range("S$rr")) ([string]$ln.prev)
    # ต้นแบบสูตร = แถวล่างสุดที่ช่องนั้นเป็นสูตรจริง — แถวสุดท้ายอาจพิมพ์ทับเป็นค่า (14/12/2569: Speeda แถว 3315
    # AB/AD ข้อความยกเว้น "ไม่รับแลกเปลี่ยนคืนทุกกรณี" ติดไปทุกแถวใหม่ 3316–3322 เพราะ copy จาก $lastR ตรงๆ)
    foreach ($col in 'N','W','X','Y','Z','AA','AB','AC','AD') {
      $fr = $lastR
      while ($fr -gt 2 -and -not $wsR.Range("$col$fr").HasFormula) { $fr-- }
      if (-not $wsR.Range("$col$fr").HasFormula) { throw "รับยา คอลัมน์ $col ไม่พบแถวต้นแบบที่เป็นสูตร" }
      if ($fr -ne $lastR -and $rr -eq $lastR + 1) { Write-Log "รับยา $col ต้นแบบสูตรแถว $fr (แถว $lastR เป็นค่าพิมพ์ทับ)" }
      $dst = $wsR.Range("$col$rr")
      if ($dst.HasArray) { $dst.CurrentArray.ClearContents() | Out-Null }
      $dst.Formula2R1C1 = $wsR.Range("$col$fr").Formula2R1C1
      Set-Fmt $dst ($wsR.Range("$col$fr").NumberFormat)
    }
    Write-Log "รับยา แถวใหม่ $rr $($ln.code) lot $($ln.lot) qty $($ln.qty)"
    $rr++
  }
  $lastNewR = $rr - 1
  Invoke-Calc $xl
  $failR = @()
  if (($loR.Range.Row + $loR.Range.Rows.Count - 1) -ne $lastNewR) { $failR += "ตารางรับยาไม่ขยาย $($loR.Range.Address($false,$false))" }
  $sumN = 0.0
  foreach ($ln in $lines) {
    $i = [int]$ln.rr
    foreach ($col in 'K','L','M','S') { if ($wsR.Range("$col$i").HasFormula) { $failR += "รับยา $col$i เป็นสูตร" } }
    $rowV = $wsR.Range("A${i}:AD$i").Value2
    for ($c = 1; $c -le 30; $c++) { if (Test-XlErr $rowV[1,$c]) { $failR += "รับยา แถว $i คอลัมน์ $c error" } }
    $nv = [double]$wsR.Range("N$i").Value2
    if ([math]::Abs($nv - [double]$ln.total) -gt 0.005) { $failR += "รับยา N$i = $nv ไม่ตรงบิล $($ln.total)" }
    $sumN += $nv
    Write-Log "รับยา $i A=$($wsR.Range("A$i").Text) B=$($rowV[1,2]) D=$($rowV[1,4]) F=$($rowV[1,6]) G=$($wsR.Range("G$i").Text) H=$($rowV[1,8]) I=$($rowV[1,9]) J=$($rowV[1,10]) K=$($rowV[1,11]) L=$($rowV[1,12]) M=$($rowV[1,13]) N=$nv O=$($wsR.Range("O$i").Text) R=$($rowV[1,18]) S=$($rowV[1,19])"
  }
  if ([math]::Abs($sumN - $BILL_TOTAL) -gt 0.005) { $failR += "ผลรวม N = $sumN ไม่ตรงยอดรวมบิล $BILL_TOTAL" }
  if ($failR.Count -gt 0) { foreach ($x in $failR) { Write-Log "FAIL $x" }; throw 'ด่านรับยาไม่ผ่าน - ไม่ Save' }
  $recvRows = @{}
  foreach ($ln in $lines) { $recvRows[[int]$ln.rr] = $wsR.Range("A$($ln.rr):AD$($ln.rr)").Value2 }
  $xl.Calculation = -4105
  $wbR.Save(); Write-Log 'SAVED รับยา'
  $wbR.Close($false)
  $xl.Calculation = -4135

  # ===== ไฟล์ยอดคลัง: Master =====
  $wbS = $xl.Workbooks.Open($StockPath, 0)
  $ws = $wbS.Worksheets.Item('Master')
  $lo = $ws.ListObjects.Item(1)
  $last = $lo.Range.Row + $lo.Range.Rows.Count - 1
  if ($last -ne [int]$plan.master_last_row) { throw "ตาราง Master จบแถว $last ไม่ใช่ $($plan.master_last_row) ตามแผน" }
  $beforeSum = @{}
  foreach ($sn in $SNAP, 'Master') { $beforeSum[$sn] = Get-Summary $wbS.Worksheets.Item($sn) }
  $yBefore = 0.0; $yv = $ws.Range("Y2:Y$last").Value2
  for ($i = 1; $i -le ($last - 1); $i++) { if ($yv[$i,1] -is [double]) { $yBefore += $yv[$i,1] } }

  # ต้นแบบต้องตรงแผนก่อนแทรกแถวแรก (แทรกจากล่างขึ้นบน แถวต้นแบบที่เหลือจึงไม่เลื่อน)
  foreach ($ln in $lines) {
    $t = [int]$ln.tpl
    $got = "$(ConvertTo-Key $ws.Range("F$t").Value2)|$(ConvertTo-Key $ws.Range("H$t").Value2)|$(ConvertTo-Key $ws.Range("I$t").Value2)"
    if ($got -ne "$($ln.code)|$($ln.name)|$($ln.unit)") { throw "Master แถวต้นแบบ $t [$got] ไม่ตรงแผน [$($ln.code)|$($ln.name)|$($ln.unit)]" }
  }
  foreach ($ln in ($lines | Sort-Object @{ Expression = { [int]$_.tpl }; Descending = $true }, @{ Expression = { [int]$_.idx }; Descending = $true })) {
    $tplRow = [int]$ln.tpl
    $codeV = [string]$ln.code; if ($codeV -match '^\d+$') { $codeV = [double]$codeV }
    $nr = $tplRow + 1
    $null = $lo.ListRows.Add($nr - $lo.Range.Row)
    for ($c = 1; $c -le $lo.Range.Columns.Count; $c++) {
      $from = $ws.Cells.Item($tplRow, $c); $dst = $ws.Cells.Item($nr, $c)
      if ($from.HasFormula) {
        $f2 = $from.Formula2R1C1
        # T (ปริมาณออก) แถวต้นแบบอาจถูกบวก/ลบยอดมือท้ายสูตร (Master 714 NaCl "+5" ชดเชยเบิกก่อนเริ่มงวด · 17/12/2569) — แถวใหม่ต้องไม่ติดไปด้วย
        if ($c -eq 20 -and $f2 -match '^(=LET\(.*\)\)\)\))\s*[+-]\s*\d+(\.\d+)?$') { $f2 = $Matches[1]; Write-Log "Master $nr T: ตัดยอดปรับมือท้ายสูตรแถวต้นแบบ $tplRow ออก" }
        $dst.Formula2R1C1 = $f2
      } else { if ($dst.HasArray) { $dst.CurrentArray.ClearContents() | Out-Null } else { $dst.ClearContents() | Out-Null } }
      Set-Fmt $dst ($from.NumberFormat)
    }
    Set-Fmt ($ws.Range("K$nr")) '@'
    Set-Fmt ($ws.Range("R$nr")) '@'
    $vals = [ordered]@{
      A = $ws.Range("A$tplRow").Value2; B = [string]$ln.mB; C = [string]$ln.mC
      D = $ws.Range("D$tplRow").Value2; E = $ws.Range("E$tplRow").Value2; F = $codeV
      G = [string]$ln.form; H = [string]$ln.name; I = [string]$ln.unit
      J = [double]$ln.price; K = [string]$ln.lot; L = (ConvertTo-Serial $ln.exp); M = [string]$ln.mtype; N = [double]$ln.qty
      O = $RECV_DATE; P = [double]$ln.qty; Q = [string]$ln.co; R = [string]$ln.bill
      V = [double]0; W = [double]0; AC = [double]0
    }
    foreach ($key in $vals.Keys) {
      if ($ws.Range("$key$nr").HasFormula) { throw "Master $key$nr ต้นแบบเป็นสูตร แต่จะเขียนค่า" }
      if ($null -eq $vals[$key]) { continue }
      Set-CellV ($ws.Range("$key$nr")) ($vals[$key])
    }
    Write-Log "Master แทรกแถว $nr $($ln.code) lot $($ln.lot)"
  }
  Invoke-Calc $xl

  # ===== ชีท รับเข้า: เขียนค่าใต้ตาราง ห้าม ListRows.Add =====
  $wsI = $wbS.Worksheets.Item('รับเข้า')
  $loI = $wsI.ListObjects.Item(1)
  if ((ConvertTo-Key $wsI.Range("H$src").Value2) -ne $FMT_BILL -or (ConvertTo-Key $wsI.Range("B$src").Value2) -ne $FMT_CODE) { throw "รับเข้า แถว $src ไม่ตรงแถวต้นแบบรับยา" }
  foreach ($ln in $lines) { if ("$($wsI.Range("D$($ln.rr)").Value2)" -ne '') { throw "รับเข้า แถว $($ln.rr) ไม่ว่าง" } }
  foreach ($ln in $lines) {
    $i = [int]$ln.rr
    for ($c = 1; $c -le 30; $c++) { Set-Fmt ($wsI.Cells.Item($i, $c)) ($wsI.Cells.Item($src, $c).NumberFormat) }
    for ($c = 1; $c -le 30; $c++) {
      $v = $recvRows[$i][1,$c]
      if ($null -eq $v) { continue }
      $cellI = $wsI.Cells.Item($i, $c)
      if ($v -is [string] -and $v -match '^[\d.,\-]+%?$' -and "$($cellI.NumberFormat)" -ne '@') {
        $fmtOld = "$($cellI.NumberFormat)"
        Set-Fmt $cellI '@'
        Set-CellV $cellI ($v)
        Set-Fmt $cellI $fmtOld
      } else {
        Set-CellV $cellI ($v)
      }
    }
    Write-Log "รับเข้า แถวใหม่ $i"
  }
  Invoke-Calc $xl

  # ===== ด่าน =====
  $fail = @()
  $lastI = $loI.Range.Row + $loI.Range.Rows.Count - 1
  if ($lastI -ne $lastNewR) { $fail += "ตารางรับเข้าไม่ขยาย $($loI.Range.Address($false,$false))" }
  foreach ($ln in $lines) {
    $i = [int]$ln.rr
    for ($c = 1; $c -le 30; $c++) {
      $p = $recvRows[$i][1,$c]; $q = $wsI.Cells.Item($i, $c).Value2
      if ($p -is [double] -and $q -is [double]) { $same = [math]::Abs($p - $q) -lt 1e-9 } else { $same = ("$p".Trim() -eq "$q".Trim()) }
      if (-not $same) { $fail += "รับเข้า แถว $i คอลัมน์ $c [$q] ไม่ตรงรับยา [$p]" }
    }
  }
  $last = $lo.Range.Row + $lo.Range.Rows.Count - 1
  $colF = $ws.Range("F1:F$last").Value2; $colK = $ws.Range("K1:K$last").Value2; $colR = $ws.Range("R1:R$last").Value2
  foreach ($ln in $lines) {
    $hit = @(); for ($i = 2; $i -le $last; $i++) { if ((ConvertTo-Key $colF[$i,1]) -eq $ln.code -and "$($colK[$i,1])" -eq $ln.lot -and "$($colR[$i,1])" -eq $ln.bill) { $hit += $i } }
    if ($hit.Count -ne 1) { $fail += "Master หา $($ln.code) lot $($ln.lot) ได้ $($hit.Count) แถว"; continue }
    $i = $hit[0]
    if ($i -ne [int]$ln.mr) { $fail += "Master $($ln.code) lot $($ln.lot) อยู่แถว $i ไม่ใช่ $($ln.mr) ตามแผน" }
    $vv = $ws.Range("A${i}:AX$i").Value2
    $pv = $ws.Range("A$($i - 1):AX$($i - 1)").Value2
    for ($c = 1; $c -le 50; $c++) { if (Test-XlErr $vv[1,$c]) { $fail += "Master แถว $i คอลัมน์ $c error" } }
    Write-Log "Master $i B=$($vv[1,2]) C=$($vv[1,3]) E=$($vv[1,5]) F=$($vv[1,6]) H=$($vv[1,8]) I=$($vv[1,9]) J=$($vv[1,10]) K=$($vv[1,11]) L=$($ws.Range("L$i").Text) M=$($vv[1,13]) N=$($vv[1,14]) O=$($ws.Range("O$i").Text) P=$($vv[1,16]) Q=$($vv[1,17]) R=$($vv[1,18]) S=$($vv[1,19]) T=$($vv[1,20]) U=$($vv[1,21]) X=$($vv[1,24]) Y=$($vv[1,25]) Z=$($vv[1,26]) AA=$($vv[1,27]) AB=$($vv[1,28]) AC=$($vv[1,29]) AQ=$($vv[1,43]) AR=$($vv[1,44]) AW=$($vv[1,49])"
    if ([double]$vv[1,21] -ne [double]$ln.qty) { $fail += "Master $i U = $($vv[1,21])" }
    if ([double]$vv[1,20] -ne 0) { $fail += "Master $i T = $($vv[1,20])" }
    $yRow = [double]$vv[1,25]
    $yExp = if ($null -ne $ln.y) { [double]$ln.y } else { [double]$ln.total }
    if ([math]::Abs($yRow - $yExp) -gt 0.005) { $fail += "Master $i Y = $yRow ไม่ใช่ $yExp" }
    if ([double]$vv[1,27] -ne 0) { $fail += "Master $i AA ไม่เป็น 0" }
    if ("$($vv[1,43])" -ne "$($pv[1,43])") { $fail += "Master $i packsize $($vv[1,43]) ต้นแบบ $($pv[1,43])" }
    if ("$($vv[1,44])" -ne "$($pv[1,44])") { $fail += "Master $i หน่วยย่อย $($vv[1,44]) ต้นแบบ $($pv[1,44])" }
    if ("$($vv[1,24])" -ne "$($pv[1,24])") { $fail += "Master $i Safety Stock $($vv[1,24]) ต้นแบบ $($pv[1,24])" }
    if ("$($vv[1,49])" -ne $ln.po) { $fail += "Master $i AW = $($vv[1,49]) ไม่ใช่ $($ln.po)" }
  }
  $yAfter = 0.0; $yv = $ws.Range("Y2:Y$last").Value2
  for ($i = 1; $i -le ($last - 1); $i++) { if ($yv[$i,1] -is [double]) { $yAfter += $yv[$i,1] } }
  Write-Log "Y รวมตาราง ก่อน $yBefore หลัง $yAfter ต่าง $($yAfter - $yBefore)"
  if ([math]::Abs(($yAfter - $yBefore) - $Y_TOTAL) -gt 0.01) { $fail += "Y เพิ่ม $($yAfter - $yBefore) ไม่เท่าที่คาด $Y_TOTAL (ยอดบิล $BILL_TOTAL)" }
  $nowOld = Get-Summary $wbS.Worksheets.Item($SNAP)
  foreach ($kk in $beforeSum[$SNAP].Keys) {
    if (-not $nowOld.Contains($kk)) { $fail += "[$SNAP] ไม่พบแถวสรุป $kk"; continue }
    if (Test-SummaryChanged $beforeSum[$SNAP][$kk] $nowOld[$kk]) { $fail += "[$SNAP] แถวสรุปเปลี่ยน: $kk" }
  }
  $nowCur = Get-Summary $wbS.Worksheets.Item('Master')
  foreach ($kk in @($nowCur.Keys)) {
    if (($nowCur[$kk] -join ' ') -match 'ไม่ถูกต้อง') { $fail += "[Master] ด่านแถวสรุปไม่ผ่าน: $kk" }
    if ($kk -match 'นำไปใช้เดือนถัดไป') {
      Write-Log "ก่อน $kk $($beforeSum['Master'][$kk] -join ' | ')"
      Write-Log "หลัง $kk $($nowCur[$kk] -join ' | ')"
      if ([math]::Abs([double]$beforeSum['Master'][$kk][4] - [double]$nowCur[$kk][4]) -gt 0.005) { $fail += "[Master] AC เปลี่ยน: $kk" }
    }
  }
  if ($fail.Count -gt 0) { foreach ($x in $fail) { Write-Log "FAIL $x" }; throw 'ด่านไม่ผ่าน - ไม่ Save' }
  $xl.Calculation = -4105
  $wbS.Save(); Write-Log 'SAVED ยอดคลัง'
  $wbS.Close($false); $blank.Close($false)
}
catch {
  Write-Log "ERROR: $($_.Exception.Message) @ line $($_.InvocationInfo.ScriptLineNumber)"
  try { foreach ($w in @($xl.Workbooks)) { $w.Close($false) } } catch {}
  $script:failed = $true
}
finally {
  if ($null -ne $autoFillOld) { try { $xl.AutoCorrect.AutoFillFormulasInLists = $autoFillOld } catch {} }
  try { $xl.Calculation = -4105 } catch {}
  $xl.Quit(); [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
  Write-Log 'DONE'
}
if ($script:failed) { exit 1 }
