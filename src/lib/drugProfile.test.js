// drugProfile.test.js — Golden tests สำหรับ src/lib/drugProfile.js
// รัน: node src/lib/drugProfile.test.js  (npm run test:drugprofile)
// กฎ: ต้องผ่าน 100% ก่อน commit
// ครอบ: แปลงหน่วย/วันหมดอายุ · ยอดรวม = กฎโมดอลรายการยาในคลัง · หน่วยซื้อล่าสุด · ต่ำกว่า SS = กฎ Dashboard ·
//       ค้นชื่อ/รหัส/lot · บัตรยา (บวกแถวซ้ำ · แยกพร้อมเบิก/รอตรวจรับ/หมดอายุ · lot ที่ควรใช้ก่อน · ตัดออก)

import {
  packUnitLabel, unitLabel, qtyWithUnit, parseUnitFactor, parseExpDate, stockTotalInMainUnit, latestPurchaseUnit, pickMainUnit,
  ssAggregate, isBelowSafetyStock, buildSearchIndex, searchDrugs, buildDrugProfile,
  waitDaysSince, lotBills, usageRate, normDept, dispenseHistory, HISTORY_LIMIT,
  buildLotReturnPolicies, latestPolicyByCompany, searchCompanies, buildCompanyPolicyIndex, groupCompanyLots,
  buildBillIndex, searchBills, searchPOs,
  returnPolicyLabel, requesterPolicyText, searchPolicyDrugs, drugPolicyView, searchPolicyLots, policyNextAction, policyCategory,
} from './drugProfile.js'

let pass = 0, fail = 0
const fails = []

function assertEq(actual, expected, label) {
  const ok = actual === expected
  if (ok) { pass++; return }
  fail++
  fails.push(`  ✗ ${label}\n     expected: ${JSON.stringify(expected)}\n     actual:   ${JSON.stringify(actual)}`)
}
function assertDeep(actual, expected, label) {
  assertEq(JSON.stringify(actual), JSON.stringify(expected), label)
}
function section(name) { console.log(`\n=== ${name} ===`) }

const TODAY = new Date(2026, 9, 11) // 11/10/2026

section('parseUnitFactor / parseExpDate')
assertDeep(parseUnitFactor('450ml'), { factor: 450, base: 'ml' }, 'เลขนำหน้า = packsize')
assertDeep(parseUnitFactor('100 เม็ด'), { factor: 100, base: 'เม็ด' }, 'มีช่องว่าง')
assertDeep(parseUnitFactor('vial'), { factor: 1, base: 'vial' }, 'ไม่มีเลข = 1')
assertEq(parseExpDate('14/8/2026')?.getTime(), new Date(2026, 7, 14).getTime(), 'D/M/YYYY')
assertEq(parseExpDate('14/08/2569')?.getTime(), new Date(2026, 7, 14).getTime(), 'พ.ศ. → ค.ศ.')
assertEq(parseExpDate('2026-08-14')?.getTime(), new Date(2026, 7, 14).getTime(), 'ISO')
assertEq(parseExpDate('08/2026')?.getTime(), new Date(2026, 7, 31).getTime(), 'MM/YYYY = สิ้นเดือน')
assertEq(parseExpDate('-'), null, "'-' = null")

section('ยอดรวม = กฎโมดอลรายการยาในคลัง (fetchStockSummary)')
assertEq(stockTotalInMainUnit([{ qty: 3, unit: '100เม็ด' }, { qty: 30, unit: '100เม็ด' }], '100เม็ด'), 33, 'แถว code+lot ซ้ำ บวกกัน (Baclofen 3+30)')
assertEq(stockTotalInMainUnit([{ qty: 2, unit: '100เม็ด' }, { qty: 5, unit: '10เม็ด' }], '100เม็ด'), 3, 'หลายหน่วย แปลงเป็นเม็ดก่อนบวก แล้วปัดขึ้น (2.5 → 3)')
assertEq(stockTotalInMainUnit([], 'vial'), 0, 'ไม่มีของ = 0')

section('หน่วยซื้อล่าสุด')
{
  const sorted = [
    { drug_unit: '50เม็ด', purchase_type: 'บริจาค', price_per_unit: 0 },
    { drug_unit: '100เม็ด', purchase_type: 'การซื้อ', price_per_unit: 0 },
    { drug_unit: '500เม็ด', purchase_type: 'การซื้อ', price_per_unit: '1,200.50' },
    { drug_unit: '1000เม็ด', purchase_type: 'การซื้อ', price_per_unit: 99 },
  ]
  assertEq(latestPurchaseUnit(sorted), '500เม็ด', 'ข้ามบริจาค + ซื้อราคา 0 → บิลซื้อจริงใบล่าสุด')
  assertEq(latestPurchaseUnit([{ drug_unit: 'vial', purchase_type: 'ยืม', price_per_unit: 5 }]), null, 'ไม่มีบิลซื้อ = null')
  assertEq(pickMainUnit(null, [{ unit: '10เม็ด' }, { unit: '100เม็ด' }]), '10เม็ด', 'ไม่มีบิลซื้อ → หน่วยแถวแรกที่มีของ')
  assertEq(pickMainUnit('500เม็ด', [{ unit: '10เม็ด' }]), '500เม็ด', 'มีบิลซื้อ → หน่วยซื้อ')
}

section('ต่ำกว่า Safety Stock = กฎ Dashboard')
{
  const rows = [
    { qty: 5, safety_stock: 20, receive_status: 'ตรวจรับแล้ว' },
    { qty: 4, safety_stock: 10, receive_status: 'รอตรวจรับ' },
    { qty: 0, safety_stock: null },
  ]
  const agg = ssAggregate(rows)
  assertDeep(agg, { qty: 9, ss: 20, discontinued: false }, 'qty ดิบรวมทุกแถว (รวมรอตรวจรับ) · SS สูงสุด')
  assertEq(isBelowSafetyStock(agg, null), true, '9 < 20 → ต่ำกว่า SS')
  assertEq(isBelowSafetyStock(agg, 'สั่งเมื่อขอ'), false, 'config สั่งเมื่อขอ ไม่นับ')
  assertEq(isBelowSafetyStock(agg, 'ตัดออก'), false, 'config ตัดออก ไม่นับ')
  assertEq(isBelowSafetyStock(ssAggregate([...rows, { qty: 0, receive_status: 'ตัดออกจากบัญชี' }]), null), false, 'มีแถวตัดออก → ไม่นับทั้งรหัส')
  assertEq(isBelowSafetyStock({ qty: 0, ss: 0, discontinued: false }, null), false, 'SS = 0 ไม่นับ')
}

section('ค้นหายา')
{
  const index = buildSearchIndex([
    { code: '1001', name: 'Paracetamol 500mg', lot: '26E266', qty: 10 },
    { code: '1001', name: 'Paracetamol 500mg', lot: '25A001', qty: 0 },
    { code: '2002', name: 'Para-amino 10mg', lot: '-', qty: 0 },
    { code: '3003', name: 'Amoxicillin', lot: '261001', qty: 3, receive_status: 'ตัดออกจากบัญชี' },
    { code: '100', name: 'Ibuprofen', lot: '99X', qty: 1 },
  ])
  assertEq(index.length, 4, '1 รายการต่อรหัส')
  assertDeep(index.find(d => d.code === '1001').lots, ['26E266', '25A001'], 'lot ไม่ซ้ำ ไม่เอา -')
  assertEq(index.find(d => d.code === '3003').inStock, true, 'แถวตัดออกที่ยังมีของ = มีของ (ตัดออก = เลิกซื้อ ไม่ใช่ของหาย)')
  assertDeep(searchDrugs(index, 'para').map(r => r.code), ['1001', '2002'], 'ชื่อขึ้นต้น · มีของมาก่อน')
  assertDeep(searchDrugs(index, '100').map(r => r.code), ['100', '1001', '3003'], 'รหัสตรงตัว > รหัสขึ้นต้น > lot มีคำ (261001)')
  assertEq(searchDrugs(index, '26e266')[0]?.matchedLot, '26E266', 'ค้น lot ไม่สนพิมพ์เล็ก-ใหญ่ (lot ตัว E ไม่ถูกแปลง)')
  assertEq(searchDrugs(index, '26').length, 0, 'lot ต้องพิมพ์ ≥ 3 ตัว')
  assertEq(searchDrugs(index, 'para cet')[0]?.code, '1001', 'ไม่สนช่องว่าง')
  assertEq(searchDrugs(index, '   ').length, 0, 'คำค้นว่าง = ไม่มีผล')
  const tnk = buildSearchIndex([
    { code: '108', name: 'Tenecteplase 25 mg powder for solution for injection', lot: '-', qty: 0 },
    { code: '1690063', name: 'Tenecteplase 8000unit powder for solution for injection', lot: '-', qty: 0 },
    { code: '5005', name: 'TNKase test', lot: '-', qty: 0 },
  ])
  assertDeep(searchDrugs(tnk, 'TNK').map(r => r.code), ['5005', '108', '1690063'], 'ชื่อเรียกอื่น tnk → Tenecteplase (ช่องค้นหารวม · 14/12/2569) · ชื่อขึ้นต้นตรงมาก่อน')
  assertDeep(searchDrugs(tnk, 'tnk 25').length, 0, 'ชื่อเรียกอื่นใช้ทั้งคำค้นเท่านั้น (เหมือน matchDrugQuery คะแนน 0)')
  const syr = buildSearchIndex([
    { code: '7001', name: 'Amikacin 500mg/2ml injection', lot: 'A1', qty: 10 },
    { code: '7002', name: 'Bromhexine syr 60 ml', lot: 'B1', qty: 0 },
    { code: '7003', name: 'Ceftriaxone 1g/10ml injection', lot: 'C1', qty: 5 },
  ])
  assertEq(searchDrugs(syr, 'syr')[0]?.code, '7002', 'syr: ยาน้ำชื่อมี syr มาก่อนยา ml ที่มีของ (synonym ได้คะแนนรองชื่อมีคำ · scrutinize 14/12/2569)')
  assertDeep(searchDrugs(syr, 'syr').map(r => r.code), ['7002', '7001', '7003'], 'syr: ยา ml ตามมาหลังยาน้ำ')
}

section('ช่องค้นหา: เลขบิล / PO')
{
  const ix = buildBillIndex([
    { bill_number: 'IV6911583', po_number: '086.05/2570', supplier_current: 'แอปคาร์', receive_date: '2026-11-19' },
    { bill_number: '3-2600621', po_number: '886.05/2569', supplier_current: 'วิทยาศรม', receive_date: '2026-09-15' },
    { bill_number: 'INV-1', po_number: '686.05/2569', supplier_current: 'พรอส', receive_date: '2026-06-24' },
    { bill_number: 'INV-1', po_number: '686.05/2569', supplier_current: 'พรอส', receive_date: '2026-06-24' },
    { bill_number: 'INV-1', po_number: '-', supplier_current: 'อื่น', receive_date: '2025-01-02' },
    { bill_number: 'B86', po_number: '86/2569', supplier_current: 'เก่า', receive_date: '2025-12-01' },
    { bill_number: '-', po_number: '-', supplier_current: 'x', receive_date: '2025-01-01' },
  ])
  assertEq(ix.length, 5, 'บิล = เลข+บริษัท+วันรับ · เลขบิลซ้ำคนละบริษัทแยกใบ · ไม่มีทั้งบิลและ PO ไม่เอา')
  assertEq(ix.find(b => b.supplier === 'พรอส').items, 2, 'นับรายการในบิล')
  assertDeep(searchPOs(ix, '86.05').map(p => p.po), ['086.05/2570', '86/2569'], 'PO เทียบลำดับ ไม่ติด 886/686 · 0 นำหน้าไม่สน · แยกตามปี ใหม่ก่อน')
  assertDeep(searchPOs(ix, '086.05/2570').map(p => p.po), ['086.05/2570'], 'ระบุปี = ปีต้องตรง')
  assertDeep(searchPOs(ix, '86/69').map(p => p.po), ['86/2569'], 'ปี 2 หลัก = 25xx')
  assertDeep(searchBills(ix, '86.05'), [], 'PO ปกติไม่ขึ้นซ้ำในกลุ่มบิล')
  assertDeep(searchBills(ix, 'inv-1').map(b => b.supplier), ['พรอส', 'อื่น'], 'เลขบิลซ้ำ = หลายใบ ใหม่ก่อน')
  assertDeep(searchBills(ix, '6911').map(b => b.bill), ['IV6911583'], 'เลขบิลมีคำ ≥ 4 ตัว')
  assertEq(searchBills(ix, '691').length, 0, 'เลขบิลมีคำ < 4 ตัว = ไม่ค้น')
}

