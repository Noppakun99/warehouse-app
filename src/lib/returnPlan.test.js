// golden test: src/lib/returnPlan.js — npm run test:returnplan
import { buildReturnPlan, planLineText, planSummaryLines, planCompany, leftUnits, planQty, planDate, PLAN_GROUPS } from './returnPlan.js';
import { buildCompanyPolicyIndex } from './drugProfile.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ได้ ${JSON.stringify(got)}\n    ควร ${JSON.stringify(want)}`}`);
};
const today = new Date(2026, 11, 29);
const inv = (code, lot, exp, qty, o = {}) => ({ code, name: `ยา${code}`, type: 'Tablet', unit: 'เม็ด', lot, exp, qty, price: 10, item_type: 'ซื้อยา', receive_status: 'คงไว้', ...o });
const rec = (code, lot, co, o = {}) => ({ drug_code: code, drug_name: `ยา${code}`, lot, supplier_current: co, receive_date: '2026-01-10', bill_number: `B${lot}`, ...o });
const disp = (code, date, qty, o = {}) => ({ drug_code: code, drug_name: `ยา${code}`, drug_unit: 'เม็ด', dispense_date: date, department: 'ห้องยาG', qty_out: qty, ...o });
const run = (inventoryRows, { dispenses = [], receiveRows = [], companyPolicies = {}, actionFor } = {}) => {
  const { lines } = buildCompanyPolicyIndex({ inventoryRows, receiveRows, companyPolicies, today });
  return buildReturnPlan({ inventoryRows, policyLines: lines, dispenses, receiveRows, companyPolicies, actionFor, today });
};
const all = (p) => p.groups.flatMap(g => g.rows);
const find = (p, lot) => all(p).find(r => r.lot === lot);

console.log('=== คัดเข้า/ออก ===');
eq('ไม่มีเบิก หมดอายุใน 1 ปี = เข้าทั้งจำนวน', find(run([inv('1', 'A', '01/06/2027', 100)]), 'A').left, 100);
eq('หมดอายุแล้ว ไม่ขึ้น', all(run([inv('1', 'A', '28/12/2026', 100)])).length, 0);
eq('หมดอายุวันนี้ ไม่ขึ้น', all(run([inv('1', 'A', '29/12/2026', 100)])).length, 0);
eq('เกิน 1 ปี 6 เดือน ไม่ขึ้น', all(run([inv('1', 'A', '01/12/2028', 100)])).length, 0);
eq('ยาเสพติด ไม่ขึ้น', all(run([inv('1', 'A', '01/06/2027', 100, { type: 'Narcotic' })])).length, 0);
eq('สนับสนุน ไม่ขึ้น', all(run([inv('1', 'A', '01/06/2027', 100, { item_type: 'ยาสนับสนุน' })])).length, 0);
eq('Herb_สสจ ไม่ขึ้น', all(run([inv('1', 'A', '01/06/2027', 100, { type: 'Herb_สสจ' })])).length, 0);
eq('เรทใช้ทัน ไม่ขึ้น', all(run([inv('1', 'A', '01/06/2027', 100)], { dispenses: [disp('1', '2026-06-01', 1200)] })).length, 0);
// 1.25 ปี เบิก 80/ปี → เหลือ 100 − 100.. ใช้ไป ~99.7 → ไม่เข้า · เบิก 48/ปี ใช้ ~60 เหลือ ~40% → ไม่ถึง 45%
eq('1–1.5 ปี เหลือไม่ถึง 45% ไม่ขึ้น', all(run([inv('1', 'A', '29/03/2028', 100)], { dispenses: [disp('1', '2026-06-01', 48)] })).length, 0);
eq('1–1.5 ปี เหลือเกิน 45% ขึ้น', all(run([inv('1', 'A', '29/03/2028', 100)], { dispenses: [disp('1', '2026-06-01', 24)] })).length, 1);

