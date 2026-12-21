// golden test: src/lib/ledgerReport.js — npm run test:ledgerreport
// ใช้ข้อมูลสมมติ · งวดจริงเทียบไฟล์ส่งบัญชีจริงได้เฉพาะเครื่องที่มี backup/ledgerReport.real.json
import fs from 'node:fs';
import { buildLedgerReport, reportHeader, unitFmt, normalizeSignInfo, REPORT_META } from './ledgerReport.js';
import { buildLedgerReportXlsxBlob, lineHeight } from './ledgerReportXlsx.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ได้ ${JSON.stringify(got)}\n    ควร ${JSON.stringify(want)}`}`);
};
const r2 = (x) => Math.round(x * 100) / 100;

const COLS = ['drug_code', 'drug_name', 'drug_type', 'item_type', 'unit', 'price_per_unit', 'carry_in_value', 'in_value', 'out_value', 'closing_value'];
const toRows = (list, cols = COLS) => list.map(a => Object.fromEntries(cols.map((c, i) => [c, a[i]])));
const rep = buildLedgerReport(toRows([
  ['8900001', 'ยาทดสอบ จ', 'Injection', 'ยกยอด', 'vial', 10, 30, 0, 10, 20],
  ['1000001', 'ยาทดสอบ ก', 'Tablet', 'ยกยอด', '500เม็ด', 100, 1000, 0, 300, 700],
  ['1000001', 'ยาทดสอบ ก', 'Tablet', 'ซื้อยา', '500เม็ด', 120, 0, 240, 120, 120],
  ['1000001', 'ยาทดสอบ ก', 'Tablet', 'ซื้อยา', '500เม็ด', 100, 0, 500, 0, 500],
  ['1000002', 'ยาทดสอบ ข', 'Capsule', 'ยกยอด', '500เม็ด', 50, 100, 0, 50, 50],
  ['1000002', 'ยาทดสอบ ข', 'Capsule', 'ซื้อยา', '400เม็ด', 40, 0, 80, 0, 80],
  ['1000003', 'ยาทดสอบ ค', 'Tablet', 'ยกยอด', '100เม็ด', 0, 5, 0, 0, 5],
  ['1000004', 'ยาทดสอบ ง', 'Tablet', 'ยกยอด', '100เม็ด', 9, 0, 0, 0, 0],
  ['1000005', 'ยาทดสอบ ฉ', 'Tablet', 'สนับสนุน', '100เม็ด', 9, 90, 0, 0, 90],
  ['1000006', 'ยาทดสอบ ช', 'Herb_สสจ', 'ซื้อยา', '100เม็ด', 9, 90, 0, 0, 90],
  ['S002', 'วัสดุทดสอบ ข', 'เวชภัณฑ์มิใช่ยา', 'ซื้อยา', 'อัน', 1.8, 0, 180, 18, 162],
  ['S002', 'วัสดุทดสอบ ข', 'เวชภัณฑ์มิใช่ยา', 'ยกยอด', 'อัน', 1.55, 155, 0, 31, 124],
  ['S001', 'วัสดุทดสอบ ก', 'เวชภัณฑ์มิใช่ยา', 'ยกยอด', 'ซอง', 1.5, 15, 0, 3, 12],
]));

console.log('=== ยอดรวม (ข้อมูลสมมติ) ===');
eq('ยา บรรทัด/รายการ', [rep.drug.lineCount, rep.drug.codeCount], [6, 4]);
eq('ยา มูลค่า (1)–(4)', rep.drug.totals.map(r2), [1135, 820, 480, 1475]);
eq('มิใช่ยา บรรทัด/รายการ', [rep.non.lineCount, rep.non.codeCount], [3, 2]);
eq('มิใช่ยา มูลค่า (1)–(4)', rep.non.totals.map(r2), [170, 180, 52, 298]);

