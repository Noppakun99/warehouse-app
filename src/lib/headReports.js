// headReports.js — หน้า "รายงานส่งหัวหน้า" (ReportsHubApp · page key head-reports) — pure module ไม่ import supabase
// golden test: npm run test:headreports · ข้อมูลเข้า = แถวที่ db.js โหลดมาแล้ว
//
// 4 การ์ด (user สั่ง 23/12/2569 — ดึงจากแอป → ดาวน์โหลดไฟล์ + คัดลอกข้อความไลน์ · user ส่งไลน์เอง):
//   1 ยอดคงคลังรายเดือน  = งวดล่าสุดของ stock_ledger → buildLedgerReport (ตัวเดียวกับแบบรายงานผลการตรวจสอบพัสดุ)
//   2 ยาใกล้หมดอายุ      = fetchDashboardAlerts().expiring · เงื่อนไขเดียวกับโมดอลหมดอายุบน Dashboard (Rule #6)
//   3 สรุปเบิก            = dispense_logs ช่วงวันที่ + หน่วยงาน · กฎแถวเดียวกับแฟ้มจ่าย 5 แฟ้ม (CONTEXT §แฟ้มจ่าย)
//   4 แจ้งซื้อรอของ       = purchase_request → summarizePurchaseStatus (ตัวเดียวกับแท็บ "แจ้งซื้อแล้ว (รอ N)")
//   6 เดือนสำรองคลังยา    = stock_ledger ทุกงวด → summarizeStockMonths (SR-MMS-0201 มูลค่าคงคลัง ÷ มูลค่าเบิก · เป้า ≤ 1.5 หัวหน้าแจ้ง 24/12/2569)
//   5 สรุปการรับยา        = receive_logs ปีงบ/ปี/เดือน แยก ซื้อ · สนับสนุน · บริจาค · อื่นๆ + รายเดือน (user สั่ง 23/12/2569)
//   7 เสนอแจ้งซื้อรอบใหม่  = runReorderAnalysis (ตัวเดียวกับหน้าวิเคราะห์สั่งซื้อ) − ใบแจ้งที่ยังรอของ → summarizePurchaseProposal (user สั่ง 24/12/2569)
// ข้อความไลน์: ไม่มี "เรียน…/ขอบคุณ…" · จำนวนผ่าน qtyWithUnit · ไม่ใส่ " ครอบค่า (memory line-message-polite)
import { reportHeader, NON_DRUG_TYPE, EXCLUDED_ITEM_TYPES, EXCLUDED_DRUG_TYPE } from './ledgerReport.js'
import { NON_DISTRIBUTION_DEPTS, deptGroupOf } from './dmsicReport.js'
import { summarizePurchaseStatus, requestState, todayIso, PR_STATUS } from './purchaseReportSheet.js'
import { normalizePo, inspectState } from './purchaseOrder.js'
import { qtyWithUnit } from './drugProfile.js'
import { STATUS, NEAR_EXPIRY_DAYS } from './reorder.js'
import { codeKey } from './reorderInputs.js'

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = (v) => Math.round(num(v) * 100) / 100

