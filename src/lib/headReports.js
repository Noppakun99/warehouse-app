// headReports.js — หน้า "รายงานส่งหัวหน้า" (ReportsHubApp · page key head-reports) — pure module ไม่ import supabase
// golden test: npm run test:headreports · ข้อมูลเข้า = แถวที่ db.js โหลดมาแล้ว
//
// 4 การ์ด (user สั่ง 23/12/2569 — ดึงจากแอป → ดาวน์โหลดไฟล์ + คัดลอกข้อความไลน์ · user ส่งไลน์เอง):
//   1 ยอดคงคลังรายเดือน  = งวดล่าสุดของ stock_ledger → buildLedgerReport (ตัวเดียวกับแบบรายงานผลการตรวจสอบพัสดุ)
//   2 ยาใกล้หมดอายุ      = fetchDashboardAlerts().expiring · เงื่อนไขเดียวกับโมดอลหมดอายุบน Dashboard (Rule #6)
//   3 สรุปเบิก            = dispense_logs ช่วงวันที่ + หน่วยงาน · กฎแถวเดียวกับแฟ้มจ่าย 5 แฟ้ม (CONTEXT §แฟ้มจ่าย)
//   4 แจ้งซื้อรอของ       = purchase_request → summarizePurchaseStatus (ตัวเดียวกับแท็บ "แจ้งซื้อแล้ว (รอ N)")
//   5 สรุปการรับยา        = receive_logs ปีงบ/ปี/เดือน แยก ซื้อ · สนับสนุน · บริจาค · อื่นๆ + รายเดือน (user สั่ง 23/12/2569)
// ข้อความไลน์: ไม่มี "เรียน…/ขอบคุณ…" · จำนวนผ่าน qtyWithUnit · ไม่ใส่ " ครอบค่า (memory line-message-polite)
import { reportHeader } from './ledgerReport.js'
import { NON_DISTRIBUTION_DEPTS, deptGroupOf } from './dmsicReport.js'
import { summarizePurchaseStatus, todayIso } from './purchaseReportSheet.js'
import { qtyWithUnit } from './drugProfile.js'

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
