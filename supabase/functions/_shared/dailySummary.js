// dailySummary.js — logic ล้วนของบอทไลน์ OA "คลังยา" (Edge Function expiry-alert channel summary/requisition)
// ไม่มี I/O — Deno import ได้ + golden test ด้วย node: src/lib/dailySummary.test.js (npm run test:dailysummary)
//
// สรุปรายวัน (user ตั้ง 09/12/2569): ยอดรวม + เฉพาะที่ "เปลี่ยนตั้งแต่สรุปครั้งก่อน" — รายการเต็มดูในแอป
// ยอดครั้งก่อน (snapshot) เก็บใน audit_logs.details ของแถว line_daily_summary ที่ส่งสำเร็จ (ไม่สร้างตาราง — ADR-0016)
//   snapshot = { stages: { "<code>|<lot>|<exp YYYY-MM-DD>": stage }, instock: [code], returnDue: { "<code>|<lot>": 'due'|'overdue' } }

/** ขั้นอายุคงเหลือ — ร้ายแรงสุดก่อน */
export const STAGE_DAYS = [30, 90, 180, 365]

/** วันคงเหลือ → 'expired' | 30 | 90 | 180 | 365 | null (เกิน 365 = ไม่อยู่ในเกณฑ์) */
export function stageOf(daysLeft) {
  if (daysLeft < 0) return 'expired'
  for (const s of STAGE_DAYS) if (daysLeft <= s) return s
  return null
}

/** เลขน้อย = ร้ายแรงกว่า · ไม่รู้จัก = 99 */
export function stageRank(s) {
  if (s === 'expired') return 0
  const i = STAGE_DAYS.indexOf(Number(s))
  return i < 0 ? 99 : i + 1
}

/**
 * เทียบยอดครั้งก่อนกับวันนี้ → เฉพาะที่ "แย่ลง"
 * - stageChanges: lot ที่เพิ่งเข้าเกณฑ์ ≤365 หรือเลื่อนขั้นร้ายแรงขึ้น (ขั้นดีขึ้น/หายไป = ไม่แจ้ง)
 * - stockoutNew: รหัสที่ครั้งก่อน "มีของจ่ายได้" แล้ววันนี้จ่ายได้ 0
 *   (ใช้รายการมีของ ไม่ใช่ "ไม่อยู่ในรายการหมดครั้งก่อน" — ไม่งั้นยาใหม่ที่มีแต่แถวรอตรวจรับโผล่เป็น "เพิ่งหมด")
 * - returnDueNew: lot ที่เพิ่งถึงกำหนดคืนบริษัท หรือเพิ่งเลยกำหนด (due → overdue)
 * prev = null (ครั้งแรก/อ่านไม่ได้) → null — ผู้เรียกแสดงยอดรวมอย่างเดียว
 */
export function diffSnapshot(prev, cur) {
  if (!prev) return null
  const ps = prev.stages || {}
  const stageChanges = Object.entries(cur.stages || {})
    .filter(([k, s]) => ps[k] == null || stageRank(s) < stageRank(ps[k]))
    .map(([key, to]) => ({ key, from: ps[key] ?? null, to }))
  const wasInStock = new Set(prev.instock || [])
  const stockoutNew = (cur.stockout || []).filter(c => wasInStock.has(c))
  const pr = prev.returnDue || {}
  const returnDueNew = Object.entries(cur.returnDue || {})
    .filter(([k, st]) => !pr[k] || (pr[k] !== 'overdue' && st === 'overdue'))
    .map(([key, to]) => ({ key, from: pr[key] ?? null, to }))
  return { stageChanges, stockoutNew, returnDueNew }
}

/** ISO timestamp (UTC) → "d/m/yyyy HH:MM" เวลาไทย — Edge Function รันบน UTC */
export function bangkokDateTimeLabel(iso) {
  const t = new Date(iso)
  if (isNaN(t.getTime())) return '-'
  const b = new Date(t.getTime() + 7 * 3600_000)
  const hh = String(b.getUTCHours()).padStart(2, '0')
  const mm = String(b.getUTCMinutes()).padStart(2, '0')
  return `${b.getUTCDate()}/${b.getUTCMonth() + 1}/${b.getUTCFullYear() + 543} ${hh}:${mm}`
}

/** copy จาก REQ_TYPES ใน src/lib/reqType.js (Edge Function import src/ ไม่ได้) — golden test เทียบให้ตรงกัน */
export const REQ_TYPE_LABELS = { saline: 'น้ำเกลือ', supply: 'ถุง/ขวด/ตลับ', drug: 'ยา' }

