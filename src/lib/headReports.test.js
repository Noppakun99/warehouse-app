// golden test: src/lib/headReports.js — npm run test:headreports (ข้อมูลสมมติทั้งหมด · repo public)
import {
  ledgerSummary, ledgerLineText, expirySummary, expiryLineText, fiscalYearBE, fiscalRange, rangePresets,
  isRealDispense, isCommunityDept, filterDispense, summarizeDispense, dispenseScopeText, dispenseLineText,
  dispenseExcelSheets, dispensePrice, dispenseUnit, purchaseWaiting, purchaseLineText, purchaseExcelSheets,
  isoToBE, DEPT_MODES, receiveGroupOf, receivePeriod, summarizeReceive, receiveLineText, receiveExcelSheets,
  summarizeStockMonths, stockMonthsLineText, stockMonthsExcelSheets, stockMonthsSummaryLines,
} from './headReports.js';
import { buildLedgerReport } from './ledgerReport.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ได้ ${JSON.stringify(got)}\n    ควร ${JSON.stringify(want)}`}`);
};

// ── การ์ด 1 ──
const ledgerRows = [
  { drug_code: '1000001', drug_name: 'ยาทดสอบ ก', drug_type: 'Tablet', item_type: 'ยกยอด', unit: '500เม็ด', price_per_unit: 100, carry_in_value: 1000, in_value: 0, out_value: 300, closing_value: 700 },
  { drug_code: '1000002', drug_name: 'ยาทดสอบ ข', drug_type: 'Capsule', item_type: 'ซื้อยา', unit: 'ขวด', price_per_unit: 20.5, carry_in_value: 0, in_value: 41, out_value: 0, closing_value: 41 },
  { drug_code: '2000001', drug_name: 'ถุงทดสอบ', drug_type: 'เวชภัณฑ์มิใช่ยา', item_type: 'ยกยอด', unit: 'ใบ', price_per_unit: 1.25, carry_in_value: 10, in_value: 0, out_value: 0, closing_value: 10 },
  { drug_code: '3000001', drug_name: 'ยาบริจาคทดสอบ', drug_type: 'Tablet', item_type: 'บริจาค', unit: 'เม็ด', price_per_unit: 1, carry_in_value: 99, in_value: 0, out_value: 0, closing_value: 99 },
];
const ls = ledgerSummary('2026-11', buildLedgerReport(ledgerRows), 'closed');
eq('ledger: มูลค่ายา/มิใช่ยา/รวม (ตัดยาบริจาคตามแบบรายงาน)', [ls.drugValue, ls.nonValue, ls.totalValue, ls.drugCodes, ls.nonCodes], [741, 10, 751, 2, 1]);
eq('ledger: เดือน พ.ศ.', [ls.monthFull, ls.yearBE], ['พฤศจิกายน', 2569]);
eq('ledger: ข้อความไลน์', ledgerLineText(ls).split('\n'), [
  'ส่งแบบรายงานผลการตรวจสอบพัสดุ (ยอดคงคลัง) เดือน พฤศจิกายน 2569',
  'มูลค่าคงเหลือ ยา 741.00 บาท (2 รายการ)',
  'มูลค่าคงเหลือ เวชภัณฑ์มิใช่ยา 10.00 บาท (1 รายการ)',
  'รวม 751.00 บาท',
]);
eq('ledger: งวดยังไม่ปิด ติดป้าย', ledgerLineText({ ...ls, status: 'open' }).split('\n')[0].endsWith('(งวดยังไม่ปิด)'), true);

// ── การ์ด 2 ──
const d = (y, m, dd) => new Date(y, m - 1, dd);
const expiring = [
  { code: 'A1', name: 'ยา ก', lot: 'L1', expDate: d(2027, 1, 31), daysLeft: 39, qty: 5, unit: '50amp' },
  { code: 'A1', name: 'ยา ก', lot: 'L2', expDate: d(2027, 3, 23), daysLeft: 90, qty: 2, unit: '50amp' },
  { code: 'B1', name: 'ยา ข', lot: '-', expDate: d(2027, 3, 24), daysLeft: 91, qty: 1200, unit: 'เม็ด' },
  { code: 'C1', name: 'ยา ค', lot: 'X9', expDate: d(2026, 12, 20), daysLeft: -3, qty: 1, unit: 'ขวด' },
  { code: 'D1', name: 'ยา ง', lot: 'Z', expDate: d(2026, 12, 23), daysLeft: 0, qty: 3, unit: 'ขวด' },
];
const e90 = expirySummary(expiring, 90);
eq('expiry 90: ขอบ 0 และ 90 วันนับ · 91 ไม่นับ · หมดอายุแยก', [e90.withinLots, e90.withinCodes, e90.expiredLots, e90.within.map(r => r.lot)], [3, 2, 1, ['Z', 'L1', 'L2']]);
eq('expiry 180: นับเพิ่ม lot 91 วัน', expirySummary(expiring, 180).withinLots, 4);
eq('expiry: ข้อความไลน์', expiryLineText(e90, d(2026, 12, 23)).split('\n'), [
  'ยาใกล้หมดอายุภายใน 90 วัน (ข้อมูล 23/12/2569)',
  'ยังไม่หมดอายุ 3 lot (2 รายการ) · หมดอายุแล้วยังอยู่ในคลัง 1 lot',
  '',
  '1) ยา ง lot Z exp 23/12/2569 (หมดอายุวันนี้) จำนวน 3 ขวด',
  '2) ยา ก lot L1 exp 31/01/2570 (อีก 39 วัน) จำนวน 5 กล่อง (50 amp)',
  '3) ยา ก lot L2 exp 23/03/2570 (อีก 90 วัน) จำนวน 2 กล่อง (50 amp)',
  '',
  'หมดอายุแล้ว (รอเปลี่ยนคืน/ทำลาย)',
  '1) ยา ค lot X9 exp 20/12/2569 (หมดอายุแล้ว 3 วัน) จำนวน 1 ขวด',
]);

