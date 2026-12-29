// พิมพ์ (A4 แนวนอน) + Excel มีสี ของการ์ด "ยาต้องเปลี่ยนคืนบริษัท" (ReportsHubApp การ์ด 8)
// หน้าตาตามไฟล์ที่ส่งหัวหน้า 29/12/2569 · รับ plan ก้อนเดียวกับที่จอแสดง (Rule #6)
// ไม่ import db/supabase → buildReturnPlanXlsxBlob ทดสอบใน node ได้ · exceljs โหลดตอนกดปุ่ม
import { openPrintView } from './openPrintView.js';
import { unitLabel } from './drugProfile.js';
import { fmtBaht, fmtInt } from './headReports.js';
import { planSummaryLines, leftUnits, planQty, usedUnits, lastUseText, valueText, planDate, PLAN_EXPLAIN } from './returnPlan.js';

const HOSPITAL_NAME = 'โรงพยาบาลประชาธิปัตย์';
export const PLAN_TITLE = 'รายการยาใกล้หมดอายุและใช้ไม่ทัน ที่ต้องเปลี่ยนคืนบริษัท';
const GROUP_COLOR = { ask: 'C00000', waiting: 'C55A11', after: '375623', none: '7F7F7F' };
const todoText = (r) => [r.todo, ...r.tags].join(' · ');
const groupTitle = (g, i) => `${i + 1}. ${g.title} (${fmtInt(g.rows.length)} lot)`;
const shownGroups = (plan) => plan.groups.filter(g => g.rows.length);

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const PRINT_COLS = [
  ['ที่', 3], ['รายการยา', 16], ['Lot', 8], ['หมดอายุ', 7.5], ['คงเหลือ', 8], ['เบิก 12 เดือน', 6.5], ['เบิกล่าสุด', 7.5],
  ['คาดว่าใช้ไม่ทัน', 8], ['มูลค่า (บาท)', 7.5], ['บริษัท / นโยบายคืน', 14], ['ต้องทำ', 14],
];

export function returnPlanHtml(plan, printedBy = '') {
  const table = (g, i) => `<h2 style="color:#${GROUP_COLOR[g.key]}">${esc(groupTitle(g, i))}</h2>
<table><colgroup>${PRINT_COLS.map(([, w]) => `<col style="width:${w}%"/>`).join('')}</colgroup>
<thead><tr>${PRINT_COLS.map(([h]) => `<th>${h}</th>`).join('')}</tr></thead>
<tbody>${g.rows.map((r, n) => `<tr>
<td class="c">${n + 1}</td><td><b>${esc(r.name)}</b><span class="sm">${esc(r.code)}</span></td><td class="c">${esc(r.lot)}</td>
<td class="c${r.urgent ? ' hot' : ''}">${planDate(r.exp)}<span class="sm">เหลือ ${fmtInt(r.days)} วัน</span></td>
<td class="r">${esc(planQty(r.qty, r.unit))}</td><td class="r">${esc(usedUnits(r))}</td><td class="c">${lastUseText(r)}</td>
<td class="r"><b>${esc(planQty(leftUnits(r), r.unit))}</b></td><td class="r">${valueText(r)}</td>
<td>${esc(r.company)}<span class="sm">${esc(r.policy)}</span></td><td>${esc(todoText(r))}</td></tr>`).join('')}
<tr class="tot"><td colspan="8">รวม ${fmtInt(g.rows.length)} lot${g.noPrice ? ` (ไม่มีราคา ${fmtInt(g.noPrice)} lot ไม่รวมในมูลค่า)` : ''}</td><td class="r">${fmtBaht(g.value)}</td><td colspan="2"></td></tr>
</tbody></table>`;
  return `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>ยาต้องเปลี่ยนคืนบริษัท ${plan.asOf.replace(/\//g, '.')}</title>
<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  @page { size: A4 landscape; margin: 8mm; }
  body { font-family: 'Sarabun', sans-serif; font-size: 12.5px; color: #000; background: #fff; padding: 14px 20px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { width: 281mm; max-width: 100%; margin: 0 auto; }
  h1 { font-size: 19px; } .sub { color: #475569; margin-bottom: 6px; }
  h2 { font-size: 15px; margin: 12px 0 4px; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.sum { width: 60%; margin-bottom: 6px; }
  th { background: #d9e1f2; border: 1px solid #64748b; padding: 4px; font-weight: 700; }
  td { border: 1px solid #94a3b8; padding: 3px 5px; vertical-align: top; line-height: 1.35; overflow-wrap: anywhere; }
  td.c { text-align: center; } td.r { text-align: right; } td.hot { background: #ffe699; }
  .sm { display: block; font-size: 11px; color: #475569; }
  .lead { color: #c00000; font-weight: 700; margin-top: 2px; }
  .tot td { font-weight: 700; background: #f1f5f9; }
  .foot { margin-top: 10px; font-size: 11px; color: #475569; }
  .btn { position: fixed; top: 10px; right: 12px; padding: 8px 16px; font: 600 13px 'Sarabun', sans-serif; color: #fff; background: #0284c7; border: 0; border-radius: 8px; cursor: pointer; }
  @media print { body { padding: 0; } .page { width: auto; padding-right: 1px; } .btn { display: none !important; } thead { display: table-header-group; } tr { page-break-inside: avoid; } }
</style></head><body>
<button class="btn" onclick="window.print()">พิมพ์ / บันทึก PDF</button>
<div class="page">
<h1>${PLAN_TITLE}</h1><p class="sub">งานคลังเวชภัณฑ์ ${HOSPITAL_NAME} · ข้อมูล ณ ${plan.asOf}</p>
<table class="sum"><thead><tr><th>สรุป</th><th style="width:22%">จำนวน lot</th><th style="width:30%">มูลค่าใช้ไม่ทัน (บาท)</th></tr></thead><tbody>
${plan.groups.map(g => `<tr><td>${esc(g.title)}</td><td class="r">${fmtInt(g.rows.length)}</td><td class="r">${fmtBaht(g.value)}</td></tr>`).join('')}
</tbody></table>
${planSummaryLines(plan).map(x => `<p class="lead">${esc(x)}</p>`).join('')}
${shownGroups(plan).map(table).join('')}
<div class="foot">${PLAN_EXPLAIN.map(x => `<p>${esc(x)}</p>`).join('')}<p>ช่องสีเหลือง = ด่วน${printedBy ? ` · ผู้พิมพ์ ${esc(printedBy)}` : ''}</p></div>
</div></body></html>`;
}

