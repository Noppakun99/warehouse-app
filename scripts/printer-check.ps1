<#
เช็คเครื่องพิมพ์ทีละชั้น ทำให้พร้อมพิมพ์ แล้วสรุปว่าติดตรงไหน เพราะอะไร (คัดลอกข้อความสรุปลงคลิปบอร์ดให้)
ยังไม่ได้เสียบเครื่องพิมพ์ = สคริปต์รอ พอเสียบสาย USB/เปิดเครื่องแล้วทำต่อเอง: ติดตั้งคิว (Canon LBP6030 ใช้ไดรเวอร์ที่มีในเครื่อง)
ตั้งเป็นเครื่องหลัก ปลดออฟไลน์/หยุดชั่วคราว เคลียร์งานค้าง แล้วเปิดโฟลเดอร์ รอพิมพ์ ให้สั่งพิมพ์เอง — สคริปต์ไม่สั่งพิมพ์เอกสารเอง
ขั้นที่ต้องสิทธิ์ admin จะมีหน้าต่าง "อนุญาตให้แอปนี้ทำการเปลี่ยนแปลง" ขึ้น กด "ใช่"

วิธีใช้:  ดับเบิลคลิก "เช็คเครื่องพิมพ์.cmd" บน Desktop  หรือ
          powershell -NoProfile -ExecutionPolicy Bypass -File scripts\printer-check.ps1 [-WaitMinutes 10] [-NoWait] [-NoOpen]
#>
param([int]$WaitMinutes = 10, [switch]$NoWait, [switch]$NoOpen, [string]$Place = 'คลังยา', [string]$Printer = '')
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$CANON_DRIVER = 'Canon LBP6030/6040/6018L'
$QDIR = 'C:\Users\PRH0000484\Desktop\รวมเบิกยา\PDF\รอพิมพ์'
$evidence = New-Object System.Collections.Generic.List[string]
$stage = $null; $cause = $null; $action = $null

function Step($ok, [string]$name, [string]$detail) {
  if ($ok -eq $true) { $mark = '[ผ่าน]   '; $color = 'Green' }
  elseif ($ok -eq $false) { $mark = '[ไม่ผ่าน]'; $color = 'Red' }
  else { $mark = '[ข้อมูล] '; $color = 'Gray' }
  Write-Host "$mark ${name} — $detail" -ForegroundColor $color
  $evidence.Add("${name}: $detail")
}

function Invoke-Admin([string]$cmd) {
  Write-Host '          ...ขอสิทธิ์ admin (กด "ใช่" ในหน้าต่างที่ขึ้นมา)' -ForegroundColor Yellow
  try {
    $p = Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile', '-Command', $cmd -Wait -PassThru -WindowStyle Hidden
    return ($p.ExitCode -eq 0)
  } catch { Write-Host '          ...ไม่ได้รับสิทธิ์ admin (กดไม่ใช่ หรือปิดหน้าต่าง)' -ForegroundColor Yellow; return $false }
}

function Get-RealPrinters {
  @(Get-Printer -ErrorAction SilentlyContinue | Where-Object {
      $_.DriverName -notmatch 'Print To PDF|OneNote|XPS|Fax|Virtual Print|Universal Print' -and
      $_.PortName -notmatch '^(PORTPROMPT:|nul:|FILE:|SHRFAX:|XPSPort:)' })
}

# อุปกรณ์เครื่องพิมพ์ที่เสียบอยู่จริงตอนนี้ (USB) — VID_04A9 = Canon
function Get-UsbPrinterDevices {
  @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object {
      $_.InstanceId -like 'USBPRINT\*' -or $_.FriendlyName -match 'USB Printing Support' -or
      ($_.InstanceId -match 'VID_04A9' -and $_.Class -in 'Printer', 'USB', 'Image') })
}

function Get-QueueInfo($q) {
  $cim = Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $q.Name } | Select-Object -First 1
  $usb = $q.PortName -like 'USB*'
  $port = Get-PrinterPort -Name $q.PortName -ErrorAction SilentlyContinue
  @{ Q = $q; Cim = $cim; Usb = $usb; Host = $port.PrinterHostAddress; Status = "$($q.PrinterStatus)"
     Offline = ($cim.WorkOffline -or "$($q.PrinterStatus)" -match 'Offline') }
}

