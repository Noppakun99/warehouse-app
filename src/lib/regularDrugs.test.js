// golden test: src/lib/regularDrugs.js — npm run test:regulardrugs (ข้อมูลสมมติทั้งหมด · repo public)
import { summarizeRegularDrugs, dueNotInCart, suggestedEntryQty, shortThaiDate, median } from './regularDrugs.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ได้ ${JSON.stringify(got)}\n    ควร ${JSON.stringify(want)}`}`);
};
const day = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const row = (d, code, qty, unit = 'เม็ด', extra = {}) => ({
  dispense_date: d, drug_code: code, drug_name: `ยาทดสอบ ${code}`, drug_unit: unit, qty_out: qty,
  item_type: 'เบิก', department: 'หน่วยทดสอบ', main_log: 'คลังยาเม็ด', ...extra,
});

// ── หน่วยงานเบิกรายเดือน (รอบห่าง 30 วัน) ──
const TODAY = '2026-12-23';
const r0 = '2026-07-01';
const monthly = [
  // A: ทุก 30 วัน 4 ครั้ง เบิกล่าสุด 40 วันก่อน → ถึงรอบ
  ...[0, 30, 60, 90].map((n, i) => row(day(r0, n), 'A', [10, 10, 12, 10][i])),
  // B: 2 ครั้ง → ไม่นับเป็นยาประจำ
  row(day(r0, 0), 'B', 5), row(day(r0, 90), 'B', 5),
  // C: หลายขนาดแพ็ค → หน่วยย่อย 500 · 1000 · 1000
  row(day(r0, 30), 'C', 1, '500เม็ด'), row(day(r0, 60), 'C', 1, '1000เม็ด'), row(day(r0, 90), 'C', 2, '500เม็ด'),
  // D: เบิกทุกรอบ ล่าสุดเมื่อวาน → ยังไม่ถึงรอบ
  ...[0, 30, 60, 90, 120, 150].map(n => row(day(r0, n), 'D', 3)), row(day(TODAY, -1), 'D', 3),
  // แถวที่ต้องตัด: บันทึกเท่านั้น · จำนวน 0 · ใบน้ำเกลือ · เก่ากว่า 365 วัน · รหัสว่าง
  row(day(r0, 120), 'A', 99, 'เม็ด', { item_type: 'บันทึกเท่านั้น' }),
  row(day(r0, 150), 'A', 0),
  row(day(r0, 150), 'S', 4, 'ขวด', { main_log: 'คลังน้ำเกลือ' }),
  row(day(r0, 151), 'S', 4, 'ขวด', { main_log: 'คลังน้ำเกลือ' }),
  row(day(r0, 152), 'S', 4, 'ขวด', { main_log: 'คลังน้ำเกลือ' }),
  row('2025-01-01', 'B', 5), row('2025-02-01', 'B', 5),
  row(day(r0, 10), '-', 5),
];
const s = summarizeRegularDrugs(monthly, { today: TODAY });
const by = Object.fromEntries(s.drugs.map(d => [d.code, d]));
eq('รายเดือน: ยาประจำ = A C D (B เบิก 2 ครั้ง · S ใบน้ำเกลือ · แถวรหัสว่างไม่นับ)', Object.keys(by).sort(), ['A', 'C', 'D']);
eq('รายเดือน: ระยะรอบหน่วยงาน = ค่ากลางห่างระหว่างวันเบิก', s.deptGap, 30);
eq('รายเดือน: ข้อมูลเบิกถึงวันล่าสุดของประเภทใบนี้', s.dataUntil, day(TODAY, -1));
eq('รายเดือน: เด้งป๊อปอัปได้ (รอบ > 7 วัน)', s.popup, true);
eq('A: ปกติครั้งละ 10 (ตัด บันทึกเท่านั้น/จำนวน 0)', [by.A.typicalBase, by.A.requests, by.A.lastBase], [10, 4, 10]);
eq('A: ห่างปกติ 30 วัน · ถึงรอบ', [by.A.gapDays, by.A.isDue], [30, true]);
eq('C: แปลงหน่วยย่อยก่อนหาค่ากลาง', [by.C.typicalBase, by.C.baseUnit], [1000, 'เม็ด']);
eq('D: เบิกเมื่อวาน → ยังไม่ถึงรอบ', by.D.isDue, false);
eq('เรียง: ถึงรอบขึ้นก่อน', s.drugs.map(d => d.code), ['A', 'C', 'D']);
eq('ป๊อปอัป: ถึงรอบแต่ไม่อยู่ในตะกร้า', dueNotInCart(s, ['C']).map(d => d.code), ['A']);
eq('ป๊อปอัป: อยู่ในตะกร้าครบ = ไม่เด้ง', dueNotInCart(s, ['A', 'C']), []);
eq('ป๊อปอัป: เทียบรหัสด้วย norm ที่ส่งมา', dueNotInCart(s, [' a ', 'c'], (c) => String(c).trim().toLowerCase()), []);

