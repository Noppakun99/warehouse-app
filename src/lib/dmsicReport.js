// รายงาน 5 แฟ้ม DMSIC — แฟ้ม 4 DISTRIBUTION + แฟ้ม 5 INVENTORY (ADR-0031 · CONTEXT §รายงาน 5 แฟ้ม)
// pure module (ไม่ import supabase) — golden test: npm run test:dmsic
//
// ข้อมูลเข้า = แถวที่ caller โหลดมาแล้ว:
//   ledgerRows   stock_ledger ของงวด (ต้องปิดแล้ว) — มี exp · pack_size · sub_unit (dmsic_migration.sql)
//   dispenseRows dispense_logs ของเดือนเดียวกัน
//   tpuRows      drug_tpu_map  { drug_code, company, tpu_code, trade_name, base_unit }
//   taxRows      vendor_tax_id { company, tax_id }
// คืน { rows, problems } — problem level 'error' = สเปกห้ามว่าง/ผิดรูป ต้องแก้ก่อนส่ง (ไม่เดาแทน)
//                          level 'warn'  = ส่งได้แต่ควรเติม (TPU = 99)

export const HOSP_CODE = 'EA0010763'
export const TPU_NOT_FOUND = '99'

// กลุ่มหน่วยเบิก (DIS_DEPT_GROUP) ตามคู่มือ Dataset ส.ค.2568 — user เลือกตามข้อเสนอ 17/11/2569
// ต้นฉบับ: Desktop\ยอดคงคลัง\INVS\_จับคู่หน่วยเบิก_DIS_DEPT_GROUP.csv (แก้ที่นี่ต้องแก้ CSV + CONTEXT §กลุ่มหน่วยเบิก ด้วย)
// หน่วยงานที่ไม่อยู่ในตาราง = problem 'error' ห้ามเดากลุ่ม
export const DEPT_GROUP = {
  'ห้องยา1': '1',
  'ห้องยาG': '2', 'OPD': '2', 'ER': '2', 'ER-ออกหน่วย': '2', 'ทันตกรรม': '2', 'แผนไทย': '2',
  'ส่งเสริม': '2', 'กายภาพ': '2', 'ห้องบัตร': '2', 'ห้องทำแผล': '2',
  'หน่วยงานบริการด้านปฐมภูมิและองค์รวม': '2',
  'IPD': '3', 'IPD-โดม': '3', 'IPD-หน่วยวัง': '3', 'LR': '3',
  'LAB': '4', 'x-ray': '4', 'สุขาภิบาล': '4', 'บริหารทั่วไป': '4', 'งานส่งต่อ': '4',
  'งานประกันสุขภาพ': '4', 'กลุ่มงานจิเวศและยาเสพติด': '4', 'พ.ข.ร': '4',
  'รพสต.วัดประยูร': '5', 'รพสต.คูคต': '6',
  'ศูนย์บริการสาธารณสุข 1 (ชุมชนสินสมุทร)': '6',
  'ศูนย์บริการสาธารณสุข 2 (ชุมชนรัตนโกสินทร์)': '6',
  'ศูนย์บริการสาธารณสุข 3 (เทพธัญญะอุปถัมภ์)': '6',
  'ศูนย์บริการสาธารณสุข 4 (สิริเวชชะพันธ์อุปถัมภ์)': '6',
  'ศูนย์บริการสาธารณสุขเทศบาลเมืองคูคต': '6', 'เทศบาลนครรังสิต': '6',
  'รพ.สามโคก': '9', 'รพ.ลาดหลุมแก้ว': '9', 'รพ.ปทุมธานี': '9', 'รพ.คลองหลวง': '9',
  'รพ.หนองเสือ': '9', 'รพ.ธัญบุรี': '9', 'รพ.เปาโล': '9', 'รพ.กรุงไทยเวิสเทิร์น': '9',
  'รพ.เกษมราษฎร์ปทุม': '9', 'รพ.ปทุมเวศ': '9', 'สถาบันสิรินธรเพื่อการฟื้นฟูสมรรถภาพทางการแพทย์แห่งชาติ': '9',
  'องค์การเภสัชกรรม': '9', 'บริษัท โปลิฟาร์ม จำกัด': '9',
}

// แถวชีทเบิกที่ไม่ใช่การจ่ายให้หน่วยงานจริง (CONTEXT §แฟ้มจ่าย) — ตรง NON_DEPARTMENTS ของ DispenseLogApp
export const NON_DISTRIBUTION_DEPTS = new Set([
  'เบิกยาหมดอายุจากคลัง', 'คืนยา', 'เบิกเพื่อแลกเปลี่ยนคืนยา', 'เบิกเพิ่มจากความผิดพลาด',
])
const RECORD_ONLY = 'บันทึกเท่านั้น'
const NON_DRUG_KIND = 'เวชภัณฑ์มิใช่ยา'

// หน่วยย่อยภาษาไทย → DispUnit ของ TMT เฉพาะคำที่ไม่กำกวม — เม็ด (tablet/capsule) · ขวด (bottle/bag) · หลอด
// กำกวม จึงไม่อยู่ในนี้: มี TPU = drug_tpu_map.base_unit · ไม่มี TPU = BASE_UNIT_BY_CODE
const THAI_BASE_UNIT = { amp: 'ampoule', ampoule: 'ampoule', 'แอมป์': 'ampoule', vial: 'vial', 'ไวแอล': 'vial', 'ซอง': 'sachet' }

