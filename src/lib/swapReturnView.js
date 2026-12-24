// มุมมอง popup "ยาต้องเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด" (SwapReturnPopup ใน AppRoot.jsx) — คิวข้อ 39
// pure module (ไม่ import supabase) → golden test: npm run test:swapview
// แถว = ผลของ fetchSwapReturnDue (db.js) + actionStatus/actionDate ล่าสุดที่แก้ในหน้าต่าง
import { unitLabel, qtyWithUnit } from './drugProfile.js'

// สถานะดำเนินการคืนบริษัท (ตาราง swap_return_action) — db.js re-export ตัวนี้ (ที่เดียว)
export const SWAP_ACTION_STATUS = {
  pending:   'ยังไม่ทำ',
  notified:  'แจ้งบริษัทแล้ว',
  sent:      'ส่งคืนแล้ว',
  accepted:  'บริษัทรับแล้ว',
  no_return: 'ไม่คืน',
}
// ขั้นที่กดเรียงกันในการ์ด — "ไม่คืน" แยกเป็นปุ่มท้าย (ไม่ใช่ขั้นถัดไป)
export const SWAP_ACTION_STEPS = ['pending', 'notified', 'sent', 'accepted']

// deadline/receiveDate/actionDate เก็บ ISO YYYY-MM-DD → D/M/YYYY (พ.ศ.)
export const swapFmtDeadline = (iso) => {
  if (!iso) return '-'
  const [y, m, d] = String(iso).split('T')[0].split('-').map(Number)
  return (y && m && d) ? `${d}/${m}/${y + 543}` : String(iso)
}
// exp ใน inventory เก็บ D/M/YYYY (ค.ศ.) — คนละ format กับ deadline
export const swapFmtExp = (raw) => {
  if (!raw) return '-'
  const [d, m, y] = String(raw).split('/').map(Number)
  return (d && m && y) ? `${d}/${m}/${y + 543}` : String(raw)
}
// daysToDeadline null (ไม่ใช่ overdue) = คืนได้หลังหมดอายุแบบไม่จำกัดเวลา — ไม่มีเส้นตาย
export const swapStatusText = (r) => r.status === 'overdue' ? 'พ้นกำหนดแล้ว' : r.daysToDeadline == null ? 'คืนได้แล้ว' : `เหลือ ${r.daysToDeadline} วัน`
export const swapRateText = (r) => r.avgBaseUnit ? `~${Math.round(r.avgBaseUnit).toLocaleString('en-US')} ${unitLabel(r.baseUnit) || 'หน่วย'}/เดือน` : 'ไม่มีการเบิก'
export const swapActionLabel = (status) => SWAP_ACTION_STATUS[status] || SWAP_ACTION_STATUS.pending

// กล่องนับวันซ้ายการ์ด: tone = สี · big = ตัวใหญ่ · small = บรรทัดเล็กใต้
export function swapDueBox(r) {
  const days = r.daysToDeadline
  if (r.status === 'overdue') {
    return { tone: 'rose', big: days != null ? `เลย ${Math.abs(days)} วัน` : 'พ้นกำหนดแล้ว', small: r.deadline ? `ต้องคืนภายใน ${swapFmtDeadline(r.deadline)}` : 'พ้นกำหนดคืนแล้ว' }
  }
  if (days == null) return { tone: 'sky', big: 'คืนได้แล้ว', small: 'ไม่มีกำหนดคืน' }
  return {
    tone: days <= 14 ? 'orange' : 'amber',
    big: days === 0 ? 'ครบกำหนดวันนี้' : `เหลือ ${days} วัน`,
    small: `ต้องคืนภายใน ${swapFmtDeadline(r.deadline)}`,
  }
}

// คงเหลือพอกี่วัน/เดือน (coverageDays = คงเหลือรวมทุก lot ÷ เรทเบิก/วัน)
const coverText = (days) => days < 30 ? `~${days} วัน` : `~${Math.round(days / 30)} เดือน`