section('ช่องค้นหา: รวมเป็นรายการต่อ PO')
{
  // ข้อมูลจริง 23/11/2569: PO 32 สองปี + บิลยืม รพ.อินทร์บุรี ที่เลขบิลมี "0032."
  const ix = buildBillIndex([
    { bill_number: '3001275215', po_number: '32.05/2570', supplier_current: 'อภ.', receive_date: '2026-10-19', receive_status: 'รอตรวจรับ', total_price_vat: 25000 },
    { bill_number: '3001293447', po_number: '32.05/2570', supplier_current: 'อภ.', receive_date: '2026-11-23', receive_status: 'รอตรวจรับ', total_price_vat: 7920 },
    { bill_number: '3001293447', po_number: '032.05/2570', supplier_current: 'อภ.', receive_date: '2026-11-23', receive_status: 'รอตรวจรับ', total_price_vat: 330 },
    { bill_number: '3001293447', po_number: '140.05/2570', supplier_current: 'อภ.', receive_date: '2026-11-23', receive_status: 'ตรวจรับแล้ว', total_price_vat: 999 },
    { bill_number: 'PIN2534543', po_number: '32/2569', supplier_current: 'แอตแลนติค', receive_date: '2025-10-08', receive_status: 'ตรวจรับแล้ว', total_price_vat: 4860 },
    { bill_number: 'ที่สท0032.223/5', po_number: '-', supplier_current: 'รพ.อินทร์บุรี', receive_date: '2026-09-01', receive_status: 'รับจากการยืม', total_price_vat: 0 },
  ])
  const r = searchPOs(ix, '032.')
  assertDeep(r.map(p => p.key), ['32/2570', '32/2569'], 'พิมพ์ "032." (จุดท้าย) = ค้น PO ได้ · แยกปี ใหม่ก่อน (เดิมไม่ผ่าน regex เจอแต่บิลยืม)')
  const p = r[0]
  assertEq(p.po, '32.05/2570', 'แสดงแบบที่มีรายการมากสุด')
  assertDeep(p.variants, ['32.05/2570', '032.05/2570'], 'เขียน PO 2 แบบ รวมเป็นรายการเดียว')
  assertEq(p.bills, 2, 'บิลที่มี PO เดียวกัน 2 แบบ นับบิลเดียว')
  assertEq(p.items, 3, 'นับเฉพาะแถวของ PO นี้ (ไม่นับแถว PO 140 ในบิลเดียวกัน)')
  assertEq(p.value, 33250, 'มูลค่าเฉพาะแถวของ PO นี้')
  assertEq(p.pendingBills, 2, 'บิลรอตรวจรับนับครั้งเดียวต่อบิล')
  assertEq(r[1].pendingBills, 0, 'ตรวจรับแล้วครบ')
  assertDeep(searchBills(ix, '032.').map(b => b.bill), ['ที่สท0032.223/5'], 'บิลยืมที่เลขมีคำยังขึ้นในกลุ่มบิล (palette วางใต้กลุ่ม PO)')
  assertDeep(searchBills(ix, '0032.223').map(b => b.bill), ['ที่สท0032.223/5'], 'บิลยืมยังค้นด้วยเลขบิลได้')
  assertDeep(searchPOs(ix, 'PO 32.05/70').map(p => p.key), ['32/2570'], 'มี "PO" นำหน้าได้')
  assertDeep(searchPOs(ix, '32.05/257').map(p => p.key), ['32/2570', '32/2569'], 'ปีพิมพ์ยังไม่จบ = ยังไม่กรองปี')
  assertDeep(searchPOs(ix, 'ยา'), [], 'ไม่ใช่เลข = ไม่ค้น PO')
}

section('บัตรยา')
{
  const rows = [
    // Baclofen-like: lot เดียว 2 แถว (คนละบิล) + ที่เก็บหลายชั้น
    { code: '5005', name: 'Baclofen 10mg', type: 'Tab', unit: '100เม็ด', lot: '260301', exp: '01/03/2028', qty: 3, location: 'E-1-1', main_log: 'โซน E', invoice: 'INV1', safety_stock: 50, receive_status: 'ตรวจรับแล้ว' },
    { code: '5005', name: 'Baclofen 10mg', type: 'Tab', unit: '100เม็ด', lot: '260301', exp: '1/3/2028', qty: 30, location: 'E-1-1 ,E-1-2', main_log: 'โซน E', invoice: 'INV2', safety_stock: 50, receive_status: 'ตรวจรับแล้ว' },
    // lot ใกล้หมดอายุกว่า → ควรใช้ก่อน
    { code: '5005', name: 'Baclofen 10mg', unit: '100เม็ด', lot: '250901', exp: '01/12/2026', qty: 5, location: 'E-1-3', main_log: 'โซน E', safety_stock: 50 },
    // หมดอายุแล้ว
    { code: '5005', name: 'Baclofen 10mg', unit: '100เม็ด', lot: '240101', exp: '01/01/2026', qty: 2, location: 'E-9-9', safety_stock: 50 },
    // รอตรวจรับ
    { code: '5005', name: 'Baclofen 10mg', unit: '100เม็ด', lot: '261010', exp: '01/10/2029', qty: 10, location: 'รับเข้า', safety_stock: 50, receive_status: 'รอตรวจรับ' },
    // คงเหลือ 0 → ไม่แสดง แต่นับเป็น lot ที่หมดแล้ว
    { code: '5005', name: 'Baclofen 10mg', unit: '100เม็ด', lot: '230101', exp: '01/01/2025', qty: 0, safety_stock: 50 },
  ]
  const p = buildDrugProfile({
    rows, purchaseUnit: '100เม็ด', excludeStatus: null, today: TODAY,
    receiveDates: { '5005|261010': '2026-09-21' },
  })
  assertEq(p.total, 50, 'ยอดบัญชี = 3+30+5+2+10 (รวมหมดอายุ/รอตรวจรับ — ตรงโมดอลรายการยาในคลัง)')
  assertDeep(p.split, { ready: 38, pending: 10, expired: 2 }, 'แยกพร้อมเบิก/รอตรวจรับ/หมดอายุ')
  assertEq(p.lots.length, 4, 'lot ละบรรทัด (ซ่อนที่คงเหลือ 0)')
  const bac = p.lots.find(l => l.lot === '260301')
  assertEq(bac.qty, 33, 'แถว code+lot ซ้ำ บวกกัน ไม่ dedupe')
  assertEq(bac.rowCount, 2, 'นับจำนวนแถวที่รวม')
  assertEq(bac.exp, '01/03/2028, 1/3/2028', 'exp ต่างรูปแบบ แสดงครบ (ไม่ทิ้ง)')
  assertDeep(bac.locations, ['E-1-1', 'E-1-2'], 'ที่เก็บ split comma + ไม่ซ้ำ')
  assertDeep(bac.invoices, ['INV1', 'INV2'], 'เก็บเลขบิลของแถวไว้ (ใช้ Phase 2b)')
  assertDeep(p.lots.map(l => l.lot), ['240101', '250901', '260301', '261010'], 'เรียงตามวันหมดอายุ')
  assertEq(p.useFirst?.lot, '250901', 'lot ที่ควรใช้ก่อน = พร้อมเบิกที่หมดอายุก่อน (ข้ามที่หมดอายุแล้ว)')
  assertEq(p.lots.find(l => l.lot === '240101').expired, true, 'flag หมดอายุ')
  assertEq(p.lots.find(l => l.lot === '261010').waitDays, 20, 'รอตรวจรับ 21/09 → 11/10 = 20 วัน (เดิมได้ 19 จาก UTC)')
  assertEq(p.pendingLots, 1, 'รอตรวจรับ 1 lot')
  assertEq(p.expiredLots, 1, 'หมดอายุค้าง 1 lot')
  assertEq(p.zeroLots, 1, 'lot ที่หมดแล้ว 1')
  assertEq(p.belowSS, false, '50 ไม่ต่ำกว่า SS 50')
  assertEq(p.mainUnit, '100เม็ด', 'หน่วยหลัก = หน่วยซื้อล่าสุด')
  assertEq(p.ssUnit, '100เม็ด', 'หน่วยเดียว → ssUnit = หน่วยของแถว')
}
{
  // ยาหลายหน่วย + ยาตัดออกบางแถว
  const rows = [
    { code: '7007', name: 'Syrup X', unit: '450ml', lot: 'A1', exp: '01/01/2028', qty: 2, safety_stock: 10 },
    { code: '7007', name: 'Syrup X', unit: '60ml', lot: 'B1', exp: '01/01/2028', qty: 3, safety_stock: 10 },
  ]
  const p = buildDrugProfile({ rows, purchaseUnit: null, today: TODAY })
  assertEq(p.mainUnit, '450ml', 'ไม่มีบิลซื้อ → หน่วยแถวแรก')
  assertEq(p.total, 3, '(900+180)/450 = 2.4 → ปัดขึ้น 3')
  assertEq(p.multiUnit, true, 'flag หลายหน่วย')
  assertEq(p.split.ready, 2.4, 'ยอดแยกไม่ปัด (ทศนิยม 2 ตำแหน่ง)')
  assertEq(p.belowSS, true, 'SS ใช้ qty ดิบ 5 < 10 (กฎ Dashboard ไม่แปลงหน่วย)')
  assertEq(p.ssUnit, null, 'หลายหน่วย → ssUnit null (ห้ามโชว์ยอดดิบคู่ยอดรวม)')
}
{
  const rows = [
    { code: '8008', name: 'Old drug', unit: 'vial', lot: '-', exp: '-', qty: 4, receive_status: 'ตัดออกจากบัญชี' },
    { code: '8008', name: 'Old drug', unit: 'vial', lot: '-', exp: '-', qty: 0 },
  ]
  const p = buildDrugProfile({ rows, today: TODAY })
  assertEq(p.total, 4, 'แถวตัดออกที่ยังมีของ นับเข้ายอด (Cefdinir 1660111: ของจริง 60 บัตรเคยขึ้น 0)')
  assertEq(p.discontinued, true, 'flag ตัดออก')
  assertEq(p.lots.length, 1, 'แสดง lot ของที่เหลือ ให้รู้ exp/ที่เก็บ')
  assertEq(p.useFirst, null, 'lot เดียว ไม่ต้องบอกใช้ก่อน')
  assertEq(buildDrugProfile({ rows: [] }), null, 'ไม่มีแถว = null')
}

