<#
เช็คอินเทอร์เน็ตสาย LAN ทีละชั้น แล้วบอกวิธีแก้เป็นข้อๆ แบบคนไม่รู้เรื่องระบบ (Get-Advice) — ศัพท์เทคนิคอยู่ในข้อความส่งไอทีที่คัดลอกลงคลิปบอร์ดให้
ทุกการทดสอบผูก IP ต้นทางของการ์ดแลน จึงวิ่งออกสายจริง แม้เปิด hotspot/Wi-Fi ค้างไว้

วิธีใช้:  ดับเบิลคลิก "เช็คเน็ตสาย LAN.cmd" บน Desktop  หรือ
          powershell -NoProfile -ExecutionPolicy Bypass -File scripts\net-check.ps1 [-Adapter Ethernet] [-Place คลังยา] [-NoRenew]
ชั้นที่ตรวจ: สาย/การ์ด → ได้ IP → เราเตอร์ (เกตเวย์) → ออกอินเทอร์เน็ต → DNS → เปิดเว็บ (http/https + หน้าล็อกอินดักเว็บ)
#>
param([string]$Adapter = '', [string]$Place = 'คลังยา', [switch]$NoRenew)
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$evidence = New-Object System.Collections.Generic.List[string]
$stage = $null; $cause = $null; $kind = $null

# $detail = ศัพท์เทคนิค เข้าข้อความส่งไอทีอย่างเดียว · $plain = ภาษาคนทั่วไป ขึ้นจอ (ไม่ใส่ = ไม่ขึ้นจอ)
function Step($ok, [string]$name, [string]$detail, [string]$plain = '') {
  if ($plain) {
    if ($ok -eq $true) { Write-Host "  [ผ่าน]    $plain" -ForegroundColor Green }
    elseif ($ok -eq $false) { Write-Host "  [มีปัญหา] $plain" -ForegroundColor Red }
    else { Write-Host "  [ข้อมูล]  $plain" -ForegroundColor Gray }
  }
  $evidence.Add("${name}: $detail")
}

function Test-PingFrom([string]$src, [string]$dst, [int]$n = 2) {
  $o = ping.exe -n $n -w 1000 -S $src $dst 2>$null | Out-String
  return ($o -match 'TTL=')
}

function Test-TcpFrom([string]$src, [string]$dst, [int]$port, [int]$ms = 3000) {
  $c = [Net.Sockets.TcpClient]::new([Net.IPEndPoint]::new([Net.IPAddress]::Parse($src), 0))
  try { $t = $c.ConnectAsync($dst, $port); if ($t.Wait($ms)) { return $c.Connected } else { return $false } }
  catch { return $false } finally { $c.Close() }
}

function Test-DnsFrom([string]$src, [string]$server, [string]$name = 'www.google.com', [int]$ms = 2500) {
  $u = $null
  try {
    $u = [Net.Sockets.UdpClient]::new([Net.IPEndPoint]::new([Net.IPAddress]::Parse($src), 0))
    $u.Client.ReceiveTimeout = $ms
    $q = New-Object System.Collections.Generic.List[byte]
    $q.AddRange([byte[]](0x4E, 0x43, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0))
    foreach ($label in $name.Split('.')) { $b = [Text.Encoding]::ASCII.GetBytes($label); $q.Add([byte]$b.Length); $q.AddRange($b) }
    $q.AddRange([byte[]](0, 0, 1, 0, 1))
    $pkt = $q.ToArray()
    [void]$u.Send($pkt, $pkt.Length, $server, 53)
    $ep = [Net.IPEndPoint]::new([Net.IPAddress]::Any, 0)
    $resp = $u.Receive([ref]$ep)
    return (($resp[3] -band 0x0F) -eq 0 -and ($resp[6] * 256 + $resp[7]) -gt 0)
  } catch { return $false } finally { if ($u) { $u.Close() } }
}

# ping แบบจำกัด TTL ทีละก้าว (tracert ของ Windows ผูก IP ต้นทางไม่ได้)
function Get-HopsFrom([string]$src, [string]$dst, [int]$max = 5) {
  $hops = @(); $last = $null
  for ($t = 1; $t -le $max; $t++) {
    $o = ping.exe -n 1 -w 1000 -i $t -S $src $dst 2>$null | Out-String
    $h = '*'
    if ($o -match '(\d{1,3}(?:\.\d{1,3}){3}):') { $h = $Matches[1]; if ($h -eq $dst -and $o -notmatch 'TTL=') { $h = '*' } }
    $hops += "ก้าว${t}=$h"; if ($h -ne '*') { $last = $h }
    if ($h -eq $dst) { break }
  }
  return @{ Text = ($hops -join ' '); Last = $last }
}