// ── การ์ด 3: ช่วงวันที่ ──
eq('ปีงบ: ธ.ค.2569 = ปีงบ 2570 · ก.ย. = ปีเดิม', [fiscalYearBE(d(2026, 12, 23)), fiscalYearBE(d(2026, 9, 30)), fiscalYearBE(d(2026, 10, 1))], [2570, 2569, 2570]);
eq('ปีงบ 2569 = 1 ต.ค.2568 – 30 ก.ย.2569', fiscalRange(2569), { from: '2025-10-01', to: '2026-09-30' });
eq('preset เดือนก่อน (ม.ค. → ธ.ค. ปีก่อน)', rangePresets(d(2027, 1, 5))[2], { key: 'prevMonth', label: 'ธ.ค.69', from: '2026-12-01', to: '2026-12-31' });
eq('preset ปีงบนี้/ก่อน', rangePresets(d(2026, 12, 23)).slice(0, 2).map(p => p.label), ['ปีงบ 2570', 'ปีงบ 2569']);

// ── การ์ด 3: แถวที่นับ ──
eq('กฎแถว: คืนยา/บันทึกเท่านั้น/เบิกเพิ่มจากความผิดพลาด/qty 0 ไม่นับ', [
  isRealDispense({ department: 'OPD', qty_out: 1 }),
  isRealDispense({ department: 'คืนยา', qty_out: 1 }),
  isRealDispense({ department: 'เบิกเพิ่มจากความผิดพลาด', qty_out: 1 }),
  isRealDispense({ department: 'ER', item_type: 'บันทึกเท่านั้น', qty_out: 1 }),
  isRealDispense({ department: 'OPD', qty_out: 0 }),
], [true, false, false, false, false]);
eq('กลุ่ม รพ.สต./ศูนย์ (DEPT_GROUP 5/6) · ช่องว่างเกินยังจับได้', [
  isCommunityDept('รพสต.คูคต'), isCommunityDept('รพสต.วัดประยูร'), isCommunityDept('ศูนย์บริการสาธารณสุข  1 (ชุมชนสินสมุทร)'),
  isCommunityDept('เทศบาลนครรังสิต'), isCommunityDept('OPD'), isCommunityDept('รพ.ปทุมธานี'),
], [true, true, true, true, false, false]);
eq('drug_unit ตัวเลข = ราคาเก่า ไม่ใช่หน่วย', [dispenseUnit({ drug_unit: '12.5' }), dispensePrice({ drug_unit: '12.5' }), dispensePrice({ price_per_unit: 0, drug_unit: '5' }), dispensePrice({ drug_unit: 'ขวด' })], ['', 12.5, 0, null]);

const disp = [
  { dispense_date: '2026-10-05', department: 'รพสต.คูคต', drug_code: 'A1', drug_name: 'ยา ก', drug_type: 'Tablet', drug_unit: '500เม็ด', price_per_unit: 100, qty_out: 2, lot: 'L1', exp: '01/01/2028' },
  { dispense_date: '2026-11-01', department: 'รพสต.คูคต', drug_code: 'A1', drug_name: 'ยา ก', drug_type: 'Tablet', drug_unit: '1000เม็ด', price_per_unit: 190, qty_out: 1, lot: 'L2', exp: '01/01/2028' },
  { dispense_date: '2026-10-20', department: 'เทศบาลนครรังสิต', drug_code: 'A1', drug_name: 'ยา ก', drug_type: 'Tablet', drug_unit: '500เม็ด', price_per_unit: 100, qty_out: 1, lot: 'L1', exp: '01/01/2028' },
  { dispense_date: '2026-10-20', department: 'เทศบาลนครรังสิต', drug_code: 'B1', drug_name: 'ยา ข', drug_type: 'Syrup', drug_unit: 'ขวด', price_per_unit: null, qty_out: 10, lot: 'S1', exp: '' },
  { dispense_date: '2026-10-21', department: 'OPD', drug_code: 'B1', drug_name: 'ยา ข', drug_type: 'Syrup', drug_unit: 'ขวด', price_per_unit: 8, qty_out: 50 },
  { dispense_date: '2026-10-22', department: 'คืนยา', drug_code: 'B1', drug_name: 'ยา ข', drug_type: 'Syrup', drug_unit: 'ขวด', price_per_unit: 8, qty_out: 5 },
];
const comm = filterDispense(disp, { deptMode: DEPT_MODES.COMMUNITY });
eq('filter community: 4 แถว (ตัด OPD + คืนยา)', comm.length, 4);
eq('filter custom + ยา', filterDispense(disp, { deptMode: DEPT_MODES.CUSTOM, depts: ['OPD', 'รพสต.คูคต'], drugCodes: ['B1'] }).map(r => r.department), ['OPD']);
eq('filter all: ตัดแค่คืนยา', filterDispense(disp).length, 5);
eq('filter คำค้นยา ชื่อ/รหัส ไม่สนตัวพิมพ์', [filterDispense(disp, { drugQuery: 'b1' }).length, filterDispense(disp, { drugQuery: ' ยา ก ' }).length], [2, 3]);

const sum = summarizeDispense(comm);
eq('summary totals', sum.totals, { value: 490, rows: 4, codes: 2, lines: 3, depts: 2, noPriceRows: 1, from: '2026-10-05', to: '2026-11-01' });
eq('summary: รหัสเดียวคนละหน่วย = คนละบรรทัด · เรียงมูลค่า', sum.drugs.map(g => [g.code, g.unit, g.qty, g.value, g.deptCount, g.noPriceRows]), [
  ['A1', '500เม็ด', 3, 300, 2, 0], ['A1', '1000เม็ด', 1, 190, 1, 0], ['B1', 'ขวด', 10, 0, 1, 1],
]);
eq('summary: แยกหน่วยงาน', sum.depts.map(x => [x.dept, x.value, x.items.length]), [['รพสต.คูคต', 390, 2], ['เทศบาลนครรังสิต', 100, 2]]);

