// ลายเซ็นบนจอในใบเบิก — กติกาที่ใช้ร่วมกันทั้ง Edge Function (requisition-sign) และหน้าแอป
// pure module → npm run test:reqsign · แบบ: docs/plan-2569-12-29-รูปแก้ไขแอพ.md §ผลรอบ 3–4 · หลักฐาน: docs/reference-esignature-law.md

// purpose = ข้อความวัตถุประสงค์ที่คนเซ็นเห็นก่อนเซ็น และเก็บไว้กับลายเซ็น (ขมธอ. 23-2563 ข้อ 4.2.2)
export const SIGN_STEPS = {
  1: { role: 'ผู้เขียนคำขอ', purpose: 'ข้าพเจ้าขอเบิกตามรายการและจำนวนในใบนี้' },
  2: { role: 'ผู้เบิก', purpose: 'ข้าพเจ้าเห็นชอบให้เบิกตามรายการและจำนวนในใบนี้' },
  3: { role: 'ผู้จ่ายยาและลงทะเบียน', purpose: 'ข้าพเจ้าจ่ายยาและลงทะเบียนตามรายการและจำนวนในใบนี้' },
  4: { role: 'ผู้รับยา', purpose: 'ข้าพเจ้าได้รับยาตามรายการและจำนวนในใบนี้' },
  5: { role: 'ผู้อนุมัติเบิกจ่าย', purpose: 'ข้าพเจ้าอนุมัติและรับทราบการเบิกจ่ายตามใบนี้' },
}

// ช่องของหน่วยงานผู้เบิก ต้องเป็นหน่วยที่คนนั้นดูแล · ③ ⑤ เป็นของคลัง เซ็นได้ทุกหน่วย
const DEPT_STEPS = [1, 2, 4]
const STATUS_FOR = {
  3: ['approved', 'partial', 'picking', 'ready', 'dispensed', 'received'],
  4: ['dispensed', 'received'],
  5: ['dispensed', 'received'],
}

// 'ห้องยา G' กับ 'ห้องยาG' คือหน่วยเดียวกัน
export const deptKey = (d) => String(d ?? '').replace(/\s+/g, '')

// จำนวนที่ลายเซ็นช่องนั้นรับรอง: ① ② = ที่ขอ · ③ ④ ⑤ = ที่จัดจริง (picked ต่างจาก approved ได้ — พบ 21 รายการ 29/12/2569)
// ใช้ชุดเดียวกันทุกช่องไม่ได้ เพราะคลังปรับจำนวนตามปกติแล้วลายเซ็น ① จะเสียทุกใบ
export function signedQty(item, step) {
  const v = step <= 2 ? item.requested_qty : (item.picked_qty ?? item.approved_qty ?? item.requested_qty)
  return Number(v) || 0
}

export function signSnapshot(items, step) {
  return (items || [])
    .map(i => ({ code: String(i.drug_code ?? '').trim(), name: String(i.drug_name ?? '').trim(), unit: String(i.drug_unit ?? '').trim(), qty: signedQty(i, step) }))
    .map(r => [JSON.stringify([r.code, r.name, r.unit, r.qty]), r])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, r]) => r)
}

