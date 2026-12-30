// ใบเบิกออนไลน์ → ชีท 'เบิก ' (เฟส 1 ขั้น 4 · ADR-0028 · CONTEXT §ใบเบิกออนไลน์)
// ตรรกะเลือก lot อยู่ src/lib/onlineReqPlan.js (pure) — ไฟล์นี้แค่อ่าน/เขียน DB + อ่านชีท (SheetJS อ่านอย่างเดียว)
//
//   node scripts/online-req.mjs --plan --file <สำเนา xlsm> --out <plan.json> [--date 2026-11-13] [--req REQ-…,REQ-…] [--decide "REQ|รหัส|lot:<lot> ; REQ|รหัส|<คำตัดสิน>"]
//        → ใบ pending ที่ยังไม่ลงชีท (เฉพาะห้องยาG — pilot · ใส่ --req = ใบที่ระบุ ทุกหน่วยงาน) → แผนแถวเบิก + เลข บย. ถัดไป (ไม่เขียนอะไร)
//          หมายเหตุผู้เบิก (รายการ/หัวใบ) ทุกข้อต้องมีคำตัดสินผ่าน --decide ก่อน — ยังไม่ตัดสิน online-req-write.ps1 ไม่ยอมเขียนชีท
//   node scripts/online-req.mjs --writeback --plan <plan.json> [--commit]
//        → หลังลงชีทแล้ว: receipt_no · sheet_entered_at · status approved · picked_allocation · audit
//          ต้องรัน **ก่อน** import:master (กฎเลิกหักยอดจอง src/lib/reservation.js)
//   node scripts/online-req.mjs --mark-entered --req <เลขใบ> --receipt บย.70/xxxx [--commit]
//        → ใบที่ลงชีทด้วยมือ (นอก pilot): ตั้ง receipt_no + sheet_entered_at เท่านั้น ไม่แตะสถานะ/lot
//          ไม่ตั้ง = ใบหักยอดจองค้างตลอดไป · รัน **ก่อน** import:master เหมือน --writeback
//   node scripts/online-req.mjs --undispensed [--json]
//        → ใบที่ลงชีทแล้วแต่ในแอปยังไม่ติ๊กจ่ายออก (อ่านอย่างเดียว) — check-complete.py ข้อ 15 เทียบคิวพิมพ์
//   node scripts/online-req.mjs --mark-picked|--mark-dispensed --req REQ-…,REQ-… [--name <ชื่อ>] [--commit]
//        → ติ๊ก "จัดเสร็จ" / "ตรวจแล้ว จ่ายออก" แทนกดในแอป (ใบที่ลงชีทแล้ว · จัดตาม lot ในชีท) — user ยืนยันว่าจัด/จ่ายจริงแล้วเท่านั้น
//   node scripts/online-req.mjs --dispensed --dept "ห้องยา 1,ห้องยา G" [--json]
//        → ใบที่จ่ายแล้ว (dispensed/received) ของหน่วยงานที่ระบุ — check-complete.py ข้อ 16 เทียบทะเบียนแบบประเมินความพึงพอใจ
//   node scripts/online-req.mjs --pending [--json]
//        → ใบเบิกในแอปที่ยังไม่ลงชีท (ทุกหน่วยงาน · ไม่เขียนอะไร) — check-complete.py ข้อ 14 เรียกทุกครั้ง
//   node scripts/online-req.mjs --check-sheet [--file <xlsm>] [--json]
//        → ใบที่คลังคีย์/อนุมัติ/จ่ายในแอปแล้ว ↔ แถวเบิกจริงใน Excel (เลข บย. + ผลรวมต่อรหัส · อ่านอย่างเดียว) — check-complete.py ข้อ 14.1
//   node scripts/online-req.mjs --backtest --file <สำเนา xlsm> --rows 9068-9077,9079-9145
//        → ทดสอบย้อนหลัง: เอารายการของแถวเบิกที่ลงมือไว้ วางแผนใหม่ด้วยยอดคงคลังย้อนกลับ แล้วเทียบ lot
import XLSX from 'xlsx'
import fs from 'fs'
import { loadEnv, log, die, parseArgs, serialToThai } from './_shared.mjs'

loadEnv()
const { sentBackText } = await import('../supabase/functions/_shared/reqSign.js')
const { planRequisition, sheetDept, PLACEHOLDER, PILOT_DEPT } = await import('../src/lib/onlineReqPlan.js')
const { wantsNewLot, parseDecisions, leftoverAtExpiry, preferLot } = await import('../src/lib/newLotRequest.js')
const { normalizeCode, normalizeLot, toThaiDate } = await import('../src/lib/masterSheet.js')
const { parseUnit } = await import('../src/lib/unitParser.js')

const A = parseArgs()
const REGISTER = 'C:/Users/PRH0000484/Desktop/รวมเบิกยา/_ทะเบียนใบเบิก.csv'
const STOCK = 'C:/Users/PRH0000484/OneDrive/ยอดคลังยา_69.xlsm'
const CODE_REGISTER = 'C:/Users/PRH0000484/Desktop/ยอดคงคลัง/HosXP/_ทะเบียนเปลี่ยนรหัสยา.csv'
const txt = (v) => String(v ?? '').trim()
const num = (v) => Number(v) || 0
const serialToDate = (n) => {
  if (typeof n !== 'number' || !n) return null
  const d = new Date(Math.round((n - 25569) * 86400000))
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}
const rowKey = (code, lot, price, itemType) => `${txt(code)}|${txt(lot)}|${num(price)}|${txt(itemType)}`