const scope = dispenseScopeText({ deptMode: DEPT_MODES.COMMUNITY, rangeLabel: 'ปีงบ 2570', from: '2026-10-01', to: '2027-09-30' });
eq('scope text', scope, 'รพ.สต./ศูนย์บริการสาธารณสุข/เทศบาล ปีงบ 2570 (01/10/2569 – 30/09/2570)');
eq('scope custom ≤3 ชื่อ / >3 นับ', [
  dispenseScopeText({ deptMode: DEPT_MODES.CUSTOM, depts: ['OPD', 'ER'], from: '2026-10-01', to: '2026-10-31' }),
  dispenseScopeText({ deptMode: DEPT_MODES.CUSTOM, depts: ['a', 'b', 'c', 'd'], from: '2026-10-01', to: '2026-10-31' }),
], ['OPD, ER (01/10/2569 – 31/10/2569)', '4 หน่วยงาน (01/10/2569 – 31/10/2569)']);
eq('dispense line text', dispenseLineText(sum, scope, { top: 2 }).split('\n'), [
  `สรุปการเบิก ${scope}`,
  'มูลค่ารวม 490.00 บาท · 2 รายการ · 2 หน่วยงาน · ไม่มีราคา 1 แถว (ไม่รวมในมูลค่า)',
  'ข้อมูลเบิกถึง 01/11/2569',
  '',
  'มูลค่าสูงสุด 2 อันดับ',
  '1) ยา ก จำนวน 3 กล่อง (500 เม็ด) มูลค่า 300.00 บาท',
  '2) ยา ก จำนวน 1 กล่อง (1,000 เม็ด) มูลค่า 190.00 บาท',
  '',
  'แยกหน่วยงาน',
  '- รพสต.คูคต 390.00 บาท (2 รายการ)',
  '- เทศบาลนครรังสิต 100.00 บาท (2 รายการ)',
]);
const sheets = dispenseExcelSheets(sum, scope, comm);
eq('excel: 3 ชีท', sheets.map(s => s.name), ['สรุปรายยา', 'แยกหน่วยงาน', 'รายการเบิก']);
eq('excel สรุป: ยอดบน = totals (Rule #6)', [sheets[0].rows[2], sheets[0].rows[6]], [['มูลค่ารวม (บาท)', 490], ['แถวไม่มีราคา (ไม่รวมในมูลค่า)', 1]]);
eq('excel สรุป: ตารางรายยาท้าย = จำนวนบรรทัด', sheets[0].rows.length - sheets[0].rows.findIndex(r => r[0] === 'ลำดับ') - 1, sum.drugs.length);
eq('excel แยกหน่วยงาน: แถวรวมหน่วยงาน', sheets[1].rows.filter(r => String(r[0]).startsWith('รวม ')).map(r => r[5]), [390, 100]);
eq('excel รายการเบิก: เรียงวันที่ + ไม่มีราคาเว้นว่าง', sheets[2].rows.slice(1).map(r => [r[0], r[9]]), [['05/10/2569', 200], ['20/10/2569', 100], ['20/10/2569', ''], ['01/11/2569', 190]]);
eq('excel รายการเบิก: ผลรวมมูลค่า = totals', sheets[2].rows.slice(1).reduce((s, r) => s + (Number(r[9]) || 0), 0), sum.totals.value);

// ── การ์ด 4 ──
const req = [
  { code: 'A1', name: 'ยา ก', unit: 'กล่อง', notified_on: '2026-11-01', status: 'รอ', reason: 'คงเหลือน้อย' },
  { code: 'A1', name: 'ยา ก', unit: 'กล่อง', notified_on: '2026-12-01', status: 'รอ' },
  { code: 'B1', name: 'ยา ข', unit: 'ขวด', notified_on: '2026-12-10', status: 'รอ' },
  { code: 'C1', name: 'ยา ค', unit: 'ขวด', notified_on: '2026-12-01', status: 'รอ' },
  { code: 'D1', name: 'ยา ง', unit: 'ขวด', notified_on: '2026-12-01', status: 'ยกเลิก' },
];
const pw = purchaseWaiting({ requests: req, purchaseDates: { C1: ['2026-12-05'] } }, '2026-12-23');
eq('purchase: รอของ 1 แถวต่อรหัส (ใบเก่าสุด) · ของมาแล้ว/ยกเลิกไม่นับ', pw.waiting.map(r => [r.code, r.waitDays, r.count]), [['A1', 52, 2], ['B1', 13, 1]]);
eq('purchase: รอเกิน 30 วัน', pw.longWait, 1);
eq('purchase line text', purchaseLineText(pw, '2026-12-23').split('\n'), [
  'ยาที่แจ้งซื้อแล้ว ยังไม่มาส่ง 2 รายการ (ข้อมูล 23/12/2569)',
  'รอเกิน 30 วัน 1 รายการ',
  '',
  '1) ยา ก — แจ้ง 01/11/2569 รอ 52 วัน · คงเหลือน้อย',
  '2) ยา ข — แจ้ง 10/12/2569 รอ 13 วัน',
]);
eq('purchase excel: ตารางท้าย = waiting', purchaseExcelSheets(pw, '2026-12-23')[0].rows.slice(6).map(r => r[1]), ['A1', 'B1']);
eq('isoToBE ว่าง', [isoToBE(''), isoToBE('2026-01-02')], ['-', '02/01/2569']);

