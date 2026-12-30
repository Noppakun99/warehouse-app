// reqSign.test.js — Golden tests สำหรับ supabase/functions/_shared/reqSign.js · รัน: npm run test:reqsign
import assert from 'node:assert/strict'
import { signSnapshot, snapshotHash, signBlockReason, isSignImage, deptKey, MAX_SIGN_CHARS, stepStatusReason, canViewSignatures, canVoidSignature, signDateParts, samePerson, hasRegisteredHead, stepsToRemind, sendBackBlockReason, sentBackText } from '../../supabase/functions/_shared/reqSign.js'
import { strokeBox, hasSignature } from './signPad.js'

let n = 0
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++ }
const ok = (v, msg) => { assert.ok(v, msg); n++ }
const hash = (items, step) => snapshotHash(signSnapshot(items, step))

const A = { drug_code: '1000158', drug_name: 'ยา ก', drug_unit: 'เม็ด', requested_qty: 100, approved_qty: 100, picked_qty: null }
const B = { drug_code: '1000227', drug_name: 'ยา ข', drug_unit: 'เม็ด', requested_qty: 50, approved_qty: 50, picked_qty: 50 }

eq(await hash([A, B], 1), await hash([B, A], 1), 'ลำดับแถวไม่มีผล')
const cut = { ...B, approved_qty: 30, picked_qty: 30 }
eq(await hash([A, B], 1), await hash([A, cut], 1), 'คลังจ่ายน้อยลง ลายเซ็นช่อง 1 ไม่เสีย')
eq(await hash([A, B], 2), await hash([A, cut], 2), 'คลังจ่ายน้อยลง ลายเซ็นช่อง 2 ไม่เสีย')
for (const s of [3, 4, 5]) ok(await hash([A, B], s) !== await hash([A, cut], s), `จำนวนจ่ายเปลี่ยน ช่อง ${s} ต้องเซ็นใหม่`)
ok(await hash([A, B], 1) !== await hash([A, { ...B, requested_qty: 60 }], 1), 'ผู้เบิกแก้จำนวน ช่อง 1 ต้องเซ็นใหม่')
ok(await hash([A, B], 1) !== await hash([A], 1), 'ลบรายการ ต้องเซ็นใหม่')
eq(signSnapshot([{ ...B, picked_qty: 20 }], 4)[0].qty, 20, 'ใช้จำนวนที่จัดจริงก่อนจำนวนอนุมัติ')
eq(signSnapshot([{ ...B, picked_qty: 0 }], 4)[0].qty, 0, 'จัดได้ 0 ต้องเป็น 0 ไม่ย้อนไปจำนวนอนุมัติ')
eq(signSnapshot([A], 4)[0].qty, 100, 'ยังไม่จัด ใช้จำนวนอนุมัติ')

const person = { is_active: true, steps: [4], departments: ['ห้องยา G', 'ห้องยา 1'] }
const req = (department, status) => ({ department, status })
eq(signBlockReason({ step: 4, person, req: req('ห้องยา G', 'dispensed') }), null, 'เซ็นให้หน่วยแรก')
eq(signBlockReason({ step: 4, person, req: req('ห้องยา1', 'received') }), null, 'เซ็นให้หน่วยที่สอง (เว้นวรรคต่างกัน)')
ok(signBlockReason({ step: 4, person, req: req('ER (ฉุกเฉิน)', 'dispensed') }), 'หน่วยอื่นไม่ได้')
ok(signBlockReason({ step: 5, person, req: req('ห้องยา G', 'dispensed') }), 'ช่องที่ไม่มีสิทธิ์')
ok(signBlockReason({ step: 4, person, req: req('ห้องยา G', 'approved') }), 'ยังไม่จ่าย เซ็นรับไม่ได้')
ok(signBlockReason({ step: 4, person: { ...person, is_active: false }, req: req('ห้องยา G', 'dispensed') }), 'ปิดสิทธิ์แล้ว')
ok(signBlockReason({ step: 4, person: null, req: req('ห้องยา G', 'dispensed') }), 'ไม่มีทะเบียนผู้เซ็นและไม่รู้หน่วย')
// บัญชีที่ยังไม่มีชื่อในทะเบียน พิมพ์ชื่อเอง
const typed = (step, user, r) => signBlockReason({ step, person: null, user, req: r })
const er = { role: 'requester', department: 'ER (ฉุกเฉิน)' }
const erReq = { ...req('ER (ฉุกเฉิน)', 'dispensed'), head_registered: false }
eq([1, 2, 4].map(s => typed(s, er, erReq)), [null, null, null], 'พิมพ์ชื่อเองได้ ช่อง 1 2 4 ของหน่วยตัวเอง')
ok(typed(3, er, erReq), 'ผู้เบิกเซ็นช่องผู้จ่ายไม่ได้')
ok(typed(5, er, erReq) && typed(5, { role: 'admin', department: 'คลังยา' }, erReq), 'ช่องผู้อนุมัติพิมพ์ชื่อเองไม่ได้')
ok(typed(1, er, req('ห้องยา G', 'pending')), 'พิมพ์ชื่อเองให้หน่วยอื่นไม่ได้')
ok(typed(1, { role: 'requester', department: '' }, req('', 'pending')), 'ไม่มีหน่วยทั้งคู่ไม่ถือว่าตรงกัน')
ok(typed(4, er, req('ER (ฉุกเฉิน)', 'approved')), 'พิมพ์ชื่อเองก็ต้องรอจ่ายก่อน')
const gUser = { role: 'requester', department: 'ห้องยา G' }
const gReq = { ...req('ห้องยาG', 'dispensed'), head_registered: true }
ok(typed(2, gUser, gReq), 'หน่วยที่มีผู้เบิกในทะเบียนแล้ว ช่อง 2 ต้องเป็นคนนั้น')
eq([typed(1, gUser, gReq), typed(4, gUser, gReq)], [null, null], 'ช่อง 1 4 ยังพิมพ์ชื่อเองได้')
eq(typed(3, { role: 'staff', department: 'คลังยา' }, gReq), null, 'เจ้าหน้าที่คลังเซ็นผู้จ่ายได้')
ok(typed(3, { role: 'staff', department: 'ห้องยา G' }, gReq) && typed(3, { role: 'requester', department: 'คลังยา' }, gReq), 'ไม่ใช่เจ้าหน้าที่คลัง เซ็นผู้จ่ายไม่ได้')
const headP = { is_active: true, steps: [2], departments: ['ห้องยา G'] }
eq([hasRegisteredHead([headP], 'ห้องยาG'), hasRegisteredHead([headP], 'ER (ฉุกเฉิน)'), hasRegisteredHead([{ ...headP, is_active: false }], 'ห้องยา G'), hasRegisteredHead([{ ...headP, steps: [1] }], 'ห้องยา G'), hasRegisteredHead(null, 'ห้องยา G')],
  [true, false, false, false, false], 'หน่วยที่มีผู้เบิกในทะเบียน')
