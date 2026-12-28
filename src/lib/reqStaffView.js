// หน้าเบิกยาของเจ้าหน้าที่คลัง — ขั้นของใบในคิว · lot ที่จะจ่าย/ที่จัดจริงต่อรายการ · ผลการจัด · เรียงตามที่เก็บ
// pure module (ไม่ import supabase) → npm run test:reqstaff · หน้าตาตาม docs/mockups/requisition-staff.html (user เคาะ 15/11/2569)
import { allocateFefo } from './lotAllocation.js'
import { awaitsSheetEntry } from './onlineReqPlan.js'
import { sortRowsByLog } from './reqSheetFormat.js'
import { isPendingRow } from './drugProfile.js'
import { pendingRequestFor, purchaseDatesByCode, todayIso } from './purchaseReportSheet.js'
import { isoToThaiBE } from './alreadyGot.js'
import { hasPickup, formatPickup } from './reqPickup.js'
import { isOnBehalf } from './reqOnBehalf.js'

const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const lotKey = (lot) => String(lot ?? '').trim()

// สถานะใบ (requisitions.status) → ขั้นงานของคลัง
// ready = ตรวจแล้วรอจ่ายออก (flow เดิม) — flow ใหม่ "ตรวจแล้ว จ่ายออก" กดครั้งเดียว ไม่ผ่านขั้นนี้
export const STAGE_OF_STATUS = {
  pending: 'pending', approved: 'pick', partial: 'pick', picking: 'check', ready: 'ready',
  dispensed: 'done', received: 'recv', rejected: 'rej',
}
export const stageOf = (req) => STAGE_OF_STATUS[req?.status] || 'pending'

export const QUEUE_TABS = [
  { key: 'pending', label: 'รอลงชีท/อนุมัติ', stages: ['pending'] },
  { key: 'pick', label: 'รอจัด', stages: ['pick'] },
  { key: 'check', label: 'รอตรวจจ่าย', stages: ['check', 'ready'] },
  { key: 'hist', label: 'ประวัติ', stages: ['done', 'recv', 'rej'] },
]
export const tabOf = (req) => (QUEUE_TABS.find(t => t.stages.includes(stageOf(req))) || QUEUE_TABS[3]).key

// ขั้นถัดไปของใบ (คอลัมน์ "ขั้นถัดไป" ในคิว + ป้ายหัวใบ) · tone = ชื่อชุดสีใน component
export function nextStep(req) {
  const st = stageOf(req)
  if (st === 'pending') return awaitsSheetEntry(req)
    ? { label: 'รอลงชีทเบิก', sub: 'ลงชีทแล้วได้เลข บย. → พร้อมจัด', tone: 'amber' }
    : { label: 'รออนุมัติ', sub: 'ตรวจรายการแล้วอนุมัติ', tone: 'amber' }
  if (st === 'pick') return { label: 'รอจัดยา', sub: req.sheet_entered_at ? 'จัดตาม lot ในชีท' : 'จัดตาม lot ที่ระบบเสนอ', tone: 'blue' }
  if (st === 'check') return { label: 'รอตรวจจ่าย', sub: req.picker_name ? `ผู้จัด ${req.picker_name}` : 'จัดเสร็จแล้ว', tone: 'violet' }
  if (st === 'ready') return { label: 'ตรวจแล้ว รอจ่ายออก', sub: req.verifier_name ? `ผู้ตรวจ ${req.verifier_name}` : '', tone: 'violet' }
  // ผู้มารับยา (คนหิ้วของ เช่น ห้องยา G มารับของห้องยา 1) ≠ ผู้รับ (คนกดยืนยันในแอป)
  const pk = hasPickup(req) ? `ผู้มารับยา ${formatPickup(req)}` : ''
  if (st === 'done') return { label: 'จ่ายแล้ว รอผู้เบิกรับ', sub: pk, tone: 'teal' }
  // ใบที่คลังเบิกแทน: คนกดในแอปมักเป็นคลัง ไม่ใช่ผู้เบิก — คนที่ได้ของจริงคือผู้มารับยา
  if (st === 'recv' && isOnBehalf(req)) return { label: 'รับยาแล้ว', sub: [pk, req.received_by ? `ผู้กดรับ ${req.received_by}` : ''].filter(Boolean).join(' · '), tone: 'green' }
  if (st === 'recv') return { label: 'ผู้เบิกรับแล้ว', sub: [req.received_by ? `ผู้รับ ${req.received_by}` : '', pk].filter(Boolean).join(' · '), tone: 'green' }
  return { label: 'ไม่อนุมัติ', sub: '', tone: 'red' }
}