// ── การ์ด 5 สรุปการรับยา ──
eq('receive group: 3 ประเภทหลัก + อื่นๆ', ['การซื้อ', 'การสนับสนุน', 'การบริจาค', 'การยืม', 'การคืน', 'แลกเปลี่ยนยาหมดอายุ', '', null].map(receiveGroupOf),
  ['buy', 'support', 'donate', 'other', 'other', 'other', 'other', 'other']);
eq('period ปีงบ', receivePeriod({ kind: 'fy', fy: 2570 }), { from: '2026-10-01', to: '2027-09-30', label: 'ปีงบ 2570' });
eq('period ปี พ.ศ.', receivePeriod({ kind: 'year', yearBE: 2569 }), { from: '2026-01-01', to: '2026-12-31', label: 'ปี 2569' });
eq('period เดือน ก.พ. ปีอธิกสุรทิน', receivePeriod({ kind: 'month', yearBE: 2571, month: 2 }), { from: '2028-02-01', to: '2028-02-29', label: 'กุมภาพันธ์ 2571' });
eq('period เดือน ธ.ค.', receivePeriod({ kind: 'month', yearBE: 2569, month: 12 }).to, '2026-12-31');

const rv = [
  { id: 1, receive_date: '2026-10-05', purchase_type: 'การซื้อ', bill_number: 'B1', supplier_current: 'บริษัท ก', drug_code: 'A1', drug_name: 'ยา ก', drug_unit: '100เม็ด', qty_received: 2, price_per_unit: 150, total_price_vat: 300 },
  { id: 2, receive_date: '2026-10-05', purchase_type: 'การซื้อ', bill_number: 'B1', supplier_current: 'บริษัท ก', drug_code: 'A2', drug_name: 'ยา ข', drug_unit: 'ขวด', qty_received: 10, price_per_unit: 20, total_price_vat: 200 },
  // เลขบิลซ้ำแต่คนละบริษัท = คนละบิล (Rule #19)
  { id: 3, receive_date: '2026-11-02', purchase_type: 'การซื้อ', bill_number: 'B1', supplier_current: 'บริษัท ข', drug_code: 'A1', drug_name: 'ยา ก', drug_unit: '100เม็ด', qty_received: 1, price_per_unit: 150, total_price_vat: 150 },
  { id: 4, receive_date: '2026-11-10', purchase_type: 'การสนับสนุน', bill_number: 'S1', supplier_current: 'หน่วยงาน ค', drug_code: 'A3', drug_name: 'ยา ค', drug_unit: 'กล่อง', qty_received: 5, price_per_unit: 40, total_price_vat: 200 },
  // บริจาค total_price_vat = 0 แต่มีราคา → มูลค่ายังนับ
  { id: 5, receive_date: '2026-11-11', purchase_type: 'การบริจาค', bill_number: 'D1', supplier_current: 'บริษัท ง', drug_code: 'A4', drug_name: 'ยา ง', drug_unit: 'vial', qty_received: 3, price_per_unit: 30, total_price_vat: 0 },
  { id: 6, receive_date: '2026-11-12', purchase_type: 'การยืม', bill_number: 'L1', supplier_current: 'รพ.จ', drug_code: 'A2', drug_name: 'ยา ข', drug_unit: 'ขวด', qty_received: 4, price_per_unit: 0, total_price_vat: 0 },
  // ร่างสแกนบิล AI ไม่นับ
  { id: 7, receive_date: '2026-11-12', purchase_type: 'การซื้อ', receive_status: 'สแกนบิล AI', bill_number: 'X', supplier_current: 'บริษัท ก', drug_code: 'A1', drug_name: 'ยา ก', drug_unit: '100เม็ด', qty_received: 99, price_per_unit: 150 },
];
const rp = receivePeriod({ kind: 'fy', fy: 2570 });
const rs = summarizeReceive(rv, { ...rp, today: '2026-12-23' });
eq('receive groups มูลค่า/รายการ/บิล', rs.groups.map(g => [g.key, g.value, g.codes, g.bills, g.rows]),
  [['buy', 650, 2, 2, 3], ['support', 200, 1, 1, 1], ['donate', 90, 1, 1, 1], ['other', 0, 1, 1, 1]]);
eq('receive totals (ไม่นับร่าง AI)', rs.totals, { value: 940, rows: 6, codes: 4, bills: 5, noPriceRows: 1, from: '2026-10-05', to: '2026-11-12' });
eq('receive months ปีงบปัจจุบัน ตัดที่เดือนนี้', rs.months.map(m => [m.label, m.total]), [['ต.ค. 69', 500], ['พ.ย. 69', 440], ['ธ.ค. 69', 0]]);
eq('receive month byGroup', rs.months[1].byGroup, { buy: 150, support: 200, donate: 90, other: 0 });
eq('receive drugs เรียงประเภท → มูลค่า', rs.drugs.map(d => [d.group, d.code, d.qty, d.value]),
  [['buy', 'A1', 3, 450], ['buy', 'A2', 10, 200], ['support', 'A3', 5, 200], ['donate', 'A4', 3, 90], ['other', 'A2', 4, 0]]);