function grid(wb, sn) {
  return XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '', raw: true, blankrows: true })
}

function readMaster(wb) {
  const g = grid(wb, 'Master')
  const h = g[0].map(txt)
  const want = { 2: 'สถานะตรวจรับ', 5: 'รหัสHosxp', 8: 'หน่วย', 9: 'ราคา/หน่วย', 10: 'Lot Number', 11: 'Exp', 12: 'ชนิดรายการ', 20: 'คงเหลือหลังจ่าย' }
  for (const [i, name] of Object.entries(want)) if (!h[i].startsWith(name)) die(`Master คอลัมน์ ${XLSX.utils.encode_col(+i)} ไม่ใช่ "${name}" (เจอ "${h[i]}")`)
  const out = []
  for (let i = 1; i < g.length; i++) {
    const r = g[i]
    const code = normalizeCode(r[5])
    if (!code) continue
    out.push({ row: i + 1, result: txt(r[0]), status: txt(r[2]), mainLog: txt(r[3]), location: txt(r[4]), code, name: txt(r[7]),
      unit: txt(r[8]), price: num(r[9]), lot: normalizeLot(r[10]), exp: toThaiDate(r[11], serialToThai), expDate: serialToDate(r[11]),
      itemType: txt(r[12]), u: num(r[20]), receiveDate: num(r[14]), invoice: txt(r[17]) })
  }
  return out
}

function readDispense(wb) {
  const g = grid(wb, 'เบิก ')
  if (txt(g[5]?.[29]) !== 'เลขรับใบเบิก') die('ชีทเบิก AD6 ไม่ใช่ เลขรับใบเบิก')
  let last = 0
  for (let i = 6; i < Math.min(g.length, 12000); i++) if (txt(g[i][4]) || txt(g[i][6])) last = i + 1
  return { g, last }
}

// เรทหน่วยย่อย/วัน 90 วันก่อนวันแผนจากชีทเบิก — ไม่นับแถวที่ไม่ใช่การใช้จริง (NON_DEPARTMENTS ของ DispenseLogApp)
const NOT_USAGE = ['เบิกเพิ่มจากความผิดพลาด', 'คืนยา', 'เบิกยาหมดอายุจากคลัง', 'เบิกเพื่อแลกเปลี่ยนคืนยา']
function avgDayOf(g, code, date) {
  const end = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000 + 25569
  let sum = 0
  for (let i = 6; i < g.length; i++) {
    const r = g[i]
    if (normalizeCode(r[4]) !== code || !(num(r[1]) >= end - 90 && num(r[1]) < end)) continue
    if (NOT_USAGE.includes(txt(r[15])) || txt(r[11]) === 'บันทึกเท่านั้น') continue
    sum += num(r[13]) * (parseUnit(txt(r[7])).packSize || 1)
  }
  return sum / 90
}

// หมายเหตุผู้เบิก 1 ข้อ: ขอ lot ใหม่ → แสดง lot ที่จ่ายได้ + ถ้าจ่าย lot ใหม่ lot เก่าค้างเท่าไรตอนหมดอายุ
function printNote(n, it, pool, g, date) {
  log(`  ${n.decision ? '✓' : '⛔ ต้องตัดสิน'} ${n.code || 'หัวใบ'} ${n.name || ''}: "${n.note}"${n.decision ? ` → ${n.decision}` : ''}`)
  if (!n.code || !/lot|ล็อ?ต/i.test(n.note)) return
  const t0 = new Date(date); t0.setHours(0, 0, 0, 0)
  const lots = pool.filter(m => m.code === n.code && m.u > 0 && !m.status.includes('รอตรวจรับ') && (!m.expDate || m.expDate >= t0))
    .map(m => { const { packSize, baseUnit } = parseUnit(m.unit); return { lot: m.lot, exp: m.exp, expDate: m.expDate, base: m.u * (packSize || 1), unit: baseUnit || m.unit } })
  for (const l of lots) log(`      lot ${l.lot} exp ${l.exp || '-'} จ่ายได้ ${l.base} ${l.unit}`)
  const newest = lots.filter(l => l.expDate).sort((a, b) => b.expDate - a.expDate)[0]
  if (!newest) return
  const want = n.lot || newest.lot
  let need = num(it.approved_qty ?? it.requested_qty)
  const after = preferLot([...lots].sort((a, b) => (a.expDate || Infinity) - (b.expDate || Infinity)), want)
    .map(l => { const use = Math.min(l.base, need); need -= use; return { ...l, base: l.base - use } })
  const avg = avgDayOf(g, n.code, date)
  const left = leftoverAtExpiry(after, avg, t0)
  log(`      ถ้าจ่าย lot ${want}: เรท ${avg.toFixed(2)}/วัน → ${left.length ? left.map(l => `lot ${l.lot} (exp ${l.exp}) ค้าง ${l.left} จาก ${l.base} ${l.unit} ตอนหมดอายุ`).join(' · ') : 'ทุก lot ใช้ทันก่อนหมดอายุ'}`)
}

function nextReceiptNo() {
  const s = fs.readFileSync(REGISTER, 'utf8')
  const nums = [...s.matchAll(/บย\.70\/(\d{4})/g)].map(m => Number(m[1]))
  return Math.max(...nums) + 1
}

