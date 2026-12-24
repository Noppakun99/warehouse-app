// reorderInputs.js — เตรียมข้อมูลเข้า analyzeBatch (reorder.js) จากข้อมูลดิบที่โหลดจาก db.js · pure (test ด้วย node)
// ย้ายจาก ReorderApp.jsx 24/12/2569 ให้หน้าวิเคราะห์สั่งซื้อ + การ์ดเสนอซื้อในหน้ารายงานส่งหัวหน้าคิดตัวเลขชุดเดียวกัน (Critical Rule #13)
import { parseUnitFactor } from './drugProfile.js'
import { analyzeBatch } from './reorder.js'

// รหัสยาเทียบกันได้: ตัดช่องว่าง · ตัวเล็ก · แก้ scientific notation จาก Excel · ตัด 0 นำหน้า
export const codeKey = (val) => {
  if (val == null) return ''
  let s = String(val).trim().toLowerCase()
  if (/^[\d.]+[eE][+-]?\d+$/.test(s)) {
    const n = parseFloat(s)
    if (isFinite(n)) s = BigInt(Math.round(n)).toString()
  }
  return s.replace(/^0+(\d)/, '$1')
}

export function parseExpToDate(raw) {
  if (!raw || raw === '-') return null
  const s = String(raw).trim()
  let m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/)
  if (m) return new Date(+m[1], +m[2] - 1, +(m[3] || 1))
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (m) { let y = +m[3]; if (y > 2400) y -= 543; return new Date(y, +m[2] - 1, +m[1]) }
  m = s.match(/^(\d{1,2})\/(\d{4})$/)
  if (m) { let y = +m[2]; if (y > 2400) y -= 543; return new Date(y, +m[1] - 1, 1) }
  return null
}

// คงเหลือ (หน่วยเล็กสุด) + วันหมดอายุ lot ใกล้สุดที่ยังมีของ ต่อรหัส — inventory จาก fetchInventory()
export function buildStockInfo(inventory, now = new Date()) {
  const out = {} // codeKey -> { stock, nearestExpiryDays, name, unit, type, rawCode }
  Object.values(inventory || {}).forEach(items => items.forEach(item => {
    const ck = codeKey(item.code)
    if (!ck) return
    const qty = (parseFloat(String(item.qty ?? '0').replace(/,/g, '')) || 0) * parseUnitFactor(item.unit).factor // → เม็ด
    if (!out[ck]) out[ck] = { stock: 0, nearestExpiryDays: null, name: item.name || '', unit: item.unit || '', type: item.type || '', rawCode: item.code }
    out[ck].stock += qty
    if (qty > 0) {
      const exp = parseExpToDate(item.exp)
      if (exp) {
        const days = Math.floor((exp - now) / 86400000)
        if (out[ck].nearestExpiryDays == null || days < out[ck].nearestExpiryDays) {
          out[ck].nearestExpiryDays = days
        }
      }
    }
    if (!out[ck].name && item.name) out[ck].name = item.name
  }))
  return out
}