$ERR_TH = @{ 3 = 'กระดาษใกล้หมด'; 4 = 'กระดาษหมด'; 5 = 'หมึก/โทนเนอร์ใกล้หมด'; 6 = 'หมึก/โทนเนอร์หมด'; 7 = 'ฝาเครื่องเปิดอยู่'
  8 = 'กระดาษติด'; 9 = 'ออฟไลน์'; 10 = 'เครื่องแจ้งให้ซ่อม/ตรวจ'; 11 = 'ถาดรับกระดาษเต็ม' }

Write-Host ''
Write-Host "เช็คเครื่องพิมพ์ — $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')" -ForegroundColor Cyan

# 1) บริการพิมพ์ของ Windows (Print Spooler)
$sp = Get-Service Spooler -ErrorAction SilentlyContinue
if ($sp.Status -ne 'Running') {
  Step $false 'บริการพิมพ์ (Spooler)' "สถานะ $($sp.Status) — เริ่มใหม่"
  [void](Invoke-Admin "Set-Service Spooler -StartupType Automatic; Start-Service Spooler")
  Start-Sleep 3; $sp = Get-Service Spooler
}
if ($sp.Status -eq 'Running') { Step $true 'บริการพิมพ์ (Spooler)' 'ทำงานอยู่' }
else {
  $stage = 'บริการพิมพ์ของ Windows'; $cause = 'Print Spooler ไม่ทำงาน สั่งพิมพ์อะไรก็ไม่ออก'
  $action = 'รีสตาร์ทเครื่องคอม ถ้ายังไม่หาย แจ้งงานไอที'
}