function printPlan(title, plan) {
  log(`\n━━ ${title} · หน่วยงานชีท ${plan.dept} · ${plan.lines.length} แถว`)
  for (const l of plan.lines) {
    log(`  M${l.masterRow} ${l.key} @${l.price} | U ${l.u} → ออก ${l.q} → ${l.u - l.q}${l.w != null ? ` | W=${l.w} X=${l.x}` : ''}${l.note ? `\n      Q: ${l.note}` : ''}`)
  }
  if (plan.flags.length) { log('  ⚠ ต้องดู:'); for (const f of plan.flags) log('    - ' + f) }
}

// ── --pending [--json] ── ใบเบิกในแอปที่ยังไม่ลงชีท (check-complete.py ข้อ 14 อ่าน --json)
// นับตั้งแต่ PENDING_SINCE (pilot ใบเบิกออนไลน์ — sheet_entered_at เริ่มใช้ 13/11/2569) · ใบไม่อนุมัติ/ยกเลิกไม่นับ
const PENDING_SINCE = '2026-11-13'
if (A.has('--pending')) {
  const { supabase } = await import('../src/lib/supabase.js')
  const { data, error } = await supabase.from('requisitions')
    .select('*, requisition_items(id)')
    .is('sheet_entered_at', null).not('status', 'in', '(rejected,cancelled)')
    .gte('created_at', PENDING_SINCE).order('created_at')
  if (error) die(error.message)
  const out = data.map(r => ({ req: r.req_number, dept: r.department, type: r.req_type, status: r.status,
    by: r.requester_name, createdAt: r.created_at, items: r.requisition_items.length, pilot: sheetDept(r.department) === PILOT_DEPT, sentBack: sentBackText(r) }))
  // ไม่เรียก process.exit — Node 24 บน Windows ล้ม (UV_HANDLE_CLOSING) ตอน fetch ยังปิด handle ไม่เสร็จ · ปล่อยไหลจบเอง
  if (A.has('--json')) console.log(JSON.stringify(out))
  else {
    for (const r of out) log(`${r.req} · ${r.dept} · ${r.type} · ${r.status} · ${r.items} รายการ · ${r.by || '-'} · ${r.createdAt}${r.sentBack ? ` · ⚠ ${r.sentBack}` : ''}`)
    if (!out.length) log('ไม่มีใบเบิกในแอปรอลงชีท')
  }
}

// ── --check-sheet [--file <xlsm>] [--json] ── ใบที่อนุมัติ/จัด/จ่ายในแอปแล้ว ต้องตัดเบิกใน Excel แล้ว (user สั่ง 29/12/2569)
// ดูแถวชีทจริง ไม่เชื่อ sheet_entered_at อย่างเดียว: ตั้งค่าแล้วแต่แถวหาย/จำนวนไม่ตรง = จับได้
if (A.has('--check-sheet')) {
  const { supabase } = await import('../src/lib/supabase.js')
  const data = []
  for (let from = 0; ; from += 500) {
    const { data: page, error } = await supabase.from('requisitions')
      .select('req_number, department, status, receipt_no, sheet_entered_at, created_at, requisition_items(id, drug_code, drug_name, requested_qty, approved_qty, picked_qty)')
      .not('status', 'in', '(pending,rejected,cancelled)').gte('created_at', PENDING_SINCE).order('created_at').order('id').range(from, from + 499)
    if (error) die(error.message)
    data.push(...page)
    if (page.length < 500) break
  }
  const { g } = readDispense(XLSX.readFile(A.file || STOCK, { sheets: ['เบิก '] }))
  const newCode = Object.fromEntries(fs.readFileSync(CODE_REGISTER, 'utf8').split(/\r?\n/).slice(1).map(l => l.split(',')).filter(c => c[1] && c[2]).map(c => [txt(c[1]), txt(c[2])]))
  const sheet = {}, more = new Set()   // more = ผู้เบิกขอเพิ่มนอกแอปหลังส่งใบ (จดใน Q แล้ว) Excel มากกว่าแอปได้
  for (let i = 6; i < g.length; i++) {
    const no = txt(g[i][29]); if (!no || !txt(g[i][4])) continue
    const c = normalizeCode(g[i][4])
    const m = (sheet[no] ||= {}); m[c] = (m[c] || 0) + num(g[i][13]) * (parseUnit(txt(g[i][7])).packSize || 1)   // หน่วยเดียวกับแอป (50amp = 1) ไม่ใช่ packsize ของชีท
    if (txt(g[i][16]).includes('ขอเพิ่ม')) more.add(`${no}|${c}`)
  }
  const out = []
  for (const r of data) {
    const want = {}
    for (const it of r.requisition_items) {
      const q = num(it.picked_qty ?? it.approved_qty ?? it.requested_qty)
      if (q) want[normalizeCode(it.drug_code)] = (want[normalizeCode(it.drug_code)] || 0) + q
    }
    const codes = Object.keys(want), rows = sheet[r.receipt_no], bad = []
    if (!codes.length) continue
    if (!r.sheet_entered_at) bad.push('ยังไม่ตัดเบิกใน Excel')
    else if (!r.receipt_no) bad.push('แอปบอกลงชีทแล้ว แต่ไม่มีเลข บย.')
    else if (!rows) bad.push(`แอปบอกลงชีทแล้ว แต่ไม่พบ ${r.receipt_no} ในชีทเบิก`)
    else for (const c of codes) {
      const got = rows[c] ?? rows[newCode[c]] ?? 0
      if (got !== want[c] && !(got > want[c] && more.has(`${r.receipt_no}|${c}`))) bad.push(`${c} ${txt(r.requisition_items.find(i => normalizeCode(i.drug_code) === c).drug_name).slice(0, 30)}: แอป ${want[c]} · Excel ${got}`)
    }
    if (bad.length) out.push({ req: r.req_number, dept: r.department, status: r.status, receipt: r.receipt_no, createdAt: r.created_at, entered: !!r.sheet_entered_at, bad })
  }
  if (A.has('--json')) console.log(JSON.stringify({ checked: data.length, out }))
  else {
    for (const r of out) log(`✗ ${r.req} · ${r.dept} · ${r.receipt || '-'} · ${r.status}\n    ${r.bad.join('\n    ')}`)
    log(`ตรวจ ${data.length} ใบ · ไม่ตรง ${out.length} ใบ`)
  }
}