section('lot รับเข้าล่าสุด (newestReceived — user สั่ง 24/12/2569)')
{
  // Para 1000227 แบบบัตรยาจริง: 2 lot มาบิลเดียวกัน 16/11 · lot ใหม่มาบิล 15/12
  const rcv = (lot, bill, date) => ({ drug_code: '1000227', lot, bill_number: bill, receive_date: date, supplier_current: 'บูรพา', drug_unit: '1000เม็ด', price_per_unit: 230, qty_received: 10, purchase_type: 'การซื้อ' })
  const row = (lot, exp, inv) => ({ code: '1000227', name: 'Para 500', unit: '1000เม็ด', lot, exp, qty: 10, invoice: inv })
  const rows = [row('194700', '01/09/2031', 'B1'), row('194705', '01/10/2031', 'B1'), row('194711', '31/10/2031', 'B2')]
  const recvAll = [rcv('194700', 'B1', '2026-11-16'), rcv('194705', 'B1', '2026-11-16'), rcv('194711', 'B2', '2026-12-15')]
  const p = buildDrugProfile({ rows, receiveRows: recvAll, today: TODAY })
  assertDeep(p.lots.map(l => [l.lot, l.lastReceived, l.newestReceived]),
    [['194700', '2026-11-16', false], ['194705', '2026-11-16', false], ['194711', '2026-12-15', true]], 'วันรับมากสุด = lot ล่าสุด')
  const tie = buildDrugProfile({ rows: rows.slice(0, 2), receiveRows: recvAll, today: TODAY })
  assertDeep(tie.lots.map(l => l.newestReceived), [true, true], 'รับวันเดียวกัน → ติดป้ายทุก lot')
  const one = buildDrugProfile({ rows: rows.slice(2), receiveRows: recvAll, today: TODAY })
  assertEq(one.lots[0].newestReceived, false, 'lot เดียว ไม่ต้องบอก')
  const none = buildDrugProfile({ rows, receiveRows: [], today: TODAY })
  assertDeep(none.lots.map(l => l.newestReceived), [false, false, false], 'ไม่มีวันรับเลย → ไม่ติดป้าย')
  const fb = buildDrugProfile({ rows, receiveRows: [], receiveDates: { '1000227|194700': '2026-12-01' }, today: TODAY })
  assertDeep(fb.lots.map(l => l.newestReceived), [true, false, false], 'ไม่มีบิล → ใช้ receiveDates')
}
{
  // lot '-' หลายแถว (เวชภัณฑ์) รวมเป็นบรรทัดเดียว
  const rows = [
    { code: '9009', name: 'Gauze', unit: 'ห่อ', lot: '-', exp: '-', qty: 10, invoice: 'A' },
    { code: '9009', name: 'Gauze', unit: 'ห่อ', lot: '', exp: '', qty: 5, invoice: 'B' },
  ]
  const p = buildDrugProfile({ rows, today: TODAY })
  assertEq(p.lots.length, 1, "lot '-' กับ lot ว่าง = บรรทัดเดียว")
  assertEq(p.lots[0].qty, 15, 'บวกรวม')
  assertEq(p.lots[0].daysLeft, null, 'ไม่มี exp = ไม่ทราบวัน')
  assertEq(p.split.ready, 15, 'ไม่มี exp = พร้อมเบิก')
}
{
  // lot '-' คนละวันหมดอายุ (Glucose powder ของจริง 14 + 24) → แยกบรรทัด ไม่รวมจนไม่รู้ว่าอะไรหมดอายุเมื่อไหร่
  const rows = [
    { code: '1501142', name: 'Glucose powder 454gm', unit: '454gm', lot: '-', exp: '30/09/2028', qty: 24 },
    { code: '1501142', name: 'Glucose powder 454gm', unit: '454gm', lot: '-', exp: '03/02/2028', qty: 14 },
  ]
  const p = buildDrugProfile({ rows, today: TODAY })
  assertEq(p.lots.length, 2, "lot '-' คนละ exp = 2 บรรทัด")
  assertDeep(p.lots.map(l => l.qty), [14, 24], 'เรียง exp ก่อน-หลัง พร้อมยอดของตัวเอง')
  assertEq(p.total, 38, 'ยอดรวมยังเท่าเดิม')
}

section('รอตรวจรับมา N วัน (waitDaysSince)')
assertEq(waitDaysSince('2026-09-27', TODAY), 14, '27/09 → 11/10 = 14 วันพอดี (ไม่เกิน 14)')
assertEq(waitDaysSince('2026-09-26', TODAY), 15, '26/09 → 15 วัน (เกิน 14)')
assertEq(waitDaysSince('2026-10-11', TODAY), 0, 'รับวันนี้ = 0')
assertEq(waitDaysSince(null, TODAY), null, 'ไม่มีวันรับ = null')

section('บิลของ lot')
{
  // Baclofen lot 260301 ของจริง: มาจาก 2 บิล (30 + 10) · แถว inventory ระบุเลขบิลใบล่าสุด
  const recv = [
    { lot: '260502', bill_number: 'ML26075531', supplier_current: 'แมคโคร', receive_date: '2026-07-24', price_per_unit: '148.0000', drug_unit: '200เม็ด', qty_received: '15', purchase_type: 'การซื้อ' },
    { lot: '260301', bill_number: 'ML26063066', supplier_current: 'แมคโคร', receive_date: '2026-06-19', price_per_unit: '148.0000', drug_unit: '200เม็ด', qty_received: '30', purchase_type: 'การซื้อ' },
    { lot: '260301', bill_number: 'ML26053463', supplier_current: 'แมคโคร', receive_date: '2026-05-25', price_per_unit: '150.5', drug_unit: '200เม็ด', qty_received: '10', purchase_type: 'การซื้อ' },
  ]
  const b = lotBills({ lot: '260301', qty: 3, byInvoice: { ML26063066: 3 } }, recv)
  assertDeep(b.bills.map(x => x.billNumber), ['ML26063066', 'ML26053463'], 'lot จริง → บิลที่ lot ตรงเท่านั้น เรียงใหม่→เก่า')
  assertDeep(b.bills.map(x => x.remaining), [3, null], 'คงเหลือรายบิลเฉพาะบิลที่แถว inventory ระบุ (อีกบิล = null ไม่ใช่ 0)')
  assertEq(b.unassignedQty, 0, 'คงเหลือระบุบิลได้ครบ')
  assertDeep(b.priceRange, { min: 148, max: 150.5, unit: '200เม็ด' }, 'ช่วงราคา ไม่เฉลี่ย')

  const none = lotBills({ lot: '999999', qty: 5, byInvoice: {} }, recv)
  assertEq(none.bills.length, 0, 'lot ไม่มีบิล → ว่าง (ห้ามยืมบิลของ lot อื่น)')
  assertEq(none.unassignedQty, null, 'ไม่มีบิล = ไม่บอกคงเหลือรายบิล')

  // lot '-' — จับด้วยเลขบิลของแถว inventory ไม่ใช่ lot
  const dashRecv = [
    { lot: '-', bill_number: 'A1', supplier_current: 'X', receive_date: '2026-01-10', price_per_unit: 5, drug_unit: 'ห่อ', qty_received: 20 },
    { lot: '-', bill_number: 'A2', supplier_current: 'X', receive_date: '2025-06-01', price_per_unit: 4, drug_unit: 'ห่อ', qty_received: 30 },
    { lot: '-', bill_number: 'A3', supplier_current: 'Y', receive_date: '2024-02-01', price_per_unit: 3, drug_unit: 'ห่อ', qty_received: 10 },
  ]
  const d = lotBills({ lot: '-', qty: 15, byInvoice: { A1: 10, 'ไม่มีบิล': 5 } }, dashRecv)
  assertDeep(d.bills.map(x => x.billNumber), ['A1'], "lot '-' → เฉพาะบิลที่เลขตรงแถว inventory (ไม่เอา A2/A3)")
  assertEq(d.unassignedQty, 5, 'แถวที่เลขบิลไม่ตรงบิลใด = คงเหลือไม่ระบุบิล')
  const mixed = lotBills({ lot: 'L1', qty: 1, byInvoice: {} }, [
    { lot: 'L1', bill_number: 'B1', price_per_unit: 10, drug_unit: '100เม็ด', qty_received: 1 },
    { lot: 'L1', bill_number: 'B2', price_per_unit: 50, drug_unit: '500เม็ด', qty_received: 1 },
  ])
  assertEq(mixed.priceRange, null, 'บิลคนละหน่วย → ไม่ทำช่วงราคา (เทียบกันไม่ได้)')
}
{
  // Lactulose lot 5360307 ของจริง 03/12/2569: 2 บิล บิลเก่าตรวจรับแล้ว 92 · บิลใหม่รอตรวจรับ 150 — เดิมบัตรขึ้น "รอตรวจรับ" ทั้ง lot ไม่รู้ว่าบิลไหน
  const inv = (bill, qty, st) => ({ code: '1000165', name: 'Lactulose', unit: 'ขวด', lot: '5360307', exp: '12/08/2029', qty, location: 'E-11', invoice: bill, receive_status: `${st}|คงไว้` })
  const rec = (bill, po, date, qty) => ({ drug_code: '1000165', lot: '5360307', bill_number: bill, po_number: po, supplier_current: 'เกร๊ทเตอร์', receive_date: date, price_per_unit: 36.38, drug_unit: 'ขวด', qty_received: qty, purchase_type: 'การซื้อ' })
  const rows = [inv('B8484', 92, 'ตรวจรับแล้ว'), inv('B8698', 150, 'รอตรวจรับ')]
  const recv = [rec('B8698', '192.05/2570', '2026-11-24', 150), rec('B8484', '110.05/2570', '2026-11-20', 100), rec('B8484', '-', '2026-11-20', 0)]
  const p = buildDrugProfile({ rows, purchaseUnit: 'ขวด', receiveDates: { '1000165|5360307': '2026-11-24' }, receiveRows: recv, today: new Date(2026, 11, 3) })
  const l = p.lots[0]
  assertEq(l.pendingQty, 150, 'lot รวม 242 รอตรวจรับแค่ 150')
  assertDeep(l.bills.map(b => [b.billNumber, b.pendingQty, b.inspected, b.waitDays, b.remaining]),
    [['B8698', 150, false, 9, 150], ['B8484', 0, true, null, 92]], 'รอตรวจรับแยกรายบิล + ตรวจรับแล้วรายบิล')
  assertDeep(l.bills.map(b => b.pos), [['192.05/2570'], ['110.05/2570']], 'เลข PO รายบิล ("-" ไม่นับ)')

  // บิลรอตรวจรับเก่ากว่าบิลตรวจแล้ว → บิลรอตรวจรับยังอยู่บน · รอ 2 บิล = รับนานสุดก่อน
  const b = lotBills({ lot: '5360307', qty: 3, byInvoice: { X1: 1, X2: 1, X3: 1 }, pendingByInvoice: { X1: 1, X2: 1 } },
    [rec('X3', '-', '2026-11-30', 1), rec('X2', '-', '2026-11-25', 1), rec('X1', '-', '2026-11-20', 1)])
  assertDeep(b.bills.map(x => x.billNumber), ['X1', 'X2', 'X3'], 'เรียงบิล: รอตรวจรับก่อน (ค้างนานสุดบน) แล้วใหม่→เก่า')
}