export const fmtBaht = (n) => num(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmtInt = (n) => num(n).toLocaleString('en-US')

// 'YYYY-MM-DD' → 'DD/MM/YYYY' พ.ศ.
export function isoToBE(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : '-'
}
const dateToBE = (d) => (d instanceof Date && !Number.isNaN(d.getTime())
  ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear() + 543}` : '-')

// ── การ์ด 1 ยอดคงคลังรายเดือน ──────────────────────────────────────────────
// report = buildLedgerReport(rows) · totals[3] = มูลค่าคงเหลือปลายงวด (4)
export function ledgerSummary(period, report, status = '') {
  const h = reportHeader(period)
  const drugValue = round2(report?.drug?.totals?.[3])
  const nonValue = round2(report?.non?.totals?.[3])
  return {
    period, status, monthFull: h.monthFull, yearBE: h.yearBE,
    drugValue, drugCodes: report?.drug?.codeCount || 0,
    nonValue, nonCodes: report?.non?.codeCount || 0,
    totalValue: round2(drugValue + nonValue),
  }
}

export function ledgerLineText(s) {
  if (!s) return ''
  return [
    `ส่งแบบรายงานผลการตรวจสอบพัสดุ (ยอดคงคลัง) เดือน ${s.monthFull} ${s.yearBE}${s.status === 'closed' ? '' : ' (งวดยังไม่ปิด)'}`,
    `มูลค่าคงเหลือ ยา ${fmtBaht(s.drugValue)} บาท (${fmtInt(s.drugCodes)} รายการ)`,
    `มูลค่าคงเหลือ เวชภัณฑ์มิใช่ยา ${fmtBaht(s.nonValue)} บาท (${fmtInt(s.nonCodes)} รายการ)`,
    `รวม ${fmtBaht(s.totalValue)} บาท`,
  ].join('\n')
}

// ── การ์ด 2 ยาใกล้หมดอายุ ─────────────────────────────────────────────────
// fetchDashboardAlerts ครอบ 16 เดือน → 365 วันอยู่ในขอบเขตเสมอ
export const EXPIRY_WINDOWS = [90, 180, 365]
const lotKey = (r) => clean(r.code) && clean(r.code) !== '-' ? clean(r.code) : clean(r.name)

// เงื่อนไขเดียวกับ ExpiryAlertSection: ภายใน N วัน = daysLeft >= 0 && <= N · หมดอายุแล้ว = daysLeft < 0
export function expirySummary(expiring = [], withinDays = 90) {
  const byDays = (a, b) => a.daysLeft - b.daysLeft || clean(a.name).localeCompare(clean(b.name))
  const within = expiring.filter(r => r.daysLeft >= 0 && r.daysLeft <= withinDays).sort(byDays)
  const expired = expiring.filter(r => r.daysLeft < 0).sort(byDays)
  const codes = (a) => new Set(a.map(lotKey)).size
  return { withinDays, within, expired, withinLots: within.length, withinCodes: codes(within), expiredLots: expired.length, expiredCodes: codes(expired) }
}

const expiryLine = (r, i) => {
  const left = r.daysLeft < 0 ? `หมดอายุแล้ว ${Math.abs(r.daysLeft)} วัน` : r.daysLeft === 0 ? 'หมดอายุวันนี้' : `อีก ${r.daysLeft} วัน`
  const lot = clean(r.lot) && clean(r.lot) !== '-' ? ` lot ${clean(r.lot)}` : ''
  return `${i + 1}) ${clean(r.name)}${lot} exp ${dateToBE(r.expDate)} (${left}) จำนวน ${qtyWithUnit(num(r.qty), r.unit)}`
}

export function expiryLineText(s, today = new Date()) {
  if (!s) return ''
  const out = [
    `ยาใกล้หมดอายุภายใน ${s.withinDays} วัน (ข้อมูล ${dateToBE(today)})`,
    `ยังไม่หมดอายุ ${fmtInt(s.withinLots)} lot (${fmtInt(s.withinCodes)} รายการ) · หมดอายุแล้วยังอยู่ในคลัง ${fmtInt(s.expiredLots)} lot`,
  ]
  if (s.within.length) out.push('', ...s.within.map(expiryLine))
  if (s.expired.length) out.push('', 'หมดอายุแล้ว (รอเปลี่ยนคืน/ทำลาย)', ...s.expired.map(expiryLine))
  return out.join('\n')
}

// ── การ์ด 3 สรุปเบิก ──────────────────────────────────────────────────────
// ปีงบ พ.ศ. Y = 1 ต.ค. (Y-1) – 30 ก.ย. Y (ตรง fiscalRange ใน searchIntents.js)
export const fiscalYearBE = (d = new Date()) => d.getFullYear() + 543 + (d.getMonth() >= 9 ? 1 : 0)
export const fiscalRange = (fyBE) => ({ from: `${fyBE - 544}-10-01`, to: `${fyBE - 543}-09-30` })

export function rangePresets(today = new Date()) {
  const fy = fiscalYearBE(today)
  const first = new Date(today.getFullYear(), today.getMonth() - 1, 1)
  const last = new Date(today.getFullYear(), today.getMonth(), 0)
  const TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
  return [
    { key: 'fy', label: `ปีงบ ${fy}`, ...fiscalRange(fy) },
    { key: 'fyPrev', label: `ปีงบ ${fy - 1}`, ...fiscalRange(fy - 1) },
    { key: 'prevMonth', label: `${TH[first.getMonth()]}${String(first.getFullYear() + 543).slice(-2)}`, from: todayIso(first), to: todayIso(last) },
  ]
}

// กลุ่มหน่วยเบิก 5/6 (DIS_DEPT_GROUP) = รพ.สต. · ศูนย์บริการสาธารณสุข · เทศบาล — ไม่ hardcode รายชื่อซ้ำ
export const COMMUNITY_GROUPS = new Set(['5', '6'])
export const isCommunityDept = (dept) => COMMUNITY_GROUPS.has(deptGroupOf(dept))
export const DEPT_MODES = { ALL: 'all', COMMUNITY: 'community', CUSTOM: 'custom' }
export const DISPENSE_RULE_NOTE = 'ไม่นับ คืนยา · เบิกยาหมดอายุจากคลัง · เบิกเพื่อแลกเปลี่ยนคืนยา · เบิกเพิ่มจากความผิดพลาด · บันทึกเท่านั้น'

// การจ่ายให้หน่วยงานจริง — กฎเดียวกับแฟ้มจ่าย DMSIC (buildDistributionReport) แต่รวมเวชภัณฑ์มิใช่ยาด้วย
export const isRealDispense = (r) => num(r.qty_out) > 0
  && !NON_DISTRIBUTION_DEPTS.has(clean(r.department)) && clean(r.item_type) !== 'บันทึกเท่านั้น'

// drug_unit เก่าบางแถวเก็บราคา (ตัวเลข) แทนหน่วย — ตรง getUnit/getPrice ใน DispenseLogApp
const isNumericText = (v) => v != null && clean(v) !== '' && Number.isFinite(Number(clean(v)))
export const dispenseUnit = (r) => (isNumericText(r.drug_unit) || clean(r.drug_unit) === '-' ? '' : clean(r.drug_unit))
export function dispensePrice(r) {
  if (r.price_per_unit != null && clean(r.price_per_unit) !== '' && Number.isFinite(Number(r.price_per_unit))) return Number(r.price_per_unit)
  if (isNumericText(r.drug_unit)) return Number(clean(r.drug_unit))
  return null
}

// drugQuery = คำค้นยา (ไม่บังคับ) ตรงชื่อหรือรหัสบางส่วน ไม่สนตัวพิมพ์
export function filterDispense(rows = [], { deptMode = DEPT_MODES.ALL, depts = [], drugCodes = [], drugQuery = '' } = {}) {
  const deptSet = new Set(depts.map(clean))
  const codeSet = new Set(drugCodes.map(clean))
  const q = clean(drugQuery).toLowerCase()
  return rows.filter(r => {
    if (!isRealDispense(r)) return false
    const dept = clean(r.department)
    if (deptMode === DEPT_MODES.COMMUNITY && !isCommunityDept(dept)) return false
    if (deptMode === DEPT_MODES.CUSTOM && !deptSet.has(dept)) return false
    if (codeSet.size && !codeSet.has(clean(r.drug_code))) return false
    if (q && !`${clean(r.drug_name)} ${clean(r.drug_code)}`.toLowerCase().includes(q)) return false
    return true
  })
}

// รหัสเดียวกันคนละหน่วย (เปลี่ยนขนาดบรรจุ 500เม็ด → 1000เม็ด) = คนละบรรทัด ไม่บวกจำนวนข้ามหน่วย
const drugKey = (r) => `${clean(r.drug_code) && clean(r.drug_code) !== '-' ? clean(r.drug_code) : clean(r.drug_name)}\u0000${dispenseUnit(r)}`

export function summarizeDispense(rows = []) {
  const drugs = new Map()
  const depts = new Map()
  let value = 0, noPriceRows = 0, from = '', to = ''
  for (const r of rows) {
    const qty = num(r.qty_out)
    const price = dispensePrice(r)
    const v = price == null ? 0 : qty * price
    if (price == null) noPriceRows++
    value += v
    const d = String(r.dispense_date || '').slice(0, 10)
    if (d) { if (!from || d < from) from = d; if (!to || d > to) to = d }
    const k = drugKey(r)
    const dept = clean(r.department) || '-'
    let g = drugs.get(k)
    if (!g) {
      g = { code: clean(r.drug_code), name: clean(r.drug_name), drugType: clean(r.drug_type), unit: dispenseUnit(r), qty: 0, value: 0, noPriceRows: 0, depts: new Set() }
      drugs.set(k, g)
    }
    g.qty += qty; g.value += v; if (price == null) g.noPriceRows++
    g.depts.add(dept)
    let dg = depts.get(dept)
    if (!dg) { dg = { dept, value: 0, rows: 0, items: new Map() }; depts.set(dept, dg) }
    dg.value += v; dg.rows++
    let it = dg.items.get(k)
    if (!it) { it = { code: g.code, name: g.name, unit: g.unit, qty: 0, value: 0 }; dg.items.set(k, it) }
    it.qty += qty; it.value += v
  }
  const byValue = (a, b) => b.value - a.value || a.name.localeCompare(b.name)
  const drugList = [...drugs.values()]
    .map(({ depts: ds, ...g }) => ({ ...g, qty: round2(g.qty), value: round2(g.value), deptCount: ds.size }))
    .sort(byValue)
  const deptList = [...depts.values()]
    .map(dg => ({ dept: dg.dept, value: round2(dg.value), rows: dg.rows, items: [...dg.items.values()].map(it => ({ ...it, qty: round2(it.qty), value: round2(it.value) })).sort(byValue) }))
    .sort((a, b) => b.value - a.value || a.dept.localeCompare(b.dept))
  const codes = new Set(drugList.map(g => g.code || g.name)).size
  return { drugs: drugList, depts: deptList, totals: { value: round2(value), rows: rows.length, codes, lines: drugList.length, depts: deptList.length, noPriceRows, from, to } }
}

// ข้อความขอบเขต เช่น "รพ.สต./ศูนย์บริการสาธารณสุข ปีงบ 2570 (01/10/2569 – 30/09/2570)"
export function dispenseScopeText({ deptMode, depts = [], rangeLabel = '', from, to }) {
  const who = deptMode === DEPT_MODES.COMMUNITY ? 'รพ.สต./ศูนย์บริการสาธารณสุข/เทศบาล'
    : deptMode === DEPT_MODES.CUSTOM ? (depts.length <= 3 ? depts.join(', ') : `${depts.length} หน่วยงาน`)
      : 'ทุกหน่วยงาน'
  return `${who} ${rangeLabel ? `${rangeLabel} ` : ''}(${isoToBE(from)} – ${isoToBE(to)})`
}

export function dispenseLineText(sum, scope, { top = 10 } = {}) {
  if (!sum) return ''
  const t = sum.totals
  const out = [
    `สรุปการเบิก ${scope}`,
    `มูลค่ารวม ${fmtBaht(t.value)} บาท · ${fmtInt(t.codes)} รายการ · ${fmtInt(t.depts)} หน่วยงาน${t.noPriceRows ? ` · ไม่มีราคา ${fmtInt(t.noPriceRows)} แถว (ไม่รวมในมูลค่า)` : ''}`,
  ]
  if (t.to) out.push(`ข้อมูลเบิกถึง ${isoToBE(t.to)}`)
  if (sum.drugs.length) {
    out.push('', `มูลค่าสูงสุด ${Math.min(top, sum.drugs.length)} อันดับ`)
    sum.drugs.slice(0, top).forEach((g, i) => out.push(`${i + 1}) ${g.name} จำนวน ${qtyWithUnit(g.qty, g.unit)} มูลค่า ${fmtBaht(g.value)} บาท`))
  }
  if (sum.depts.length > 1) {
    out.push('', 'แยกหน่วยงาน')
    sum.depts.forEach(d => out.push(`- ${d.dept} ${fmtBaht(d.value)} บาท (${fmtInt(d.items.length)} รายการ)`))
  }
  return out.join('\n')
}

// Excel 3 ชีท (สรุปบน ตารางล่าง — memory report-format-for-head) → exportSheetsToExcel
export function dispenseExcelSheets(sum, scope, rows = []) {
  const t = sum.totals
  const summary = [
    [`สรุปการเบิก ${scope}`],
    [],
    ['มูลค่ารวม (บาท)', t.value],
    ['จำนวนรายการ', t.codes],
    ['จำนวนหน่วยงาน', t.depts],
    ['จำนวนแถวเบิก', t.rows],
    ...(t.noPriceRows ? [['แถวไม่มีราคา (ไม่รวมในมูลค่า)', t.noPriceRows]] : []),
    ['เงื่อนไข', DISPENSE_RULE_NOTE],
    [],
    ['ลำดับ', 'รหัส', 'รายการ', 'ชนิด', 'หน่วย', 'จำนวนเบิก', 'มูลค่า (บาท)', 'จำนวนหน่วยงาน'],
    ...sum.drugs.map((g, i) => [i + 1, g.code, g.name, g.drugType, g.unit, g.qty, g.value, g.deptCount]),
  ]
  const byDept = [['หน่วยงาน', 'รหัส', 'รายการ', 'หน่วย', 'จำนวนเบิก', 'มูลค่า (บาท)']]
  for (const d of sum.depts) {
    for (const it of d.items) byDept.push([d.dept, it.code, it.name, it.unit, it.qty, it.value])
    byDept.push([`รวม ${d.dept}`, '', '', '', '', d.value])
  }
  // แบบไฟล์ที่เคยส่ง (Desktop\รพ.สต_เบิกยา\สรุปยอดรวม_รพสต_*.xlsx) — เรียงวันที่เก่า→ใหม่
  const detail = [['วันที่เบิก', 'รหัส', 'ชนิด', 'รายการยา', 'หน่วย', 'ราคา/หน่วย', 'Lot', 'Exp', 'จำนวน', 'มูลค่าการเบิก (บาท)', 'หน่วยงานที่เบิก']]
  const sorted = [...rows].sort((a, b) => String(a.dispense_date || '').localeCompare(String(b.dispense_date || '')) || clean(a.department).localeCompare(clean(b.department)))
  for (const r of sorted) {
    const price = dispensePrice(r)
    detail.push([isoToBE(r.dispense_date), clean(r.drug_code), clean(r.drug_type), clean(r.drug_name), dispenseUnit(r),
      price ?? '', clean(r.lot), clean(r.exp), num(r.qty_out), price == null ? '' : round2(price * num(r.qty_out)), clean(r.department)])
  }
  return [
    { name: 'สรุปรายยา', rows: summary, cols: [8, 12, 40, 12, 14, 12, 14, 12] },
    { name: 'แยกหน่วยงาน', rows: byDept, cols: [36, 12, 40, 14, 12, 14] },
    { name: 'รายการเบิก', rows: detail, cols: [12, 10, 12, 40, 12, 10, 14, 12, 10, 14, 36] },
  ]
}

// ── การ์ด 4 แจ้งซื้อแล้ว รอของ ───────────────────────────────────────────
export const LONG_WAIT_DAYS = 30
export function purchaseWaiting({ requests = [], purchaseDates = {} } = {}, today = todayIso()) {
  const { waiting } = summarizePurchaseStatus(requests, purchaseDates, today)
  return { waiting, longWait: waiting.filter(r => r.waitDays > LONG_WAIT_DAYS).length }
}

export function purchaseLineText(s, today = todayIso()) {
  if (!s) return ''
  const out = [
    `ยาที่แจ้งซื้อแล้ว ยังไม่มาส่ง ${fmtInt(s.waiting.length)} รายการ (ข้อมูล ${isoToBE(today)})`,
  ]
  if (s.longWait) out.push(`รอเกิน ${LONG_WAIT_DAYS} วัน ${fmtInt(s.longWait)} รายการ`)
  if (s.waiting.length) {
    out.push('')
    s.waiting.forEach((r, i) => out.push(`${i + 1}) ${clean(r.name)} — แจ้ง ${isoToBE(r.notified_on)} รอ ${fmtInt(r.waitDays)} วัน${clean(r.reason) ? ` · ${clean(r.reason)}` : ''}`))
  }
  return out.join('\n')
}

export function purchaseExcelSheets(s, today = todayIso()) {
  const rows = [
    [`ยาที่แจ้งซื้อแล้ว ยังไม่มาส่ง (ข้อมูล ${isoToBE(today)})`],
    [],
    ['รอของทั้งหมด', s.waiting.length, 'รายการ'],
    [`รอเกิน ${LONG_WAIT_DAYS} วัน`, s.longWait, 'รายการ'],
    [],
    ['ลำดับ', 'รหัส', 'รายการ', 'หน่วย', 'วันที่แจ้ง', 'รอ (วัน)', 'จำนวนที่แจ้ง', 'เหตุผล', 'หมายเหตุ'],
    ...s.waiting.map((r, i) => [i + 1, clean(r.code), clean(r.name), clean(r.unit), isoToBE(r.notified_on), r.waitDays,
      r.qty_requested ?? '', clean(r.reason), clean(r.note)]),
  ]
  return [{ name: 'แจ้งซื้อรอของ', rows, cols: [8, 12, 40, 14, 12, 10, 12, 30, 40] }]
}

// ── การ์ด 5 สรุปการรับยา ──────────────────────────────────────────────────
// purchase_type ในชีทรับยา: การซื้อ · การสนับสนุน · การบริจาค · การยืม · การคืน · แลกเปลี่ยนยา(หมดอายุ/คืนบริษัท)
// user เลือก 23/12/2569: แยก 3 ประเภทหลัก ที่เหลือรวม "อื่นๆ" · ชนิดที่ไม่รู้จัก (ว่าง/สะกดใหม่) ตกไปอื่นๆ ไม่หาย
export const RECEIVE_GROUPS = [
  { key: 'buy', label: 'ซื้อ' },
  { key: 'support', label: 'สนับสนุน' },
  { key: 'donate', label: 'บริจาค' },
  { key: 'other', label: 'อื่นๆ', note: 'ยืม · คืน · แลกเปลี่ยน' },
]
export function receiveGroupOf(type) {
  const t = clean(type)
  if (t === 'การซื้อ') return 'buy'
  if (t.includes('สนับสนุน')) return 'support'
  if (t.includes('บริจาค')) return 'donate'
  return 'other'
}
// total_price_vat ของบริจาค/ยืม = 0 (ไม่ได้จ่ายเงิน) → ใช้ จำนวน × ราคา/หน่วย ทุกประเภท (ตรงการ์ดสรุปเบิก)
export const RECEIVE_RULE_NOTE = 'มูลค่า = จำนวนรับ × ราคา/หน่วย (ของสนับสนุน/บริจาคใช้ราคาที่ลงไว้) · ไม่นับร่างสแกนบิล AI'
export const isReceiveDraft = (r) => clean(r.receive_status) === 'สแกนบิล AI'

const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
export const TH_MONTH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
const ymLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return `${TH_MON[m - 1]} ${String(y + 543).slice(-2)}` }

// period = { kind: 'fy' | 'year' | 'month', fy, yearBE, month (1–12) } → { from, to, label }
export function receivePeriod({ kind, fy, yearBE, month } = {}) {
  if (kind === 'fy') return { ...fiscalRange(fy), label: `ปีงบ ${fy}` }
  const y = num(yearBE) - 543
  if (kind === 'year') return { from: `${y}-01-01`, to: `${y}-12-31`, label: `ปี ${yearBE}` }
  const m = Math.min(12, Math.max(1, num(month) || 1))
  const mm = String(m).padStart(2, '0')
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`, label: `${TH_MONTH_FULL[m - 1]} ${yearBE}` }
}

