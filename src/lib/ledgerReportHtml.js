// แบบรายงานผลการตรวจสอบพัสดุ แบบพิมพ์/PDF (คู่กับ ledgerReportXlsx.js) — หน้าตาตามฉบับ PDF ที่ส่งบัญชีจริง พ.ย.69
// ต่างจาก Excel ที่ส่งออก: กรรมการ 3 คนเซ็นท้ายกระดาษทุกหน้า ยกเว้นหน้าสุดท้ายของแต่ละชุดที่มีช่องเซ็นครบ 7 คน
// pure — คืน HTML ส่งเข้า openPrintView
import { REPORT_META, REPORT_COLORS as CL, reportHeader, normalizeSignInfo, orDots } from './ledgerReport.js';
import { buildPaginatedHtml, escHtml as esc } from './paginatedPrint.js';

// ความกว้างคอลัมน์ (มม. — รวม 277 = A4 แนวนอนหักขอบ) · รหัส 8 ตัวต้องอยู่บรรทัดเดียว ไม่งั้นแถวสูงเท่าตัว ได้แค่ 15 แถว/หน้า
const WIDTHS = [16, 58, 17, 17, 14.5, 21.5, 14, 14, 20.5, 15, 14, 20.5, 14, 21];
const TOTAL_W = WIDTHS.reduce((a, b) => a + b, 0);

const CSS = `
body { font-size: 14px; }
.doc { text-align: right; font-family: Tahoma, sans-serif; font-size: 19px; font-weight: 700; color: #${CL.doc}; padding-right: 32mm; }
.h1, .h2, .h3 { text-align: center; font-weight: 700; }
.h1 { font-size: 16px; color: #${CL.title}; } .h2 { font-size: 14.5px; color: #${CL.title}; margin: 3px 0; } .h3 { font-size: 14px; }
table.grid th { background: #fff; font-size: 12.5px; padding: 1px 2px; line-height: 1.3; vertical-align: top; }
table.grid th.m { vertical-align: middle; } table.grid th.s { font-size: 11px; } table.grid th b { color: #${CL.headRed}; font-weight: 700; }
table.grid td { font-size: 12px; padding: 1px 3px; vertical-align: middle; }
table.grid td.r, table.grid td.k { white-space: nowrap; overflow-wrap: normal; }
table.grid td.v { background: #${CL.value}; } table.grid tr.tot td { font-weight: 700; } table.grid tr.tot td.v { background: #${CL.total}; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.psign { flex: none; display: flex; justify-content: space-between; padding: 7mm 2mm 0; font-size: 13px; }
.sg { display: grid; grid-template-columns: auto auto; column-gap: 2mm; line-height: 1.55; font-size: 13px; }
.sg .n { grid-column: 1; text-align: center; white-space: pre-wrap; }
.check { margin: 4mm 0 0 12mm; white-space: pre-wrap; font-size: 13px; } .com { margin: 5mm 0 0 12mm; font-size: 13px; }
.signs { display: grid; grid-template-columns: repeat(3, auto); justify-content: space-between; padding: 0 4mm; margin-top: 11mm; }
.signs.one { grid-template-columns: auto; justify-content: center; }
.com + .signs { margin-top: 7mm; }
`;

