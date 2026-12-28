// ยาที่หน่วยงานเบิกประจำ (หน้าเบิกของผู้เบิก · user เห็นด้วยกับข้อเสนอ 23/12/2569)
// เกณฑ์ทุกตัวมาจากการทดสอบย้อนหลังกับชีทเบิกจริง ต.ค.–ธ.ค.69 (CONTEXT §ยาเบิกประจำ):
//   จำนวนแนะนำ = ค่ากลาง 5 ครั้งล่าสุด (คลาดเคลื่อน 20% · เรท×ระยะรอบหน่วยงาน 91%)
//   ถึงรอบ = วันนับจากเบิกล่าสุด + ระยะรอบหน่วยงาน ≥ 1.5 × ระยะห่างปกติของยานั้น
//   ป๊อปอัปก่อนส่งใบ ทุกหน่วยงาน (user สั่ง 28/12/2569 — เดิมเฉพาะรอบห่าง > 7 วัน ห้องยา G/1 · ER จึงไม่เคยเห็น)
// pure — ไม่ import supabase · test: node src/lib/regularDrugs.test.js
import { isRealDispense } from './headReports.js'
import { reqTypeOfMainLog } from './reqType.js'
import { parseUnit } from './unitParser.js'

export const HISTORY_DAYS = 365
export const MIN_REQUESTS = 3
export const TYPICAL_LAST_N = 5
export const DUE_FACTOR = 1.5
export const STALE_DAYS = 90
export const STALE_FACTOR = 2