// BASE_UNIT รายรหัสของยาที่ไม่มี TPU (ส่ง 99) — user ยืนยันรายการ 15/12/2569 · คำตรวจกับ DispUnit ใน MasterTMT_20260420 แล้ว
// ใช้เฉพาะแถวที่ไม่มี TPU (ได้ TPU เมื่อไร ใช้ค่าจากตาราง TPU เอง) · ยาสมุนไพรเป็นคำไทย (ตัดสิน 14/12/2569 เหมือน import-tpu.mjs)
// รหัสใหม่เพิ่มทีละตัวเมื่อยืนยันรูปแบบยาแล้ว ไม่เดาจากหน่วยย่อย
const BASE_UNIT_BY_CODE = {
  '1000227': 'tablet',   // Acetaminophen 500mg
  '1000038': 'tablet',   // Aspirin 300mg
  '1460541': 'tablet',   // Griseofulvin 500mg
  '1580024': 'tablet',   // Thiamine 100mg
  '1460034': 'tablet',   // Warfarin 5mg
  '1660045': 'tablet',   // Bisoprolol 2.5mg
  '1580021': 'lozenge',  // Clotrimazole ยาอม 10mg
  '1660047': 'capsule',  // Kapanol 20mg
  '1000090': 'bottle',   // Dex-oph ยาหยอดตา 4ml
  '1000136': 'bottle',   // Formalin 450cc
  '1660116': 'bottle',   // Pseudoephedrine syrup 60ml
  '1000222': 'bottle',   // Olive oil 450ml
  '1660040': 'bottle',   // Aromatic ammonia spirit 450ml
  '1650003': 'bottle',   // Ethyl alcohol 95% 450ml
  '1460159': 'bottle',   // Ferrous fumarate drop 15ml
  '95': 'tube',          // Clotrimazole cream 10g (สสจ.)
  '1660030': 'tube',     // Zinc oxide cream 25g
  '97': 'jar',           // ขี้ผึ้งทาน้ำกัดเท้า 5g ตลับ (สสจ.)
  '100': 'jar',          // Whitfield's ointment 10g ตลับ (สสจ.)
  '1670042': 'ขวด',      // ยาธาตุอบเชย 120ml
  '85': 'ขวด',           // ยาหอมเทพจิตร 30g
  '1590020': 'แคปซูล',   // ยาแคปซูลบำรุงโลหิต
  '1660131': 'หลอด',     // พญายอครีม 5g
}

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
const blank = (v) => { const s = clean(v); return s === '' || s === '-' }
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const round2 = (v) => Math.round(num(v) * 100) / 100
const round4 = (v) => Math.round(num(v) * 1e4) / 1e4
const isInt = (v) => Math.abs(v - Math.round(v)) < 1e-9

export const normCompany = (c) => clean(c)
export const deptGroupOf = (dept) => DEPT_GROUP[clean(dept)] ?? null
export const isDrugKind = (drugType) => clean(drugType) !== NON_DRUG_KIND

/** '2026-10' → 'YYYYMM' */
export const periodRpt = (period) => String(period).replace('-', '')

/** '2026-10' → '20261031' (วันสุดท้ายของเดือน) */
export function periodEndDate(period) {
  const [y, m] = String(period).split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return `${y}${String(m).padStart(2, '0')}${String(last).padStart(2, '0')}`
}

/** Date → 'YYYYMMDDHHMMSS' (เวลาเครื่อง — ไม่ใช้ toISOString ที่เลื่อนเป็น UTC) */
export function formatDateSend(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** exp ISO 'YYYY-MM-DD' → 'YYYYMMDD' · รูปอื่น/ว่าง → null */
export function expToText(exp) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean(exp))
  return m ? `${m[1]}${m[2]}${m[3]}` : null
}

const ledgerKey = (code, lot, itemType, price) => `${clean(code)}|${clean(lot)}|${clean(itemType)}|${round4(price)}`

function tpuIndex(tpuRows) {
  const map = new Map()
  for (const t of tpuRows || []) map.set(`${clean(t.drug_code)}|${normCompany(t.company)}`, t)
  return map
}

/** ข้อมูลยาที่ทั้ง 2 แฟ้มใช้ร่วม — จากแถว ledger + ตาราง TPU · ดัน problem เข้า `push` */
function describe(led, tpus, push) {
  const code = clean(led.drug_code)
  const company = normCompany(led.company)
  const t = tpus.get(`${code}|${company}`)
  const tpu = clean(t?.tpu_code) || TPU_NOT_FOUND
  if (tpu === TPU_NOT_FOUND) push('warn', 'ไม่พบ TPU (ส่ง 99 + ชื่อยา Master)')
  const tradeName = (tpu !== TPU_NOT_FOUND && clean(t?.trade_name)) || clean(led.drug_name)

  const packSize = num(led.pack_size)
  if (!(packSize > 0)) push('error', 'ไม่มี PACK_SIZE')
  else if (!isInt(packSize)) push('error', `PACK_SIZE เป็นทศนิยม (${packSize})`)

  const baseUnit = clean(t?.base_unit) || (tpu === TPU_NOT_FOUND && BASE_UNIT_BY_CODE[code]) || THAI_BASE_UNIT[clean(led.sub_unit).toLowerCase()] || ''
  if (!baseUnit) push('error', `เทียบ BASE_UNIT ไม่ได้ (หน่วยย่อย "${clean(led.sub_unit) || '-'}")`)

  return { code, company, tpu, tradeName, packSize, baseUnit }
}

function problemFactory(problems, file, base) {
  return (level, type) => problems.push({ level, file, type, ...base })
}

/**
 * แฟ้ม 5 INVENTORY — ทุกแถวบัญชียาที่ยอดสิ้นงวด > 0 (ไม่ส่งเวชภัณฑ์มิใช่ยา / บันทึกเท่านั้น)
 * 1 record ต่อ ชื่อการค้า + lot + ขนาดบรรจุ (+ บริษัท) — แถวบัญชีคนละราคาใน lot เดียวกันรวมกัน PACK_COST = มูลค่า ÷ จำนวน
 */
