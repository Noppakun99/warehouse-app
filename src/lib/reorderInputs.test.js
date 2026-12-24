// Golden tests — src/lib/reorderInputs.js (ข้อมูลเข้าหน้าวิเคราะห์สั่งซื้อ + การ์ดเสนอแจ้งซื้อ)
// รัน: npm run test:reorderinputs

import { codeKey, parseExpToDate, buildStockInfo, runReorderAnalysis } from './reorderInputs.js'
import { STATUS } from './reorder.js'

let pass = 0, fail = 0
const eq = (got, want, label) => {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { pass++ } else { fail++; console.log(`  FAIL ${label}\n       got  ${g}\n       want ${w}`) }
}
const section = (t) => console.log(`\n=== ${t} ===`)

section('codeKey')
eq(codeKey(' S003 '), 's003', 'ตัวเล็ก + ตัดช่องว่าง')
eq(codeKey('001000158'), '1000158', 'ตัด 0 นำหน้า')
eq(codeKey('1.000158E6'), '1000158', 'scientific notation จาก Excel')
eq(codeKey(null), '', 'null')

section('parseExpToDate')
eq(parseExpToDate('26/03/2572')?.getFullYear(), 2029, 'พ.ศ. → ค.ศ.')
eq(parseExpToDate('2029-03')?.getMonth(), 2, 'YYYY-MM')
eq(parseExpToDate('-'), null, 'ขีด = ไม่มีวันหมดอายุ')

section('buildStockInfo')
const now = new Date(2026, 11, 24)
const inv = {
  a: [{ code: '1000158', name: 'Ismo 20mg', qty: '2', unit: '100เม็ด', type: 'Tablet', exp: '02/09/2027' },
      { code: '1000158', name: 'Ismo 20mg', qty: '0', unit: '100เม็ด', type: 'Tablet', exp: '01/01/2027' }],
  b: [{ code: 'S003', name: 'ถุงซิบใส', qty: '75', unit: 'กิโลกรัม', type: 'เวชภัณฑ์มิใช่ยา', exp: '-' },
      { code: 'S003', name: 'ถุงซิบใส', qty: '72', unit: 'กิโลกรัม', type: 'เวชภัณฑ์มิใช่ยา', exp: '-' }],
}
const si = buildStockInfo(inv, now)
eq(si['1000158'].stock, 200, 'คงเหลือเป็นหน่วยเล็กสุด (2 × 100เม็ด)')
eq(si['1000158'].nearestExpiryDays > 250, true, 'lot qty 0 ไม่นับวันหมดอายุใกล้สุด')
eq(si.s003.stock, 147, 'รหัสตัวอักษรรวมทุกแถว · key ตัวเล็ก')
eq(si.s003.rawCode, 'S003', 'เก็บรหัสตัวพิมพ์เดิม')

section('runReorderAnalysis — รหัสมีตัวอักษร: ยอดเบิกต้องรวมกับคงเหลือเป็นแถวเดียว (บั๊ก 24/12/2569)')
const months = ['2026-08', '2026-09', '2026-10', '2026-11']
const usage = {
  S003: { name: 'ถุงซิบใส', unit: 'กิโลกรัม', months: { '2026-08': 30, '2026-09': 30, '2026-10': 30, '2026-11': 30 } },
  1000158: { name: 'Ismo 20mg', unit: '100เม็ด', months: { '2026-11': 400 } },
}
const out = runReorderAnalysis({ stockInfo: si, usage, configMap: {}, receiptInfo: {}, months, leadDefault: 20 })
const s003 = out.rows.filter(r => codeKey(r.code) === 's003')
eq(s003.length, 1, 'S003 เหลือแถวเดียว')
eq(s003[0]?.code, 'S003', 'แสดงรหัสตัวพิมพ์เดิม')
eq(s003[0]?.stock, 147, 'คงเหลือ 147')
eq(s003[0]?.avgMonth, 30, 'เรท 30/เดือน')
eq(s003[0]?.status, STATUS.SUFFICIENT, '147 > ROP → คงคลังเพียงพอ (เดิมขึ้นหมดสต็อค)')
eq(out.rows.length, 2, 'รวม 2 รหัส')