// ── --undispensed [--json] ── ใบที่ลงชีทแล้วแต่ในแอปยังไม่ติ๊กจ่ายออก (รอจัด/รอตรวจจ่าย) — check-complete.py ข้อ 15
// เทียบกับคิวพิมพ์: พิมพ์ใบแล้วแต่ยังไม่ติ๊ก = ถาม user ว่าจัด/จ่ายเสร็จหรือยัง (user สั่ง 23/11/2569)
if (A.has('--undispensed')) {
  const { supabase } = await import('../src/lib/supabase.js')
  const { data, error } = await supabase.from('requisitions')
    .select('req_number, department, status, receipt_no, picker_name, created_at, requisition_items(id)')
    .not('sheet_entered_at', 'is', null).in('status', ['approved', 'partial', 'picking', 'ready'])
    .gte('created_at', PENDING_SINCE).order('created_at')
  if (error) die(error.message)
  const out = data.map(r => ({ req: r.req_number, dept: r.department, status: r.status, receipt: r.receipt_no,
    picker: r.picker_name, createdAt: r.created_at, items: r.requisition_items.length }))
  if (A.has('--json')) console.log(JSON.stringify(out))
  else {
    for (const r of out) log(`${r.req} · ${r.dept} · ${r.receipt || '-'} · ${r.status} · ${r.items} รายการ`)
    if (!out.length) log('ไม่มีใบที่ลงชีทแล้วค้างจัด/จ่ายในแอป')
  }
}

// ── --dispensed --dept <หน่วยงาน,…> [--json] ── ใบที่จ่ายแล้ว (dispensed/received) — check-complete.py ข้อ 16
// เทียบทะเบียนแบบประเมินความพึงพอใจ (1 ใบเบิก = 1 ใบประเมิน · user สั่ง 30/11/2569)
if (A.has('--dispensed')) {
  const depts = txt(A.valueOf('--dept')).split(',').map(txt).filter(Boolean)
  if (!depts.length) die('--dispensed ต้องมี --dept <หน่วยงาน,…>')
  const { supabase } = await import('../src/lib/supabase.js')
  const { data, error } = await supabase.from('requisitions')
    .select('req_number, department, req_type, status, receipt_no, created_at, dispensed_at, requisition_items(id)')
    .in('department', depts).in('status', ['dispensed', 'received']).order('created_at')
  if (error) die(error.message)
  const out = data.map(r => ({ req: r.req_number, dept: r.department, type: r.req_type, status: r.status, receipt: r.receipt_no,
    createdAt: r.created_at, dispensedAt: r.dispensed_at, items: r.requisition_items.length }))
  if (A.has('--json')) console.log(JSON.stringify(out))
  else for (const r of out) log(`${r.req} · ${r.dept} · ${r.receipt || '-'} · ${r.status} · ${r.items} รายการ · จ่าย ${r.dispensedAt || '-'}`)
}