ok(signBlockReason({ step: 9, person, req: req('ห้องยา G', 'dispensed') }), 'ช่องไม่มีจริง')
const store = { is_active: true, steps: [3, 5], departments: [] }
eq(signBlockReason({ step: 3, person: store, req: req('ER (ฉุกเฉิน)', 'picking') }), null, 'ช่องของคลังเซ็นได้ทุกหน่วย')
ok(signBlockReason({ step: 3, person: store, req: req('ER (ฉุกเฉิน)', 'pending') }), 'ยังไม่อนุมัติ')
ok(signBlockReason({ step: 3, person: store, req: req('ER (ฉุกเฉิน)', 'rejected') }), 'ใบไม่อนุมัติ')
eq(signBlockReason({ step: 4, external: true, user: { role: 'staff' }, req: req('ศบส.4', 'dispensed') }), null, 'ผู้รับไม่มีบัญชี คลังเป็นพยาน')
ok(signBlockReason({ step: 4, external: true, user: { role: 'requester' }, req: req('ศบส.4', 'dispensed') }), 'ผู้เบิกเป็นพยานไม่ได้')
ok(signBlockReason({ step: 5, external: true, user: { role: 'admin' }, req: req('ศบส.4', 'dispensed') }), 'เซ็นแทนได้แค่ช่อง 4')
eq(deptKey(' ห้องยา  G '), 'ห้องยาG', 'deptKey')