// ข้อมูลจริงเก็บนอก git (repo เป็น public) — มีไฟล์เฉพาะเครื่องคลัง เครื่องอื่นข้าม
const REAL = new URL('../../backup/ledgerReport.real.json', import.meta.url);
if (fs.existsSync(REAL)) {
  console.log('=== งวดจริง = ไฟล์ส่งบัญชีจริง (backup/ledgerReport.real.json) ===');
  const fx = JSON.parse(fs.readFileSync(REAL, 'utf8'));
  const real = buildLedgerReport(toRows(fx.rows, fx.cols));
  for (const k of ['drug', 'non']) {
    const { lines, codes, totals } = fx.expect[k];
    eq(`${k} บรรทัด/รายการ/ยอด`, [real[k].lineCount, real[k].codeCount, real[k].totals.map(r2)], [lines, codes, totals]);
    const t = real[k].totals;
    eq(`${k} (1)+(2)−(3) = (4)`, r2(t[0] + t[1] - t[2]), r2(t[3]));
    eq(`${k} ไม่มี NaN`, real[k].lines.every(l => [...l.q, ...l.v].every(Number.isFinite)), true);
  }
} else console.log('(ข้ามงวดจริง — ไม่มี backup/ledgerReport.real.json)');

console.log('=== บรรทัดเฉพาะ ===');
const byCode = (k, code) => rep[k].lines.filter(l => l.code === code);
eq('รหัสเดียว 2 ราคา: เรียงราคา + บรรทัด 2 ต่างราคา', byCode('drug', '1000001').map(l => [l.price, l.cont]), [[100, false], [120, true]]);
eq('รหัสเดียว หน่วย 2 แบบ', byCode('drug', '1000002').map(l => l.unit), ['400 เม็ด', '500 เม็ด']);
eq('มิใช่ยา ต่างราคา', byCode('non', 'S002').map(l => [l.price, l.cont]), [[1.55, false], [1.8, true]]);
eq('ชีทยา บรรทัดท้าย = รหัสขึ้นต้น 89', rep.drug.lines.at(-1).code, '8900001');
eq('ราคา 0 → จำนวน 0', byCode('drug', '1000003')[0].q, [0, 0, 0, 0]);

console.log('=== กฎคัดแถว ===');
const base = { drug_code: 'X1', drug_name: 'ทดสอบ', drug_type: 'Tablet', unit: '10เม็ด', price_per_unit: 2, carry_in_value: 10, in_value: 0, out_value: 4, closing_value: 6 };
const one = (over) => buildLedgerReport([{ ...base, ...over }]);
eq('ซื้อยา นับ', one({ item_type: 'ซื้อยา' }).drug.lineCount, 1);
eq('ยืมยา นับ', one({ item_type: 'ยืมยา' }).drug.lineCount, 1);
eq('แลกเปลี่ยนยา นับ', one({ item_type: 'แลกเปลี่ยนยา' }).drug.lineCount, 1);
eq('ซื้อยา(2) นับ', one({ item_type: 'ซื้อยา(2)' }).drug.lineCount, 1);
for (const t of ['สนับสนุน', 'สนับสนุน2', 'บริจาค', 'บริจาค-ยกยอด', 'บริจาค-ซื้อยา', 'ยาโครงการ']) {
  eq(`${t} ตัดออก`, one({ item_type: t }).drug.lineCount, 0);
}
eq('Herb_สสจ ตัดออก', one({ item_type: 'ซื้อยา', drug_type: 'Herb_สสจ' }).drug.lineCount, 0);
eq('มูลค่า 0 ทั้ง 4 ตัดออก', one({ item_type: 'ซื้อยา', carry_in_value: 0, out_value: 0, closing_value: 0.004 }).drug.lineCount, 0);
eq('เวชภัณฑ์มิใช่ยา → ชีทมิใช่ยา', one({ item_type: 'ซื้อยา', drug_type: 'เวชภัณฑ์มิใช่ยา' }).non.lineCount, 1);
eq('จำนวน = มูลค่า÷ราคา', one({ item_type: 'ซื้อยา' }).drug.lines[0].q, [5, 0, 2, 3]);
eq('จำนวนทศนิยมคงไว้', one({ item_type: 'ซื้อยา', price_per_unit: 3 }).drug.lines[0].q, [3.3333, 0, 1.3333, 2]);
eq('รวม lot ราคาเดียวกัน', buildLedgerReport([{ ...base, item_type: 'ซื้อยา' }, { ...base, item_type: 'ยกยอด', price_per_unit: 2.00001 }]).drug.lines.map(l => l.v), [[20, 0, 8, 12]]);