// ── --backtest ──
if (A.has('--backtest')) {
  if (!A.file || !A.valueOf('--rows')) die('--backtest ต้องมี --file และ --rows')
  const wb = XLSX.readFile(A.file, { sheets: ['Master', 'เบิก '] })
  const master = readMaster(wb)
  const { g } = readDispense(wb)
  const rowNums = A.valueOf('--rows').split(',').flatMap(p => { const [a, b] = p.split('-').map(Number); return Array.from({ length: (b || a) - a + 1 }, (_, i) => a + i) })
  const first = Math.min(...rowNums)
  // ยอดคงคลังย้อนกลับ ณ ก่อนแถวแรก: U ตอนนี้ + ทุกแถวเบิกตั้งแต่แถวแรกถึงปัจจุบันที่ตัดแถว Master เดียวกัน
  const outSince = {}
  for (let i = first - 1; i < g.length; i++) {
    const r = g[i]; if (!txt(r[4])) continue
    const k = rowKey(normalizeCode(r[4]), normalizeLot(r[9]), r[8], r[11])
    outSince[k] = (outSince[k] || 0) + num(r[13])
  }
  const dateOf = (r) => num(r[1])
  const firstDate = dateOf(g[first - 1])
  const masterThen = master
    .filter(m => !m.receiveDate || m.receiveDate <= firstDate)
    .map(m => ({ ...m, u: m.u + (outSince[rowKey(m.code, m.lot, m.price, m.itemType)] || 0) }))
  // จัดกลุ่มตามเลข บย. → รายการตามรหัส (แถวติดกันรหัสเดียวกัน = รายการเดียว)
  const byNo = new Map()
  for (const n of rowNums) {
    const r = g[n - 1]; if (!txt(r[4])) continue
    const no = txt(r[29]) || '(ไม่มีเลข)'
    if (!byNo.has(no)) byNo.set(no, { dept: txt(r[15]), date: dateOf(r), items: [] })
    const grp = byNo.get(no)
    const code = normalizeCode(r[4])
    const ps = parseUnit(txt(r[7])).packSize || 1
    let it = grp.items[grp.items.length - 1]
    if (!it || it.drug_code !== code) { it = { id: `${no}#${grp.items.length + 1}`, drug_code: code, drug_name: txt(r[6]), requested_qty: 0, actual: [], w: null }; grp.items.push(it) }
    it.actual.push({ row: n, lot: normalizeLot(r[9]), price: num(r[8]), itemType: txt(r[11]), q: num(r[13]) })
    it.requested_qty += num(r[13]) * ps
    if (txt(r[22])) it.w = num(r[22]) * ps
  }
  let same = 0, diff = 0
  const report = []
  let pool = masterThen
  for (const [no, grp] of byNo) {
    for (const it of grp.items) if (it.w != null) it.requested_qty = it.w
    const plan = planRequisition({ department: grp.dept, items: grp.items }, pool, { today: serialToDate(grp.date) })
    // ใบถัดไปเห็นยอดหลังใบนี้
    const cut = {}; for (const l of plan.lines) cut[l.masterRow] = (cut[l.masterRow] || 0) + l.q
    pool = pool.map(m => cut[m.row] ? { ...m, u: m.u - cut[m.row] } : m)
    log(`\n━━ ${no} · ${grp.dept} · ${grp.items.length} รายการ`)
    for (const it of grp.items) {
      const mine = plan.lines.filter(l => l.itemId === it.id && l.q > 0).map(l => `${l.lot}/${l.itemType}@${l.price}×${l.q}`).sort()
      const real = it.actual.filter(a => a.q > 0).map(a => `${a.lot}/${a.itemType}@${a.price}×${a.q}`).sort()
      const ok = mine.join(',') === real.join(',')
      ok ? same++ : diff++
      const flags = plan.items.find(x => x.itemId === it.id)?.flags || []
      if (!ok) log(`  ✗ ${it.drug_code} ${it.drug_name}\n      ลงมือ: ${real.join(' + ') || '(จ่าย 0)'}\n      ระบบ : ${mine.join(' + ') || '(จ่าย 0)'}${flags.length ? `\n      ⚠ ${flags.join(' · ')}` : ''}`)
      report.push({ no, code: it.drug_code, name: it.drug_name, ok, real, mine, flags, rows: it.actual.map(a => a.row) })
    }
  }
  log(`\nสรุป: ตรงกัน ${same} รายการ · ต่างกัน ${diff} รายการ (จาก ${same + diff})`)
  if (A.valueOf('--out')) fs.writeFileSync(A.valueOf('--out'), JSON.stringify(report, null, 1), 'utf8')
  process.exit(0)
}

const { supabase } = await import('../src/lib/supabase.js')
if (!supabase) die('ไม่พบค่า Supabase ใน .env.local')

