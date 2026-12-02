# ใช้: powershell -File scripts/fix-stockcard-choose.ps1 -Path <สำเนา .xlsm ใน scratchpad>  (ห้ามชี้ไฟล์ใน OneDrive)
# แก้ Stock Card (Lot) A8 CHOOSE({0,0,0,0,0} -> {1,2,3,4,5} ที่ Excel เขียนเพี้ยนหลัง Resize ตาราง เบิก  (excel-com SKILL.md)
param([Parameter(Mandatory)][string]$Path)
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
if ($Path -match 'OneDrive') { throw 'แก้บนสำเนาใน scratchpad เท่านั้น' }
$f = (Resolve-Path $Path).Path
$xl = New-Object -ComObject Excel.Application
$xl.AutomationSecurity = 3; $xl.DisplayAlerts=$false; $xl.EnableEvents=$false; $xl.Visible=$false
$ok=$false
try {
  $wb = $xl.Workbooks.Open($f)
  $xl.Calculation = -4135
  $ws = $wb.Worksheets.Item('Stock Card (Lot)')
  $fx = $ws.Range('A8').Formula2
  $n = ([regex]::Matches($fx, 'CHOOSE\(\{0,0,0,0,0\}')).Count
  "found bad=$n"
  if ($n -ne 1) { throw "unexpected count $n" }
  $new = $fx.Replace('CHOOSE({0,0,0,0,0}', 'CHOOSE({1,2,3,4,5}')
  $ws.Range('A8').Formula2 = $new
  $chk = $ws.Range('A8').Formula2
  "after: " + ([regex]::Match($chk, 'CHOOSE\(\{[^}]*\}')).Value
  $xl.Calculation = -4105
  $ws.Calculate()
  $rows = foreach($r in 8..11){ ($(foreach($c in 'A','B','C','D','E','F','G','H','J','K'){ $ws.Range("$c$r").Text }) -join ' | ') }
  $rows
  $err = 0; foreach($cell in $ws.Range('A8:K12').Cells){ if ($cell.Text -like '#*') { $err++ } }
  "errors=$err"
  if ($err -eq 0) { $wb.Save(); $ok=$true; 'SAVED' }
} finally {
  if($wb){ $wb.Close($false) }
  $xl.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl)
}
