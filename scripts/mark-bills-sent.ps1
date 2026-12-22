# ติ๊ก Master B = "ส่งแล้ว" ตามแผนจาก scripts/verify-bill.py --plan (skill /verify-bill · หลัง user ยืนยันเท่านั้น)
# ทำบนสำเนา scratchpad เท่านั้น (กฎ /excel-com) · เช็ค รหัส+lot+เลขบิล+B=ยังไม่ได้ส่ง ทุกแถวก่อนเขียน ไม่ตรง = หยุดไม่ Save
# powershell -NoProfile -ExecutionPolicy Bypass -File scripts/mark-bills-sent.ps1 -Path <work.xlsm> -Plan <plan.json> -Log <log>
param([string]$Path, [string]$Plan, [string]$Log)
function Write-LogLine($m){ Add-Content -Path $Log -Value $m -Encoding UTF8 }
function Set-CellV($cell, $val){ [void][System.__ComObject].InvokeMember('Value2', [Reflection.BindingFlags]::SetProperty, $null, $cell, @(,$val)) }
$items = Get-Content -Raw -Encoding UTF8 $Plan | ConvertFrom-Json
$xl = New-Object -ComObject Excel.Application
$xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.EnableEvents = $false; $xl.AutomationSecurity = 3
try {
  $wb = $xl.Workbooks.Open($Path); $xl.Calculation = -4135
  $ws = $wb.Worksheets.Item('Master')
  $n = 0
  foreach ($it in $items) {
    $r = [int]$it.row
    $code = [string]$ws.Cells.Item($r,6).Value2; $lot = [string]$ws.Cells.Item($r,11).Value2; $bill = [string]$ws.Cells.Item($r,18).Value2; $b = [string]$ws.Cells.Item($r,2).Value2
    # แถวซื้อยา B ติด "ไม่มีการดำเนินการ" (ธ.ค.69 แถว 730 น่าจะจากย้าย lot ข้ามงวด) — บิลอยู่ในทะเบียนแล้ว ติ๊กได้ แต่จด log
    $kind = [string]$ws.Cells.Item($r,13).Value2
    $okB = ($b -eq 'ยังไม่ได้ส่ง') -or ($b -eq 'ไม่มีการดำเนินการ' -and $kind.StartsWith('ซื้อยา'))
    if ($code -ne $it.code -or $lot -ne $it.lot -or $bill -ne $it.bill -or -not $okB) { throw "แถว $r ไม่ตรงแผน: $code|$lot|$bill|$b" }
    if ($b -ne 'ยังไม่ได้ส่ง') { Write-LogLine "FIXB แถว $r $code $bill B เดิม=$b" }
    Set-CellV $ws.Cells.Item($r,2) 'ส่งแล้ว'
    $n++
  }
  Write-LogLine "WROTE $n"
  $xl.Calculation = -4105
  $xl.Calculate()
  $wb.Save(); Write-LogLine 'SAVED'; $wb.Close($false)
} catch { Write-LogLine ("ERROR " + $_.Exception.Message) }
finally { $xl.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl); Write-LogLine 'DONE' }