// "วันนี้" / "รอ 3 วัน" — นับตามวันปฏิทิน ไม่ใช่ 24 ชม.
export function waitText(iso, today = new Date()) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const b = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const days = Math.round((b - a) / 864e5)
  return days <= 0 ? 'วันนี้' : `รอ ${days} วัน`
}

// picked_allocation จากชีท/จากการจัด → รูปเดียวกัน (packSize/packs ครบ · ตัดแถว 0)
export function normAllocation(list) {
  return (Array.isArray(list) ? list : []).map(a => {
    const base = n(a.base)
    const packSize = n(a.packSize) || (n(a.packs) ? base / n(a.packs) : 1) || 1
    return { ...a, base, packSize, packs: a.packs != null ? n(a.packs) : base / packSize }
  }).filter(a => a.base > 0)
}

// ของรอตรวจรับยังจ่ายไม่ได้ → แยกออกก่อนคิดคงเหลือ/เสนอ lot · แยกรายแถว inventory ไม่ใช่ทั้ง lot
// (lot เดียวกันมีทั้งแถวตรวจรับแล้วและแถวบิลใหม่ที่รอ) จึงต้องเรียกก่อน merge แถวซ้ำ
export function splitPendingLots(lots = []) {
  return {
    ok: lots.filter(l => !l.pending),
    pendingBase: lots.reduce((s, l) => s + (l.pending ? n(l.base) : 0), 0),
  }
}

// รายการหนึ่งจ่ายจาก lot ไหน ตามขั้นของใบ
//   pending           = ประมาณการ FEFO จากจำนวนที่จะอนุมัติ (source 'fefo')
//   pick ลงชีทแล้ว    = lot ตามชีท (source 'sheet') — ห้ามคำนวณ FEFO ใหม่ (หลังนำเข้า inventory ลดไปแล้ว)
//   pick ยังไม่ลงชีท  = FEFO สดหลังหักของที่ใบอื่นหยิบไป (source 'fefo')
//   check ขึ้นไป      = ที่จัดจริง picked_allocation (source 'picked')
// fefoLots = lot เรียงลำดับจ่ายแล้ว (merge แถวซ้ำ · ตัดหมดอายุ · หัก holds) · isNear(exp) = เกณฑ์ใกล้หมดอายุของแอป (16 เดือน)
export function itemAllocation(item = {}, { stage, sheetMode = false, fefoLots = [], wantQty, isNear = () => false } = {}) {
  const want = Math.max(0, Math.floor(n(wantQty ?? item.approved_qty ?? item.requested_qty)))
  let allocation = []
  let source = 'picked'
  if (stage === 'rej') source = 'none'
  else if (stage === 'pending' || (stage === 'pick' && !sheetMode)) {
    source = 'fefo'
    if (want > 0) allocation = allocateFefo(want, fefoLots).allocation
  } else {
    if (stage === 'pick') source = 'sheet'
    allocation = normAllocation(item.picked_allocation)
    if (!allocation.length && n(item.picked_qty) > 0 && stage !== 'pick') {
      allocation = [{ lot: item.picked_lot, exp: item.picked_exp, base: n(item.picked_qty), packs: n(item.picked_qty), packSize: 1 }]
    }
  }
  const got = allocation.reduce((s, a) => s + n(a.base), 0)
  return {
    want, allocation, source, got,
    short: Math.max(0, want - got),
    over: Math.max(0, got - want),
    near: allocation.some(a => isNear(a.exp)),
  }
}

// จัดได้น้อยกว่าที่ระบบเสนอ → ตัด allocation ตามลำดับจ่ายให้รวมเท่าที่จัดได้จริง (ยอดจอง/ใบ lot คุมใช้ allocation นี้)
export function trimAllocation(allocation = [], qty) {
  let rem = Math.max(0, Math.floor(n(qty)))
  const out = []
  for (const a of allocation) {
    if (rem <= 0) break
    const base = Math.min(n(a.base), rem)
    if (base <= 0) continue
    const ps = n(a.packSize) || 1
    out.push({ ...a, base, packs: Math.round((base / ps) * 100) / 100 })
    rem -= base
  }
  return out
}

