// satisfactionSurvey.js — แบบประเมินความพึงพอใจการเบิกยาผ่านแอป (pure · golden test: satisfactionSurvey.test.js)
// ถ้อยคำต้องตรงใบกระดาษ Desktop\ยอดคงคลัง\HA_Forum27\แบบประเมินความพึงพอใจ\_สร้างแบบประเมิน.py — แก้ต้องแก้ทั้ง 2 ที่
// ผลใช้เป็นหลักฐาน HA27 → สรุปต้องไม่นับบัญชีทดสอบ/ผู้พัฒนา (excludeReason)

export const SURVEY_ROUND = '2569-1'
export const SURVEY_ROUND_LABEL = 'รอบที่ 1 (ธ.ค. 2569)'

export const SURVEY_SCALE = [
  { value: 5, label: 'มากที่สุด' },
  { value: 4, label: 'มาก' },
  { value: 3, label: 'ปานกลาง' },
  { value: 2, label: 'น้อย' },
  { value: 1, label: 'น้อยที่สุด' },
]

export const SURVEY_QUESTIONS = [
  { id: 'q1', text: 'ใช้งานง่าย เข้าใจขั้นตอนการเบิกยา' },
  { id: 'q2', text: 'ดูยอดคงเหลือและข้อมูลยาได้รวดเร็ว' },
  { id: 'q3', text: 'ลดการโทรหรือเดินมาสอบถามคลังยา' },
  { id: 'q4', text: 'ได้รับยาครบ ถูกต้อง ตรงตามรอบเบิก' },
  { id: 'q5', text: 'ความพึงพอใจโดยรวมต่อการเบิกยาผ่านแอป' },
]

export const SURVEY_USES = [
  { key: 'requisition', label: 'เบิกยาออนไลน์' },
  { key: 'stock', label: 'ดูยอดคงเหลือ/ข้อมูลยา' },
  { key: 'location', label: 'ดูที่เก็บยา (แผนผังคลังยา)' },
  { key: 'history', label: 'ดูประวัติเบิกจ่าย' },
]

// หน่วยงานที่แจกใบกระดาษ (ตรงชื่อ department ใน app_users)
export const SURVEY_PAPER_DEPTS = ['ห้องยา 1', 'ห้องยา G']

export const EXCLUDE_LABELS = {
  test: 'บัญชีทดสอบ',
  developer: 'ผู้พัฒนาระบบ (admin)',
}

/** เหตุผลที่ไม่นับคำตอบนี้ในสรุป — null = นับ */
export function excludeReason(row) {
  const u = String(row?.username || '').trim().toLowerCase()
  if (u.startsWith('test') || String(row?.department || '').trim() === 'ทดลองระบบ') return 'test'
  if (row?.role === 'admin') return 'developer'
  return null
}

// ใบเบิกที่ "จ่ายแล้ว" = ประเมินได้ (ตรง RequisitionApp — dispensed/received)
export const SURVEY_REQ_STATUSES = ['dispensed', 'received']

/** ใบเบิกที่ยังไม่มีใบประเมิน — ใหม่ก่อน (วันที่จ่าย แล้ววันที่เบิก) */
export function unsurveyedRequisitions(reqs = [], surveyedReqNumbers = []) {
  const done = new Set(surveyedReqNumbers)
  const when = r => String(r.dispensed_at || r.created_at || '')
  return reqs
    .filter(r => SURVEY_REQ_STATUSES.includes(r.status) && r.req_number && !done.has(r.req_number))
    .sort((a, b) => when(b).localeCompare(when(a)) || String(b.req_number).localeCompare(String(a.req_number)))
}

/** ตรวจคำตอบก่อนบันทึก — คืนข้อความผิดพลาดภาษาไทย หรือ null */
export function validateSurvey(form) {
  if (!String(form?.req_number || '').trim()) return 'กรุณาเลือกใบเบิกที่จะประเมิน'
  if (!String(form?.department || '').trim()) return 'กรุณาระบุหน่วยงาน'
  const missing = SURVEY_QUESTIONS.filter(q => ![1, 2, 3, 4, 5].includes(Number(form?.[q.id])))
  if (missing.length) return `กรุณาให้คะแนนให้ครบ (ยังไม่ได้ตอบข้อ ${missing.map(q => q.id.slice(1)).join(', ')})`
  return null
}

const round1 = n => Math.round(n * 10) / 10
const round2 = n => Math.round(n * 100) / 100

/** สรุปผลจากแถวในตาราง satisfaction_survey (ตัดแถวที่ excludeReason ≠ null) */
export function summarizeSurvey(rows = []) {
  const counted = []
  const excludedBy = {}
  for (const r of rows) {
    const why = excludeReason(r)
    if (why) excludedBy[why] = (excludedBy[why] || 0) + 1
    else counted.push(r)
  }

  const questions = SURVEY_QUESTIONS.map(q => {
    const vals = counted.map(r => Number(r[q.id])).filter(v => v >= 1 && v <= 5)
    const dist = Object.fromEntries(SURVEY_SCALE.map(s => [s.value, vals.filter(v => v === s.value).length]))
    const n = vals.length
    return {
      id: q.id, text: q.text, n, dist,
      mean: n ? round2(vals.reduce((a, b) => a + b, 0) / n) : null,
      pctHigh: n ? round1((dist[5] + dist[4]) * 100 / n) : null,
    }
  })

  const deptMap = new Map()
  for (const r of counted) {
    const d = String(r.department || '-').trim() || '-'
    const e = deptMap.get(d) || { department: d, n: 0, app: 0, paper: 0 }
    e.n++
    e[r.source === 'paper' ? 'paper' : 'app']++
    deptMap.set(d, e)
  }
  const byDept = [...deptMap.values()].sort((a, b) => b.n - a.n || a.department.localeCompare(b.department, 'th'))

  const uses = SURVEY_USES.map(u => ({ ...u, count: counted.filter(r => (r.uses || []).includes(u.key)).length }))
  const useOthers = counted.map(r => String(r.use_other || '').trim()).filter(Boolean)

  const comments = counted
    .filter(r => String(r.comment || '').trim())
    .map(r => ({ id: r.id, department: r.department, source: r.source, date: r.eval_date, comment: String(r.comment).trim() }))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))

  return {
    n: counted.length,
    app: counted.filter(r => r.source !== 'paper').length,
    paper: counted.filter(r => r.source === 'paper').length,
    excluded: Object.entries(excludedBy).map(([reason, count]) => ({ reason, label: EXCLUDE_LABELS[reason], count })),
    questions, byDept, uses, useOthers, comments,
  }
}