export function buildInventoryReport({ ledgerRows, tpuRows, taxRows, period, dateSend }) {
  const problems = []
  const tpus = tpuIndex(tpuRows)
  const taxes = new Map((taxRows || []).map(r => [normCompany(r.company), clean(r.tax_id)]))
  const groups = new Map()

  const open = (ledgerRows || []).filter(r => r.status !== 'closed').length
  if (open > 0) problems.push({ level: 'error', file: 'INVENTORY', type: `งวด ${period} ยังไม่ปิด (${open} แถว)` })

  for (const led of ledgerRows || []) {
    if (!isDrugKind(led.drug_type) || clean(led.item_type) === RECORD_ONLY) continue
    const qty = num(led.closing_qty)
    if (!(qty > 0)) continue
    const push = problemFactory(problems, 'INVENTORY', {
      drug_code: clean(led.drug_code), drug_name: clean(led.drug_name), lot: clean(led.lot), company: normCompany(led.company),
    })
    const d = describe(led, tpus, push)
    if (blank(led.lot)) push('error', 'ไม่มี Lot')
    const exp = expToText(led.exp)
    if (!exp) push('error', 'ไม่มีวันหมดอายุ')
    if (blank(d.company)) push('error', 'ไม่มีบริษัท (VENDOR_NAME)')
    const taxId = taxes.get(d.company) || ''
    if (!blank(d.company) && !taxId) push('error', 'ไม่มีเลขผู้เสียภาษีบริษัท')

    const key = [d.code, d.tpu, d.tradeName, clean(led.lot), d.packSize, d.company].join('|')
    const g = groups.get(key)
    if (g) { g.qty += qty; g.value += num(led.closing_value); continue }
    groups.set(key, {
      code: d.code, drugName: clean(led.drug_name), d, lot: clean(led.lot), exp, taxId, qty, value: num(led.closing_value),
    })
  }

  const rows = []
  for (const g of groups.values()) {
    const qty = round4(g.qty)
    if (!isInt(qty)) {
      problems.push({ level: 'error', file: 'INVENTORY', type: `ยอดคงคลังเป็นทศนิยม (${qty})`, drug_code: g.code, drug_name: g.drugName, lot: g.lot, company: g.d.company })
    }
    rows.push({
      HOSP_CODE,
      WORKING_CODE: g.code,
      TRADE_NAME: g.d.tradeName,
      TPUID: g.d.tpu,
      VENDOR_NAME: g.d.company,
      VENDOR_TAX_ID: g.taxId,
      QTY_ONHAND: qty,
      PACK_SIZE: g.d.packSize,
      BASE_UNIT: g.d.baseUnit,
      PACK_COST: round2(qty ? g.value / qty : 0),
      VALUE_ONHAND: round2(g.value),
      LOT_NO: g.lot,
      EXPIRE_DATE: g.exp || '',
      DATE_ONHAND: periodEndDate(period),
      DATE_SEND: dateSend,
    })
  }
  rows.sort((a, b) => a.WORKING_CODE.localeCompare(b.WORKING_CODE) || a.LOT_NO.localeCompare(b.LOT_NO))
  return { rows, problems: dedupeProblems(problems) }
}

/**
 * แฟ้ม 4 DISTRIBUTION — แถวชีทเบิกของเดือนที่จ่ายให้หน่วยงานจริง รวม 1 record ต่อ ยา + ขนาดบรรจุ ต่อกลุ่มหน่วยเบิก
 * จับคู่แถวบัญชีด้วย รหัส + lot + ชนิดรายการ + ราคา (cost-layer key) เพื่อเอาบริษัท/ขนาดบรรจุ/หน่วยย่อย
 * ไม่ตรง key → ใช้แถวบัญชี รหัส + lot เดียวกันได้เฉพาะเมื่อทุกแถวให้ บริษัท/ขนาดบรรจุ/หน่วยย่อย เหมือนกัน (ผลเดียวกัน ไม่ใช่การเดา)
 */