function Get-LanEvidence($na, [string]$src, [int]$prefixLen, [bool]$sweep, [bool]$renew) {
  $r = @{ Bcast = 0; Ucast = 0; Hosts = -1; HostList = ''; Renew = $null }
  $a = Get-NetAdapterStatistics -Name $na.Name; Start-Sleep -Seconds 5; $b = Get-NetAdapterStatistics -Name $na.Name
  $r.Bcast = $b.ReceivedBroadcastPackets - $a.ReceivedBroadcastPackets
  $r.Ucast = $b.ReceivedUnicastPackets - $a.ReceivedUnicastPackets
  if ($r.Bcast -gt 0 -and $r.Ucast -eq 0) { $msg = 'รับได้แต่ข้อความกระจาย ไม่มีข้อความส่งตรงถึงเครื่องนี้เลย — อาการการ์ดแลน/พอร์ตสวิตช์ค้าง' }
  elseif ($r.Bcast -gt 0) { $msg = 'สาย/สวิตช์ฝั่งเรายังมีชีวิต' }
  else { $msg = 'เงียบสนิท — สวิตช์ในโซนอาจดับ หรือสายตัดขาด' }
  Step $null 'สัญญาณจากสวิตช์' "5 วินาทีรับ broadcast $($r.Bcast) · unicast $($r.Ucast) แพ็กเก็ต — $msg"

  if ($sweep -and $prefixLen -eq 24) {
    $base = ($src -split '\.')[0..2] -join '.'
    Write-Host "          ...กำลังหาเครื่องอื่นที่ใช้สายแลนเดียวกัน" -ForegroundColor DarkGray
    $jobs = foreach ($i in 1..254) { $ip = "$base.$i"; if ($ip -ne $src) { @{ Ip = $ip; T = ([Net.NetworkInformation.Ping]::new()).SendPingAsync($ip, 700) } } }
    try { [void][Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]@($jobs | ForEach-Object { $_.T }), 6000) } catch {}
    $alive = @($jobs | Where-Object { $_.T.Status -eq 'RanToCompletion' -and $_.T.Result.Status -eq 'Success' } | ForEach-Object { $_.Ip })
    $alive += @(Get-NetNeighbor -InterfaceIndex $na.ifIndex -AddressFamily IPv4 -State Reachable -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -like "$base.*" -and $_.IPAddress -ne $src -and $_.IPAddress -notlike '*.255' } | ForEach-Object { $_.IPAddress })
    $alive = @($alive | Sort-Object -Unique)
    $r.Hosts = $alive.Count; $r.HostList = (($alive | Select-Object -First 8) -join ', ')
    Step $null 'เครื่องอื่นในวง' "$base.x มีเครื่องตอบ $($r.Hosts) เครื่อง $(if ($r.Hosts) { "($($r.HostList))" })"
  }

  if ($renew) {
    Write-Host '          ...กำลังลองต่อกับกล่องเน็ตใหม่ให้ (รอได้ถึง 1 นาที)' -ForegroundColor DarkGray
    $o = ipconfig /renew $na.Name 2>&1 | Out-String
    $r.Renew = ($LASTEXITCODE -eq 0) -and ($o -notmatch 'error|ผิดพลาด')
    if ($r.Renew) { Step $true 'ขอ IP ใหม่ (DHCP)' 'เราเตอร์ตอบ ได้ IP ใหม่แล้ว' 'ลองต่อใหม่แล้วติด' }
    else { Step $false 'ขอ IP ใหม่ (DHCP)' 'ไม่มีเครื่องแจก IP (DHCP server) ตอบเลย หมดเวลารอ' 'ลองต่อใหม่ให้แล้ว ยังไม่ติด' }
  }
  return $r
}

# ฟีเจอร์ประหยัดไฟของการ์ด Realtek — ทำให้ไฟสายติดแต่ข้อมูลไม่วิ่งได้ (เคส 18/12/2569 ถอด-เสียบสายแล้วหาย)
function Test-NicPowerSaving($na) {
  $names = 'Energy-Efficient Ethernet', 'Advanced EEE', 'Green Ethernet', 'Power Saving Mode', 'Gigabit Lite'
  $on = @(Get-NetAdapterAdvancedProperty -Name $na.Name -ErrorAction SilentlyContinue |
    Where-Object { $names -contains $_.DisplayName -and $_.DisplayValue -eq 'Enabled' } | ForEach-Object { $_.DisplayName })
  if ($on.Count) { Step $null 'โหมดประหยัดไฟการ์ดแลน' "เปิดอยู่: $($on -join ', ') — ผู้ต้องสงสัยอาการสายติดแต่เน็ตไม่มา" }
  else { Step $null 'โหมดประหยัดไฟการ์ดแลน' 'ปิดหมดแล้ว' }
  return ($on.Count -gt 0)
}

