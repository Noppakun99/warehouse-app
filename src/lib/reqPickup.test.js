// reqPickup.test.js — golden test ผู้มารับยา (คนห้องยา G มารับยาของห้องยา 1 · 18/12/2569)
// รัน: node src/lib/reqPickup.test.js
import { normalizePickup, hasPickup, isCrossDeptPickup, formatPickup } from './reqPickup.js'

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

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
