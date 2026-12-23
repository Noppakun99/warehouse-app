// Golden tests — src/lib/searchIntents.js (คำค้นภาษาพูดในช่องค้นหารวม) · รัน: npm run test:intents
import { parseSearchIntents, stripFillers } from './searchIntents.js'

let pass = 0, fail = 0
const eq = (got, want, label) => {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { pass++ } else { fail++; console.log(`  FAIL ${label}\n       got  ${g}\n       want ${w}`) }
}
const TODAY = new Date(2026, 11, 23) // 23/12/2569 — ปีงบ 70
const P = (q) => parseSearchIntents(q, TODAY)
const ids = (q) => P(q).intents.map(i => i.id)

// ── ตัวอย่างที่ user พิมพ์ (23/12/2569) ──
eq(ids('ยาexp 90วัน'), ['expiry:90'], 'ยาexp 90วัน')
eq(P('ยาexp 90วัน').intents[0].params, { withinDays: 90 }, 'exp 90 → withinDays')
eq(P('ยาexp 90วัน').intents[0].sub, 'ยังไม่หมดอายุ · ถึง 23/3/2570', 'exp 90 → วันสุดท้าย')
eq(ids('ดึงข้อมูลการเบิกยา 1ปีงบ ปี68 69'), ['dispense:fy2568-2569', 'dispense:fy2568', 'dispense:fy2569'], 'เบิก ปีงบ 68 69')
eq(P('ดึงข้อมูลการเบิกยา 1ปีงบ ปี68 69').intents[0].params, { dateFrom: '2024-10-01', dateTo: '2026-09-30' }, 'ปีงบ 68–69 = 1/10/67–30/9/69')
eq(P('ดึงข้อมูลการเบิกยา 1ปีงบ ปี68 69').intents[0].title, 'ประวัติเบิกจ่าย ปีงบ 68–69', 'ชื่อแถวปีงบรวม')
eq(P('ดึงข้อมูลการเบิกยา 1ปีงบ ปี68 69').intents[1].params, { dateFrom: '2024-10-01', dateTo: '2025-09-30' }, 'ปีงบ 68 เดี่ยว')
eq(ids('ดู lot ยา'), ['lot:map'], 'ดู lot ยา (ไม่มีชื่อยา)')
eq(P('ดู lot ยา').drugQuery, null, 'ดู lot ยา ไม่ค้นยา')

// ── หมดอายุ ──
eq(P('exp 3 เดือน').intents[0].params, { withinDays: 90 }, '3 เดือน = 90 วัน')
eq(P('ยาหมดอายุ 1 ปี').intents[0].params, { withinDays: 365 }, '1 ปี = 365 วัน')
eq(P('ยาใกล้หมดอายุ 30').intents[0].params, { withinDays: 30 }, 'ไม่มีหน่วย = วัน')
eq(ids('ยาหมดอายุแล้ว'), ['expiry:expired'], 'หมดอายุแล้ว')
eq(ids('ยาใกล้หมดอายุ'), [], 'ไม่มีตัวเลข → ให้ระบบรองเดิมตอบ')
eq(ids('exp 5000'), [], 'ตัวเลขไม่มีหน่วยเกิน 2 ปี ไม่ตีความ')

// ── เบิก ──
eq(ids('เบิกยา ปีงบ 2568'), ['dispense:fy2568-2568'], 'ปี 4 หลัก')
eq(ids('การเบิก ปีงบ'), ['dispense:fy2570', 'dispense:fy2569'], 'ปีงบไม่ระบุ = ปีนี้ + ปีก่อน')
eq(P('การเบิก ปีงบ').intents[0].params, { dateFrom: '2026-10-01', dateTo: '2027-09-30' }, 'ปีงบ 70')
eq(ids('เบิกยา ปี 68'), ['dispense:fy2568-2568', 'dispense:cy2568-2568'], 'ปี 68 ไม่มีคำว่างบ = เสนอทั้งปีงบ+ปีปฏิทิน')
eq(P('เบิกยา ปี 68').intents[1].params, { dateFrom: '2025-01-01', dateTo: '2025-12-31' }, 'ปีปฏิทิน 2568')
eq(P('เบิกย้อนหลัง 6 เดือน').intents[0].params, { dateFrom: '2026-06-23', dateTo: '2026-12-23' }, 'ย้อนหลัง 6 เดือน')
eq(ids('ประวัติเบิกจ่าย'), [], 'ไม่มีช่วงเวลา → ไม่มีคำสั่งด่วน (เมนูเดิมตอบ)')
eq(ids('para'), [], 'ชื่อยาเฉยๆ ไม่มีคำสั่งด่วน')

// ── lot + ชื่อยา ──
eq(P('lot para').drugQuery, 'para', 'lot para → ค้นยา para')
eq(P('ดู lot ยา para').drugQuery, 'para', 'ดู lot ยา para')
eq(P('ล็อตพาราเซตามอล').drugQuery, 'พาราเซตามอล', 'ล็อต (ไทย) ติดชื่อยา')
eq(ids('lot para'), [], 'มีชื่อยา → ไม่ต้องมีแถวแผนผัง')
eq(P('clotri'), { intents: [], drugQuery: null, fallbackQuery: null }, 'Clotrimazole มี lot ข้างใน ห้ามตีความเป็น lot (scrutinize 23/12/2569)')
eq(P('calamine lotion').drugQuery, null, 'lotion ไม่ใช่ lot')
eq(P('Clotrimazole cream เหลือเท่าไหร่').fallbackQuery, 'Clotrimazole cream', 'ตัดคำเติมไม่กิน lot ในชื่อยา')
eq(P('ดูlotยาpara').drugQuery, 'para', 'lot ติดอักษรไทย')
eq(P('LOT para').drugQuery, 'para', 'LOT ตัวใหญ่')

// ── ตัดคำเติม (ใช้ตอนคำค้นเต็มไม่เจอยา) ──
eq(stripFillers('para เหลือเท่าไหร่'), 'para', 'ตัดคำท้าย')
eq(stripFillers('ดูยาพารา'), 'พารา', 'ตัดคำหน้า')
eq(stripFillers('มหาหิงคุ์'), 'มหาหิงคุ์', 'ไม่ตัดกลางชื่อยา')
eq(P('para คงเหลือ').fallbackQuery, 'para', 'fallbackQuery')
eq(P('para').fallbackQuery, null, 'ไม่มีคำเติม = null')
eq(P('  ').intents, [], 'คำค้นว่าง')

console.log(`searchIntents: ${pass} ผ่าน · ${fail} ไม่ผ่าน`)
if (fail) process.exit(1)