/** ตัดรายการยาวเกิน n แล้วต่อท้าย "…และอีก N รายการ" */
export function limitLines(lines, n, unit = 'รายการ') {
  if (lines.length <= n) return lines
  return [...lines.slice(0, n), `  …และอีก ${lines.length - n} ${unit} (ดูในแอป)`]
}

const daysText = (d) => (d < 0 ? `เกิน ${-d} วัน` : `เหลือ ${d} วัน`)

/** ชื่อบริษัทย่อสำหรับไลน์ — ตัด "บริษัท"/"หจก." นำหน้า และ "จำกัด (มหาชน)" ท้าย */
export function shortCompany(name) {
  const s = String(name || '').trim()
    .replace(/^(บริษัท|บจก\.|ห้างหุ้นส่วนจำกัด|หจก\.)\s*/, '')
    .replace(/\s*จำกัด\s*(\(มหาชน\))?\s*$/, '')
    .trim()
  return s || '-'
}

/**
 * ข้อความสรุปรายวัน
 * d = { dateLabel, mode: 'diff'|'baseline'|'no_history', prevDateLabel, nearDays,
 *       expiredCount, nearCount, stageChanges: [{name, lot, qtyLabel, expLabel, daysLeft, to, tags}],
 *       returnDueCount, returnDueNew: [{name, lot, company, deadlineLabel, daysToDeadline, overdue}],
 *       stockoutCount, stockoutNew: [{name, code, hasPending}],
 *       pendingCodes, pendingBills, pendingOldest: [{bill, company, receivedLabel, waitDays, items}],
 *       pendingReqs (null = นับไม่ได้), topN, topPending }
 */
export function buildSummaryText(d) {
  const topN = d.topN ?? 15
  const topPending = d.topPending ?? 5
  const diff = d.mode === 'diff'
  const out = [`📋 สรุปคลังยาประจำวัน — ${d.dateLabel}`]
  if (d.mode === 'baseline') out.push('ครั้งแรก — เก็บยอดวันนี้เป็นฐานเทียบ ครั้งหน้าแจ้งเฉพาะที่เปลี่ยน')
  else if (d.mode === 'no_history') out.push('อ่านสรุปครั้งก่อนไม่ได้ — แสดงยอดรวมอย่างเดียว')
  else out.push(`เทียบกับสรุปครั้งก่อน ${d.prevDateLabel}`)

  // 1. ใกล้หมดอายุ / หมดอายุ — lot ที่เปลี่ยนอยู่ใต้ยอดรวมของกลุ่มตัวเอง (user สั่ง 24/12/2569: อ่านต่อกันเข้าใจง่าย)
  const ch = diff ? (d.stageChanges || []) : []
  const chNear = ch.filter(c => c.to !== 'expired')
  const chExp = ch.filter(c => c.to === 'expired')
  out.push('', `🔶 ใกล้หมดอายุภายใน ${d.nearDays} วัน ${d.nearCount} lot${diff ? (chNear.length ? ` · เข้าช่วงใหม่ ${chNear.length} lot:` : ' · ไม่มี lot เข้าช่วงใหม่') : ''}`)
  out.push(...limitLines(chNear.map(c =>
    `• ${c.name} lot ${c.lot} คงเหลือ ${c.qtyLabel} หมดอายุ ${c.expLabel} อีก ${c.daysLeft} วัน (เพิ่งเข้าช่วง ${c.to} วัน)${c.tags || ''}`), topN))
  out.push(`❌ หมดอายุค้างคลัง ${d.expiredCount} lot${chExp.length ? ` · เพิ่งหมดอายุ ${chExp.length} lot:` : ''}`)
  out.push(...limitLines(chExp.map(c =>
    `• ${c.name} lot ${c.lot} คงเหลือ ${c.qtyLabel} หมดอายุ ${c.expLabel} (เลยมา ${-c.daysLeft} วัน)${c.tags || ''}`), topN))

  // 2. ใบเบิกออนไลน์ — ต่อจากหมดอายุ (user สั่ง 14/12/2569 · เดิมอยู่ท้ายสุด)
  out.push('', `📝 ใบเบิกออนไลน์รอลงชีท ${d.pendingReqs == null ? 'นับไม่ได้' : `${d.pendingReqs} ใบ`}`)

  // 3. ถึงกำหนดคืนบริษัท — ไม่มีเลยไม่ต้องขึ้นหัวข้อ
  const rdNew = d.returnDueNew || []
  if (d.returnDueCount > 0) {
    out.push('', `↩️ ถึงกำหนดคืนบริษัท ${d.returnDueCount} lot${diff ? ` · ใหม่ ${rdNew.length}` : ''}`)
    if (diff && rdNew.length) {
      out.push(...limitLines(rdNew.map(r =>
        `• ${r.name} lot ${r.lot} — ${r.company} · ${r.overdue ? `เลยกำหนดคืน ${r.deadlineLabel}` : `คืนภายใน ${r.deadlineLabel} (${daysText(r.daysToDeadline)})`}`), topN))
    }
  }

  // 4. ยาไม่มีของให้จ่าย (จ่ายได้ 0 · ของรอตรวจรับยังจ่ายไม่ได้) — เดิม "ยาจ่ายได้หมด · เพิ่งหมด" user ว่าอ่านไม่เข้าใจ (28/12/2569)
  const soNew = d.stockoutNew || []
  out.push('', `⛔ ยาไม่มีของให้จ่าย ${d.stockoutCount} รหัส${diff ? ` · หมดเพิ่มจากครั้งก่อน ${soNew.length} รหัส${soNew.length ? ':' : ''}` : ''}`)
  if (diff && soNew.length) {
    out.push(...limitLines(soNew.map(s => `• ${s.name} (${s.code}) — ${s.hasPending ? 'มีของรอตรวจรับ' : 'ไม่มีของรอตรวจรับ'}`), topN))
  }

  // 5. ของรอตรวจรับ — บิลค้างนานสุดก่อน (user เลือก 09/12/2569) · 5 บิล ให้ข้อความไม่ยาวจนต้องกดอ่านเพิ่ม (user สั่ง 24/12/2569)
  out.push('')
  if (!d.pendingCodes) out.push('📦 ไม่มีของรอตรวจรับ')
  else {
    const shown = (d.pendingOldest || []).slice(0, topPending)
    out.push(`📦 ของรอตรวจรับ ${d.pendingCodes} รหัส · ${d.pendingBills} บิล — ${shown.length} บิลที่ค้างนานสุด:`)
    out.push(...shown.map(b =>
      `• ${b.waitDays == null ? 'ไม่ทราบวันรับ' : `ค้าง ${b.waitDays} วัน`} · ${shortCompany(b.company)} · บิล ${b.bill} · ${b.items} รายการ`))
  }

  out.push('', 'รายการเต็มดูในแอปคลังยา')
  return out.join('\n')
}