export function buildDistributionReport({ dispenseRows, ledgerRows, tpuRows, period, dateSend }) {
  const problems = []
  const tpus = tpuIndex(tpuRows)
  const open = (ledgerRows || []).filter(r => r.status !== 'closed').length
  if (open > 0) problems.push({ level: 'error', file: 'DISTRIBUTION', type: `งวด ${period} ยังไม่ปิด (${open} แถว)` })
  const byKey = new Map()
  const byLot = new Map()
  for (const led of ledgerRows || []) {
    byKey.set(ledgerKey(led.drug_code, led.lot, led.item_type, led.price_per_unit), led)
    const lk = `${clean(led.drug_code)}|${clean(led.lot)}`
    if (!byLot.has(lk)) byLot.set(lk, [])
    byLot.get(lk).push(led)
  }
  const sameShape = (a, b) => normCompany(a.company) === normCompany(b.company)
    && num(a.pack_size) === num(b.pack_size) && clean(a.sub_unit) === clean(b.sub_unit)

  const groups = new Map()
  for (const r of dispenseRows || []) {
    const dept = clean(r.department)
    if (NON_DISTRIBUTION_DEPTS.has(dept) || clean(r.item_type) === RECORD_ONLY || !isDrugKind(r.drug_type)) continue
    const qty = num(r.qty_out)
    if (!qty) continue
    const base = { drug_code: clean(r.drug_code), drug_name: clean(r.drug_name), lot: clean(r.lot), department: dept }

    const group = deptGroupOf(dept)
    if (!group) problems.push({ level: 'error', file: 'DISTRIBUTION', type: `หน่วยงานไม่อยู่ในตารางกลุ่มหน่วยเบิก (${dept || '-'})`, ...base })

    let led = byKey.get(ledgerKey(r.drug_code, r.lot, r.item_type, r.price_per_unit))
    if (!led) {
      const cands = byLot.get(`${clean(r.drug_code)}|${clean(r.lot)}`) || []
      if (cands.length && cands.every(c => sameShape(c, cands[0]))) led = cands[0]
    }
    if (!led) {
      problems.push({ level: 'error', file: 'DISTRIBUTION', type: `ไม่พบแถวบัญชีในงวด (${clean(r.item_type) || '-'} · ราคา ${round4(r.price_per_unit)})`, ...base })
      continue
    }
    if (!isDrugKind(led.drug_type)) continue
    const d = describe(led, tpus, problemFactory(problems, 'DISTRIBUTION', { ...base, company: normCompany(led.company) }))
    if (!group) continue

    const key = [d.code, d.tpu, d.tradeName, d.packSize, d.baseUnit, group].join('|')
    const g = groups.get(key)
    const value = qty * num(r.price_per_unit)
    if (g) { g.qty += qty; g.value += value; continue }
    groups.set(key, { d, group, qty, value })
  }

  const rows = [...groups.values()].map(g => ({
    HOSP_CODE,
    WORKING_CODE: g.d.code,
    TRADE_NAME: g.d.tradeName,
    TPUID: g.d.tpu,
    QTY_DIS: round2(g.qty),
    PACK_SIZE: g.d.packSize,
    BASE_UNIT: g.d.baseUnit,
    VALUE: round2(g.value),
    DIS_DEPT_GROUP: g.group,
    PERIOD_RPT: periodRpt(period),
    DATE_SEND: dateSend,
  }))
  rows.sort((a, b) => a.WORKING_CODE.localeCompare(b.WORKING_CODE) || a.DIS_DEPT_GROUP.localeCompare(b.DIS_DEPT_GROUP))
  return { rows, problems: dedupeProblems(problems) }
}

// ── แฟ้ม 3 RECEIPT (user ตัดสิน 15/12/2569 — CONTEXT §รายงาน 5 แฟ้ม)
// งวด = วันรับของ (receive_date) · RCV_NO = เลขที่บิล · BUY_METHOD_ID กฎร่าง รอหัวหน้า/จัดซื้อยืนยันก่อนส่งจริงครั้งแรก
// RCV_FLAG ตามสเปก: 1 ซื้อ · 2 ชดเชย/บริจาค/ของแถม · 4 ยืมยา · 9 อื่น ๆ
export const GPO_NAME = 'องค์การเภสัชกรรม' // เทียบตรงตัว — "ชุมชนเภสัชกรรม" / "โรงงานเภสัชกรรมทหาร" ไม่ใช่ GPO
const RECEIPT_KIND = {
  'การซื้อ': { flag: '1', buy: null },
  'การบริจาค': { flag: '2', buy: 97 },
  'การสนับสนุน': { flag: '2', buy: 97 },
  'การยืม': { flag: '4', buy: 99 },
  'การคืน': { flag: '4', buy: 99 },
  'แลกเปลี่ยนยา': { flag: '9', buy: 99 },
  'แลกเปลี่ยนยาหมดอายุ': { flag: '9', buy: 99 },
}
export const CO_PURCHASE_NONE = 1

/** ชนิดการรับ + บริษัท → { flag, buy } · ชนิดที่ไม่รู้จัก = null (ห้ามเดา) */
export function receiptKind(purchaseType, company) {
  const k = RECEIPT_KIND[clean(purchaseType)]
  if (!k) return null
  if (k.buy !== null) return k
  return { flag: k.flag, buy: normCompany(company) === GPO_NAME ? 38 : 32 }
}

/** exp ของ receive_logs 'DD/MM/YYYY' (ค.ศ.) → 'YYYYMMDD' · ISO ก็รับ · รูปอื่น/ว่าง → null */
export function thaiExpToText(exp) {
  const s = clean(exp)
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  if (!m) return expToText(s)
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(y, mo, 0).getDate()) return null
  return `${y}${String(mo).padStart(2, '0')}${String(d).padStart(2, '0')}`
}

/**
 * แฟ้ม 3 RECEIPT — แถวรับยาที่ receive_date อยู่ในงวด (ไม่ส่งเวชภัณฑ์มิใช่ยา)
 * ขนาดบรรจุ/หน่วยย่อย/ชนิดยา จากแถวบัญชีงวดเดียวกัน รหัส + lot (หลายแถวต้องรูปเดียวกัน แบบแฟ้ม 4)
 * บริษัท = บริษัทในบิล (supplier_current) ใช้ทั้ง VENDOR และ key TPU
 * 1 record ต่อ PK ของ DMSIC (รหัส + lot + exp + เลขบิล) — แถวซ้ำ PK ที่ราคา/ขนาดบรรจุ/บริษัท/ชนิดการรับต่างกัน = error (ส่งไปจะถูกปฏิเสธทั้งชุด)
 */
