// returnPlan.js — ยาต้องเปลี่ยนคืนบริษัท (ใกล้หมดอายุและเรทใช้ไม่ทัน) · pure ไม่ import supabase → npm run test:returnplan
// แบบเดียวกับไฟล์ Excel ที่ส่งหัวหน้า 29/12/2569 (user สั่งทำในแอป) — การ์ด 8 ใน ReportsHubApp · พิมพ์/Excel ใน returnPlanExport.js
//
// เรท/เดือน = เบิกใช้จริง 12 เดือนล่าสุด ÷ 12 (isRealUsage ตัวเดียวกับยาไม่เคลื่อนไหว) แปลงเป็นหน่วยย่อย
// ใช้ไม่ทัน = คงเหลือ − เรท × เวลาที่เหลือ โดยใช้ lot ที่หมดอายุก่อนก่อนเสมอ (FEFO)
import { buildLotReturnPolicies, parseExpDate, parseUnitFactor, policyCategory, returnPolicyLabel, qtyWithUnit } from './drugProfile.js'
import { isRealUsage, drugKey } from './deadStock.js'
import { SWAP_ACTION_STATUS } from './swapReturnView.js'
import { fmtBaht, fmtInt } from './headReports.js'
import { shortCompany } from '../../supabase/functions/_shared/dailySummary.js'

export const NEAR_DAYS = 365          // หมดอายุภายใน 1 ปี = เข้ารายงานเมื่อใช้ไม่ทัน
export const FAR_DAYS = 548           // 1 ปี – 1 ปี 6 เดือน = เข้าเมื่อเหลือเกือบครึ่งขึ้นไป
export const FAR_LEFT_RATIO = 0.45
export const MIN_LEFT = 0.5           // ใช้ไม่ทันไม่ถึงครึ่งหน่วยบรรจุ = ถือว่าใช้ทัน
export const ASSUMED_NOTICE_MONTHS = 6 // บริษัทที่ยังไม่มีนโยบาย: เผื่อกรณีให้แจ้งก่อน 6 เดือน (ไม่ใช่เงื่อนไขจริงของบริษัท)
export const URGENT_DEADLINE_DAYS = 90
export const URGENT_ASK_DAYS = 30
export const NEW_RECEIVE_DAYS = 90    // เพิ่งรับเข้า = เรท 12 เดือนอาจต่ำกว่าที่จะใช้จริง
const DAYS_PER_MONTH = 30.4

export const PLAN_GROUPS = [
  { key: 'ask', title: 'ต้องแจ้งหรือถามบริษัท', hint: 'แจ้งภายในกำหนด หรือถามนโยบายถ้ายังไม่มี' },
  { key: 'waiting', title: 'แจ้งแล้ว รอบริษัท', hint: 'ตามสถานะที่กดไว้ในรายการต้องเปลี่ยน/คืนบริษัท' },
  { key: 'after', title: 'คืนได้หลังหมดอายุ เก็บไว้ก่อน', hint: 'ยังไม่ต้องแจ้งบริษัท' },
  { key: 'none', title: 'คืนบริษัทไม่ได้', hint: 'เร่งใช้ก่อนหมดอายุ' },
]

export const PLAN_EXPLAIN = [
  `เข้ารายงานเมื่อคาดว่าใช้ไม่ทัน: หมดอายุภายใน 1 ปี หรือหมดอายุใน 1 ปี ถึง 1 ปี 6 เดือนและคาดว่าเหลือเกือบครึ่งขึ้นไป`,
  'คาดว่าใช้ไม่ทัน = คงเหลือ − (เบิกเฉลี่ย 12 เดือน × เวลาที่เหลือก่อนหมดอายุ) เรียงใช้ lot ที่หมดอายุก่อน',
  'เบิกเฉลี่ยไม่นับ: เบิกยาหมดอายุ · เบิกแลกเปลี่ยนคืน · คืนยา · ให้ รพ.อื่นหรือบริษัทยืม',
  `ด่วน = เหลือไม่เกิน ${URGENT_DEADLINE_DAYS} วันก่อนพ้นกำหนดแจ้ง · บริษัทที่ยังไม่มีนโยบาย คิดเผื่อว่าต้องแจ้งก่อนหมดอายุ ${ASSUMED_NOTICE_MONTHS} เดือน และเหลือไม่เกิน ${URGENT_ASK_DAYS} วัน`,
  'ไม่รวม: ยาเสพติด · ยาสนับสนุน/บริจาค/โครงการ · lot ที่หมดอายุแล้ว · ของที่ห้องยา (นับเฉพาะในคลัง)',
]