/** ข้อความใบเบิกออนไลน์ใหม่ — r = { department, reqNumber, reqType, items, requester, createdAt } */
export function buildRequisitionText(r) {
  const type = REQ_TYPE_LABELS[r.reqType]
  return [
    `📝 ใบเบิกออนไลน์ใหม่ — ${r.department || '-'}`,
    `${r.reqNumber || '-'}${type ? ` · ใบเบิก${type}` : ''} · ${r.items} รายการ`,
    `ผู้เบิก ${r.requester || '-'} · ส่ง ${bangkokDateTimeLabel(r.createdAt)}`,
  ].join('\n')
}

/**
 * ข้อความผู้เบิกแก้ใบเบิกออนไลน์ — r = { department, reqNumber, reqType, items, editor, editedAt, added, removed }
 * added/removed = ชื่อยาจาก audit requester_edit_requisition (editAuditDetails) · ไม่มีทั้งคู่ = แก้จำนวน/หมายเหตุ
 */
export function buildRequisitionEditText(r) {
  const type = REQ_TYPE_LABELS[r.reqType]
  const added = Array.isArray(r.added) ? r.added : []
  const removed = Array.isArray(r.removed) ? r.removed : []
  const change = []
  if (added.length) change.push(...limitLines(added.map(n => `+ เพิ่ม ${n}`), 10))
  if (removed.length) change.push(...limitLines(removed.map(n => `− ตัด ${n}`), 10))
  if (!change.length) change.push('แก้จำนวน/หมายเหตุ (ดูรายละเอียดในแอป)')
  return [
    `✏️ แก้ไขใบเบิกออนไลน์ — ${r.department || '-'}`,
    `${r.reqNumber || '-'}${type ? ` · ใบเบิก${type}` : ''} · ตอนนี้ ${r.items} รายการ`,
    ...change,
    `ผู้แก้ ${r.editor || '-'} · แก้ ${bangkokDateTimeLabel(r.editedAt)}`,
  ].join('\n')
}