// เรท/เดือน: A เบิก 4 ครั้งใน 180 วัน (10+10+12+10 = 42) → 42/6 · B ไม่พอ 3 ครั้งใน 180 วัน ใช้ 12 เดือน
eq('A: เรท/เดือนจาก 6 เดือน', by.A.perMonthBase, 7);
const yr = summarizeRegularDrugs([row('2026-01-05', 'Y', 12), row('2026-02-05', 'Y', 12), row('2026-08-05', 'Y', 12)], { today: TODAY });
eq('Y: เบิกใน 6 เดือนไม่ถึง 3 ครั้ง → เรทจาก 12 เดือน', yr.drugs[0].perMonthBase, 3);

// ── ใบน้ำเกลือของหน่วยงานเดียวกันคิดแยก ──
const sal = summarizeRegularDrugs(monthly, { today: TODAY, reqType: 'saline' });
eq('ใบน้ำเกลือ: เฉพาะ S · รอบ 1 วัน → ไม่เด้งป๊อปอัป', [sal.drugs.map(d => d.code), sal.deptGap, sal.popup], [['S'], 1, false]);

// ── หน่วยงานเบิกถี่ (ทุก 2 วัน) → ไม่มีป๊อปอัป แม้มียาถึงรอบ ──
const freq = [];
for (let n = 0; n < 60; n += 2) freq.push(row(day('2026-10-01', n), 'F', 1));
[0, 10, 20].forEach(n => freq.push(row(day('2026-10-01', n), 'G', 2)));
const f = summarizeRegularDrugs(freq, { today: day('2026-10-01', 60) });
eq('เบิกถี่: รอบ 2 วัน · ไม่เด้ง', [f.deptGap, f.popup], [2, false]);
eq('เบิกถี่: G ถึงรอบ (ป้ายในรายการ) แต่ป๊อปอัปว่าง', [f.drugs.find(d => d.code === 'G').isDue, dueNotInCart(f, [])], [true, []]);

// ── ป๊อปอัปไม่เกิน 5 รายการ ──
const many = [];
for (const c of ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7']) [0, 30, 60].forEach(n => many.push(row(day('2026-06-01', n), c, 1)));
eq('ป๊อปอัปสูงสุด 5 รายการ', dueNotInCart(summarizeRegularDrugs(many, { today: TODAY }), []).length, 5);

// ── แนวโน้ม: 90 วันล่าสุดเบิกเกิน 2 เท่าของ 90 วันก่อนหน้า ──
const tr = [
  row(day(TODAY, -170), 'T', 5), row(day(TODAY, -140), 'T', 5),
  row(day(TODAY, -60), 'T', 20), row(day(TODAY, -30), 'T', 20),
];
eq('แนวโน้ม: เบิกมากขึ้น', summarizeRegularDrugs(tr, { today: TODAY }).drugs[0].trend, 'up');
const flat = tr.map(r => ({ ...r, qty_out: 5 }));
eq('แนวโน้ม: เท่าเดิม = null', summarizeRegularDrugs(flat, { today: TODAY }).drugs[0].trend, null);

// ── helper ──
eq('จำนวนแนะนำ: หน่วยย่อย → หน่วยคีย์ปัดขึ้น', [suggestedEntryQty(1000, 500), suggestedEntryQty(1200, 500), suggestedEntryQty(7, 1), suggestedEntryQty(0, 1)], [2, 3, 7, 1]);
eq('ค่ากลาง: จำนวนคู่ใช้ตัวบน', [median([1, 2, 3, 4]), median([5]), median([])], [3, 5, null]);
eq('วันที่สั้น พ.ศ.', shortThaiDate('2026-12-03'), '03/12/69');
eq('ไม่มีข้อมูล', summarizeRegularDrugs([], { today: TODAY }), { deptGap: null, dataUntil: null, popup: false, drugs: [] });

console.log(`\n${pass} ผ่าน · ${fail} ไม่ผ่าน`);
if (fail) process.exit(1);
