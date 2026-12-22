// น้ำเกลือ IPD/ER รายสัปดาห์ — กันหน่วยงานลืมเบิกแล้วมาเอาของนอกเวลา (user สั่ง 22/12/2569 · คิวงานข้อ 95)
// อ่านอย่างเดียว ไม่เขียน DB/ไฟล์
//
//   node scripts/saline-weekly.mjs [--date YYYY-MM-DD] [--json]
//
// กติกา (user ตัดสิน 22/12/2569): ตารางเบิก-รับมีอยู่แล้ว + บอทเตือนส่งใบแล้ว แต่หน่วยงานยังไม่ส่ง/ไม่มารับตามนัด
//   → รอถึง "วันทำการสุดท้ายของสัปดาห์" (ปกติศุกร์ · ศุกร์หยุด = วันทำการก่อนหน้า) ถ้าสัปดาห์นั้นยังไม่มีใบเบิกน้ำเกลือเลย
//   → คลังจัดแบบแย่ที่สุดไว้ให้: ทำใบเบิกแทนในแอป (ปุ่ม "สร้างใบเบิกแทนหน่วยงาน") ตามเรท + พิมพ์ใบรอ + user ส่งไลน์แจ้งให้มาเซ็นรับ
//   ยังไม่ตัดยอดในชีทเบิกจนกว่าเจ้าหน้าที่จะมาเซ็นรับ · หน่วยงานส่งใบเองทีหลัง = ยกเลิกใบที่คลังทำแทน
// "เบิกแล้ว" = แถวชีทเบิกที่นำเข้าแอปแล้ว (dispense_logs) + ใบออนไลน์ที่ยังไม่ลงชีท · รูปใบเบิกในโฟลเดอร์พักนับไม่ได้ (บอกจำนวนไฟล์แทน)
// ตัวหลัก = เบิก ≥ CORE_MIN_WEEKS ใน RATE_WEEKS สัปดาห์ก่อนหน้า · จำนวนร่าง = ยอดเฉลี่ยต่อสัปดาห์ (รวม RATE_WEEKS สัปดาห์ ÷ RATE_WEEKS) ปัดขึ้นเป็นจำนวนเต็ม ไม่ปัดเต็มลัง ยกเว้นเศษ ≥ ครึ่งลัง ปัดขึ้นเต็มลัง (user สั่ง 22/12/2569)
import fs from 'fs'
import path from 'path'
import { loadEnv, log, die, parseArgs } from './_shared.mjs'

loadEnv()
const { sheetDept } = await import('../src/lib/onlineReqPlan.js')
const { supabase } = await import('../src/lib/supabase.js')
if (!supabase) die('ไม่พบค่า Supabase ใน .env.local')