const s = (v) => String(v ?? '').trim()
const num = (v) => parseFloat(String(v ?? '').replace(/,/g, '')) || 0
const round2 = (n) => Math.round(n * 100) / 100
const pad = (n) => String(n).padStart(2, '0')
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** Date → "DD/MM/YYYY" พ.ศ. · null → "-" */
export const planDate = (d) => (d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear() + 543}` : '-')
const isoDate = (iso) => { const m = s(iso).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null }
const dayDiff = (a, b) => Math.round((a - b) / 86400000)
// ลบเดือนแบบไม่ล้นเดือน (31 ส.ค. − 6 เดือน = 28 ก.พ. ไม่ใช่ 3 มี.ค.)
const minusMonths = (d, n) => {
  const last = new Date(d.getFullYear(), d.getMonth() - n + 1, 0).getDate()
  return new Date(d.getFullYear(), d.getMonth() - n, Math.min(d.getDate(), last))
}

const SUPPORTED = /(สนับสนุน|บริจาค|โครงการ)/
const isSupported = (r) => SUPPORTED.test(s(r.item_type)) || s(r.type) === 'Herb_สสจ'

// บางบิลพิมพ์ "จํากัด" (นิคหิต+อา) — แปลงเป็นสระอำก่อน ไม่งั้นตัดคำไม่ออก
export const planCompany = (name) => shortCompany(s(name).replace(/\u0E4D\u0E32/g, '\u0E33'))

/**
 * @param inventoryRows  แถว inventory (fetchDeadStockData)
 * @param policyLines    buildCompanyPolicyIndex(...).lines — ต่อกับ lot ด้วย code|lot|exp|unit ชุดเดียวกัน
 * @param dispenses      ทุกแถวเบิก [{ drug_code, drug_name, drug_unit, dispense_date, department, qty_out }]
 * @param receiveRows    แถวรับ (fetchDeadStockData) → วันรับล่าสุดของ lot + บริษัทของ lot ที่ไม่มีบิลในแอป
 * @param companyPolicies ตารางนโยบายบริษัท (fetchDeadStockData)
 * @param actionFor      (code, lot, company) → แถว swap_return_action หรือ null
 * @returns { asOf, groups: [{ key, title, hint, rows, value, noPrice }], urgent, top, totals }
 */
export function buildReturnPlan({ inventoryRows = [], policyLines = [], dispenses = [], receiveRows = [], companyPolicies = {}, actionFor = () => null, today = new Date() }) {
  const t0 = new Date(today); t0.setHours(0, 0, 0, 0)
  const from = isoOf(new Date(t0.getFullYear() - 1, t0.getMonth(), t0.getDate()))
  const to = isoOf(t0)

  // เรทและวันเบิกล่าสุด: ยา + หน่วยย่อย (เม็ด/ขวด) — รหัสเดียวกันคนละหน่วยย่อยบวกกันไม่ได้
  const rateKey = (code, name, unit) => `${drugKey(code, name)}|${parseUnitFactor(unit).base.toLowerCase()}`
  const used = new Map(), lastUse = new Map()
  for (const d of dispenses) {
    const q = num(d.qty_out)
    const iso = s(d.dispense_date).slice(0, 10)
    if (!(q > 0) || !iso || !isRealUsage(d.department)) continue
    const k = rateKey(d.drug_code, d.drug_name, d.drug_unit)
    if (iso > from && iso <= to) used.set(k, (used.get(k) || 0) + q * parseUnitFactor(d.drug_unit).factor)
    if (!lastUse.has(k) || iso > lastUse.get(k)) lastUse.set(k, iso)
  }
  const lk = (code, lot) => `${s(code)}|${s(lot)}`.toLowerCase()
  const received = new Map()
  for (const r of receiveRows) {
    const iso = s(r.receive_date).slice(0, 10), k = lk(r.drug_code, r.lot)
    if (iso && (!received.has(k) || iso > received.get(k))) received.set(k, iso)
  }
  const policies = new Map(policyLines.map(l => [l.key, l.returnPolicy]))
  const inferred = inferPolicies(policyLines, receiveRows, companyPolicies, t0)

  // รวมแถว lot เดียวกัน · ของสนับสนุนแยกบรรทัด (ร่วมคิดการใช้ แต่ไม่ขึ้นรายงาน)
  const drugs = new Map()
  for (const r of inventoryRows) {
    const qty = num(r.qty)
    const exp = parseExpDate(r.exp)
    if (!(qty > 0) || !exp) continue
    const k = rateKey(r.code, r.name, r.unit)
    if (!drugs.has(k)) drugs.set(k, new Map())
    const supported = isSupported(r)
    const policyKey = [r.code, r.lot, exp.getTime(), r.unit].join('|')
    const lots = drugs.get(k), id = `${policyKey}|${supported}`
    const factor = parseUnitFactor(r.unit).factor
    let l = lots.get(id)
    if (!l) {
      l = { id, policyKey, code: s(r.code), name: s(r.name), type: s(r.type), unit: s(r.unit), lot: s(r.lot), exp, factor, supported,
        qty: 0, base: 0, priced: 0, value: 0, excluded: false, pending: false }
      lots.set(id, l)
    }
    l.qty += qty
    l.base += qty * factor
    if (num(r.price) > 0) { l.priced += qty; l.value += qty * num(r.price) }
    l.excluded ||= s(r.receive_status).includes('ตัดออก')
    l.pending ||= s(r.receive_status).includes('รอตรวจรับ')
  }

  const rows = []
  for (const [k, lotMap] of drugs) {
    const lots = [...lotMap.values()].sort((a, b) => a.exp - b.exp || a.lot.localeCompare(b.lot))
    const perMonth = (used.get(k) || 0) / 12
    const usable = lots.filter(l => l.exp > t0).length // lot หมดอายุแล้วไม่ใช่ของสำรอง
    let have = 0, gone = 0
    for (const l of lots) {
      const days = dayDiff(l.exp, t0)
      have += l.base
      const leftBase = Math.max(0, Math.min(l.base, have - gone - perMonth * Math.max(days, 0) / DAYS_PER_MONTH))
      gone += leftBase
      const left = leftBase / l.factor
      if (l.supported || l.type === 'Narcotic' || days <= 0 || left < MIN_LEFT) continue
      if (!(days <= NEAR_DAYS || (days <= FAR_DAYS && left >= FAR_LEFT_RATIO * l.qty))) continue
      rows.push(describe({
        ...l, qty: round2(l.qty), days, left, used12: (used.get(k) || 0) / l.factor,
        price: l.priced ? l.value / l.priced : null, lastUse: isoDate(lastUse.get(k)),
        receivedOn: isoDate(received.get(lk(l.code, l.lot))), onlyLot: usable === 1, rp: inferred.get(l.policyKey) || policies.get(l.policyKey) || null, inferred: inferred.has(l.policyKey),
      }, actionFor, t0))
    }
  }

  rows.sort((a, b) => (b.urgent - a.urgent) || (a.exp - b.exp) || a.name.localeCompare(b.name))
  const groups = PLAN_GROUPS.map(g => {
    const list = rows.filter(r => r.group === g.key)
    return { ...g, rows: list, value: round2(list.reduce((n, r) => n + (r.leftValue || 0), 0)), noPrice: list.filter(r => r.leftValue == null).length }
  })
  const ask = groups[0].rows
  return {
    asOf: planDate(t0), groups, urgent: ask.filter(r => r.urgent),
    top: ask.reduce((m, r) => ((r.leftValue || 0) > (m?.leftValue || 0) ? r : m), null),
    totals: { lots: rows.length, value: round2(rows.reduce((n, r) => n + (r.leftValue || 0), 0)) },
  }
}

// lot ยอดยกมา (รับก่อนมีข้อมูลในแอป) ไม่มีบิล → ถ้ายานี้เคยรับจากบริษัทเดียวตลอด ใช้นโยบายจากบิล lot ล่าสุดของยานั้นแทน
// นโยบายที่นับจากวันรับใช้แทนกันไม่ได้ (คนละวันรับ) → รู้แค่บริษัท
function inferPolicies(lines, receiveRows, companyPolicies, today) {
  const out = new Map()
  const missing = lines.filter(l => l.returnPolicy.status === 'no_company' && !l.returnPolicy.ambiguous && s(l.code) && s(l.code) !== '-')
  if (!missing.length) return out
  const byCode = new Map()
  for (const r of receiveRows) {
    const code = s(r.drug_code), co = s(r.supplier_current)
    if (!co || co === '-') continue
    const e = byCode.get(code) || { companies: new Set(), row: r }
    e.companies.add(co)
    if (s(r.receive_date) > s(e.row.receive_date)) e.row = r
    byCode.set(code, e)
  }
  const found = missing.map(l => ({ l, e: byCode.get(s(l.code)) })).filter(x => x.e?.companies.size === 1)
  const rps = buildLotReturnPolicies({ lots: found.map(({ l, e }) => ({ code: l.code, lot: e.row.lot, expDate: l.expDate })), receiveRows, companyPolicies, today })
  found.forEach(({ l }, i) => {
    const rp = rps[i]
    if (!rp.company) return
    out.set(l.key, /^receive_/.test(rp.shape || '') ? { company: rp.company, status: 'review', shape: null } : rp)
  })
  return out
}

// กลุ่ม + นโยบายภาษาคน + สิ่งที่ต้องทำ
function describe(r, actionFor, t0) {
  const rp = r.rp
  const company = rp?.company || ''
  const action = company ? actionFor(r.code, r.lot, company) : null
  const label = returnPolicyLabel(rp)
  const cat = policyCategory(rp)
  const notified = ['notified', 'sent', 'accepted'].includes(action?.status)
  const overdue = label?.tone === 'red'
  const group = notified ? 'waiting'
    : action?.status === 'no_return' || cat.key === 'no_return' || overdue ? 'none'
    : rp?.shape === 'after_exp' ? 'after' : 'ask'

  const policy = rp?.ambiguous ? 'lot นี้รับจากหลายบริษัท ต้องเช็กบิล'
    : !company ? 'ไม่พบบิลของ lot นี้'
    : cat.key === 'none' ? 'ยังไม่มีนโยบายของบริษัท'
    : cat.key === 'review' ? 'เงื่อนไขแล้วแต่รายการ ต้องเช็กเอกสาร'
    : cat.key === 'no_return' ? 'บริษัทไม่รับคืน'
    : cat.title.replace(/^เปลี่ยนคืนได้ตามเงื่อนไข — /, '')

  const policyShown = r.inferred ? `${policy} (อ้างบิล lot อื่นของยานี้ ต้องยืนยัน)` : policy

  const unknown = group === 'ask' && !rp?.deadline
  const actBy = group !== 'ask' ? null : unknown ? minusMonths(r.exp, ASSUMED_NOTICE_MONTHS) : rp.deadline
  const actDays = actBy ? dayDiff(actBy, t0) : null
  const urgent = actDays != null && actDays <= (unknown ? URGENT_ASK_DAYS : URGENT_DEADLINE_DAYS)

  let todo
  if (group === 'waiting') todo = `${SWAP_ACTION_STATUS[action.status]}${action.action_date ? ` ${planDate(isoDate(action.action_date))}` : ''}${action.note ? ` · ${s(action.note)}` : ''}`
  else if (group === 'after') todo = `หมดอายุแล้วส่งคืน ตั้งแต่ ${planDate(r.exp)}${rp.afterExpMonths != null ? ` ภายใน ${rp.afterExpMonths} เดือน` : ''}`
  else if (group === 'none') todo = action?.status === 'no_return' ? 'คลังบันทึกไว้ว่าไม่คืน · เร่งใช้ก่อนหมดอายุ' : overdue ? 'พ้นกำหนดคืนแล้ว · เร่งใช้ก่อนหมดอายุ' : 'เร่งใช้ก่อนหมดอายุ'
  else if (!unknown) todo = `แจ้งบริษัทภายใน ${planDate(actBy)}${rp.percent != null && rp.percent < 100 ? ` ได้คืน ${rp.percent}%` : ''}`
  else {
    const ask = !company ? 'หาบริษัทจากบิล แล้วถามนโยบาย' : cat.key === 'review' ? 'เช็กเอกสารหรือถามบริษัท' : 'ถามนโยบายบริษัท'
    todo = actDays < 0 ? `${ask}ทันที เหลืออายุ ${fmtInt(r.days)} วัน` : `${ask} · ถ้าต้องแจ้งก่อน ${ASSUMED_NOTICE_MONTHS} เดือน จะครบ ${planDate(actBy)}`
  }

  if (group === 'ask' && r.inferred) todo += ' · ยืนยันบริษัทจากบิลก่อน'

  const tags = [
    r.excluded && 'ยาตัดออกจากบัญชี',
    r.pending && 'รอตรวจรับ',
    r.receivedOn && dayDiff(t0, r.receivedOn) <= NEW_RECEIVE_DAYS && `เพิ่งรับเข้า ${planDate(r.receivedOn)}`,
    r.onlyLot && r.used12 > 0 && 'มี lot เดียว ต้องมีของใหม่ก่อนหมดอายุ',
  ].filter(Boolean)

  const left = round2(r.left)
  // มูลค่าคิดจากจำนวนที่แสดง (ปัดเป็นหน่วยเต็ม) ให้คนอ่านคูณเองแล้วตรง
  const units = leftUnits(r)
  return {
    id: r.id, code: r.code, name: r.name, lot: r.lot || '-', unit: r.unit, exp: r.exp, days: r.days, qty: r.qty,
    used12: round2(r.used12), lastUse: r.lastUse, left, leftValue: r.price == null ? null : round2(units * r.price),
    company: company ? planCompany(company) : 'ไม่ทราบบริษัท', group, policy: policyShown, inferred: r.inferred, todo, tags, urgent, actBy, actDays,
  }
}

/** จำนวนสำหรับแสดง: ใช้ไม่ทันเป็นค่าประมาณ → ปัดเป็นหน่วยเต็ม (อย่างน้อย 1) */
export const leftUnits = (r) => Math.max(1, Math.round(r.left))
// "5 กล่อง (100 เม็ด)" — ช่องแคบให้ขึ้นบรรทัดก่อนวงเล็บ ไม่ตัดกลางวงเล็บ
export const planQty = (qty, unit) => qtyWithUnit(qty, unit).replace(/\(.*\)/, (m) => m.replace(/ /g, '\u00A0'))
export const usedUnits = (r) => (r.used12 > 0 && r.used12 < 1 ? '<1' : Math.round(r.used12))
export const lastUseText = (r) => (r.lastUse ? planDate(r.lastUse) : 'ไม่มีการเบิก')
export const valueText = (r) => (r.leftValue == null ? 'ไม่มีราคา' : fmtBaht(r.leftValue))

/** บรรทัดสรุปบนการ์ด / ใบพิมพ์ / Excel */
export function planSummaryLines(plan) {
  if (!plan) return []
  const out = []
  if (plan.urgent.length) {
    const byName = new Map()
    for (const r of plan.urgent) byName.set(r.name, [...(byName.get(r.name) || []), r])
    out.push(`ด่วน ${fmtInt(plan.urgent.length)} lot: ${[...byName].map(([name, rs]) => `${name} (หมดอายุ ${rs.map(r => planDate(r.exp)).join(' และ ')})`).join(' · ')}`)
  }
  if (plan.top) out.push(`มูลค่าสูงสุด: ${plan.top.name} ${qtyWithUnit(leftUnits(plan.top), plan.top.unit)} มูลค่า ${fmtBaht(plan.top.leftValue)} บาท (${plan.top.company})`)
  return out
}

/** ข้อความไลน์: เฉพาะที่ต้องแจ้ง/ถาม จัดตามบริษัท (บริษัทที่มีเรื่องด่วนก่อน) + ยอดของกลุ่มอื่น */
export function planLineText(plan) {
  if (!plan) return ''
  const [ask, ...others] = plan.groups
  const out = [
    `ยาใกล้หมดอายุและใช้ไม่ทัน ต้องเปลี่ยนคืนบริษัท (ข้อมูล ${plan.asOf})`,
    `ต้องแจ้งหรือถามบริษัท ${fmtInt(ask.rows.length)} lot มูลค่าที่ใช้ไม่ทัน ${fmtBaht(ask.value)} บาท${plan.urgent.length ? ` · ด่วน ${fmtInt(plan.urgent.length)} lot` : ''}`,
  ]
  const byCompany = new Map()
  for (const r of ask.rows) byCompany.set(r.company, [...(byCompany.get(r.company) || []), r])
  for (const [company, rows] of byCompany) {
    out.push('', company)
    for (const r of rows) out.push(`- ${r.urgent ? '(ด่วน) ' : ''}${r.name} lot ${r.lot} หมดอายุ ${planDate(r.exp)} เหลือ ${qtyWithUnit(r.qty, r.unit)} คาดว่าใช้ไม่ทัน ${qtyWithUnit(leftUnits(r), r.unit)} · ${r.todo}`)
  }
  const rest = others.filter(g => g.rows.length)
  if (rest.length) out.push('', ...rest.map(g => `${g.title} ${fmtInt(g.rows.length)} lot`))
  return out.join('\n')
}