export const PICK_REASONS = ['ของไม่พอ', 'lot ไม่ตรงชีท', 'ของชำรุด/แตก', 'อื่นๆ']
export const VERIFY_ISSUES = ['หยิบผิดยา', 'ผิด lot', 'จำนวนไม่ตรง', 'อื่นๆ']

// ผลการจัดเริ่มต้นต่อรายการ: ของไม่พอ = ไม่ครบ (จัดได้เท่าที่มี) · นอกนั้น = ครบ
export const defaultPickResult = (view) => view.want > 0 && view.short > 0
  ? { st: 'part', qty: view.got, why: 'ของไม่พอ' }
  : { st: 'full', qty: '', why: 'ของไม่พอ' }

// แถวที่ส่งให้ startPickingRequisition — lotOnHand = { [lot]: คงเหลือหน่วยย่อย } snapshot ตอนจัด (เฉพาะ FEFO · ชีทมี onhand ในตัว)
export function pickPayload(item, view, result = {}, staffNote = '', lotOnHand = {}) {
  const part = result.st === 'part'
  const alloc = part ? trimAllocation(view.allocation, result.qty) : view.allocation
  const allocation = alloc.map(a => view.source === 'sheet' ? a
    : { lot: a.lot, exp: a.exp, base: a.base, packs: a.packs, onhand: lotOnHand[lotKey(a.lot)] ?? null })
  const picked = allocation.reduce((s, a) => s + n(a.base), 0)
  const base = String(staffNote || '').trim()
  const why = part && result.why && !base.includes(result.why) ? result.why : ''
  return {
    id: item.id,
    picked_lot: allocation[0]?.lot || null,
    picked_exp: allocation[0]?.exp || null,
    picked_qty: picked,
    picked_allocation: allocation.length ? allocation : null,
    staff_note: [base, why].filter(Boolean).join(' · ') || null,
  }
}

// หมายเหตุผู้ตรวจ (ไม่บังคับ) → ข้อความเดียวเก็บใน requisition_items.verify_note
export const verifyNoteText = (issue) => {
  if (!issue?.kind) return null
  const t = String(issue.text || '').trim()
  return t ? `${issue.kind}: ${t}` : issue.kind
}

// เรียงแบบใบพิมพ์ฉบับคลัง (MainLog → DetailedLog) ด้วย lot แรกที่จะจ่าย · ไม่มีของ/ไม่มีที่เก็บไปท้าย
export function sortByLog(views = []) {
  return sortRowsByLog(views.map(v => ({ v, mainLog: v.mainLog || '', detailLog: v.locs?.[0] || '' }))).map(x => x.v)
}

// ป้ายในคิว: กี่รายการของไม่พอ / ใกล้หมดอายุ — ใช้ itemAllocation ตัวเดียวกับหน้ารายละเอียด (Rule #6)
export function reqFlags(req, { lotsOf = () => [], isNear } = {}) {
  const stage = stageOf(req)
  const sheetMode = !!req?.sheet_entered_at
  let short = 0, near = 0
  for (const it of req?.requisition_items || []) {
    const v = itemAllocation(it, { stage, sheetMode, fefoLots: lotsOf(it.drug_code), isNear })
    if (v.want > 0 && v.short > 0) short++
    if (v.near) near++
  }
  return { short, near }
}

// ---- สถานะของรายการที่จ่ายไม่ครบ (คิวข้อ 67 · แผนอนุมัติ 23/11/2569) ----
// ใต้รายการที่ของไม่พอ/จัดไม่ครบ บอกว่าของจะมาจากไหน: บิลรอตรวจรับ · แจ้งซื้อแล้วรอของ · ตัดออกจากบัญชี (มติ PTC)
// key = รหัส trim + ตัวเล็ก (purchase_request / formulary_change / requisition_items เขียนรหัสคนละที่)
export const supplyKey = (code) => String(code ?? '').trim().toLowerCase()
const daysFrom = (iso, today) => Math.max(0, Math.round((Date.parse(today) - Date.parse(iso)) / 86400000))

