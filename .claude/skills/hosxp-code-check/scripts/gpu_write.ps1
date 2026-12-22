# gpu_write.ps1 - write GPUID plan (gpu_write.csv from gpu_central.py) into a COPY of the central drug file (Desktop\yod-kongkhlang\<central>.xlsx, renamed from TPU_GPUID.xlsx 22/12/2569)
#   powershell -NoProfile -ExecutionPolicy Bypass -File gpu_write.ps1 -In <orig copy.xlsx> -Csv <gpu_write.csv> -Out <work.xlsx>
# ASCII-only on purpose (PowerShell 5.1 + Thai). Paths should be ASCII (scratchpad).
# op=set : row/code/company -> write J (GPUID) + evidence column
# op=add : append new row to Table1 (C..J + evidence). TPUID (K) is left empty on purpose:
#          a value in K would be read by seed-tpu.py as "user" priority and hide its own source checks.
param([Parameter(Mandatory)][string]$In, [Parameter(Mandatory)][string]$Csv, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
Copy-Item -LiteralPath $In -Destination $Out -Force
$plan = Import-Csv -LiteralPath $Csv -Encoding UTF8
# "หลักฐาน GPU (HosXP/TMT)"
$evHdr = (-join [char[]](0x0E2B, 0x0E25, 0x0E31, 0x0E01, 0x0E10, 0x0E32, 0x0E19)) + ' GPU (HosXP/TMT)'

function Set-CellV($cell, $val) {
    for ($i = 0; $i -lt 5; $i++) {
        try { [void][System.__ComObject].InvokeMember('Value2', [Reflection.BindingFlags]::SetProperty, $null, $cell, @(, $val)); return }
        catch { Start-Sleep -Milliseconds 400 }
    }
    throw "write failed $($cell.Address(0,0))"
}
function ConvertTo-CellNum($s) { if ($s -match '^\d+$') { [double]$s } else { $s } }

$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.AutomationSecurity = 3; $xl.EnableEvents = $false
$wb = $null
try {
    $wb = $xl.Workbooks.Open($Out)
    $xl.Calculation = -4135
    $ws = $wb.Worksheets.Item('GPU_TPU')
    $lo = $ws.ListObjects.Item('Table1')
    # columns by header position inside Table1 (C=1 ... N=12)
    $c0 = $lo.Range.Column
    $colCode = $c0; $colKind = $c0 + 1; $colName = $c0 + 2; $colUnit = $c0 + 3; $colLot = $c0 + 4; $colExp = $c0 + 5
    $colComp = $c0 + 6; $colGpu = $c0 + 7
    $ev = $null
    foreach ($lc in $lo.ListColumns) { if ($lc.Name -eq $evHdr) { $ev = $lc } }
    if (-not $ev) { $ev = $lo.ListColumns.Add(); $ev.Name = $evHdr }
    $colEv = $ev.Range.Column
    Write-Output ("table " + $lo.Range.Address(0, 0) + " evidence col " + $colEv)

    $nSet = 0; $nAdd = 0; $miss = @()
    $first = $lo.DataBodyRange.Row; $last = $first + $lo.ListRows.Count - 1
    foreach ($p in $plan) {
        if ($p.op -eq 'set') {
            $r = [int]$p.row
            $okRow = ((("" + $ws.Cells.Item($r, $colCode).Value2) -replace '\.0$', '') -eq $p.code) -and ("" + $ws.Cells.Item($r, $colComp).Value2).Trim() -eq $p.company.Trim()
            if (-not $okRow) {
                $r = 0
                for ($k = $first; $k -le $last; $k++) {
                    if ((("" + $ws.Cells.Item($k, $colCode).Value2) -replace '\.0$', '') -eq $p.code -and ("" + $ws.Cells.Item($k, $colComp).Value2).Trim() -eq $p.company.Trim()) { $r = $k; break }
                }
            }
            if ($r -eq 0) { $miss += $p.code; continue }
            if (("" + $ws.Cells.Item($r, $colGpu).Value2).Trim() -ne '') { $miss += ($p.code + ' (GPU already set)'); continue }
            Set-CellV $ws.Cells.Item($r, $colGpu) ([double]$p.gpu)
            Set-CellV $ws.Cells.Item($r, $colEv) ([string]$p.ev)
            $nSet++
        }
        elseif ($p.op -eq 'add') {
            $lr = $lo.ListRows.Add()
            $r = $lr.Range.Row
            Set-CellV $ws.Cells.Item($r, $colCode) (ConvertTo-CellNum $p.code)
            Set-CellV $ws.Cells.Item($r, $colKind) ([string]$p.kind)
            Set-CellV $ws.Cells.Item($r, $colName) ([string]$p.name)
            Set-CellV $ws.Cells.Item($r, $colUnit) ([string]$p.unit)
            if ($p.lot) { $ws.Cells.Item($r, $colLot).NumberFormat = '@'; Set-CellV $ws.Cells.Item($r, $colLot) ([string]$p.lot) }
            if ($p.exp -match '^\d{4}-\d{2}-\d{2}$') {
                $ws.Cells.Item($r, $colExp).NumberFormat = 'd/m/yyyy'
                Set-CellV $ws.Cells.Item($r, $colExp) ([datetime]::ParseExact($p.exp, 'yyyy-MM-dd', $null).ToOADate())
            }
            elseif ($p.exp) { Set-CellV $ws.Cells.Item($r, $colExp) ([string]$p.exp) }
            Set-CellV $ws.Cells.Item($r, $colComp) ([string]$p.company)
            if ($p.gpu) { Set-CellV $ws.Cells.Item($r, $colGpu) ([double]$p.gpu); Set-CellV $ws.Cells.Item($r, $colEv) ([string]$p.ev) }
            $nAdd++
        }
    }
    $xl.Calculation = -4105
    $xl.Calculate()
    $wb.Save()
    Write-Output ("set $nSet  add $nAdd  table " + $lo.Range.Address(0, 0))
    if ($miss.Count) { Write-Output ("NOT WRITTEN: " + ($miss -join ', ')) }
}
finally {
    if ($wb) { $wb.Close($false) }
    $xl.Quit()
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
}