section('เรท + คงอยู่ได้อีก (กฎหน้าวิเคราะห์สั่งซื้อ)')
{
  const usage = { months: ['2026-06', '2026-07', '2026-08', '2026-09'], monthsBase: { '2026-06': 1200, '2026-07': 0, '2026-08': 2400, '2026-09': 1200 } }
  const rows = [{ qty: 18, unit: '200เม็ด' }, { qty: -1, unit: '200เม็ด', receive_status: 'ตัดออกจากบัญชี' }]
  const r = usageRate({ usage, rows, mainUnit: '200เม็ด' })
  assertEq(r.avgMonth, 6, '(6+0+12+6)/4 = 6 กล่อง/เดือน (เดือนที่ไม่เบิกนับเป็น 0)')
  assertEq(r.avgDay, 0.1974, 'Avg/วัน = 6/30.4 ปัด 4 ตำแหน่ง (ตัวหารเดียวกับชีทวิเคราะห์สั่งซื้อ)')
  assertEq(r.coverageDays, 86, 'คงเหลือทุกแถว (18−1 = 17) ÷ 0.1974 = 86 วัน (กฎ stockInfo ของ ReorderApp)')
  assertEq(r.coverage, '2 ด. 26 วัน', 'รูปแบบเดียวกับหน้าวิเคราะห์สั่งซื้อ')
  assertEq(r.monthLabel, 'มิ.ย. 69–ก.ย. 69', 'เขียนช่วงเดือนกำกับ')
  assertEq(usageRate({ usage: { months: ['2026-09'], monthsBase: {} }, rows, mainUnit: '200เม็ด' }).coverage, '∞', 'ไม่มีการเบิก + มีของ = ∞')
  assertEq(usageRate({ usage: null, rows, mainUnit: 'x' }), null, 'ไม่มีข้อมูลเรท = null')
}

section('ประวัติเบิก: ทุกหน่วยงาน + เบิกบ่อยสุด (15/11/2569)')
{
  assertEq(normDept('ห้องยา G'), normDept('ห้องยาG'), 'ตัดช่องว่าง')
  assertEq(normDept('ER (ฉุกเฉิน)'), normDept('ER'), 'ตัดข้อความในวงเล็บ')
  const rows = [
    { dispense_date: '2026-10-03', department: 'คืนยา', qty_out: '1', drug_unit: '200เม็ด', lot: 'A', drug_name: 'Para 500' },
    { dispense_date: '2026-10-02', department: 'ห้องยาG', qty_out: '5', drug_unit: '200เม็ด', lot: 'A', drug_name: 'Para 500' },
    { dispense_date: '2026-10-01', department: 'ห้องยา1', qty_out: '10', drug_unit: '200เม็ด', lot: 'A', drug_name: 'Para 500mg' },
    { dispense_date: '2026-09-02', department: 'เบิกเพิ่มจากความผิดพลาด', qty_out: '3', drug_unit: '200เม็ด', lot: 'B' },
    { dispense_date: '2026-09-01', department: 'ห้องยา G', qty_out: '2', drug_unit: '200เม็ด', lot: 'B', drug_name: 'Para 500' },
    { dispense_date: '2026-08-30', department: 'ห้องยา1', qty_out: '0.00', drug_unit: '200เม็ด', lot: 'B', drug_name: 'Para 500mg' },
    { dispense_date: '2026-08-29', department: 'ห้องยา1', qty_out: null, drug_unit: '200เม็ด', lot: 'B', drug_name: 'Para 500mg' },
  ]
  const h = dispenseHistory(rows)
  assertEq(h.total, 5, 'เห็นทุกหน่วยงาน รวมแถวที่ไม่ใช่หน่วยงาน · ไม่นับแถว qty 0/ว่าง (ตรงหน้าประวัติเบิกจ่าย)')
  assertEq(h.rows.some(r => r.qty <= 0), false, 'รายการล่าสุดไม่มีแถว qty 0')
  assertDeep(h.topDept, { department: 'ห้องยาG', count: 2, of: 3 }, 'บ่อยสุด = ห้องยาG 2 ครั้ง (รวม "ห้องยา G") · ไม่นับคืนยา/เบิกเพิ่มจากความผิดพลาด · ชื่อลงเท่ากันเลือกตาม localeCompare th')
  assertEq(h.logName, 'Para 500', 'ชื่อใน log ที่ลงบ่อยสุด (ลิงก์ ดูทั้งหมด)')
  assertEq(h.lastUsage?.date, '2026-10-02', 'เบิกล่าสุด = แถวการใช้แรก ข้ามคืนยา')
  assertEq(h.lastUsage?.department, 'ห้องยาG', 'เบิกล่าสุดบอกหน่วยงาน')
  assertEq(dispenseHistory([{ department: 'คืนยา', qty_out: 1 }]).lastUsage, null, 'มีแต่คืนยา = ไม่มีเบิกล่าสุด')
  assertEq(dispenseHistory([]).topDept, null, 'ไม่มีประวัติ = ไม่มีเบิกบ่อยสุด')
  assertEq(dispenseHistory([{ department: 'คืนยา', qty_out: 1 }]).topDept, null, 'มีแต่คืนยา = ไม่มีเบิกบ่อยสุด')
  const many = Array.from({ length: 25 }, (_, i) => ({ dispense_date: '2026-09-01', department: 'ER', qty_out: i + 1 }))
  const e = dispenseHistory(many)
  assertEq(e.rows.length, HISTORY_LIMIT, `แสดงล่าสุด ${HISTORY_LIMIT} แถว`)
  assertEq(e.total, 25, 'แต่บอกจำนวนทั้งหมด')
  assertEq(e.logName, null, 'ไม่มี drug_name = null (ไม่แสดงลิงก์)')
}

console.log('\n=== packUnitLabel (ป้ายหน่วยแสดงผล) ===')
{
  assertEq(packUnitLabel('200เม็ด'), 'กล่อง (200 เม็ด)', 'ขนาดบรรจุนำหน้า → กล่อง (ขนาด หน่วยย่อย)')
  assertEq(packUnitLabel('1000เม็ด'), 'กล่อง (1,000 เม็ด)', 'คั่นหลักพัน')
  assertEq(packUnitLabel('450ml'), 'ขวด (450 ml)', 'ปริมาตร = ขนาดขวด 1 ขวด ไม่ใช่กล่อง (user: 1 ขวด = 450ml)')
  assertEq(packUnitLabel('60cc'), 'ขวด (60 cc)', 'cc = ปริมาตร')
  assertEq(packUnitLabel('50gm'), 'ชิ้น (50 gm)', 'น้ำหนัก = ขนาดชิ้น (หลอด/กระปุก) ไม่ใช่กล่อง')
  assertEq(packUnitLabel('450กรัม'), 'ชิ้น (450 กรัม)', 'กรัม = น้ำหนัก')
  assertEq(packUnitLabel('50amp'), 'กล่อง (50 amp)', 'amp = กล่องละ 50 amp')
  assertEq(packUnitLabel('vial'), 'vial', 'ไม่มีตัวเลข = คงเดิม')
  assertEq(packUnitLabel('25*5gm'), 'กล่อง (25 ซอง × 5 gm)', 'N*M = 1 กล่องมี 25 ซอง ซองละ 5 กรัม (user 25/11/2569)')
  assertEq(packUnitLabel('20*20เม็ด'), 'กล่อง (20 ซอง × 20 เม็ด)', 'N*M เม็ด = 20 ซอง ซองละ 20 เม็ด')
  assertEq(packUnitLabel('12*25gm'), 'แพ็ค (12 หลอด × 25 gm)', 'Zinc oxide = 1 แพ็คมี 12 หลอด หลอดละ 25 กรัม (gm เดียวกับ Charcoal แต่คนละคำ)')
  assertEq(packUnitLabel('5*10amp'), 'แพ็ค (5 กล่อง × 10 amp)', 'Acetylcysteine = 1 แพ็คมี 5 กล่อง กล่องละ 10 amp')
  assertEq(packUnitLabel('6*30เม็ด'), 'กล่อง (6 × 30 เม็ด)', 'N*M ที่ไม่อยู่ในตาราง = ไม่เดาคำห่อใน')
  assertEq(qtyWithUnit(3, '25*5gm'), '3 กล่อง (25 ซอง × 5 gm)', 'qtyWithUnit ผ่าน unitLabel')
  assertEq(packUnitLabel('1เม็ด'), '1เม็ด', 'ขนาด 1 = คงเดิม (ไม่ใช่กล่อง)')
  assertEq(packUnitLabel(''), '-', 'ว่าง = -')
  assertEq(packUnitLabel(null), '-', 'null = -')
}

console.log('\n=== unitLabel / qtyWithUnit (จำนวน+หน่วยทุกจุดในแอป — บั๊ก "7 50amp") ===')
{
  assertEq(unitLabel('50amp'), 'กล่อง (50 amp)', 'หน่วยขึ้นต้นเลข → กล่อง (ขนาด)')
  assertEq(unitLabel('เม็ด'), 'เม็ด', 'หน่วยย่อย = คงเดิม')
  assertEq(unitLabel(''), '', 'ว่าง = ว่าง (ไม่ใช่ - แบบ packUnitLabel)')
  assertEq(unitLabel('-'), '', '- = ว่าง')
  assertEq(unitLabel(null), '', 'null = ว่าง')
  assertEq(unitLabel('1ขวด'), 'ขวด', '"1ขวด" (ใน DB) → ขวด ไม่ใช่ "3 1ขวด"')
  assertEq(unitLabel('50 amp'), 'กล่อง (50 amp)', 'มีช่องว่างหลังเลข')
  assertEq(unitLabel('กล่อง (50 amp)'), 'กล่อง (50 amp)', 'ห่อซ้ำไม่เปลี่ยน')
  assertEq(qtyWithUnit(7, '50amp'), '7 กล่อง (50 amp)', 'เคสที่ user เจอ — หน้าเบิกยา Gentamicin')
  assertEq(qtyWithUnit(86000, 'เม็ด'), '86,000 เม็ด', 'คั่นหลักพัน')
  assertEq(qtyWithUnit('1,200', '1000ml'), '1,200 ขวด (1,000 ml)', 'สตริงที่จัดรูปแล้วใช้ตามนั้น')
  assertEq(qtyWithUnit(5, ''), '5', 'ไม่มีหน่วย = เลขอย่างเดียว')
  assertEq(qtyWithUnit(null, 'เม็ด'), '- เม็ด', 'ไม่มีจำนวน = -')
}