// invRows     = inventory ของรหัสในใบ (code, lot, qty, invoice, receive_status — รวมแถว qty 0 เพื่อจับธงตัดออก)
// receiveRows = receive_logs (drug_code, lot, bill_number, receive_date, purchase_type)
// requests    = purchase_request · ptcRows = formulary_change change_type 'out' · today = 'YYYY-MM-DD'
// บิลรอตรวจรับ = inventory.invoice ของแถวที่รอ (Master เลขที่บิล) — ไม่เดาจาก lot เพราะ lot '-' ของเวชภัณฑ์ใช้ร่วมหลายบิล
//   วันมา = receive_logs รหัส+เลขบิลเดียวกัน · ไม่เจอค่อยใช้วันรับล่าสุดของรหัส+lot (กฎเดียวกับบัตรยา)
export function buildSupplyStatus({ invRows = [], receiveRows = [], requests = [], ptcRows = [], today = todayIso() } = {}) {
  const out = {}
  const at = (code) => (out[supplyKey(code)] ||= { pendingBills: [], request: null, discontinued: false, ptcDate: null })
  const byBill = {}, byLot = {}
  for (const r of receiveRows) {
    const d = String(r.receive_date || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue
    const c = supplyKey(r.drug_code)
    const kb = `${c}|${String(r.bill_number || '').trim()}`, kl = `${c}|${lotKey(r.lot).toLowerCase()}`
    if (!byBill[kb] || d > byBill[kb]) byBill[kb] = d
    if (!byLot[kl] || d > byLot[kl]) byLot[kl] = d
  }
  for (const r of invRows) {
    if (!supplyKey(r.code)) continue
    const s = at(r.code)
    if (String(r.receive_status || '').includes('ตัดออก')) s.discontinued = true
    if (!isPendingRow(r) || !(n(r.qty) > 0)) continue
    const c = supplyKey(r.code)
    const inv = String(r.invoice || '').trim()
    const bill = inv && inv !== '-' ? inv : null
    const date = (bill && byBill[`${c}|${bill}`]) || byLot[`${c}|${lotKey(r.lot).toLowerCase()}`] || null
    const id = bill || `lot:${lotKey(r.lot)}`
    if (s.pendingBills.some(b => b.id === id)) continue
    s.pendingBills.push({ id, bill, date, days: date ? daysFrom(date, today) : null })
  }
  for (const s of Object.values(out)) s.pendingBills.sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')))
  const reqBy = {}
  for (const r of requests) (reqBy[supplyKey(r.code)] ||= []).push(r)
  const dates = purchaseDatesByCode(receiveRows.map(r => ({ ...r, drug_code: supplyKey(r.drug_code) })))
  for (const [c, list] of Object.entries(reqBy)) {
    const p = pendingRequestFor(list, dates[c] || [], today)
    if (p) at(c).request = { notifiedOn: p.notified_on, waitDays: p.waitDays, count: p.count }
  }
  for (const r of ptcRows) {
    if (r.change_type !== 'out' || !supplyKey(r.drug_code)) continue
    const s = at(r.drug_code)
    if (r.ptc_date && (!s.ptcDate || r.ptc_date > s.ptcDate)) s.ptcDate = String(r.ptc_date).slice(0, 10)
  }
  return out
}

// บรรทัดที่แสดงใต้รายการ · pendingBase = ยอดรอตรวจรับตัวเดียวกับคอลัมน์ "ขอเบิก" (loadStaffLots — ตัด lot หมดอายุแล้ว · Rule #6)
// ป้ายตัดออกขึ้นตามธง Master (receive_status) · วันที่มติจากทะเบียนมติ (ไม่มีแถวมติ = ไม่มีวันที่) — เหมือนการ์ดค้นหาผู้เบิก
export function supplyStatusLines(st, { pendingBase = 0, unit = '' } = {}) {
  if (!st) return []
  const lines = []
  if (pendingBase > 0) {
    const bills = st.pendingBills.filter(b => b.bill || b.date)
    const shown = bills.slice(0, 2).map(b => [b.bill && `บิล ${b.bill}`, b.date && `มา ${isoToThaiBE(b.date)} (${b.days} วัน)`].filter(Boolean).join(' '))
    if (bills.length > 2) shown.push(`อีก ${bills.length - 2} บิล`)
    lines.push({ kind: 'pending', text: [`รอตรวจรับ ${pendingBase.toLocaleString()}${unit ? ` ${unit}` : ''}`, ...shown].join(' · ') })
  }
  if (st.request) lines.push({ kind: 'request', text: `แจ้งซื้อแล้ว ${isoToThaiBE(st.request.notifiedOn)} (${st.request.waitDays > 0 ? `รอ ${st.request.waitDays} วัน` : 'แจ้งวันนี้'})` })
  if (st.discontinued) lines.push({ kind: 'out', text: `ตัดออกจากบัญชี${st.ptcDate ? ` · มติ PTC ${isoToThaiBE(st.ptcDate)}` : ''}` })
  return lines
}
