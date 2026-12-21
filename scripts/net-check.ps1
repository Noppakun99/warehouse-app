<#
เช็คอินเทอร์เน็ตสาย LAN ทีละชั้น แล้วสรุปว่าติดตรงไหน เพราะอะไร — คัดลอกข้อความสรุปลงคลิปบอร์ดให้ วางส่งไลน์/ไอทีได้ทันที
ทุกการทดสอบผูก IP ต้นทางของการ์ดแลน จึงวิ่งออกสายจริง แม้เปิด hotspot/Wi-Fi ค้างไว้

วิธีใช้:  ดับเบิลคลิก "เช็คเน็ตสาย LAN.cmd" บน Desktop  หรือ
          powershell -NoProfile -ExecutionPolicy Bypass -File scripts\net-check.ps1 [-Adapter Ethernet] [-Place คลังยา] [-NoRenew]
ชั้นที่ตรวจ: สาย/การ์ด → ได้ IP → เราเตอร์ (เกตเวย์) → ออกอินเทอร์เน็ต → DNS → เปิดเว็บ (http/https + หน้าล็อกอินดักเว็บ)
#>
param([string]$Adapter = '', [string]$Place = 'คลังยา', [switch]$NoRenew)
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$evidence = New-Object System.Collections.Generic.List[string]
$stage = $null; $cause = $null; $action = $null

function Step($ok, [string]$name, [string]$detail) {
  if ($ok -eq $true) { $mark = '[ผ่าน]   '; $color = 'Green' }
  elseif ($ok -eq $false) { $mark = '[ไม่ผ่าน]'; $color = 'Red' }
  else { $mark = '[ข้อมูล] '; $color = 'Gray' }
  Write-Host "$mark ${name} — $detail" -ForegroundColor $color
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
    Write-Host "          ...กวาดหาเครื่องอื่นในวง $base.x" -ForegroundColor DarkGray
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
    Write-Host '          ...ขอ IP ใหม่จากเราเตอร์ (รอได้ถึง 1 นาที)' -ForegroundColor DarkGray
    $o = ipconfig /renew $na.Name 2>&1 | Out-String
    $r.Renew = ($LASTEXITCODE -eq 0) -and ($o -notmatch 'error|ผิดพลาด')
    if ($r.Renew) { Step $true 'ขอ IP ใหม่ (DHCP)' 'เราเตอร์ตอบ ได้ IP ใหม่แล้ว — รันสคริปต์อีกรอบ' }
    else { Step $false 'ขอ IP ใหม่ (DHCP)' 'ไม่มีเครื่องแจก IP (DHCP server) ตอบเลย หมดเวลารอ' }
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
}

$REPLUG_ACTION = 'ถอดสาย LAN ที่ตัวเครื่อง รอ 10 วินาที แล้วเสียบใหม่ (18/12/2569 หายด้วยวิธีนี้) แล้วรันสคริปต์นี้อีกครั้ง'
$ROUTER_ACTION = "1) $REPLUG_ACTION  2) ยังไม่หาย ถามเครื่องอื่นในโซนเดียวกันว่าเน็ตสายใช้ได้ไหม แล้วดูไฟเราเตอร์/สวิตช์ประจำโซน ถ้าดับหรือไฟค้าง ปิด-เปิดใหม่ รอ 2-3 นาที  3) ไม่หาย แจ้งงานไอที/ผู้ดูแลเครือข่าย พร้อมข้อความนี้"

Write-Host ''
Write-Host "เช็คอินเทอร์เน็ตสาย LAN — $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')" -ForegroundColor Cyan