# ไทม์ไลน์จาก Event Log: Windows เห็นว่าเน็ตหายเมื่อไร · สายหลุด/ต่อล่าสุด · ตื่นจาก sleep · เคยเป็นกี่วัน
function Show-Timeline($na) {
  $guid = "$($na.InterfaceGuid)".Trim('{}')
  $since = (Get-Date).AddDays(-60)
  $ncsi = @(Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-NCSI/Operational'; StartTime = $since; Id = 4042 } -ErrorAction SilentlyContinue |
    Where-Object { $_.Message -match $guid -and $_.Message -match 'Family: V4 Capability: None ChangeReason: SuspectArpProbeFailed' })
  $prof = Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-NetworkProfile/Operational'; StartTime = (Get-Date).AddDays(-2); Id = 10000, 10001 } -ErrorAction SilentlyContinue |
    Where-Object { $_.Message -notmatch 'iPhone|Wi-?Fi' } | Select-Object -First 1
  $wake = Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Power-Troubleshooter'; Id = 1 } -MaxEvents 1 -ErrorAction SilentlyContinue
  $parts = @()
  if ($ncsi.Count) {
    $parts += "อาการสายติดแต่ถามหาเราเตอร์ (ARP) ไม่มีคำตอบ ล่าสุด $($ncsi[0].TimeCreated.ToString('dd/MM HH:mm'))"
    $days = @($ncsi | ForEach-Object { $_.TimeCreated.Date } | Sort-Object -Unique | ForEach-Object { $_.ToString('dd/MM') })
    $parts += "60 วันเกิด $($ncsi.Count) ครั้ง ใน $($days.Count) วัน ($(($days | Select-Object -Last 6) -join ', '))"
  }
  if ($prof) { $parts += "สาย$(if ($prof.Id -eq 10001) { 'หลุด' } else { 'ต่อ' })ล่าสุด $($prof.TimeCreated.ToString('dd/MM HH:mm'))" }
  if ($wake) { $parts += "ตื่นจาก sleep $($wake.TimeCreated.ToString('dd/MM HH:mm'))" }
  if ($parts.Count) { Step $null 'ประวัติจาก Event Log' ($parts -join ' · ') }
  $today = @($ncsi | Where-Object { $_.TimeCreated.Date -eq (Get-Date).Date } | Sort-Object TimeCreated | ForEach-Object { $_.TimeCreated.ToString('HH:mm') })
  return @{ Today = $today; Recent = @($ncsi | Where-Object { $_.TimeCreated -gt (Get-Date).AddDays(-7) }).Count; Last = $(if ($ncsi.Count) { $ncsi[0].TimeCreated }) }
}

