// Golden tests — src/lib/subViews.js (ค้นหาระบบรองในช่องค้นหารวม) · รัน: npm run test:subviews
import fs from 'node:fs'
import { SUB_VIEWS, subViewId, visibleSubViews, searchSubViews } from './subViews.js'

let pass = 0, fail = 0
const eq = (got, want, label) => {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { pass++ } else { fail++; console.log(`  FAIL ${label}\n       got  ${g}\n       want ${w}`) }
}
const all = () => true
const admin = visibleSubViews('admin', all)
const first = (q, views = admin) => { const v = searchSubViews(views, q)[0]; return v ? subViewId(v) : null }

for (const q of ['5แฟ้ม', '5 แฟ้ม', 'ห้าแฟ้ม', '๕ แฟ้ม', 'dmsic', 'DMSIC', 'แฟ้ม']) eq(first(q), 'ledger:dmsic', `ค้น "${q}"`)
eq(first('จัดตาม po'), 'receive:po', 'จัดตาม PO')
eq(first('ตรวจนับประจำปี'), 'stockcount:annual', 'ตรวจนับประจำปี')
eq(first('ยาใกล้หมดอายุ'), 'dashboard:expiry', 'ยาใกล้หมดอายุ')
eq(first('นำเข้า excel'), 'a:excelSync', 'นำเข้า Excel')
eq(first('ไม่มีระบบนี้'), null, 'ไม่เจอ')
// คำค้นยาวแบบภาษาพูดที่มีคำเรียกอยู่ข้างใน (23/12/2569) — ชื่อยาต้องไม่ไปชนระบบย่อย
eq(first('ดึงข้อมูล 5แฟ้ม เดือนนี้'), 'ledger:dmsic', 'ประโยคมี 5แฟ้ม')
eq(first('ยาexp 90วัน'), 'dashboard:expiry', 'ประโยคมี exp')
eq(first('ยาพาราเซตามอล'), null, 'ชื่อยาไม่ชนระบบย่อย')
eq(searchSubViews(admin, '  '), [], 'คำค้นว่าง')

// สิทธิ์: ผู้เบิกเห็นเฉพาะเมนูแม่ที่ตัวเองเข้าได้ + roles ของแท็บ
const REQ_PAGES = ['requisition', 'receive', 'return', 'loan', 'inventory', 'dispense', 'stockcard', 'analytics', 'manual', 'survey']
const reqViews = visibleSubViews('requester', p => REQ_PAGES.includes(p))
eq(first('5แฟ้ม', reqViews), null, 'ผู้เบิกไม่เห็น 5 แฟ้ม')
eq(reqViews.filter(v => ['ledger', 'reorder', 'stockcount', 'return-policy', 'audit', 'linetask', 'receive-ap'].includes(v.page) || v.action).length, 0, 'ผู้เบิกไม่เห็นหน้าของคลัง')
eq(reqViews.some(v => ['return:review', 'manual:workflow', 'survey:summary', 'survey:paper', 'dashboard:formulary'].includes(subViewId(v))), false, 'ผู้เบิกไม่เห็นแท็บเฉพาะเจ้าหน้าที่')
eq(first('5แฟ้ม', visibleSubViews('requester', p => p === 'ledger')), 'ledger:dmsic', 'ผู้เบิกที่ได้ grant ทะเบียนคงคลัง → เห็น')
eq(visibleSubViews('staff', all).some(v => subViewId(v) === 'audit:usage'), false, 'สรุปการใช้งาน = admin เท่านั้น')

// ทุกแถวต้องไปถึงที่จริง: id ไม่ซ้ำ · page มี case ใน AppRoot · แถวที่มี view ต้องส่งค่าเข้า initialView
eq(new Set(SUB_VIEWS.map(subViewId)).size, SUB_VIEWS.length, 'id ไม่ซ้ำ')
const root = fs.readFileSync(new URL('../AppRoot.jsx', import.meta.url), 'utf8')
for (const v of SUB_VIEWS.filter(v => v.page && v.page !== 'dashboard')) eq(root.includes(`case '${v.page}':`), true, `AppRoot มีหน้า ${v.page}`)
for (const p of new Set(SUB_VIEWS.filter(v => v.view && v.page !== 'return-policy').map(v => v.page))) eq(root.includes(`viewFor('${p}')`), true, `AppRoot ส่ง viewFor('${p}')`)

console.log(fail ? `\n✗ ไม่ผ่าน ${fail}` : `\n✓ ผ่านทั้งหมด ${pass} assertions`)
process.exit(fail ? 1 : 0)