export function buildReceiptReport({ receiveRows, ledgerRows, tpuRows, taxRows, period, dateSend }) {
  const problems = []
  const tpus = tpuIndex(tpuRows)
  const taxes = new Map((taxRows || []).map(r => [normCompany(r.company), clean(r.tax_id)]))
  const byLot = new Map()
  for (const led of ledgerRows || []) {
    const lk = `${clean(led.drug_code)}|${clean(led.lot)}`
    if (!byLot.has(lk)) byLot.set(lk, [])
    byLot.get(lk).push(led)
  }
  const sameShape = (a, b) => num(a.pack_size) === num(b.pack_size) && clean(a.sub_unit) === clean(b.sub_unit)
    && clean(a.drug_type) === clean(b.drug_type)

  const groups = new Map()
  for (const r of receiveRows || []) {
    if (!isDrugKind(r.drug_type)) continue
    const company = normCompany(r.supplier_current)
    const lot = clean(r.lot)
    const base = { drug_code: clean(r.drug_code), drug_name: clean(r.drug_name), lot, company }
    const push = problemFactory(problems, 'RECEIPT', base)

    const cands = byLot.get(`${base.drug_code}|${lot}`) || []
    if (!cands.length || !cands.every(c => sameShape(c, cands[0]))) {
      push('error', cands.length ? 'แถวบัญชีของ lot นี้ขนาดบรรจุไม่ตรงกัน' : `ไม่พบ lot ในทะเบียนงวด (บิล ${clean(r.bill_number) || '-'})`)
      continue
    }
    const led = cands[0]
    if (!isDrugKind(led.drug_type)) continue
    const d = describe({ ...led, drug_code: r.drug_code, drug_name: r.drug_name, company }, tpus, push)

    if (blank(lot)) push('error', 'ไม่มี Lot')
    const exp = thaiExpToText(r.exp)
    if (!exp) push('error', 'ไม่มีวันหมดอายุ')
    if (blank(company)) push('error', 'ไม่มีบริษัท (VENDOR_NAME)')
    const taxId = taxes.get(company) || ''
    if (!blank(company) && !taxId) push('error', 'ไม่มีเลขผู้เสียภาษีบริษัท')
    const billNo = clean(r.bill_number)
    if (blank(billNo)) push('error', 'ไม่มีเลขที่บิล (RCV_NO)')
    const rcvDate = expToText(r.receive_date)
    if (!rcvDate) push('error', 'ไม่มีวันรับของ')
    const kind = receiptKind(r.purchase_type, company)
    if (!kind) push('error', `ชนิดการรับยังไม่มีในตาราง (${clean(r.purchase_type) || '-'})`)
    const qty = num(r.qty_received)
    if (!(qty > 0)) push('error', 'จำนวนรับเป็น 0')
    else if (!isInt(round4(qty))) push('error', `จำนวนรับเป็นทศนิยม (${round4(qty)})`)
    const price = round4(r.price_per_unit)
    if (!(price > 0)) push('error', 'ราคาเป็น 0 (ของบริจาค/แถมต้องใส่ราคาขาย)')
    if (clean(r.receive_status) === 'รอตรวจรับ') push('warn', 'ยังไม่ตรวจรับ')

    const key = [d.code, lot, exp || clean(r.exp), billNo].join('|')
    const shape = [d.packSize, price, company, kind?.flag, kind?.buy].join('|')
    const g = groups.get(key)
    if (g) {
      if (g.shape !== shape) push('error', 'บิลเดียวกันมี lot ซ้ำแต่ราคา/บริษัท/ชนิดการรับต่างกัน')
      else g.qty += qty
      continue
    }
    groups.set(key, {
      shape, d, lot, exp, taxId, billNo, rcvDate, kind, qty, price, drugName: clean(r.drug_name),
      po: clean(r.po_number),
    })
  }

  const rows = [...groups.values()].map(g => {
    const qty = round4(g.qty)
    // สเปกแฟ้ม 3 ข้อ 11: TOTAL_VALUE = QTY_RCV × PACK_COST (ราคาที่ปัด 2 ตำแหน่งแล้ว ไม่ใช่ราคาจริงในชีท)
    const packCost = round2(g.price)
    return {
      HOSP_CODE,
      WORKING_CODE: g.d.code,
      TRADE_NAME: g.d.tradeName,
      TPUID: g.d.tpu,
      VENDOR_NAME: g.d.company,
      VENDOR_TAX_ID: g.taxId,
      QTY_RCV: qty,
      PACK_SIZE: g.d.packSize,
      BASE_UNIT: g.d.baseUnit,
      PACK_COST: packCost,
      TOTAL_VALUE: round2(qty * packCost),
      LOT_NO: g.lot,
      EXPIRE_DATE: g.exp || '',
      RCV_NO: g.billNo,
      PO_NO: blank(g.po) ? '' : g.po,
      CNT_NO: '',
      DATE_RCV: g.rcvDate || '',
      BUY_METHOD_ID: g.kind?.buy ?? 0,
      CO_PURCHASE_ID: CO_PURCHASE_NONE,
      RCV_FLAG: g.kind?.flag ?? '',
      PERIOD_RPT: periodRpt(period),
      DATE_SEND: dateSend,
    }
  })
  rows.sort((a, b) => a.DATE_RCV.localeCompare(b.DATE_RCV) || a.RCV_NO.localeCompare(b.RCV_NO) || a.WORKING_CODE.localeCompare(b.WORKING_CODE))
  return { rows, problems: dedupeProblems(problems) }
}

// ── ไฟล์ส่ง PharSend (แกะโปรแกรม V1.3 14/12/2569 — Desktop\ยอดคงคลัง\INVS\06_โปรแกรมส่ง_PharSend\_PharSend_ทำงานอย่างไร.md)
// อ่านชีทแรก · หัวคอลัมน์ต้องตรงชื่อเป๊ะ · ฟิลด์ String อ่านด้วย GetText() → เซลล์ตัวเลขในคอลัมน์ข้อความ = "ประเภทข้อมูลไม่ตรงกับแฟ้มมาตรฐาน"
// Int32 ทศนิยมถูกปัดเงียบ · เซลล์ Int32 ว่าง = 0 เงียบ → จึงต้องเป็น problem error ในตัวคำนวณ ไม่ใช่ปล่อยให้โปรแกรมปัด
export const INVENTORY_COLS = ['HOSP_CODE', 'WORKING_CODE', 'TRADE_NAME', 'TPUID', 'VENDOR_NAME', 'VENDOR_TAX_ID', 'QTY_ONHAND',
  'PACK_SIZE', 'BASE_UNIT', 'PACK_COST', 'VALUE_ONHAND', 'LOT_NO', 'EXPIRE_DATE', 'DATE_ONHAND', 'DATE_SEND']