# วิธีแก้ภาษาคนทั่วไป ราย $kind — What = เกิดอะไรขึ้น · Steps = ทำทีละข้อ หายข้อไหนหยุดข้อนั้น · Ask = ขอให้ไอทีช่วยตรวจอะไร
function Get-Advice([string]$kind, [bool]$powerSaving, [string]$when) {
  $again = 'ดับเบิลคลิก "เช็คเน็ตสาย LAN" บนหน้าจออีกครั้ง'
  $replug = "ถอดสายแลนหลังเครื่องคอม (กดสลักที่หัวสายแล้วดึง) นับ 1 ถึง 10 แล้วเสียบกลับให้ดังคลิก`nรอ 1 นาที แล้ว$again"
  $neighbor = "ถามเครื่องข้างๆ ที่เสียบสายแลนเหมือนกันว่าเน็ตใช้ได้ไหม`n- เครื่องอื่นก็ใช้ไม่ได้ = ไม่ได้เสียที่เครื่องเรา ข้ามไปข้อสุดท้าย แจ้งไอทีได้เลย`n- เครื่องอื่นใช้ได้ = เสียที่สายหรือช่องเสียบของเรา ทำข้อถัดไป"
  $cable = "ดูว่าสายแลนถูกมัด หักงอ หรือโดนทับไหม แล้วเปลี่ยนเป็นเส้นใหม่ (หรือยืมสายเส้นที่ใช้ได้มาลอง)`nเสร็จแล้ว$again"
  $port = "ปลายสายอีกฝั่ง ย้ายไปเสียบช่องอื่นที่ว่าง (ที่ผนัง หรือกล่องแยกสายแลนที่มีไฟกะพริบ)`nย้ายเฉพาะสายของเครื่องเรา อย่าดึงสายเส้นอื่น · ไม่มีช่องว่างให้ย้าย = ข้ามไปข้อถัดไป`nย้ายแล้ว$again"
  $it = "แจ้งงานไอที: คัดลอกข้อความไว้ให้แล้ว เปิดไลน์แล้วกด Ctrl+V`nถ้าไลน์ในคอมใช้ไม่ได้ ให้ถ่ายรูปหน้าจอนี้ส่งจากมือถือ"
  switch ($kind) {
    'ok' { return @{ Title = 'เน็ตสายแลนใช้ได้ปกติ'; What = 'ตรวจครบทุกจุดแล้ว ไม่ต้องทำอะไร'; Steps = @("ถ้ายังเปิดเว็บไหนไม่ได้ ลองเปิดเว็บอื่นดู ถ้าเว็บอื่นเปิดได้ = เว็บนั้นเสียเอง ไม่ใช่เน็ตของเรา"); Ask = '' } }
    'flaky' {
      $s = @("ตอนนี้ใช้งานต่อได้เลย ยังไม่ต้องรีบทำอะไร", "เวลาว่าง เปลี่ยนสายแลนเส้นใหม่ แล้วใช้งานต่อตามปกติ ดูว่ายังหลุดอีกไหม`n(ตัวเช็คนี้จำประวัติไว้ จะยังขึ้นเตือนแบบนี้จนครบ 7 วันหลังหลุดครั้งล่าสุด ไม่ต้องตกใจ)", "ถ้ายังหลุดอีก ปลายสายอีกฝั่งย้ายไปเสียบช่องอื่นที่ว่าง (ที่ผนัง หรือกล่องแยกสายแลนที่มีไฟกะพริบ)`nย้ายเฉพาะสายของเครื่องเรา อย่าดึงสายเส้นอื่น · ไม่มีช่องว่างให้ย้าย = ข้ามไปข้อถัดไป", "ตอนที่กำลังหลุด ให้เปิดตัวเช็คนี้ก่อนถอดสาย จะบอกได้ชัดว่าเสียตรงไหน", "เปลี่ยนสายและย้ายช่องแล้วยังหลุด $it")
      if ($powerSaving) { $s = @($s[0], 'ให้ไอทีปิดโหมดประหยัดไฟของการ์ดแลน (ชื่อโหมดอยู่ในข้อความที่คัดลอกไว้)') + $s[1..4] }
      return @{ Title = 'ตอนนี้เน็ตใช้ได้ แต่เพิ่งหลุดไปไม่นาน'; What = "$when`nสายเสียบติดอยู่แต่เน็ตไม่มา มักเกิดจากสายแลนเสื่อม หรือช่องที่เสียบสายค้าง"; Steps = $s; Ask = 'พอร์ตสวิตช์และสายของเครื่องนี้ (หลุดเป็นช่วงๆ สายติดแต่ ARP ถามเราเตอร์ไม่มีคำตอบ)' }
    }
    'nocard' { return @{ Title = 'คอมมองไม่เห็นช่องเสียบสายแลนของตัวเอง'; What = 'เสียที่ตัวเครื่องคอม ไม่ใช่ที่สายหรือกล่องเน็ต'; Steps = @("ปิดแล้วเปิดเครื่องคอมใหม่ แล้ว$again", $it); Ask = 'การ์ดแลน/ไดรเวอร์ของเครื่องนี้' } }
    'disabled' { return @{ Title = 'ช่องแลนของเครื่องถูกปิดไว้ในคอม'; What = 'สายไม่ได้เสีย แค่ต้องเปิดใช้งานในเครื่อง'; Steps = @("กดปุ่ม Windows ค้างไว้แล้วกด R พิมพ์ ncpa.cpl แล้วกด Enter", "คลิกขวาที่รูป Ethernet แล้วเลือก Enable (เปิดใช้งาน)", "รอ 1 นาที แล้ว$again", $it); Ask = 'เปิดการ์ดแลน (ต้องใช้สิทธิ์ผู้ดูแลเครื่อง)' } }
    'nolink' { return @{ Title = 'สายแลนไม่ติด เหมือนไม่ได้เสียบสาย'; What = 'สายหลวม สายขาดใน หรือปลายสายอีกฝั่งไม่มีไฟเลี้ยง'; Steps = @("ดันสายแลนให้แน่นทั้ง 2 ฝั่ง: หลังเครื่องคอม และที่ผนัง/กล่องแยกสาย ต้องได้ยินเสียงคลิก`nดูไฟดวงเล็กข้างช่องเสียบหลังเครื่อง ถ้าติดหรือกะพริบ = สายติดแล้ว $again", $neighbor, $cable, $port, $it); Ask = 'สาย/พอร์ตสวิตช์ของเครื่องนี้ (ไม่มีลิงก์)' } }
    'stuck' {
      $s = @($replug, $neighbor, $cable, $port, $it)
      if ($powerSaving) { $s = @($s[0..3]) + "ให้ไอทีปิดโหมดประหยัดไฟของการ์ดแลน แล้วส่งข้อความนี้ให้ด้วย`n$it" }
      return @{ Title = 'สายเสียบติดอยู่ แต่ข้อมูลไม่วิ่ง'; What = 'ช่องเสียบสายแลนค้าง ไม่ใช่กล่องเน็ตของตึกเสีย ส่วนใหญ่ถอดสายแล้วเสียบใหม่ก็หาย'; Steps = $s; Ask = 'พอร์ตสวิตช์และสายของเครื่องนี้ (มีลิงก์ แต่ไม่รับ unicast)' }
    }
    'router' { return @{ Title = 'กล่องเน็ตของตึก (เราเตอร์) ไม่ตอบ'; What = 'สายของเราเสียบติดดี แต่กล่องที่ปล่อยเน็ตให้ทั้งโซนน่าจะดับหรือค้าง'; Steps = @($replug, $neighbor, $port, "$it`nอย่าปิด-เปิดกล่องเน็ตเอง เพราะเครื่องอื่นใช้ร่วมกัน"); Ask = 'เราเตอร์/DHCP ของโซน และสายจากสวิตช์โซนไปเราเตอร์' } }
    'silent' { return @{ Title = 'ไม่มีสัญญาณเน็ตเข้ามาทางสายเลย'; What = 'กล่องแยกสายแลนของโซนอาจดับ หรือสายของเราเสีย'; Steps = @($replug, "ดูกล่องแยกสายแลนของโซน (กล่องที่มีสายแลนเสียบหลายเส้น) ว่ามีไฟติดไหม`nไม่มีไฟเลย = ดูว่าปลั๊กไฟหลุดไหม เสียบกลับแล้วรอ 3 นาที", $neighbor, $cable, $it); Ask = 'สวิตช์ประจำโซนและสายของเครื่องนี้' } }
    'recheck' { return @{ Title = 'เน็ตเพิ่งกลับมาระหว่างที่เช็ค'; What = 'ลองต่อใหม่ให้แล้วติด น่าจะใช้ได้แล้ว'; Steps = @($again, "ถ้าเป็นแบบนี้ซ้ำหลายครั้ง $it"); Ask = 'เราเตอร์/DHCP ของโซน (หลุดแล้วกลับมาเอง)' } }
    'nogw' { return @{ Title = 'ค่าเน็ตในเครื่องคอมไม่ครบ'; What = 'สายไม่ได้เสีย แต่เครื่องไม่รู้ว่าต้องออกเน็ตทางไหน'; Steps = @($replug, "ปิดแล้วเปิดเครื่องคอมใหม่ แล้ว$again", $it); Ask = 'ค่า Default Gateway ของเครื่องนี้' } }
    'internet' { return @{ Title = 'เน็ตจากข้างนอกไม่เข้ามาที่ รพ./ตึกนี้'; What = 'เครื่องและสายของเราปกติดี ถอดสายหรือเปลี่ยนสายไม่ช่วย'; Steps = @("รอ 5 นาที แล้ว$again", $it); Ask = 'สายต้นทาง/โมเด็ม/ไฟร์วอลล์' } }
    'dns' { return @{ Title = 'เน็ตมาแล้ว แต่ระบบหาที่อยู่เว็บเสีย'; What = 'เครื่องและสายของเราปกติดี แต่พิมพ์ชื่อเว็บแล้วหาไม่เจอ'; Steps = @("ปิดแล้วเปิดเครื่องคอมใหม่ แล้ว$again", $it); Ask = 'DNS ของเครือข่าย' } }
    'login' { return @{ Title = 'ต้องล็อกอินเข้าใช้เน็ตก่อน'; What = 'เน็ตไม่ได้เสีย แค่ระบบรอให้ล็อกอิน'; Steps = @('เปิด Chrome พิมพ์ neverssl.com แล้วกด Enter', 'หน้าล็อกอินจะขึ้นมา เช็คว่าเป็นของ รพ. ก่อน แล้วใส่ชื่อผู้ใช้กับรหัสที่ รพ. ให้มา', $again, $it); Ask = 'หน้าล็อกอินของเครือข่าย' } }
    'web' { return @{ Title = 'เน็ตมาแล้ว แต่เปิดเว็บไม่ได้'; What = 'เครื่องและสายของเราปกติดี น่าจะถูกระบบกรองเว็บกั้นไว้'; Steps = @("รอ 5 นาที แล้ว$again", $it); Ask = 'พร็อกซี/ไฟร์วอลล์กรองเว็บ' } }
  }
}