console.log('=== เรท ===');
eq('หมดอายุก่อนใช้ก่อน: lot หลังรับส่วนที่เหลือ', (() => {
  const p = run([inv('1', 'B', '29/06/2027', 60), inv('1', 'A', '29/03/2027', 60)], { dispenses: [disp('1', '2026-06-01', 120)] });
  return [Math.round(find(p, 'A').left), Math.round(find(p, 'B').left)];
})(), [30, 30]);
eq('หน่วยต่างกันแปลงเป็นหน่วยย่อย: เบิก 1 กล่อง 100 เม็ด', find(run([inv('1', 'A', '29/06/2027', 2, { unit: '100เม็ด' })], { dispenses: [disp('1', '2026-06-01', 100)] }), 'A').used12, 1);
eq('ให้ รพ.อื่น / เบิกหมดอายุ ไม่นับเรท', find(run([inv('1', 'A', '29/06/2027', 100)], { dispenses: [disp('1', '2026-06-01', 500, { department: 'รพ.อื่น' }), disp('1', '2026-06-01', 500, { department: 'เบิกยาหมดอายุจากคลัง' })] }), 'A').used12, 0);
eq('เบิกเก่ากว่า 12 เดือน ไม่นับเรท แต่เป็นเบิกล่าสุด', (() => {
  const r = find(run([inv('1', 'A', '29/06/2027', 100)], { dispenses: [disp('1', '2025-11-01', 500)] }), 'A');
  return [r.used12, planDate(r.lastUse)];
})(), [0, '01/11/2568']);
eq('ของสนับสนุนร่วมใช้ก่อน: lot ซื้อเหลือมากขึ้น', Math.round(find(run([inv('1', 'S', '29/03/2027', 30, { item_type: 'ยาสนับสนุน' }), inv('1', 'A', '29/06/2027', 60)], { dispenses: [disp('1', '2026-06-01', 120)] }), 'A').left), 30);
eq('แถว lot ซ้ำบวกรวม', find(run([inv('1', 'A', '01/06/2027', 40), inv('1', 'A', '01/06/2027', 60)]), 'A').qty, 100);

eq('จำนวน: เว้นวรรคในวงเล็บไม่ขึ้นบรรทัด', planQty(5, '100เม็ด'), '5 กล่อง (100\u00A0เม็ด)');

console.log('=== มูลค่า ===');
eq('คิดจากจำนวนที่แสดง', (() => { const r = find(run([inv('1', 'A', '29/06/2027', 2, { unit: 'ขวด', price: 100 })], { dispenses: [disp('1', '2026-06-01', 1, { drug_unit: 'ขวด' })] }), 'A'); return r.leftValue === leftUnits(r) * 100; })(), true);
eq('ไม่มีราคา = null ไม่ใช่ 0', find(run([inv('1', 'A', '01/06/2027', 5, { price: 0 })]), 'A').leftValue, null);

console.log('=== กลุ่ม + สิ่งที่ต้องทำ ===');
const tbl = (o) => ({ 'บริษัท ก จำกัด': { returnMonths: null, canReturn: null, differsByItem: false, rawNote: '', ...o } });
const one = (o, exp = '01/12/2027', extra = {}) => run([inv('1', 'A', exp, 100)], { receiveRows: [rec('1', 'A', 'บริษัท ก จำกัด')], companyPolicies: tbl(o), ...extra });
eq('4 กลุ่มครบแม้ว่าง', run([]).groups.map(g => g.key), PLAN_GROUPS.map(g => g.key));
eq('แจ้งก่อน 6 เดือน', [find(one({ returnMonths: 6 }), 'A').group, find(one({ returnMonths: 6 }), 'A').todo], ['ask', 'แจ้งบริษัทภายใน 01/06/2570']);
eq('พ้นกำหนด = คืนไม่ได้', find(one({ returnMonths: 6 }, '01/03/2027'), 'A').group, 'none');
eq('บริษัทไม่รับคืน', find(one({ canReturn: false }), 'A').group, 'none');
eq('ไม่มีนโยบาย = ถามบริษัท', [find(one({}), 'A').group, find(one({}), 'A').policy], ['ask', 'ยังไม่มีนโยบายของบริษัท']);
eq('ไม่มีบิล = หาบริษัทก่อน', find(run([inv('1', 'A', '01/12/2027', 5)]), 'A').todo.startsWith('หาบริษัทจากบิล'), true);
const act = (status) => ({ actionFor: (c, l, co) => (c === '1' && l === 'A' && co === 'บริษัท ก จำกัด' ? { status, action_date: '2026-12-28', note: '' } : null) });
eq('แจ้งแล้ว = รอบริษัท', [find(one({ returnMonths: 6 }, '01/12/2027', act('notified')), 'A').group, find(one({ returnMonths: 6 }, '01/12/2027', act('notified')), 'A').todo], ['waiting', 'แจ้งบริษัทแล้ว 28/12/2569']);
eq('กดไม่คืน = คืนไม่ได้', find(one({ returnMonths: 6 }, '01/12/2027', act('no_return')), 'A').group, 'none');
eq('pending = ยังต้องแจ้ง', find(one({ returnMonths: 6 }, '01/12/2027', act('pending')), 'A').group, 'ask');