// ── --plan ──
// --writeback ก็ส่ง --plan <ไฟล์แผน> — ต้องกันไม่ให้ตกเข้าสาขานี้
if (A.has('--plan') && !A.has('--writeback')) {
  if (!A.file || !A.valueOf('--out')) die('--plan ต้องมี --file <สำเนา xlsm> และ --out <plan.json>')
  // --req <เลขใบ,…> = วางแผนเฉพาะใบที่ระบุ ทุกหน่วยงาน (user สั่งลงใบห้องยา 1 ออนไลน์ 23/11/2569) · ไม่ใส่ = เฉพาะ pilot
  // ใบที่คลังคีย์/กดอนุมัติในแอปก่อนลงชีท (status approved) วางแผนได้เฉพาะเมื่อระบุ --req (เคส Speeda ER REQ-20261229-6276)
  const only = A.valueOf('--req')?.split(',').map(s => s.trim()).filter(Boolean)
  const { data, error } = await supabase.from('requisitions').select('*, requisition_items(*)')
    .in('status', only ? ['pending', 'approved'] : ['pending']).is('sheet_entered_at', null).order('created_at')
  if (error) die(error.message)
  const pick = (r) => only ? only.includes(r.req_number) : sheetDept(r.department) === PILOT_DEPT
  const reqs = (data || []).filter(pick)
  for (const r of data || []) if (!pick(r)) log(`  ข้าม ${r.req_number} ${r.department} (${only ? 'ไม่อยู่ใน --req' : 'นอก pilot ห้องยาG'})`)
  if (only) for (const n of only) if (!reqs.some(r => r.req_number === n)) die(`ไม่พบใบ ${n} ที่ pending/approved + ยังไม่ลงชีท`)
  if (!reqs.length) { log('ไม่มีใบเบิกออนไลน์ห้องยาG ที่รอลงชีท'); process.exit(0) }
  const wb = XLSX.readFile(A.file, { sheets: ['Master', 'เบิก '] })
  let pool = readMaster(wb)
  const { g, last } = readDispense(wb)
  let decisions
  try { decisions = parseDecisions(A.valueOf('--decide')) } catch (e) { die(e.message) }
  const usedDecisions = new Set()
  const date = A.valueOf('--date') ? new Date(A.valueOf('--date') + 'T00:00:00') : new Date()
  let no = nextReceiptNo()
  // วันที่ local (ห้าม toISOString — เที่ยงคืนเวลาไทย = วันก่อนหน้าใน UTC ชีทจะลงวันที่ถอย 1 วัน)
  const isoLocal = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const out = { createdAt: new Date().toISOString(), file: A.file, expectLast: last, date: isoLocal, reqs: [], rows: [] }
  let rowNo = last + 1
  for (const r of reqs) {
    const dec = (code) => { const k = `${r.req_number}|${code}`; if (decisions[k]) usedDecisions.add(k); return decisions[k] }
    const items = (r.requisition_items || []).slice().sort((a, b) => a.id - b.id)
      .map(it => ({ ...it, prefer_lot: dec(normalizeCode(it.drug_code))?.lot || '' }))
    // หมายเหตุผู้เบิกทุกข้อ (ยกเว้น "ได้ยาไปแล้ว" จำนวน 0 = บันทึกเท่านั้น) ต้องมีคำตัดสินก่อนเขียนชีท
    const notes = [{ code: '', name: '', note: txt(r.note) }, ...items.filter(it => num(it.requested_qty) !== 0)
      .map(it => ({ code: normalizeCode(it.drug_code), name: it.drug_name, note: txt(it.item_note), it }))]
      .filter(n => n.note).map(n => ({ ...n, lot: dec(n.code)?.lot || '', decision: dec(n.code)?.answer || '', newLot: wantsNewLot(n.note) }))
    const poolBefore = pool
    let plan
    try { plan = planRequisition({ ...r, items }, pool, { today: date }) } catch (e) { die(`${r.req_number}: ${e.message}`) }
    // ใบที่ทุกรายการ "ได้ยาไปแล้ว" (จำนวน 0 — src/lib/alreadyGot.js) ไม่มีแถวชีท → ไม่ออกเลข บย. (เลขต้องมีแถว AD รองรับ)
    const receipt = plan.lines.length ? `บย.70/${String(no++).padStart(4, '0')}` : null
    const sheetRows = []
    for (const l of plan.lines) { l.no = receipt; l.sheetRow = rowNo; sheetRows.push(rowNo++); out.rows.push(l) }
    const cut = {}; for (const l of plan.lines) cut[l.masterRow] = (cut[l.masterRow] || 0) + l.q
    pool = pool.map(m => cut[m.row] ? { ...m, u: m.u - cut[m.row] } : m)
    // ได้ยาไปแล้ว → ไม่ลงชีท แต่ต้องขึ้นท้าย PDF ทั้ง 2 ฉบับ (dispense-pdf.ps1 -Extra · user สั่ง 26/11/2569) · ตัวคั่น | และ " ; " ห้ามอยู่ในค่า
    const clean = (v) => String(v ?? '-').replace(/\|/g, '/').replace(/\s;\s/g, ', ').trim() || '-'
    const alreadyGot = items.filter(it => Number(it.requested_qty) === 0)
      .map(it => ({ code: it.drug_code, name: it.drug_name, unit: it.drug_unit, note: it.item_note }))
    const pdfExtra = alreadyGot.map(a => [a.code, a.name, a.unit, a.note].map(clean).join('|')).join(' ; ')
    out.reqs.push({ id: r.id, req_number: r.req_number, department: r.department, req_type: r.req_type, status: r.status, updated_at: r.updated_at, receipt, sheetRows, items: plan.items, flags: plan.flags, alreadyGot, pdfExtra,
      notes: notes.map(n => ({ code: n.code, name: n.name, note: n.note, newLot: n.newLot, decision: n.decision })) })
    printPlan(`${r.req_number} (${r.req_type || '-'}) → ${receipt || 'ไม่ออกเลข บย. (ได้ยาไปแล้วทั้งใบ)'}`, plan)
    if (sentBackText(r)) log(`  ⚠ ${sentBackText(r)} — ผู้เบิกยังไม่แก้ ถาม user ก่อนลงชีท`)
    if (notes.length) { log('  หมายเหตุผู้เบิก:'); for (const n of notes) printNote(n, n.it || {}, poolBefore, g, date) }
    for (const a of alreadyGot) log(`  · ข้าม ${a.code} ${a.name}: ได้ยาไปแล้ว ไม่ลงชีท — ${a.note || '-'}`)
    if (pdfExtra && receipt) log(`  PDF ทั้ง 2 ฉบับใส่ -Extra "${pdfExtra}"`)
  }
  for (const k of Object.keys(decisions)) if (!usedDecisions.has(k)) die(`--decide ไม่ตรงรายการในใบ: ${k}`)
  fs.writeFileSync(A.valueOf('--out'), JSON.stringify(out, null, 1), 'utf8')
  const open = out.reqs.flatMap(r => r.notes).filter(n => !n.decision).length
  const ph = out.rows.filter(l => l.note.includes(PLACEHOLDER)).length
  log(`\nแผน → ${A.valueOf('--out')} · แถวเบิก ${last + 1}–${rowNo - 1}${ph ? ` · ⚠ ยังมี ${PLACEHOLDER} ${ph} แถว ต้องเติมก่อนเขียนชีท` : ''}${open ? ` · ⛔ หมายเหตุผู้เบิกยังไม่ตัดสิน ${open} ข้อ — ถาม user แล้วรันใหม่ด้วย --decide` : ''}`)
  process.exit(0)
}