Write-Host ''
Write-Host "เช็คอินเทอร์เน็ตสาย LAN — $(Get-Date -Format 'dd/MM/')$((Get-Date).Year + 543) $(Get-Date -Format 'HH:mm') น." -ForegroundColor Cyan

# 1) การ์ดแลน + สาย
if ($Adapter) { $na = Get-NetAdapter -Name $Adapter -ErrorAction SilentlyContinue }
else {
  $na = Get-NetAdapter -Physical -ErrorAction SilentlyContinue |
    Where-Object { $_.NdisPhysicalMedium -eq 14 -and $_.InterfaceDescription -notmatch 'Virtual|VPN|Fortinet|Bluetooth|Wireless|Wi-?Fi|802\.11' } |
    Sort-Object @{ e = { $_.Status -ne 'Up' } } | Select-Object -First 1
}
if (-not $na) {
  $stage = 'การ์ดแลน'; $cause = 'ไม่พบการ์ดแลนในเครื่อง (ไดรเวอร์หาย หรือการ์ดถูกปิด)'
  $kind = 'nocard'
  Step $false 'การ์ดแลน' 'ไม่พบ' 'หาช่องเสียบสายแลนในเครื่องไม่เจอ'
} elseif ($na.Status -ne 'Up') {
  Step $false 'สาย LAN' "การ์ด $($na.Name) สถานะ $($na.Status)" 'สายแลนไม่ติด'
  $stage = 'สาย LAN / ช่องเสียบ'
  if ($na.Status -eq 'Disabled') {
    $cause = 'การ์ดแลนถูกปิดใน Windows'; $kind = 'disabled'
  } else {
    $cause = 'สายไม่มีสัญญาณถึงสวิตช์: สายหลุด/สายเสีย/ช่อง LAN ที่ผนัง หรือสวิตช์ในโซนไม่มีไฟ'
    $kind = 'nolink'
  }
} else {
  $note = ''; if ($na.LinkSpeed -match '^10 Mbps') { $note = ' (ต่ำผิดปกติ สายอาจเสื่อม)' }
  elseif ($na.LinkSpeed -match '^100 Mbps' -and $na.InterfaceDescription -match 'GbE|Gigabit') { $note = ' (การ์ดรองรับ 1 Gbps — สวิตช์เป็นรุ่น 100 Mbps หรือสายมีคู่เสีย)' }
  Step $true 'สาย LAN' "การ์ด $($na.Name) เสียบติด ความเร็ว $($na.LinkSpeed)$note" 'สายแลนเสียบติดดี'
}

