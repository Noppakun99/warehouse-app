// Golden tests — src/lib/purchaseOrder.js (มุมมอง "จัดตาม PO" ในประวัติรับยา)
// รัน: npm run test:po
// ตัวอย่างจากข้อมูลจริง 01/12/2569: ระบบจัดซื้อเขียน "PO 086.05/2570" · ชีทรับยาเขียน "86.05/2570" · ปีงบ 69 เขียน "100/2569"

import {
  normalizePo, medicineItems, itemTokens, itemArrived, matchCatalogDrug, poState, buildPoCards, filterPoCards, summarizePoCards,
  trackerRowToOrder, inspectState, exactPoQuery, PO_STATE,
} from './purchaseOrder.js'

let pass = 0, fail = 0
const eq = (got, want, label) => {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g === w) { pass++ } else { fail++; console.log(`  FAIL ${label}\n       got  ${g}\n       want ${w}`) }
}
const section = (t) => console.log(`\n=== ${t} ===`)

section('normalizePo')
eq(normalizePo('PO 086.05/2570'), '86.05/2570', 'ระบบจัดซื้อ 0 นำหน้า')
eq(normalizePo('86.05/2570'), '86.05/2570', 'ชีทรับยา')
eq(normalizePo(' 7.05 / 2570 '), '7.05/2570', 'มีช่องว่าง')
eq(normalizePo('100/2569'), '100/2569', 'รูปแบบปีงบ 69')
eq(normalizePo('-'), null, "'-' = ไม่มี PO")
eq(normalizePo(''), null, 'ว่าง')
eq(normalizePo(null), null, 'null')

section('medicineItems / itemTokens')
eq(medicineItems('Colchicine_Doxazosin_Folic'), ['Colchicine', 'Doxazosin', 'Folic'], 'แยกด้วย _')
eq(medicineItems('furosemide 20 mg-2 mL solution_GG syr, HCTZ'), ['furosemide 20 mg-2 mL solution', 'GG syr', 'HCTZ'], 'แยกด้วยคอมมาด้วย (PO 030.05)')
eq(medicineItems('atorvastatin 40 mg film-coated_08_10_2026'), ['atorvastatin 40 mg film-coated'], 'ตัดวันที่ท้าย')
eq(medicineItems('aluminium hydroxide (Alummilk)08_10_2026'), ['aluminium hydroxide (Alummilk)'], 'วันที่ติดชื่อ')
eq(medicineItems('Paracetamol 500 mg, 1 tabl_PO123.05'), ['Paracetamol 500 mg'], 'ทิ้งเศษท้ายชื่อ + เลข PO')
eq(medicineItems('ORSผู้ใหญ่'), ['ORSผู้ใหญ่'], 'ไทยปนอังกฤษ')
eq(medicineItems(null), [], 'ว่าง')
eq(itemTokens('GG syr'), ['glycerylguaiacolate'], 'ตัวย่อ GG + ตัด syr')
eq(itemTokens('CPMinj'), ['chlorpheniramine'], 'ตัวย่อที่พิมพ์ติดรูปแบบ — ตัด inj ทิ้ง')
eq(itemTokens('Calcium carbonate 1.25 g'), ['calcium', 'carbonate'], 'หลายคำ')
eq(itemTokens('NSS100ml'), ['nss'], 'น้ำเกลือ (ตัวเลขไม่ใช่คำ)')

section('itemArrived')
const names = ['Colchicine 0.6mg', 'Metronidazole 400mg', 'Chlorhexidine Gluconate 0.12%', 'Glycerylguaiacolate ,60ml', 'SodiumChloride 100ml ,Nss100ml']
eq(itemArrived('Colchicine', names), true, 'ตรงชื่อ')
eq(itemArrived('metroni', names), true, 'ชื่อย่อของจัดซื้อ')
eq(itemArrived('Folic', names), false, 'ยังไม่มีบิล')
eq(itemArrived('ORSผู้ใหญ่', names), false, '"ors" ไม่ติด Chlorhexidine (แปลงเป็น oralrehydration)')
eq(itemArrived('Gluconate', names), true, 'คำที่ 2 ได้')
eq(itemArrived('GG syr', names), true, 'ตัวย่อ GG = Glycerylguaiacolate (PO 030.05 เดิมจับไม่ติด)')
eq(itemArrived('NSS100ml', names), true, 'น้ำเกลือ NSS')