eq('receive line text', receiveLineText(rs, rp).split('\n'), [
  'สรุปการรับยา ปีงบ 2570 (01/10/2569 – 30/09/2570)',
  'รวม 940.00 บาท · 4 รายการ · 5 บิล',
  '- ซื้อ 650.00 บาท (2 รายการ · 2 บิล)',
  '- สนับสนุน 200.00 บาท (1 รายการ · 1 บิล)',
  '- บริจาค 90.00 บาท (1 รายการ · 1 บิล)',
  '- อื่นๆ (ยืม · คืน · แลกเปลี่ยน) 0.00 บาท (1 รายการ · 1 บิล)',
  'ข้อมูลรับถึง 12/11/2569',
  '',
  'แยกรายเดือน (บาท)',
  '- ต.ค. 69 ซื้อ 500.00 · รวม 500.00',
  '- พ.ย. 69 ซื้อ 150.00 · สนับสนุน 200.00 · บริจาค 90.00 · รวม 440.00',
  '- ธ.ค. 69 ไม่มีรับ',
]);
const rx = receiveExcelSheets(rs, rp, rv);
eq('receive excel ชีท', rx.map(s => s.name), ['สรุปตามประเภท', 'รายยา', 'รายการรับ']);
eq('receive excel แถวรวมรายเดือน = ยอดรวม', rx[0].rows[rx[0].rows.length - 1], ['รวม', 650, 200, 90, 0, 940]);
eq('receive excel รายการรับไม่มีร่าง AI', rx[2].rows.length - 1, 6);
const rm = summarizeReceive(rv.filter(r => r.receive_date < '2026-11-01'), { ...receivePeriod({ kind: 'month', yearBE: 2569, month: 10 }), today: '2026-12-23' });
eq('receive เดือนเดียว ไม่มีตารางรายเดือนในข้อความ', receiveLineText(rm, receivePeriod({ kind: 'month', yearBE: 2569, month: 10 })).includes('แยกรายเดือน'), false);

// ── การ์ด 6 เดือนสำรองคลัง (SR-MMS-0201) ──
const L = (period, status, drug_code, closing_value, out_value, extra = {}) =>
  ({ period, status, drug_code, drug_name: `ยาทดสอบ ${drug_code}`, drug_type: 'Tablet', item_type: 'ซื้อยา', in_value: 0, out_value, closing_value, ...extra });
const smRows = [
  L('2026-08', 'open', 'A1', 1000, 100),
  L('2026-09', 'closed', 'A1', 300, 200), L('2026-09', 'closed', 'B1', 100, 0),
  L('2026-10', 'closed', 'A1', 300, 100), L('2026-10', 'closed', 'B1', 100, 0),
  L('2026-11', 'closed', 'A1', 450, 200, { in_value: 350 }), L('2026-11', 'closed', 'B1', 100, 0),
  L('2026-11', 'closed', 'C1', 999, 999, { drug_type: 'เวชภัณฑ์มิใช่ยา' }),
  L('2026-11', 'closed', 'D1', 500, 0, { item_type: 'ยาโครงการ' }),
  L('2026-11', 'closed', 'E1', 50, 10, { drug_type: 'Herb_สสจ' }),
  L('2026-12', 'open', 'A1', 400, 50),
];
const sm = summarizeStockMonths(smRows);
eq('stockmonths: รายเดือน คงคลัง/เบิก/ค่า (ตัดมิใช่ยา ยาโครงการ Herb_สสจ)', sm.months.map(m => [m.label, m.closed, m.stock, m.usage, m.ratio, m.meets]), [
  ['ส.ค. 69', false, 1000, 100, 10, false], ['ก.ย. 69', true, 400, 200, 2, false], ['ต.ค. 69', true, 400, 100, 4, false],
  ['พ.ย. 69', true, 550, 200, 2.75, false], ['ธ.ค. 69', false, 400, 50, 8, false]]);
eq('stockmonths: ปีงบ = เฉลี่ยงวดปิดแล้ว ไม่นับงวดเปิด', sm.fiscalYears.map(f => [f.fy, f.count, f.avg]), [[2569, 1, 2], [2570, 2, 3.38]]);
eq('stockmonths: ค่าเริ่มต้น = งวดปิดล่าสุด + ต้องลดถึงเป้า', [sm.current.period, sm.current.targetStock, sm.current.reduceBy], ['2026-11', 300, 250]);
eq('stockmonths: ยาเกินเป้า เทียบเบิกเฉลี่ย 3 งวด', sm.current.drugs.map(d => [d.code, d.usages, d.excess, d.months, d.group]),
  [['A1', [200, 100, 200], 200, 2.7, 'received'], ['B1', [0, 0, 0], 100, null, 'none']]);
eq('stockmonths: รวมส่วนเกิน · ไม่มีเบิก', [sm.current.excessTotal, sm.current.noneCount, sm.current.noneExcess, sm.current.avgPeriodLabels], [300, 1, 100, ['ก.ย. 69', 'ต.ค. 69', 'พ.ย. 69']]);
const smSep = summarizeStockMonths(smRows, { selectedPeriod: '2026-09' });
eq('stockmonths: เลือกงวดที่งวดก่อนหน้าไม่มีในทะเบียน', [smSep.current.period, smSep.current.missingAvgPeriods], ['2026-09', ['ก.ค. 69']]);
eq('stockmonths: เลือกงวดเปิดได้', [summarizeStockMonths(smRows, { selectedPeriod: '2026-12' }).current.closed], [false]);
eq('stockmonths: ผ่านเป้าเมื่อ ≤ 1.5', summarizeStockMonths([L('2026-11', 'closed', 'A1', 150, 100)]).months[0].meets, true);
eq('stockmonths: เบิกสุทธิติดลบ → ส่วนเกิน = คงคลัง ไม่เกิน', summarizeStockMonths([L('2026-11', 'closed', 'A1', 100, -60)]).current.drugs.map(d => [d.excess, d.keepValue ?? null, d.group]), [[100, null, 'none']]);
eq('stockmonths: ไม่มีแถว → current null', summarizeStockMonths([]).current, null);
const smTxt = stockMonthsLineText(sm);
eq('stockmonths ไลน์: สูตรพร้อมตัวเลข', smTxt.includes('งวด พ.ย. 69: 550.00 ÷ 200.00 = 2.75 เดือน (เกินเป้า 1.5)'), true);
eq('stockmonths ไลน์: ต้องลด + ปีงบ', [smTxt.includes('ต้องลดมูลค่าคงคลังลง 250.00 บาท'), smTxt.includes('ปีงบ 2570 เฉลี่ย 3.38 เดือน (2 งวด)')], [true, true]);
eq('stockmonths ไลน์: ไม่ใส่งวดเปิดในรายเดือน', [smTxt.includes('- ส.ค. 69'), smTxt.includes('- ธ.ค. 69'), smTxt.includes('- ต.ค. 69 4.00 เดือน')], [false, false, true]);
const smX = stockMonthsExcelSheets(sm);
eq('stockmonths excel ชีท', smX.map(x => x.name), ['สรุป', 'แนะนำลดมูลค่า', 'ยาเกินเป้า']);
eq('stockmonths excel แนะนำลด แถวแรก', smX[1].rows[4].slice(0, 10), [1, 'A1', 'ยาทดสอบ A1', 450, 166.67, 250, 200, 200, 1.2, 'รับเข้างวดนี้แล้วเกิน']);
eq('stockmonths: แผนลด = เรียงส่วนเกินจนถึงยอดที่ต้องลด', [sm.current.plan.map(d => [d.code, d.cumulative, d.noBuyMonths]), sm.current.planTotal, sm.current.planReaches],
  [[['A1', 200, 1.2], ['B1', 300, null]], 300, true]);