# 2) หาเครื่องพิมพ์ — ไม่เจอ = รอให้เสียบ
$picked = $null
if (-not $stage -and $Printer) {
  $q = Get-Printer -Name $Printer -ErrorAction SilentlyContinue
  if ($q) { $picked = Get-QueueInfo $q; Step $true 'เครื่องพิมพ์ (ระบุชื่อ)' "$($q.Name) ช่อง $($q.PortName)" }
  else { Step $false 'เครื่องพิมพ์ (ระบุชื่อ)' "ไม่พบคิวชื่อ $Printer"; $stage = 'ชื่อเครื่องพิมพ์'; $cause = "ไม่มีเครื่องพิมพ์ชื่อ $Printer ในเครื่อง"; $action = 'รันโดยไม่ใส่ -Printer ให้สคริปต์หาเอง' }
}
if (-not $stage -and -not $picked) {
  $deadline = (Get-Date).AddMinutes($WaitMinutes); $toldWait = $false; $triedScan = $false; $triedAdd = $false
  while ($true) {
    $infos = @(Get-RealPrinters | ForEach-Object { Get-QueueInfo $_ })
    $devs = Get-UsbPrinterDevices
    # คิว USB ที่สายเสียบอยู่ หรือคิวเครือข่าย = ใช้ได้
    $live = @($infos | Where-Object { (-not $_.Usb) -or $devs.Count })
    if ($live.Count) { break }

    if ($devs.Count) {
      $devTxt = ($devs | ForEach-Object { "$($_.FriendlyName) [$($_.Status)]" }) -join ', '
      if (-not $triedScan) {
        Step $null 'พบเครื่องพิมพ์เสียบ USB' "$devTxt — ยังไม่มีคิวพิมพ์ ให้ Windows ติดตั้ง"
        $triedScan = $true; [void](Invoke-Admin 'pnputil /scan-devices'); Start-Sleep 15; continue
      }
      $isCanon = @($devs | Where-Object { $_.InstanceId -match 'VID_04A9' }).Count -gt 0
      $hasDrv = [bool](Get-PrinterDriver -Name $CANON_DRIVER -ErrorAction SilentlyContinue)
      if ($isCanon -and $hasDrv -and -not $triedAdd) {
        $usbPort = Get-PrinterPort -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'USB*' } | Sort-Object Name -Descending | Select-Object -First 1
        if ($usbPort) {
          Step $null 'ติดตั้งคิว Canon' "ใช้ไดรเวอร์ $CANON_DRIVER ที่มีในเครื่อง ผ่านช่อง $($usbPort.Name)"
          $triedAdd = $true
          [void](Invoke-Admin "Add-Printer -Name '$CANON_DRIVER' -DriverName '$CANON_DRIVER' -PortName '$($usbPort.Name)'")
          Start-Sleep 3; continue
        }
      }
      Step $false 'ติดตั้งเครื่องพิมพ์' "$devTxt — Windows ติดตั้งให้ไม่สำเร็จ"
      $stage = 'ติดตั้งเครื่องพิมพ์ (ไดรเวอร์)'
      if ($isCanon) { $cause = 'เสียบเครื่อง Canon แล้วแต่สร้างคิวพิมพ์ไม่สำเร็จ (ไม่ได้สิทธิ์ admin หรือไดรเวอร์ไม่ตรงรุ่น)'; $action = 'รันสคริปต์อีกครั้งแล้วกด "ใช่" ตอนขอสิทธิ์ ถ้ายังไม่ได้ ดาวน์โหลดไดรเวอร์รุ่นนี้จากเว็บ Canon' }
      else { $cause = 'เครื่องพิมพ์รุ่นนี้ยังไม่มีไดรเวอร์ในเครื่อง'; $action = 'Settings > Bluetooth & devices > Printers & scanners > Add device ให้ Windows หาไดรเวอร์ (ต้องมีเน็ต) หรือติดตั้งไดรเวอร์จากเว็บผู้ผลิต แล้วรันสคริปต์ใหม่'; Start-Process 'ms-settings:printers' }
      break
    }

    if ($NoWait -or (Get-Date) -gt $deadline) {
      $names = (@($infos | ForEach-Object { $_.Q.Name }) -join ', ')
      Step $false 'เครื่องพิมพ์' "ไม่พบเครื่องพิมพ์ต่ออยู่$(if ($names) { " (มีคิว $names แต่ไม่ได้เสียบสาย USB)" })"
      $stage = 'ต่อเครื่องพิมพ์'; $cause = 'ยังไม่ได้เสียบเครื่องพิมพ์ / ไม่ได้เปิดสวิตช์ / สาย USB หลวมหรือเสีย'
      $action = 'เสียบสาย USB ทั้ง 2 ฝั่ง เปิดสวิตช์เครื่องพิมพ์ ลองช่อง USB หลังเครื่องคอม แล้วรันสคริปต์ใหม่ · เครื่องพิมพ์แบบเครือข่าย: เพิ่มที่ Settings > Printers & scanners > Add device'
      break
    }
    if (-not $toldWait) {
      Write-Host "[รอ]      ยังไม่พบเครื่องพิมพ์ — เสียบสาย USB และเปิดสวิตช์เครื่องพิมพ์ได้เลย สคริปต์จะทำต่อเอง (รอได้ $WaitMinutes นาที · Ctrl+C ยกเลิก)" -ForegroundColor Yellow
      $toldWait = $true
    }
    Start-Sleep -Seconds 3
  }
  if (-not $stage) {
    $picked = $live | Sort-Object { -not $_.Usb } | Select-Object -First 1
    $how = if ($picked.Usb) { "สาย USB ช่อง $($picked.Q.PortName)" } elseif ($picked.Host) { "เครือข่าย $($picked.Host)" } else { "ช่อง $($picked.Q.PortName)" }
    Step $true 'เครื่องพิมพ์' "$($picked.Q.Name) ต่อทาง $how"
  }
}

# 3) เครือข่าย: เครื่องพิมพ์ตอบไหม
if (-not $stage -and $picked.Host) {
  $reach = Test-Connection -ComputerName $picked.Host -Count 2 -Quiet -ErrorAction SilentlyContinue
  if ($reach) { Step $true 'เครื่องพิมพ์ตอบในเครือข่าย' $picked.Host }
  else {
    Step $false 'เครื่องพิมพ์ตอบในเครือข่าย' "$($picked.Host) ไม่ตอบ"
    $stage = 'เครือข่ายถึงเครื่องพิมพ์'; $cause = "เครื่องพิมพ์ $($picked.Host) ไม่ตอบ: ปิดเครื่องอยู่ สายแลนเครื่องพิมพ์หลุด หรือเปลี่ยนเลข IP"
    $action = 'เปิดเครื่องพิมพ์ เช็คสายแลน ถ้ายังไม่ได้รันเช็คเน็ตสาย LAN แล้วแจ้งงานไอที'
  }
}

