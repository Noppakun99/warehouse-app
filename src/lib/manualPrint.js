// พิมพ์หน้า "คู่มือและตารางงาน" (ManualApp) เฉพาะแถบที่เปิดอยู่ — กางทุกหัวข้อในกระดาษ (user ตัดสิน 25/11/2569)
// UI helper: build HTML แล้วส่งให้ openPrintView (กล่องเลือก [พิมพ์][บันทึก PDF]) — ไม่ใช่ pure module
import { openPrintView } from './openPrintView';
import { manualFor } from './appManual';
import { WORKFLOW_PHASES, WORKFLOW_KINDS, WORKFLOW_SYSTEMS, WORKFLOW_VERSION } from './warehouseWorkflow';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const multiline = (v) => esc((v && String(v).trim()) || '-').replace(/\n/g, '<br>');

function page(title, sub, body, { landscape = false, printedBy = '' } = {}) {
  const printedAt = new Date().toLocaleString('th-TH', { dateStyle: 'long', timeStyle: 'short' });
  return `<!DOCTYPE html><html lang="th"><head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Sarabun', sans-serif; font-size: 13px; color: #1e293b; background: #fff; padding: 12px 16px; line-height: 1.45; }
  @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 10mm; }
  .h-row { text-align: center; border-bottom: 2px solid #1e293b; padding-bottom: 6px; margin-bottom: 10px; }
  h1 { font-size: 19px; font-weight: 700; }
  .sub { font-size: 12.5px; color: #334155; font-weight: 600; margin-top: 2px; }
  h2 { font-size: 15.5px; font-weight: 700; margin: 14px 0 6px; padding: 4px 8px; background: #e2e8f0; border-left: 4px solid #0369a1; }
  h3 { font-size: 14px; font-weight: 700; }
  .sec { padding: 6px 0 8px; border-bottom: 1px dashed #cbd5e1; break-inside: avoid; page-break-inside: avoid; }
  .sum { color: #475569; margin-top: 1px; }
  ol { margin: 4px 0 0 22px; }
  li { margin-top: 2px; }
  .note { margin-top: 5px; border: 1px solid #d97706; border-radius: 4px; padding: 3px 8px; background: #fffbeb; }
  .note p + p { margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th { background: #f1f5f9; font-weight: 700; padding: 4px 6px; border: 1px solid #000; text-align: left; }
  td { padding: 4px 6px; border: 1px solid #94a3b8; vertical-align: top; }
  .phase { margin-top: 10px; break-inside: avoid; page-break-inside: avoid; }
  .phase h2 { margin-top: 0; border-left-color: #0f766e; }
  .step { padding: 4px 0 4px 10px; border-left: 3px solid #0284c7; margin: 4px 0; }
  .step.notify { border-left-color: #7c3aed; }
  .step.decision { border-left-color: #d97706; border-left-style: dashed; }
  .kind { font-size: 11.5px; color: #475569; font-weight: 600; }
  .tag { display: inline-block; font-size: 11.5px; border: 1px solid #94a3b8; border-radius: 4px; padding: 0 5px; margin: 2px 4px 0 0; }
  .who { font-weight: 700; }
  .foot { margin-top: 10px; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; gap: 12px; }
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body>
<div class="h-row"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
${body}
<div class="foot"><span>โรงพยาบาลประชาธิปัตย์ · คลังยา</span><span>พิมพ์${printedBy ? `โดย ${esc(printedBy)} ` : ''}เมื่อ ${esc(printedAt)}</span></div>
</body></html>`;
}

const ROLE_LABEL = { requester: 'หน่วยงานผู้เบิก', staff: 'เจ้าหน้าที่คลัง', admin: 'ผู้ดูแลระบบ' };

export function printManualGuide(role, { printedBy = '' } = {}) {
  const groups = manualFor(role, '');
  const body = groups.map(g => `<h2>${esc(g.title)}</h2>${g.sections.map(s => `<div class="sec">
<h3>${esc(s.title)}</h3>${s.summary ? `<div class="sum">${esc(s.summary)}</div>` : ''}
${s.steps?.length ? `<ol>${s.steps.map(st => `<li>${esc(st)}</li>`).join('')}</ol>` : ''}
${s.table ? `<table><thead><tr>${s.table.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${s.table.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''}
${s.notes?.length ? `<div class="note">${s.notes.map(n => `<p>${esc(n)}</p>`).join('')}</div>` : ''}
</div>`).join('')}`).join('');
  const count = groups.reduce((n, g) => n + g.sections.length, 0);
  openPrintView(page('คู่มือการใช้แอปคลังยา', `สำหรับ${ROLE_LABEL[role] || 'ผู้ใช้'} · ${groups.length} กลุ่ม ${count} หัวข้อ`, body, { printedBy }));
}

export function printWarehouseWorkflow({ printedBy = '' } = {}) {
  const legend = Object.values(WORKFLOW_KINDS).join(' · ');
  const body = `<p class="sum">ขั้นตอนที่คลังยาปฏิบัติ ตั้งแต่วางแผนซื้อจนปิดงวด — ขั้นของหน่วยงานอื่น (อนุมัติ ออก PO ตรวจรับ) ไม่แสดง แสดงเฉพาะจุดที่คลังแจ้ง/ติดตาม · ${esc(legend)}</p>
${WORKFLOW_PHASES.map(p => `<div class="phase"><h2>${esc(p.no)}. ${esc(p.title)} <span class="kind">— ${esc(p.when)}${p.parallel ? ' · ทำคู่ขนาน ไม่มีลำดับ' : ''}</span></h2>
${p.steps.map((s, i) => `<div class="step ${esc(s.kind)}"><h3>${p.parallel ? '' : `${i + 1}. `}${esc(s.title)} <span class="kind">(${esc(WORKFLOW_KINDS[s.kind])})</span></h3>
<div>${esc(s.detail)}</div>${s.to ? `<span class="tag">แจ้ง → ${esc(s.to)}</span>` : ''}${s.tool ? `<span class="tag">${esc(s.tool)}</span>` : ''}</div>`).join('')}
</div>`).join('')}
<p class="sum" style="margin-top:8px"><b>ระบบที่ใช้:</b> ${esc(WORKFLOW_SYSTEMS)} · ${esc(WORKFLOW_VERSION)}</p>`;
  openPrintView(page('Work flow คลังยาและเวชภัณฑ์มิใช่ยา', '', body, { printedBy }));
}

export function printWorkSchedule(rows, days, { printedBy = '' } = {}) {
  const body = rows.length === 0
    ? '<p class="sum">ยังไม่มีตารางการทำงาน</p>'
    : `<table><thead><tr><th>เจ้าหน้าที่</th>${days.map(d => `<th>${esc(d.label)}</th>`).join('')}<th>หมายเหตุ</th></tr></thead><tbody>
${rows.map(r => `<tr><td><span class="who">${esc(r.person)}</span>${r.role_note ? `<div class="sum">${esc(r.role_note)}</div>` : ''}</td>${days.map(d => `<td>${multiline(r[d.key])}</td>`).join('')}<td>${multiline(r.note)}</td></tr>`).join('')}
</tbody></table>`;
  openPrintView(page('ตารางการทำงานเจ้าหน้าที่คลังยา', 'งานประจำของแต่ละคน จันทร์–ศุกร์', body, { landscape: true, printedBy }));
}