export const printReturnPlan = (plan, printedBy) => openPrintView(returnPlanHtml(plan, printedBy));

// ── Excel ──
const FONT = 'TH SarabunPSK';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEAD = ['ที่', 'รหัส', 'รายการยา', 'Lot', 'หมดอายุ', 'เหลือ (วัน)', 'คงเหลือคลัง', 'เบิก 12 เดือน', 'เบิกล่าสุด', 'คาดว่าใช้ไม่ทัน', 'มูลค่าใช้ไม่ทัน (บาท)', 'บริษัท', 'นโยบายคืน', 'ต้องทำ'];
const WIDTH = [4.5, 9.5, 29, 13, 12, 8, 19, 11, 12, 19, 13, 24, 34, 43];
const LAST = HEAD.length;
const solid = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${hex}` } });
const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } };
const BOX = { top: thin, left: thin, right: thin, bottom: thin };
const FMT_BAHT = '#,##0.00';
// ตัวเลขยังเป็นตัวเลข (บวก/เรียงได้) แต่แสดงหน่วยต่อท้าย
// จำนวนเต็มใช้ #,##0 — "#,##0.##" ทำให้ขึ้น "20. ขวด"
const numFmtOf = (n) => (Number.isInteger(n) ? '#,##0' : '#,##0.00');
const qtyFmt = (n, unit) => { const u = unitLabel(unit).replace(/"/g, ''); return `${numFmtOf(n)}${u ? `" ${u}"` : ''}`; };
// Excel ไม่ปรับความสูงแถวที่ตัดบรรทัดเองตอนเปิดไฟล์ → ประมาณจากความยาว (ไม่นับสระบน/ล่าง วรรณยุกต์)
const visLen = (v) => String(v ?? '').replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length;
const linesOf = (v, w) => Math.ceil((visLen(v) * 1.1) / w);

/** → { blob, fileName, lots } */
export async function buildReturnPlanXlsxBlob(plan) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ยาต้องเปลี่ยนคืนบริษัท', {
    views: [{ showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
    headerFooter: { oddFooter: '&Cหน้า &P/&N' },
  });
  WIDTH.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const put = (r, c, value, { bold = false, size = 14, color, fill, align = 'left', fmt, box = true } = {}) => {
    const cell = ws.getCell(r, c);
    cell.value = value;
    cell.font = { name: FONT, size, bold, ...(color ? { color: { argb: `FF${color}` } } : {}) };
    cell.alignment = { horizontal: align, vertical: 'middle', wrapText: box };
    if (fill) cell.fill = solid(fill);
    if (fmt) cell.numFmt = fmt;
    if (box) cell.border = BOX;
  };
  const line = (r, text, o = {}) => put(r, 1, text, { box: false, ...o });

  line(1, PLAN_TITLE, { bold: true, size: 20 });
  line(2, `งานคลังเวชภัณฑ์ ${HOSPITAL_NAME} · ข้อมูล ณ ${plan.asOf}`, { color: '595959' });
  // ตารางสรุปบนสุด: ชื่อ A–D · จำนวน E–F · มูลค่า G–H (ช่องที่ผสาน — ใส่กรอบก่อนผสาน)
  const sumRow = (r, cells, o) => [[1, 4], [5, 6], [7, 8]].forEach(([a, b], i) => {
    for (let c = a; c <= b; c++) put(r, c, c === a ? cells[i] : null, { align: i ? 'right' : 'left', fmt: i === 2 ? FMT_BAHT : '#,##0', ...o });
    ws.mergeCells(r, a, r, b);
  });
  sumRow(3, ['สรุป', 'จำนวน lot', 'มูลค่าใช้ไม่ทัน (บาท)'], { bold: true, fill: 'D9E1F2', align: 'center' });
  plan.groups.forEach((g, i) => sumRow(4 + i, [g.title, g.rows.length, g.value]));
  let r = 4 + plan.groups.length;
  for (const x of planSummaryLines(plan)) line(r++, x, { bold: true, color: 'C00000' });
  r++;

  shownGroups(plan).forEach((g, gi) => {
    line(r++, groupTitle(g, gi), { bold: true, size: 16, color: GROUP_COLOR[g.key] });
    HEAD.forEach((h, i) => put(r, i + 1, h, { bold: true, fill: 'D9E1F2', align: 'center' }));
    ws.getRow(r).height = 40;
    const first = ++r;
    g.rows.forEach((x, n) => {
      const used = Math.round(x.used12 * 100) / 100;
      const hot = x.urgent ? 'FFE699' : undefined;
      const cells = [
        [n + 1, 'center'], [x.code, 'center'], [x.name, 'left'], [x.lot, 'center'], [planDate(x.exp), 'center', null, hot], [x.days, 'center', '#,##0', hot],
        [x.qty, 'right', qtyFmt(x.qty, x.unit)], [used, 'right', numFmtOf(used)], [lastUseText(x), 'center'], [leftUnits(x), 'right', qtyFmt(leftUnits(x), x.unit)],
        [x.leftValue ?? 'ไม่มีราคา', 'right', FMT_BAHT], [x.company, 'left'], [x.policy, 'left'], [todoText(x), 'left'],
      ];
      cells.forEach(([v, align, fmt, fill], i) => put(r, i + 1, v, { align, fmt, fill }));
      ws.getRow(r).height = 20 * Math.max(1, linesOf(x.name, WIDTH[2]), linesOf(x.lot, WIDTH[3]), linesOf(x.company, WIDTH[11]), linesOf(x.policy, WIDTH[12]), linesOf(todoText(x), WIDTH[13])) + 3;
      r++;
    });
    for (let c = 1; c <= LAST; c++) put(r, c, null, { bold: true, fill: 'F2F2F2' });
    put(r, 3, 'รวม', { bold: true, fill: 'F2F2F2' });
    put(r, 11, { formula: `SUM(K${first}:K${r - 1})`, result: g.value }, { bold: true, fill: 'F2F2F2', align: 'right', fmt: FMT_BAHT });
    r += 2;
  });
  for (const x of [...PLAN_EXPLAIN, 'ช่องสีเหลือง = ด่วน']) line(r++, x, { size: 13, color: '595959' });
  ws.pageSetup.printArea = `A1:N${r - 1}`;

  const buf = await wb.xlsx.writeBuffer();
  return { blob: new Blob([buf], { type: XLSX_MIME }), fileName: `ยาต้องเปลี่ยนคืนบริษัท_${plan.asOf.replace(/\//g, '.')}.xlsx`, lots: plan.totals.lots };
}