// ── --writeback ──
if (A.has('--writeback')) {
  const plan = JSON.parse(fs.readFileSync(A.valueOf('--plan'), 'utf8'))
  // แผนขึ้น ⛔ แล้วแต่ยังเขียนต่อได้ เคยลง lot เก่าทั้งที่ผู้เบิกขอ lot ใหม่ (บย.70/0113) → หยุดก่อนวางกลับไฟล์จริง
  const undecided = plan.reqs.flatMap(r => (r.notes || []).filter(n => !n.decision).map(n => `${r.req_number} ${n.code || 'หัวใบ'} ${n.name || ''}: "${n.note}"`))
  if (undecided.length) die(`หมายเหตุผู้เบิกยังไม่ตัดสิน ${undecided.length} ข้อ — ถาม user แล้วทำแผนใหม่ด้วย --decide:\n  - ${undecided.join('\n  - ')}`)
  const now = new Date().toISOString()
  // ตรวจทุกใบก่อนเขียนใบแรก (dry-run ก็ตรวจ — รันก่อนเขียน Excel เป็นด่านได้):
  // ผู้เบิกแก้จำนวน/ถอน/ลบใบ หรือเจ้าหน้าที่กดจัดจ่ายเองหลังทำแผน → แผนเก่าไม่ตรงใบแล้ว
  const bad = []
  for (const r of plan.reqs) {
    const rows = r.sheetRows.length ? `แถวเบิก ${r.sheetRows[0]}–${r.sheetRows[r.sheetRows.length - 1]}` : 'ไม่มีแถวชีท'
    const { data: cur, error: e0 } = await supabase.from('requisitions').select('status, sheet_entered_at, updated_at').eq('id', r.id).maybeSingle()
    if (e0) die(e0.message)
    if (!cur) bad.push(`${r.req_number} ถูกลบ/ถอนแล้ว (${rows})`)
    else if (cur.status !== (r.status || 'pending') || cur.sheet_entered_at) bad.push(`${r.req_number} สถานะ ${cur.status} / ลงชีทแล้ว ${cur.sheet_entered_at || '-'} (${rows})`)
    else if (r.updated_at && cur.updated_at !== r.updated_at) bad.push(`${r.req_number} ถูกแก้หลังทำแผน ${r.updated_at} → ${cur.updated_at} (${rows})`)
  }
  if (bad.length) die(`ใบไม่ตรงแผนแล้ว — ไม่เขียนกลับใบไหนเลย:\n  - ${bad.join('\n  - ')}\nถ้าเขียนชีทไปแล้ว ต้องแก้/ลบแถวชีทของใบนั้นก่อน แล้วรัน --plan ใหม่`)
  for (const r of plan.reqs) {
    log(`${r.req_number} → ${r.receipt || 'ไม่ออกเลข บย.'} · ${r.items.length} รายการ · ${r.sheetRows.length ? `แถวเบิก ${r.sheetRows[0]}–${r.sheetRows[r.sheetRows.length - 1]}` : 'ไม่มีแถวชีท (ได้ยาไปแล้วทั้งใบ)'}`)
    if (!A.commit) continue
    for (const it of r.items) {
      const { error } = await supabase.from('requisition_items').update({
        approved_qty: it.approved, picked_qty: it.picked, picked_allocation: it.allocation.length ? it.allocation : null,
        picked_lot: it.allocation[0]?.lot || null, picked_exp: it.allocation[0]?.exp || null, staff_note: it.staffNote,
      }).eq('id', it.itemId)
      if (error) die(`item ${it.itemId}: ${error.message}`)
    }
    const { error } = await supabase.from('requisitions')
      .update({ receipt_no: r.receipt, sheet_entered_at: now, status: 'approved', updated_at: now }).eq('id', r.id).eq('status', r.status || 'pending').is('sheet_entered_at', null)
    if (error) die(error.message)
    const { error: ea } = await supabase.from('audit_logs').insert({ action: 'sheet_enter_requisition', table_name: 'requisitions', user_name: A.user,
      department: 'คลังยา', record_count: r.items.length,
      details: { requisition_id: r.id, req_number: r.req_number, req_department: r.department, receipt_no: r.receipt, sheet_rows: r.sheetRows } })
    if (ea) log(`  ⚠ เขียนกลับแล้ว แต่บันทึก audit ไม่สำเร็จ (${ea.message}) — กระดิ่ง/ประวัติจะไม่มีรายการนี้`)
    else log('  ✓ เขียนกลับแล้ว')
  }
  if (!A.commit) log('\n(dry-run — ใส่ --commit เพื่อเขียนจริง)')
  process.exit(0)
}

// ── --mark-entered ──
if (A.has('--mark-entered')) {
  const reqNo = A.valueOf('--req'), receipt = A.valueOf('--receipt')
  if (!reqNo || !/^บย\.70\/\d{4}$/.test(receipt || '')) die('--mark-entered ต้องมี --req <เลขใบ> และ --receipt บย.70/xxxx')
  const { data: r, error: e0 } = await supabase.from('requisitions').select('id, req_number, department, status, receipt_no, sheet_entered_at, requisition_items(id)')
    .eq('req_number', reqNo).maybeSingle()
  if (e0) die(e0.message)
  if (!r) die(`ไม่พบใบ ${reqNo}`)
  if (r.sheet_entered_at) die(`${reqNo} ลงชีทแล้ว ${r.receipt_no || ''} (${r.sheet_entered_at}) — ไม่เขียนทับ`)
  if (['rejected', 'cancelled'].includes(r.status)) die(`${reqNo} สถานะ ${r.status} — ไม่ต้องตั้ง (ไม่หักยอดจองอยู่แล้ว)`)
  const { data: dup } = await supabase.from('requisitions').select('req_number').eq('receipt_no', receipt).maybeSingle()
  if (dup) die(`${receipt} ถูกใช้กับใบ ${dup.req_number} แล้ว`)
  log(`${reqNo} · ${r.department} · สถานะ ${r.status} → ${receipt}`)
  if (!A.commit) { log('\n(dry-run — ใส่ --commit เพื่อเขียนจริง)'); process.exit(0) }
  const now = new Date().toISOString()
  const { error } = await supabase.from('requisitions').update({ receipt_no: receipt, sheet_entered_at: now, updated_at: now })
    .eq('id', r.id).is('sheet_entered_at', null)
  if (error) die(error.message)
  const { error: ea } = await supabase.from('audit_logs').insert({ action: 'sheet_enter_requisition', table_name: 'requisitions', user_name: A.user,
    department: 'คลังยา', record_count: r.requisition_items?.length || 0,
    details: { requisition_id: r.id, req_number: r.req_number, req_department: r.department, receipt_no: receipt, manual: true } })
  log(ea ? `  ⚠ ตั้งแล้ว แต่บันทึก audit ไม่สำเร็จ (${ea.message})` : '  ✓ ตั้งแล้ว — รัน import:master ต่อเพื่อเลิกหักยอดจอง')
  process.exit(0)
}