section('runReorderAnalysis — ยอดเบิกรหัสที่ไม่มีในคลัง + เขียนรหัสต่างตัวพิมพ์ = รวมยอด')
const out2 = runReorderAnalysis({
  stockInfo: {}, configMap: {}, receiptInfo: {}, months, leadDefault: 20,
  usage: { S099: { name: 'ตลับยา', unit: 'ตลับ', months: { '2026-11': 10 } }, s099: { name: '', unit: 'ตลับ', months: { '2026-11': 5, '2026-10': 4 } } },
})
eq(out2.rows.length, 1, 'แถวเดียว')
eq(out2.rows[0].code, 'S099', 'รหัสตัวพิมพ์แรกที่เจอ')
eq(out2.rows[0].name, 'ตลับยา', 'ชื่อจากแถวที่มีชื่อ')
eq(out2.rows[0].max, 15, 'พ.ย. 10 + 5 = 15')
eq(out2.rows[0].status, STATUS.OUT_OF_STOCK, 'ไม่มีในคลัง = หมดสต็อค')

section('runReorderAnalysis — แปลงหน่วยซื้อ + ค่าจากบิลล่าสุด')
const out3 = runReorderAnalysis({
  stockInfo: si, usage: {}, configMap: {}, months, leadDefault: 20,
  receiptInfo: { 1000158: { unit: '100เม็ด', factor: 100, supplier: 'บริษัท ก', pricePerUnit: 70, receiveDate: '2026-12-01', leadTimeAvg: 12, leadTimeBills: 3 } },
})
const ismo = out3.rows.find(r => r.code === '1000158')
eq([ismo.stock, ismo.unit, ismo.packFactor, ismo.leadTimeDays, ismo.supplier, ismo.receiveDate], [2, '100เม็ด', 100, 12, 'บริษัท ก', '2026-12-01'], 'คงเหลือ 2 กล่อง · LT จากบิล')

section('runReorderAnalysis — ลำดับ LT: ตั้งเอง → เฉลี่ยบิลซื้อ → ค่าตั้งต้น (บั๊ก LT 15 ทุกรหัส 24/12/2569)')
const ltOf = (cfg, rc) => {
  const o = runReorderAnalysis({ stockInfo: si, usage: {}, months, leadDefault: 20, configMap: cfg ? { 1000158: cfg } : {}, receiptInfo: rc ? { 1000158: rc } : {} })
  const x = o.rows.find(r => r.code === '1000158')
  return [x.leadTimeDays, x.leadTimeSource]
}
const rc12 = { unit: '100เม็ด', factor: 100, leadTimeAvg: 12, leadTimeBills: 3 }
eq(ltOf({ lead_time_days: null }, rc12), [12, 'bills'], 'config LT ว่าง → เฉลี่ยบิล')
eq(ltOf({ lead_time_days: 25 }, rc12), [25, 'manual'], 'ตั้งเองในแก้ Master ชนะบิล')
eq(ltOf({ lead_time_days: '15.00' }, rc12), [15, 'manual'], 'ค่า numeric จาก DB เป็น string → แปลงเป็นตัวเลข')
eq(ltOf(null, { unit: '100เม็ด', factor: 100, leadTimeAvg: 0, leadTimeBills: 2 }), [0, 'bills'], 'บิลมี LT 0 จริง → 0 (Excel AVERAGEIFS ได้ 0 ไม่ใช่ 20)')
eq(ltOf(null, { unit: '100เม็ด', factor: 100, leadTimeAvg: 0, leadTimeBills: 0 }), [20, 'default'], 'ไม่มีบิลที่มี leadtime → 20')
eq(ltOf(null, null), [20, 'default'], 'ไม่มีบิลเลย → 20')

console.log(`\n${pass} ผ่าน · ${fail} ไม่ผ่าน`)
if (fail) process.exit(1)