const isZero = (x) => Math.abs(x) < 0.005;
const val = (x) => (isZero(x) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const qty = (x) => (isZero(x) ? '-' : Math.abs(x - Math.round(x)) < 1e-9 ? Math.round(x).toLocaleString('en-US') : val(x));
const price = (x) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const td = (cls, x) => `<td class="${cls}">${x}</td>`;

function tableHead(h) {
  const th = (cls, ...lines) => `<th class="${cls}">${lines.join('<br>')}</th>`;
  return `<colgroup>${WIDTHS.map(w => `<col style="width:${(w / TOTAL_W * 100).toFixed(3)}%">`).join('')}</colgroup><thead><tr>`
    + th('m', 'รหัสวัสดุ') + th('m', 'รายการ') + th('m', 'หน่วยนับ')
    + th('s', 'ยอดคงเหลือ', 'ยกมา', h.carryDate) + th('', 'ราคาต่อ', 'หน่วย') + th('', 'ราคารวมวัสดุ', '<b>คงเหลือยกมา</b>', '(1)')
    + th('', 'จัดซื้อ', '(จำนวน)') + th('', 'ราคา', 'ต่อหน่วย') + th('', 'รวมราคาวัสดุ', '<b>จัดซื้อ</b>', '(2)')
    + th('', 'วัสดุใช้ไป', '(จำนวน)') + th('', 'ราคา', 'ต่อหน่วย') + th('', 'ราคารวมวัสดุ', '<b>ใช้ไป</b>', '(3)')
    + th('', 'คงเหลือ', '(จำนวน)') + th('', 'ราคารวม', 'คงเหลือ', '(4)')
    + '</tr></thead>';
}

function row(ln) {
  const [q1, q2, q3, q4] = ln.q;
  const [v1, v2, v3] = ln.v;
  const p = td('r', price(ln.price));
  return '<tr>' + td('c k', ln.cont ? '' : esc(ln.code)) + td('', ln.cont ? '(ต่างราคา)' : esc(ln.name)) + td('c', esc(ln.unit))
    + td('r', qty(q1)) + p + td('r v', val(v1)) + td('r', qty(q2)) + p + td('r v', val(v2))
    + td('r', qty(q3)) + p + td('r v', val(v3)) + td('r', qty(q4)) + td('r v', val(v1 + v2 - v3)) + '</tr>';
}

function totalRow(part) {
  const t = part.totals;
  const gap = '<td></td><td></td>';
  return `<tr class="tot"><td class="c" colspan="3">ยอดรวมสุทธิ (${part.lineCount} บรรทัด · ${part.codeCount} รายการ)</td>${gap}`
    + td('r v', val(t[0])) + gap + td('r v', val(t[1])) + gap + td('r v', val(t[2])) + '<td></td>' + td('r v', val(t[0] + t[1] - t[2])) + '</tr>';
}

// signInfo = ผู้ลงนาม/รหัสศูนย์ต้นทุนที่กรอกไว้ (app_setting) · ว่าง = เส้นจุดให้เขียนมือ
export function buildLedgerReportHtml(report, period, signInfo, { autoPrint = true } = {}) {
  const { costCenter, signers } = normalizeSignInfo(signInfo);
  const h = reportHeader(period, costCenter);
  const rowsOf = [...new Set(REPORT_META.signers.map(s => s.row))].map(r => REPORT_META.signers.filter(s => s.row === r));
  const [preparers, committee, approver] = rowsOf;
  const block = (s, withTitle = true) => `<div class="sg"><span>${REPORT_META.signLine}</span><span>${esc(s.role)}</span>`
    + `<span class="n">(${esc(orDots(signers[s.role].name))})</span>`
    + (withTitle ? `<span class="n">${esc(orDots(signers[s.role].title))}</span>` : '') + '</div>';
  const tail = `<div class="check">${esc(REPORT_META.checkText)}</div>`
    + `<div class="signs">${preparers.map(s => block(s)).join('')}</div>`
    + `<div class="com">${esc(REPORT_META.committeeText)}</div>`
    + `<div class="signs">${committee.map(s => block(s)).join('')}</div>`
    + `<div class="signs one">${approver.map(s => block(s)).join('')}</div>`;
  const table = tableHead(h);
  const pageSign = committee.map(s => block(s, false)).join('');
  const parts = ['drug', 'non'].filter(k => report[k].lines.length).map(k => ({
    firstHead: `<div class="doc">${REPORT_META.docNo}</div><div class="h1">${esc(h.title)}</div><div class="h2">${esc(h.orgLine)}</div><div class="h3">${esc(h.typeLine(k))}</div>`,
    contHead: '', table, rows: [...report[k].lines.map(row), totalRow(report[k])], tail, pageSign, keepRows: 3,
  }));
  return buildPaginatedHtml({ title: esc(h.fileName.replace(/\.xlsx$/, '')), css: CSS, landscape: true, parts, autoPrint });
}