section('matchCatalogDrug — ชื่อที่จัดซื้อพิมพ์ → ยาในคลัง')
const catalog = [
  { code: '1000136', name: 'Furosemide 40mg' }, { code: '1000137', name: 'Furosemide 20mg/2ml' }, { code: '1000138', name: 'Furosemide 500mg' },
  { code: '1500010', name: 'Warfarin 2mg' }, { code: '1500011', name: 'Warfarin 3mg' }, { code: '1000135', name: 'Folic acid 5mg' },
  { code: '1000057', name: 'Calcium carbonate 1250mg' }, { code: '1000058', name: 'Calciumgluconate 10%' },
  { code: '2000001', name: 'Amikacin 500mg/2ml' }, { code: '2000002', name: 'Amikacin 100mg/2ml' },
]
eq(matchCatalogDrug('furosemide 20 mg-2 mL solution', catalog), { code: '1000137', name: 'Furosemide 20mg/2ml' }, 'ความแรงตรง → ยาฉีด (PO 030.05)')
eq(matchCatalogDrug('Warfarin 3mg', catalog)?.code, '1500011', 'เลือกความแรงที่ตรง')
eq(matchCatalogDrug('Folic', catalog)?.name, 'Folic acid 5mg', 'มีตัวเดียว')
eq(matchCatalogDrug('Calcium carbonate 1.25 g', catalog)?.code, '1000057', 'คำหลักติด 2 คำชนะ 1 คำ')
eq(matchCatalogDrug('Amikacin', catalog), null, 'เสมอกันหลายตัว → null (จอใช้ชื่อที่จัดซื้อพิมพ์)')
eq(matchCatalogDrug('Doxazosin', catalog), null, 'ไม่มีในคลัง → null')
eq(matchCatalogDrug('Folic', []), null, 'ไม่มี catalog')
// ชื่อจริงจากระบบจัดซื้อ 21/12/2569 ที่เดิมอ่านไม่ออกหรือขึ้นผิดตัว
const real = [
  ['1610008', 'Amoxicillin400mg+Clavulanic 57mg 457mg/5ml ,70ml', 'ขวด'], ['1500013', 'Amoxicillin 875mg + Clavulanate 125mg ,1gm', '100เม็ด'],
  ['1650062', 'Budesonide 64mcg/dose ,NASALSPRAY', 'ขวด'], ['1036001', 'DoxazosinMesilate 4mg', '500เม็ด'],
  ['1460026', 'Mixtard 70/30 10ml', 'vial'], ['1470008', 'IsophaneInsulin(NPH) ,10ml', 'vial'], ['1460192', 'Regular Insulin 100 IU/1ml ,10ml ,RI', 'vial'],
  ['1000004', 'ChlorpheniramineMaleate 2mg/5ml ,60ml ,CPM', 'ขวด'], ['1440501', 'ChlorpheniramineMaleate 4mg ,CPM', '1000เม็ด'], ['1501119', 'ChlorpheniramineMaleate 10mg/ml ,CPM', '50amp'],
  ['1501130', 'D-5-S 1000ml ,5% Dextrose in Normal Saline', 'bott'], ['1501131', 'D-5-S/2 1000ml', 'ขวด'], ['1501138', 'D-5-W 1000ml', 'bott'], ['1660035', 'D-5-W 100ml', 'bott'],
  ['1530004', 'SodiumChloride 1000ml ,Nss1000ml', 'bott'], ['1500009', 'SodiumChlorideIrrigate 1000ml ,NssIrrigate', 'bott'], ['1460044', 'SodiumChloride3% 500ml', 'bott'], ['1630006', 'SodiumChloride 500ml ,Nss500ml', 'bott'],
  ['1460046', 'AcetateRingerSolution ,1000ml ,ARI', 'bott'], ['1460033', 'Warfarinsodium 3mg', '100เม็ด'], ['1460102', 'Ceftazidime 1gm', 'vial'], ['1000060', 'CeftriaxoneSodium 1gm', 'vial'],
].map(([code, name, unit]) => ({ code, name, unit }));
for (const [typed, code] of [
  ['Amoxicillin 875 mg+Clavulani', '1500013'], ['Oxymethazoline nasal', undefined], ['Doxazocin', '1036001'], ['RI30/NPH70', '1460026'], ['NPH', '1470008'],
  ['CPMinj', '1501119'], ['CPMsyr', '1000004'], ['D5S1000ml', '1501130'], ['D5S/2', '1501131'], ['D5W100', '1660035'], ['D5W', undefined],
  ['NSS1000ml', '1530004'], ['NSS irrigate1000ml', '1500009'], ['3%NaCl 500 ml', '1460044'], ['Sodium chloride 1L', '1530004'], ['ARI', '1460046'], ['CEFTAZIDIME', '1460102'],
]) eq(matchCatalogDrug(typed, real)?.code, code, `อ่านชื่อจัดซื้อ "${typed}"`);
eq(medicineItems('Fluticasone salmeterol_250/25_125/25'), ['Fluticasone salmeterol 250/25', 'Fluticasone salmeterol 125/25'], 'ขนาดลอยๆ เติมชื่อยาตัวก่อนหน้า');
eq(medicineItems('เวชภัณฑ์ซองซิป 9x13_15x23'), ['เวชภัณฑ์ซองซิป 9x13', 'เวชภัณฑ์ซองซิป 15x23'], 'ขนาดที่ 2 ของซองซิป');