console.log('=== หน่วย + หัวรายงาน ===');
eq('unitFmt 200เม็ด', unitFmt('200เม็ด'), '200 เม็ด');
eq('unitFmt tube', unitFmt(' tube '), 'tube');
eq('unitFmt ว่าง', unitFmt(null), '');
const h = reportHeader('2026-11');
eq('หัว พ.ย.69', [h.title, h.carryDate, h.fileName, h.fiscalYearBE],
  ['บัญชีรายงานวัสดุประจำเดือน พฤศจิกายน 2569', '31 ต.ค. 2569', 'แบบรายงานผลการตรวจสอบพัสดุ_พ.ย.69.xlsx', 2570]);
eq('typeLine มิใช่ยา', h.typeLine('non'), 'ประเภท  วัสดุเภสัชกรรม  ประจำปีงบประมาณ พ.ศ. 2570');
eq('typeLine ยา', h.typeLine('drug'), 'ประเภท  เวชภัณฑ์ยา ประจำปีงบประมาณ พ.ศ. 2570');
const mar = reportHeader('2027-03');
eq('มี.ค.70: ปีงบเดิม · ยกมา 28 ก.พ.', [mar.fiscalYearBE, mar.carryDate, mar.short], [2570, '28 ก.พ. 2570', 'มี.ค.70']);
eq('ม.ค.: ยกมา 31 ธ.ค. ปีก่อน', reportHeader('2027-01').carryDate, '31 ธ.ค. 2569');