# 2) IP
if (-not $stage) {
  $idx = $na.ifIndex
  $ipObj = Get-NetIPAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1
  $src = $ipObj.IPAddress
  $cfg = Get-CimInstance Win32_NetworkAdapterConfiguration -Filter "InterfaceIndex=$idx" -ErrorAction SilentlyContinue
  $gw = (Get-NetRoute -InterfaceIndex $idx -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1).NextHop
  $dnsList = @((Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)
  $ncsi = (Get-NetConnectionProfile -InterfaceIndex $idx -ErrorAction SilentlyContinue).IPv4Connectivity
  $ncsiTh = switch ("$ncsi") { 'Internet' { 'มีอินเทอร์เน็ต' } 'LocalNetwork' { 'ถึงแค่วงในพื้นที่ ไม่มีอินเทอร์เน็ต' } 'NoTraffic' { 'ไม่มีการตอบกลับเลย' } default { "$ncsi" } }
  Step $null 'Windows ประเมินสายนี้' "$ncsi = $ncsiTh"

  if (-not $src -or $src -like '169.254.*') {
    Step $false 'ได้ IP' "ได้ $(if ($src) { $src } else { 'ไม่มี IP' }) — ไม่มีใครแจก IP ในสายนี้ Windows จึงตั้งเลข 169.254.x.x เอง" 'กล่องเน็ตไม่ตอบ เครื่องเลยยังเข้าเน็ตไม่ได้'
    $ev = Get-LanEvidence $na $src 0 $false (-not $NoRenew)
    $stage = 'ขอ IP จากเราเตอร์ (DHCP)'
    if ($ev.Renew) { $cause = 'เราเตอร์เพิ่งกลับมาตอบตอนขอ IP ใหม่'; $kind = 'recheck' }
    elseif ($ev.Bcast -gt 0) { $cause = 'สายถึงสวิตช์แล้ว (มีสัญญาณจากเครื่องอื่น) แต่ไม่มีเราเตอร์แจก IP → เราเตอร์ดับ/ค้าง หรือสายจากสวิตช์โซนนี้ไปเราเตอร์หลุด'; $kind = 'router' }
    else { $cause = 'ไม่มีสัญญาณใดเข้ามาเลย → สวิตช์ในโซนดับ/ค้าง หรือสายจากเครื่องถึงสวิตช์เสีย'; $kind = 'silent' }
  } elseif (-not $gw) {
    Step $false 'ได้ IP' "$src แต่ไม่มีเกตเวย์ (Default Gateway ว่าง)" 'ค่าเน็ตในเครื่องไม่ครบ'
    $stage = 'ตั้งค่า IP'; $cause = 'การ์ดแลนไม่มีเกตเวย์ จึงออกนอกวงไม่ได้ (ตั้ง IP เองผิด หรือเราเตอร์แจกค่าไม่ครบ)'
    $kind = 'nogw'
  } else {
    if ($cfg.DHCPEnabled) {
      $when = ''; if ($cfg.DHCPLeaseObtained) { $when = ' เมื่อ ' + $cfg.DHCPLeaseObtained.ToString('dd/MM HH:mm') }
      $lease = "รับจาก DHCP $($cfg.DHCPServer)$when"
    } else { $lease = 'ตั้ง IP เอง' }
    Step $true 'ได้ IP' "$src/$($ipObj.PrefixLength) เกตเวย์ $gw DNS $($dnsList -join ', ') ($lease)" 'เครื่องขึ้นทะเบียนกับกล่องเน็ตแล้ว'
  }
}

# 3) เกตเวย์/เราเตอร์
if (-not $stage) {
  $gwPing = Test-PingFrom $src $gw
  $nb = Get-NetNeighbor -InterfaceIndex $idx -IPAddress $gw -ErrorAction SilentlyContinue
  $gwMac = $null
  if ($nb -and $nb.State -notin 'Unreachable', 'Incomplete' -and $nb.LinkLayerAddress -and $nb.LinkLayerAddress -notmatch '^(00-){5}00$') { $gwMac = $nb.LinkLayerAddress }
  if ($gwPing) { Step $true 'เราเตอร์ (เกตเวย์)' "$gw ตอบ ping (MAC $gwMac)" 'กล่องเน็ตของตึกตอบกลับปกติ' }
  elseif ($gwMac) { Step $null 'เราเตอร์ (เกตเวย์)' "$gw ไม่ตอบ ping แต่ตอบ ARP (MAC $gwMac) — เครื่องยังอยู่ อาจปิด ping ไว้ ทดสอบต่อ" 'กล่องเน็ตของตึกยังเปิดอยู่' }
  else {
    Step $false 'เราเตอร์ (เกตเวย์)' "$gw ไม่ตอบทั้ง ping และ ARP — เหมือนไม่มีเครื่องนี้อยู่ในสาย" 'กล่องเน็ตของตึกไม่ตอบ'
    $ev = Get-LanEvidence $na $src $ipObj.PrefixLength $true ((-not $NoRenew) -and $cfg.DHCPEnabled)
    $stage = "เราเตอร์/เกตเวย์ในวง LAN ($gw)"; $kind = 'router'
    if ($ev.Renew) { $cause = 'เราเตอร์กลับมาตอบตอนขอ IP ใหม่ (อาจเพิ่งรีสตาร์ท หรือเปลี่ยนวง IP)'; $kind = 'recheck' }
    elseif ($ev.Bcast -gt 0 -and $ev.Ucast -eq 0) {
      $stage = 'การ์ดแลนของเครื่อง / พอร์ตสวิตช์ (สายติดแต่ข้อมูลไม่วิ่ง)'
      $cause = "สายยังติด รับข้อความกระจาย (broadcast) ได้ แต่ไม่มีข้อความที่ส่งตรงถึงเครื่องนี้เข้ามาเลย ทั้งคำตอบจากเราเตอร์ $gw และจากเครื่องแจก IP → การ์ดแลนหรือพอร์ตสวิตช์ค้าง (ไม่ใช่เราเตอร์ดับ)"
      $kind = 'stuck'
    }
    elseif ($ev.Hosts -gt 0) { $cause = "สวิตช์ในโซนใช้ได้ มีเครื่องอื่นในวงตอบ $($ev.Hosts) เครื่อง แต่เราเตอร์ $gw ไม่ตอบ และไม่มีใครแจก IP → เราเตอร์ดับ/ค้าง หรือถูกถอดสาย" }
    elseif ($ev.Bcast -gt 0) { $cause = "สายถึงสวิตช์แล้ว (มีสัญญาณ broadcast จากเครื่องอื่น) แต่ทั้งวงไม่มีใครตอบเลย ทั้งเราเตอร์และเครื่องแจก IP → เราเตอร์ดับ/ค้าง หรือสายจากสวิตช์โซนนี้ไปเราเตอร์หลุด (broadcast ที่เข้ามาน่าจะเป็นเครื่องอื่นที่ร้องขอ IP อยู่เหมือนกัน)" }
    else { $cause = 'ไม่มีสัญญาณใดเข้ามาเลย → สวิตช์ในโซนดับ/ค้าง หรือสายจากเครื่องถึงสวิตช์เสีย'; $kind = 'silent' }
  }
}

# 4) ออกอินเทอร์เน็ต (ระดับ IP)
if (-not $stage) {
  $p1 = Test-PingFrom $src '8.8.8.8'; $p2 = Test-PingFrom $src '1.1.1.1'; $t1 = Test-TcpFrom $src '1.1.1.1' 443
  $yn = { param($v) if ($v) { 'ผ่าน' } else { 'ไม่ผ่าน' } }
  $detail = "ping 8.8.8.8 $(& $yn $p1) · ping 1.1.1.1 $(& $yn $p2) · ต่อ 1.1.1.1:443 $(& $yn $t1)"
  if ($p1 -or $p2 -or $t1) { Step $true 'ออกอินเทอร์เน็ต' $detail 'ออกเน็ตข้างนอกได้' }
  else {
    $hp = Get-HopsFrom $src '8.8.8.8' 5
    Step $false 'ออกอินเทอร์เน็ต' "$detail · เส้นทาง: $($hp.Text)" 'ออกเน็ตข้างนอกไม่ได้'
    $stage = 'เราเตอร์ → อินเทอร์เน็ตภายนอก'
    $cause = "ในวง LAN ปกติ (เราเตอร์ $gw ตอบ) แต่ออกนอกไปไม่ได้ ทางวิ่งไปสุดที่ $(if ($hp.Last) { $hp.Last } else { 'เราเตอร์' }) → สายเน็ตต้นทาง/โมเด็ม/ไฟเบอร์ของผู้ให้บริการ หรือไฟร์วอลล์ รพ. ตัด"
    $kind = 'internet'
  }
}

# 5) DNS
if (-not $stage) {
  $localOk = $false; $parts = @()
  foreach ($d in $dnsList) { $ok = Test-DnsFrom $src $d; if ($ok) { $localOk = $true }; $parts += "$d $(if ($ok) { 'ตอบ' } else { 'ไม่ตอบ' })" }
  $pubOk = Test-DnsFrom $src '8.8.8.8'; $parts += "8.8.8.8 $(if ($pubOk) { 'ตอบ' } else { 'ไม่ตอบ' })"
  if ($localOk) { Step $true 'DNS (แปลงชื่อเว็บ)' ($parts -join ' · ') 'หาที่อยู่เว็บเจอ' }
  else {
    Step $false 'DNS (แปลงชื่อเว็บ)' ($parts -join ' · ') 'หาที่อยู่เว็บไม่เจอ'
    $stage = 'DNS (แปลงชื่อเว็บเป็นเลข IP)'; $kind = 'dns'
    if ($pubOk) {
      $cause = "เน็ตมาแล้ว แต่ DNS ของเครือข่าย ($($dnsList -join ', ')) ไม่ตอบ จึงเปิดเว็บด้วยชื่อไม่ได้"
    } else {
      $cause = 'ส่งคำถาม DNS ออกไม่ได้ทั้งของเครือข่ายและ 8.8.8.8 (ไฟร์วอลล์อาจบล็อกพอร์ต 53)'
    }
  }
}

# 6) เปิดเว็บจริง
if (-not $stage) {
  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (Test-Path $curl) {
    $tmp = [IO.Path]::GetTempFileName()
    $r1 = & $curl --interface $src -s -m 8 -o $tmp -w '%{http_code}|%{redirect_url}' 'http://www.msftconnecttest.com/connecttest.txt' 2>$null
    $body = Get-Content $tmp -Raw -ErrorAction SilentlyContinue; Remove-Item $tmp -ErrorAction SilentlyContinue
    $r2 = & $curl --interface $src -s -m 8 -o NUL -w '%{http_code}' 'https://www.google.com/generate_204' 2>$null
    $code1, $redir = "$r1" -split '\|', 2
    $detail = "http $code1 · https $r2"
    if ($code1 -eq '200' -and $body -match 'Microsoft Connect Test' -and $r2 -eq '204') { Step $true 'เปิดเว็บ' $detail 'เปิดเว็บได้จริง' }
    elseif ($code1 -match '^30[1278]$' -or ($code1 -eq '200' -and $body -notmatch 'Microsoft Connect Test')) {
      Step $false 'เปิดเว็บ' "$detail · ถูกพาไป $redir" 'เว็บถูกพาไปหน้าอื่น (น่าจะหน้าล็อกอิน)'
      $stage = 'หน้าล็อกอินของเครือข่าย'; $cause = "เครือข่ายดักหน้าเว็บ ต้องล็อกอิน/กดยอมรับก่อนใช้งาน$(if ($redir) { " ($redir)" })"
      $kind = 'login'
    } else {
      Step $false 'เปิดเว็บ' $detail 'เปิดเว็บไม่ได้'
      $stage = 'เปิดเว็บ (http/https)'; $cause = 'ping และ DNS ผ่าน แต่ต่อเว็บไม่สำเร็จ → พร็อกซี/ไฟร์วอลล์กรองเว็บ'
      $kind = 'web'
    }
  } else { Step $null 'เปิดเว็บ' 'ข้าม — เครื่องนี้ไม่มี curl.exe' }
}

$powerSaving = $false; $hist = $null
if ($na) { $powerSaving = Test-NicPowerSaving $na; $hist = Show-Timeline $na }
$route = Find-NetRoute -RemoteIPAddress 8.8.8.8 -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceAlias } | Select-Object -First 1
if ($route) { Step $null 'ตอนนี้เน็ตของเครื่องวิ่งผ่าน' $route.InterfaceAlias }