// 'YYYY-MM' ตั้งแต่เดือนของ from ถึงเดือนของ to (ปีงบปัจจุบัน → ตัดที่เดือนนี้ ไม่โชว์เดือนอนาคต)
function monthsBetween(from, to) {
  const out = []
  let [y, m] = String(from).slice(0, 7).split('-').map(Number)
  const end = String(to).slice(0, 7)
  for (let i = 0; i < 240 && y; i++) {
    const ym = `${y}-${String(m).padStart(2, '0')}`
    if (ym > end) break
    out.push(ym)
    if (++m > 12) { m = 1; y++ }
  }
  return out
}

const receiveDrugKey = (r) => `${clean(r.drug_code) && clean(r.drug_code) !== '-' ? clean(r.drug_code) : clean(r.drug_name)}\u0000${dispenseUnit(r)}`
// บิล = composite key (Rule #19) — เลขบิลซ้ำข้ามบริษัทได้
const receiveBillKey = (r) => `${clean(r.bill_number)}|${clean(r.supplier_current)}|${String(r.receive_date || '').slice(0, 10)}`

export function summarizeReceive(rows = [], { from = '', to = '', today = todayIso() } = {}) {
  const groups = new Map(RECEIVE_GROUPS.map(g => [g.key, { ...g, value: 0, rows: 0, noPriceRows: 0, codes: new Set(), bills: new Set(), types: new Map() }]))
  const lastMonth = to && to < today ? to : today
  const months = new Map((from ? monthsBetween(from, lastMonth) : []).map(ym => [ym, { ym, label: ymLabel(ym), byGroup: Object.fromEntries(RECEIVE_GROUPS.map(g => [g.key, 0])), total: 0 }]))
  const drugs = new Map()
  const codes = new Set(), bills = new Set()
  let value = 0, count = 0, noPriceRows = 0, dataFrom = '', dataTo = ''
  for (const r of rows) {
    if (isReceiveDraft(r)) continue
    const qty = num(r.qty_received)
    const price = num(r.price_per_unit)
    const v = qty * price
    const g = groups.get(receiveGroupOf(r.purchase_type))
    const code = clean(r.drug_code) && clean(r.drug_code) !== '-' ? clean(r.drug_code) : clean(r.drug_name)
    const d = String(r.receive_date || '').slice(0, 10)
    count++; value += v
    if (!(price > 0)) { noPriceRows++; g.noPriceRows++ }
    g.value += v; g.rows++; g.codes.add(code); g.bills.add(receiveBillKey(r))
    const t = clean(r.purchase_type) || '(ว่าง)'
    g.types.set(t, (g.types.get(t) || 0) + 1)
    codes.add(code); bills.add(receiveBillKey(r))
    if (d) {
      if (!dataFrom || d < dataFrom) dataFrom = d
      if (!dataTo || d > dataTo) dataTo = d
      const ym = d.slice(0, 7)
      if (!months.has(ym)) months.set(ym, { ym, label: ymLabel(ym), byGroup: Object.fromEntries(RECEIVE_GROUPS.map(x => [x.key, 0])), total: 0 })
      const mo = months.get(ym)
      mo.byGroup[g.key] += v; mo.total += v
    }
    const k = `${g.key}\u0000${receiveDrugKey(r)}`
    let it = drugs.get(k)
    if (!it) { it = { group: g.key, groupLabel: g.label, code: clean(r.drug_code), name: clean(r.drug_name), drugType: clean(r.drug_type), unit: dispenseUnit(r), qty: 0, value: 0 }; drugs.set(k, it) }
    it.qty += qty; it.value += v
  }
  const order = Object.fromEntries(RECEIVE_GROUPS.map((g, i) => [g.key, i]))
  return {
    groups: [...groups.values()].map(g => ({
      key: g.key, label: g.label, note: g.note || '', value: round2(g.value), rows: g.rows, noPriceRows: g.noPriceRows,
      codes: g.codes.size, bills: g.bills.size, types: [...g.types.entries()].sort((a, b) => b[1] - a[1]).map(([type, n]) => ({ type, n })),
    })),
    months: [...months.values()].sort((a, b) => a.ym.localeCompare(b.ym))
      .map(mo => ({ ...mo, byGroup: Object.fromEntries(Object.entries(mo.byGroup).map(([k, v]) => [k, round2(v)])), total: round2(mo.total) })),
    drugs: [...drugs.values()].map(it => ({ ...it, qty: round2(it.qty), value: round2(it.value) }))
      .sort((a, b) => order[a.group] - order[b.group] || b.value - a.value || a.name.localeCompare(b.name)),
    totals: { value: round2(value), rows: count, codes: codes.size, bills: bills.size, noPriceRows, from: dataFrom, to: dataTo },
  }
}

const groupTitle = (g) => (g.note ? `${g.label} (${g.note})` : g.label)

export function receiveLineText(sum, period) {
  if (!sum || !period) return ''
  const t = sum.totals
  const out = [
    `สรุปการรับยา ${period.label} (${isoToBE(period.from)} – ${isoToBE(period.to)})`,
    `รวม ${fmtBaht(t.value)} บาท · ${fmtInt(t.codes)} รายการ · ${fmtInt(t.bills)} บิล`,
    ...sum.groups.map(g => `- ${groupTitle(g)} ${fmtBaht(g.value)} บาท (${fmtInt(g.codes)} รายการ · ${fmtInt(g.bills)} บิล)`),
  ]
  if (t.to) out.push(`ข้อมูลรับถึง ${isoToBE(t.to)}`)
  if (sum.months.length > 1) {
    out.push('', 'แยกรายเดือน (บาท)')
    for (const mo of sum.months) {
      const parts = sum.groups.filter(g => mo.byGroup[g.key]).map(g => `${g.label} ${fmtBaht(mo.byGroup[g.key])}`)
      out.push(`- ${mo.label} ${parts.length ? `${parts.join(' · ')} · รวม ${fmtBaht(mo.total)}` : 'ไม่มีรับ'}`)
    }
  }
  return out.join('\n')
}

