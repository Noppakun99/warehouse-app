# cells_write.ps1 - write single cells (from CSV) into a COPY of an .xlsx, keeping everything else (user formatting/edits)
#   powershell -NoProfile -ExecutionPolicy Bypass -File cells_write.ps1 -In <orig copy.xlsx> -Csv <cells.csv> -Out <work.xlsx>
# cells.csv (UTF-8 BOM): sheet,addr,value,text   text=1 -> keep as text ('@'), else let Excel parse
# Use for patching a report the user already edited (e.g. head report GPUID column) - .xlsx only (no VBA).
param([Parameter(Mandatory)][string]$In, [Parameter(Mandatory)][string]$Csv, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
Copy-Item -LiteralPath $In -Destination $Out -Force
$cells = Import-Csv -LiteralPath $Csv -Encoding UTF8

function Set-CellV($cell, $val) {
    for ($i = 0; $i -lt 5; $i++) {
        try { [void][System.__ComObject].InvokeMember('Value2', [Reflection.BindingFlags]::SetProperty, $null, $cell, @(, $val)); return }
        catch { Start-Sleep -Milliseconds 400 }
    }
    throw "write failed $($cell.Address(0,0))"
}

$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.AutomationSecurity = 3; $xl.EnableEvents = $false
$wb = $null
try {
    $wb = $xl.Workbooks.Open($Out)
    $xl.Calculation = -4135
    $n = 0
    foreach ($c in $cells) {
        $cell = $wb.Worksheets.Item($c.sheet).Range($c.addr)
        if ($c.text -eq '1') { $cell.NumberFormat = '@' }
        Set-CellV $cell ([string]$c.value)
        $n++
    }
    $xl.Calculation = -4105
    $xl.Calculate()
    $wb.Save()
    Write-Output "written $n cells"
}
finally {
    if ($wb) { $wb.Close($false) }
    $xl.Quit()
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
}
