#!/usr/bin/env node
// import-po.mjs — ดึงรายการ PO จาก "ระบบติดตามการสั่งซื้อและตรวจรับยา" (Apps Script ของจัดซื้อ) → purchase_order
//
//   npm run import:po                 ← ดูอย่างเดียว
//   npm run import:po -- --commit     ← เขียนจริง (po_match.py เรียกให้ท้ายรอบอยู่แล้ว)
//
// อ่านอย่างเดียวจากระบบจัดซื้อ (api_bootstrap) — ไม่เขียนอะไรกลับ · URL อยู่ใน .env.local (PO_TRACKER_URL) ห้ามใส่ในโค้ด
// 🔴 แทนทั้งตาราง purchase_order (สำรองก่อนเขียนเสมอ) — ใช้ในมุมมอง "จัดตาม PO" ของประวัติรับยา (docs/features/po-view.md)

import { loadEnv, log, fmt, fmtBaht, die, parseArgs, backupTable } from './_shared.mjs'

loadEnv()
const { trackerRowToOrder, buildPoCards, summarizePoCards } = await import('../src/lib/purchaseOrder.js')
const db = await import('../src/lib/db.js')
const { supabase } = await import('../src/lib/supabase.js')

const args = parseArgs()
log('')
log('━━━ นำเข้า PO จากระบบติดตามการสั่งซื้อ ' + (args.commit ? '(เขียนจริง)' : '(ดูอย่างเดียว)') + ' ━━━')
log('')
if (!supabase) die('ไม่พบค่า Supabase ใน .env.local')

function trackerUrl() {
  let url = (process.env.PO_TRACKER_URL || '').trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '')
  if (!url) die('ไม่พบ PO_TRACKER_URL ใน .env.local (ตัวเดียวกับที่ po_match.py ใช้)')
  if (url.endsWith('/exec')) url = url.slice(0, -'/exec'.length)
  return url + '/callback?nocache_id=1'
}

// โปรโตคอลเดียวกับ call() ใน scripts/po_match.py
async function callTracker(fn, ...fnArgs) {
  const body = new URLSearchParams({ request: JSON.stringify([fn, JSON.stringify(fnArgs), null, [0], null, null, 1, 0]) })
  const res = await fetch(trackerUrl(), {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8', 'X-Same-Domain': '1' },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const t = await res.text()
  const events = JSON.parse(t.slice(t.indexOf('\n') + 1))
  for (const ev of events) if (ev[0] === 'op.exec') return JSON.parse(ev[1][1])
  throw new Error(`${fn} ล้ม: ${JSON.stringify(events).slice(0, 300)}`)
}

let raw
try { raw = (await callTracker('api_bootstrap')).rows || [] }
catch (e) { die('ดึงข้อมูลระบบจัดซื้อไม่สำเร็จ — ' + e.message + ' (เน็ตหลุด? ลองใหม่)') }

const orders = []
const skipped = []
const seen = new Set()
for (const r of raw) {
  const o = trackerRowToOrder(r)
  if (!o) { skipped.push(String(r?.PO_Number ?? '(ว่าง)')); continue }
  if (seen.has(o.po_number)) { skipped.push(`${o.po_number} (ซ้ำ)`); continue }
  seen.add(o.po_number)
  orders.push(o)
}
const byStatus = {}
for (const o of orders) byStatus[o.current_status || '-'] = (byStatus[o.current_status || '-'] || 0) + 1
log(`  ระบบจัดซื้อ ${fmt(raw.length)} แถว → PO ${fmt(orders.length)} ใบ`)
Object.entries(byStatus).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => log(`     ${k}: ${fmt(v)}`))
if (skipped.length) log(`  ⚠ ข้าม ${fmt(skipped.length)} แถว: ${skipped.slice(0, 8).join(' · ')}`)
if (!orders.length) die('ไม่มี PO ให้นำเข้า — ไม่เขียนทับของเดิม')

// สรุปแบบเดียวกับหน้าแอป (ใช้ข้อมูลรับยาใน DB ตอนนี้)
try {
  const { receiveRows } = await db.fetchPoOverview()
  const s = summarizePoCards(buildPoCards({ orders, receiveRows }).filter(c => c.state !== 'ไม่อยู่ในระบบจัดซื้อ'))
  const missing = buildPoCards({ orders, receiveRows }).filter(c => c.state === 'มาบางส่วน')
  log('')
  log(`  เทียบบิลในแอป: ยังไม่มาส่ง ${fmt(s.none)} · มาบางส่วน ${fmt(s.partial)} · ครบตามยอด ${fmt(s.complete)} · บิลเกิน PO ${fmt(s.over)} · ยกเลิก ${fmt(s.cancelled)}`)
  missing.slice(0, 5).forEach(c => log(`     - PO ${c.po} ${c.company} ขาด ${fmtBaht(c.missingValue)} บาท`))
} catch (e) { log('  (ข้ามสรุปเทียบบิล — ' + e.message + ')') }

if (!args.commit) {
  log('')
  log('  ดูอย่างเดียว — ใส่ --commit เพื่อเขียนจริง')
  process.exit(0)
}

const bk = await backupTable(supabase, 'purchase_order')
log('')
log(`  สำรอง ${fmt(bk.rows)} แถว → ${bk.file}`)
const n = await db.replacePurchaseOrders(orders, { name: `${args.user} (CLI)`, department: 'คลังยา' })
log(`✓ นำเข้า ${fmt(n)} PO แล้ว`)