// Excel 3 ชีท: สรุป (ประเภท + รายเดือน) · รายยา · รายการรับ
export function receiveExcelSheets(sum, period, rows = []) {
  const t = sum.totals
  const summary = [
    [`สรุปการรับยา ${period.label} (${isoToBE(period.from)} – ${isoToBE(period.to)})`],
    [RECEIVE_RULE_NOTE],
    [],
    ['ประเภท', 'มูลค่า (บาท)', 'จำนวนรายการ', 'จำนวนบิล', 'จำนวนแถว', 'แถวไม่มีราคา', 'ชนิดรายการในชีทรับยา'],
    ...sum.groups.map(g => [groupTitle(g), g.value, g.codes, g.bills, g.rows, g.noPriceRows, g.types.map(x => `${x.type} ${x.n}`).join(' · ')]),
    ['รวม', t.value, t.codes, t.bills, t.rows, t.noPriceRows, ''],
    [],
    ['เดือน', ...sum.groups.map(g => `${g.label} (บาท)`), 'รวม (บาท)'],
    ...sum.months.map(mo => [mo.label, ...sum.groups.map(g => mo.byGroup[g.key]), mo.total]),
    ['รวม', ...sum.groups.map(g => g.value), t.value],
  ]
  const byDrug = [['ประเภท', 'รหัส', 'รายการ', 'ชนิด', 'หน่วย', 'จำนวนรับ', 'มูลค่า (บาท)'],
    ...sum.drugs.map(it => [it.groupLabel, it.code, it.name, it.drugType, it.unit, it.qty, it.value])]
  const detail = [['วันที่รับ', 'ประเภท', 'ชนิดรายการ', 'เลขที่บิล', 'บริษัท/ผู้ให้', 'รหัส', 'รายการ', 'หน่วย', 'Lot', 'Exp', 'จำนวน', 'ราคา/หน่วย', 'มูลค่า (บาท)']]
  const label = Object.fromEntries(RECEIVE_GROUPS.map(g => [g.key, g.label]))
  const sorted = rows.filter(r => !isReceiveDraft(r))
    .sort((a, b) => String(a.receive_date || '').localeCompare(String(b.receive_date || '')) || num(a.id) - num(b.id))
  for (const r of sorted) {
    detail.push([isoToBE(r.receive_date), label[receiveGroupOf(r.purchase_type)], clean(r.purchase_type), clean(r.bill_number), clean(r.supplier_current),
      clean(r.drug_code), clean(r.drug_name), dispenseUnit(r), clean(r.lot), clean(r.exp), num(r.qty_received), num(r.price_per_unit),
      round2(num(r.qty_received) * num(r.price_per_unit))])
  }
  return [
    { name: 'สรุปตามประเภท', rows: summary, cols: [28, 16, 14, 12, 12, 14, 40] },
    { name: 'รายยา', rows: byDrug, cols: [12, 12, 40, 14, 14, 12, 14] },
    { name: 'รายการรับ', rows: detail, cols: [12, 10, 18, 18, 30, 10, 40, 12, 14, 12, 10, 12, 14] },
  ]
}

// ── การ์ด 6 จำนวนเดือนสำรองคลังยา (SR-MMS-0201) ─────────────────────────
// หัวหน้าแจ้ง 24/12/2569 "ต้องได้ 1.5 เท่า ตอนนี้ได้ 1.8" = งวด พ.ย.69 ฐานบัญชี (ตัวเลขจริงไม่ลง repo public — memory inventory-turn-kpi)
// a = มูลค่าคงคลังสิ้นงวด (closing_value = Master AB ฐานบัญชี) · b = มูลค่าเบิกในงวด (out_value = Master Z)
// คัดแถวเหมือนแบบรายงานผลการตรวจสอบพัสดุ (buildLedgerReport) + เฉพาะยา · ฐาน "ของจริงบนชั้น" (Master Y) ไม่มีใน stock_ledger
// ปีงบ = เฉลี่ยค่ารายเดือนของงวดที่ปิดแล้ว (เหมือนไฟล์ SR-MMS-0201 เดิม) · งวดยังไม่ปิดแสดงแต่ไม่นับ
export const STOCK_MONTHS_TARGET = 1.5
export const STOCK_MONTHS_NAME = 'จำนวนเดือนสำรองคลังยา (SR-MMS-0201)'
export const STOCK_MONTHS_FORMULA = 'มูลค่าคงคลังสิ้นงวด ÷ มูลค่าเบิกในงวด'
export const STOCK_MONTHS_RULE_NOTE = 'ฐานบัญชี (ทะเบียนคงคลัง) ไม่รวมของรอตรวจรับ/ยังไม่ส่งบัญชี · เฉพาะยา ไม่รวมเวชภัณฑ์มิใช่ยา ยาโครงการ ยาสนับสนุน/บริจาค · ปีงบ = เฉลี่ยงวดที่ปิดแล้ว'
export const STOCK_MONTHS_AVG_PERIODS = 3
export const STOCK_MONTHS_GROUPS = { none: 'ไม่มีการเบิก 3 งวด', received: 'รับเข้างวดนี้แล้วเกิน', slow: 'ของเดิมค้าง ใช้น้อย' }
// วิธีคิดที่แสดงในการ์ด/Excel (user สั่ง 24/12/2569 ให้อธิบายในแอป)
export const STOCK_MONTHS_EXPLAIN = [
  'ความหมาย: ยาที่มีอยู่ในคลังพอจ่ายได้กี่เดือน ถ้ายอดเบิกเท่าเดือนนั้น — ค่ายิ่งสูง = ของค้างคลังมาก เงินจมในคลังมาก',
  'a มูลค่าคงคลังสิ้นงวด = คงเหลือ × ราคาทุน ตามทะเบียนคงคลัง (Master คอลัมน์ AB "มูลค่าคงคลัง" = ยอดบัญชี)',
  'b มูลค่าเบิกในงวด = จำนวนเบิก × ราคาทุน ของงวดเดียวกัน (Master คอลัมน์ Z) · งวดตัดตามวันขึ้นเดือน ไม่ใช่สิ้นเดือนปฏิทิน',
  'นับเฉพาะยา — ไม่รวมเวชภัณฑ์มิใช่ยา ยาโครงการ ยาสนับสนุน/บริจาค และยาสมุนไพร สสจ. (ชุดเดียวกับแบบรายงานผลการตรวจสอบพัสดุ)',
  'ปีงบ = ค่าเฉลี่ยของค่ารายเดือน เฉพาะงวดที่ปิดแล้ว · งวดที่ยังไม่ปิดแสดงไว้ดูแต่ไม่นับ',
  'ยาเกินเป้า = มูลค่าคงคลังมากกว่า 1.5 เท่าของมูลค่าเบิกเฉลี่ย 3 งวดล่าสุด · ส่วนเกิน = คงคลัง − 1.5 × เบิกเฉลี่ย',
  'ต้องลดคงคลัง = a − 1.5 × b · รายการแนะนำเรียงจากส่วนเกินมากสุด ลดตามลำดับจนผลรวมถึงยอดที่ต้องลด',
]
// ฐานบัญชี vs ของจริงบนชั้น — stock_ledger ไม่มีคอลัมน์ B "ส่งบัญชี" จึงคิดส่วนต่างสดไม่ได้ (ตัวเลขจริงของ พ.ย.69 อยู่ใน memory inventory-turn-kpi ไม่ลง repo public)
export const STOCK_MONTHS_SHELF_NOTE = 'ทำไมไม่ตรงกับของจริงบนชั้น: ยอดบัญชีไม่นับของที่อยู่บนชั้นแล้วแต่ยังไม่ส่งบัญชี (Master คอลัมน์ B = "ยังไม่ได้ส่ง" คือบิลที่ยังรอตรวจรับ หรือตรวจรับแล้วแต่ยังไม่ส่งบัญชี) — ค่าที่คิดจากของจริงบนชั้นจึงสูงกว่าค่าในการ์ดนี้ (ยอดบัญชี = ฐานที่หัวหน้าใช้) · ส่วนต่างดูได้จากแถว "ยังไม่ได้ส่ง" ในชีท Master งวดนั้น · ของเหล่านี้จะเข้ายอดบัญชีงวดที่ส่ง ตรวจรับช้า = ค่างวดถัดไปกระโดดขึ้น'
const planAction = (d, target) => {
  if (d.group === 'none') return 'ไม่มีการเบิก 3 งวด: งดซื้อ · หาหน่วยงานที่ใช้/โอนให้ รพ.สต. · ขอคืน/แลกเปลี่ยนบริษัทก่อนหมดอายุ'
  const m = d.noBuyMonths == null ? '' : ` ประมาณ ${d.noBuyMonths.toFixed(1)} เดือน`
  return d.group === 'received'
    ? `เพิ่งรับเข้างวดนี้: งดซื้อรอบถัดไป${m} · รอบหน้าสั่งไม่เกิน ${target} เดือนของยอดเบิก`
    : `ของเดิมค้าง: งดซื้อ${m} จนคงคลังเหลือไม่เกิน ${target} เดือนของยอดเบิก`
}

const isStockMonthsRow = (r) => clean(r.drug_code) && r.drug_type !== NON_DRUG_TYPE
  && r.drug_type !== EXCLUDED_DRUG_TYPE && !EXCLUDED_ITEM_TYPES.has(r.item_type)
const periodFy = (p) => { const [y, m] = String(p).split('-').map(Number); return y + 543 + (m >= 10 ? 1 : 0) }
const periodLabel = (p) => ymLabel(String(p).slice(0, 7))
const prevPeriod = (p) => { let [y, m] = String(p).split('-').map(Number); if (--m < 1) { m = 12; y-- } return `${y}-${String(m).padStart(2, '0')}` }
const ratioOf = (stock, usage) => (usage > 0.004 ? Math.round((stock / usage) * 100) / 100 : null)
export const fmtMonths = (r) => (r == null ? '-' : r.toFixed(2))

