// แบบรายงานผลการตรวจสอบพัสดุ (.xlsx 2 ชีท) จาก buildLedgerReport — หน้าตาตามไฟล์ส่งบัญชีจริง พ.ย.69
// คืน Blob อย่างเดียว (ไม่ import db/supabase) → ทดสอบใน node ได้ · exceljs โหลดตอนกดปุ่ม
// ไม่มีรูปกรรมการใน footer ทุกหน้าแบบฉบับพิมพ์ส่งจริง (exceljs ใส่รูปใน footer ไม่ได้) — ช่องเซ็นท้ายตารางหน้าสุดท้ายเท่านั้น
import { REPORT_META, REPORT_COLORS, reportHeader, normalizeSignInfo, orDots } from './ledgerReport.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const FONT = 'TH SarabunPSK';
const COLS = 'ABCDEFGHIJKLMNOP'.split('');
const WIDTHS = { A: 3, B: 9, C: 34, D: 12.14, E: 11.43, F: 10, G: 13.43, H: 9, I: 10, J: 13.43, K: 9, L: 10, M: 13.43, N: 9, O: 13.43, P: 3 };
const FMT_QTY = '#,##0;\\-#,##0;"-"';
const FMT_QTY_DEC = '#,##0.00;\\-#,##0.00;"-"';
const FMT_PRICE = '#,##0.00##';
const FMT_VALUE = '#,##0.00;\\-#,##0.00;"-"';
const THIN = { style: 'thin' };
const argb = (hex) => ({ argb: `FF${hex.toUpperCase()}` });
const solid = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: argb(hex) });
const VALUE_COLS = 'GJMO'; // ช่องมูลค่า (1)–(4)

// หัวตาราง 3 แถว (E–O) · ขนาด 14 = ช่องจำนวนที่แคบ
const HEAD_ROWS = [
  { B: 'รหัสวัสดุ', C: 'รายการ', D: 'หน่วยนับ', E: 'ยอดคงเหลือ', F: 'ราคาต่อหน่วย', G: 'ราคารวมวัสดุ', H: 'จัดซื้อ', I: 'ราคา', J: 'รวมราคาวัสดุ', K: 'วัสดุใช้ไป', L: 'ราคา', M: 'ราคารวมวัสดุ', N: 'คงเหลือ', O: 'ราคารวม' },
  { E: 'ยกมา', G: 'คงเหลือยกมา', H: '(จำนวน)', I: 'ต่อหน่วย', J: 'จัดซื้อ', K: '(จำนวน)', L: 'ต่อหน่วย', M: 'ใช้ไป', N: '(จำนวน)', O: 'คงเหลือ' },
  { G: '(1)', J: '(2)', M: '(3)', O: '(4)' },
];
const SMALL_HEAD = { 6: 'EK', 7: 'EHKN', 8: 'EK' };

// ตัวอักษรไทยที่ไม่กินที่แนวนอน (สระบน/ล่าง วรรณยุกต์)
const COMBINING = /[ัิ-ฺ็-๎]/g;
const visLen = (s) => String(s ?? '').replace(COMBINING, '').length;
// Excel ไม่ปรับความสูงแถวที่ตัดบรรทัดเองตอนเปิดไฟล์ → ประมาณจากความยาวชื่อ (C กว้าง 34 ≈ 32 ตัว เผื่อไว้ก่อน — เตี้ยไปตัวอักษรโดนตัด · D ≈ 10 ตัว)
export function lineHeight(name, unit) {
  const n = Math.max(1, Math.ceil(visLen(name) / 32), Math.ceil(visLen(unit) / 10));
  return n === 1 ? 21.4 : n === 2 ? 42 : 63;
}

const isInt = (x) => Math.abs(x - Math.round(x)) < 1e-9;