// บรรทัด "ควรคืนไหม" — kind: deplete (น่าจะใช้หมดเอง) | return (ควรคืน)
// text = เหตุผลที่ใช้ทั้งในการ์ดและข้อความไลน์
export function swapNeed(r) {
  const rate = swapRateText(r)
  if (r.willDeplete) {
    return { kind: 'deplete', text: `เบิก ${rate} คงเหลือพอ ${coverText(r.coverageDays)} น่าจะใช้หมดเองก่อนกำหนด อาจไม่ต้องคืน` }
  }
  if (!r.avgBaseUnit) return { kind: 'return', text: '6 เดือนล่าสุดไม่มีการเบิก' }
  const tail = r.status === 'due' && r.daysToDeadline != null ? ' ใช้ไม่ทันก่อนกำหนดคืน' : ''
  return { kind: 'return', text: r.coverageDays != null ? `เบิก ${rate} คงเหลือพอ ${coverText(r.coverageDays)}${tail}` : `เบิก ${rate}` }
}

// 3 กลุ่มในหน้าต่าง: พ้นกำหนด · ใกล้พ้นกำหนด (เรียงวันที่ต้องคืน ไม่มีกำหนดไว้ท้าย) · น่าจะใช้หมดเอง (พับไว้ล่างสุด)
export function swapGroups(rows) {
  const overdue = rows.filter(r => r.status === 'overdue')
  const due = rows.filter(r => r.status !== 'overdue' && !r.willDeplete)
    .sort((a, b) => (a.daysToDeadline ?? Infinity) - (b.daysToDeadline ?? Infinity))
  const deplete = rows.filter(r => r.status !== 'overdue' && r.willDeplete)
  return { overdue, due, deplete }
}

// ตัวเลขบนแถบกรอง — "ใกล้พ้นกำหนด"/"ยังไม่ดำเนินการ" ไม่นับตัวที่น่าจะใช้หมดเอง (นับแล้วดูเยอะเกินจริง)
export function swapCounts(rows) {
  const g = swapGroups(rows)
  return {
    all: rows.length,
    overdue: g.overdue.length,
    due: g.due.length,
    todo: rows.filter(r => (r.actionStatus || 'pending') === 'pending' && !r.willDeplete).length,
  }
}
export const SWAP_FILTERS = ['all', 'overdue', 'due', 'todo']
export function swapKeep(r, filter) {
  if (filter === 'overdue') return r.status === 'overdue'
  if (filter === 'due') return r.status !== 'overdue' && !r.willDeplete
  if (filter === 'todo') return (r.actionStatus || 'pending') === 'pending' && !r.willDeplete
  return true
}

// ข้อความคัดลอกส่งไลน์ (รูปแบบตาม memory line-message-polite: ขึ้นต้น "ฝากพี่…" · หัวข้อ【】 ·
// เลขข้อต่อเนื่องข้ามกลุ่ม · เหตุผลลงท้าย "ครับ" ทุกข้อ) — 1 รายการไม่ใส่หัวข้อกลุ่ม
export function buildSwapLineText(rows) {
  const one = (r, n) => {
    const box = swapDueBox(r)
    const lines = [`${n}. ${r.name} (${r.code})`]
    lines.push(`   Lot ${r.lot || '-'} EXP ${swapFmtExp(r.exp)} คงเหลือ ${qtyWithUnit(r.qty, r.unit)}${r.location ? ` ที่เก็บ ${r.location}` : ''}`)
    lines.push(`   ${r.company}${r.deadline ? ` ต้องคืนภายใน ${swapFmtDeadline(r.deadline)} (${box.big})` : ' คืนได้แล้ว ไม่มีกำหนดคืน'}`)
    if (r.policyText) lines.push(`   นโยบาย: ${String(r.policyText).replace(/\s+/g, ' ').trim()}`)
    const st = r.actionStatus || 'pending'
    if (st !== 'pending') lines.push(`   ดำเนินการ: ${swapActionLabel(st)}${r.actionDate ? ` ${swapFmtDeadline(r.actionDate)}` : ''}`)
    lines.push(`   เหตุผล: ${swapNeed(r).text} ครับ`)
    return lines.join('\n')
  }
  const g = swapGroups(rows)
  const groups = [['พ้นกำหนดคืนแล้ว', g.overdue], ['ใกล้พ้นกำหนด', g.due], ['น่าจะใช้หมดเอง (แจ้งไว้ก่อน)', g.deplete]]
    .filter(([, list]) => list.length)
  let n = 0
  const withHead = rows.length > 1
  const body = groups.map(([title, list]) => (withHead ? `【${title}】\n\n` : '') + list.map(r => one(r, ++n)).join('\n\n')).join('\n\n')
  return `ฝากพี่ดำเนินการเปลี่ยน/คืนบริษัท ตามรายการด้านล่างนี้ครับ\n\n${body}`
}