section('โน้ตอธิบายหน่วย (unitNote)')
{
  // กรณี 1 — Furosemide inj 1000137 (ข้อมูลจริง 20/10/2569): บิลซื้อ 50amp แต่ Master นับ amp
  const recv = [
    { drug_unit: '50amp', purchase_type: 'การซื้อ', price_per_unit: 325, bill_number: '3001266847', receive_date: '2026-09-21', supplier_current: 'องค์การเภสัชกรรม' },
    { drug_unit: '50amp', purchase_type: 'การซื้อ', price_per_unit: 325, bill_number: '3001246292', receive_date: '2026-08-18', supplier_current: 'องค์การเภสัชกรรม' },
  ]
  const rows = [
    { code: '1000137', name: 'Furosemide inj', unit: 'amp', lot: 'J690287', exp: '01/01/2029', qty: 600 },
    { code: '1000137', name: 'Furosemide inj', unit: 'amp', lot: 'J690200', exp: '01/01/2029', qty: 200 },
  ]
  const p = buildDrugProfile({ rows, purchaseUnit: latestPurchaseUnit(recv), receiveRows: recv, today: TODAY })
  assertEq(p.total, 16, '800 amp ÷ 50 = 16 กล่อง')
  const n = p.unitNote
  assertEq(n.basis, 'purchase', 'หน่วยหลักมาจากบิลซื้อ')
  assertEq(n.bill?.billNumber, '3001266847', 'อ้างบิลซื้อล่าสุด')
  assertEq(n.conversions.length, 1, 'หน่วยในคลังที่ต่างจากหน่วยหลัก 1 แบบ')
  assertDeep([n.conversions[0].unit, n.conversions[0].qty, n.conversions[0].inMain, n.conversions[0].convertible], ['amp', 800, 16, true], 'amp 800 → 16 กล่อง แปลงได้')
  assertEq(n.change, null, 'บิลก่อนหน้าก็ 50amp → ไม่มีโน้ตหน่วยซื้อเปลี่ยน')
}
{
  // กรณี 2 — หน่วยซื้อเปลี่ยน (แบบ 1460094: 100เม็ด → 500เม็ด) · บิลเดียวกันหลายแถวไม่นับเป็น "บิลก่อนหน้า"
  const recv = [
    { drug_unit: '500เม็ด', purchase_type: 'การซื้อ', price_per_unit: 9, bill_number: 'NEW', receive_date: '2026-07-24', supplier_current: 'บ.ใหม่' },
    { drug_unit: '500เม็ด', purchase_type: 'การซื้อ', price_per_unit: 9, bill_number: 'NEW', receive_date: '2026-07-24', supplier_current: 'บ.ใหม่' },
    { drug_unit: '200เม็ด', purchase_type: 'บริจาค', price_per_unit: 0, bill_number: 'DON', receive_date: '2026-01-01', supplier_current: 'สสจ' },
    { drug_unit: '100เม็ด', purchase_type: 'การซื้อ', price_per_unit: 2, bill_number: 'OLD', receive_date: '2025-06-24', supplier_current: 'บ.เดิม' },
  ]
  const rows = [{ code: '1460094', name: 'X', unit: '500เม็ด', lot: 'L1', exp: '01/01/2029', qty: 3 }]
  const n = buildDrugProfile({ rows, purchaseUnit: latestPurchaseUnit(recv), receiveRows: recv, today: TODAY }).unitNote
  assertEq(n.conversions.length, 0, 'ของในคลังหน่วยเดียวกับหน่วยหลัก → ไม่มีกรณี 1')
  assertDeep([n.change?.from.unit, n.change?.from.billNumber, n.change?.to.unit, n.change?.to.billNumber], ['100เม็ด', 'OLD', '500เม็ด', 'NEW'], 'เปลี่ยนจาก 100เม็ด (OLD) เป็น 500เม็ด (NEW) — ข้ามบริจาค + แถวบิลเดียวกัน')
  const same = buildDrugProfile({ rows, purchaseUnit: '500เม็ด', receiveRows: recv.slice(0, 2), today: TODAY })
  assertEq(same.unitNote, null, 'หน่วยตรงกัน + ไม่มีบิลก่อนหน้า → ไม่มีโน้ต')
}
{
  // หน่วยย่อยไม่ตรงกัน (แบบ 1000222: บิลซื้อ ขวด · Master 450ml) → แปลงไม่ได้ ต้องเตือน
  const recv = [{ drug_unit: 'ขวด', purchase_type: 'การซื้อ', price_per_unit: 30, bill_number: 'B1', receive_date: '2025-03-01', supplier_current: 'บ.A' }]
  const rows = [{ code: '1000222', name: 'Syrup', unit: '450ml', lot: 'L', exp: '01/01/2029', qty: 14 }]
  const n = buildDrugProfile({ rows, purchaseUnit: 'ขวด', receiveRows: recv, today: TODAY }).unitNote
  assertEq(n.conversions[0].convertible, false, '450ml กับ ขวด หน่วยย่อยต่าง + ขนาดบรรจุ > 1 = แปลงไม่ได้')
  // 1 : 1 คนละชื่อ (bott กับ ขวด) — ตัวเลขไม่เพี้ยน ไม่ต้องเตือน
  const b = buildDrugProfile({ rows: [{ ...rows[0], unit: 'bott', qty: 9 }], purchaseUnit: 'ขวด', receiveRows: recv, today: TODAY }).unitNote
  assertEq(b.conversions[0].convertible, true, 'bott กับ ขวด ขนาด 1 ทั้งคู่ = นับ 1:1 ได้')
  assertEq(b.conversions[0].sameBase, false, 'แต่บอกว่าชื่อหน่วยต่าง')
  // ไม่มีบิลซื้อ → หน่วยหลัก = lot แรก
  const s = buildDrugProfile({ rows: [{ ...rows[0], unit: '450ml', qty: 2 }, { ...rows[0], lot: 'M', unit: '60ml', qty: 3 }], today: TODAY }).unitNote
  assertDeep([s.basis, s.bill, s.conversions[0].inMain], ['stock', null, 0.4], 'ไม่มีบิลซื้อ: basis = stock · 3×60 ÷ 450 = 0.4')
}

section('นโยบายคืนบริษัทราย lot (buildLotReturnPolicies — กฎเดียวกับ fetchSwapReturnDue)')
{
  const recv = [
    // Cefdinir: บิล LBS ของ lot ไม่มีนโยบาย · บิล LBS ยาอื่นมีนโยบาย
    { drug_code: '1660111', drug_name: 'Cefdinir', lot: 'C1', supplier_current: 'LBS', drug_swap_policy: '-', receive_date: '2025-05-01', bill_number: 'B-CEF' },
    { drug_code: '1000001', drug_name: 'ยาอื่น', lot: 'X', supplier_current: 'LBS', drug_swap_policy: 'เงื่อนไขเดียวกันทุกรายการ · เปลี่ยนคืนได้หลังจากหมดอายุไปแล้ว', receive_date: '2026-01-10', bill_number: 'B-OTH' },
    { drug_code: '1000001', drug_name: 'ยาอื่น', lot: 'Y', supplier_current: 'LBS', drug_swap_policy: 'ข้อความเก่า', receive_date: '2025-01-10', bill_number: 'B-OLD' },
    // Levofloxacin: tier ระบุชัดในบิลของ lot (V2 before_exp 6 เดือน)
    { drug_code: 'A680191', lot: 'L1', supplier_current: 'อภ.', drug_swap_policy: 'รับเปลี่ยนยาก่อนหมดอายุ 6 เดือน', swap_tier_detail: 'รับเปลี่ยนยาก่อนหมดอายุ 6 เดือน', receive_date: '2026-03-01', bill_number: 'B-LEV' },
    // lot เดียวกันสองบริษัท → กำกวม
    { drug_code: 'Z1', lot: 'D', supplier_current: 'บ.A', receive_date: '2026-01-01' },
    { drug_code: 'Z1', lot: 'D', supplier_current: 'บ.B', receive_date: '2025-01-01' },
    // บริษัทเงื่อนไขต่างรายการ + ไม่มี tier → review
    { drug_code: 'Z2', lot: 'E', supplier_current: 'บ.C', swap_condition_am: 'แตกต่างกัน แล้วแต่รายการ', receive_date: '2026-01-01' },
  ]
  const table = { LBS: { returnMonths: 3, canReturn: true, differsByItem: false, rawNote: 'ตาราง LBS' }, 'บ.C': { returnMonths: 6, canReturn: true, differsByItem: false } }
  const lots = [
    { code: '1660111', lot: 'C1', expDate: new Date(2026, 11, 31) },
    { code: 'A680191', lot: 'L1', expDate: new Date(2027, 1, 28) },
    { code: 'Z1', lot: 'D', expDate: new Date(2027, 0, 1) },
    { code: 'Z2', lot: 'E', expDate: new Date(2027, 0, 1) },
    { code: 'NOPE', lot: 'Q', expDate: new Date(2027, 0, 1) },
  ]
  const [cef, lev, amb, rev, none] = buildLotReturnPolicies({ lots, receiveRows: recv, companyPolicies: table, today: TODAY })
  assertDeep([cef.company, cef.policySource, cef.policyRef?.billNumber], ['LBS', 'company_bill', 'B-OTH'], 'lot ไม่มีนโยบาย → ข้อความจากบิล LBS ใบล่าสุดที่มีนโยบาย + ป้ายที่มา')
  assertEq(cef.policyText, 'เงื่อนไขเดียวกันทุกรายการ · เปลี่ยนคืนได้หลังจากหมดอายุไปแล้ว', 'ข้อความนโยบายจากบิลยาอื่น')
  assertDeep([cef.method, cef.deadlineIso, cef.status], ['v1', '2026-09-30', 'overdue'], 'deadline คิดจากตารางบริษัท (3 ด. · clamp สิ้นเดือน 31/12 → 30/9) ไม่ใช้ข้อความบิลอื่น')
  assertDeep([lev.policySource, lev.method, lev.deadlineIso, lev.status], ['lot', 'v2', '2026-08-28', 'overdue'], 'tier ชัดในบิลของ lot → V2 exp − 6 เดือน')
  assertDeep([amb.ambiguous, amb.status, amb.company], [true, 'no_company', null], 'lot เดียวคนละบริษัท → กำกวม ไม่ประเมิน (ADR-0012)')
  assertEq(rev.status, 'review', 'บริษัทเงื่อนไขต่างรายการ + ไม่มี tier → review (ไม่ใช้ตาราง 6 เดือน)')
  assertEq(none.status, 'no_company', 'ไม่มีบิล → no_company')
  const due = buildLotReturnPolicies({ lots: [{ code: '1660111', lot: 'C1', expDate: new Date(2027, 1, 15) }], receiveRows: recv, companyPolicies: table, today: TODAY })[0]
  assertDeep([due.deadlineIso, due.daysToDeadline, due.status], ['2026-11-15', 35, 'due'], 'เหลือ ≤ 60 วัน = due (buffer เดียวกับ popup)')
  assertDeep(Object.keys(latestPolicyByCompany(recv)), ['LBS'], 'ยืมข้ามยาเฉพาะ "เงื่อนไขเดียวกันทุกรายการ" — ข้อความอื่นของ อภ. ไม่นับ')
  const noted = latestPolicyByCompany([
    { supplier_current: 'ก', drug_swap_policy: 'NOTED ภายใน พค แลกคืน 50%', receive_date: '2026-05-01', bill_number: 'B2' },
    { supplier_current: 'ก', drug_swap_policy: 'เงื่อนไขแตกต่างกัน แล้วแต่รายการ', receive_date: '2026-04-01', bill_number: 'B1' },
  ])
  assertDeep(noted, {}, 'หมายเหตุเฉพาะบิล + เงื่อนไขต่างรายการ ห้ามยืมไป lot ยาอื่น')
  const [phyto] = buildLotReturnPolicies({
    lots: [{ code: '1460199', lot: '263270', expDate: new Date(2028, 0, 1) }],
    receiveRows: [
      { drug_code: '1460199', lot: '263270', supplier_current: 'แอตแลนติค', drug_swap_policy: null, receive_date: '2026-06-01', bill_number: 'A1' },
      { drug_code: '1460199', lot: 'P1', supplier_current: 'ภิญโญ', drug_swap_policy: 'หนังสือจากภิญโญ', receive_date: '2026-07-01', bill_number: 'P1' },
    ],
    companyPolicies: {}, today: TODAY,
  })
  assertDeep([phyto.company, phyto.policyText, phyto.status], ['แอตแลนติค', null, 'no_policy'], 'lot แอตแลนติคไม่ได้นโยบายภิญโญ · ไม่มีในชีท = ไม่มีนโยบาย')
}