eq('stockmonths: แผนหยุดเมื่อถึงยอด', summarizeStockMonths([L('2026-11', 'closed', 'A1', 400, 100), L('2026-11', 'closed', 'B1', 300, 100), L('2026-11', 'closed', 'C1', 100, 200)]).current.plan.map(d => d.code), ['A1']);
eq('stockmonths: ข้อแนะนำตามกลุ่ม', sm.current.plan.map(d => d.action.split(':')[0]), ['เพิ่งรับเข้างวดนี้', 'ไม่มีการเบิก 3 งวด']);
const smSl = stockMonthsSummaryLines(sm);
eq('stockmonths สรุป: เกินเป้า · เทียบงวดก่อน · ต้องลด · ถึงเป้า', smSl.slice(0, 5), [
  'งวด พ.ย. 69 ได้ 2.75 เดือน — เกินเป้า 1.5 อยู่ 1.25 เดือน', 'เทียบงวดก่อน (ต.ค. 69 4.00 เดือน) ดีขึ้น 1.25 เดือน',
  'ต้องลดมูลค่าคงคลังลง 250.00 บาท (เหลือไม่เกิน 300.00 บาท) ถ้ายอดเบิกเท่างวดนี้', 'ลดตามรายการแนะนำ 2 รายการแรก รวม 300.00 บาท ก็ถึงเป้า 1.5',
  'ยาไม่มีการเบิกเลย 3 งวด 1 รายการ 100.00 บาท — ลดได้โดยไม่กระทบการจ่าย']);
eq('stockmonths ไลน์: มีสรุป + แผน', [smTxt.includes('\nสรุป\n- งวด พ.ย. 69'), smTxt.includes('1) ยาทดสอบ A1 ลด 200.00 บาท (สะสม 200.00)')], [true, true]);
eq('stockmonths excel แถวยาแรก (เบิกเรียงเก่า→ใหม่)', smX[2].rows[3], [1, 'A1', 'ยาทดสอบ A1', 450, 200, 100, 200, 166.67, 2.7, 350, 200, 200, 'รับเข้างวดนี้แล้วเกิน']);

// ── การ์ด 7 เสนอแจ้งซื้อรอบใหม่ (24/12/2569) ──
{
  const { summarizePurchaseProposal, proposalSummaryLines, proposalLineText, proposalExcelSheets } = await import('./headReports.js');
  const row = (code, status, o = {}) => ({ code, name: `ยา ${code}`, unit: '100เม็ด', type: 'Tablet', supplier: 'บ.ก', pricePerUnit: 10, receiveDate: '2026-12-01',
    leadTimeDays: 20, ss: 10, max: 10, avgMonth: 5, avgDay: 0.1645, stock: 5, rop: 14, status, orderQty: 15, amount: 150, ...o });
  const rows = [
    row('A', 'สั่งเพิ่ม', { stock: 1, avgDay: 0.5 }),               // อยู่ได้ 2 วัน ≤ LT → ด่วน
    row('B', 'หมดสต็อค', { stock: 0 }),
    row('C', 'สั่งเพิ่ม ใกล้หมดอายุ', { avgMonth: 0, avgDay: 0, orderQty: 1, amount: 10 }),
    row('D', 'คงคลังเพียงพอ', { orderQty: 0, amount: 0 }),
    row('E', 'ตัดออก', { orderQty: 0, amount: 0 }),
    row('F', 'สั่งเพิ่ม', { stock: 50, avgDay: 0.5 }),             // อยู่ได้ 100 วัน ไม่ด่วน
    row('S01', 'สั่งเพิ่ม'),                                        // แจ้งแล้วรอของ (รหัสใบแจ้งตัวพิมพ์เล็ก)
  ];
  const purchase = { requests: [{ code: 's01', notified_on: '2026-12-10', status: 'รอ' }], purchaseDates: {} };
  const ps = summarizePurchaseProposal(rows, purchase, '2026-12-24');
  eq('proposal: เสนอ 4 ตัด เพียงพอ/ตัดออก/รอของ', ps.items.map(x => x.code), ['B', 'A', 'C', 'F']);
  eq('proposal: ด่วน = หมดสต็อค + อยู่ได้ ≤ LT', [ps.urgent, ps.items.filter(x => x.urgent).map(x => x.code)], [2, ['B', 'A']]);
  eq('proposal: รอของแยกไว้ (codeKey)', [ps.skipped.map(x => x.code), ps.skipped[0].waitDays], [['S01'], 14]);
  eq('proposal: ยอดรวม + ไม่มีเรท', [ps.total, ps.noUsage, ps.items.find(x => x.code === 'C').coverDays], [460, 1, null]);
  eq('proposal: สรุปบรรทัดแรก', proposalSummaryLines(ps, 'ส.ค. 69–พ.ย. 69 (4 เดือน)')[0], 'เสนอแจ้งซื้อ 4 รายการ มูลค่าประมาณ 460.00 บาท (เรทเฉลี่ย ส.ค. 69–พ.ย. 69 (4 เดือน))');
  const pTxt = proposalLineText(ps, '2026-12-24');
  eq('proposal ไลน์: ด่วนก่อน + หน่วย', [pTxt.includes('ด่วน 2 รายการ\n1) ยา B — หมดสต็อค · คงเหลือ 0 กล่อง (100 เม็ด)'), pTxt.includes('ปกติ 2 รายการ')], [true, true]);
  const pX = proposalExcelSheets(ps, '2026-12-24');
  const head = pX[0].rows.findIndex(r => r[0] === 'ลำดับ');
  eq('proposal excel: แถวแรก', pX[0].rows[head + 1].slice(0, 6), [1, 'ด่วน', 'B', 'Tablet', 'ยา B', '100เม็ด']);
  eq('proposal excel: 3 ชีท', pX.map(x => x.name), ['เสนอแจ้งซื้อ', 'แจ้งแล้วรอของ', 'เกณฑ์']);
}