# 4) ออฟไลน์ / หยุดชั่วคราว / กระดาษ-หมึก
if (-not $stage) {
  $name = $picked.Q.Name
  if ($picked.Cim.WorkOffline) {
    Step $null 'ใช้งานแบบออฟไลน์' 'ถูกตั้งเป็นออฟไลน์ไว้ — ปลดให้'
    try { Set-CimInstance -InputObject $picked.Cim -Property @{ WorkOffline = $false } -ErrorAction Stop }
    catch { [void](Invoke-Admin "Get-CimInstance Win32_Printer | Where-Object { `$_.Name -eq '$name' } | Set-CimInstance -Property @{ WorkOffline = `$false }") }
  }
  if ($picked.Status -match 'Paused') {
    Step $null 'หยุดพิมพ์ชั่วคราว' 'ถูกกด Pause ไว้ — สั่งพิมพ์ต่อ'
    try { [void](Invoke-CimMethod -InputObject $picked.Cim -MethodName Resume -ErrorAction Stop) }
    catch { [void](Invoke-Admin "Get-CimInstance Win32_Printer | Where-Object { `$_.Name -eq '$name' } | Invoke-CimMethod -MethodName Resume") }
  }
  Start-Sleep 2
  $picked = Get-QueueInfo (Get-Printer -Name $name)
  $err = [int]$picked.Cim.DetectedErrorState
  $problem = if ($ERR_TH.ContainsKey($err)) { $ERR_TH[$err] } else { $null }
  if ($picked.Status -match 'PaperJam') { $problem = 'กระดาษติด' } elseif ($picked.Status -match 'PaperOut') { $problem = 'กระดาษหมด' } elseif ($picked.Status -match 'DoorOpen') { $problem = 'ฝาเครื่องเปิดอยู่' } elseif ($picked.Status -match 'NoToner|TonerLow') { $problem = 'หมึก/โทนเนอร์หมดหรือใกล้หมด' }
  if ($picked.Cim.WorkOffline -or $picked.Status -match 'Paused') {
    Step $false 'สถานะเครื่องพิมพ์' "ยังเป็น $($picked.Status)$(if ($picked.Cim.WorkOffline) { ' (ออฟไลน์)' })"
    $stage = 'สถานะเครื่องพิมพ์'; $cause = 'ปลดออฟไลน์/หยุดชั่วคราวไม่สำเร็จ (ไม่ได้สิทธิ์ admin)'
    $action = 'Settings > Printers & scanners > เลือกเครื่อง > Open print queue > เมนู Printer เอาติ๊ก Pause Printing และ Use Printer Offline ออก'
  } elseif ($problem -and $err -ne 3 -and $err -ne 5) {
    Step $false 'สถานะเครื่องพิมพ์' "$problem ($($picked.Status))"
    $stage = 'ตัวเครื่องพิมพ์'; $cause = "เครื่องพิมพ์แจ้ง: $problem"
    $action = 'แก้ที่ตัวเครื่อง (ใส่กระดาษ/ดึงกระดาษที่ติด/ปิดฝา/เปลี่ยนโทนเนอร์) แล้วรันสคริปต์ใหม่'
  } else {
    Step $true 'สถานะเครื่องพิมพ์' "$($picked.Status)$(if ($problem) { " · เตือน: $problem" })"
  }
}