// ── --mark-picked / --mark-dispensed ── ติ๊ก "จัดเสร็จ" / "ตรวจแล้ว จ่ายออก" แทนการกดในแอป
// ใช้เมื่อ user ยืนยันว่าจัด/จ่ายจริงแล้วแต่ยังไม่ได้ติ๊ก (user สั่ง 23/11/2569 — ถามหลังพิมพ์ใบในโฟลเดอร์รอพิมพ์)
// ฟังก์ชันเดียวกับปุ่มในแอป (pickPayload + startPickingRequisition / verifyAndDispenseRequisition) → audit/กระดิ่งเหมือนกดเอง
// จัดตาม lot ในชีทเท่านั้น (picked_allocation จาก --writeback) · ใบที่ยังไม่ลงชีท = หยุด ให้จัดในแอป (lot ยังไม่ล็อก)
if (A.has('--mark-picked') || A.has('--mark-dispensed')) {
  const reqNos = (A.valueOf('--req') || '').split(',').map(s => s.trim()).filter(Boolean)
  if (!reqNos.length) die('ต้องมี --req <เลขใบ,…>')
  const name = A.valueOf('--name') || 'Noppakun Chaykuntod'
  const auth = { name, department: 'คลังยา' }
  const dispense = A.has('--mark-dispensed')
  const db = await import('../src/lib/db.js')
  const { stageOf, itemAllocation, defaultPickResult, pickPayload } = await import('../src/lib/reqStaffView.js')
  const jobs = []
  for (const no of reqNos) {
    const { data: r, error } = await supabase.from('requisitions').select('*, requisition_items(*)').eq('req_number', no).maybeSingle()
    if (error) die(error.message)
    if (!r) die(`ไม่พบใบ ${no}`)
    const stage = stageOf(r)
    if (!['pick', 'check', 'ready'].includes(stage)) {
      log(`${no} ${r.department} · ขั้น ${stage} (${r.status}) — ${['done', 'recv'].includes(stage) ? 'จ่ายออกแล้ว ข้าม' : 'ยังไม่ถึงขั้นจัด ข้าม'}`)
      continue
    }
    if (stage === 'pick' && !r.sheet_entered_at) die(`${no} ยังไม่ลงชีท — จัดในแอปเอง (lot ยังไม่ล็อกตามชีท)`)
    let payload = null
    if (stage === 'pick') {
      const views = r.requisition_items.map(it => ({ ...itemAllocation(it, { stage, sheetMode: true }), item: it }))
      payload = views.filter(v => v.want > 0).map(v => pickPayload(v.item, v, defaultPickResult(v), v.item.staff_note ?? ''))
      const short = views.filter(v => v.want > 0 && v.short > 0)
      log(`${no} ${r.department} ${r.receipt_no || ''} · ${payload.length} รายการ · จัดเสร็จ${dispense ? ' → ตรวจแล้ว จ่ายออก' : ''} · ผู้จัด ${name}`)
      for (const v of short) log(`    จัดไม่ครบ ${v.item.drug_name} ขอ ${v.want} จัดได้ ${v.got}`)
    } else if (!dispense) {
      log(`${no} ${r.department} · ขั้น ${stage} จัดแล้ว ข้าม (ใช้ --mark-dispensed ถ้าจ่ายออกแล้ว)`)
      continue
    } else {
      log(`${no} ${r.department} ${r.receipt_no || ''} · ขั้น ${stage} → จ่ายออก · ผู้ตรวจ ${name}`)
    }
    jobs.push({ r, stage, payload })
  }
  // ไม่เรียก process.exit — Node 24 บน Windows ล้มตอน fetch ยังปิด handle ไม่เสร็จ (ดู --pending)
  if (!A.commit) log('\n(dry-run — ใส่ --commit เพื่อเขียนจริง)')
  else for (const { r, stage, payload } of jobs) {
    if (stage === 'pick') await db.startPickingRequisition(r.id, { pickerName: name, items: payload }, auth)
    if (dispense) {
      if (stage === 'ready') await db.markRequisitionDispensed(r.id, auth)
      else await db.verifyAndDispenseRequisition(r.id, { verifierName: name }, auth)
    }
    const { data: after } = await supabase.from('requisitions').select('status').eq('id', r.id).single()
    log(`  ✓ ${r.req_number} → ${after?.status}`)
  }
}

if (!['--pending', '--check-sheet', '--undispensed', '--dispensed', '--mark-picked', '--mark-dispensed'].some(f => A.has(f))) log('ใช้: --pending | --check-sheet | --dispensed --dept … | --plan | --writeback | --mark-entered | --mark-picked | --mark-dispensed | --backtest (ดูหัวไฟล์)')