console.log('=== lot ไม่มีบิลในแอป ===');
const noBill = (receiveRows) => find(run([inv('1', 'OLD', '01/12/2027', 5)], { receiveRows, companyPolicies: tbl({ returnMonths: 6 }) }), 'OLD');
eq('เคยรับบริษัทเดียว → ใช้นโยบายบริษัทนั้น + บอกว่าต้องยืนยัน', [noBill([rec('1', 'X', 'บริษัท ก จำกัด')]).company, noBill([rec('1', 'X', 'บริษัท ก จำกัด')]).policy.includes('ต้องยืนยัน')], ['ก', true]);
eq('บริษัทที่เดา → สิ่งที่ต้องทำบอกให้ยืนยันก่อน (ข้อความไลน์ใช้ช่องนี้)', noBill([rec('1', 'X', 'บริษัท ก จำกัด')]).todo.endsWith('ยืนยันบริษัทจากบิลก่อน'), true);
eq('เคยรับหลายบริษัท → ไม่เดา', noBill([rec('1', 'X', 'บริษัท ก จำกัด'), rec('1', 'Y', 'บริษัท ข จำกัด')]).company, 'ไม่ทราบบริษัท');

console.log('=== ด่วน + เรียง ===');
eq('กำหนดแจ้ง ≤90 วัน = ด่วน', find(one({ returnMonths: 6 }, '20/09/2027'), 'A').urgent, true);
eq('กำหนดแจ้ง >90 วัน = ไม่ด่วน', find(one({ returnMonths: 6 }, '01/12/2027'), 'A').urgent, false);
eq('ไม่มีนโยบาย เหลือ 6 เดือน+7 วัน = ด่วน', find(one({}, '05/07/2027'), 'A').urgent, true);
eq('ด่วนขึ้นก่อน แม้หมดอายุทีหลัง', run([inv('1', 'A', '20/09/2027', 5), inv('2', 'B', '01/09/2027', 5)], { receiveRows: [rec('1', 'A', 'บริษัท ก จำกัด')], companyPolicies: tbl({ returnMonths: 6 }) }).groups[0].rows.map(r => r.lot), ['A', 'B']);

console.log('=== ป้าย ===');
eq('ตัดออก + เพิ่งรับเข้า', find(run([inv('1', 'A', '01/06/2027', 5, { receive_status: 'ตัดออก' })], { receiveRows: [rec('1', 'A', 'บริษัท ก จำกัด', { receive_date: '2026-12-18' })] }), 'A').tags, ['ยาตัดออกจากบัญชี', 'เพิ่งรับเข้า 18/12/2569']);

const only = (extra) => find(run([inv('1', 'A', '01/06/2027', 100), ...extra], { dispenses: [disp('1', '2026-06-01', 12)] }), 'A').tags.some(t => t.startsWith('มี lot เดียว'));
eq('มี lot เดียว: lot อื่นหมดอายุแล้วไม่นับเป็นของสำรอง', [only([]), only([inv('1', 'X', '01/12/2026', 5)]), only([inv('1', 'N', '01/12/2028', 5)])], [true, true, false]);

console.log('=== ข้อความ ===');
eq('ชื่อบริษัทสั้น (จํากัด นิคหิต)', planCompany('บริษัท โปลิฟาร์ม จ\u0E4D\u0E32กัด'), 'โปลิฟาร์ม');
const lp = run([inv('1', 'A', '20/09/2027', 5), inv('2', 'B', '01/11/2027', 5)], { receiveRows: [rec('1', 'A', 'บริษัท ก จำกัด'), rec('2', 'B', 'บริษัท ก จำกัด')], companyPolicies: tbl({ returnMonths: 6 }) });
eq('ไลน์: บริษัทละหัวเดียว · มีป้ายด่วน · ไม่มีเครื่องหมายคำพูด/ครับ', [planLineText(lp).split('\n').filter(x => x === 'ก').length, planLineText(lp).includes('(ด่วน) ยา1 lot A'), /["“”]|ครับ/.test(planLineText(lp))], [1, true, false]);
eq('สรุป: ด่วน + มูลค่าสูงสุด', planSummaryLines(lp).length, 2);
eq('ว่างไม่พัง', [planLineText(null), planSummaryLines(null)], ['', []]);

console.log(`\nผ่าน ${pass} / ${pass + fail}`);
if (fail > 0) throw new Error(`golden test ไม่ผ่าน ${fail} ข้อ`);