const A = parseArgs()
const DEPTS = ['IPD', 'ER']
const RATE_WEEKS = 12
const CORE_MIN_WEEKS = 6
const INBOX_REQ = 'C:/Users/PRH0000484/OneDrive/เอกสารคลังยา_รอลง/ใบเบิกยา'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const be = (s) => { const d = parseYmd(s); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear() + 543}` }
const beShort = (s) => { const d = parseYmd(s); return `${d.getDate()}/${d.getMonth() + 1}` }
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

const date = A.valueOf('--date') ? parseYmd(A.valueOf('--date')) : new Date()
const today = ymd(date)
const mon = addDays(date, -((date.getDay() + 6) % 7))
const weekFrom = ymd(mon), weekTo = ymd(addDays(mon, 4))
const rateFrom = ymd(addDays(mon, -7 * RATE_WEEKS))
const weekOf = (s) => { const d = parseYmd(s); return ymd(addDays(d, -((d.getDay() + 6) % 7))) }

async function all(build) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) die(error.message)
    out.push(...data)
    if (data.length < 1000) return out
  }
}

const [logs, reqs, inv, hol] = await Promise.all([
  all(() => supabase.from('dispense_logs').select('dispense_date, department, drug_code, drug_name, drug_unit, qty_out')
    .in('department', DEPTS).eq('drug_type', 'Saline').gte('dispense_date', rateFrom).lte('dispense_date', weekTo).order('id')),
  all(() => supabase.from('requisitions').select('req_number, department, req_type, status, created_at, requisition_items(drug_code, drug_name, requested_qty, drug_unit)')
    .is('sheet_entered_at', null).not('status', 'in', '(rejected,cancelled)').gte('created_at', weekFrom).order('id')),
  all(() => supabase.from('inventory').select('code, qty, receive_status, case_size').order('id')),
  all(() => supabase.from('public_holiday').select('holiday_date').gte('holiday_date', weekFrom).lte('holiday_date', weekTo).order('holiday_date')),
])

// วันทำการสุดท้ายของสัปดาห์ = จ.–ศ. ที่ไม่ใช่วันหยุด ล่าสุด
const holidays = new Set(hol.map(h => h.holiday_date))
const workdays = [0, 1, 2, 3, 4].map(i => ymd(addDays(mon, i))).filter(d => !holidays.has(d))
const lastWorkday = workdays[workdays.length - 1] || null
const isLastWorkday = today === lastWorkday

const stock = new Map()
for (const r of inv) {
  const s = stock.get(r.code) || { avail: 0, caseSize: 0 }
  if (String(r.receive_status || '').startsWith('ตรวจรับแล้ว')) s.avail += Number(r.qty) || 0
  s.caseSize = Math.max(s.caseSize, Number(r.case_size) || 0)
  stock.set(r.code, s)
}

let inboxFiles = 0
try { inboxFiles = fs.readdirSync(INBOX_REQ).filter(f => fs.statSync(path.join(INBOX_REQ, f)).isFile()).length } catch { /* ไม่มีโฟลเดอร์ */ }

const result = { today, weekFrom, weekTo, lastWorkday, isLastWorkday, rateFrom, inboxFiles, depts: [] }
for (const dept of DEPTS) {
  const past = logs.filter(l => l.department === dept && l.dispense_date < weekFrom)
  const now = logs.filter(l => l.department === dept && l.dispense_date >= weekFrom && l.dispense_date <= today)
  const pend = reqs.filter(r => sheetDept(r.department) === dept && r.created_at.slice(0, 10) <= today)
  const covered = new Set([...now.map(l => l.drug_code), ...pend.flatMap(r => r.requisition_items.map(i => i.drug_code))])

  const byCode = new Map()
  for (const l of past) {
    const c = byCode.get(l.drug_code) || { code: l.drug_code, name: l.drug_name, unit: l.drug_unit, weeks: new Map() }
    const w = weekOf(l.dispense_date)
    c.weeks.set(w, (c.weeks.get(w) || 0) + (Number(l.qty_out) || 0))
    byCode.set(l.drug_code, c)
  }
  const core = [...byCode.values()].filter(c => c.weeks.size >= CORE_MIN_WEEKS).map(c => {
    const typical = median([...c.weeks.values()])
    const s = stock.get(c.code) || { avail: 0, caseSize: 0 }
    const total = [...c.weeks.values()].reduce((a, b) => a + b, 0)
    const perWeek = Math.round(total / RATE_WEEKS * 10) / 10
    // user สั่ง 22/12/2569: จ่ายตามเรทที่เบิก (เฉลี่ยต่อสัปดาห์) ไม่ปัดเต็มลัง — ยกเว้นเศษเกินครึ่งลัง ปัดขึ้นเต็มลังได้
    // (เช่น D-5-S 1000ml เรท 6 ขวด → 1 ลัง 10 ขวด) · ตัวที่ไม่ค่อยเบิกไม่เข้าเกณฑ์ตัวหลักอยู่แล้ว
    const rate = Math.ceil(perWeek)
    const cs = s.caseSize
    const draft = cs > 1 && rate % cs >= cs / 2 ? Math.ceil(rate / cs) * cs : rate
    return { code: c.code, name: c.name, unit: c.unit, weeksWith: c.weeks.size, perWeek,
      typical, draft, caseSize: s.caseSize, avail: s.avail, enough: s.avail >= draft, covered: covered.has(c.code) }
  }).sort((a, b) => b.weeksWith - a.weeksWith || b.perWeek - a.perWeek)

  result.depts.push({
    dept,
    requisitioned: now.length > 0 || pend.length > 0,
    days: [...new Set(now.map(l => l.dispense_date))].sort(),
    lines: now.length,
    pending: pend.map(r => ({ req: r.req_number, type: r.req_type, status: r.status, items: r.requisition_items.length })),
    core,
    missing: core.filter(c => !c.covered),
  })
}

const noReq = result.depts.filter(d => !d.requisitioned)
const qtyText = (c) => `${c.draft} x ${c.unit}${c.enough ? '' : ` (คลังจ่ายได้ ${c.avail} ไม่พอ)`}`
result.draftLine = noReq.length ? [
  `แจ้ง ${noReq.map(d => d.dept).join(' / ')} ครับ สัปดาห์นี้ (${beShort(weekFrom)}–${beShort(weekTo)}) คลังยังไม่ได้รับใบเบิกน้ำเกลือ`,
  'คลังจัดเตรียมไว้ให้ตามยอดเบิกปกติต่อสัปดาห์ รบกวนมาเซ็นรับที่คลังภายในวันนี้ 9.00-15.00 น. ครับ',
  ...noReq.flatMap(d => [`【${d.dept}】`, ...d.core.map((c, i) => `${i + 1}. ${c.name} ${qtyText(c)}`)]),
  'ถ้าไม่ต้องการ หรือจำนวนต่างจากนี้ แจ้งคลังได้เลยครับ',
].join('\n') : ''

if (A.has('--json')) {
  console.log(JSON.stringify(result))
} else {
  log(`น้ำเกลือ IPD/ER สัปดาห์ ${be(weekFrom)}–${be(weekTo)} · วันนี้ ${be(today)} · วันทำการสุดท้าย ${lastWorkday ? be(lastWorkday) : '-'}${isLastWorkday ? ' (วันนี้)' : ''}`)
  log(`เรทจาก ${RATE_WEEKS} สัปดาห์ก่อน (ตั้งแต่ ${be(rateFrom)}) · ตัวหลัก = เบิก ≥ ${CORE_MIN_WEEKS} สัปดาห์ · ร่าง = เฉลี่ยต่อสัปดาห์ ปัดเป็นจำนวนเต็ม (เศษ ≥ ครึ่งลัง ปัดเต็มลัง)`)
  if (inboxFiles) log(`⚠ โฟลเดอร์พัก ใบเบิกยา\\ มี ${inboxFiles} ไฟล์ยังไม่ลง — ดูก่อนว่าเป็นใบ IPD/ER ไหม (สคริปต์นับไม่ได้)`)
  for (const d of result.depts) {
    log('')
    const src = [d.days.length ? `ลงชีทแล้ว ${d.days.map(beShort).join(' ')} (${d.lines} แถว)` : '',
      d.pending.length ? `ใบออนไลน์รอลง ${d.pending.map(p => p.req).join(' ')}` : ''].filter(Boolean).join(' · ')
    log(`■ ${d.dept}: ${d.requisitioned ? `เบิกแล้ว — ${src}` : 'สัปดาห์นี้ยังไม่มีใบเบิกน้ำเกลือ'}`)
    for (const c of d.core) {
      log(`  ${c.covered ? '✓' : '·'} ${c.code} ${c.name} · ${c.perWeek}/สัปดาห์ (เบิก ${c.weeksWith}/${RATE_WEEKS} สัปดาห์)`
        + (c.covered ? '' : ` · ร่าง ${qtyText(c)}`))
    }
    if (d.requisitioned && d.missing.length) log(`  (เบิกแล้วแต่ตัวหลักยังไม่มา ${d.missing.length} ตัว — ไม่ทำใบแทน แจ้ง user ตัดสิน)`)
  }
  if (result.draftLine) {
    // user สั่ง 22/12/2569: ร่างนี้นับแค่ข้อมูลในแอป — ใบที่หน่วยงานส่งทางไลน์ หรือคลังจัดไว้แล้วแต่ยังไม่นำเข้า ไม่อยู่ในนี้
    log(`\n── ⛔ ก่อนทำใบแทน เช็ค 2 อย่าง (${noReq.map(d => d.dept).join(' / ')}) — เจอใบ = ไม่ต้องทำใบแทน ──`)
    log('1. ไลน์กลุ่มเบิกยา/น้ำเกลือ/ถุง: python -B .claude/skills/procurement-line-read/scripts/read_line.py --group เบิก — ส่งรูปใบเบิก/นัดมารับ/บอกไม่เอาสัปดาห์นี้')
    log('2. ใบเบิกที่จัดเบิกไว้แล้ว: ใบกระดาษ/PDF ใบเบิกที่จัดรอจ่าย · แถวชีทเบิกที่ลงแล้วแต่ยังไม่ import:dispense')
    log('\n── ร่างใบเบิกแทน (แอป → สร้างใบเบิกแทนหน่วยงาน · ใบเบิกน้ำเกลือ) ──')
    for (const d of noReq) for (const c of d.core) log(`${d.dept} | ${c.code} | ${c.name} | ${qtyText(c)}`)
    log('\n── ร่างไลน์กลุ่มเบิกยา/น้ำเกลือ/ถุง (user ส่งเองจากไลน์ตัวเอง — บอทเสียโควตา 24 ข้อความ/ครั้ง) ──')
    log(result.draftLine)
  }
}
