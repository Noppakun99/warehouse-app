// พิมพ์ PDF + ส่งออก Excel ของหน้ายาไม่เคลื่อนไหว (DeadStockApp)
// ทั้งสองช่องทางรับ rows ชุดเดียวกับรายการที่แสดงบนจอ (ตัวกรองชิป/ชนิด/คำค้น) → ตัวเลขตรงกับจอ (Critical Rule #6)
// UI helper (ใช้ openPrintView + exportSheetsToExcel ที่แตะ DOM/audit) — ไม่ใช่ pure module
import { openPrintView } from './openPrintView';
import { exportSheetsToExcel } from './exportExcel';
import { returnPolicyLabel, unitLabel } from './drugProfile';
import { ymThai, typeOf, REPORT_MONTHS } from './deadStock';

export const PTC_OK = 'เสนอพิจารณาออกได้';
const HOSPITAL_NAME = 'โรงพยาบาลประชาธิปัตย์';
const NOTE = 'ไม่นับเป็นการใช้: เบิกเพิ่มจากความผิดพลาด · เบิกยาหมดอายุ · เบิกเพื่อแลกเปลี่ยนคืน · คืนยา · ให้ รพ.อื่น/บริษัทยืม — ยาที่ไม่เคยเบิกนับจากเดือนรับเข้าครั้งแรก · มูลค่า = คงเหลือ × ราคา/หน่วยใน Master (นำเข้าล่าสุด)';

const pad = (n) => String(n).padStart(2, '0');
const fmtThaiDate = (d) => (d ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear() + 543}` : '-');
const fmtIsoThai = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : '-';
};
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const baht = (n) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nowThai = () => { const d = new Date(); return `${fmtThaiDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())} น.`; };

const tierText = (r) => (r.tier === 'report' ? `แจ้งหัวหน้า (ไม่มีเบิก ≥${REPORT_MONTHS} เดือน)` : 'เฝ้าดู');
const idleSince = (r) => (r.neverUsed ? `ไม่เคยเบิก · รับเข้า ${ymThai(r.firstReceiveYm)}` : `เบิกล่าสุด ${ymThai(r.lastUseYm)}`);
const suggestionText = (r) => String(r.suggestion || '').replace(/\d{4}-\d{2}-\d{2}/g, fmtIsoThai);
// ป้ายเดียวกับ OfferPills บนจอ
const offerTags = (r) => [
  r.returnableLots > 0 && `คืนบริษัทได้ ${r.returnableLots} lot`,
  r.ptc === PTC_OK && 'เสนอ PTC ออกได้',
  r.excluded && 'ตัดออกจากบัญชีแล้ว',
  r.allSupported && 'ยาสนับสนุน',
].filter(Boolean);
// ข้อความเดียวกับ PolicyCell บนจอ
const lotPolicyText = (l) => {
  if (l.supported) return `${l.itemType || 'ยาสนับสนุน'} — คืนบริษัทไม่ได้`;
  const label = returnPolicyLabel(l.policy);
  if (!label) return '';
  return label.dateLabel ? `${label.text} · ${label.dateLabel} ${fmtThaiDate(label.date)}` : label.text;
};
const lotCompany = (l) => l.policy?.company || l.supplier || 'ไม่ทราบบริษัท';
const sumValue = (a) => a.reduce((s, r) => s + r.value, 0);

/**
 * @param {object[]} rows  รายการที่แสดงบนจอ (shown)
 * @param {{ filterNote: string, asOfYm: string, printedBy?: string }} opts
 */
export function printDeadStock(rows, { filterNote, asOfYm, printedBy = '' }) {
  const total = sumValue(rows);
  const returnable = rows.filter(r => r.returnableLots > 0).length;
  const ptcOk = rows.filter(r => r.ptc === PTC_OK).length;
  const lotCount = rows.reduce((s, r) => s + r.lots.length, 0);

  const body = rows.length === 0
    ? '<tr><td class="c empty" colspan="6">ไม่มีรายการ</td></tr>'
    : rows.map((r, i) => {
      const meta = [r.code || '-', typeOf(r), r.ven && `VEN ${r.ven}`, r.locations.length && `ที่เก็บ ${r.locations.join(', ')}`].filter(Boolean).join(' · ');
      const lots = r.lots.map(l => `<div class="lot"><b>${esc(l.lot || '-')}</b> · หมดอายุ ${esc(fmtThaiDate(l.expDate))} · ${esc(num(l.qty))} ${esc(unitLabel(l.unit))}${l.location ? ` · ${esc(l.location)}` : ''}<span class="sm">${esc(lotCompany(l))}${lotPolicyText(l) ? ` — ${esc(lotPolicyText(l))}` : ''}</span></div>`).join('');
      const tags = offerTags(r).map(t => `<span class="tag">${esc(t)}</span>`).join(' ');
      return `<tr>