// เตือนให้เซ็น
const remind = (user, p, r, signedSteps) => stepsToRemind({ user, person: p, req: r, signedSteps })
const erNew = { ...erReq, status: 'pending' }
eq(remind(er, null, erNew), [1, 2], 'ส่งใบแล้วเตือนผู้ขอเบิก ช่อง 1 2')
eq(remind(er, null, erReq), [1, 2, 4], 'จ่ายแล้วเตือนผู้รับเพิ่ม')
eq(remind(er, null, erReq, [1, 2, 4]), [], 'เซ็นครบเลิกเตือน')
eq(remind(gUser, null, gReq), [1, 4], 'มีผู้เบิกในทะเบียนแล้ว ไม่เตือนช่อง 2 คนอื่น')
eq(remind({ role: 'staff', department: 'คลังยา' }, headP, gReq), [2], 'หัวหน้าถูกเตือนเฉพาะช่อง 2')
const storeUser = { role: 'staff', department: 'คลังยา' }
eq([remind(storeUser, null, { ...gReq, status: 'ready' }), remind(storeUser, null, gReq)], [[], [3]], 'เจ้าหน้าที่คลังถูกเตือนหลังจ่ายยา')
eq(remind(storeUser, { is_active: true, steps: [5], departments: [] }, gReq), [], 'ช่อง 5 ไม่เตือน')
// ส่งกลับแก้ไข (ช่อง 2)
const back = (user, person, r) => sendBackBlockReason({ user, person, req: r })
eq(back(er, null, erNew), null, 'หน่วยที่ไม่มีหัวหน้าในทะเบียน คนในหน่วยส่งกลับได้')
eq(back(headP ? { role: 'staff', department: 'คลังยา' } : null, headP, { ...gReq, status: 'pending' }), null, 'หัวหน้าในทะเบียนส่งกลับได้')
ok(back(gUser, null, { ...gReq, status: 'pending' }), 'คนอื่นในหน่วยที่มีหัวหน้าแล้ว ส่งกลับไม่ได้')
ok(back(er, null, { ...erNew, sheet_entered_at: '2026-12-30' }), 'ลงชีทแล้วส่งกลับไม่ได้')
ok(back(er, null, { ...erNew, status: 'approved' }), 'คลังอนุมัติแล้วส่งกลับไม่ได้')
const sentBack = { ...erNew, sent_back_at: '2026-12-30', sent_back_by: 'หัวหน้า ก', sent_back_reason: 'ลดจำนวน' }
eq(sentBackText(sentBack), 'หัวหน้า ก ส่งกลับแก้ไข: ลดจำนวน', 'ข้อความป้ายส่งกลับ')
eq([sentBackText(erNew), sentBackText({ ...sentBack, status: 'dispensed' })], ['', ''], 'ไม่ได้ส่งกลับ/จ่ายแล้ว ไม่มีป้าย')
eq(remind(er, null, sentBack), [1], 'ส่งกลับแล้วไม่เตือนช่อง 2 จนกว่าจะแก้')
eq([remind(er, null, gReq), remind(er, null, { ...erReq, status: 'rejected' })], [[], []], 'ใบหน่วยอื่น/ไม่อนุมัติ ไม่เตือน')

const png = 'data:image/png;base64,iVBORw0KGgoAAAA='
eq([isSignImage(png), isSignImage(png.replace('png', 'svg+xml')), isSignImage(png + '"><script>'), isSignImage(''), isSignImage(null), isSignImage(png.replace('=', 'A'.repeat(MAX_SIGN_CHARS)))],
  [true, false, false, false, false, false], 'ภาพลายเซ็น')
ok(stepStatusReason(5, req('ห้องยา G', 'pending')), 'ยังไม่จ่าย ช่อง 5 ยังไม่ถึงเวลา')
eq(stepStatusReason(1, req('ห้องยา G', 'pending')), null, 'ช่อง 1 เซ็นได้ตั้งแต่ส่งใบ')

const G = req('ห้องยา G', 'dispensed')
const view = (user, p = null) => canViewSignatures({ user, person: p, req: G })
ok(view({ role: 'staff' }), 'คลังดูภาพได้')
ok(view({ role: 'requester', department: 'ห้องยาG' }), 'คนในหน่วยของใบดูได้')
ok(!view({ role: 'requester', department: 'ER (ฉุกเฉิน)' }), 'หน่วยอื่นดูภาพไม่ได้')
ok(!view({ role: 'requester', department: '' }), 'ไม่มีหน่วย ดูไม่ได้')
ok(view({ role: 'requester', department: 'ห้องยา 1' }, person), 'ผู้เซ็นที่ดูแลสองหน่วยดูได้')
ok(!view({ role: 'requester', department: 'ห้องยา 1' }, { ...person, is_active: false }), 'ผู้เซ็นที่ปิดแล้วดูไม่ได้')
ok(canVoidSignature({ id: 'a', role: 'staff' }, { user_id: null, witness_user_id: 'a' }), 'พยานยกเลิกได้')
ok(!canVoidSignature({ id: 'b', role: 'staff' }, { user_id: 'a', witness_user_id: null }), 'คนอื่นยกเลิกไม่ได้')
ok(!canVoidSignature({ role: 'staff' }, {}), 'ไม่มี id ไม่ถือว่าเป็นเจ้าของ')

eq(signDateParts('2026-12-29T03:45:00Z'), ['29', '12', '69'], 'วันที่เซ็น พ.ศ.')
eq(signDateParts('2026-12-31T17:30:00Z'), ['1', '1', '70'], 'หลังเที่ยงคืนเวลาไทย = วันถัดไป')
ok(samePerson('นางสาวก  ข', 'นางสาวก ข'), 'เว้นวรรคต่างกันคือคนเดียวกัน')
ok(!samePerson('', ''), 'ชื่อว่างไม่ถือว่าเป็นคนเดียวกัน')

ok(!hasSignature([[{ x: 5, y: 5 }]]), 'แตะจุดเดียวไม่ใช่ลายเซ็น')
ok(hasSignature([[{ x: 0, y: 0 }, { x: 80, y: 30 }]]), 'ลากจริงนับเป็นลายเซ็น')
const box = strokeBox([[{ x: 100, y: 50 }, { x: 300, y: 52 }]])
ok(box.h === 44 && box.y + box.h / 2 === 51, 'ขีดเตี้ยได้กรอบขั้นต่ำและอยู่กลาง')

console.log(`reqSign: ผ่าน ${n} ข้อ`)