section('poState')
const ord = (total, status = 'รอยามาส่ง') => ({ total_amount_vat: total, current_status: status })
eq(poState({ order: ord(13400), receivedValue: 0, rowCount: 0 }), PO_STATE.NONE, 'ยังไม่มีบิล')
eq(poState({ order: ord(13400), receivedValue: 5000, rowCount: 1 }), PO_STATE.PARTIAL, 'มาบางส่วน')
eq(poState({ order: ord(13400), receivedValue: 13400.6, rowCount: 3 }), PO_STATE.COMPLETE, 'ต่าง ≤ 1 บาท = ครบ')
eq(poState({ order: ord(13400), receivedValue: 14000, rowCount: 3 }), PO_STATE.OVER, 'บิลเกิน PO')
eq(poState({ order: ord(13400, 'ยกเลิก'), receivedValue: 0, rowCount: 0 }), PO_STATE.CANCELLED, 'ยกเลิก')
eq(poState({ order: null, receivedValue: 500, rowCount: 1 }), PO_STATE.UNTRACKED, 'ไม่อยู่ในระบบจัดซื้อ')
eq(poState({ order: ord(null), receivedValue: 500, rowCount: 1 }), PO_STATE.PARTIAL, 'ไม่มียอด PO = ยังต้องดู')