export const DISTRIBUTION_COLS = ['HOSP_CODE', 'WORKING_CODE', 'TRADE_NAME', 'TPUID', 'QTY_DIS', 'PACK_SIZE', 'BASE_UNIT', 'VALUE',
  'DIS_DEPT_GROUP', 'PERIOD_RPT', 'DATE_SEND']
export const RECEIPT_COLS = ['HOSP_CODE', 'WORKING_CODE', 'TRADE_NAME', 'TPUID', 'VENDOR_NAME', 'VENDOR_TAX_ID', 'QTY_RCV', 'PACK_SIZE',
  'BASE_UNIT', 'PACK_COST', 'TOTAL_VALUE', 'LOT_NO', 'EXPIRE_DATE', 'RCV_NO', 'PO_NO', 'CNT_NO', 'DATE_RCV', 'BUY_METHOD_ID',
  'CO_PURCHASE_ID', 'RCV_FLAG', 'PERIOD_RPT', 'DATE_SEND']
export const DMSIC_COLS = { INVENTORY: INVENTORY_COLS, DISTRIBUTION: DISTRIBUTION_COLS, RECEIPT: RECEIPT_COLS }
const NUMBER_FIELDS = new Set(['QTY_ONHAND', 'PACK_SIZE', 'PACK_COST', 'VALUE_ONHAND', 'QTY_DIS', 'VALUE',
  'QTY_RCV', 'TOTAL_VALUE', 'BUY_METHOD_ID', 'CO_PURCHASE_ID'])

/** แถวรายงาน → array-of-arrays สำหรับชีทแรก: หัว = ชื่อฟิลด์ · ฟิลด์ตัวเลขเป็น number · ที่เหลือเป็น string เสมอ (เซลล์ข้อความ) */
export function dmsicSheetRows(rows, cols, dateSend) {
  return [cols, ...(rows || []).map(r => cols.map(c => {
    const v = c === 'DATE_SEND' && dateSend ? dateSend : r[c]
    return NUMBER_FIELDS.has(c) ? num(v) : String(v ?? '')
  }))]
}

/** 'YYYYMMDDHHMMSS' → 'ว.ด.ปป' (พ.ศ. 2 หลัก) สำหรับชื่อไฟล์ — ตามชื่อไฟล์ที่สคริปต์เดิมออก */
export function sendStamp(dateSend) {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(dateSend))
  return m ? `${Number(m[3])}.${Number(m[2])}.${(Number(m[1]) + 543) % 100}` : ''
}

const FILE_NAME = { INVENTORY: '5.Inventory', DISTRIBUTION: '4.Distribution', RECEIPT: '3.Receipt' }
const VALUE_KEY = { INVENTORY: 'VALUE_ONHAND', DISTRIBUTION: 'VALUE', RECEIPT: 'TOTAL_VALUE' }

/** แถวรายงาน → body ของ API DMSIC `{ contents: [...] }` — ชนิดเดียวกับไฟล์ PharSend (ตัวเลขเป็น number · ที่เหลือ string) */
export function dmsicPayload(rows, cols, dateSend) {
  const [head, ...body] = dmsicSheetRows(rows, cols, dateSend)
  return { contents: body.map(r => Object.fromEntries(head.map((c, i) => [c, r[i]]))) }
}

/** ชื่อไฟล์ส่ง — 5.Inventory_งวด2026-12_ออก5.1.70.xlsx / 4.Distribution_… / 3.Receipt_… */
export function dmsicFileName(file, period, dateSend) {
  const name = FILE_NAME[file] || FILE_NAME.INVENTORY
  return `${name}_งวด${period}_ออก${sendStamp(dateSend)}.xlsx`
}

/** สรุปยอดของไฟล์ที่จะส่ง */
export function dmsicTotals(file, rows) {
  const valueKey = VALUE_KEY[file] || VALUE_KEY.INVENTORY
  const list = rows || []
  const sum = (rs) => round2(rs.reduce((s, r) => s + num(r[valueKey]), 0))
  const tpu99Rows = list.filter(r => r.TPUID === TPU_NOT_FOUND)
  return {
    rows: list.length,
    value: sum(list),
    tpu99: tpu99Rows.length,
    tpu99Value: sum(tpu99Rows),
    codes: new Set(list.map(r => r.WORKING_CODE)).size,
    deptGroups: file === 'DISTRIBUTION' ? new Set(list.map(r => r.DIS_DEPT_GROUP).filter(Boolean)).size : 0,
  }
}

/** ประเภทปัญหาไม่รวมรายละเอียดในวงเล็บท้าย — "หน่วยงานไม่อยู่ใน…(ห้องผ่าตัด)" → "หน่วยงานไม่อยู่ใน…" */
export const problemCategory = (type) => clean(type).replace(/\s*\([^()]*\)$/, '')

/** รายละเอียดในวงเล็บท้าย — "เทียบ BASE_UNIT ไม่ได้ (หน่วยย่อย "เม็ด")" → 'หน่วยย่อย "เม็ด"' */
export const problemDetail = (type) => (/\(([^()]*)\)$/.exec(clean(type)) || [])[1] || ''

