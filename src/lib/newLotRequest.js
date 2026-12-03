// ผู้เบิกขอ lot exp ช้ากว่า lot ที่ระบบจัดให้ ไว้สำรอง (user ตัดสิน 03/12/2569 — เคส Montelukast บย.70/0113 ลง lot เก่าเพราะแผนไม่แสดงหมายเหตุ)
// เก็บในหมายเหตุรายการ (requisition_items.item_note) ไม่มีคอลัมน์ DB · คลังตัดสินตอน online-req.mjs --plan --decide
// pure (ไม่ import supabase) → npm run test:newlot

export const NEW_LOT_PREFIX = 'ขอ lot ใหม่ไว้สำรอง'

const s = (v) => String(v ?? '').trim()

export const wantsNewLot = (note) => s(note).startsWith(NEW_LOT_PREFIX)

export const newLotReason = (note) =>
  wantsNewLot(note) ? s(note).slice(NEW_LOT_PREFIX.length).replace(/^\s*:\s*/, '').trim() : ''

// กดปุ่ม: เติม/ถอดคำนำหน้า โดยคงข้อความที่พิมพ์ไว้เป็นเหตุผล
export function toggleNewLotNote(note) {
  return wantsNewLot(note) ? newLotReason(note) : `${NEW_LOT_PREFIX}: ${s(note)}`
}

// มี lot ที่จ่ายได้ exp ช้ากว่า lot ท้ายสุดที่ระบบจัดให้ไหม (มีของเหลือหลังจัด)
export function hasLaterLot(allocation, lots, parseExp) {
  const dates = (allocation || []).map(a => parseExp(a.exp)).filter(Boolean)
  if (!dates.length) return false
  const latest = Math.max(...dates)
  return (lots || []).some(l => {
    const d = parseExp(l.exp)
    return d && d > latest && (l.base || 0) >= (l.packSize || 1)
  })
}

// รายการที่กดขอ lot ใหม่แต่ยังไม่ใส่เหตุผล → ชื่อยา (ส่งไม่ได้จนกว่าจะกรอก)
export const missingNewLotReason = (cart = []) =>
  cart.filter(it => Number(it.requestedQty) > 0 && wantsNewLot(it.note) && !newLotReason(it.note)).map(it => it.name)

/**
 * lot ที่ยังเหลือหลังจ่ายจะค้างเท่าไรเมื่อถึงวันหมดอายุ ถ้าใช้ตามเรทแบบ FEFO
 * @param lots [{ lot, expDate, base }] หลังจ่าย · avgDay = หน่วยย่อย/วัน
 * @returns [{ lot, expDate, base, left }] เฉพาะ lot ที่ค้าง
 */
export function leftoverAtExpiry(lots, avgDay, today) {
  let cum = 0
  return lots.filter(l => l.expDate && l.base > 0).sort((a, b) => a.expDate - b.expDate).flatMap(l => {
    const usable = Math.max(0, Math.floor(avgDay * Math.max(0, Math.round((l.expDate - today) / 86400000)) - cum))
    const left = Math.max(0, l.base - usable)
    cum += l.base - left
    return left > 0 ? [{ ...l, left }] : []
  })
}

// ย้าย lot ที่คลังอนุมัติขึ้นหน้าสุด ที่เหลือคงลำดับเดิม
export function preferLot(lots, lot) {
  const want = s(lot)
  if (!want) return lots
  return [...lots.filter(l => s(l.lot) === want), ...lots.filter(l => s(l.lot) !== want)]
}

// --decide "REQ|รหัส|lot:<lot>" หรือ "REQ|รหัส|<คำตัดสิน>" คั่นหลายข้อด้วย ;  (หมายเหตุหัวใบ: รหัสว่าง)
export function parseDecisions(text) {
  const out = {}
  for (const part of s(text).split(';').map(s).filter(Boolean)) {
    const [req, code, ...rest] = part.split('|').map(s)
    const answer = rest.join('|')
    if (!req || !answer) throw new Error(`--decide อ่านไม่ได้: "${part}" (ต้องเป็น REQ|รหัส|lot:<lot> หรือ REQ|รหัส|<คำตัดสิน>)`)
    const m = answer.match(/^lot\s*:\s*(.+)$/i)
    out[`${req}|${code}`] = { answer, lot: m ? m[1].trim() : '' }
  }
  return out
}