// rows = แถว stock_ledger หลายงวด (period,status,drug_code,drug_name,drug_type,item_type,in_value,out_value,closing_value)
// selectedPeriod ว่าง = งวดปิดล่าสุด (ไม่มีงวดปิด → งวดล่าสุด)
export function summarizeStockMonths(rows = [], { target = STOCK_MONTHS_TARGET, selectedPeriod = '' } = {}) {
  const byPeriod = new Map()
  for (const r of rows) {
    if (!isStockMonthsRow(r)) continue
    const p = clean(r.period)
    if (!p) continue
    let e = byPeriod.get(p)
    if (!e) { e = { period: p, status: clean(r.status), stock: 0, usage: 0, drugs: new Map() }; byPeriod.set(p, e) }
    const code = clean(r.drug_code)
    let d = e.drugs.get(code)
    if (!d) { d = { code, name: clean(r.drug_name), stock: 0, usage: 0, received: 0 }; e.drugs.set(code, d) }
    if (!d.name) d.name = clean(r.drug_name)
    d.stock += num(r.closing_value); d.usage += num(r.out_value); d.received += num(r.in_value)
    e.stock += num(r.closing_value); e.usage += num(r.out_value)
  }
  const months = [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period)).map(e => {
    const stock = round2(e.stock), usage = round2(e.usage), ratio = ratioOf(stock, usage)
    return { period: e.period, label: periodLabel(e.period), fy: periodFy(e.period), closed: e.status === 'closed',
      stock, usage, ratio, meets: ratio != null && ratio <= target }
  })

  const fyMap = new Map()
  for (const m of months) {
    if (!m.closed || m.ratio == null) continue
    if (!fyMap.has(m.fy)) fyMap.set(m.fy, [])
    fyMap.get(m.fy).push(m)
  }
  const fiscalYears = [...fyMap.entries()].sort((a, b) => a[0] - b[0]).map(([fy, ms]) => {
    const avg = Math.round((ms.reduce((s, m) => s + m.ratio, 0) / ms.length) * 100) / 100
    return { fy, count: ms.length, labels: ms.map(m => m.label), avg, meets: avg <= target }
  })

  const closedMonths = months.filter(m => m.closed && m.ratio != null)
  const sel = months.find(m => m.period === selectedPeriod)
    || closedMonths[closedMonths.length - 1] || months[months.length - 1] || null
  let current = null
  if (sel) {
    const targetStock = round2(target * sel.usage)
    const avgPeriods = [sel.period]
    while (avgPeriods.length < STOCK_MONTHS_AVG_PERIODS) avgPeriods.push(prevPeriod(avgPeriods[avgPeriods.length - 1]))
    const cur = byPeriod.get(sel.period)
    const drugs = []
    for (const d of cur.drugs.values()) {
      if (d.stock <= 0.004) continue
      const usages = avgPeriods.map(p => round2(byPeriod.get(p)?.drugs.get(d.code)?.usage))
      // เบิกสุทธิติดลบ (คืนยามากกว่าเบิก) = ถือว่าไม่มีเบิก — ไม่ให้ส่วนเกินเกินคงคลังจริง
      const avgUsage = Math.max(0, usages.reduce((s, x) => s + x, 0) / usages.length)
      const excess = round2(d.stock - target * avgUsage)
      if (excess <= 0.004) continue
      const group = avgUsage <= 0.004 ? 'none' : d.received > 0.004 ? 'received' : 'slow'
      drugs.push({ code: d.code, name: d.name, stock: round2(d.stock), usages, avgUsage: round2(avgUsage),
        months: ratioOf(d.stock, avgUsage), received: round2(d.received), excess, group, groupLabel: STOCK_MONTHS_GROUPS[group] })
    }
    drugs.sort((a, b) => b.excess - a.excess || a.code.localeCompare(b.code))
    const reduceBy = round2(Math.max(0, sel.stock - targetStock))
    const plan = []
    let cum = 0
    for (const d of drugs) {
      if (cum >= reduceBy - 0.004) break
      cum += d.excess
      const noBuyMonths = d.avgUsage > 0.004 ? Math.round((d.excess / d.avgUsage) * 10) / 10 : null
      const it = { ...d, keepValue: round2(d.stock - d.excess), cumulative: round2(cum), noBuyMonths }
      plan.push({ ...it, action: planAction(it, target) })
    }
    current = {
      ...sel, targetStock, reduceBy, plan, planTotal: round2(cum), planReaches: cum >= reduceBy - 0.004,
      avgPeriods: [...avgPeriods].reverse(), avgPeriodLabels: [...avgPeriods].reverse().map(periodLabel),
      missingAvgPeriods: avgPeriods.filter(p => !byPeriod.has(p)).map(periodLabel),
      drugs, excessTotal: round2(drugs.reduce((s, d) => s + d.excess, 0)),
      noneCount: drugs.filter(d => d.group === 'none').length,
      noneExcess: round2(drugs.filter(d => d.group === 'none').reduce((s, d) => s + d.excess, 0)),
    }
  }
  return { target, months, fiscalYears, current }
}

// ส่วนสรุป (user สั่ง 24/12/2569) — ประโยคอ่านจบในตัว ใช้ทั้งการ์ด · ข้อความไลน์ · Excel
export function stockMonthsSummaryLines(s) {
  const c = s?.current
  if (!c) return []
  const t = s.target
  const out = []
  if (c.ratio == null) out.push(`งวด ${c.label} ไม่มีการเบิก คิดค่าไม่ได้`)
  else out.push(`งวด ${c.label} ได้ ${fmtMonths(c.ratio)} เดือน — ${c.meets ? `ผ่านเป้า ${t}` : `เกินเป้า ${t} อยู่ ${(c.ratio - t).toFixed(2)} เดือน`}${c.closed ? '' : ' (งวดยังไม่ปิด)'}`)
  const prev = s.months.filter(m => m.closed && m.ratio != null && m.period < c.period).pop()
  if (prev && c.ratio != null) {
    const d = c.ratio - prev.ratio
    out.push(`เทียบงวดก่อน (${prev.label} ${fmtMonths(prev.ratio)} เดือน) ${Math.abs(d) < 0.005 ? 'เท่าเดิม' : d < 0 ? `ดีขึ้น ${Math.abs(d).toFixed(2)} เดือน` : `แย่ลง ${d.toFixed(2)} เดือน`}`)
  }
  if (c.reduceBy > 0) {
    out.push(`ต้องลดมูลค่าคงคลังลง ${fmtBaht(c.reduceBy)} บาท (เหลือไม่เกิน ${fmtBaht(c.targetStock)} บาท) ถ้ายอดเบิกเท่างวดนี้`)
    out.push(c.planReaches
      ? `ลดตามรายการแนะนำ ${fmtInt(c.plan.length)} รายการแรก รวม ${fmtBaht(c.planTotal)} บาท ก็ถึงเป้า ${t}`
      : `ยาเกินเป้าทุกรายการรวม ${fmtBaht(c.planTotal)} บาท ยังไม่ถึงยอดที่ต้องลด — ต้องเพิ่มยอดเบิกหรือลดยาที่ไม่เกินเป้าด้วย`)
  }
  if (c.noneCount) out.push(`ยาไม่มีการเบิกเลย 3 งวด ${fmtInt(c.noneCount)} รายการ ${fmtBaht(c.noneExcess)} บาท — ลดได้โดยไม่กระทบการจ่าย`)
  const f = s.fiscalYears.find(x => x.fy === c.fy)
  if (f) out.push(`ปีงบ ${f.fy} เฉลี่ย ${fmtMonths(f.avg)} เดือน (${fmtInt(f.count)} งวด: ${f.labels.join(' · ')})`)
  out.push('ยาฉุกเฉิน/ยาต้านพิษ/เซรุ่ม ต้องสำรองแม้ใช้น้อย — พิจารณาแยกก่อนตัดสินใจลด')
  return out
}

const meetsText = (m, target) => (m.ratio == null ? 'ไม่มีเบิก' : m.meets ? 'ผ่านเป้า' : `เกินเป้า ${target}`)

export function stockMonthsLineText(s) {
  const c = s?.current
  if (!c) return ''
  const out = [
    `${STOCK_MONTHS_NAME} = ${STOCK_MONTHS_FORMULA} · เป้าไม่เกิน ${s.target} เดือน`,
    `งวด ${c.label}${c.closed ? '' : ' (ยังไม่ปิดงวด)'}: ${fmtBaht(c.stock)} ÷ ${fmtBaht(c.usage)} = ${fmtMonths(c.ratio)} เดือน (${meetsText(c, s.target)})`,
    '', 'สรุป', ...stockMonthsSummaryLines(s).map(x => `- ${x}`),
  ]
  const closed = s.months.filter(m => m.closed && m.ratio != null)
  if (closed.length) {
    out.push('', 'รายเดือน (งวดที่ปิดแล้ว)')
    closed.forEach(m => out.push(`- ${m.label} ${fmtMonths(m.ratio)} เดือน`))
  }
  s.fiscalYears.forEach(f => out.push(`ปีงบ ${f.fy} เฉลี่ย ${fmtMonths(f.avg)} เดือน (${fmtInt(f.count)} งวด)`))
  if (c.plan.length) {
    out.push('', `รายการแนะนำลดมูลค่า ${fmtInt(c.plan.length)} รายการ (ส่วนเกินเทียบเบิกเฉลี่ย ${c.avgPeriodLabels.join(' · ')})`)
    c.plan.forEach((d, i) => out.push(`${i + 1}) ${d.name} ลด ${fmtBaht(d.excess)} บาท (สะสม ${fmtBaht(d.cumulative)}) — ${d.action}`))
  }
  out.push('', STOCK_MONTHS_RULE_NOTE)
  return out.join('\n')
}

