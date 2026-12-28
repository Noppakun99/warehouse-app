// reqHistoryView.js — หน้าประวัติการเบิกยาของผู้เบิก (คิวข้อ 57 · 58 · 63)
// pure module (ไม่ import supabase) — test: npm run test:reqhistory
// ประวัติเห็นทั้งหน่วยงาน แต่แก้/ลบได้เฉพาะใบที่ตัวเองส่ง (user ตัดสิน 18/12/2569)

import { isOnBehalf } from './reqOnBehalf.js'

const ALREADY_GOT = (qty) => qty !== '' && qty != null && Number(qty) === 0

// lot ที่จ่ายจริงของบรรทัด — picked_allocation (ADR-0005) ก่อน · ไม่มีค่อยใช้ picked_lot เดี่ยว
export function itemLots(item) {
  const alloc = Array.isArray(item?.picked_allocation) ? item.picked_allocation : []
  if (alloc.length) return alloc.map(a => ({ lot: a.lot || '-', exp: a.exp || null, base: Number(a.base) || 0 }))
  return item?.picked_lot ? [{ lot: item.picked_lot, exp: item.picked_exp || null, base: null }] : []
}

// ค้นในประวัติ: ชื่อยา หรือ lot ที่จ่าย (ไม่สนตัวพิมพ์)
export function itemMatchesQuery(item, q) {
  const s = String(q || '').trim().toLowerCase()
  if (!s) return true
  if (String(item?.drug_name || '').toLowerCase().includes(s)) return true
  return itemLots(item).some(l => String(l.lot).toLowerCase().includes(s))
}

export const reqMatchesQuery = (req, q) =>
  !String(q || '').trim() || (req?.requisition_items || []).some(it => itemMatchesQuery(it, q))

// ยาที่เลือกจาก dropdown (ชื่อ) → รหัสทุกตัวที่เคยใช้ชื่อนี้ในประวัติ · จับบรรทัดด้วยรหัส (ชื่อเปลี่ยนก็ยังเจอ)
export function historyDrug(list, name) {
  const n = String(name || '').trim()
  if (!n) return null
  const codes = new Set()
  ;(list || []).forEach(r => (r.requisition_items || []).forEach(it => {
    if (String(it.drug_name || '').trim() === n && it.drug_code) codes.add(String(it.drug_code).trim())
  }))
  return { name: n, codes: [...codes] }
}

const DISPENSED = new Set(['dispensed', 'received'])

// แถวรายยา เรียงใหม่→เก่า · จ่าย = picked_qty เฉพาะใบที่จ่ายออกแล้ว (ใบยังไม่จ่าย = null)
export function drugLinesFor(list, drug) {
  if (!drug) return []
  const codes = new Set(drug.codes)
  const rows = []
  ;(list || []).forEach(req => (req.requisition_items || []).forEach(item => {
    const code = String(item.drug_code || '').trim()
    const sameName = String(item.drug_name || '').trim() === drug.name
    if (!(code && codes.has(code)) && !sameName) return
    const alreadyGot = ALREADY_GOT(item.requested_qty)
    rows.push({
      req, item, alreadyGot,
      unit: item.drug_unit || '',
      requested: alreadyGot ? 0 : Number(item.requested_qty) || 0,
      dispensed: !alreadyGot && DISPENSED.has(req.status) && item.picked_qty != null ? Number(item.picked_qty) || 0 : null,
      lots: itemLots(item),
    })
  }))
  return rows.sort((a, b) => String(b.req.created_at || '').localeCompare(String(a.req.created_at || '')))
}

// ยอดรวมแยกหน่วย (หน่วยต่างกันไม่บวกปน) · บรรทัด "ได้ยาไปแล้ว" ไม่นับ
export function summarizeDrugLines(rows) {
  const reqIds = new Set()
  const byUnit = new Map()
  ;(rows || []).forEach(r => {
    if (r.alreadyGot) return
    reqIds.add(r.req.id)
    const u = byUnit.get(r.unit) || { unit: r.unit, requested: 0, dispensed: 0 }
    u.requested += r.requested
    if (r.dispensed != null) u.dispensed += r.dispensed
    byUnit.set(r.unit, u)
  })
  return { reqCount: reqIds.size, units: [...byUnit.values()] }
}

// แก้/ลบได้: ใบตัวเอง + ยังรอดำเนินการ + คลังยังไม่ลงชีท (db.js เช็คสถานะซ้ำฝั่ง DB · เจ้าของใบกันที่ UI)
// proxy = เจ้าหน้าที่คลังที่เบิกแทน (ไม่มีชื่อผู้เบิก) → แก้ได้ทุกใบที่คลังเบิกแทน
export function canRequesterModify(req, name, { proxy = false } = {}) {
  if (req?.status !== 'pending' || req?.sheet_entered_at) return false
  if (proxy) return isOnBehalf(req)
  const me = String(name || '').trim()
  return !!me && String(req?.requester_name || '').trim() === me
}