// หัวกลุ่มภาษาคน + สิ่งที่ต้องทำ (ui-style-guide §7 ห้ามใช้ข้อความดิบเป็นหัวข้อ) — จับด้วยคำขึ้นต้นของ category
const PROBLEM_HELP = [
  ['เทียบ BASE_UNIT ไม่ได้', 'ไม่รู้หน่วยนับมาตรฐาน (BASE_UNIT)', 'มี TPU: เติมหน่วยนับในตาราง TPU · ไม่มี TPU: แจ้งผู้ดูแลระบบเพิ่มรหัสยาในตารางหน่วยนับ'],
  ['ไม่มีเลขผู้เสียภาษีบริษัท', 'บริษัทยังไม่มีเลขผู้เสียภาษี', 'ขอเลขจากใบกำกับภาษี แล้วเติมตารางเลขภาษีบริษัท'],
  ['ไม่มี Lot', 'ไม่มีเลข Lot', 'แก้ Lot ใน Master แล้วนำเข้างวดใหม่'],
  ['ไม่มีบริษัท', 'ไม่มีชื่อบริษัท', 'แก้บริษัทใน Master แล้วนำเข้างวดใหม่'],
  ['ไม่มีวันหมดอายุ', 'ไม่มีวันหมดอายุ', 'แก้วันหมดอายุใน Master แล้วนำเข้างวดใหม่'],
  ['ไม่มี PACK_SIZE', 'ไม่มีขนาดบรรจุ', 'แก้ขนาดบรรจุใน Master แล้วนำเข้างวดใหม่'],
  ['PACK_SIZE เป็นทศนิยม', 'ขนาดบรรจุเป็นทศนิยม', 'แก้ขนาดบรรจุใน Master เป็นจำนวนเต็ม (PharSend ปัดเศษทิ้ง)'],
  ['ยอดคงคลังเป็นทศนิยม', 'ยอดคงคลังเป็นทศนิยม', 'ตรวจยอดคงเหลือใน Master (PharSend ปัดเศษทิ้ง)'],
  ['งวด ', 'งวดยังไม่ปิด', 'ล็อกงวดก่อนออกไฟล์ส่งจริง'],
  ['หน่วยงานไม่อยู่ในตารางกลุ่มหน่วยเบิก', 'หน่วยงานยังไม่มีกลุ่มหน่วยเบิก', 'แจ้งผู้ดูแลระบบเพิ่มหน่วยงานในตารางกลุ่มหน่วยเบิก'],
  ['ไม่พบแถวบัญชีในงวด', 'แถวเบิกไม่ตรงทะเบียนคงคลัง', 'ตรวจชนิดรายการ/ราคาของแถวเบิกกับ Master'],
  ['ไม่พบ TPU', 'ไม่พบรหัส TPU — ส่งเป็น 99', 'ส่งได้ · ขอเอกสาร (บิล/COA) จากบริษัทแล้วเติมตาราง TPU'],
  ['ไม่พบ lot ในทะเบียนงวด', 'lot ยังไม่อยู่ในทะเบียนงวดนี้', 'Master นับบิลนี้เป็นเดือนอื่น — ตรวจวันรับของในชีทรับยา หรือส่งหลังนำเข้างวดถัดไป'],
  ['แถวบัญชีของ lot นี้ขนาดบรรจุไม่ตรงกัน', 'lot เดียวกันมีหลายขนาดบรรจุ', 'แก้ขนาดบรรจุ/หน่วยย่อยใน Master ให้ตรงกัน'],
  ['ไม่มีเลขที่บิล', 'ไม่มีเลขที่บิล', 'แก้เลขที่บิลในชีทรับยา แล้วนำเข้าใหม่'],
  ['ไม่มีวันรับของ', 'ไม่มีวันรับของ', 'แก้วันที่รับในชีทรับยา แล้วนำเข้าใหม่'],
  ['ชนิดการรับยังไม่มีในตาราง', 'ชนิดการรับยังไม่มีรหัส DMSIC', 'แจ้งผู้ดูแลระบบเพิ่มชนิดการรับในตาราง RCV_FLAG/BUY_METHOD'],
  ['จำนวนรับเป็น 0', 'จำนวนรับเป็น 0', 'แก้จำนวนในชีทรับยา'],
  ['จำนวนรับเป็นทศนิยม', 'จำนวนรับเป็นทศนิยม', 'แก้จำนวนในชีทรับยาเป็นจำนวนเต็ม (DMSIC รับจำนวนเต็ม)'],
  ['ราคาเป็น 0', 'ราคาเป็น 0', 'ใส่ราคาขายของผู้จำหน่ายในชีทรับยา (สเปกห้ามราคา 0)'],
  ['บิลเดียวกันมี lot ซ้ำ', 'บิลเดียวกันมี lot ซ้ำแต่ราคาต่างกัน', 'ตรวจบิลในชีทรับยา — DMSIC ห้ามรหัส+lot+exp+บิลซ้ำ'],
  ['ยังไม่ตรวจรับ', 'บิลยังไม่ตรวจรับ', 'ส่งได้ · ตามผู้ตรวจรับ'],
]
/** category → { title, action } · ไม่รู้จัก = ใช้ category เป็นหัวข้อ */
export function problemHelp(category) {
  const h = PROBLEM_HELP.find(([prefix]) => clean(category).startsWith(prefix))
  return h ? { title: h[1], action: h[2] } : { title: clean(category), action: '' }
}

/** problems → กลุ่มตามระดับ + ประเภท · ต้องแก้ก่อนส่งขึ้นก่อน แล้วเรียงจำนวนมากก่อน */
export function groupProblems(problems) {
  const map = new Map()
  for (const p of problems || []) {
    const category = problemCategory(p.type)
    const k = `${p.level}|${category}`
    if (!map.has(k)) map.set(k, { key: k, level: p.level, category, ...problemHelp(category), items: [] })
    map.get(k).items.push(p)
  }
  return [...map.values()].sort((a, b) =>
    (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1) || b.items.length - a.items.length || a.category.localeCompare(b.category, 'th'))
}