// กระดาษ A4 แนวนอน 9 คอลัมน์ + ช่องหมายเหตุเขียนมือ + ช่องเซ็นผู้จัดทำ/หัวหน้า — ส่งเข้า openPrintView (Rule #4)
export function buildSwapPrintHtml(rows, todayIso) {
  const esc = (s) => String(s ?? '-').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const c = swapCounts(rows)
  const g = swapGroups(rows)
  const section = (title, list, tone) => !list.length ? '' : `
    <h2 style="color:${tone}">${title} (${list.length})</h2>
    <table><thead><tr>
      <th style="width:12%">ต้องคืนภายใน</th><th>ยา</th><th style="width:11%">Lot / EXP</th><th style="width:6%">ที่เก็บ</th>
      <th style="width:10%" class="r">คงเหลือ</th><th style="width:15%">บริษัท</th><th style="width:9%" class="r">เบิก/เดือน</th>
      <th style="width:10%">ดำเนินการ</th><th style="width:12%">หมายเหตุ</th>
    </tr></thead><tbody>
    ${list.map(r => {
      const st = r.actionStatus || 'pending'
      return `<tr>
      <td><b>${esc(r.deadline ? swapFmtDeadline(r.deadline) : 'ไม่มีกำหนด')}</b><br>${esc(swapDueBox(r).big)}</td>
      <td><b>${esc(r.name)}</b><br><span class="mute">${esc(r.code)}${r.policyText ? ` · ${esc(r.policyText)}` : ''}</span></td>
      <td>${esc(r.lot)}<br>${esc(swapFmtExp(r.exp))}</td>
      <td>${esc(r.location)}</td>
      <td class="r">${esc(qtyWithUnit(r.qty, r.unit))}</td>
      <td>${esc(r.company)}</td>
      <td class="r">${esc(swapRateText(r))}</td>
      <td>${esc(swapActionLabel(st))}${r.actionDate ? `<br>${esc(swapFmtDeadline(r.actionDate))}` : ''}</td>
      <td></td>
    </tr>`
    }).join('')}
    </tbody></table>`
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8">
    <title>ยาต้องเปลี่ยนคืนบริษัท_${esc(swapFmtDeadline(todayIso).replace(/\//g, '-'))}</title>
    <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet">
    <style>
      @page{size:A4 landscape;margin:10mm}
      *{font-family:'Sarabun',sans-serif;box-sizing:border-box}
      body{margin:0;color:#1e293b}
      .head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1e293b;padding-bottom:6px}
      h1{font-size:18px;margin:0}
      .sub{color:#475569;font-size:12px;margin:0}
      h2{font-size:14px;margin:14px 0 4px}
      table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:6px}
      th,td{border:1px solid #cbd5e1;padding:4px 6px;text-align:left;vertical-align:top}
      th{background:#f1f5f9;font-weight:700}
      tr{page-break-inside:avoid}
      .r{text-align:right}
      .mute{color:#64748b;font-size:10px}
      .sig{display:flex;justify-content:space-around;margin-top:36px;font-size:12px;text-align:center;page-break-inside:avoid}
    </style></head><body>
    <div class="head">
      <div><h1>ยาต้องเปลี่ยน/คืนบริษัทก่อนพ้นกำหนด</h1><p class="sub">คลังยา · ข้อมูล ณ ${esc(swapFmtDeadline(todayIso))}</p></div>
      <p class="sub">ทั้งหมด <b>${c.all}</b> · พ้นกำหนด <b style="color:#be123c">${c.overdue}</b> · ใกล้พ้นกำหนด <b style="color:#b45309">${c.due}</b> · ยังไม่ดำเนินการ <b>${c.todo}</b></p>
    </div>
    ${section('พ้นกำหนดคืนแล้ว', g.overdue, '#be123c')}
    ${section('ใกล้พ้นกำหนด', g.due, '#b45309')}
    ${section('น่าจะใช้หมดเองก่อนกำหนด (อาจไม่ต้องคืน)', g.deplete, '#475569')}
    <div class="sig">
      <div>ลงชื่อ ...................................... ผู้จัดทำ<br>วันที่ ........./........./.........</div>
      <div>ลงชื่อ ...................................... หัวหน้า<br>วันที่ ........./........./.........</div>
    </div>
    <script>window.onload=function(){window.print()}</script>
    </body></html>`
}
