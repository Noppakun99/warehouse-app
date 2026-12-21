// รายงาน 5 แฟ้ม DMSIC แบบพิมพ์/PDF (แฟ้มที่เลือกในโมดอล) — แถวเดียวกับไฟล์ส่ง ลำดับเดียวกัน แต่หัวไทย + วันที่ พ.ศ.
// ฟิลด์ที่ทุกแถวเท่ากันโดยนิยาม (รหัส รพ. · งวด · วันที่คงคลัง) อยู่หัวกระดาษแทนคอลัมน์ · ไม่ใช่ไฟล์ส่ง DMSIC
import { DMSIC_COLS, HOSP_CODE, dmsicTotals } from './dmsicReport.js';
import { buildPaginatedHtml, escHtml as esc } from './paginatedPrint.js';

const TITLE = { INVENTORY: 'แฟ้ม 5 คงคลัง (INVENTORY)', DISTRIBUTION: 'แฟ้ม 4 การจ่าย (DISTRIBUTION)', RECEIPT: 'แฟ้ม 3 รับยา (RECEIPT)' };
const IN_HEAD = new Set(['HOSP_CODE', 'DATE_SEND', 'PERIOD_RPT', 'DATE_ONHAND', 'VENDOR_TAX_ID']); // เลขภาษีอยู่ใต้ชื่อบริษัท

const num = (d) => (v) => (v === '' || v == null ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: 4 }));
const money = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (v) => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(v ?? '')); return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : String(v ?? ''); };
// [หัวคอลัมน์, ความกว้าง (มม. ที่แฟ้ม 3 ซึ่งคอลัมน์มากสุด — แฟ้มอื่นขยายตามสัดส่วน), class, ตัวแปลงค่า] · k = ห้ามตัดบรรทัด
const COL = {
  WORKING_CODE: ['รหัสยา', 14, 'c k'], TRADE_NAME: ['ชื่อการค้า', 42, ''], TPUID: ['TPU', 12.5, 'c k'],
  VENDOR_NAME: ['บริษัท / เลขผู้เสียภาษี', 34, ''],
  QTY_ONHAND: ['คงเหลือ', 11, 'r', num(0)], QTY_DIS: ['จำนวนจ่าย', 12, 'r', num(0)], QTY_RCV: ['จำนวนรับ', 9, 'r', num(0)],
  PACK_SIZE: ['ขนาดบรรจุ', 9, 'r', num(0)], BASE_UNIT: ['หน่วย', 14, 'c'], PACK_COST: ['ราคาต่อแพ็ค', 13, 'r', num(2)],
  VALUE_ONHAND: ['มูลค่า', 19, 'r', money], VALUE: ['มูลค่า', 19, 'r', money], TOTAL_VALUE: ['มูลค่า', 19, 'r', money],
  LOT_NO: ['Lot', 17, 'c'], EXPIRE_DATE: ['หมดอายุ', 16.5, 'c k', date], DATE_RCV: ['วันที่รับ', 16.5, 'c k', date],
  RCV_NO: ['เลขที่บิล', 21, 'c'], PO_NO: ['เลข PO', 18.5, 'c k'], CNT_NO: ['เลขสัญญา', 12, 'c'],
  BUY_METHOD_ID: ['วิธีซื้อ', 7, 'c'], CO_PURCHASE_ID: ['ซื้อร่วม', 7, 'c'], RCV_FLAG: ['ชนิดรับ', 7, 'c'],
  DIS_DEPT_GROUP: ['กลุ่มหน่วยเบิก', 14, 'c'],
};
const VALUE_COLS = new Set(['VALUE_ONHAND', 'VALUE', 'TOTAL_VALUE']);
const LEGEND = {
  DISTRIBUTION: 'กลุ่มหน่วยเบิก: 1 ผู้ป่วยนอก+ใน · 2 ผู้ป่วยนอก · 3 ผู้ป่วยใน · 4 อื่นๆ ใน รพ. · 5 รพ.สต. ในเครือข่าย · 6 รพ.สต. ที่ถ่ายโอน · 9 นอก รพ.',
  RECEIPT: 'ชนิดรับ: 1 ซื้อ · 2 ชดเชย/บริจาค/ของแถม · 4 ยืม-คืน · 9 อื่นๆ',
};