section('ป้ายสถานะคืนบริษัท (returnPolicyLabel) — แก้ป้ายอย่างเดียว status เดิมไม่เปลี่ยน')
{
  // ข้อมูลจริง 10/11/2569 (receive_logs) · today = 10/11/2026
  const T = new Date(2026, 10, 10)
  const AFTER = 'รับเปลี่ยนเมื่อหมดอายุ ตามจำนวนจริง (รายการยาที่ระบุไว้ตามหนังสือ)'
  const TIER = 'อายุ > 2 ปี → คืน 100%\r\nอายุ 6 เดือน - 2 ปี → คืน 50%\r\nอายุ < 6 เดือน → คืน 25%'
  const row = (code, lot, tier, receive_date = '2026-01-01') => ({ drug_code: code, lot, supplier_current: 'บ.ทดสอบ', drug_swap_policy: tier, swap_tier_detail: tier, receive_date, bill_number: `B-${lot}` })
  const recv = [
    row('1460152', 'AC13011A', AFTER),                     // Enoxaparin exp 17/11/2026 (ยังไม่หมดอายุ)
    row('1460304', 'E10923010', AFTER, '2024-04-30'),      // Norethisterone exp 31/08/2026 (หมดอายุแล้ว)
    row('1000270', '24082001', TIER, '2023-08-08'),        // Salbutamol exp 29/01/2027 (อายุเหลือ < 6 เดือน)
    row('N3', 'PRE', 'คืนได้หลังหมดอายุไม่เกิน 3 เดือน'),
    row('N3', 'IN', 'คืนได้หลังหมดอายุไม่เกิน 3 เดือน'),
    row('N1', 'LATE', 'คืนได้หลังหมดอายุไม่เกิน 1 เดือน'),
    row('T1', 'EXP', TIER),
    row('A680191', 'L1', 'รับเปลี่ยนยาก่อนหมดอายุ 6 เดือน'),
  ]
  const lots = [
    { code: '1460152', lot: 'AC13011A', expDate: new Date(2026, 10, 17) },
    { code: '1460304', lot: 'E10923010', expDate: new Date(2026, 7, 31) },
    { code: '1000270', lot: '24082001', expDate: new Date(2027, 0, 29) },
    { code: 'N3', lot: 'PRE', expDate: new Date(2026, 11, 1) },
    { code: 'N3', lot: 'IN', expDate: new Date(2026, 9, 1) },
    { code: 'N1', lot: 'LATE', expDate: new Date(2026, 7, 1) },
    { code: 'T1', lot: 'EXP', expDate: new Date(2026, 8, 1) },
    { code: 'A680191', lot: 'L1', expDate: new Date(2027, 5, 5) },
  ]
  const rps = buildLotReturnPolicies({ lots, receiveRows: recv, companyPolicies: {}, today: T })
  const iso = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null)
  const lab = rps.map(rp => { const l = returnPolicyLabel(rp); return [l.tone, l.text, l.dateLabel, iso(l.date)] })
  const [enox, noreth, salb, pre, inWin, late, tierExp, before] = lab

  assertEq(rps[0].status, 'ok', 'Enoxaparin ภิญโญ คืนได้หลังหมดอายุไม่จำกัด ยังไม่หมดอายุ → ok ไม่เด้ง popup (26/11/2569 เลิกใช้ exp เป็นเส้นตาย)')
  assertDeep(enox, ['emerald', 'คืนได้หลังหมดอายุ', 'คืนได้ตั้งแต่', '2026-11-17'], 'Enoxaparin AC13011A: หลังหมดอายุไม่มีกำหนด ยังไม่หมดอายุ → คืนได้หลังหมดอายุ · คืนได้ตั้งแต่ exp (เดิมขึ้น "ต้องคืนใน 7 วัน")')
  assertDeep(noreth, ['emerald', 'คืนได้แล้ว', null, null], 'Norethisterone E10923010: หมดอายุแล้ว ไม่มีกำหนด → คืนได้แล้ว (เดิมขึ้น "พ้นกำหนดคืน")')
  assertEq(rps[2].status, 'ok', 'Salbutamol ชั้น 25% เหลือ 80 วัน > buffer → ok (เดิม overdue เพราะตกชั้น 100% — แก้ 11/12/2569)')
  assertDeep(salb, ['orange', 'คืนได้ 25%', 'ถึง', '2027-01-29'], 'Salbutamol 24082001: ชั้น 25% → "คืนได้ 25% ถึง exp" (user ตัดสิน 03/12/2569)')
  assertDeep(pre, ['emerald', 'คืนได้หลังหมดอายุ', 'คืนได้ตั้งแต่', '2026-12-01'], 'หลังหมดอายุมีกำหนด 3 เดือน · ยังไม่หมดอายุ → คืนได้หลังหมดอายุ · คืนได้ตั้งแต่ exp')
  assertDeep(inWin, ['amber', 'คืนได้ภายใน 52 วัน', 'คืนภายใน', '2027-01-01'], 'หมดอายุแล้ว ยังอยู่ใน 3 เดือน → คืนได้ภายใน N วัน · คืนภายใน exp+3 เดือน')
  assertDeep(late, ['red', 'พ้นกำหนดคืน', 'คืนภายใน', '2026-09-01'], 'หลังหมดอายุเกิน 1 เดือนแล้ว → พ้นกำหนดคืน')
  assertDeep(tierExp, ['red', 'พ้นกำหนดคืน', null, null], 'age_tier หมดอายุแล้ว (ไม่มี %) → พ้นกำหนดคืน ไม่โชว์วันตก tier')
  assertDeep(before, ['amber', 'ต้องคืนใน 25 วัน', 'คืนภายใน', '2026-12-05'], 'ก่อนหมดอายุ 6 เดือน (ป้ายเดิม) ไม่เปลี่ยน')
  assertDeep(returnPolicyLabel({ status: 'no_policy' }), { tone: 'slate', text: 'ไม่มีนโยบายคืน', dateLabel: null, date: null }, 'ไม่มีนโยบาย = ไม่มีบรรทัดวันที่')
}