// ── การ์ด 7 รอบ 2: เพดานพื้นที่ · PO · รอบก่อน · รอตรวจรับ (24/12/2569) ──
{
  const { summarizePurchaseProposal, proposalSummaryLines, proposalLineText, spaceCeiling, previousRoundText } = await import('./headReports.js');
  const { normalizePo } = await import('./purchaseOrder.js');
  // Simvastatin 20mg แบบ memory purchase-ceiling-space: 1000เม็ด ลังละ 37 · 10 ลัง = 370
  const simva = (o = {}) => ({ code: '1610003', name: 'Simvastatin 20mg', unit: '1000เม็ด', type: 'Tablet', supplier: 'บ.ซ', pricePerUnit: 100,
    leadTimeDays: 20, ss: 400, max: 200, avgMonth: 200, avgDay: 200 / 30.4, stock: 100, rop: 550, status: 'สั่งเพิ่ม', orderQty: 500, amount: 50000, ...o })
  const cfg = { space_unit: '1000เม็ด', case_qty: 37, space_cases: 10 }
  const cp = spaceCeiling(simva(), cfg)
  // เพดาน MIN(370, 400) = 370 · จุดสั่ง round(6.58×42) = 276 · สั่ง MIN(floor(370/37)=10, floor((370−100)/37)=7) = 7 ลัง
  eq('ceiling: พื้นที่ชนะ 2 เดือน + ไม่เกินพื้นที่รวมคงเหลือ', [cp.ceil, cp.bind, cp.trig, cp.due, cp.orderCases, cp.qty], [370, 'พื้นที่', 276, true, 7, 259])
  eq('ceiling: คงเหลือเกินจุดสั่ง → ไม่สั่ง', [spaceCeiling(simva({ stock: 300 }), cfg).due, spaceCeiling(simva({ stock: 300 }), cfg).qty], [false, 0])
  eq('ceiling: หน่วยไม่ตรงหน่วยซื้อล่าสุด → ไม่ใช้', spaceCeiling(simva(), { ...cfg, space_unit: '500เม็ด' }), { unitMismatch: true, spaceUnit: '500เม็ด' })
  eq('ceiling: ตัดออก / ไม่มีพื้นที่ → null', [spaceCeiling(simva({ status: 'ตัดออก' }), cfg), spaceCeiling(simva(), {}), spaceCeiling(simva(), null)], [null, null, null])

  const base = (code, o = {}) => ({ code, name: `ยา ${code}`, unit: '100เม็ด', type: 'Tablet', supplier: 'บ.ก', pricePerUnit: 10, receiveDate: '2026-12-01',
    leadTimeDays: 20, ss: 10, max: 10, avgMonth: 5, avgDay: 0.1645, stock: 5, rop: 14, status: 'สั่งเพิ่ม', orderQty: 15, amount: 150, ...o })
  const rows = [
    base('A'),                                                          // รอบก่อนขอ 20 ได้ 10 (PO มาครบ) → เสนอ + ได้น้อยกว่าที่ขอ
    base('N'),                                                          // ไม่เคยแจ้ง
    base('G'),                                                          // ไม่ได้แจ้ง แต่มี PO เปิดที่ยา G ยังไม่มา → ไม่เสนอซ้ำ
    base('W'),                                                          // แจ้งแล้วรอของ ไม่มี PO
    simva(),                                                            // เพดาน → 259 แทน 500
    simva({ code: '1000215', name: 'NSS 1000', status: 'คงคลังเพียงพอ', orderQty: 0, amount: 0 }),   // เพียงพอแต่ถึงจุดสั่งตามพื้นที่ → เสนอ
    simva({ code: '1690004', name: 'Metformin', stock: 300 }),          // ถึงเกณฑ์แอปแต่พื้นที่ยังเต็ม → held
    simva({ code: '1000223', name: 'Omeprazole' }),                     // หน่วยชีทไม่ตรง → ใช้จำนวนแอป + เตือน
  ]
  const purchase = {
    requests: [
      { code: 'A', notified_on: '2026-11-01', status: 'มาส่งแล้ว', qty_requested: 20, unit: '100เม็ด' },
      { code: 'W', notified_on: '2026-12-04', status: 'รอ', qty_requested: 5, unit: '100เม็ด' },
    ],
    purchaseDates: { A: ['2026-11-15'] },
  }
  const poCards = [
    { key: normalizePo('PO 001.05/2570'), po: '001.05/2570', state: 'ยังไม่มา', open: true, issued: '2026-12-01', ageDays: 23, items: { notYet: [{ code: 'G' }] } },
    { key: normalizePo('PO 002.05/2570'), po: '002.05/2570', state: 'มาครบ', open: false, issued: '2026-11-03', items: { notYet: [] } },
  ]
  const receipts = [{ drug_code: 'A', receive_date: '2026-11-15', qty_received: 10, drug_unit: '100เม็ด', po_number: 'PO 002.05/2570', receive_status: 'ตรวจรับแล้ว' }]
  const configMap = { '1610003': cfg, '1000215': { ...cfg, case_qty: 10, space_cases: 150 }, '1690004': cfg, '1000223': { ...cfg, space_unit: '100เม็ด' } }
  const ps = summarizePurchaseProposal(rows, purchase, '2026-12-24', { configMap, poCards, receipts, pendingInspect: { n: [{ qty: 2, unit: '100เม็ด' }] } })
  const by = Object.fromEntries(ps.items.map(x => [x.code, x]))
  eq('po: เสนอ A N เพดาน 2 ตัว + หน่วยไม่ตรง · ไม่เสนอ G W Metformin', Object.keys(by).sort(), ['1000215', '1000223', '1610003', 'A', 'N'])
  eq('po: แยก มี PO / ยังไม่มี PO (ไม่มี PO ขึ้นก่อน)', [ps.skipped.map(x => [x.code, x.why2, x.poText]), ps.skippedNoPo, ps.skippedWithPo],
    [[['W', 'แจ้งซื้อแล้วยังไม่มาส่ง', 'ยังไม่มี PO'], ['G', 'มี PO ที่ยาตัวนี้ยังไม่มา', 'PO 001.05/2570 ยังไม่มา']], 1, 1])
  eq('รอบก่อน: ขอ 20 ได้ 10 = ได้น้อยกว่าที่ขอ + PO ของบิล', [by.A.prev.short, by.A.prev.gotQty, by.A.prev.pos.map(x => x.po), ps.prevShort], [true, 10, ['002.05/2570'], 1])
  eq('รอบก่อน: ข้อความ', by.A.prevText.includes('ได้ 10 กล่อง (100 เม็ด)') && by.A.prevText.includes('PO 002.05/2570 มาครบ') && by.A.prevText.endsWith('ได้น้อยกว่าที่ขอ'), true)
  eq('รอบก่อน: ไม่เคยแจ้ง', [by.N.prevText, ps.neverRequested], ['ไม่เคยแจ้งซื้อ', 4])
  eq('รอบก่อน: ยังไม่มา', previousRoundText({ notifiedOn: '2026-12-04', qtyRequested: 5, unit: '100เม็ด', state: 'waiting', waitDays: 20 }).endsWith('ยังไม่มา (รอ 20 วัน)'), true)
  eq('เพดาน: จำนวน/มูลค่า/สถานะ', [by['1610003'].orderQty, by['1610003'].amount, by['1000215'].status, by['1000215'].orderQty, by['1000223'].orderQty, by['1000223'].ceiling],
    [259, 25900, 'สั่งเพิ่ม', 400, 500, ''])
  eq('เพดาน: held + unitMismatch + นับ', [ps.held.map(x => x.code), ps.unitMismatch.map(x => x.code), ps.ceilingApplied], [['1690004'], ['1000223'], 2])
  eq('รอตรวจรับ: ป้าย codeKey', by.N.pendingInspect, '2 กล่อง (100 เม็ด)')
  const sl = proposalSummaryLines(ps)
  eq('สรุป: บรรทัด PO + เพดาน + หน่วย', [sl.some(x => x.includes('ยังไม่มี PO 1 · มี PO แล้ว 1')), sl.some(x => x.includes('ปรับจำนวนตามพื้นที่ 2 รายการ')), sl.some(x => x.includes('Omeprazole')), sl.some(x => x.includes('โหลดข้อมูล PO ไม่ได้'))], [true, true, true, false])
  const t = proposalLineText(ps, '2026-12-24')
  eq('ไลน์: รอบก่อนได้น้อย + กลุ่มยังไม่มี PO', [t.includes('รอบก่อนขอ 20 กล่อง (100 เม็ด) ได้ 10 กล่อง (100 เม็ด)'), t.includes('แจ้งซื้อแล้วยังไม่มี PO 1 รายการ')], [true, true])
  eq('ไม่ส่ง poCards → บอกว่าโหลด PO ไม่ได้', proposalSummaryLines(summarizePurchaseProposal(rows, purchase, '2026-12-24')).some(x => x.includes('โหลดข้อมูล PO ไม่ได้')), true)
}

{
  const { pendingInspectByCode } = await import('./headReports.js')
  const inv = { A1: [{ code: 'S003', qty: '1,200', unit: '100เม็ด', receiveStatus: 'รอตรวจรับ|คงไว้' }, { code: 's003', qty: 5, unit: '100เม็ด', receiveStatus: 'รอตรวจรับ|คงไว้' }],
    B2: [{ code: 'S003', qty: 2, unit: 'ขวด', receiveStatus: 'รอตรวจรับ' }, { code: 'X', qty: 9, unit: 'ขวด', receiveStatus: 'ตรวจรับแล้ว|คงไว้' }, { code: 'Y', qty: 0, unit: 'ขวด', receiveStatus: 'รอตรวจรับ|คงไว้' }] }
  eq('pendingInspect: คอลัมน์รวม|คงไว้ · codeKey · รวมตามหน่วย · ตัดตรวจรับแล้ว/0', pendingInspectByCode(inv), { s003: [{ qty: 1205, unit: '100เม็ด' }, { qty: 2, unit: 'ขวด' }] })
}

console.log(`\n${pass} ผ่าน · ${fail} ไม่ผ่าน`);
process.exit(fail ? 1 : 0);