const CSS = `
body { font-size: 13px; }
.h1 { font-size: 17px; font-weight: 700; text-align: center; } .h2 { text-align: center; } .lg { font-size: 11.5px; text-align: center; color: #333; }
.cont b { font-size: 13px; } .cont span { font-size: 12px; } .cont { margin-bottom: 3px; padding-bottom: 1px; }
table.grid th { font-size: 10.5px; padding: 2px 1px; white-space: normal; }
table.grid td { font-size: 10.5px; padding: 1px 2px; line-height: 1.3; }
table.grid td.r, table.grid td.k { white-space: nowrap; overflow-wrap: normal; } table.grid tr.tot td { font-weight: 700; background: #f1f5f9; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`;

export function buildDmsicReportHtml({ file, periodText, rows, hospitalName = '', autoPrint = true }) {
  const list = rows || [];
  // คอลัมน์ที่ว่างทุกแถว (เลขสัญญา) ไม่พิมพ์ · จัดซื้อร่วมเป็นค่าเดียวทุกแถว → บอกในหัวกระดาษ
  const coPurchase = file === 'RECEIPT' ? [...new Set(list.map(r => r.CO_PURCHASE_ID))] : [];
  const cols = DMSIC_COLS[file].filter(c => !IN_HEAD.has(c) && !(c === 'CO_PURCHASE_ID' && coPurchase.length === 1) && list.some(r => String(r[c] ?? '') !== ''));
  const t = dmsicTotals(file, list);
  const mm = (c) => (c === 'TRADE_NAME' && file !== 'RECEIPT' ? 78 : COL[c][1]); // แฟ้ม 4/5 คอลัมน์น้อย ให้ชื่อยากว้าง แถวเตี้ยลง
  const total = cols.reduce((s, c) => s + mm(c), 7);
  const w = (x) => `<col style="width:${(x / total * 100).toFixed(3)}%">`;
  const table = `<colgroup>${w(7)}${cols.map(c => w(mm(c))).join('')}</colgroup><thead><tr><th>แถว</th>${cols.map(c => `<th>${COL[c][0]}</th>`).join('')}</tr></thead>`;
  const body = list.map((r, i) => `<tr><td class="c">${i + 1}</td>${cols.map(c => {
    const [, , cls, fmt] = COL[c];
    const tax = c === 'VENDOR_NAME' && r.VENDOR_TAX_ID ? `<br>${esc(r.VENDOR_TAX_ID)}` : '';
    return `<td class="${cls}">${esc(fmt ? fmt(r[c]) : r[c])}${tax}</td>`;
  }).join('')}</tr>`);
  const at = cols.findIndex(c => VALUE_COLS.has(c));
  body.push(`<tr class="tot"><td colspan="${at + 1}">รวม ${t.rows.toLocaleString('en-US')} แถว · ${t.codes.toLocaleString('en-US')} รหัสยา</td><td class="r">${money(t.value)}</td>${'<td></td>'.repeat(cols.length - at - 1)}</tr>`);
  const title = `รายงาน 5 แฟ้ม ${TITLE[file]} งวด ${periodText}`;
  const onhand = file === 'INVENTORY' && list[0]?.DATE_ONHAND ? ` · คงคลัง ณ ${date(list[0].DATE_ONHAND)}` : '';
  return buildPaginatedHtml({
    title: esc(title), css: CSS, landscape: true, autoPrint, table, rows: body, keepRows: 1,
    firstHead: `<div class="h1">${esc(title)}</div><div class="h2">${esc(hospitalName)} · รหัสหน่วยงาน ${HOSP_CODE}${onhand} · มูลค่ารวม ${money(t.value)} บาท · ไม่พบรหัส TPU (99) ${t.tpu99} แถว</div>${LEGEND[file] ? `<div class="lg">${LEGEND[file]}${coPurchase.length === 1 ? ` · จัดซื้อร่วม = ${esc(coPurchase[0])} ทุกแถว` : ''}</div>` : ''}`,
    contHead: `<div class="cont"><b>${esc(title)}</b><span>${esc(hospitalName)}</span></div>`,
  });
}