# 1) การ์ดแลน + สาย
if ($Adapter) { $na = Get-NetAdapter -Name $Adapter -ErrorAction SilentlyContinue }
else {
  $na = Get-NetAdapter -Physical -ErrorAction SilentlyContinue |
    Where-Object { $_.NdisPhysicalMedium -eq 14 -and $_.InterfaceDescription -notmatch 'Virtual|VPN|Fortinet|Bluetooth|Wireless|Wi-?Fi|802\.11' } |
    Sort-Object @{ e = { $_.Status -ne 'Up' } } | Select-Object -First 1
}
if (-not $na) {
  $stage = 'การ์ดแลน'; $cause = 'ไม่พบการ์ดแลนในเครื่อง (ไดรเวอร์หาย หรือการ์ดถูกปิด)'
  $action = 'เปิด Device Manager > Network adapters ดูการ์ดแลน หรือรันใหม่พร้อม -Adapter <ชื่อการ์ด>'
  Step $false 'การ์ดแลน' 'ไม่พบ'
} elseif ($na.Status -ne 'Up') {
  Step $false 'สาย LAN' "การ์ด $($na.Name) สถานะ $($na.Status)"
  $stage = 'สาย LAN / ช่องเสียบ'
  if ($na.Status -eq 'Disabled') {
    $cause = 'การ์ดแลนถูกปิดใน Windows'; $action = 'Control Panel > Network Connections > คลิกขวาการ์ด Ethernet > Enable'
  } else {
    $cause = 'สายไม่มีสัญญาณถึงสวิตช์: สายหลุด/สายเสีย/ช่อง LAN ที่ผนัง หรือสวิตช์ในโซนไม่มีไฟ'
    $action = 'เสียบสายให้แน่นทั้ง 2 ฝั่ง ดูไฟกะพริบที่ช่อง LAN ลองสายเส้นอื่นหรือช่องอื่น ถ้าเครื่องอื่นในโซนหลุดด้วย = สวิตช์ในโซนดับ แจ้งไอที'
  }
} else {
  $note = ''; if ($na.LinkSpeed -match '^10 Mbps') { $note = ' (ต่ำผิดปกติ สายอาจเสื่อม)' }
  Step $true 'สาย LAN' "การ์ด $($na.Name) เสียบติด ความเร็ว $($na.LinkSpeed)$note — Windows ขึ้น 'เชื่อมต่อแล้ว' เพราะชั้นนี้ผ่านเท่านั้น"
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
    Step $false 'ได้ IP' "ได้ $(if ($src) { $src } else { 'ไม่มี IP' }) — ไม่มีใครแจก IP ในสายนี้ Windows จึงตั้งเลข 169.254.x.x เอง"
    $ev = Get-LanEvidence $na $src 0 $false (-not $NoRenew)
    $stage = 'ขอ IP จากเราเตอร์ (DHCP)'
    if ($ev.Renew) { $cause = 'เราเตอร์เพิ่งกลับมาตอบตอนขอ IP ใหม่'; $action = 'รันสคริปต์อีกครั้ง' }
    elseif ($ev.Bcast -gt 0) { $cause = 'สายถึงสวิตช์แล้ว (มีสัญญาณจากเครื่องอื่น) แต่ไม่มีเราเตอร์แจก IP → เราเตอร์ดับ/ค้าง หรือสายจากสวิตช์โซนนี้ไปเราเตอร์หลุด'; $action = $ROUTER_ACTION }
    else { $cause = 'ไม่มีสัญญาณใดเข้ามาเลย → สวิตช์ในโซนดับ/ค้าง หรือสายจากเครื่องถึงสวิตช์เสีย'; $action = $ROUTER_ACTION }
  } elseif (-not $gw) {
    Step $false 'ได้ IP' "$src แต่ไม่มีเกตเวย์ (Default Gateway ว่าง)"
    $stage = 'ตั้งค่า IP'; $cause = 'การ์ดแลนไม่มีเกตเวย์ จึงออกนอกวงไม่ได้ (ตั้ง IP เองผิด หรือเราเตอร์แจกค่าไม่ครบ)'
    $action = 'ตั้งการ์ดแลนเป็น "รับ IP อัตโนมัติ" แล้วรันใหม่ ถ้าตั้งเองตามที่ไอทีกำหนด ให้ใส่ Default Gateway ด้วย'
  } else {
    if ($cfg.DHCPEnabled) {
      $when = ''; if ($cfg.DHCPLeaseObtained) { $when = ' เมื่อ ' + $cfg.DHCPLeaseObtained.ToString('dd/MM HH:mm') }
      $lease = "รับจาก DHCP $($cfg.DHCPServer)$when"
    } else { $lease = 'ตั้ง IP เอง' }
    Step $true 'ได้ IP' "$src/$($ipObj.PrefixLength) เกตเวย์ $gw DNS $($dnsList -join ', ') ($lease)"
  }
}