console.log('=== ไฟล์ Excel (ledgerReportXlsx.js) — เทียบทีละเซลล์กับไฟล์จริงด้วย python แล้ว 18/12/2569 ===');
const { default: ExcelJS } = await import('exceljs');
const { blob, fileName } = await buildLedgerReportXlsxBlob(rep, '2026-11', {
  costCenter: '0000000000',
  signers: { 'ผู้จัดทำรายงาน': { name: 'นายทดสอบ  หนึ่ง', title: 'ตำแหน่ง ทดสอบ' }, 'กรรมการ': { name: '', title: '' } },
});
eq('ชื่อไฟล์', fileName, 'แบบรายงานผลการตรวจสอบพัสดุ_พ.ย.69.xlsx');
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(await blob.arrayBuffer());
eq('2 ชีท', wb.worksheets.map(w => w.name), ['เวชภัณฑ์ยา', 'เวชภัณฑ์มิใช่ยา']);
const ws = wb.getWorksheet('เวชภัณฑ์ยา');
eq('E8 วันยกมา', ws.getCell('E8').value, '31 ต.ค. 2569');
const boxed = (c) => ['left', 'right', 'bottom'].filter(k => ws.getCell(c).border?.[k]?.style !== 'thin');
eq('เส้นใต้หัวตาราง + เส้นทุกแถวครบ B–O', 'BCDEFGHIJKLMNO'.split('').flatMap(c => [8, 9, 10, 11, 12, 13, 14, 15].filter(r => boxed(`${c}${r}`).length).map(r => `${c}${r}`)), []);
const bg = (r) => 'BCDEFGHIJKLMNO'.split('').map(c => ws.getCell(`${c}${r}`).fill?.fgColor?.argb).map((x, i) => (x ? `${'BCDEFGHIJKLMNO'[i]}${x}` : '')).filter(Boolean);
eq('พื้นฟ้าช่องมูลค่าทุกแถว · พื้นเหลืองยอดรวม', [bg(8), bg(9), bg(14), bg(15)], [[], ...['FFDDEBF7', 'FFDDEBF7', 'FFFFE699'].map(x => ['G', 'J', 'M', 'O'].map(c => c + x))]);
eq('สีตัวอักษรหัว', ['K1', 'B2', 'B3', 'B5', 'G6', 'G7', 'J7', 'M7', 'O7'].map(c => ws.getCell(c).font?.color?.argb ?? '-'), ['FF0070C0', 'FF1F1FC4', 'FF1F1FC4', '-', '-', 'FFE00000', 'FFE00000', 'FFE00000', '-']);
eq('แถวยอดรวม 15', ws.getCell('B15').value, 'ยอดรวมสุทธิ (6 บรรทัด · 4 รายการ)');
eq('สูตรยอดรวม G', ws.getCell('G15').value.formula, 'SUM(G9:G14)');
eq('สูตรคงเหลือ O9', ws.getCell('O9').value.formula, 'G9+J9-M9');
eq('รหัสตัวเลขเป็น number', typeof ws.getCell('B9').value, 'number');
const dots = '.'.repeat(40);
eq('รหัสศูนย์ต้นทุนที่กรอก', ws.getCell('B3').value.endsWith('รหัสศูนย์ต้นทุน 0000000000'), true);
eq('ผู้จัดทำ = ค่าที่กรอก', [ws.getCell('C22').value.trimEnd(), ws.getCell('C23').value.trimEnd()], ['(นายทดสอบ  หนึ่ง)', 'ตำแหน่ง ทดสอบ']);
eq('ผู้รับรองไม่ได้กรอก = เส้นจุด + ตำแหน่งเริ่มต้น', [ws.getCell('H33').value.trimEnd(), ws.getCell('H34').value.trimEnd()], [`(${dots})`, 'ผู้อำนวยการโรงพยาบาลประชาธิปัตย์']);
eq('ลบตำแหน่ง = เส้นจุด (ไม่เด้งกลับค่าเริ่มต้น)', ws.getCell('L29').value.trimEnd(), dots);
eq('normalizeSignInfo รับค่าเสีย', [null, 'x', { signers: 1 }].map(x => Object.keys(normalizeSignInfo(x).signers).length), [7, 7, 7]);
eq('บทบาทผู้ลงนามไม่ซ้ำ (ใช้เป็น key)', new Set(REPORT_META.signers.map(s => s.role)).size, 7);
eq('print area', ws.pageSetup.printArea, 'B1:O34');
eq('ความสูงชื่อยาว 2 บรรทัด', [lineHeight('Sodium chloride 0.9% irrigation solution 1000 ml', 'ขวด'), lineHeight('a'.repeat(70), 'ขวด'), lineHeight('สั้น', 'หลอด')], [42, 63, 21.4]);

console.log('=== แบบพิมพ์/PDF (ledgerReportHtml.js) ===');
const { buildLedgerReportHtml } = await import('./ledgerReportHtml.js');
const docOf = (html) => JSON.parse(html.match(/var DOC = (.*);\n/)[1]);
const html = buildLedgerReportHtml(rep, '2026-11', { costCenter: '0000000000', signers: { 'ประธานกรรมการ': { name: 'น.ส.<ทดสอบ>', title: '' } } });
const doc = docOf(html);
eq('แถวพิมพ์ = ทุกบรรทัด + ยอดรวม', doc.parts.map(p => p.rows.length), [rep.drug, rep.non].filter(p => p.lineCount).map(p => p.lineCount + 1));
eq('ชื่อไฟล์ PDF', html.match(/<title>(.*)<\/title>/)[1], 'แบบรายงานผลการตรวจสอบพัสดุ_พ.ย.69');
eq('ท้ายทุกหน้า = กรรมการ 3 · หน้าสุดท้าย = ครบ 7', [doc.parts[0].pageSign, doc.parts[0].tail].map(x => x.split('class="sg"').length - 1), [3, 7]);
eq('escape ชื่อ + ชื่อว่างเป็นเส้นจุด', [doc.parts[0].pageSign.includes('น.ส.&lt;ทดสอบ&gt;'), doc.parts[0].pageSign.includes(`(${dots})`)], [true, true]);

console.log(`\n${pass} ผ่าน · ${fail} ไม่ผ่าน`);
if (fail) process.exit(1);