section('buildPoCards')
const orders = [
  { po_number: 'PO 207.05/2570', company_name: 'บริษัท ก', medicine_text: 'Colchicine_Doxazosin_Folic', total_amount_vat: 13400, current_status: 'รอยามาส่ง', po_issued_date: '2026-11-20' },
  { po_number: 'PO 086.05/2570', company_name: 'บริษัท ข', medicine_text: 'Losartan', total_amount_vat: 2500, current_status: 'ส่งบัญชีแล้ว', po_issued_date: '2026-11-10' },
  { po_number: 'PO 210.05/2570', company_name: 'บริษัท ค', medicine_text: 'Para', total_amount_vat: 900, current_status: 'รอยามาส่ง', po_issued_date: '2026-11-29' },
]
const rows = [
  { id: 1, po_number: '207.05/2570', bill_number: 'B1', supplier_current: 'บริษัท ก', receive_date: '2026-11-25', drug_code: '1', drug_name: 'Colchicine 0.6mg', total_price_vat: '3,000.00', receive_status: 'รอตรวจรับ' },
  { id: 2, po_number: '207.05/2570', bill_number: 'B1', supplier_current: 'บริษัท ก', receive_date: '2026-11-25', drug_code: '2', drug_name: 'Doxazosin 2mg', total_price_vat: 2400, receive_status: 'รอตรวจรับ' },
  { id: 3, po_number: '86.05/2570', bill_number: 'IV6911583', supplier_current: 'บริษัท ข', receive_date: '2026-11-19', drug_code: '3', drug_name: 'Losartan 50mg', total_price_vat: 2500, receive_status: 'ตรวจรับแล้ว' },
  { id: 4, po_number: '100/2569', bill_number: 'OLD1', supplier_current: 'บริษัท ง', receive_date: '2026-03-01', drug_code: '4', drug_name: 'Amoxicillin', total_price_vat: 800, receive_status: 'ตรวจรับแล้ว' },
  { id: 5, po_number: '-', bill_number: 'X', supplier_current: 'บริษัท จ', receive_date: '2026-11-01', drug_code: '5', drug_name: 'ไม่มี PO', total_price_vat: 10, receive_status: '' },
]
const cards = buildPoCards({ orders, receiveRows: rows, catalog, today: '2026-12-01' })
const byKey = Object.fromEntries(cards.map(c => [c.key, c]))
eq(cards.map(c => c.key), ['210.05/2570', '207.05/2570', '86.05/2570', '100/2569'], 'เรียงวันออก PO ใหม่→เก่า · แถว - ไม่เป็นการ์ด')
const c207 = byKey['207.05/2570']
eq([c207.state, c207.receivedValue, c207.missingValue, c207.ageDays], [PO_STATE.PARTIAL, 5400, 8000, 11], 'PO มาบางส่วน: มาแล้ว · ขาด · อายุ PO')
eq(c207.ordered, ['Colchicine', 'Doxazosin', 'Folic'], 'ชื่อยาที่จัดซื้อพิมพ์')
eq(c207.items, { arrived: 2, notYet: [{ text: 'Folic', code: '1000135', name: 'Folic acid 5mg' }], unknown: false }, 'มาแล้ว 2 รหัส · ยังไม่มาขึ้นชื่อยาในคลัง')
eq(c207.agg.map(a => [a.code, a.qty, a.value, a.lots, a.bills]), [['1', 0, 3000, 1, 1], ['2', 0, 2400, 1, 1]], 'ยาที่มาแล้วรวมต่อรหัส เรียงมูลค่า')
eq(byKey['210.05/2570'].items, { arrived: 0, notYet: [{ text: 'Para', code: null, name: 'Para' }], unknown: false }, 'จับคู่คลังไม่ได้ → ใช้ชื่อที่จัดซื้อพิมพ์')
eq(byKey['86.05/2570'].items, { arrived: 1, notYet: [], unknown: false }, 'ครบตามยอด → ไม่มียังไม่มา')
const partialGlued = buildPoCards({
  orders: [{ po_number: 'PO 033.05/2570', company_name: 'GPO', medicine_text: 'sertraline 50 mgTriferdineยาอมมะแว้ง', total_amount_vat: 18650, current_status: 'รอยามาส่ง', po_issued_date: '2026-11-17' }],
  receiveRows: [
    { id: 9, po_number: '33.05/2570', bill_number: 'B9', receive_date: '2026-11-12', drug_code: '1053001', drug_name: 'Triferdine', lot: 'A1', qty_received: 100, drug_unit: '30เม็ด', total_price_vat: 4066 },
    { id: 10, po_number: '33.05/2570', bill_number: 'B9', receive_date: '2026-11-12', drug_code: '1053001', drug_name: 'Triferdine', lot: 'A2', qty_received: 100, drug_unit: '30เม็ด', total_price_vat: 4066 },
    { id: 11, po_number: '33.05/2570', bill_number: 'B9', receive_date: '2026-11-12', drug_code: '1460291', drug_name: 'ยาอมมะแว้ง', lot: 'T1', qty_received: 10, drug_unit: '400เม็ด', total_price_vat: 888 },
  ], today: '2026-12-01' })[0]
eq(partialGlued.items, { arrived: 2, notYet: [], unknown: true }, 'ชื่อพิมพ์ติดกัน + ยอดเงินยังขาด → ระบุชื่อไม่ได้ (PO 033.05)')
eq(partialGlued.agg.map(a => [a.code, a.qty, a.unit, a.value, a.lots]), [['1053001', 200, '30เม็ด', 8132, 2], ['1460291', 10, '400เม็ด', 888, 1]], '2 lot รหัสเดียวรวมกัน')
eq([c207.bills.length, c207.pendingBills, c207.bills[0].value], [1, 1, 5400], 'บิลเดียว 2 รายการ · รอตรวจรับ')

section('translated — ข้อความจัดซื้อคู่กับยาในคลัง')
const tr = (c) => c.translated.map(t => [t.text, t.drugs.map(d => d.code), t.options.map(d => d.code), t.notYet])
eq(tr(c207), [['Colchicine', ['1'], [], false], ['Doxazosin', ['2'], [], false], ['Folic', ['1000135'], [], true]], 'มาบางส่วน: ใช้ยาในบิล + ที่ยังไม่มาเทียบทั้งคลัง')
eq(tr(partialGlued), [['sertraline 50 mgTriferdineยาอมมะแว้ง', ['1053001', '1460291'], [], false]], 'พิมพ์ติดกัน → ได้ทุกตัวที่อยู่ในบิล')
const trOf = (medicine_text, drugs, total = 100, cat = real) => tr(buildPoCards({
  orders: [{ po_number: 'PO 1.05/2570', medicine_text, total_amount_vat: total, current_status: 'x' }],
  receiveRows: drugs.map(([drug_code, drug_name, drug_unit], i) => ({ id: i, po_number: '1.05/2570', drug_code, drug_name, drug_unit, total_price_vat: 100 / drugs.length })), catalog: cat, today: '2026-12-21' })[0])