// รวมคงเหลือ + ยอดเบิกรายเดือน (fetchMonthlyDispenseUsage) + ตั้งค่ายา + บิลซื้อล่าสุด → ผล analyzeBatch
// configMap ต้อง key ด้วย codeKey แล้ว · months = listMonthYM(statsFrom, statsTo)
export function runReorderAnalysis({ stockInfo, usage, configMap, receiptInfo, months, excludedMonth = '', leadDefault }) {
  // ยอดเบิกมาด้วยรหัสตัวพิมพ์เดิม ("S003") แต่ stockInfo key ด้วย codeKey ("s003") — ต้อง re-key ก่อน
  // ไม่งั้นรหัสที่มีตัวอักษรแตกเป็น 2 แถว: มีของแต่เรท 0 กับมีเรทแต่หมดสต็อค (บั๊ก 24/12/2569 · 20 รหัส S)
  const usageByCk = {}, usageRaw = {}
  for (const [k, v] of Object.entries(usage)) {
    const ck = codeKey(k)
    if (!ck) continue
    const cur = usageByCk[ck]
    if (!cur) { usageByCk[ck] = v; usageRaw[ck] = k; continue }
    const merged = { ...cur.months }
    for (const [m, q] of Object.entries(v.months || {})) merged[m] = (merged[m] || 0) + q
    usageByCk[ck] = { ...cur, name: cur.name || v.name, months: merged }
  }
  const allCodes = new Set([...Object.keys(stockInfo), ...Object.keys(usageByCk)])
  // re-key receipt info ด้วย codeKey ให้ตรงกับ stockInfo (กัน sci-notation / leading zero)
  const receiptByCk = {}
  for (const [k, v] of Object.entries(receiptInfo)) receiptByCk[codeKey(k)] = v
  const arr = []
  for (const ck of allCodes) {
    const info = stockInfo[ck] || {}
    const ur = usageByCk[ck]
    const cfg = configMap[ck] || {}
    const rc = receiptByCk[ck] || {}
    // stock + usage เก็บเป็นเม็ด → แปลงเป็นหน่วยซื้อล่าสุด (pack) ก่อนคำนวณ
    // ตัวหาร = factor หน่วยซื้อล่าสุด (fallback: หน่วย inventory → pack_size → 1)
    // ตัวคูณต้องมาจากแหล่งเดียวกับป้ายหน่วย (unit: rc.unit || info.unit ข้างล่าง) — ยาที่มีแต่บิล
    // ได้ entry ที่ unit=null แต่ factor=1 ค่าตั้งต้น → rc.factor || … ไม่ fallback = ยอดเป็นเม็ดแต่ป้ายว่า "1000เม็ด"
    const packFactor = (rc.unit ? rc.factor : parseUnitFactor(info.unit).factor) || parseFloat(cfg.pack_size) || 1
    const toPack = (qtyBase) => packFactor > 0 ? qtyBase / packFactor : qtyBase
    const monthlyUsage = months
      .filter(mm => mm !== excludedMonth)
      .map(mm => toPack(ur?.months?.[mm] || 0))
    // LT: ตั้งเองในแก้ Master ชนะ → เฉลี่ยบิลซื้อ (= Excel "Lead Time (วัน) [avg]" ตรง 478/478 รหัส 24/12/2569) → ไม่มีบิล = leadDefault
    // เดิม cfg.lead_time_days มาก่อนแต่ตัวนำเข้าเขียน 15 ทุกแถว → LT 15 ทุกรหัส ROP/จำนวนสั่งต่ำกว่า Excel
    const manualLt = cfg.lead_time_days != null && cfg.lead_time_days !== '' && Number.isFinite(Number(cfg.lead_time_days))
    const leadTimeSource = manualLt ? 'manual' : (rc.leadTimeBills > 0 ? 'bills' : 'default')
    const leadTimeDays = manualLt ? Number(cfg.lead_time_days) : (leadTimeSource === 'bills' ? rc.leadTimeAvg : leadDefault)
    arr.push({
      code: info.rawCode || usageRaw[ck] || ck,
      name: cfg.name || info.name || ur?.name || '',
      monthlyUsage,
      stock: toPack(info.stock || 0),
      leadTimeDays, leadTimeSource,
      riskGroup: cfg.risk_group || null,   // ว่าง → null เพื่อให้ถึง default 1.5 (ดู docs/adr/0002)
      excludeStatus: cfg.exclude_status || null,
      pricePerUnit: rc.pricePerUnit || parseFloat(cfg.price_per_unit) || 0,
      supplier: rc.supplier || cfg.supplier || '',
      nearestExpiryDays: info.nearestExpiryDays,
      unit: rc.unit || info.unit, type: info.type, _ck: ck,
      packFactor, receiveDate: rc.receiveDate || null,
    })
  }
  const out = analyzeBatch(arr)
  // attach unit/type/packFactor/receiveDate back
  const ckMeta = Object.fromEntries(arr.map(d => [d._ck, d]))
  out.rows = out.rows.map(r => {
    const m = ckMeta[codeKey(r.code)] || {}
    return { ...r, unit: m.unit, type: m.type, nearestExpiryDays: m.nearestExpiryDays, packFactor: m.packFactor || 1, receiveDate: m.receiveDate || null, leadTimeSource: m.leadTimeSource }
  })
  out.reorderRows = out.rows.filter(r => r.orderQty > 0).length
  return out
}