export async function snapshotHash(snapshot) {
  const text = JSON.stringify(snapshot.map(r => [r.code, r.name, r.unit, r.qty]))
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

// ส่วนที่ขึ้นกับสถานะใบอย่างเดียว — หน้าแอปใช้บอกว่าช่องไหนยังไม่ถึงเวลาเซ็นก่อนใส่รหัสผ่าน
export function stepStatusReason(step, req) {
  if (req?.status === 'rejected') return 'ใบนี้ไม่อนุมัติ เซ็นไม่ได้'
  if (STATUS_FOR[step] && !STATUS_FOR[step].includes(req?.status)) {
    return step === 3 ? 'ช่องนี้เซ็นได้หลังคลังอนุมัติใบแล้ว' : 'ช่องนี้เซ็นได้หลังคลังจ่ายยาแล้ว'
  }
  return null
}

const isStoreStaff = (user) => ['staff', 'admin'].includes(user?.role) && deptKey(user?.department) === 'คลังยา'

// บัญชีที่ยังไม่อยู่ในทะเบียนผู้เซ็น พิมพ์ชื่อ-ตำแหน่งเองในใบนั้นได้เลย ไม่ต้องรอคลังเพิ่ม (user สั่ง 30/12/2569)
// เฉพาะช่องที่ยังไม่มีคนประจำ: ② ของหน่วยที่ลงทะเบียนหัวหน้าไว้แล้ว (req.head_registered) และ ⑤ ต้องเป็นคนในทะเบียน
function typedNameBlockReason(step, user, req) {
  if (step === 5) return 'ช่องนี้ให้ผู้อนุมัติที่ลงทะเบียนไว้เซ็นเท่านั้น'
  if (step === 3) return isStoreStaff(user) ? null : 'ช่องนี้ให้เจ้าหน้าที่คลังยาเซ็น'
  if (!deptKey(user?.department) || deptKey(user.department) !== deptKey(req?.department)) return `บัญชีนี้ไม่ได้เซ็นให้${req?.department || 'หน่วยงานนี้'}`
  if (step === 2 && req.head_registered) return `${req.department}มีผู้เบิกที่ลงทะเบียนไว้แล้ว ให้คนนั้นเซ็นช่องนี้`
  return null
}

// null = เซ็นได้ · ข้อความ = เหตุผลที่เซ็นไม่ได้ · ไม่มี person = ต้องพิมพ์ชื่อ-ตำแหน่งเอง
// external = ช่อง ④ ที่ผู้รับไม่มีบัญชี: เจ้าหน้าที่คลังที่ล็อกอินเป็นพยาน จึงไม่ดูช่อง/หน่วยของพยาน
export function signBlockReason({ step, person, user, req, external = false }) {
  const def = SIGN_STEPS[step]
  if (!def) return 'ไม่รู้จักช่องเซ็นนี้'
  const early = stepStatusReason(step, req)
  if (early) return early
  if (external) {
    if (step !== 4) return 'เซ็นแทนผู้ไม่มีบัญชีได้เฉพาะช่องผู้รับยา'
    return ['staff', 'admin'].includes(user?.role) ? null : 'ต้องให้เจ้าหน้าที่คลังยาเป็นผู้ยืนยันแทน'
  }
  if (!person) return typedNameBlockReason(step, user, req)
  if (!person.is_active) return 'บัญชีนี้ถูกปิดสิทธิ์เซ็นใบเบิก แจ้งคลังยา'
  if (!(person.steps || []).includes(step)) return `บัญชีนี้ไม่ได้รับสิทธิ์เซ็นช่อง${def.role}`
  if (DEPT_STEPS.includes(step) && !(person.departments || []).map(deptKey).includes(deptKey(req?.department))) {
    return `บัญชีนี้ไม่ได้เซ็นให้${req?.department || 'หน่วยงานนี้'}`
  }
  return null
}

// มีผู้เบิก (ช่อง ②) ประจำหน่วยนี้ในทะเบียนผู้เซ็นหรือยัง
export const hasRegisteredHead = (persons, department) =>
  (persons || []).some(p => p.is_active && (p.steps || []).includes(2) && (p.departments || []).map(deptKey).includes(deptKey(department)))

// ส่งกลับให้ผู้เขียนคำขอแก้ (ช่อง ② · user สั่ง 30/12/2569): คนที่เซ็นช่อง ② ได้ และใบที่ผู้เบิกยังแก้เองได้ (= requesterEditable ใน db.js)
export function sendBackBlockReason({ person, user, req }) {
  const reason = signBlockReason({ step: 2, person, user, req })
  if (reason) return reason
  return req?.status !== 'pending' || req?.sheet_entered_at ? 'คลังยารับใบนี้แล้ว ส่งกลับไม่ได้ กรุณาติดต่อคลังยา' : null
}
// ใบที่ส่งกลับแล้วยังไม่ได้แก้ และยังไม่จ่าย · เตือนคลังแต่ไม่กั้น (user เลือก) · ไม่ได้ส่งกลับ = ''
export const sentBackText = (req) =>
  req?.sent_back_at && ['pending', 'approved', 'partial', 'picking', 'ready'].includes(req.status)
    ? `${req.sent_back_by || 'ผู้เบิก'} ส่งกลับแก้ไข: ${req.sent_back_reason || '-'}` : ''

// เตือนให้เซ็น (กระดิ่ง · user สั่ง 30/12/2569) เฉพาะใบที่ส่งตั้งแต่วันเริ่ม — ใบก่อนหน้านั้นเซ็นบนกระดาษแล้ว
export const SIGN_REMIND_SINCE = '2026-12-29T17:00:00Z' // 30/12/2569 00:00 น. เวลาไทย
const REMIND_STEPS = [1, 2, 3, 4]

// ช่องที่ต้องเตือนคนนี้ในใบนี้ · signedSteps = ช่องที่มีลายเซ็นใช้ได้แล้ว
// ③ เซ็นได้ตั้งแต่อนุมัติ แต่เตือนหลังจ่าย: เตือนก่อนจัดยาเสร็จ จำนวนยังเปลี่ยนได้ ลายเซ็นจะเสีย
export function stepsToRemind({ person, user, req, signedSteps = [] }) {
  return REMIND_STEPS.filter(step =>
    !signedSteps.includes(step)
    && !(step === 3 && !STATUS_FOR[4].includes(req?.status))
    && !(step === 2 && sentBackText(req)) // ส่งกลับไปแล้ว รอผู้เขียนคำขอแก้ก่อน
    && !signBlockReason({ step, person, user, req }))
}

// ใครดูภาพลายเซ็นได้: คลัง · คนในหน่วยของใบ · ผู้เซ็นที่ดูแลหน่วยนั้น หรือมีช่องของคลัง (③ ⑤)
export function canViewSignatures({ user, person, req }) {
  if (['staff', 'admin'].includes(user?.role)) return true
  const mine = [user?.department, ...(person?.is_active ? person.departments || [] : [])].map(deptKey).filter(Boolean)
  if (mine.includes(deptKey(req?.department))) return true
  return !!person?.is_active && (person.steps || []).some(s => !DEPT_STEPS.includes(s))
}

// ยกเลิกได้เฉพาะเจ้าของลายเซ็น พยาน หรือ admin
export const canVoidSignature = (user, sig) =>
  !!user?.id && (user.role === 'admin' || [sig?.user_id, sig?.witness_user_id].includes(user.id))

// วันที่เซ็นตามเวลาไทย → [วัน, เดือน, ปี พ.ศ. 2 หลัก] สำหรับช่อง ว/ด/ป บนใบ
export function signDateParts(iso) {
  const [y, m, d] = new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10).split('-')
  return [String(+d), String(+m), String((+y + 543) % 100).padStart(2, '0')]
}

// ชื่อเดียวกันแม้เว้นวรรคต่างกัน — ชื่อบนใบพิมพ์ไว้ล่วงหน้า ต้องรู้ว่าคนเซ็นเป็นคนนั้นหรือคนแทน
export const samePerson = (a, b) => deptKey(a) !== '' && deptKey(a) === deptKey(b)

// ภาพลายเซ็นต้องเป็น PNG จริงและไม่ใหญ่เกิน (ลายเซ็นบนจอปกติ 5–20KB)
export const MAX_SIGN_CHARS = 200_000
export const isSignImage = (v) =>
  typeof v === 'string' && v.length <= MAX_SIGN_CHARS && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(v)