export function stockMonthsExcelSheets(s) {
  const c = s.current
  const summary = [
    [STOCK_MONTHS_NAME],
    [`สูตร: ${STOCK_MONTHS_FORMULA} · เป้าไม่เกิน ${s.target} เดือน`],
    [STOCK_MONTHS_RULE_NOTE],
    [],
    ['สรุป'],
    ...stockMonthsSummaryLines(s).map(x => [x]),
    [],
    [`งวด ${c.label}${c.closed ? '' : ' (ยังไม่ปิดงวด)'}`],
    ['มูลค่าคงคลังสิ้นงวด (บาท)', c.stock],
    ['มูลค่าเบิกในงวด (บาท)', c.usage],
    ['จำนวนเดือนสำรอง (เดือน)', c.ratio],
    [`มูลค่าคงคลังที่ไม่เกินเป้า ${s.target} เดือน (บาท)`, c.targetStock],
    ['ต้องลดมูลค่าคงคลังลง (บาท)', c.reduceBy],
    [`ยาที่เกินเป้า (รายการ · มูลค่าส่วนเกินรวม บาท)`, c.drugs.length, c.excessTotal],
    [`ในนั้น ${STOCK_MONTHS_GROUPS.none} (รายการ · บาท)`, c.noneCount, c.noneExcess],
    [],
    ['งวด', 'ปีงบ', 'สถานะงวด', 'มูลค่าคงคลังสิ้นงวด (บาท)', 'มูลค่าเบิกในงวด (บาท)', 'จำนวนเดือนสำรอง (เดือน)', 'ผล'],
    ...s.months.map(m => [m.label, m.fy, m.closed ? 'ปิดแล้ว' : 'ยังไม่ปิด (ไม่นับในปีงบ)', m.stock, m.usage, m.ratio ?? '', meetsText(m, s.target)]),
    [],
    ['ปีงบ', 'จำนวนงวด', 'งวด', 'เฉลี่ย (เดือน)', 'ผล'],
    ...s.fiscalYears.map(f => [f.fy, f.count, f.labels.join(' · '), f.avg, f.meets ? 'ผ่านเป้า' : `เกินเป้า ${s.target}`]),
    [],
    ['วิธีคิด'],
    ...STOCK_MONTHS_EXPLAIN.map(x => [x]),
    [STOCK_MONTHS_SHELF_NOTE],
  ]
  const plan = [
    [`รายการแนะนำลดมูลค่าคงคลังให้ได้ ${s.target} เดือน — งวด ${c.label} ต้องลด ${fmtBaht(c.reduceBy)} บาท`],
    [c.planReaches ? `ลดตามลำดับ ${c.plan.length} รายการ รวม ${fmtBaht(c.planTotal)} บาท ถึงเป้า` : `รวมทุกรายการ ${fmtBaht(c.planTotal)} บาท ยังไม่ถึงยอดที่ต้องลด`],
    [],
    ['ลำดับ', 'รหัส', 'รายการ', `คงคลัง ${c.label} (บาท)`, 'เบิกเฉลี่ย/งวด (บาท)', `ควรเหลือไม่เกิน (บาท)`, 'ลดลง (บาท)', 'ลดสะสม (บาท)', 'งดซื้อประมาณ (เดือน)', 'กลุ่ม', 'แนะนำ'],
    ...c.plan.map((d, i) => [i + 1, d.code, d.name, d.stock, d.avgUsage, d.keepValue, d.excess, d.cumulative, d.noBuyMonths ?? '', d.groupLabel, d.action]),
  ]
  const [p1, p2, p3] = c.avgPeriodLabels
  const drugs = [
    [`ยาที่มูลค่าคงคลังเกิน ${s.target} เท่าของมูลค่าเบิกเฉลี่ย ${c.avgPeriodLabels.join(' · ')} — เรียงจากส่วนเกินมากสุด`],
    [],
    ['ลำดับ', 'รหัส', 'รายการ', `คงคลัง ${c.label} (บาท)`, `เบิก ${p1}`, `เบิก ${p2}`, `เบิก ${p3}`, 'เบิกเฉลี่ย/งวด', 'คงคลัง ÷ เบิกเฉลี่ย (เดือน)',
      `รับเข้า ${c.label}`, `ส่วนเกิน ${s.target} เดือน (บาท)`, 'ส่วนเกินสะสม (บาท)', 'กลุ่ม'],
  ]
  let cum = 0
  c.drugs.forEach((d, i) => {
    cum += d.excess
    drugs.push([i + 1, d.code, d.name, d.stock, ...d.usages.slice().reverse(), d.avgUsage, d.months ?? 'ไม่มีเบิก', d.received, d.excess, round2(cum), d.groupLabel])
  })
  return [
    { name: 'สรุป', rows: summary, cols: [34, 10, 24, 20, 20, 18, 16] },
    { name: 'แนะนำลดมูลค่า', rows: plan, cols: [7, 10, 40, 16, 16, 16, 14, 14, 12, 20, 70] },
    { name: 'ยาเกินเป้า', rows: drugs, cols: [7, 10, 40, 16, 13, 13, 13, 14, 14, 13, 16, 16, 22] },
  ]
}

// ── การ์ด 7 เสนอแจ้งซื้อรอบใหม่ (user สั่ง 24/12/2569 แบบ ข) ─────────────────
// แถวเข้า = runReorderAnalysis(...).rows (reorderInputs.js · ตัวเดียวกับหน้าวิเคราะห์สั่งซื้อ — Rule #13 · user เลือกเกณฑ์นี้ 24/12/2569)
// เสนอ = หมดสต็อค / สั่งเพิ่ม ใกล้หมดอายุ / สั่งเพิ่ม · รหัสที่แจ้งซื้อแล้วยังรอของ (ตัวเดียวกับการ์ด 4) หรือมี PO ค้าง แยกไว้ ไม่เสนอซ้ำ
// เทียบรอบก่อน + PO + เพดานพื้นที่ (user สั่ง 24/12/2569 รอบ 2 — "ดึงข้อมูลที่ต้องสั่งซื้อเพิ่มให้ตรงที่สุด")
// อ่านอย่างเดียว — ตัวจริงยังเป็นไฟล์รายงานการซื้อยา (ADR-0030 amendment 24/12/2569)
export const PROPOSAL_STATUSES = [STATUS.OUT_OF_STOCK, STATUS.NEAR_EXPIRY, STATUS.REORDER]
export const PROPOSAL_WHY = {
  [STATUS.OUT_OF_STOCK]: 'หมดสต็อค',
  [STATUS.NEAR_EXPIRY]: `สั่งเพิ่ม ใกล้หมดอายุ (lot ใกล้สุด ≤ ${NEAR_EXPIRY_DAYS} วัน)`,
  [STATUS.REORDER]: 'สั่งเพิ่ม (คงเหลือ ≤ จุดสั่งซื้อ)',
}
// เผื่อวันของจุดสั่งตามเพดานพื้นที่ = CEIL_BUFFER ใน pr.py
export const SPACE_TRIGGER_BUFFER = 15
export const PROPOSAL_EXPLAIN = [
  'เกณฑ์เดียวกับหน้าวิเคราะห์สั่งซื้อในแอป: เรท = เฉลี่ยยอดเบิกรายเดือนช่วงที่ระบุ (เดือนที่ปิดงวดแล้ว) · Avg/วัน = Avg/เดือน ÷ 30.4',
  'Safety Stock = Avg/วัน × 30 × 2 · จุดสั่งซื้อ (ROP) = Safety Stock + Avg/วัน × (Lead Time + 7 วันรอบแจ้งซื้อ)',
  `เสนอเมื่อ หมดสต็อค · คงเหลือ ≤ จุดสั่งซื้อ · lot ใกล้สุดหมดอายุภายใน ${NEAR_EXPIRY_DAYS} วัน — ไม่รวมยาตัดออก/สั่งเมื่อขอ`,
  'คงเหลือรวมของที่มาแล้วแต่ยังรอตรวจรับ (ของอยู่ในคลังแล้ว) — คงเหลือรวมแล้วยังต่ำกว่าเกณฑ์จึงเสนอเพิ่ม',
  'จำนวนแนะนำ = MIN(Max×3, MAX(Max×2, ROP)) − คงเหลือ (หน่วยซื้อล่าสุด) · มูลค่า = จำนวนแนะนำ × ราคาซื้อล่าสุด',
  `ยาที่มีเพดานพื้นที่เก็บ (ชีทขนาดลัง · สูตรเดียวกับรายงานแจ้งการสั่งซื้อยา): เพดาน = MIN(พื้นที่, Avg/เดือน × 2) · สั่งเมื่อคงเหลือ ≤ Avg/วัน × (Lead Time + 7 + ${SPACE_TRIGGER_BUFFER}) · จำนวน = เพดาน − (คงเหลือ − Avg/วัน × Lead Time) ปัดลงเต็มลัง และคงเหลือ + ที่สั่ง ≤ พื้นที่`,
  'ไม่เสนอซ้ำ: แจ้งซื้อแล้วยังไม่มาส่ง หรือมี PO ที่ยาตัวนี้ยังไม่มา (PO จากระบบติดตามการสั่งซื้อ จับชื่อยาที่จัดซื้อพิมพ์กับยาในคลัง)',
  'รอบก่อน = ใบแจ้งซื้อล่าสุดของรหัส: จำนวนที่ขอ เทียบของที่มาส่งจริงหลังวันแจ้ง + สถานะ PO ของบิลนั้น',
  'ด่วน = หมดสต็อค หรือคงอยู่ได้อีก (คงเหลือ ÷ Avg/วัน) ไม่เกิน Lead Time',
]
export const PROPOSAL_NOT_INCLUDED = 'ยังไม่รวมกฎที่อยู่นอกแอป: ยาสนับสนุนรหัสคู่ · หมายเหตุหัวหน้า · ด่วนเพราะหน่วยงานเบิกแล้วได้ไม่ครบ · เรทแอปใช้ 4 เดือน (รายงานใช้ 3 เดือน) — จึงอาจต่างจากรายงานแจ้งการสั่งซื้อยาบางรายการ'

const PROPOSAL_ORDER = Object.fromEntries(PROPOSAL_STATUSES.map((s, i) => [s, i]))
const ORDER_SET = new Set(PROPOSAL_STATUSES)

/** เพดานพื้นที่ของ 1 แถววิเคราะห์ (สูตรเดียวกับ ceiling() ใน pr.py) · cfg = drug_reorder_config (space_unit · case_qty · space_cases)
 *  ไม่มีพื้นที่ / ตัดออก / สั่งเมื่อขอ → null · หน่วยไม่ตรงหน่วยซื้อล่าสุด → { unitMismatch } (ไม่ใช้เพดาน — เทียบข้ามหน่วยไม่ได้) */
export function spaceCeiling(r, cfg) {
  const per = num(cfg?.case_qty), cases = num(cfg?.space_cases)
  if (!(per > 0) || !(cases > 0)) return null
  if (r.status !== STATUS.SUFFICIENT && !ORDER_SET.has(r.status)) return null
  const spaceUnit = clean(cfg.space_unit)
  if (spaceUnit && spaceUnit !== clean(r.unit)) return { unitMismatch: true, spaceUnit }
  const q = num(r.stock), day = num(r.avgDay), lt = num(r.leadTimeDays)
  const space = cases * per, two = Math.round(num(r.avgMonth) * 2), ceil = Math.min(space, two)
  const trig = Math.round(day * (lt + 7 + SPACE_TRIGGER_BUFFER))
  const due = q <= trig
  let n = due ? Math.floor(Math.max(0, ceil - Math.max(0, q - day * lt)) / per) : 0
  n = Math.min(n, Math.floor(Math.max(0, space - q) / per))
  return { cases, per, space, two, ceil, bind: space < two ? 'พื้นที่' : '2 เดือน', trig, due, orderCases: n, qty: n * per }
}
const ceilingNote = (cp, unit) => `เพดานพื้นที่ ${qtyWithUnit(cp.ceil, unit)} (${cp.bind} · พื้นที่ ${cp.cases}×${cp.per} = ${cp.space} · 2 เดือน ${cp.two}) → สั่ง ${cp.orderCases} ลัง`