# 5) เครื่องหลัก — ปิดให้ Windows สลับเครื่องหลักเอง (ไม่งั้นเด้งกลับไปเป็น PDF ตามที่ใช้ล่าสุด)
if (-not $stage) {
  $key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Windows'
  if ((Get-ItemProperty $key -ErrorAction SilentlyContinue).LegacyDefaultPrinterMode -ne 1) {
    Set-ItemProperty $key -Name LegacyDefaultPrinterMode -Value 1 -Type DWord -ErrorAction SilentlyContinue
    Step $null 'ให้ Windows เลือกเครื่องหลักเอง' 'ปิดแล้ว — เครื่องหลักจะไม่เด้งไปเป็นเครื่องอื่น'
  }
  $def = Get-CimInstance Win32_Printer | Where-Object Default
  if ($def.Name -ne $picked.Q.Name) {
    [void](Invoke-CimMethod -InputObject $picked.Cim -MethodName SetDefaultPrinter -ErrorAction SilentlyContinue)
    $def = Get-CimInstance Win32_Printer | Where-Object Default
  }
  if ($def.Name -eq $picked.Q.Name) { Step $true 'เครื่องพิมพ์หลัก' $def.Name }
  else { Step $null 'เครื่องพิมพ์หลัก' "ยังเป็น $($def.Name) — ตอนสั่งพิมพ์ให้เลือก $($picked.Q.Name) เอง" }
}

# 6) งานพิมพ์ค้าง
if (-not $stage) {
  $jobs = @(Get-PrintJob -PrinterName $picked.Q.Name -ErrorAction SilentlyContinue)
  $stuck = @($jobs | Where-Object { "$($_.JobStatus)" -match 'Error|Deleting|Offline|Blocked' -or $_.SubmittedTime -lt (Get-Date).AddMinutes(-15) })
  if ($stuck.Count) {
    $names = ($stuck | ForEach-Object { "$($_.DocumentName) [$($_.JobStatus)]" }) -join ', '
    $stuck | ForEach-Object { Remove-PrintJob -InputObject $_ -ErrorAction SilentlyContinue }
    Start-Sleep 2
    if (@(Get-PrintJob -PrinterName $picked.Q.Name -ErrorAction SilentlyContinue | Where-Object { $stuck.Id -contains $_.Id }).Count) {
      [void](Invoke-Admin 'Restart-Service Spooler -Force')
    }
    Step $null 'งานพิมพ์ค้าง' "ลบออก $($stuck.Count) งาน: $names — สั่งพิมพ์งานนั้นใหม่"
  } elseif ($jobs.Count) { Step $true 'งานพิมพ์ในคิว' "$($jobs.Count) งานกำลังพิมพ์ ไม่ค้าง" }
  else { Step $true 'งานพิมพ์ค้าง' 'ไม่มี' }
}

# 7) โฟลเดอร์รอพิมพ์ของคลัง
$waiting = @(Get-ChildItem $QDIR -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.pdf', '.docx' })
if (Test-Path $QDIR) { Step $null 'เอกสารรอพิมพ์' "$($waiting.Count) ไฟล์ใน $QDIR" }

$now = Get-Date
$head = if ($stage) { 'แจ้งปัญหาเครื่องพิมพ์' } else { 'ผลเช็คเครื่องพิมพ์' }
$lines = @("$head — $Place (เครื่อง $env:COMPUTERNAME)", "เวลา $($now.ToString('dd/MM/'))$($now.Year + 543) $($now.ToString('HH:mm')) น.")
if ($stage) { $lines += "ติดที่: $stage"; $lines += "สาเหตุที่น่าจะเป็น: $cause"; $lines += "ควรทำ: $action" }
else { $lines += "ผล: พร้อมพิมพ์ — $($picked.Q.Name)"; if ($waiting.Count) { $lines += "ต่อไป: สั่งพิมพ์เอกสารในโฟลเดอร์รอพิมพ์ $($waiting.Count) ไฟล์ (ใบเบิกห้องยา 3 ชุด · ใบเบิกหน่วยงานอื่น 2 ชุด · ใบยืม-คืน/ใบส่งบิล/เอกสารตรวจรับ/รายงานหัวหน้า/แบบประเมิน/ฉ.11 1 ชุด) พิมพ์เสร็จแจ้ง AI ให้ติ๊กทะเบียน" } }
$lines += 'ผลตรวจทีละชั้น:'
$lines += @($evidence | ForEach-Object { "- $_" })
$report = $lines -join "`r`n"

Write-Host ''
Write-Host '===== ข้อความสรุป (คัดลอกลงคลิปบอร์ดแล้ว) =====' -ForegroundColor Cyan
Write-Host $report
try { Set-Clipboard -Value $report } catch {}
if (-not $stage -and $waiting.Count -and -not $NoOpen) { Start-Process explorer.exe $QDIR }
if ($stage) { exit 1 } else { exit 0 }