eq(trOf('Amlodipine 10 mg tablet Cetirizine', [['A', 'Amlodipine besilate 10mg', 'เม็ด'], ['C', 'CetirizineHydrochloride 10mg', 'เม็ด']]), [['Amlodipine 10 mg tablet Cetirizine', ['A', 'C'], [], false]], 'คะแนนเสมอแต่เป็นคนละคำ = ยา 2 ตัว')
eq(trOf('Folic_ชื่อที่ไม่รู้จัก', [['F', 'Folic acid 5mg', 'เม็ด'], ['Z', 'Zinc 10mg', 'เม็ด']])[1], ['ชื่อที่ไม่รู้จัก', ['Z'], [], false], 'ครบตามยอด เหลือคู่เดียว = ตัวนั้น')
eq(trOf('CPM', [], 500)[0], ['CPM', [], ['1000004', '1440501', '1501119'], true], 'ไม่บอกรูปแบบ → อาจเป็น 3 ตัว ไม่เดา')
eq(trOf('พญายอครีม 10 g', [], 500, [{ code: 'P', name: 'พญายอครีม 5g', unit: 'หลอด' }])[0], ['พญายอครีม 10 g', [], ['P'], true], 'ขนาดไม่ตรง = แค่อาจเป็น')
eq(matchCatalogDrug('Colchicine 600 mcg', [{ code: 'K', name: 'Colchicine 0.6mg' }])?.code, 'K', '600 mcg = 0.6mg ไม่นับว่าความแรงขัดกัน')

section('สถานะตรวจรับ ราย lot / ยา / บิล')
eq([inspectState('รอตรวจรับ|คงไว้'), inspectState('ตรวจรับแล้ว'), inspectState(' ตรวจรับแล้ว | คงไว้'), inspectState(''), inspectState(null)], ['pending', 'done', 'done', null, null], 'แยกสถานะจากช่องแรกของ receive_status')
const mixed = buildPoCards({
  orders: [{ po_number: 'PO 030.05/2570', company_name: 'GPO', medicine_text: 'GG syr · HCTZ', total_amount_vat: 5673, current_status: 'รอตรวจรับ', po_issued_date: '2026-12-08' }],
  receiveRows: [
    { id: 21, po_number: '30.05/2570', bill_number: 'B21', receive_date: '2026-10-19', drug_code: '1540005', drug_name: 'HCTZ 25mg', lot: 'T1', qty_received: 1, drug_unit: '500เม็ด', total_price_vat: 150, receive_status: 'ตรวจรับแล้ว' },
    { id: 22, po_number: '30.05/2570', bill_number: 'B22', receive_date: '2026-10-20', drug_code: '1540005', drug_name: 'HCTZ 25mg', lot: 'T2', qty_received: 9, drug_unit: '500เม็ด', total_price_vat: 1350, receive_status: 'รอตรวจรับ' },
    { id: 23, po_number: '30.05/2570', bill_number: 'B22', receive_date: '2026-10-20', drug_code: '1500052', drug_name: 'GG syr', lot: 'M1', qty_received: 300, drug_unit: 'ขวด', total_price_vat: 4173, receive_status: 'รอตรวจรับ' },
  ], today: '2026-12-15' })[0]