// ── หน้านโยบายคืนบริษัท ──
{
  const names = ['บริษัท แอตแลนติค ฟาร์มาซูติคอล จำกัด', 'บริษัท แอตแลนต้า เมดดิคแคร์ จำกัด', 'บริษัท วิทยาศรม จํากัด', 'ห้างหุ้นส่วนจำกัด ภิญโญฟาร์มาซี', 'บริษัท แม็คโครฟาร์แลป จำกัด', 'องค์การเภสัชกรรม', 'บริษัท ยูเมด้า จำกัด']
  assertDeep(searchCompanies(names, 'แอตแลนติก'), [names[0]], 'สะกด ก/ค ต่างกันยังเจอ (พิมพ์ แอตแลนติก ในระบบ แอตแลนติค)')
  assertDeep(searchCompanies(names, 'เเอตแลนต้า'), [names[1]], 'สระแอ 2 ตัว เเ = แ')
  assertDeep(searchCompanies(names, 'แมคโคร'), [names[4]], 'ไม่สนวรรณยุกต์/ไม้ไต่คู้ (แม็คโคร)')
  assertDeep(searchCompanies(names, 'ภิญโญ'), [names[3]], 'ตัดคำนำหน้าห้างหุ้นส่วน')
  assertDeep(searchCompanies(names, 'วิทยาศรม จำกัด'), [names[2]], 'ํา กับ ำ เทียบเท่ากัน')
  assertDeep(searchCompanies(names, 'บริษัท'), [], 'พิมพ์แค่คำนำหน้า = ไม่ขึ้นทั้งรายการ')
  assertDeep(searchCompanies(names, '   '), [], 'ช่องว่าง = ไม่มีผล')
  assertDeep(searchCompanies(['แอลฟาร์มา', 'ฟาร์มาดิกา'], 'ฟาร์มา'), ['ฟาร์มาดิกา', 'แอลฟาร์มา'], 'ขึ้นต้นด้วยคำค้นมาก่อน')

  const receiveRows = [
    { drug_code: 'A', lot: 'L1', supplier_current: 'บ.ก', drug_swap_policy: 'รับคืนก่อนหมดอายุ 6 เดือน', swap_tier_detail: 'รับเปลี่ยนยาก่อนหมดอายุ 6 เดือน', receive_date: '2026-01-01', bill_number: 'B1' },
    { drug_code: 'B', lot: 'L2', supplier_current: 'บ.ก', drug_swap_policy: 'เงื่อนไขแตกต่างกัน แล้วแต่รายการ | ตามเอกสาร', swap_tier_detail: 'รับเปลี่ยนยาก่อนหมดอายุ 3 เดือน', receive_date: '2026-01-01', bill_number: 'B2' },
    { drug_code: 'C', lot: 'L3', supplier_current: 'บ.ก', drug_swap_policy: null, receive_date: '2026-01-01', bill_number: 'B3' },
    { drug_code: 'D', lot: 'L4', supplier_current: 'บ.ข', drug_swap_policy: null, receive_date: '2026-01-01', bill_number: 'B4' },
    { drug_code: 'E', lot: 'L5', supplier_current: 'บ.ค', drug_swap_policy: null, receive_date: '2026-01-01', bill_number: 'B5' },
    { drug_code: 'F', lot: 'L6', supplier_current: 'บ.ก', receive_date: '2026-01-01', bill_number: 'B6' },
    { drug_code: 'F', lot: 'L6', supplier_current: 'บ.ข', receive_date: '2026-02-01', bill_number: 'B7' },
  ]
  const inventoryRows = [
    { code: 'A', name: 'ยา A', lot: 'L1', qty: '1,000', unit: 'กล่อง', exp: '01/06/2028', location: 'A-1', receive_status: 'ตรวจรับแล้ว|คงไว้' },
    { code: 'A', name: 'ยา A', lot: 'L1', qty: 30, unit: 'กล่อง', exp: '01/06/2028', location: 'B-2', receive_status: 'รอตรวจรับ|คงไว้' },
    { code: 'B', name: 'ยา B', lot: 'L2', qty: 5, unit: 'ขวด', exp: '01/01/2027', location: 'C-1', receive_status: 'ตรวจรับแล้ว|ตัดออก' },
    { code: 'C', name: 'ยา C', lot: 'L3', qty: 7, unit: 'ขวด', exp: '01/01/2027', location: 'C-2', receive_status: '' },
    { code: 'D', name: 'ยา D', lot: 'L4', qty: 0, unit: 'ขวด', exp: '01/01/2027', location: 'C-3', receive_status: '' },
    { code: 'F', name: 'ยา F', lot: 'L6', qty: 9, unit: 'ขวด', exp: '01/01/2027', location: 'C-4', receive_status: '' },
    { code: 'Z', name: 'ยา Z', lot: 'L9', qty: 9, unit: 'ขวด', exp: '01/01/2027', location: 'C-5', receive_status: '' },
  ]
  const ix = buildCompanyPolicyIndex({ inventoryRows, receiveRows, companyPolicies: {}, today: TODAY })
  const a = ix.lines.find(l => l.code === 'A')
  assertDeep([a.qty, a.locations, a.pending, a.excluded], [1030, ['A-1', 'B-2'], true, false], 'แถวซ้ำ lot เดียวกัน = บวกรวม + รวมที่เก็บ + ติดป้ายรอตรวจรับ (ห้ามทับ)')
  assertEq(ix.lines.find(l => l.code === 'B').excluded, true, 'lot ตัดออกจากบัญชีติดป้าย')
  assertEq(ix.lines.some(l => l.code === 'D'), false, 'คงเหลือ 0 ไม่นับ')
  assertDeep(ix.companies, [{ name: 'บ.ก', lots: 3 }, { name: 'บ.ข', lots: 0 }, { name: 'บ.ค', lots: 0 }], 'ทุกบริษัทที่เคยรับยา · ไม่มีของ = 0 lot')
  assertEq(ix.unresolvedLots, 2, 'lot กำกวมหลายบริษัท + ไม่มีบิล = ระบุบริษัทไม่ได้ ไม่ปนในบริษัทไหน')
  const g = groupCompanyLots(ix.lines, 'บ.ก')
  assertDeep(g.map(x => x.lots.map(l => l.code)), [['B'], ['A'], ['C']], 'เส้นตายใกล้สุดก่อน · กลุ่มไม่มีนโยบายไว้ท้าย')
  assertDeep(g.map(x => x.title), ['เปลี่ยนคืนได้ตามเงื่อนไข — ต้องคืนก่อนหมดอายุ 3 เดือน', 'เปลี่ยนคืนได้ตามเงื่อนไข — ต้องคืนก่อนหมดอายุ 6 เดือน', 'ไม่มีข้อมูลนโยบายคืน'], 'หัวกลุ่มเป็นภาษาคน ไม่ใช่ข้อความดิบในบิล')
  assertEq(g[2].key, 'none', 'กลุ่มท้าย = ไม่มีข้อมูลนโยบาย')
  assertDeep(g[1].texts.map(t => t.text), ['รับคืนก่อนหมดอายุ 6 เดือน'], 'ข้อความดิบในบิลเก็บไว้ใน texts')
  assertDeep(groupCompanyLots(ix.lines, 'บ.ค'), [], 'บริษัทไม่มี lot คงเหลือ = ไม่มีกลุ่ม')

  // หมายเหตุนโยบาย (ชีท เงื่อนไข_แจกแจง F — หนังสือบริษัท) 25/11/2569: ข้อความ D เดียวกัน หมายเหตุคนละยา → แยกแบบ ไม่ปนกัน
  const noteRows = [
    { drug_code: 'G', lot: 'G1', supplier_current: 'บ.ภ', drug_swap_policy: 'รับเปลี่ยนเมื่อหมดอายุ', swap_tier_detail: 'รับเปลี่ยนเมื่อหมดอายุ', swap_policy_note: 'หนังสือบริษัท 20/11/2569 รับเปลี่ยน lot G1', receive_date: '2026-01-01', bill_number: 'BG' },
    { drug_code: 'H', lot: 'H1', supplier_current: 'บ.ภ', drug_swap_policy: 'รับเปลี่ยนเมื่อหมดอายุ', swap_tier_detail: 'รับเปลี่ยนเมื่อหมดอายุ', swap_policy_note: null, receive_date: '2026-01-01', bill_number: 'BH' },
  ]
  const noteIx = buildCompanyPolicyIndex({
    inventoryRows: [
      { code: 'G', name: 'ยา G', lot: 'G1', qty: 5, unit: 'หลอด', exp: '01/10/2027', location: 'A-1', receive_status: '' },
      { code: 'H', name: 'ยา H', lot: 'H1', qty: 5, unit: 'หลอด', exp: '01/10/2027', location: 'A-2', receive_status: '' },
    ], receiveRows: noteRows, companyPolicies: {}, today: TODAY })
  assertEq(noteIx.lines.find(l => l.code === 'G').returnPolicy.policyNote, 'หนังสือบริษัท 20/11/2569 รับเปลี่ยน lot G1', 'policyNote มาจาก swap_policy_note ของบิล lot นั้น')
  assertEq(noteIx.lines.find(l => l.code === 'H').returnPolicy.policyNote, null, 'ไม่มีหมายเหตุ = null')
  const noteTexts = groupCompanyLots(noteIx.lines, 'บ.ภ').flatMap(x => x.texts)
  assertDeep(noteTexts.map(t => [t.note, t.lots]).sort(), [['หนังสือบริษัท 20/11/2569 รับเปลี่ยน lot G1', 1], [null, 1]].sort(), 'ข้อความเดียวกันแต่หมายเหตุต่างกัน = แยกเป็น 2 แบบ')
  assertEq(drugPolicyView(noteIx, 'G').companies[0].policyNote, 'หนังสือบริษัท 20/11/2569 รับเปลี่ยน lot G1', 'หน้านโยบาย ค้นตามยา เห็นหมายเหตุ')
  assertEq(ix.latestPolicyByName['บ.ก'], 'รับคืนก่อนหมดอายุ 6 เดือน', 'ข้อความบิลล่าสุดของบริษัท ไว้แสดงตอนไม่มี lot คงเหลือ')

  const borrowed = buildCompanyPolicyIndex({
    inventoryRows: [
      { code: 'P', name: 'ยา P', lot: 'P1', qty: 1, unit: 'ขวด', exp: '01/01/2028' },
      { code: 'Q', name: 'ยา Q', lot: 'Q1', qty: 1, unit: 'ขวด', exp: '01/01/2028' },
    ],
    receiveRows: [
      { drug_code: 'P', lot: 'P1', supplier_current: 'บ.ง', drug_name: 'ยา P', drug_swap_policy: 'เงื่อนไขเดียวกันทุกรายการ | คืนได้', receive_date: '2026-01-01', bill_number: 'B8' },
      { drug_code: 'Q', lot: 'Q1', supplier_current: 'บ.ง', drug_name: 'ยา Q', drug_swap_policy: null, receive_date: '2026-02-01', bill_number: 'B9' },
    ],
    companyPolicies: {}, today: TODAY,
  })
  const bg = groupCompanyLots(borrowed.lines, 'บ.ง')
  assertEq(bg.length, 1, 'หมวดเดียวกัน = กลุ่มเดียว แม้ข้อความมาจากคนละบิล')
  assertDeep(bg[0].texts.map(t => [t.source, t.lots]), [['lot', 1], ['company_bill', 1]], 'ข้อความเดียวกันแต่ยืมจากบิลอื่น = แยกรายการใน texts')
  assertEq(bg[0].texts[1].sourceNote.includes('B8'), true, 'ข้อความที่ยืมบอกบิลต้นทาง')
  assertEq(bg[0].texts[0].sourceNote, null, 'ข้อความจากบิลของ lot เอง ไม่ต้องมีป้ายที่มา')

  // ── หมวดภาษาคน (policyCategory) + รวมกลุ่มตามความหมาย (user ขอ 11/11/2569) ──
  const title = (rp) => policyCategory(rp).title
  assertEq(title({ status: 'ok', shape: 'after_exp', afterExpMonths: null }), 'เปลี่ยนคืนได้หลังหมดอายุแล้ว', 'after_exp ไม่จำกัดเดือน')
  assertEq(title({ status: 'ok', shape: 'after_exp', afterExpMonths: 3 }), 'เปลี่ยนคืนได้หลังหมดอายุ ภายใน 3 เดือน', 'after_exp มีเดือน')
  assertEq(title({ status: 'ok', shape: 'before_exp', returnMonths: 12 }), 'เปลี่ยนคืนได้ตามเงื่อนไข — ต้องคืนก่อนหมดอายุ 1 ปี', '12 เดือน = 1 ปี')
  assertEq(title({ status: 'due', method: 'v1', returnMonths: 6 }), 'เปลี่ยนคืนได้ตามเงื่อนไข — ต้องคืนก่อนหมดอายุ 6 เดือน', 'ตารางนโยบาย (v1) = ก่อนหมดอายุ')
  assertEq(title({ status: 'overdue', shape: 'age_tier', percent: 25 }), 'เปลี่ยนคืนได้ตามเงื่อนไข — ได้คืนเป็น % ตามอายุยาที่เหลือ', 'tier % ตามอายุ')
  assertEq(title({ status: 'ok', shape: 'receive_threshold', returnMonths: 12 }), 'เปลี่ยนคืนได้ตามเงื่อนไข — เฉพาะ lot ที่ส่งมาอายุสั้นกว่า 1 ปี', 'threshold อายุตอนรับ')
  assertEq(title({ status: 'no_return', shape: 'binary' }), 'เปลี่ยนคืนไม่ได้ — ใช้ให้หมด หมดอายุแล้วรอทำลาย', 'ไม่รับคืน')
  assertEq(policyCategory({ status: 'review' }).key, 'review', 'กำกวม = อื่นๆ')
  assertEq(policyCategory({ status: 'no_company', ambiguous: true }).key, 'review', 'หลายบริษัท = อื่นๆ ไม่ใช่ไม่มีข้อมูล')
  assertEq(policyCategory({ status: 'no_policy', policyText: 'สติกเกอร์ยามาส่ง' }).key, 'none', 'ข้อความบิลที่ไม่ใช่นโยบาย = ไม่มีข้อมูล')

  const ae = (code, text) => ({ drug_code: code, lot: `${code}1`, supplier_current: 'บ.จ', drug_swap_policy: text, swap_tier_detail: 'รับเปลี่ยนเมื่อหมดอายุ', receive_date: '2026-01-01', bill_number: code })
  const merged = buildCompanyPolicyIndex({
    inventoryRows: [
      { code: 'G1', name: 'ยา G1', lot: 'G11', qty: 1, unit: 'ขวด', exp: '01/01/2028' },
      { code: 'G2', name: 'ยา G2', lot: 'G21', qty: 1, unit: 'ขวด', exp: '01/01/2028' },
      { code: 'G3', name: 'ยา G3', lot: 'G31', qty: 1, unit: 'ขวด', exp: '01/12/2026' },
    ],
    receiveRows: [
      ae('G1', 'เงื่อนไขเดียวกันทุกรายการ | เปลี่ยนคืนได้ หลังจากหมดอายุไปแล้ว'),
      ae('G2', 'เปลี่ยนคืนได้หลังจากหมดอายุไปแล้ว'),
      { drug_code: 'G3', lot: 'G31', supplier_current: 'บ.จ', drug_swap_policy: 'คืนก่อนหมดอายุ 6 เดือน', swap_tier_detail: 'รับเปลี่ยนยาก่อนหมดอายุ 6 เดือน', receive_date: '2026-01-01', bill_number: 'G3' },
    ],
    companyPolicies: {}, today: TODAY,
  })
  const mg = groupCompanyLots(merged.lines, 'บ.จ')
  assertDeep(mg.map(x => [x.key, x.lots.length, x.texts.length]), [['before_exp|6', 1, 1], ['after_exp', 2, 2]], 'ข้อความต่างกันแต่หมายถึงคืนได้หลังหมดอายุ = กลุ่มเดียว · กลุ่มที่ต้องทำก่อนขึ้นก่อน (after_exp ไม่ดันขึ้นบนเพราะ deadline = วันเริ่มคืน)')

  // ── ค้นตามยา / lot ──
  const gpo = 'องค์การเภสัชกรรม'
  const coNames = [gpo, 'มูลนิธิโรงพยาบาลเจ้าพระยาอภัยภูเบศร', 'บริษัท ดีเคเอสเอช (ประเทศไทย) จำกัด', 'บริษัท แอล.บี.เอส. แลบบอเรตอรี่ จำกัด', 'ห้างหุ้นส่วนจำกัด แอล.บี.เอส. แลบบอเรตอรี่.']
  assertEq(searchCompanies(coNames, 'อภ')[0], gpo, 'อภ = องค์การเภสัชกรรม ขึ้นก่อนอภัยภูเบศร')
  assertEq(searchCompanies(coNames, 'GPO')[0], gpo, 'GPO = องค์การเภสัชกรรม')
  assertDeep(searchCompanies(coNames, 'lbs').length, 2, 'LBS = แอล.บี.เอส. ทั้งบริษัทและห้างหุ้นส่วน')
  assertEq(searchCompanies(coNames, 'dksh')[0], coNames[2], 'DKSH = ดีเคเอสเอช')

  const rx = buildCompanyPolicyIndex({
    inventoryRows: [
      { code: 'T', name: 'TranexamicAcid 250mg/5ml', lot: 'TX2001', qty: 50, unit: 'amp', exp: '31/10/2027' },
      { code: 'T', name: 'TranexamicAcid 250mg/5ml', lot: 'TX9001', qty: 5, unit: 'amp', exp: '31/10/2027' },
    ],
    receiveRows: [
      { drug_code: 'T', drug_name: 'Tranexamic', lot: 'TX1001', exp: '28/02/2026', supplier_current: 'บ.ก', drug_swap_policy: 'คืนก่อนหมดอายุ 3 เดือน', receive_date: '2025-05-01', bill_number: 'X1' },
      { drug_code: 'T', drug_name: 'Tranexamic', lot: 'TX2001', exp: '31/10/2027', supplier_current: 'บ.ข', drug_swap_policy: null, receive_date: '2026-11-09', bill_number: 'X2' },
      { drug_code: 'T', drug_name: 'Tranexamic', lot: 'TX3001', exp: '30/06/2027', supplier_current: 'บ.ก', drug_swap_policy: null, receive_date: '2026-03-01', bill_number: 'X3' },
      { drug_code: 'T', drug_name: 'Tranexamic', lot: 'TX3001', exp: '30/06/2027', supplier_current: 'บ.ก', receive_date: '2026-01-01', bill_number: 'X0' },
    ],
    companyPolicies: {}, today: TODAY,
  })
  assertDeep(rx.pastLines.map(l => [l.lot, l.billNumber, l.outOfStock]), [['TX3001', 'X3', true], ['TX1001', 'X1', true]], 'lot ในบิลที่คลังไม่มีแล้ว = 1 แถวต่อ lot (บิลล่าสุด) · lot ที่ยังมีของไม่ซ้ำ')
  assertEq(rx.lines.length, 2, 'lot คลังไม่มีแล้วไม่ปนในรายการคงเหลือ (หน้าบริษัทไม่เปลี่ยน)')
  assertDeep(searchPolicyDrugs(rx.drugs, 'gemotran').map(d => d.code), ['T'], 'พิมพ์ชื่อการค้า Gemotran เจอ Tranexamic')
  assertDeep(searchPolicyDrugs(rx.drugs, 'tran').map(d => d.companies.length), [2], 'ยานี้เคยซื้อ 2 บริษัท')
  const v = drugPolicyView(rx, 'T')
  assertDeep(v.companies.map(c => [c.name, c.stockLots.length, c.pastLots.length]), [['บ.ข', 1, 0], ['บ.ก', 0, 2]], 'บริษัทที่มีของก่อน · แยก lot คงเหลือ/คลังไม่มีแล้ว')
  assertEq(v.companies[1].policyText, 'คืนก่อนหมดอายุ 3 เดือน', 'นโยบายจากบิลยานี้ของบริษัทนี้')
  assertEq(v.companies[0].policyText, null, 'ไม่มีข้อความนโยบาย = null (UI แจ้งไม่มีข้อมูล)')
  assertDeep(v.unresolved.map(l => l.lot), ['TX9001'], 'lot ในคลังที่ไม่มีบิล แยกเป็นระบุบริษัทไม่ได้')
  assertEq(drugPolicyView(rx, 'NOPE'), null, 'รหัสที่ไม่มีข้อมูล = null')
  assertDeep(searchPolicyLots(rx, 'tx3001').map(l => l.lot), ['TX3001'], 'ค้น lot เจอ lot ที่คลังไม่มีแล้ว')
  assertDeep(searchPolicyLots(rx, 'tx'), [], 'lot ต้องพิมพ์ ≥ 3 ตัว')

  assertEq(policyNextAction(rx.pastLines[0]).kind, 'ward', 'คลังไม่มีแล้ว → ห้องยาแจ้งหัวหน้า')
  assertEq(policyNextAction(rx.lines[0]).kind, 'none', 'ไม่มีนโยบาย → ไม่มีข้อมูล')
  const act = (returnPolicy) => policyNextAction({ returnPolicy })?.kind
  assertEq(act({ status: 'overdue', deadline: new Date(2026, 0, 1) }), 'dispose', 'พ้นกำหนดคืน → จำหน่าย')
  assertEq(act({ status: 'no_return' }), 'dispose', 'บริษัทไม่รับคืน → จำหน่าย')
  assertEq(act({ status: 'due', deadline: new Date(2027, 0, 1), daysToDeadline: 20 }), 'return', 'ใกล้กำหนด → ใบส่งคืน VX')
  assertEq(act({ status: 'ok', deadline: new Date(2028, 0, 1), daysToDeadline: 400 }), 'wait', 'ยังไม่ถึงกำหนด → ยังไม่ต้องทำ')
  assertEq(act({ status: 'ok', shape: 'age_tier', percent: 25, deadline: new Date(2027, 0, 1) }), 'return', 'tier ยังคืนได้บางส่วน → VX ไม่ใช่จำหน่าย')
  assertEq(act({ status: 'overdue', shape: 'age_tier', percent: null }), 'dispose', 'age_tier พ้นทุกชั้นแล้ว → จำหน่าย')
  assertEq(act({ status: 'ok', shape: 'after_exp', expDate: new Date(2027, 0, 1), expired: false, deadline: new Date(2027, 0, 1) }), 'wait', 'คืนได้หลังหมดอายุ → รอ')
  assertEq(act({ status: 'review' }), 'check', 'เงื่อนไขกำกวม → เช็กเอกสาร')
  const expiredAfter = policyNextAction({ returnPolicy: { status: 'ok', shape: 'after_exp', afterExpMonths: null, expDate: new Date(2026, 0, 1), expired: true } })
  assertDeep([expiredAfter.kind, expiredAfter.text.startsWith('หมดอายุแล้ว')], ['return', true], 'คืนได้หลังหมดอายุ + หมดอายุแล้ว → ทำ VX (ไม่ใช่ "ถ้าใช้ไม่ทัน")')
  assertEq(act({ status: 'no_company', ambiguous: true }), 'check', 'lot หลายบริษัท → เช็กบิล ไม่ใช่ "ไม่มีข้อมูล"')
}

