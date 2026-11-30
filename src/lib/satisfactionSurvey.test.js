// satisfactionSurvey.test.js — Golden tests สำหรับ src/lib/satisfactionSurvey.js (แบบประเมินความพึงพอใจการเบิกยา)
// รัน: node src/lib/satisfactionSurvey.test.js  (npm run test:survey)
// บัญชีจริง 30/11/2569: ห้องยา 1 = Kae/Jomjam/Pannapat · ห้องยา G = jeab/Earnd/F(staff) · test = บัญชีทดสอบห้องยา G · Kao_9 = admin ผู้พัฒนา

import {
  SURVEY_QUESTIONS, SURVEY_USES, excludeReason, validateSurvey, summarizeSurvey, unsurveyedRequisitions,
} from './satisfactionSurvey.js'

let pass = 0, fail = 0
const fails = []
const eq = (a, e, label) => {
  if (JSON.stringify(a) === JSON.stringify(e)) { pass++; return }
  fail++; fails.push(`  ✗ ${label}\n     expected: ${JSON.stringify(e)}\n     actual:   ${JSON.stringify(a)}`)
}
const section = (n) => console.log(`\n=== ${n} ===`)

section('ชุดคำถามตรงใบกระดาษ')
eq(SURVEY_QUESTIONS.map(q => q.id), ['q1', 'q2', 'q3', 'q4', 'q5'], 'id q1–q5 ตรงคอลัมน์ตาราง')
eq(SURVEY_USES.length, 4, '4 ตัวเลือก + อื่น ๆ (use_other)')

section('excludeReason')
eq(excludeReason({ username: 'test', role: 'requester', department: 'ห้องยา G' }), 'test', 'บัญชี test ห้องยา G')
eq(excludeReason({ username: 'Test2', role: 'staff', department: 'คลังยา' }), 'test', 'ขึ้นต้น test ไม่สนตัวพิมพ์')
eq(excludeReason({ username: 'x', role: 'requester', department: 'ทดลองระบบ' }), 'test', 'หน่วยงานทดลองระบบ')
eq(excludeReason({ username: 'Kao_9', role: 'admin', department: 'คลังยา' }), 'developer', 'admin = ผู้พัฒนา')
eq(excludeReason({ username: 'Kae', role: 'requester', department: 'ห้องยา 1' }), null, 'ผู้เบิกจริง นับ')
eq(excludeReason({ username: 'F', role: 'staff', department: 'ห้องยา G' }), null, 'staff ห้องยา G นับ')
eq(excludeReason({ username: null, role: null, source: 'paper', department: 'ห้องยา 1' }), null, 'ใบกระดาษ นับ')

section('validateSurvey')
const full = { req_number: 'REQ-20261120-6883', department: 'ห้องยา 1', q1: 5, q2: 4, q3: 3, q4: 2, q5: 1 }
eq(validateSurvey(full), null, 'ตอบครบ')
eq(validateSurvey({ ...full, req_number: '' }), 'กรุณาเลือกใบเบิกที่จะประเมิน', 'ไม่ได้เลือกใบเบิก (1 ใบเบิก = 1 ใบประเมิน)')
eq(validateSurvey({ ...full, department: ' ' }), 'กรุณาระบุหน่วยงาน', 'ไม่มีหน่วยงาน')
eq(validateSurvey({ ...full, q2: null, q5: 0 }), 'กรุณาให้คะแนนให้ครบ (ยังไม่ได้ตอบข้อ 2, 5)', 'ขาดข้อ 2 และ 0 ไม่ใช่คะแนน')
eq(validateSurvey({ ...full, q3: '4' }), null, "คะแนนเป็น string '4' จากฟอร์ม")