eq(mixed.agg.map(a => [a.code, a.pendingLots, a.doneLots]), [['1500052', 1, 0], ['1540005', 1, 1]], 'ยา: นับ lot รอตรวจรับ/ตรวจรับแล้ว แยกต่อรหัส')
eq(mixed.bills.map(b => [b.bill, b.pending, b.inspected]), [['B21', false, true], ['B22', true, false]], 'บิล: ตรวจรับแล้ว vs รอตรวจรับ')
eq(mixed.pendingBills, 1, 'นับบิลรอตรวจรับ')
eq([byKey['86.05/2570'].state, byKey['86.05/2570'].ageDays, byKey['86.05/2570'].po], [PO_STATE.COMPLETE, null, '086.05/2570'], 'ครบแล้วไม่นับอายุ · โชว์เลขแบบระบบจัดซื้อ')
eq([byKey['210.05/2570'].state, byKey['210.05/2570'].receivedValue], [PO_STATE.NONE, 0], 'ยังไม่มาส่ง')
eq([byKey['100/2569'].state, byKey['100/2569'].company], [PO_STATE.UNTRACKED, 'บริษัท ง'], 'PO ปีงบ 69 มีแต่ในชีทรับยา')
eq(summarizePoCards(cards), { total: 4, none: 1, partial: 1, complete: 1, over: 0, cancelled: 0, untracked: 1 }, 'สรุปนับ')

section('filterPoCards')
eq([exactPoQuery('33.05/2570'), exactPoQuery('PO 033.05/2570'), exactPoQuery(' 100/2569 '), exactPoQuery('33.05'), exactPoQuery('Sertraline'), exactPoQuery(null)], ['33.05/2570', '33.05/2570', '100/2569', null, null, null], 'exactPoQuery: เลขเต็มมีปีเท่านั้น')
const keys = (q) => filterPoCards(cards, q).map(x => [x.card.key, x.via])
eq(keys('086.05'), [['86.05/2570', 'po']], 'ค้นเลขแบบมี 0 นำหน้า')
eq(keys('86.05/2570'), [['86.05/2570', 'po']], 'ค้นเลขแบบชีท')
eq(keys('IV6911583'), [['86.05/2570', 'meta']], 'ค้นเลขบิล')
eq(keys('doxazosin'), [['207.05/2570', 'drug']], 'ยานี้อยู่ PO ไหน (มีบิลแล้ว)')
eq(keys('folic'), [['207.05/2570', 'drug-text']], 'ยังไม่มีบิล → เจอจากชื่อที่จัดซื้อพิมพ์')
eq(keys('folic acid'), [['207.05/2570', 'drug-text']], 'ค้นด้วยชื่อยาในคลังของยาที่ยังไม่มา')
eq(keys('fo'), [], 'ข้อความสั้นไม่ค้นชื่อจัดซื้อ')
eq(filterPoCards(cards, '').length, 4, 'ไม่ค้น = ทั้งหมด')
const bare = (key, po) => ({ key, po, company: '', bills: [], rows: [], medicineText: '', items: { notYet: [] } })
const near = [bare('30.05/2570', '030.05/2570'), bare('130.05/2570', '130.05/2570'), bare('230.05/2570', '230.05/2570')]
eq(filterPoCards(near, '30.05/2570').map(x => x.card.key), ['30.05/2570'], 'เลข PO เต็มเทียบตรงตัว ไม่ติด 130.05/230.05')
eq(filterPoCards(near, 'PO 030.05/2570').map(x => x.card.key), ['30.05/2570'], 'พิมพ์ PO + 0 นำหน้า ก็ตรงตัว')
eq(filterPoCards(near, '30.05').map(x => x.card.key), ['30.05/2570', '130.05/2570', '230.05/2570'], 'พิมพ์ไม่ครบ (ไม่มีปี) ยังค้นแบบมีคำนี้')

section('trackerRowToOrder')
const t = trackerRowToOrder({ PO_Number: 'PO 207.05/2570', Company_Name: ' บริษัท ก ', Medicine_Name: 'Colchicine_Doxazosin_Folic', Item_Category: 'ยา',
  Total_Amount_VAT: 13400, Current_Status: 'รอยามาส่ง', PO_Request_Date: '2026-11-29', PO_Issued_Date: '2026-11-30', Delivery_Date: '', Bill_Number: '' })
eq([t.po_key, t.company_name, t.total_amount_vat, t.po_issued_date, t.delivery_date, t.tracker_bill], ['207.05/2570', 'บริษัท ก', 13400, '2026-11-30', null, null], 'แปลงแถวระบบจัดซื้อ')
eq(trackerRowToOrder({ PO_Number: '' }), null, 'ไม่มีเลข PO = ข้าม')
eq(trackerRowToOrder({ PO_Number: 'รอออกเลข' }), null, 'เลข PO อ่านไม่ได้ = ข้าม')

console.log(`\n${fail ? '✗' : '✓'} ${fail ? `ล้ม ${fail} / ` : 'ผ่านทั้งหมด '}${pass + fail} assertions`)
if (fail) process.exit(1)