section('นโยบายคืนสำหรับผู้เบิก (requesterPolicyText)')
{
  const today = new Date(2026, 11, 28)
  const recv = (lot, tier, co = 'บ.ก') => ({ drug_code: 'X', lot, supplier_current: co, swap_tier_detail: tier, receive_date: '2026-10-01' })
  const rows = [
    recv('B6', 'แจ้งก่อนหมดอายุ 6 เดือน'), recv('LATE', 'แจ้งก่อนหมดอายุ 6 เดือน'), recv('AFT', 'คืนได้หลังหมดอายุ'), recv('AFT3', 'หมดอายุไปแล้วภายใน 3 เดือน'),
    recv('NO', 'ไม่รับเปลี่ยนคืน'), recv('TIER', 'อายุ > 2 ปี → คืน 100%\nอายุ 6 เดือน - 2 ปี → คืน 50%\nอายุ < 6 เดือน → คืน 25%'), recv('NONE', null),
  ]
  const exp = { B6: new Date(2029, 3, 8), LATE: new Date(2027, 1, 1), AFT: new Date(2028, 0, 1), AFT3: new Date(2028, 0, 1), NO: new Date(2028, 0, 1), TIER: new Date(2028, 0, 1), NONE: new Date(2028, 0, 1) }
  const t = (lot) => requesterPolicyText(buildLotReturnPolicies({ lots: [{ code: 'X', lot, expDate: exp[lot] }], receiveRows: rows, today })[0])
  assertEq(t('B6').text, 'ต้องเปลี่ยนคืนก่อนหมดอายุ 6 เดือน (ภายใน 08/10/2571)', 'ก่อนหมดอายุ 6 เดือน + วันสุดท้าย')
  assertDeep([t('LATE').tone, t('LATE').text], ['red', 'พ้นกำหนดเปลี่ยนคืนแล้ว — เบิกเท่าที่ใช้ทัน'], 'พ้นกำหนด')
  assertEq(t('AFT').text, 'เปลี่ยนคืนได้หลังหมดอายุ', 'หลังหมดอายุ ไม่จำกัด')
  assertEq(t('AFT3').text, 'เปลี่ยนคืนได้หลังหมดอายุ ภายใน 3 เดือน', 'หลังหมดอายุ 3 เดือน')
  assertDeep([t('NO').tone, t('NO').text], ['red', 'บริษัทไม่รับเปลี่ยนคืน — เบิกเท่าที่ใช้ทัน'], 'ไม่รับคืน')
  assertEq(t('TIER').text, 'เปลี่ยนคืนได้ 50% (ภายใน 01/07/2570)', 'ชั้น % ถึงวันสิ้นสุดชั้น')
  assertDeep([t('NONE').known, t('ไม่มีบิล').known], [false, false], 'ไม่มีนโยบาย/ไม่พบบิล = ไม่มีข้อมูล')
  assertDeep(['B6', 'LATE', 'NO', 'TIER', 'AFT', 'NONE'].map(l => t(l).useBy ?? null), ['deadline', 'exp', 'exp', 'deadline', null, null], 'ต้องยืนยันว่าใช้ทันก่อนวันไหน')
  assertEq(requesterPolicyText(null), null, 'ไม่มี rp')
}

section('receive_window พาตาร์แลบ — ป้าย/หมวด/ผู้เบิก (28/12/2569)')
{
  const today = new Date(2026, 11, 28)
  const PATAR = 'นับจากวันรับสินค้า: คืนภายใน 6 เดือน → 100% · คืนหลัง 6 เดือน → 50% ถึงวันหมดอายุ · เปลี่ยนเต็มจำนวนเท่านั้น'
  const rows = [
    { drug_code: 'P', lot: 'OLD', supplier_current: 'บ.พ', swap_tier_detail: PATAR, receive_date: '2026-01-10' },
    { drug_code: 'P', lot: 'NEW', supplier_current: 'บ.พ', swap_tier_detail: PATAR, receive_date: '2026-11-01' },
  ]
  const [old, neu] = buildLotReturnPolicies({ lots: [{ code: 'P', lot: 'OLD', expDate: new Date(2027, 5, 1) }, { code: 'P', lot: 'NEW', expDate: new Date(2029, 0, 1) }], receiveRows: rows, today })
  assertDeep([old.status, old.percent, old.returnMonths, old.deadlineIso], ['ok', 50, 6, '2027-06-01'], 'รับเกิน 6 เดือน → 50% ถึง exp (เดิม before_exp ขึ้นพ้นกำหนด)')
  assertDeep([neu.status, neu.percent], ['ok', 100], 'ยังใน 6 เดือนหลังรับ → 100%')
  const lb = returnPolicyLabel(old)
  assertDeep([lb.tone, lb.text, lb.dateLabel], ['orange', 'คืนได้ 50%', 'ถึง'], 'ป้าย 50% สีส้ม ถึงวันหมดอายุ')
  assertEq(policyCategory(old).key, 'receive_window|6', 'หมวดนับจากวันรับ')
  assertEq(requesterPolicyText(old).text, 'เปลี่ยนคืนได้ 50% (ภายใน 01/06/2570)', 'ผู้เบิกเห็น 50% ถึงวันหมดอายุ')
  assertEq(requesterPolicyText(neu).text, 'เปลี่ยนคืนได้ 100% (ภายใน 01/01/2572)', 'lot ใหม่ 100% ถึงวันหมดอายุ')
}

console.log(`\n${pass} ผ่าน · ${fail} ตก`)
if (fail) { console.log(fails.join('\n')); process.exit(1) }