/** PO จาก buildPoCards (purchaseOrder.js) → { openByCode: { codeKey: [{ po, state, issued, ageDays }] } (PO เปิดที่ยาตัวนี้ยังไม่มา) · byKey: { po_key: { po, state, open } } } */
export function buildPoIndex(cards = []) {
  const openByCode = {}, byKey = {}
  for (const c of cards) {
    const brief = { po: clean(c.po), state: c.state, open: !!c.open, issued: c.issued || null, ageDays: c.ageDays ?? null }
    byKey[c.key] = brief
    if (!c.open) continue
    const seen = new Set()
    for (const n of c.items?.notYet || []) {
      const ck = n.code ? codeKey(n.code) : ''
      if (!ck || seen.has(ck)) continue
      seen.add(ck)
      ;(openByCode[ck] ||= []).push(brief)
    }
  }
  return { openByCode, byKey }
}
export const poLabel = (p) => (p.issued ? `PO ${p.po} ${p.state}` : `PO ${p.po} ยังไม่ออก PO`)

/** บิลซื้อ (receive_logs purchase_type การซื้อ · ตัดบิลสแกน AI แล้ว) → { codeKey: แถวเรียงวันรับ } */
export function groupReceiptsByCode(rows = []) {
  const m = {}
  for (const r of rows) {
    const ck = codeKey(r.drug_code)
    if (ck) (m[ck] ||= []).push(r)
  }
  for (const k of Object.keys(m)) m[k].sort((a, b) => clean(a.receive_date).localeCompare(clean(b.receive_date)))
  return m
}

/** รอบก่อนของรหัส = ใบแจ้งล่าสุดที่ไม่ยกเลิก · ของที่มาส่งหลังวันแจ้ง (นับจาก arrivedOn ตาม requestState) + สถานะ PO ของบิลนั้น */
function previousRound(reqs, dates, receipts, poIndex, today) {
  const l = reqs.filter(r => r.status !== PR_STATUS.CANCELLED).sort((a, b) => b.notified_on.localeCompare(a.notified_on))[0]
  if (!l) return null
  const st = requestState(l, dates, today)
  const got = st.arrivedOn ? receipts.filter(r => clean(r.receive_date).slice(0, 10) >= st.arrivedOn) : []
  const units = [...new Set(got.map(r => clean(r.drug_unit)))]
  const gotQty = round2(got.reduce((t, r) => t + num(r.qty_received), 0))
  const qtyRequested = num(l.qty_requested) > 0 ? num(l.qty_requested) : null   // ใบที่ไม่กรอกจำนวน (0/ว่าง) = ไม่รู้ว่าขอเท่าไร
  const sameUnit = units.length === 1 && units[0] === clean(l.unit)
  const pos = []
  for (const k of new Set(got.map(r => normalizePo(r.po_number)).filter(Boolean))) pos.push(poIndex?.byKey?.[k] || { po: k, state: '', open: false, issued: null })
  return {
    notifiedOn: l.notified_on, unit: clean(l.unit), qtyRequested, state: st.state, arrivedOn: st.arrivedOn, waitDays: st.waitDays,
    gotQty, gotUnit: units.length === 1 ? units[0] : '', bills: got.length,
    short: st.state === 'arrived' && sameUnit && qtyRequested != null && gotQty < qtyRequested,
    pos, pendingInspect: got.some(r => inspectState(r.receive_status) === 'pending'),
  }
}

export function previousRoundText(p) {
  if (!p) return 'ไม่เคยแจ้งซื้อ'
  const ask = p.qtyRequested != null ? ` ขอ ${qtyWithUnit(qtyText(p.qtyRequested), p.unit)}` : ''
  const head = `แจ้ง ${isoToBE(p.notifiedOn)}${ask}`
  if (p.state === 'waiting') return `${head} · ยังไม่มา (รอ ${fmtInt(p.waitDays)} วัน)`
  if (!p.bills) return `${head} · มาส่งแล้ว (ติ๊กในไฟล์ ไม่พบบิล)`
  const got = p.gotUnit ? qtyWithUnit(qtyText(p.gotQty), p.gotUnit) : `${fmtInt(p.bills)} บิล`
  const po = p.pos.length ? ` · ${p.pos.map(x => (x.state ? `PO ${x.po} ${x.state}` : `PO ${x.po}`)).join(', ')}` : ''
  return `${head} · ได้ ${got} (รับ ${isoToBE(p.arrivedOn)})${po}${p.pendingInspect ? ' · รอตรวจรับ' : ''}${p.short ? ' · ได้น้อยกว่าที่ขอ' : ''}`
}

/** ของในคลังที่ยังรอตรวจรับ (fetchInventory · รวมในคงเหลือแล้ว) → { codeKey: [{ qty, unit }] } รวมตามหน่วยของ lot
 *  receive_status เป็นคอลัมน์รวม เช่น "รอตรวจรับ|คงไว้" → ต้อง includes ไม่ใช่ === */
export function pendingInspectByCode(inventory = {}) {
  const out = {}
  Object.values(inventory || {}).forEach(items => (items || []).forEach(it => {
    if (!clean(it.receiveStatus).includes('รอตรวจรับ')) return
    const ck = codeKey(it.code), qty = parseFloat(String(it.qty ?? '0').replace(/,/g, '')) || 0
    if (!ck || !(qty > 0)) return
    const list = (out[ck] ||= [])
    const same = list.find(x => x.unit === clean(it.unit))
    if (same) same.qty = round2(same.qty + qty); else list.push({ qty, unit: clean(it.unit) })
  }))
  return out
}

/** rows = runReorderAnalysis().rows · purchase = { requests, purchaseDates } (fetchPurchaseRequests)
 *  opts.configMap  = { codeKey: drug_reorder_config } — เพดานพื้นที่
 *  opts.poCards    = buildPoCards(...) — null/ไม่ส่ง = ไม่มีข้อมูล PO (ไม่แยก มี/ไม่มี PO)
 *  opts.receipts   = บิลซื้อ receive_logs ของรหัสที่เกี่ยว — รอบก่อนได้เท่าไร
 *  opts.pendingInspect = { codeKey: [{ qty, unit }] } ของในคลังที่ยังรอตรวจรับ (รวมในคงเหลือแล้ว — แสดงป้ายอย่างเดียว) */
export function summarizePurchaseProposal(rows = [], { requests = [], purchaseDates = {} } = {}, today = todayIso(), opts = {}) {
  const { configMap = {}, poCards = null, receipts = [], pendingInspect = {} } = opts
  const { pendingByCode } = summarizePurchaseStatus(requests, purchaseDates, today)
  const pending = new Map(Object.entries(pendingByCode).map(([c, p]) => [codeKey(c), p]))
  const poIndex = poCards ? buildPoIndex(poCards) : null
  const reqBy = {}, datesBy = {}
  for (const r of requests) (reqBy[codeKey(r.code)] ||= []).push(r)
  for (const [c, d] of Object.entries(purchaseDates)) datesBy[codeKey(c)] = d
  const rcBy = groupReceiptsByCode(receipts)
  const items = [], skipped = [], held = [], unitMismatch = []
  for (const r of rows) {
    const ck = codeKey(r.code)
    let status = r.status, orderQty = num(r.orderQty)
    const cp = spaceCeiling(r, configMap[ck])
    if (cp?.unitMismatch) {
      if (ORDER_SET.has(status) && orderQty > 0) unitMismatch.push({ code: clean(r.code), name: clean(r.name), unit: clean(r.unit), spaceUnit: cp.spaceUnit })
    } else if (cp) {
      if (!(cp.due && cp.qty > 0)) {
        if (ORDER_SET.has(status)) held.push({ code: clean(r.code), name: clean(r.name), unit: clean(r.unit), stock: round2(r.stock), note: ceilingNote(cp, clean(r.unit)) })
        continue
      }
      if (!ORDER_SET.has(status)) status = STATUS.REORDER
      orderQty = cp.qty
    }
    if (!ORDER_SET.has(status) || !(orderQty > 0)) continue
    const coverDays = r.avgDay > 0 ? Math.max(0, Math.floor(r.stock / r.avgDay)) : null
    const prev = previousRound(reqBy[ck] || [], datesBy[ck] || [], rcBy[ck] || [], poIndex, today)
    const it = {
      code: clean(r.code), name: clean(r.name), unit: clean(r.unit), type: clean(r.type),
      supplier: clean(r.supplier), pricePerUnit: num(r.pricePerUnit), receiveDate: r.receiveDate || '',
      leadTimeDays: round2(r.leadTimeDays), ss: num(r.ss), max: round2(r.max), avgMonth: num(r.avgMonth), avgDay: num(r.avgDay),
      stock: round2(r.stock), rop: num(r.rop), status, why: PROPOSAL_WHY[status], coverDays,
      orderQty: round2(orderQty), amount: round2(cp && !cp.unitMismatch ? orderQty * num(r.pricePerUnit) : r.amount),
      urgent: r.stock <= 0 || (coverDays != null && coverDays <= num(r.leadTimeDays)),
      noUsage: !(r.avgMonth > 0),
      ceiling: cp && !cp.unitMismatch ? ceilingNote(cp, clean(r.unit)) : '',
      prev, prevText: previousRoundText(prev),
      pendingInspect: (pendingInspect[ck] || []).map(x => qtyWithUnit(qtyText(x.qty), x.unit)).join(' + '),
    }
    const openPo = poIndex?.openByCode?.[ck] || []
    const p = pending.get(ck)
    if (p || openPo.length) {
      skipped.push({ ...it, notifiedOn: p?.notified_on || '', waitDays: p?.waitDays ?? null, po: openPo,
        poText: poIndex ? (openPo.length ? openPo.map(poLabel).join(', ') : 'ยังไม่มี PO') : 'ไม่มีข้อมูล PO',
        why2: p ? 'แจ้งซื้อแล้วยังไม่มาส่ง' : 'มี PO ที่ยาตัวนี้ยังไม่มา' })
    } else items.push(it)
  }
  // ด่วนก่อน → ลำดับสถานะ → คงอยู่ได้อีกน้อยก่อน (ไม่มีเรทไว้ท้าย) → รหัส
  const cover = (x) => (x.coverDays == null ? Infinity : x.coverDays)
  items.sort((a, b) => (b.urgent - a.urgent) || (PROPOSAL_ORDER[a.status] - PROPOSAL_ORDER[b.status]) || (cover(a) - cover(b)) || a.code.localeCompare(b.code))
  // ยังไม่มี PO ก่อน (ต้องตามจัดซื้อ) → รอนานก่อน
  skipped.sort((a, b) => (a.po.length - b.po.length) || num(b.waitDays) - num(a.waitDays) || a.code.localeCompare(b.code))
  const byStatus = Object.fromEntries(PROPOSAL_STATUSES.map(s => [s, items.filter(x => x.status === s).length]))
  return {
    items, skipped, byStatus, held, unitMismatch, hasPo: !!poIndex,
    urgent: items.filter(x => x.urgent).length,
    noUsage: items.filter(x => x.noUsage).length,
    neverRequested: items.filter(x => !x.prev).length,
    prevShort: items.filter(x => x.prev?.short).length,
    ceilingApplied: items.filter(x => x.ceiling).length,
    skippedNoPo: poIndex ? skipped.filter(x => !x.po.length).length : null,
    skippedWithPo: poIndex ? skipped.filter(x => x.po.length).length : null,
    total: round2(items.reduce((t, x) => t + x.amount, 0)),
  }
}

