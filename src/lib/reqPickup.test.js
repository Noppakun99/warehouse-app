// reqPickup.test.js — golden test ผู้มารับยา (คนห้องยา G มารับยาของห้องยา 1 · 18/12/2569)
// รัน: node src/lib/reqPickup.test.js
import { normalizePickup, hasPickup, isCrossDeptPickup, formatPickup, pickupStage, fmtPickupAt, pickupHeadline } from './reqPickup.js'

let pass = 0, fail = 0
function check(label, got, expect) {
  const ok = JSON.stringify(got) === JSON.stringify(expect)
  if (ok) pass++; else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}`)
  if (!ok) console.log(`   got:    ${JSON.stringify(got)}\n   expect: ${JSON.stringify(expect)}`)
}

// 1) normalizePickup
check('ชื่อว่าง = ไม่บันทึก', normalizePickup({ name: '  ', department: 'ห้องยา G' }, 'ห้องยา 1'), null)
check('ไม่ส่งอะไรมา = null', normalizePickup(undefined, 'ห้องยา 1'), null)
check('ตัดช่องว่างซ้ำ', normalizePickup({ name: ' สมใจ   ใจดี ', department: ' ห้องยา G ' }, 'ห้องยา 1'),
  { pickup_name: 'สมใจ ใจดี', pickup_department: 'ห้องยา G' })
check('หน่วยงานว่าง = หน่วยงานเจ้าของใบ', normalizePickup({ name: 'Kae', department: '' }, 'ห้องยา 1'),
  { pickup_name: 'Kae', pickup_department: 'ห้องยา 1' })
check('ไม่รู้หน่วยงานเลย = null', normalizePickup({ name: 'Kae' }, ''), { pickup_name: 'Kae', pickup_department: null })

// 2) hasPickup / isCrossDeptPickup
const r1 = { department: 'ห้องยา 1' }
check('ใบเก่าไม่มีคอลัมน์ = ไม่มีผู้มารับ', hasPickup(r1), false)
check('ชื่อเป็นช่องว่าง = ไม่มี', hasPickup({ ...r1, pickup_name: ' ' }), false)
check('ข้ามหน่วยงาน', isCrossDeptPickup({ ...r1, pickup_name: 'สมใจ', pickup_department: 'ห้องยา G' }), true)
check('หน่วยงานเดียวกัน ≠ ข้าม', isCrossDeptPickup({ ...r1, pickup_name: 'Kae', pickup_department: 'ห้องยา 1' }), false)
check('ไม่มีหน่วยงาน ≠ ข้าม', isCrossDeptPickup({ ...r1, pickup_name: 'Kae', pickup_department: null }), false)
check('มีหน่วยงานแต่ไม่มีชื่อ ≠ ข้าม', isCrossDeptPickup({ ...r1, pickup_name: '', pickup_department: 'ห้องยา G' }), false)

// 3) formatPickup
check('ข้ามหน่วยงาน ขึ้นวงเล็บ', formatPickup({ ...r1, pickup_name: 'สมใจ', pickup_department: 'ห้องยา G' }), 'สมใจ (ห้องยา G)')
check('หน่วยงานเดียวกัน ชื่ออย่างเดียว', formatPickup({ ...r1, pickup_name: 'Kae', pickup_department: 'ห้องยา 1' }), 'Kae')
check('ไม่มี = ว่าง', formatPickup(r1), '')
check('null req', formatPickup(null), '')

// 4) pickupStage (คิวข้อ 88 ส่งต่อการรับยาให้คนรับ)
check('ใบเก่าไม่มีคอลัมน์ = none', pickupStage(r1), 'none')
check('null req = none', pickupStage(null), 'none')
check('มีแค่ชื่อผู้มารับ (ข้อ 87) ไม่มี user = none', pickupStage({ ...r1, pickup_name: 'สมใจ' }), 'none')
check('เลือกคนรับแล้ว = assigned', pickupStage({ ...r1, pickup_user_id: 'u1', pickup_confirmed_at: null }), 'assigned')
check('คนรับกดรับของแล้ว = picked', pickupStage({ ...r1, pickup_user_id: 'u1', pickup_confirmed_at: '2026-12-21T09:00:00Z' }), 'picked')
check('มี confirmed แต่ไม่มี user (ข้อมูลเพี้ยน) = none', pickupStage({ ...r1, pickup_confirmed_at: '2026-12-21T09:00:00Z' }), 'none')

// 5) หัวข้อ + เวลา
const g = { ...r1, pickup_user_id: 'u1', pickup_name: 'สมใจ', pickup_department: 'ห้องยา G' }
check('หัวข้อ assigned', pickupHeadline(g), 'รอ สมใจ (ห้องยา G) กดรับของจากคลัง')
check('หัวข้อ picked', pickupHeadline({ ...g, pickup_confirmed_at: '2026-12-21T03:31:00Z' }), 'สมใจ (ห้องยา G) รับของแล้ว — ตรวจของแล้วยืนยัน')
check('หัวข้อ none = ว่าง', pickupHeadline(r1), '')
check('เวลาว่าง', fmtPickupAt(null), '')
check('เวลาอ่านไม่ได้', fmtPickupAt('xx'), '')
check('เวลา พ.ศ.', fmtPickupAt(new Date(2026, 11, 21, 9, 5).toISOString()), '21/12/2569 09:05')

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