const clean = (v) => String(v ?? '').trim()
const DAY = 86400000
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY)
const addDays = (iso, n) => new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10)
// ค่ากลางแบบเดียวกับตอนทดสอบย้อนหลัง (จำนวนคู่ = ตัวบนของคู่กลาง)
export const median = (arr) => {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
const gapsOf = (dates) => dates.slice(1).map((d, i) => dayDiff(dates[i], d))

// drug_unit เก่าบางแถวเก็บราคา (ตัวเลข) หรือ '-' = ไม่รู้ขนาดแพ็ค → นับ 1:1
function unitInfo(u) {
  const s = clean(u)
  if (!s || s === '-' || Number.isFinite(Number(s))) return { packSize: 1, baseUnit: '' }
  const p = parseUnit(s)
  return { packSize: p.packSize || 1, baseUnit: p.baseUnit || s }
}

/**
 * rows = dispense_logs ของหน่วยงานเดียว (dispense_date, drug_code, drug_name, drug_unit, qty_out, item_type, department, main_log)
 * คืน { deptGap, dataUntil, drugs } — drugs เฉพาะยาที่เบิก ≥ MIN_REQUESTS ครั้งใน HISTORY_DAYS วัน
 * ตัวเลขจำนวนเป็นหน่วยย่อยสุด (base) — ผู้เรียกแปลงเป็นหน่วยคีย์ด้วย suggestedEntryQty
 */
export function summarizeRegularDrugs(rows = [], { today, reqType = 'drug' } = {}) {
  const from = addDays(today, -HISTORY_DAYS)
  const use = rows.filter(r => {
    const d = clean(r.dispense_date)
    const code = clean(r.drug_code)
    return d >= from && d <= today && code && code !== '-' && isRealDispense(r)
      && reqTypeOfMainLog(r.main_log) === reqType
  })
  const deptDates = [...new Set(use.map(r => clean(r.dispense_date)))].sort()
  const deptGap = median(gapsOf(deptDates))
  const byCode = new Map()
  for (const r of use) {
    const code = clean(r.drug_code)
    if (!byCode.has(code)) byCode.set(code, { code, names: {}, units: {}, ev: new Map() })
    const g = byCode.get(code)
    const name = clean(r.drug_name)
    if (name) g.names[name] = (g.names[name] || 0) + 1
    const { packSize, baseUnit } = unitInfo(r.drug_unit)
    if (baseUnit) g.units[baseUnit] = (g.units[baseUnit] || 0) + 1
    const d = clean(r.dispense_date)
    g.ev.set(d, (g.ev.get(d) || 0) + (Number(r.qty_out) || 0) * packSize)
  }
  const top = (o) => Object.keys(o).sort((a, b) => o[b] - o[a])[0] || ''
  const sumSince = (g, since, until = today) => [...g.ev].filter(([d]) => d > since && d <= until).reduce((s, [, q]) => s + q, 0)
  const countSince = (g, since, until = today) => [...g.ev.keys()].filter(d => d > since && d <= until).length

  const drugs = []
  for (const g of byCode.values()) {
    const dates = [...g.ev.keys()].sort()
    if (dates.length < MIN_REQUESTS) continue
    const lastDate = dates.at(-1)
    const gapDays = median(gapsOf(dates))
    const daysSince = dayDiff(lastDate, today)
    const reach = daysSince + (deptGap || 0)
    const d180 = addDays(today, -180), d90 = addDays(today, -90)
    const perMonthBase = countSince(g, d180) >= MIN_REQUESTS ? sumSince(g, d180) / 6 : sumSince(g, from) / 12
    let trend = null
    if (countSince(g, d90) >= 2 && countSince(g, addDays(today, -180), d90) >= 2) {
      const ratio = sumSince(g, d90) / sumSince(g, addDays(today, -180), d90)
      trend = ratio > 2 ? 'up' : ratio < 0.5 ? 'down' : null
    }
    const isStale = gapDays > 0 && daysSince > STALE_DAYS && daysSince >= STALE_FACTOR * gapDays
    drugs.push({
      code: g.code,
      name: top(g.names),
      baseUnit: top(g.units),
      requests: dates.length,
      lastDate,
      lastBase: g.ev.get(lastDate),
      typicalBase: median(dates.slice(-TYPICAL_LAST_N).map(d => g.ev.get(d))),
      perMonthBase,
      trend,
      gapDays,
      daysSince,
      overdue: gapDays > 0 ? reach / gapDays : 0,
      isDue: !isStale && gapDays > 0 && reach >= DUE_FACTOR * gapDays,
      isStale, // น่าจะเลิกใช้แล้ว — แยกกลุ่ม ไม่นับถึงรอบ ไม่เข้าป๊อปอัป
    })
  }
  // ถึงรอบขึ้นก่อน (เลยรอบนานสุดก่อน) → ที่เหลือเรียงตามความถี่ → ไม่ได้เบิกนานท้ายสุด
  drugs.sort((a, b) => (a.isStale - b.isStale) || (b.isDue - a.isDue) || (a.isDue ? b.overdue - a.overdue : 0) || (b.requests - a.requests) || a.name.localeCompare(b.name, 'th'))
  return {
    deptGap,
    dataUntil: use.reduce((m, r) => (clean(r.dispense_date) > m ? clean(r.dispense_date) : m), '') || null,
    drugs,
  }
}

// ป๊อปอัปก่อนส่งใบ: ถึงรอบแต่ไม่อยู่ในตะกร้า · cartCodes = รหัสในตะกร้า
// norm = ตัวทำรหัสให้เทียบกันได้ (หน้าเบิกส่ง codeKey — รหัสในตะกร้ากับชีทเบิกอาจพิมพ์ต่างรูป)
export function dueNotInCart(summary, cartCodes = [], norm = clean) {
  if (!summary) return []
  const inCart = new Set(cartCodes.map(norm))
  return summary.drugs.filter(d => d.isDue && !inCart.has(norm(d.code)))
}

// จำนวนที่ขอใช้ได้กี่เดือนตามเรทเบิกของหน่วยงาน และหมดหลังวันกำหนดไหม (ยืนยันก่อนส่งใบ · user สั่ง 28/12/2569)
// ไม่นับของที่หน่วยงานเหลืออยู่ (ระบบไม่รู้) · null = ไม่มีเรท
export function usageUntil({ qtyBase, perMonthBase, useByIso, today }) {
  if (!(perMonthBase > 0) || !(qtyBase > 0)) return null
  const months = qtyBase / perMonthBase
  return { months, late: !!useByIso && addDays(today, Math.ceil(months * 30)) > useByIso }
}

// หน่วยย่อย → หน่วยคีย์ (ปัดขึ้น อย่างน้อย 1)
export const suggestedEntryQty = (base, pack = 1) => Math.max(1, Math.ceil((Number(base) || 0) / (Number(pack) > 1 ? Number(pack) : 1)))

// ISO → "23/12/69" (พ.ศ. 2 หลัก — บรรทัดเล็กบนการ์ด)
export const shortThaiDate = (iso) => {
  const m = clean(iso).match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${String(Number(m[1]) + 543).slice(-2)}` : ''
}

// หมวดยาบนปุ่มกรอง — ใช้ชื่ออังกฤษตามประเภทใน Master (user สั่ง 28/12/2569) · "Herb_สสจ" รวมกับ Herb
const TYPE_ORDER = ['Tablet', 'Injection', 'Apply', 'Syrup', 'Inhaler', 'Herb', 'Narcotic']
export const drugTypeGroup = (type) => { const t = clean(type).split('_')[0].trim(); return t && t !== '-' ? t : 'Other' }
export function countTypes(groups = []) {
  const n = new Map()
  groups.forEach(g => n.set(g, (n.get(g) || 0) + 1))
  const rank = (g) => { const i = TYPE_ORDER.indexOf(g); return g === 'Other' ? 99 : i < 0 ? 50 : i }
  return [...n].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
}