const coverText = (x) => (x.coverDays == null ? 'ไม่มีเรท' : `${fmtInt(x.coverDays)} วัน`)
const qtyText = (v) => (Math.round(num(v) * 100) / 100)

// statsLabel = ช่วงเดือนของเรท เช่น "ส.ค. 69–พ.ย. 69 (4 เดือน)"
export function proposalSummaryLines(s, statsLabel = '') {
  if (!s) return []
  const out = [`เสนอแจ้งซื้อ ${fmtInt(s.items.length)} รายการ มูลค่าประมาณ ${fmtBaht(s.total)} บาท${statsLabel ? ` (เรทเฉลี่ย ${statsLabel})` : ''}`]
  out.push(`ด่วน ${fmtInt(s.urgent)} รายการ · ${PROPOSAL_STATUSES.map(st => `${st} ${fmtInt(s.byStatus[st])}`).join(' · ')}`)
  if (s.items.length) out.push(`เทียบรอบก่อน: ไม่เคยแจ้งซื้อ ${fmtInt(s.neverRequested)} · รอบก่อนได้น้อยกว่าที่ขอ ${fmtInt(s.prevShort)} รายการ`)
  if (s.skipped.length) {
    const po = s.hasPo ? ` (ยังไม่มี PO ${fmtInt(s.skippedNoPo)} · มี PO แล้ว ${fmtInt(s.skippedWithPo)})` : ''
    out.push(`ถึงเกณฑ์แต่แจ้งซื้อแล้ว/มี PO ยังรอของ ${fmtInt(s.skipped.length)} รายการ${po} — ไม่เสนอซ้ำ`)
  }
  if (!s.hasPo) out.push('โหลดข้อมูล PO ไม่ได้ — ยังไม่ได้ตัดยาที่มี PO ค้าง')
  if (s.ceilingApplied || s.held.length) out.push(`เพดานพื้นที่เก็บ: ปรับจำนวนตามพื้นที่ ${fmtInt(s.ceilingApplied)} รายการ · ถึงเกณฑ์แต่พื้นที่ยังเต็ม ไม่เสนอ ${fmtInt(s.held.length)} รายการ`)
  if (s.unitMismatch.length) out.push(`หน่วยในชีทขนาดลังไม่ตรงหน่วยซื้อล่าสุด ${fmtInt(s.unitMismatch.length)} รายการ (${s.unitMismatch.map(x => x.name).join(', ')}) — ไม่ใช้เพดานพื้นที่ ตรวจชีทขนาดลัง`)
  if (s.noUsage) out.push(`${fmtInt(s.noUsage)} รายการไม่มีการเบิกในช่วงเรท (จำนวนแนะนำ = Safety Stock ขั้นต่ำ) — ตรวจก่อนว่ายังต้องซื้อไหม`)
  return out
}

export function proposalLineText(s, today = todayIso(), statsLabel = '') {
  if (!s) return ''
  const out = [`ยาเสนอแจ้งซื้อรอบนี้ (ข้อมูล ${isoToBE(today)})`, ...proposalSummaryLines(s, statsLabel)]
  const line = (x, i) => `${i + 1}) ${x.name} — ${x.why} · คงเหลือ ${qtyWithUnit(qtyText(x.stock), x.unit)}${x.pendingInspect ? ` (รวมรอตรวจรับ ${x.pendingInspect})` : ''} · อยู่ได้อีก ${coverText(x)} · แนะนำ ${qtyWithUnit(qtyText(x.orderQty), x.unit)} ≈ ${fmtBaht(x.amount)} บาท${x.prev?.short ? ` · รอบก่อนขอ ${qtyWithUnit(qtyText(x.prev.qtyRequested), x.prev.unit)} ได้ ${qtyWithUnit(qtyText(x.prev.gotQty), x.prev.gotUnit)}` : ''}`
  const urgent = s.items.filter(x => x.urgent), normal = s.items.filter(x => !x.urgent)
  if (urgent.length) out.push('', `ด่วน ${fmtInt(urgent.length)} รายการ`, ...urgent.map(line))
  if (normal.length) out.push('', `ปกติ ${fmtInt(normal.length)} รายการ`, ...normal.map(line))
  const noPo = s.hasPo ? s.skipped.filter(x => !x.po.length) : []
  if (noPo.length) out.push('', `แจ้งซื้อแล้วยังไม่มี PO ${fmtInt(noPo.length)} รายการ (ถึงเกณฑ์อีกรอบ — ตามจัดซื้อ)`,
    ...noPo.map((x, i) => `${i + 1}) ${x.name} — แจ้ง ${isoToBE(x.notifiedOn)} รอ ${fmtInt(x.waitDays)} วัน · คงเหลือ ${qtyWithUnit(qtyText(x.stock), x.unit)} · อยู่ได้อีก ${coverText(x)}`))
  out.push('', PROPOSAL_NOT_INCLUDED)
  return out.join('\n')
}

// หัวคอลัมน์ตามชีท "รายงานซื้อยา" ของรายงานการซื้อยา_69.xlsx (เฉพาะคอลัมน์ที่แอปคิดได้) + รอบก่อน/PO/รอตรวจรับต่อท้าย
export function proposalExcelSheets(s, today = todayIso(), statsLabel = '') {
  const head = ['ลำดับ', 'ด่วน', 'รหัสHosxp', 'ชนิด', 'รายการยา', 'หน่วย', 'ราคา/หน่วย (ล่าสุด)', 'บริษัทที่เคยซื้อ (ล่าสุด)', 'วันที่รับล่าสุด',
    'Lead Time (In days)', 'Safety Stock', 'Max/เดือน', 'Avg/เดือน', 'Avg/วัน', `คงเหลือ ${isoToBE(today)} (จำนวน)`, 'จุดสั่งซื้อ (ROP)',
    'เหตุผลที่แจ้ง', 'คงอยู่ได้อีก (วัน)', 'จำนวนแนะนำสั่งซื้อ (หน่วย)', 'มูลค่าสั่ง (บาท)', 'หมายเหตุ', 'รอบก่อน (แจ้ง · ขอ · ได้ · PO)', 'รอตรวจรับ (รวมในคงเหลือแล้ว)']
  const row = (x, i) => [i + 1, x.urgent ? 'ด่วน' : '', x.code, x.type, x.name, x.unit, x.pricePerUnit, x.supplier, x.receiveDate ? isoToBE(x.receiveDate) : '',
    x.leadTimeDays, x.ss, x.max, x.avgMonth, x.avgDay, x.stock, x.rop, x.why, x.coverDays ?? '', x.orderQty, x.amount,
    [x.noUsage ? 'ไม่มีการเบิกในช่วงเรท' : '', x.ceiling].filter(Boolean).join(' · '), x.prevText, x.pendingInspect || '']
  const main = [
    [`รายงานเสนอแจ้งการสั่งซื้อยา (คำนวณจากแอป ข้อมูล ${isoToBE(today)})`],
    ...proposalSummaryLines(s, statsLabel).map(x => [x]),
    [],
    head,
    ...s.items.map((x, i) => row(x, i)),
    [],
    ['', '', '', '', 'รวม', '', '', '', '', '', '', '', '', '', '', '', '', '', '', s.total],
  ]
  const skipped = [
    ['ยาที่ถึงเกณฑ์แต่แจ้งซื้อแล้ว/มี PO ยังรอของ (ไม่เสนอซ้ำ) — ยังไม่มี PO ขึ้นก่อน'],
    [],
    [...head, 'เหตุที่ไม่เสนอ', 'วันที่แจ้ง', 'รอ (วัน)', 'PO ค้าง'],
    ...s.skipped.map((x, i) => [...row(x, i), x.why2, x.notifiedOn ? isoToBE(x.notifiedOn) : '', x.waitDays ?? '', x.poText]),
  ]
  const crit = [
    ['เกณฑ์การเสนอแจ้งซื้อ (ในแอป)'],
    ...(statsLabel ? [[`ช่วงเรท: ${statsLabel}`]] : []),
    ...PROPOSAL_EXPLAIN.map(x => [x]),
    [PROPOSAL_NOT_INCLUDED],
    ...(s.held.length ? [[], ['ถึงเกณฑ์แต่พื้นที่เก็บยังเต็ม (ไม่เสนอ)'], ...s.held.map(x => [`${x.code} ${x.name} คงเหลือ ${qtyWithUnit(x.stock, x.unit)} · ${x.note}`])] : []),
  ]
  const cols = [7, 7, 11, 12, 40, 12, 12, 30, 12, 10, 10, 10, 10, 10, 14, 10, 34, 12, 14, 14, 30, 60, 22]
  return [
    { name: 'เสนอแจ้งซื้อ', rows: main, cols },
    { name: 'แจ้งแล้วรอของ', rows: skipped, cols: [...cols, 24, 12, 10, 40] },
    { name: 'เกณฑ์', rows: crit, cols: [120] },
  ]
}