# 3) เกตเวย์/เราเตอร์
if (-not $stage) {
  $gwPing = Test-PingFrom $src $gw
  $nb = Get-NetNeighbor -InterfaceIndex $idx -IPAddress $gw -ErrorAction SilentlyContinue
  $gwMac = $null
  if ($nb -and $nb.State -notin 'Unreachable', 'Incomplete' -and $nb.LinkLayerAddress -and $nb.LinkLayerAddress -notmatch '^(00-){5}00$') { $gwMac = $nb.LinkLayerAddress }
  if ($gwPing) { Step $true 'เราเตอร์ (เกตเวย์)' "$gw ตอบ ping (MAC $gwMac)" }
  elseif ($gwMac) { Step $null 'เราเตอร์ (เกตเวย์)' "$gw ไม่ตอบ ping แต่ตอบ ARP (MAC $gwMac) — เครื่องยังอยู่ อาจปิด ping ไว้ ทดสอบต่อ" }
  else {
    Step $false 'เราเตอร์ (เกตเวย์)' "$gw ไม่ตอบทั้ง ping และ ARP — เหมือนไม่มีเครื่องนี้อยู่ในสาย"
    $ev = Get-LanEvidence $na $src $ipObj.PrefixLength $true ((-not $NoRenew) -and $cfg.DHCPEnabled)
    $stage = "เราเตอร์/เกตเวย์ในวง LAN ($gw)"; $action = $ROUTER_ACTION
    if ($ev.Renew) { $cause = 'เราเตอร์กลับมาตอบตอนขอ IP ใหม่ (อาจเพิ่งรีสตาร์ท หรือเปลี่ยนวง IP)'; $action = 'รันสคริปต์อีกครั้ง' }
    elseif ($ev.Bcast -gt 0 -and $ev.Ucast -eq 0) {
      $stage = 'การ์ดแลนของเครื่อง / พอร์ตสวิตช์ (สายติดแต่ข้อมูลไม่วิ่ง)'
      $cause = "สายยังติด รับข้อความกระจาย (broadcast) ได้ แต่ไม่มีข้อความที่ส่งตรงถึงเครื่องนี้เข้ามาเลย ทั้งคำตอบจากเราเตอร์ $gw และจากเครื่องแจก IP → การ์ดแลนหรือพอร์ตสวิตช์ค้าง (ไม่ใช่เราเตอร์ดับ) · ผู้ต้องสงสัยอันดับแรก: โหมดประหยัดไฟของการ์ดแลน"
      $action = "$REPLUG_ACTION · ถ้าหาย = การ์ด/พอร์ตค้าง ถ้าเป็นซ้ำบ่อย ให้ปิดโหมดประหยัดไฟการ์ดแลน หรือลองเปลี่ยนช่องเสียบที่สวิตช์ · ถ้าไม่หาย ถามเครื่องอื่นในโซนว่าเน็ตสายใช้ได้ไหม ดูไฟเราเตอร์/สวิตช์ประจำโซน แล้วแจ้งงานไอทีพร้อมข้อความนี้"
    }
    elseif ($ev.Hosts -gt 0) { $cause = "สวิตช์ในโซนใช้ได้ มีเครื่องอื่นในวงตอบ $($ev.Hosts) เครื่อง แต่เราเตอร์ $gw ไม่ตอบ และไม่มีใครแจก IP → เราเตอร์ดับ/ค้าง หรือถูกถอดสาย" }
    elseif ($ev.Bcast -gt 0) { $cause = "สายถึงสวิตช์แล้ว (มีสัญญาณ broadcast จากเครื่องอื่น) แต่ทั้งวงไม่มีใครตอบเลย ทั้งเราเตอร์และเครื่องแจก IP → เราเตอร์ดับ/ค้าง หรือสายจากสวิตช์โซนนี้ไปเราเตอร์หลุด (broadcast ที่เข้ามาน่าจะเป็นเครื่องอื่นที่ร้องขอ IP อยู่เหมือนกัน)" }
    else { $cause = 'ไม่มีสัญญาณใดเข้ามาเลย → สวิตช์ในโซนดับ/ค้าง หรือสายจากเครื่องถึงสวิตช์เสีย' }
  }
}

# 4) ออกอินเทอร์เน็ต (ระดับ IP)
if (-not $stage) {
  $p1 = Test-PingFrom $src '8.8.8.8'; $p2 = Test-PingFrom $src '1.1.1.1'; $t1 = Test-TcpFrom $src '1.1.1.1' 443
  $yn = { param($v) if ($v) { 'ผ่าน' } else { 'ไม่ผ่าน' } }
  $detail = "ping 8.8.8.8 $(& $yn $p1) · ping 1.1.1.1 $(& $yn $p2) · ต่อ 1.1.1.1:443 $(& $yn $t1)"
  if ($p1 -or $p2 -or $t1) { Step $true 'ออกอินเทอร์เน็ต' $detail }
  else {
    $hp = Get-HopsFrom $src '8.8.8.8' 5
    Step $false 'ออกอินเทอร์เน็ต' "$detail · เส้นทาง: $($hp.Text)"
    $stage = 'เราเตอร์ → อินเทอร์เน็ตภายนอก'
    $cause = "ในวง LAN ปกติ (เราเตอร์ $gw ตอบ) แต่ออกนอกไปไม่ได้ ทางวิ่งไปสุดที่ $(if ($hp.Last) { $hp.Last } else { 'เราเตอร์' }) → สายเน็ตต้นทาง/โมเด็ม/ไฟเบอร์ของผู้ให้บริการ หรือไฟร์วอลล์ รพ. ตัด"
    $action = 'รีสตาร์ทเราเตอร์/โมเด็มต้นทาง รอ 3 นาที ถ้าไม่หาย แจ้งงานไอทีหรือผู้ให้บริการเน็ต พร้อมข้อความนี้'
  }
}