$when = ''
if (-not $stage) {
  $kind = 'ok'
  if ($hist -and $hist.Recent) {
    $kind = 'flaky'
    if ($hist.Today.Count) { $when = "วันนี้เน็ตหลุดไปแล้ว $($hist.Today.Count) ครั้ง (เวลา $($hist.Today -join ', ') น.)" }
    else { $when = "7 วันนี้เน็ตหลุดไป $($hist.Recent) ครั้ง ล่าสุดวันที่ $($hist.Last.ToString('dd/MM')) เวลา $($hist.Last.ToString('HH:mm')) น." }
  }
}
if ($kind -in 'stuck', 'flaky') {
  $suspect = if ($powerSaving) { 'ผู้ต้องสงสัยอันดับแรก: โหมดประหยัดไฟของการ์ดแลน' } else { 'โหมดประหยัดไฟการ์ดแลนปิดหมดแล้ว จึงสงสัยสายหรือพอร์ตสวิตช์' }
  $cause = (@($cause, $suspect) | Where-Object { $_ }) -join ' · '
}
$advice = Get-Advice $kind $powerSaving $when

$now = Get-Date
$lines = @("แจ้งปัญหาอินเทอร์เน็ตสาย LAN — $Place (เครื่อง $env:COMPUTERNAME)",
  "เวลา $($now.ToString('dd/MM/'))$($now.Year + 543) $($now.ToString('HH:mm')) น.")
