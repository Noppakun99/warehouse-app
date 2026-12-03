// npm run test:newlot — ขอ lot ใหม่ไว้สำรอง (เคสจริง Montelukast 10mg บย.70/0113 · REQ-20261201-5936)
import { NEW_LOT_PREFIX, wantsNewLot, newLotReason, toggleNewLotNote, hasLaterLot, missingNewLotReason, leftoverAtExpiry, preferLot, parseDecisions } from './newLotRequest.js'
import { planRequisition } from './onlineReqPlan.js'

let pass = 0, fail = 0
const eq = (a, e, label) => {
  const ok = JSON.stringify(a) === JSON.stringify(e)
  ok ? pass++ : fail++
  if (!ok) console.log(`  ✗ ${label}\n     ควร ${JSON.stringify(e)}\n     ได้ ${JSON.stringify(a)}`)
}
const D = (x) => (x ? new Date(x) : null)

eq(toggleNewLotNote(''), `${NEW_LOT_PREFIX}: `, 'กดปุ่มตอนไม่มีหมายเหตุ')
eq(toggleNewLotNote('จ่ายช้า'), `${NEW_LOT_PREFIX}: จ่ายช้า`, 'หมายเหตุเดิมกลายเป็นเหตุผล')
eq(toggleNewLotNote(`${NEW_LOT_PREFIX}: จ่ายช้า`), 'จ่ายช้า', 'กดซ้ำ = ถอด คงข้อความ')
eq([wantsNewLot('ขอ lot ใหม่'), wantsNewLot(`${NEW_LOT_PREFIX}: x`), wantsNewLot(null)], [false, true, false], 'wantsNewLot')
eq(newLotReason(`${NEW_LOT_PREFIX}:  `), '', 'เหตุผลว่าง')

const lots = [{ lot: 'OLD', exp: '2027-05-01', base: 300, packSize: 100 }, { lot: 'NEW', exp: '2029-07-23', base: 1000, packSize: 100 }]
eq(hasLaterLot([{ exp: '2027-05-01' }], lots, D), true, 'มี lot ใหม่กว่า')
eq(hasLaterLot([{ exp: '2027-05-01' }, { exp: '2029-07-23' }], lots, D), false, 'ได้ lot ใหม่สุดอยู่แล้ว')
eq(hasLaterLot([{ exp: '2027-05-01' }], [lots[0], { ...lots[1], base: 50 }], D), false, 'lot ใหม่ไม่เต็มแพ็ค = ไม่มีให้ขอ')
eq(hasLaterLot([], lots, D), false, 'ไม่มีอะไรจัดให้')

eq(missingNewLotReason([
  { name: 'A', requestedQty: 5, note: `${NEW_LOT_PREFIX}: ` }, { name: 'B', requestedQty: 5, note: `${NEW_LOT_PREFIX}: จ่ายนาน 6 เดือน` },
  { name: 'C', requestedQty: 5, note: '' }, { name: 'D', requestedQty: 0, note: `${NEW_LOT_PREFIX}: ` },
]), ['A'], 'ขาดเหตุผล')

const t0 = new Date(2026, 11, 3)
const L = (lot, y, m, d, base) => ({ lot, expDate: new Date(y, m - 1, d), base })
eq(leftoverAtExpiry([L('OLD', 2026, 12, 13, 100)], 4, t0).map(x => x.left), [60], '10 วัน × 4 ใช้ได้ 40 ค้าง 60')
eq(leftoverAtExpiry([L('B', 2026, 12, 23, 50), L('A', 2026, 12, 13, 40)], 4, t0).map(x => [x.lot, x.left]), [['B', 10]], 'สะสม FEFO: A ใช้ 40 · B เหลือใช้ได้ 40')
eq(leftoverAtExpiry([L('A', 2028, 1, 1, 40)], 4, t0), [], 'ใช้ทัน')
eq(leftoverAtExpiry([L('A', 2028, 1, 1, 40)], 0, t0).map(x => x.left), [40], 'เรท 0 ค้างทั้ง lot')

eq(preferLot([{ lot: 'A' }, { lot: 'B' }, { lot: 'C' }], 'B').map(x => x.lot), ['B', 'A', 'C'], 'ย้าย lot ขึ้นหน้า')
eq(parseDecisions('REQ-1|1500011|lot:A690425 ; REQ-1||ไม่มีผล | x'), { 'REQ-1|1500011': { answer: 'lot:A690425', lot: 'A690425' }, 'REQ-1|': { answer: 'ไม่มีผล|x', lot: '' } }, 'อ่าน --decide')
let threw = false; try { parseDecisions('REQ-1') } catch { threw = true }
eq(threw, true, '--decide ผิดรูปต้องหยุด')

const M = (o) => ({ status: 'ตรวจรับแล้ว', result: 'คงไว้', location: 'A', code: 'X', name: 'ยา', unit: '100เม็ด', price: 1, itemType: 'ยกยอด', receiveDate: 1, invoice: 'B', ...o })
const pool = [M({ row: 1, lot: 'OLD', exp: '01/05/2027', expDate: new Date(2027, 4, 1), u: 20 }), M({ row: 2, lot: 'NEW', exp: '23/07/2029', expDate: new Date(2029, 6, 23), u: 6 })]
const plan = (prefer_lot) => planRequisition({ department: 'ห้องยา G', items: [{ id: 1, drug_code: 'X', drug_name: 'ยา', requested_qty: 1000, prefer_lot }] }, pool, { today: t0 })
eq(plan('').lines.map(l => [l.lot, l.q]), [['OLD', 10]], 'ไม่อนุมัติ = FEFO เดิม')
eq(plan('NEW').lines.map(l => [l.lot, l.q]), [['NEW', 6], ['OLD', 4]], 'อนุมัติ = lot ใหม่ก่อน ไม่พอเติม FEFO')
eq(plan('NEW').lines[0].note.includes('จ่าย lot ใหม่ตามผู้เบิกขอ') && !plan('NEW').lines[0].note.includes('ไม่เรียง exp'), true, 'หมายเหตุบอกเหตุผลจริง')
threw = false; try { plan('ZZZ') } catch { threw = true }
eq(threw, true, 'lot ที่อนุมัติไม่มีของ = หยุด ไม่เงียบ')

console.log(`\n${pass} ผ่าน · ${fail} ไม่ผ่าน`)
if (fail) process.exit(1)