<td class="c">${i + 1}</td>
<td><span class="name">${esc(r.name)}</span><span class="sm">${esc(meta)}</span></td>
<td class="c"><b class="${r.tier === 'report' ? 'red' : 'amber'}">${r.idleMonths} เดือน</b><span class="sm">${esc(idleSince(r))}</span></td>
<td>${lots}</td>
<td class="r"><b>${baht(r.value)}</b></td>
<td>${tags ? `<div>${tags}</div>` : ''}<span class="sug">${esc(suggestionText(r))}</span><span class="sm">PTC: ${esc(r.ptc || '-')}</span></td>
</tr>`;
    }).join('');

  const title = 'รายงานยาไม่เคลื่อนไหว';
  const html = `<!DOCTYPE html><html lang="th"><head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Sarabun', sans-serif; font-size: 13px; color: #1e293b; background: #fff; padding: 14px 20px 16px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @page { size: A4 landscape; margin: 8mm; }
  .page { width: 281mm; max-width: 100%; margin: 0 auto; }
  .h-row { text-align: center; border-bottom: 2px solid #1e293b; padding-bottom: 6px; margin-bottom: 8px; }
  h1 { font-size: 20px; font-weight: 700; }
  .sub { font-size: 12.5px; color: #334155; font-weight: 600; margin-top: 2px; }
  .sum { display: flex; flex-wrap: wrap; gap: 4px 22px; border: 1px solid #000; border-radius: 6px; padding: 6px 10px; margin-bottom: 8px; }
  .sum .note { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th { background: #e2e8f0; font-weight: 700; padding: 6px 5px; border: 1px solid #000; font-size: 12.5px; }
  td { padding: 5px 6px; border: 1px solid #64748b; vertical-align: top; line-height: 1.35; overflow-wrap: anywhere; }
  td.c { text-align: center; } td.r { text-align: right; white-space: nowrap; }
  col.w-no { width: 36px; } col.w-idle { width: 112px; } col.w-lot { width: 300px; } col.w-val { width: 96px; } col.w-sug { width: 230px; }
  .name { font-weight: 700; font-size: 13.5px; }
  .sm { display: block; font-size: 11.5px; color: #475569; margin-top: 1px; }
  .lot + .lot { border-top: 1px dashed #cbd5e1; margin-top: 3px; padding-top: 3px; }
  .red { color: #b91c1c; } .amber { color: #b45309; }
  .tag { display: inline-block; font-size: 11.5px; font-weight: 600; border: 1px solid #64748b; border-radius: 4px; padding: 0 5px; margin: 0 2px 2px 0; }
  .sug { display: block; }
  tfoot td { font-weight: 700; background: #f1f5f9; border: 1px solid #000; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  td.empty { padding: 18px; color: #64748b; }
  .foot { font-size: 10.5px; color: #64748b; margin-top: 8px; }
  .foot .line { display: flex; justify-content: space-between; margin-top: 4px; }
  .btn { position: fixed; top: 10px; right: 12px; padding: 8px 16px; font-family: inherit; font-size: 13px;
    font-weight: 600; color: #fff; background: #0284c7; border: 0; border-radius: 8px; cursor: pointer; }
  @media print {
    body { padding: 0; }
    .btn { display: none !important; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
  }
</style></head><body>
<button class="btn" onclick="window.print()">พิมพ์ / บันทึก PDF</button>
<div class="page">
<div class="h-row">
  <h1>${esc(title)}</h1>
  <div class="sub">${esc(HOSPITAL_NAME)} · ไม่มีเบิกใช้จริงติดต่อกัน นับถึงเดือน ${esc(ymThai(asOfYm))}</div>
</div>
<div class="sum">
  <span class="note">${esc(filterNote)}</span>
  <span>รายการยา <b>${rows.length} รายการ</b> (${lotCount} lot)</span>
  <span>มูลค่าคงเหลือรวม <b>${baht(total)} บาท</b></span>
  <span>คืนบริษัทได้ <b>${returnable} รายการ</b></span>
  <span>เสนอ PTC ออกได้ <b>${ptcOk} รายการ</b></span>
</div>
<table>
  <colgroup><col class="w-no"/><col/><col class="w-idle"/><col class="w-lot"/><col class="w-val"/><col class="w-sug"/></colgroup>
  <thead><tr><th>ลำดับ</th><th>ยา</th><th>ไม่มีเบิก</th><th>Lot · หมดอายุ · คงเหลือ · บริษัท/นโยบายคืน</th><th>มูลค่า (บาท)</th><th>ทางออกที่ระบบเสนอ</th></tr></thead>
  <tbody>${body}</tbody>
  ${rows.length ? `<tfoot><tr><td colspan="4">รวม ${rows.length} รายการ · ${lotCount} lot</td><td class="r">${baht(total)}</td><td></td></tr></tfoot>` : ''}
</table>
<div class="foot">
  <div>${esc(NOTE)}</div>
  <div class="line"><span>${printedBy ? `ผู้พิมพ์: ${esc(printedBy)}` : ''}</span><span>พิมพ์เมื่อ ${nowThai()}</span></div>
</div>
</div>
</body></html>`;
  openPrintView(html);
}

/**
 * Excel 3 ชีท: รายการยา (1 แถว/ยา) · ราย lot · เงื่อนไขรายงาน
 * @param {object[]} rows  รายการที่แสดงบนจอ (shown)
 * @param {{ filterNote: string, asOfYm: string, auth: object }} opts
 */
export async function exportDeadStockExcel(rows, { filterNote, asOfYm, auth }) {
  const drugHeader = ['ลำดับ', 'รหัสยา', 'ชื่อยา', 'ชนิด', 'VEN', 'ที่เก็บ', 'กลุ่ม', 'ไม่มีเบิก (เดือน)', 'เบิกล่าสุด / รับเข้าครั้งแรก',
    'คงเหลือ', 'หน่วย', 'จำนวน lot', 'หมดอายุใกล้สุด', 'มูลค่าคงเหลือ (บาท)', 'คืนบริษัทได้ (lot)', 'เสนอ PTC', 'ตัดออกจากบัญชี',
    'ยาสนับสนุน', 'ทางออกที่ระบบเสนอ', 'บริษัท', 'หน่วยงานที่เคยเบิกใช้'];
  const drugRows = rows.map((r, i) => [
    i + 1, r.code || '-', r.name, typeOf(r), r.ven || '', r.locations.join(', '), tierText(r), r.idleMonths, idleSince(r),
    r.mixedUnits ? '' : round2(r.qty), r.mixedUnits ? 'หลายหน่วย' : unitLabel(r.unit), r.lots.length, fmtThaiDate(r.nearestExp),
    round2(r.value), r.returnableLots, r.ptc || '', r.excluded ? 'ใช่' : '', r.allSupported ? 'ใช่' : '', suggestionText(r),
    r.suppliers.join(' · '),
    r.usedBy.map(u => `${u.dept} (${u.count} ครั้ง · ล่าสุด ${ymThai(u.lastYm)})`).join(' · '),
  ]);
  const total = round2(sumValue(rows));
  const drugSheet = [drugHeader, ...drugRows, ['', '', `รวม ${rows.length} รายการ`, '', '', '', '', '', '', '', '', rows.reduce((s, r) => s + r.lots.length, 0), '', total]];

  const lotHeader = ['ลำดับ', 'รหัสยา', 'ชื่อยา', 'ชนิด', 'กลุ่ม', 'ไม่มีเบิก (เดือน)', 'Lot', 'หมดอายุ', 'ที่เก็บ', 'คงเหลือ', 'หน่วย',
    'มูลค่า (บาท)', 'บริษัท', 'นโยบายคืนบริษัท'];
  let n = 0;
  const lotRows = rows.flatMap(r => r.lots.map(l => [
    ++n, r.code || '-', r.name, typeOf(r), tierText(r), r.idleMonths, l.lot || '-', fmtThaiDate(l.expDate), l.location || '',
    round2(l.qty), unitLabel(l.unit), round2(l.value), lotCompany(l), lotPolicyText(l),
  ]));
  const lotSheet = [lotHeader, ...lotRows, ['', '', `รวม ${n} lot`, '', '', '', '', '', '', '', '', total]];

  const infoSheet = [
    ['รายงานยาไม่เคลื่อนไหว', HOSPITAL_NAME],
    ['นับถึงเดือน', ymThai(asOfYm)],
    ['ตัวกรองที่ใช้', filterNote],
    ['จำนวนรายการ', rows.length],
    ['มูลค่าคงเหลือรวม (บาท)', total],
    ['ส่งออกเมื่อ', nowThai()],
    ['หมายเหตุ', NOTE],
  ];

  const d = new Date();
  const fileName = `ยาไม่เคลื่อนไหว_${d.getFullYear() + 543}${pad(d.getMonth() + 1)}${pad(d.getDate())}.xlsx`;
  await exportSheetsToExcel([
    { name: 'รายการยา', rows: drugSheet, cols: [6, 10, 36, 12, 6, 14, 26, 10, 24, 10, 12, 8, 12, 14, 10, 24, 10, 10, 48, 36, 60] },
    { name: 'ราย lot', rows: lotSheet, cols: [6, 10, 36, 12, 26, 10, 16, 12, 12, 10, 12, 14, 36, 40] },
    { name: 'เงื่อนไขรายงาน', rows: infoSheet, cols: [22, 100] },
  ], fileName, auth, { tableName: 'dead_stock', details: { filter: filterNote, as_of: asOfYm, drug_count: rows.length, total_value: total } });
}
