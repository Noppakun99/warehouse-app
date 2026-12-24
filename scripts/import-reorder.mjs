#!/usr/bin/env node
// import-reorder.mjs — นำเข้า VEN + สถานะตัดออก จากชีท "วิเคราะห์สั่งซื้อ" → drug_reorder_config
//
//   node scripts/import-reorder.mjs            ← ดูอย่างเดียว
//   node scripts/import-reorder.mjs --commit   ← เขียนจริง
//
// ⚠️ UPSERT ไม่ใช่ DELETE ALL — แถวเดิมที่ไม่มีในไฟล์จะคงอยู่ ไม่ถูกลบ
// ⚠️ ADR-0001: import แค่ VEN + exclude_status เท่านั้น
//    ราคา/บริษัท/LT แอป derive จาก receive_logs สด — ค่าใน Excel stale ห้ามทับ
// + เพดานพื้นที่จากชีท "ขนาดลัง" (space_unit · case_qty · space_cases — การ์ด 7 เสนอแจ้งซื้อ · 24/12/2569)
//   รหัสที่ไม่อยู่ในชีทขนาดลัง = null (ล้างเพดานเก่า)

import XLSX from 'xlsx'
import path from 'path'
import { loadEnv, log, fmt, die, parseArgs, checkFile, backupTable } from './_shared.mjs'

loadEnv()
const { readReorderWorkbook, readSpaceSheet, STATUS } = await import('../src/lib/reorderSheet.js')
const db = await import('../src/lib/db.js')
const { supabase } = await import('../src/lib/supabase.js')

const args = parseArgs()
const FILE = args.file || 'C:/Users/PRH0000484/OneDrive/ยอดคลังยา_69.xlsm'
const SHEET = args.sheet || 'วิเคราะห์สั่งซื้อ'

log('')
log('━━━ นำเข้าวิเคราะห์สั่งซื้อ (VEN + ตัดออก + เพดานพื้นที่) ' + (args.commit ? '(เขียนจริง)' : '(ดูอย่างเดียว)') + ' ━━━')
log('')
if (!supabase) die('ไม่พบค่า Supabase ใน .env.local')
checkFile(FILE)
log(`  ชีท   : ${SHEET}`)

let out
try { out = readReorderWorkbook(XLSX, FILE, SHEET) }
catch (e) { die('อ่านชีทไม่สำเร็จ — ' + e.message) }

log('')
log(`  อ่านได้ ${fmt(out.rows.length)} รายการ · ข้ามแถวไม่มีรหัส ${fmt(out.skipped)}`)
log('')
log(`  กลุ่ม VEN : Critical ${fmt(out.stats.byRisk.Critical)} · Essential ${fmt(out.stats.byRisk.Essential)}`
  + ` · Normal ${fmt(out.stats.byRisk.Normal)} · ไม่ระบุ ${fmt(out.stats.noRisk)}`)
log(`  ตัดออกจากบัญชี ${fmt(out.stats.excluded)} · สั่งเมื่อขอ ${fmt(out.stats.onDemand)}`)

let space
try { space = readSpaceSheet(XLSX, FILE) }
catch (e) { die('อ่านชีทขนาดลังไม่สำเร็จ — ' + e.message) }
const outCodes = new Set(out.rows.map(r => r.code))
const notInAnalysis = Object.keys(space.byCode).filter(c => !outCodes.has(c))
for (const r of out.rows) Object.assign(r, space.byCode[r.code] || { space_unit: null, case_qty: null, space_cases: null })
log(`  เพดานพื้นที่ (ชีทขนาดลัง) : ${fmt(Object.keys(space.byCode).length)} รหัส (${fmt(space.rows)} แถว)`)
if (notInAnalysis.length) log(`  ⚠️ รหัสในชีทขนาดลังที่ไม่อยู่ชีทวิเคราะห์ (ไม่นำเข้า) : ${notInAnalysis.join(', ')}`)

let prev = []
try { prev = await db.fetchDrugReorderConfig() }
catch (e) { die('อ่านข้อมูลเดิมไม่สำเร็จ — ' + e.message) }
const prevArr = Array.isArray(prev) ? prev : Object.values(prev || {})
log('')
log(`  ของเดิมใน DB : ${fmt(prevArr.length)} รายการ`)

const prevByCode = new Map(prevArr.map(r => [String(r.code), r]))
const isNew = out.rows.filter(r => !prevByCode.has(r.code))
const changed = out.rows.filter(r => {
  const p = prevByCode.get(r.code)
  return p && (p.risk_group !== r.risk_group || p.exclude_status !== r.exclude_status)
})
const spaceKey = (r) => [r?.space_unit ?? '', r?.case_qty == null ? '' : Number(r.case_qty), r?.space_cases == null ? '' : Number(r.space_cases)].join('|')
const spaceChanged = out.rows.filter(r => spaceKey(prevByCode.get(r.code)) !== spaceKey(r))
log(`  รายการใหม่   : ${fmt(isNew.length)}`)
log(`  เพดานพื้นที่เปลี่ยน : ${fmt(spaceChanged.length)}`)
spaceChanged.slice(0, 30).forEach(r => log(`     ${r.code} ${String(r.name ?? '').slice(0, 26)} : ${spaceKey(prevByCode.get(r.code)) || '-'} → ${spaceKey(r)}`))
log(`  VEN/สถานะเปลี่ยน : ${fmt(changed.length)}`)
if (changed.length) {
  log('')
  log('  ตัวอย่างที่เปลี่ยน:')
  changed.slice(0, 5).forEach(r => {
    const p = prevByCode.get(r.code)
    const bits = []
    if (p.risk_group !== r.risk_group) bits.push(`VEN ${p.risk_group ?? '-'}→${r.risk_group ?? '-'}`)
    if (p.exclude_status !== r.exclude_status) bits.push(`สถานะ ${p.exclude_status ?? '-'}→${r.exclude_status ?? '-'}`)
    log(`     ${r.code} ${String(r.name ?? '').slice(0, 26)} : ${bits.join(' · ')}`)
  })
}

if (!args.commit) {
  log('')
  log('  ── ยังไม่ได้เขียนอะไรลงฐานข้อมูล ──')
  log('  ถ้าถูกต้องแล้ว สั่ง:  node scripts/import-reorder.mjs --commit')
  log('')
  process.exit(0)
}

log('')
log('  กำลังสำรองข้อมูลเดิม…')
let bk
try { bk = await backupTable(supabase, 'drug_reorder_config') }
catch (e) { die('สำรองข้อมูลไม่สำเร็จ — ' + e.message + '\n  ไม่เขียนทับของเดิม') }
log(`  ✓ สำรองแล้ว ${fmt(bk.rows)} แถว → backup/${path.basename(bk.file)} (${bk.mb} MB)`)

log('')
log(`  กำลังเขียน ${fmt(out.rows.length)} รายการ (UPSERT ไม่ลบของเดิม)…`)
try {
  const n = await db.bulkUpsertDrugReorderConfig(out.rows, { name: `${args.user} (CLI)`, department: 'คลังยา' }, { withSpace: true })
  log('')
  log(`  ✓ เสร็จ — บันทึก ${fmt(n ?? out.rows.length)} รายการ`)
} catch (e) {
  log('')
  log('  ✗ เขียนไม่สำเร็จ — ' + e.message)
  log(`  กู้คืนด้วย:  node scripts/restore.mjs backup/${path.basename(bk.file)} --commit`)
  process.exit(1)
}
log(`  สำรองเดิมเก็บไว้ที่ backup/${path.basename(bk.file)}`)
log('')
void STATUS