section('unsurveyedRequisitions')
const reqs = [
  { req_number: 'REQ-A', status: 'dispensed', created_at: '2026-11-17T01:00:00Z', dispensed_at: '2026-11-23T03:00:00Z' },
  { req_number: 'REQ-B', status: 'received', created_at: '2026-11-20T01:00:00Z', dispensed_at: '2026-11-24T03:00:00Z' },
  { req_number: 'REQ-C', status: 'approved', created_at: '2026-11-27T01:00:00Z', dispensed_at: null },
  { req_number: 'REQ-D', status: 'dispensed', created_at: '2026-11-25T01:00:00Z', dispensed_at: '2026-11-26T03:00:00Z' },
]
eq(unsurveyedRequisitions(reqs, []).map(r => r.req_number), ['REQ-D', 'REQ-B', 'REQ-A'], 'จ่ายแล้วเท่านั้น (ไม่เอา approved) · จ่ายล่าสุดก่อน')
eq(unsurveyedRequisitions(reqs, ['REQ-B', 'REQ-X']).map(r => r.req_number), ['REQ-D', 'REQ-A'], 'ตัดใบที่ประเมินแล้ว')
eq(unsurveyedRequisitions([], ['REQ-A']), [], 'ไม่มีใบ')

section('summarizeSurvey')
const rows = [
  { id: 1, source: 'app', username: 'Kae', role: 'requester', department: 'ห้องยา 1', uses: ['requisition', 'stock'], q1: 5, q2: 4, q3: 5, q4: 4, q5: 5, comment: 'อยากให้แจ้งเตือนตอนยามา', eval_date: '2026-12-01' },
  { id: 2, source: 'paper', username: null, role: null, department: 'ห้องยา 1', uses: ['requisition'], use_other: 'ดูวันหมดอายุ', q1: 4, q2: 3, q3: 4, q4: 5, q5: 4, comment: '', eval_date: '2026-11-30' },
  { id: 3, source: 'app', username: 'jeab', role: 'requester', department: 'ห้องยา G', uses: ['requisition', 'history'], q1: 3, q2: 5, q3: 2, q4: 4, q5: 4, comment: 'ดี', eval_date: '2026-12-02' },
  { id: 4, source: 'app', username: 'test', role: 'requester', department: 'ห้องยา G', uses: ['stock'], q1: 1, q2: 1, q3: 1, q4: 1, q5: 1, comment: 'ทดสอบ' },
  { id: 5, source: 'app', username: 'Kao_9', role: 'admin', department: 'คลังยา', uses: [], q1: 5, q2: 5, q3: 5, q4: 5, q5: 5 },
]
const s = summarizeSurvey(rows)
eq([s.n, s.app, s.paper], [3, 2, 1], 'นับ 3 (app 2 · paper 1) ไม่นับ test/admin')
eq(s.excluded, [{ reason: 'test', label: 'บัญชีทดสอบ', count: 1 }, { reason: 'developer', label: 'ผู้พัฒนาระบบ (admin)', count: 1 }], 'บอกจำนวนที่ไม่นับ + เหตุผล')
eq(s.questions[0], { id: 'q1', text: 'ใช้งานง่าย เข้าใจขั้นตอนการเบิกยา', n: 3, dist: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 1 }, mean: 4, pctHigh: 66.7 }, 'ข้อ 1: 5,4,3 → 4.00 · 4–5 = 66.7%')
eq([s.questions[2].mean, s.questions[2].pctHigh], [3.67, 66.7], 'ข้อ 3: 5,4,2 → 3.67')
eq(s.byDept, [{ department: 'ห้องยา 1', n: 2, app: 1, paper: 1 }, { department: 'ห้องยา G', n: 1, app: 1, paper: 0 }], 'แยกหน่วยงาน + แหล่ง')
eq(s.uses.map(u => u.count), [3, 1, 0, 1], 'นับการใช้งาน (ไม่นับ test)')
eq(s.useOthers, ['ดูวันหมดอายุ'], 'อื่น ๆ')
eq(s.comments.map(c => c.id), [3, 1], 'ข้อเสนอแนะ ใหม่ก่อน · ไม่เอาช่องว่าง · ไม่เอา test')
eq(Object.keys(s.comments[0]).includes('username'), false, 'ข้อเสนอแนะไม่มีชื่อบัญชี')
eq(summarizeSurvey([]).questions[0].mean, null, 'ไม่มีคำตอบ → mean null ไม่ใช่ NaN')

console.log(fails.join('\n'))
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
