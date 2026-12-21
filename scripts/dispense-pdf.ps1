# PDF แถวเบิกจากชีท 'เบิก ' (ยอดคลังยา_69.xlsm) — 1 ใบเบิก = 1 ไฟล์
#   -SortLog  = เรียงตาม log (MainLog แล้ว DetailedLog) ฉบับคลังของใบยาห้องยา1/ห้องยาG · ไม่ใส่ = เรียงตามใบ
#   -Sig      = "รหัส|lot|N|หน่วยงาน ; …" ของทุกแถว ต้องตรงก่อนทำ (กันเลขแถวขยับ)
# เลขรับใบเบิก (คอลัมน์ AD) ขึ้นหัวกระดาษกลางอัตโนมัติ — ทุกแถวต้องเลขเดียวกัน หรือว่างทั้งหมด (ใบก่อน 12/10/2569)
# เปิดไฟล์แบบอ่านอย่างเดียว ไม่ Save · ใช้สำเนาใน scratchpad ได้ (ไฟล์ใน OneDrive เปิด ReadOnly ก็ได้)
# ไฟล์นี้ต้องเซฟเป็น UTF-8 with BOM (PowerShell 5.1 อ่าน path ภาษาไทย)
#   -Extra    = "รหัส|ชื่อยา|หน่วย|หมายเหตุ ; …" รายการ "ได้ยาไปแล้ว" (ผู้เบิกใส่ 0 · ไม่ลงชีท) ต่อท้ายตารางใต้หัวข้อของตัวเอง — online-req.mjs --plan พิมพ์ค่านี้ให้ต่อใบ
#   -SetQty   = "แถวชีท|จำนวน|หมายเหตุ ; …" ใบแยกยาฝาก: แก้จำนวน/หมายเหตุเฉพาะบนใบพิมพ์ ชีทไม่เปลี่ยน (หมายเหตุว่าง = ใช้ของชีท) — เรียกผ่าน .claude/skills/dispense-entry/scripts/deposit_split.py
param([string]$StockPath, [string]$LogPath, [string]$Out, [string]$Rows, [string]$Sig, [string]$Title, [switch]$SortLog, [string]$Extra, [string]$SetQty)
$RowList = @($Rows -split ',' | ForEach-Object { [int]$_ })
$ErrorActionPreference = 'Stop'
$log = New-Object System.Collections.Generic.List[string]
function Say([string]$m) { $log.Add($m); $log | Out-File -FilePath $LogPath -Encoding utf8 }
function Invoke-Retry([scriptblock]$sb, [string]$what) {
  for ($try = 0; $try -lt 10; $try++) { try { & $sb; return } catch { $last = $_; Start-Sleep -Milliseconds 700 } }
  throw "failed: $what - $($last.Exception.Message)"
}
$xl = New-Object -ComObject Excel.Application
try {
  $xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.ScreenUpdating = $false
  $xl.AutomationSecurity = 3; $xl.EnableEvents = $false
  $blank = $xl.Workbooks.Add(); $xl.Calculation = -4135
  $wb = $xl.Workbooks.Open($StockPath, 0, $true)
  $ws = $wb.Worksheets.Item('เบิก ')
  # PowerShell ไม่สนตัวพิมพ์: ห้ามตั้งชื่อ $sig ทับพารามิเตอร์ $Sig (เคยทำให้ด่านนี้ผ่านเสมอ — แก้ 05/11/2569)
  $actualRows = @(); foreach ($r in $RowList) { $actualRows += "$($ws.Range("E$r").Value2)|$($ws.Range("J$r").Value2)|$($ws.Range("N$r").Value2)|$($ws.Range("P$r").Value2)" }
  Say ("rows: " + ($actualRows -join ' ; '))
  if (($actualRows -join ' ; ') -ne $Sig) { throw 'row signature mismatch' }
  if ("$($ws.Range('AD6').Value2)" -ne 'เลขรับใบเบิก') { throw 'AD6 is not เลขรับใบเบิก' }
  $nos = @($RowList | ForEach-Object { "$($ws.Range("AD$_").Value2)".Trim() } | Sort-Object -Unique)
  if ($nos.Count -gt 1) { throw "rows have different เลขรับใบเบิก: $($nos -join ', ')" }
  [string]$reqNo = $nos[0]
  Say "เลขรับใบเบิก: [$reqNo]"

  if (Test-Path $Out) { throw "PDF exists already: $Out" }
  $nb = $xl.Workbooks.Add(); $ns = $nb.Worksheets.Item(1)
  Invoke-Retry { $null = $ws.Range('B6:Q6').Copy($ns.Range('A1')) } 'copy header'
  $dr = 2
  foreach ($rr in $RowList) { Invoke-Retry { $null = $ws.Range("B${rr}:Q$rr").Copy($ns.Range("A$dr")) } "copy row $rr"; $dr++ }
  foreach ($e in @($SetQty -split ' ; ' | Where-Object { $_.Trim() -ne '' })) {
    $f = @($e -split '\|' | ForEach-Object { [string]$_.Trim() }); if ($f.Count -ne 3) { throw "bad -SetQty item (need แถว|จำนวน|หมายเหตุ): $e" }
    $ix = [array]::IndexOf($RowList, [int]$f[0]); if ($ix -lt 0) { throw "SetQty row not in list: $e" }
    # คงเหลือหลังจ่าย (N) เป็นสูตรที่อิงจำนวน → แช่ค่าจากชีทไว้ ไม่งั้นเปลี่ยนตามจำนวนที่แยก
    $k = $ix + 2; [double]$after = $ws.Range("O$($f[0])").Value2
    $ns.Range("M$k").Value2 = [double]$f[1]; $ns.Range("N$k").Value2 = $after
    if ($f[2]) { $ns.Range("P$k").Value2 = [string]$f[2] }
    Say "set row $($f[0]): qty $($f[1])"
  }
  # ตัวควบคุมบนชีท (cboSearch ช่องค้นหาของแมโคร) ค้างทับแถวที่พิมพ์ → Range.Copy พามาด้วยแล้วทับข้อมูลใน PDF (บย.70/0080 18/11/2569) · ลบทุก shape ยกเว้น comment
  $gone = @(); for ($k = $ns.Shapes.Count; $k -ge 1; $k--) { $sh = $ns.Shapes.Item($k); if ($sh.Type -ne 4) { $gone += $sh.Name; $sh.Delete() } }
  if ($gone.Count) { Say ("removed shapes: " + ($gone -join ', ')) }
  # user ตกลง 05/11/2569: ตัวอักษรบนกระดาษ 10 พอยท์ (เดิม 8) — ตั้งความกว้างเองไม่ใช้ของชีท ให้รวมแล้ว Excel ย่อเหลือ 50% (ชีทตัวอักษร 20) · ปัดเป็น 49% = 9.8 พอยท์
  # user สั่ง 09/11/2569: DetailedLog (คอลัมน์ C) ตัวใหญ่กว่าตาราง — เพิ่มกว้าง 3 โดยลดรหัส/ชนิดรายการอย่างละ 1.5 ความกว้างรวมต้องเท่าเดิม ไม่งั้นสเกลหน้าตก
  $pdfW = @(18.75,18.13,20.5,13.5,17,35,15,13,18.5,19,16.5,13.5,12,13.5,15,52)
  for ($c = 0; $c -lt 16; $c++) { $ns.Columns.Item($c + 1).ColumnWidth = [double]$pdfW[$c] }
  $ns.Rows.Item(1).RowHeight = $ws.Rows.Item(6).RowHeight
  # ความสูงขั้นต่ำ 56 ที่สเกล 50% = 28 พอยท์บนกระดาษ เท่าฉบับเดิม (70 × 40%) จำนวนหน้าจึงไม่เพิ่ม
  [double]$rowMin = 56
  $n = $RowList.Count
  # ตั้งก่อน AutoFit ความสูงแถวจึงรองรับตัวใหญ่ · ชีทเดิมตัว 20 ≈ 10 พอยท์บนกระดาษ → 28 ≈ 14 พอยท์
  Invoke-Retry { $ns.Range("C2:C$($n + 1)").Font.Size = 28 } 'DetailedLog font'
  # user สั่ง 16/11/2569: lot ยาว (≥10 ตัว เช่น Speeda 202508212AY) ล้นคอลัมน์ Lot Number จนตัวหน้า/ท้ายหาย — ย่อตัวอักษรเฉพาะช่องที่ยาวเกิน ไม่ขยายคอลัมน์ (ความกว้างรวมต้องเท่าเดิม)
  Invoke-Retry { $lotR = $ns.Range("I2:I$($n + 1)"); $lotR.WrapText = $false; $lotR.ShrinkToFit = $true } 'lot shrink'
  # 11/12/2569 TNK 29,211.00 ขึ้น ####### ในช่องราคา/หน่วย (H) — ย่อตัวอักษรแบบเดียวกับ lot
  Invoke-Retry { $prR = $ns.Range("H2:H$($n + 1)"); $prR.ShrinkToFit = $true } 'price shrink'
  if ($SortLog) {
    # Excel sort ไม่สนขีด: E-10 < E-11 < E-1-3 · ห้องประชุม/ตู้เย็นอยู่ท้าย
    $mis = [System.Reflection.Missing]::Value
    Invoke-Retry { $null = $ns.Range("A2:P$($n + 1)").Sort($ns.Range('B2'), 1, $ns.Range('C2'), $mis, 1, $mis, 1, 2) } 'sort'
    for ($k = 2; $k -le $n + 1; $k++) { $null = $ns.Rows.Item($k).AutoFit(); if ($ns.Rows.Item($k).RowHeight -lt $rowMin) { $ns.Rows.Item($k).RowHeight = $rowMin } }
    $ord = @(); for ($k = 2; $k -le $n + 1; $k++) { $ord += "$($ns.Range("C$k").Value2)|$($ns.Range("D$k").Value2)" }
    Say ("sorted: " + ($ord -join ' ; '))
    if ($ord.Count -ne $n) { throw 'row count changed after sort' }
  } else {
    for ($k = 2; $k -le $n + 1; $k++) { $null = $ns.Rows.Item($k).AutoFit(); if ($ns.Rows.Item($k).RowHeight -lt $rowMin) { $ns.Rows.Item($k).RowHeight = $rowMin } }
  }
  # รายการ "ได้ยาไปแล้ว" — ต่อหลัง sort จึงอยู่ท้ายใบเสมอ ทั้งฉบับคลังจัดยาและฉบับห้องยาเช็ค (user สั่ง 26/11/2569: คนจัดเห็นว่าหน่วยงานขอแต่ได้ไปแล้ว ไม่ต้องหยิบ)
  # รูปแบบแถว copy จากแถวข้อมูลแถวแรก แล้วล้างค่า/comment · วันที่ + หน่วยงานเอาจากแถวแรก
  $last = $n + 1
  $ExtraList = @(); if ($Extra) { $ExtraList = @($Extra -split ' ; ' | Where-Object { $_.Trim() -ne '' }) }
  if ($ExtraList.Count) {
    $last++
    Invoke-Retry { $null = $ns.Rows.Item(2).Copy($ns.Rows.Item($last)) } 'already-got header'
    $hdr = $ns.Range("A${last}:P$last"); $null = $hdr.ClearContents(); $null = $hdr.ClearComments(); $hdr.Merge()
    $hdr.HorizontalAlignment = -4131; $hdr.Font.Bold = $true; $hdr.Interior.Color = 15921906
    $ns.Range("A$last").Value2 = "ได้ยาไปแล้ว ไม่ต้องจัด — ไม่ลงชีท ไม่ตัดสต็อก ($($ExtraList.Count) รายการ)"
    $ns.Rows.Item($last).RowHeight = $rowMin
    foreach ($e in $ExtraList) {
      # [string] ทุกค่า — ผลของ -split ส่งเข้า COM ตรงๆ แล้ว PS 5.1 ขึ้น "Specified cast is not valid" (ทดสอบ 26/11/2569)
      $f = @($e -split '\|' | ForEach-Object { [string]$_.Trim() }); if ($f.Count -ne 4) { throw "bad -Extra item (need รหัส|ชื่อยา|หน่วย|หมายเหตุ): $e" }
      $last++
      Invoke-Retry { $null = $ns.Rows.Item(2).Copy($ns.Rows.Item($last)) } "already-got row $($f[0])"
      $er = $ns.Range("A${last}:P$last"); $null = $er.ClearContents(); $null = $er.ClearComments()
      $ns.Range("A$last").Value2 = $ns.Range('A2').Value2
      $ns.Range("D$last").NumberFormat = '@'; $ns.Range("D$last").Value2 = [string]$f[0]
      $ns.Range("F$last").Value2 = [string]$f[1]; $ns.Range("G$last").Value2 = [string]$f[2]
      $ns.Range("M$last").Value2 = 0; $ns.Range("O$last").Value2 = [string]$ns.Range('O2').Value2; $ns.Range("P$last").Value2 = [string]$f[3]
      $null = $ns.Rows.Item($last).AutoFit(); if ($ns.Rows.Item($last).RowHeight -lt $rowMin) { $ns.Rows.Item($last).RowHeight = $rowMin }
    }
    Say ("already got: " + ($ExtraList -join ' ; '))
  }
  # ชีทเบิกมีแต่เส้นบนของแต่ละแถว (เส้นล่างได้จากเส้นบนของแถวถัดไป) → แถวท้ายของใบ และแถวท้ายของทุกหน้า (แถวถัดไปขึ้นหน้าใหม่) ไม่มีเส้นปิดตาราง
  # user แจ้ง 19/11/2569 บย.70/0085 (แก้แค่แถวท้ายใบ) · 23/11/2569 บย.70/0092 ท้ายหน้ากลางใบหายอีก → ใส่เส้นล่างให้ทุกแถว (เส้นล่างขอบ + เส้นแนวนอนด้านใน) แบบเดียวกับเส้นบนของแถวท้าย
  Invoke-Retry {
    $top = $ns.Range("A$($n + 1)").Borders.Item(8)
    foreach ($bi in 9, 12) {
      if ($bi -eq 12 -and $n -lt 1) { continue }
      $b = $ns.Range("A1:P$last").Borders.Item($bi); $b.LineStyle = 1
      if ($top.LineStyle -eq 1) { $b.Weight = $top.Weight; $b.Color = $top.Color } else { $b.Weight = 2 }
    }
  } 'row bottom borders'
  # ด่านตรวจก่อน export: ทุกแถว (หัว + ข้อมูล) ต้องมีเส้นล่างครบทุกคอลัมน์ — ไม่ครบ = ไม่ทำ PDF
  $noBottom = @(); for ($k = 1; $k -le $last; $k++) { if ($ns.Range("A${k}:P$k").Borders.Item(9).LineStyle -ne 1) { $noBottom += $k } }
  if ($noBottom.Count) { throw ("rows without bottom border: " + ($noBottom -join ',')) }
  Say "border check: $last rows have bottom border"
  $ns.Columns.Item(2).Hidden = $true; $ns.Columns.Item(5).Hidden = $true
  $ps = $ns.PageSetup
  Invoke-Retry {
    $ps.PaperSize = 9; $ps.Orientation = 2; $ps.Zoom = $false; $ps.FitToPagesWide = 1; $ps.FitToPagesTall = $false
    $ps.LeftMargin = $xl.InchesToPoints(0.157); $ps.RightMargin = $xl.InchesToPoints(0.079)
    $ps.TopMargin = $xl.InchesToPoints(0.906); $ps.BottomMargin = $xl.InchesToPoints(0.551)
    $ps.HeaderMargin = $xl.InchesToPoints(0.512); $ps.FooterMargin = $xl.InchesToPoints(0.197)
    $ps.CenterHorizontally = $true; $ps.PrintTitleRows = '$1:$1'
    $ps.LeftHeader = ('&"-,Bold"&36' + $Title)
    if ($reqNo -ne '') { $ps.CenterHeader = ('&"-,Bold"&36เลขที่ ' + $reqNo) } else { $ps.CenterHeader = '' }
    $ps.RightHeader = '&"-,Bold"&36&D เวลา:&T'
    $ps.CenterFooter = '&20&P'
  } 'page setup'
  Invoke-Retry { $nb.ExportAsFixedFormat(0, $Out) } "export"
  $nb.Close($false); Say "PDF $Out"
  $wb.Close($false); $blank.Close($false)
}
catch { Say "ERROR: $($_.Exception.Message) @ line $($_.InvocationInfo.ScriptLineNumber)"; try { foreach ($w in @($xl.Workbooks)) { $w.Close($false) } } catch {} }
finally { $xl.Quit(); [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null; Say 'DONE' }
