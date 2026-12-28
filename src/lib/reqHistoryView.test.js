// reqHistoryView.test.js — golden test หน้าประวัติการเบิกยาของผู้เบิก (คิวข้อ 57 · 58 · 63)
// รัน: node src/lib/reqHistoryView.test.js
import { itemLots, itemMatchesQuery, reqMatchesQuery, historyDrug, drugLinesFor, summarizeDrugLines, canRequesterModify } from './reqHistoryView.js'

let pass = 0, fail = 0
function check(label, got, expect) {
  const ok = JSON.stringify(got) === JSON.stringify(expect)
  if (ok) pass++; else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}`)
  if (!ok) console.log(`   got:    ${JSON.stringify(got)}\n   expect: ${JSON.stringify(expect)}`)
}

const para = (o) => ({ drug_code: '1000135', drug_name: 'Paracetamol 500 mg', drug_unit: 'เม็ด', ...o })
const list = [
  { id: 'r3', status: 'pending', created_at: '2026-12-15T02:00:00Z', requester_name: 'jeab', requisition_items: [
    para({ id: 'i5', requested_qty: 2000 }),
  ] },
  { id: 'r2', status: 'received', created_at: '2026-12-02T03:00:00Z', requester_name: 'Earnd', requisition_items: [
    para({ id: 'i3', requested_qty: 2000, picked_qty: 1000, picked_allocation: [{ lot: '607', exp: '2027-11-30', base: 1000 }] }),
    { id: 'i4', drug_code: '1000020', drug_name: 'Amlodipine 5 mg', drug_unit: 'เม็ด', requested_qty: 500, picked_qty: 500, picked_lot: 'A12X', picked_exp: '2028-01-31' },
  ] },
  { id: 'r1', status: 'dispensed', created_at: '2026-11-24T01:00:00Z', requester_name: 'jeab', requisition_items: [
    // ชื่อในใบเก่าต่างจากปัจจุบัน แต่รหัสเดียวกัน → ต้องขึ้นในตารางยาเดียวกัน
    para({ id: 'i1', drug_name: 'Paracetamol 500mg tab', requested_qty: 3000, picked_qty: 3000, picked_allocation: [{ lot: '608', exp: '2028-03-31', base: 2000 }, { lot: '607', exp: '2027-11-30', base: 1000 }] }),
    para({ id: 'i2', requested_qty: 0, item_note: 'ได้ยาไปแล้ว 1000' }),
  ] },
]

// 1) lot ที่จ่าย
check('lot จาก picked_allocation', itemLots(list[2].requisition_items[0]).map(l => l.lot), ['608', '607'])
check('ไม่มี allocation ใช้ picked_lot', itemLots(list[1].requisition_items[1]), [{ lot: 'A12X', exp: '2028-01-31', base: null }])
check('ยังไม่จัด = ไม่มี lot', itemLots(list[0].requisition_items[0]), [])

// 2) ค้นชื่อยา หรือ lot (ข้อ 57)
check('ค้นชื่อไม่สนตัวพิมพ์', itemMatchesQuery(list[1].requisition_items[1], 'amlo'), true)
check('ค้น lot ใน allocation', list.filter(r => reqMatchesQuery(r, '607')).map(r => r.id), ['r2', 'r1'])
check('ค้น lot เดี่ยว (picked_lot)', list.filter(r => reqMatchesQuery(r, 'a12x')).map(r => r.id), ['r2'])
check('คำค้นว่าง = ทุกใบ', list.filter(r => reqMatchesQuery(r, '  ')).length, 3)
check('ไม่เจอ', list.filter(r => reqMatchesQuery(r, 'zzz')).length, 0)

// 3) ตารางรายยา (ข้อ 63)
const drug = historyDrug(list, 'Paracetamol 500 mg')
check('historyDrug เก็บรหัสของชื่อที่เลือก', drug, { name: 'Paracetamol 500 mg', codes: ['1000135'] })
const rows = drugLinesFor(list, drug)
check('จับด้วยรหัส รวมใบที่ชื่อเก่าต่าง · เรียงใหม่→เก่า', rows.map(r => r.item.id), ['i5', 'i3', 'i1', 'i2'])
check('ใบยังไม่จ่าย = จ่าย null', rows[0].dispensed, null)
check('ใบรับแล้ว = picked_qty', rows[1].dispensed, 1000)
check('ได้ยาไปแล้ว ขอ 0 จ่าย null', [rows[3].alreadyGot, rows[3].requested, rows[3].dispensed], [true, 0, null])
check('ยาอื่นไม่ปน', rows.some(r => r.item.drug_code === '1000020'), false)
check('ยอดรวม: 3 ใบ (ไม่นับบรรทัดได้ยาไปแล้ว) ขอ 7000 จ่าย 4000',
  summarizeDrugLines(rows), { reqCount: 3, units: [{ unit: 'เม็ด', requested: 7000, dispensed: 4000 }] })
check('ยาไม่มีรหัส จับด้วยชื่อ', drugLinesFor([{ id: 'x', status: 'pending', created_at: '', requisition_items: [{ id: 'n1', drug_name: 'ถุงซิบ 9x13', requested_qty: 2 }] }],
  { name: 'ถุงซิบ 9x13', codes: [] }).length, 1)
check('หน่วยต่างกันไม่บวกปน', summarizeDrugLines([
  { req: { id: 'a' }, unit: 'เม็ด', requested: 10, dispensed: 10, alreadyGot: false },
  { req: { id: 'b' }, unit: 'แผง', requested: 2, dispensed: null, alreadyGot: false },
]).units, [{ unit: 'เม็ด', requested: 10, dispensed: 10 }, { unit: 'แผง', requested: 2, dispensed: 0 }])
check('ไม่ได้เลือกยา = ไม่มีแถว', drugLinesFor(list, null), [])

// 4) สิทธิ์แก้/ลบ (ข้อ 58) — เห็นทั้งหน่วยงาน แต่แก้ได้เฉพาะใบตัวเอง
check('ใบตัวเอง pending แก้ได้', canRequesterModify(list[0], 'jeab'), true)
check('ใบคนอื่นในหน่วยงาน แก้ไม่ได้', canRequesterModify(list[0], 'Earnd'), false)
check('ชื่อมีช่องว่างหัวท้ายยังตรง', canRequesterModify({ ...list[0], requester_name: ' jeab ' }, 'jeab'), true)
check('คลังลงชีทแล้ว แก้ไม่ได้', canRequesterModify({ ...list[0], sheet_entered_at: '2026-12-15T03:00:00Z' }, 'jeab'), false)
check('ไม่ใช่ pending แก้ไม่ได้', canRequesterModify(list[2], 'jeab'), false)
check('ชื่อว่าง แก้ไม่ได้', canRequesterModify({ ...list[0], requester_name: '' }, ''), false)
const behalf = { ...list[0], requester_name: '', created_by_name: 'สมชาย', created_by_department: 'คลังยา' }
check('คลังเบิกแทน (ไม่มีชื่อผู้เบิก) คลังแก้ได้', canRequesterModify(behalf, '', { proxy: true }), true)
check('คลังเบิกแทน ลงชีทแล้ว แก้ไม่ได้', canRequesterModify({ ...behalf, sheet_entered_at: '2026-12-15T03:00:00Z' }, '', { proxy: true }), false)
check('คลังแก้ใบที่หน่วยงานส่งเองไม่ได้', canRequesterModify(list[0], '', { proxy: true }), false)
check('ผู้เบิกแก้ใบที่คลังเบิกแทนไม่ได้', canRequesterModify(behalf, 'jeab'), false)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