# 5) DNS
if (-not $stage) {
  $localOk = $false; $parts = @()
  foreach ($d in $dnsList) { $ok = Test-DnsFrom $src $d; if ($ok) { $localOk = $true }; $parts += "$d $(if ($ok) { 'ตอบ' } else { 'ไม่ตอบ' })" }
  $pubOk = Test-DnsFrom $src '8.8.8.8'; $parts += "8.8.8.8 $(if ($pubOk) { 'ตอบ' } else { 'ไม่ตอบ' })"
  if ($localOk) { Step $true 'DNS (แปลงชื่อเว็บ)' ($parts -join ' · ') }
  else {
    Step $false 'DNS (แปลงชื่อเว็บ)' ($parts -join ' · ')
    $stage = 'DNS (แปลงชื่อเว็บเป็นเลข IP)'
    if ($pubOk) {
      $cause = "เน็ตมาแล้ว แต่ DNS ของเครือข่าย ($($dnsList -join ', ')) ไม่ตอบ จึงเปิดเว็บด้วยชื่อไม่ได้"
      $action = 'แจ้งไอทีแก้ DNS ที่เราเตอร์ หรือตั้ง DNS การ์ดแลนเป็น 8.8.8.8 / 1.1.1.1 ชั่วคราว'
    } else {
      $cause = 'ส่งคำถาม DNS ออกไม่ได้ทั้งของเครือข่ายและ 8.8.8.8 (ไฟร์วอลล์อาจบล็อกพอร์ต 53)'
      $action = 'แจ้งงานไอที พร้อมข้อความนี้'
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
    if ($code1 -eq '200' -and $body -match 'Microsoft Connect Test' -and $r2 -eq '204') { Step $true 'เปิดเว็บ' $detail }
    elseif ($code1 -match '^30[1278]$' -or ($code1 -eq '200' -and $body -notmatch 'Microsoft Connect Test')) {
      Step $false 'เปิดเว็บ' "$detail · ถูกพาไป $redir"
      $stage = 'หน้าล็อกอินของเครือข่าย'; $cause = "เครือข่ายดักหน้าเว็บ ต้องล็อกอิน/กดยอมรับก่อนใช้งาน$(if ($redir) { " ($redir)" })"
      $action = 'เปิดเบราว์เซอร์เข้า http://neverssl.com แล้วล็อกอินตามหน้าที่ขึ้น'
    } else {
      Step $false 'เปิดเว็บ' $detail
      $stage = 'เปิดเว็บ (http/https)'; $cause = 'ping และ DNS ผ่าน แต่ต่อเว็บไม่สำเร็จ → พร็อกซี/ไฟร์วอลล์กรองเว็บ'
      $action = 'แจ้งงานไอที พร้อมข้อความนี้'
    }
  } else { Step $null 'เปิดเว็บ' 'ข้าม — เครื่องนี้ไม่มี curl.exe' }
}

if ($na) { Test-NicPowerSaving $na; Show-Timeline $na }
$route = Find-NetRoute -RemoteIPAddress 8.8.8.8 -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceAlias } | Select-Object -First 1
if ($route) { Step $null 'ตอนนี้เน็ตของเครื่องวิ่งผ่าน' $route.InterfaceAlias }

$now = Get-Date
$lines = @("แจ้งปัญหาอินเทอร์เน็ตสาย LAN — $Place (เครื่อง $env:COMPUTERNAME)",
  "เวลา $($now.ToString('dd/MM/'))$($now.Year + 543) $($now.ToString('HH:mm')) น.")
if ($stage) { $lines += "ติดที่: $stage"; $lines += "สาเหตุที่น่าจะเป็น: $cause"; $lines += "ควรทำ: $action" }
else { $lines[0] = "ผลเช็คอินเทอร์เน็ตสาย LAN — $Place (เครื่อง $env:COMPUTERNAME)"; $lines += 'ผล: เน็ตสาย LAN ใช้ได้ปกติทุกชั้น' }
$lines += 'ผลตรวจทีละชั้น:'
$lines += @($evidence | ForEach-Object { "- $_" })
$report = $lines -join "`r`n"

Write-Host ''
Write-Host '===== ข้อความสรุป (คัดลอกลงคลิปบอร์ดแล้ว วางส่งได้เลย) =====' -ForegroundColor Cyan
Write-Host $report
try { Set-Clipboard -Value $report } catch { Write-Host '(คัดลอกลงคลิปบอร์ดไม่สำเร็จ ลากคลุมข้อความด้านบนแทน)' -ForegroundColor Yellow }
if ($stage) { exit 1 } else { exit 0 }