const LEVEL_TH = { error: 'ต้องแก้ก่อนส่ง', warn: 'เตือน (ส่งได้)' }
export const problemLevelLabel = (level) => LEVEL_TH[level] || level

/** รายการปัญหา → array-of-arrays (ไฟล์ปัญหาแยก ไม่ใช่ไฟล์ส่ง) */
export function dmsicProblemRows(problems) {
  const head = ['ระดับ', 'ปัญหา', 'รหัส', 'รายการยา', 'Lot', 'บริษัท', 'หน่วยงาน', 'จำนวนแถว']
  const body = groupProblems(problems).flatMap(g => g.items.map(p => [
    problemLevelLabel(p.level), clean(p.type), clean(p.drug_code), clean(p.drug_name), clean(p.lot), clean(p.company), clean(p.department), p.count || 1,
  ]))
  return [head, ...body]
}

const fmt2 = (v) => num(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const FILE_TH = { INVENTORY: 'แฟ้ม 5 คงคลัง (INVENTORY)', DISTRIBUTION: 'แฟ้ม 4 การจ่าย (DISTRIBUTION)', RECEIPT: 'แฟ้ม 3 รับยา (RECEIPT)' }

/** ข้อความไลน์สรุปก่อนส่ง (ให้หัวหน้าดู) — บรรทัด 1 หัวเรื่อง · บรรทัด 2 ยอด · ต่อด้วยปัญหาตามกลุ่ม */
export function dmsicLineText({ file, periodText, rows, problems }) {
  const t = dmsicTotals(file, rows)
  const groups = groupProblems(problems)
  const lines = [
    `รายงาน 5 แฟ้ม DMSIC — ${FILE_TH[file] || file} งวด ${periodText}`,
    `${t.rows.toLocaleString('en-US')} แถว · มูลค่า ${fmt2(t.value)} บาท · TPU 99 = ${t.tpu99} แถว`,
  ]
  for (const level of ['error', 'warn']) {
    const gs = groups.filter(g => g.level === level)
    if (!gs.length) continue
    lines.push('', `${problemLevelLabel(level)} ${gs.reduce((s, g) => s + g.items.length, 0)} รายการ`)
    for (const g of gs) lines.push(`- ${g.title} ${g.items.length}`)
  }
  if (!groups.length) lines.push('', 'ไม่มีปัญหา พร้อมส่ง')
  return lines.join('\n')
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

/** ใบพิมพ์รายการปัญหา (HTML เต็มหน้า → openPrintView) */
export function dmsicProblemsHtml({ file, periodText, rows, problems, hospitalName = '' }) {
  const t = dmsicTotals(file, rows)
  const groups = groupProblems(problems)
  const body = groups.map(g => `<tr class="grp"><td colspan="5">${esc(problemLevelLabel(g.level))} · ${esc(g.title)} (${g.items.length})${g.action ? `<span class="sm">${esc(g.action)}</span>` : ''}</td></tr>`
    + g.items.map(p => `<tr><td>${esc(p.drug_code)}</td><td>${esc(p.drug_name)}<span class="sm">${esc(p.type)}</span></td><td>${esc(p.lot)}</td><td>${esc(p.company || p.department)}</td><td class="r">${p.count || 1}</td></tr>`).join('')).join('')
  const title = `รายการปัญหา ${FILE_TH[file] || file} งวด ${periodText}`
  return `<!DOCTYPE html><html lang="th"><head>
<meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Sarabun', sans-serif; font-size: 13px; color: #1e293b; background: #fff; padding: 14px 20px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @page { size: A4 portrait; margin: 10mm; }
  h1 { font-size: 18px; font-weight: 700; text-align: center; }
  .sub { text-align: center; font-size: 12.5px; color: #334155; margin: 2px 0 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th { background: #e2e8f0; padding: 5px; border: 1px solid #000; font-size: 12.5px; }
  td { padding: 4px 6px; border: 1px solid #64748b; vertical-align: top; overflow-wrap: anywhere; }
  td.r { text-align: right; } .sm { display: block; font-size: 11px; color: #475569; }
  tr.grp td { background: #f1f5f9; font-weight: 700; border: 1px solid #000; }
  col.w-code { width: 70px; } col.w-lot { width: 90px; } col.w-co { width: 170px; } col.w-n { width: 40px; }
  @media print { body { padding: 0; } thead { display: table-header-group; } tr { page-break-inside: avoid; } }
</style></head><body>
<h1>${esc(title)}</h1>
<div class="sub">${esc(hospitalName)} · ${t.rows.toLocaleString('en-US')} แถว · มูลค่า ${fmt2(t.value)} บาท · TPU 99 = ${t.tpu99} แถว</div>
<table><colgroup><col class="w-code"/><col/><col class="w-lot"/><col class="w-co"/><col class="w-n"/></colgroup>
<thead><tr><th>รหัส</th><th>รายการยา · ปัญหา</th><th>Lot</th><th>บริษัท / หน่วยงาน</th><th>แถว</th></tr></thead>
<tbody>${body || '<tr><td colspan="5">ไม่มีปัญหา พร้อมส่ง</td></tr>'}</tbody></table>
</body></html>`
}

// problem ซ้ำ (แถวเบิกหลายแถวของยา/lot เดียวกันชนปัญหาเดียวกัน) → แสดงครั้งเดียว พร้อมจำนวนครั้ง
function dedupeProblems(list) {
  const map = new Map()
  for (const p of list) {
    const k = [p.level, p.file, p.type, p.drug_code, p.lot, p.company, p.department].join('|')
    const cur = map.get(k)
    if (cur) cur.count++
    else map.set(k, { ...p, count: 1 })
  }
  return [...map.values()]
}