if ($stage) { $lines += "ติดที่: $stage" }
elseif ($kind -eq 'flaky') { $lines += "อาการ: ตอนนี้ใช้ได้ แต่หลุดเป็นช่วงๆ — $when" }
else { $lines[0] = "ผลเช็คอินเทอร์เน็ตสาย LAN — $Place (เครื่อง $env:COMPUTERNAME)"; $lines += 'ผล: เน็ตสาย LAN ใช้ได้ปกติทุกชั้น' }
if ($cause) { $lines += "สาเหตุที่น่าจะเป็น: $cause" }
if ($advice.Ask) { $lines += "ขอให้ช่วยตรวจ: $($advice.Ask)" }
$lines += 'ผลตรวจทีละชั้น:'
$lines += @($evidence | ForEach-Object { "- $_" })
$report = $lines -join "`r`n"

$copied = $true
try { Set-Clipboard -Value $report } catch { $copied = $false }
if ($kind -ne 'ok') {
  Write-Host ''
  Write-Host '----- ข้อความสำหรับส่งไอที (เราไม่ต้องอ่าน) -----' -ForegroundColor DarkGray
  Write-Host $report -ForegroundColor DarkGray
  if (-not $copied) { Write-Host '(คัดลอกอัตโนมัติไม่สำเร็จ ให้ลากคลุมข้อความนี้แล้วกด Ctrl+C หรือถ่ายรูปหน้าจอแทน)' -ForegroundColor Yellow }
}

# วิธีแก้อยู่ท้ายสุด เพราะหน้าต่างเลื่อนมาจบที่บรรทัดล่าง
$color = if ($stage) { 'Red' } elseif ($kind -eq 'flaky') { 'Yellow' } else { 'Green' }
Write-Host ''
Write-Host '==================================================' -ForegroundColor $color
Write-Host "  ผล: $($advice.Title)" -ForegroundColor $color
Write-Host '==================================================' -ForegroundColor $color
foreach ($l in $advice.What -split "`n") { Write-Host "  $l" }
Write-Host ''
if ($kind -ne 'ok') { Write-Host $(if ($stage) { '  วิธีแก้ — ทำทีละข้อ หายแล้วหยุดได้เลย' } else { '  ควรทำอะไรต่อ' }) -ForegroundColor Cyan }
$i = 0
foreach ($s in $advice.Steps) {
  $i++; $row = $s -split "`n"
  Write-Host "  $(if ($kind -eq 'ok') { '-' } else { "$i." }) $($row[0])"
  foreach ($l in ($row | Select-Object -Skip 1)) { Write-Host "     $l" }
}
if ($stage) { Write-Host ''; Write-Host '  รีบใช้เน็ต: เปิดฮอตสปอตจากมือถือให้คอมใช้ไปก่อนได้' -ForegroundColor Cyan }
Write-Host ''
Write-Host '  กดปุ่มใดก็ได้เพื่อปิดหน้าต่างนี้' -ForegroundColor DarkGray
if ($stage) { exit 1 } else { exit 0 }