function fillSheet(ws, sheetKey, part, h, signers) {
  COLS.forEach(c => { ws.getColumn(c).width = WIDTHS[c]; });
  if (sheetKey === 'drug') ws.getColumn('E').width = 13.86; // ไฟล์จริง: ชีทยา E กว้างกว่าชีทมิใช่ยา
  const font = (size, bold = false, color = null) => ({ name: FONT, size, bold, ...(color ? { color: argb(color) } : {}) });

  ws.getRow(1).height = 25.5;
  ws.getCell('K1').value = REPORT_META.docNo;
  ws.getCell('K1').font = { name: 'Tahoma', size: 20, bold: true, color: argb(REPORT_COLORS.doc) };
  ws.getCell('K1').alignment = { horizontal: 'left' };
  [[2, h.title, 18, 42.75], [3, h.orgLine, 16, 34.5], [5, h.typeLine(sheetKey), 16, 21]].forEach(([r, text, size, ht]) => {
    ws.mergeCells(`B${r}:O${r}`);
    const cell = ws.getCell(`B${r}`);
    cell.value = text;
    cell.font = font(size, true, r === 5 ? null : REPORT_COLORS.title);
    cell.alignment = { horizontal: 'center' };
    ws.getRow(r).height = ht;
  });
  ws.getRow(4).height = 18;

  HEAD_ROWS.forEach((vals, i) => {
    const r = 6 + i;
    ws.getRow(r).height = 21;
    'BCDEFGHIJKLMNO'.split('').forEach(c => {
      const cell = ws.getCell(`${c}${r}`);
      if (vals[c] != null) cell.value = vals[c];
      cell.font = font(SMALL_HEAD[r].includes(c) ? 14 : 16, true, r === 7 && 'GJM'.includes(c) ? REPORT_COLORS.headRed : null);
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: c === 'C' || c === 'F' };
      cell.border = { left: THIN, right: THIN, ...(r === 6 ? { top: THIN } : {}), ...(r === 8 ? { bottom: THIN } : {}) };
    });
  });
  ws.getCell('E8').value = h.carryDate;
  // exceljs ใช้เส้นของช่องแรกกับทุกช่องที่รวม → ช่องที่ยาวถึงแถว 8 ต้องมีเส้นล่างที่ช่องแรก ไม่งั้นเส้นใต้หัวตารางหาย
  'BCD'.split('').forEach(c => { ws.getCell(`${c}6`).border = { left: THIN, right: THIN, top: THIN, bottom: THIN }; });
  ['B6:B8', 'C6:C8', 'D6:D8', 'F6:F7'].forEach(m => ws.mergeCells(m));

  const body = { left: THIN, right: THIN, bottom: THIN };
  let r = 9;
  for (const ln of part.lines) {
    const row = ws.getRow(r);
    row.height = lineHeight(ln.cont ? '' : ln.name, ln.unit);
    const [q1, q2, q3, q4] = ln.q;
    const [v1, v2, v3] = ln.v;
    const vals = {
      B: ln.cont ? null : (/^\d+$/.test(ln.code) ? Number(ln.code) : ln.code),
      C: ln.cont ? '(ต่างราคา)' : ln.name,
      D: ln.unit,
      E: q1, F: ln.price, G: v1, H: q2, I: ln.price, J: v2, K: q3, L: ln.price, M: v3, N: q4,
      O: { formula: `G${r}+J${r}-M${r}`, result: v1 + v2 - v3 },
    };
    COLS.forEach(c => {
      const cell = row.getCell(c);
      if (c === 'A' || c === 'P') return;
      if (vals[c] != null) cell.value = vals[c];
      cell.font = font(16);
      cell.border = body;
      const al = { vertical: 'middle' };
      if (c === 'B' || c === 'D') al.horizontal = 'center';
      if (c === 'C') al.horizontal = 'left';
      if (c === 'C' || c === 'D') al.wrapText = true;
      if ('EHKN'.includes(c)) { al.horizontal = 'right'; cell.numFmt = isInt(vals[c]) ? FMT_QTY : FMT_QTY_DEC; }
      if ('FIL'.includes(c)) cell.numFmt = FMT_PRICE;
      if (VALUE_COLS.includes(c)) { cell.numFmt = FMT_VALUE; cell.fill = solid(REPORT_COLORS.value); }
      cell.alignment = al;
    });
    r++;
  }
  const last = r - 1;
  const T = r;

  const tot = ws.getRow(T);
  tot.height = 24;
  'BCDEFGHIJKLMNO'.split('').forEach(c => {
    const cell = tot.getCell(c);
    cell.font = font(16, true);
    cell.border = { top: THIN, left: THIN, right: THIN, bottom: THIN };
    if (VALUE_COLS.includes(c)) { cell.numFmt = FMT_VALUE; cell.fill = solid(REPORT_COLORS.total); } else cell.alignment = { horizontal: 'center' };
  });
  tot.getCell('B').value = `ยอดรวมสุทธิ (${part.lineCount} บรรทัด · ${part.codeCount} รายการ)`;
  const t = part.totals;
  [['G', t[0]], ['J', t[1]], ['M', t[2]], ['O', t[0] + t[1] - t[2]]].forEach(([c, result]) => {
    tot.getCell(c).value = part.lines.length ? { formula: `SUM(${c}9:${c}${last})`, result } : 0;
  });
  ws.mergeCells(`B${T}:D${T}`);

  const END = T + 19;
  for (let i = T + 1; i <= END; i++) ws.getRow(i).height = 21;
  const put = (row, col, text, center = true) => {
    const cell = ws.getCell(`${col}${row}`);
    cell.value = text;
    cell.font = font(16);
    cell.alignment = center ? { horizontal: 'center', vertical: 'middle' } : { horizontal: 'left' };
  };
  put(T + REPORT_META.checkRow, 'C', REPORT_META.checkText, false);
  put(T + REPORT_META.committeeRow, 'C', REPORT_META.committeeText, false);
  for (const s of REPORT_META.signers) {
    put(T + s.row, s.col, `${REPORT_META.signLine}   ${s.role}`);
    put(T + s.row + 1, s.col, `(${orDots(signers[s.role].name)})${' '.repeat(s.pad)}`);
    put(T + s.row + 2, s.col, orDots(signers[s.role].title) + ' '.repeat(s.pad));
  }

  ws.pageSetup.printArea = `B1:O${END}`;
  ws.pageSetup.printTitlesRow = '6:8';
  return { totalRow: T, endRow: END };
}

// report = buildLedgerReport(rows) · period = 'YYYY-MM' · signInfo = ผู้ลงนาม/รหัสศูนย์ต้นทุนที่กรอกไว้ → { blob, fileName }
export async function buildLedgerReportXlsxBlob(report, period, signInfo) {
  const { default: ExcelJS } = await import('exceljs');
  const { costCenter, signers } = normalizeSignInfo(signInfo);
  const h = reportHeader(period, costCenter);
  const wb = new ExcelJS.Workbook();
  for (const key of ['drug', 'non']) {
    const ws = wb.addWorksheet(REPORT_META.sheets[key].name, {
      pageSetup: {
        paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.4886, right: 0.528, top: 0.4724, bottom: 1.05, header: 0.315, footer: 0.25 },
      },
    });
    fillSheet(ws, key, report[key], h, signers);
  }
  const buf = await wb.xlsx.writeBuffer();
  return { blob: new Blob([buf], { type: XLSX_MIME }), fileName: h.fileName };
}
