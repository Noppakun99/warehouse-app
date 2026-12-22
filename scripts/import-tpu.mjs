#!/usr/bin/env node
// import-tpu.mjs — นำ TPU ราย รหัส+บริษัท และเลขผู้เสียภาษีบริษัท ที่ "ผ่าน" ในไฟล์ตรวจของ seed-tpu.py
//                  เข้าตาราง drug_tpu_map · vendor_tax_id (ADR-0031 ข้อ 3)
//
//   node scripts/import-tpu.mjs            ← ดูอย่างเดียว (เทียบของเดิม + ลองออกแฟ้ม 5 งวดล่าสุดที่ปิดแล้ว)
//   node scripts/import-tpu.mjs --commit   ← เขียนจริง (สำรองตารางก่อน · upsert ทับคู่เดิม · ถอนคู่ที่ไฟล์ตรวจรุ่นนี้ไม่ผ่านแล้ว
//                                            · คู่ที่ไม่อยู่ในไฟล์เลยไม่แตะ)
//
// นำเข้าเฉพาะสถานะ "ผ่าน" — "ตรวจ"/"ขาด"/"หลายเลข" ต้องยืนยันด้วยเอกสารจริงก่อน (memory tpu-evidence-real-documents)
// base_unit = DispUnit ของ TMT/TTMT ตามแถว (CONTEXT §หีบห่อในรายงาน)

import fs from 'fs'
import path from 'path'
import { loadEnv, log, fmt, die, parseArgs, backupTable } from './_shared.mjs'

loadEnv()
const db = await import('../src/lib/db.js')
const { supabase } = await import('../src/lib/supabase.js')
const { buildInventoryReport, normCompany, isDrugKind, TPU_NOT_FOUND } = await import('../src/lib/dmsicReport.js')

const args = parseArgs()
const DIR = args.valueOf('--dir') || path.join(process.env.USERPROFILE || '', 'Desktop', 'ยอดคงคลัง', 'รายงาน5แฟ้ม_DMSIC')
const TPU_CSV = path.join(DIR, '_TPU_ตรวจ.csv')
const TAX_CSV = path.join(DIR, '_เลขภาษีบริษัท_ตรวจ.csv')
const PASS = 'ผ่าน'

/** CSV ตาม RFC 4180 (ช่องในเครื่องหมายคำพูดมีขึ้นบรรทัดใหม่ได้ — ชื่อยา Master บางแถว) */
function readCsv(file) {
  if (!fs.existsSync(file)) die(`ไม่พบไฟล์: ${file}\n  รัน python scripts/seed-tpu.py ก่อน`)
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '')
  const rows = []
  let row = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  const [head, ...body] = rows.filter(r => r.some(v => v !== ''))
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])))
}

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()

log('')
log('━━━ นำเข้า TPU + เลขภาษีบริษัท (รายงาน 5 แฟ้ม) ' + (args.commit ? '(เขียนจริง)' : '(ดูอย่างเดียว)') + ' ━━━')
log('')
if (!supabase) die('ไม่พบค่า Supabase ใน .env.local')

// ── อ่าน + ตรวจรูปแบบ ──
const tpuAll = readCsv(TPU_CSV)
const taxAll = readCsv(TAX_CSV)
const bad = []
const tpuRows = []
const seen = new Set()
// BASE_UNIT ยาสมุนไพร TTMT (user ตัดสิน 14/12/2569): คำไทยสั้นตามไฟล์ที่หัวหน้าเคยส่ง —
// DispUnit แบบ "30 กรัม/หลอด" · "100 มิลลิลิตร/ขวด" เอาเฉพาะภาชนะหลัง "/" · TTMT ไม่มี DispUnit ใช้ค่าในตารางนี้
const HERB_BASE_UNIT_FALLBACK = { '1660072': 'ขวด' } // ยาแก้ไอมะขามป้อม 120ml TTMT 9405056
const herbBaseUnit = (disp, code) => {
  const d = clean(disp)
  if (/[^\x20-\x7E]/.test(d) && d.includes('/')) return d.split('/').pop().trim()
  return d || HERB_BASE_UNIT_FALLBACK[code] || null
}
for (const r of tpuAll.filter(r => clean(r['สถานะ']) === PASS)) {
  const row = {
    drug_code: clean(r['รหัส']),
    company: normCompany(r['บริษัท']),
    tpu_code: clean(r['TPU']),
    trade_name: clean(r['ชื่อการค้า (จาก TMT)']) || null,
    base_unit: herbBaseUnit(r['DispUnit'], clean(r['รหัส'])),
    source: clean(r['ที่มา']) || null,
    note: null,
  }
  const k = `${row.drug_code}|${row.company}`
  if (!row.drug_code || !row.company) bad.push(`TPU ไม่มีรหัส/บริษัท: ${k}`)
  else if (!/^\d+$/.test(row.tpu_code) || row.tpu_code === TPU_NOT_FOUND) bad.push(`TPU ไม่ใช่ตัวเลข/เป็น 99: ${k} = ${row.tpu_code}`)
  else if (seen.has(k)) bad.push(`คู่ รหัส+บริษัท ซ้ำในไฟล์: ${k}`)
  else { seen.add(k); tpuRows.push(row) }
}
// เลขประจำตัวผู้เสียภาษี 13 หลัก — หลักสุดท้าย = (11 − Σ dᵢ×(13−i) mod 11) mod 10
// รับจากหน่วยบริการ (รพ./สสจ.) = รหัสหน่วยบริการ 9 หลักใหม่ (EA0010764) ตามแม่แบบ DMSIC — ไม่มี checksum
const isHcode = (n) => /^[A-Z]{2}\d{7}$/.test(n)
const taxChecksumOk = (n) => isHcode(n) || (/^\d{13}$/.test(n)
  && (11 - [...n.slice(0, 12)].reduce((s, d, i) => s + Number(d) * (13 - i), 0) % 11) % 10 === Number(n[12]))
const taxRows = []
for (const r of taxAll.filter(r => clean(r['สถานะ']) === PASS)) {
  const row = { company: normCompany(r['บริษัท']), tax_id: clean(r['เลขภาษี']), source: clean(r['ที่มา']) || null }
  if (!row.company || !taxChecksumOk(row.tax_id)) bad.push(`เลขภาษีไม่ใช่ 13 หลัก(checksum ผ่าน)/รหัสหน่วยบริการ 9 หลัก:${row.company} = ${row.tax_id}`)
  else if (!String(row.source).startsWith('เอกสาร')) bad.push(`เลขภาษีผ่านแต่ไม่มีเอกสาร (seed-tpu รุ่นเก่า?): ${row.company}`)
  else taxRows.push(row)
}
log(`  ไฟล์ TPU     : ${fmt(tpuAll.length)} คู่ · ผ่าน ${fmt(tpuRows.length)}`)
log(`  ไฟล์เลขภาษี  : ${fmt(taxAll.length)} บริษัท · ผ่าน ${fmt(taxRows.length)}`)
if (bad.length) {
  log('')
  log(`  ⛔ รูปแบบผิด ${bad.length} แถว — แก้ในไฟล์ตรวจ/seed-tpu ก่อน:`)
  bad.forEach(b => log('     ' + b))
  die('หยุด ไม่เขียนอะไร')
}
const thaiUnit = tpuRows.filter(r => r.base_unit && /[^\x20-\x7E]/.test(r.base_unit))
if (thaiUnit.length) {
  log(`  ⚠ DispUnit เป็นคำไทย ${thaiUnit.length} คู่ (ส่วนใหญ่ยาสมุนไพร TTMT) — นำเข้าเป็นคำไทยสั้น (ภาชนะหลัง "/"):`)
  thaiUnit.forEach(r => log(`     ${r.drug_code}  ${r.company.slice(0, 30)}  → "${r.base_unit}"`))
}

// ── เทียบของเดิมใน DB ──
const [oldTpu, oldTax] = await Promise.all([db.fetchDrugTpuMap(), db.fetchVendorTaxIds()])
const oldTpuMap = new Map(oldTpu.map(r => [`${r.drug_code}|${r.company}`, r]))
const oldTaxMap = new Map(oldTax.map(r => [r.company, r]))
const sameTpu = (a, b) => a && ['tpu_code', 'trade_name', 'base_unit'].every(f => clean(a[f]) === clean(b[f]))
const tpuChanged = tpuRows.filter(r => !sameTpu(oldTpuMap.get(`${r.drug_code}|${r.company}`), r))
const taxChanged = taxRows.filter(r => clean(oldTaxMap.get(r.company)?.tax_id) !== r.tax_id)
const tpuReplace = tpuChanged.filter(r => oldTpuMap.has(`${r.drug_code}|${r.company}`))
const taxReplace = taxChanged.filter(r => oldTaxMap.has(r.company))
// เลขภาษีในระบบที่ไม่มีเอกสารรองรับแล้ว → ถอนออก
const passCompanies = new Set(taxRows.map(r => r.company))
const taxRemove = oldTax.filter(r => !passCompanies.has(r.company))
// TPU ในระบบที่ไฟล์ตรวจรุ่นนี้ให้ "ตรวจ"/"ขาด" → ถอน (11/12/2569 — ตัวตรวจเดิมให้ผ่านผิด เช่น Formalin ↔ วัคซีนอหิวาต์
// · ส่งเลขผิดไป DMSIC แย่กว่าเว้นว่าง) · คู่ที่ไม่มีในไฟล์เลย (ยาออกจาก Master แล้ว) ไม่แตะ
const notPassKeys = new Set(tpuAll.filter(r => clean(r['สถานะ']) !== PASS).map(r => `${clean(r['รหัส'])}|${normCompany(r['บริษัท'])}`))
const tpuRemove = oldTpu.filter(r => notPassKeys.has(`${r.drug_code}|${r.company}`))
const removeKeys = new Set(tpuRemove.map(r => `${r.drug_code}|${r.company}`))
log('')
log(`  ในระบบตอนนี้: TPU ${fmt(oldTpu.length)} คู่ · เลขภาษี ${fmt(oldTax.length)} บริษัท`)
log(`  จะเขียน     : TPU ${fmt(tpuChanged.length)} คู่ (ใหม่ ${fmt(tpuChanged.length - tpuReplace.length)} · แก้ ${fmt(tpuReplace.length)})`
  + ` · เลขภาษี ${fmt(taxChanged.length)} บริษัท (ใหม่ ${fmt(taxChanged.length - taxReplace.length)} · แก้ ${fmt(taxReplace.length)})`)
tpuReplace.forEach(r => { const o = oldTpuMap.get(`${r.drug_code}|${r.company}`); log(`     แก้ TPU ${r.drug_code} ${r.company.slice(0, 25)}: ${o.tpu_code}/${o.base_unit} → ${r.tpu_code}/${r.base_unit}`) })
taxReplace.forEach(r => log(`     แก้เลขภาษี ${r.company}: ${oldTaxMap.get(r.company).tax_id} → ${r.tax_id}`))
if (tpuRemove.length) {
  const st = new Map(tpuAll.map(r => [`${clean(r['รหัส'])}|${normCompany(r['บริษัท'])}`, r]))
  log(`  ถอน TPU ที่ไฟล์ตรวจไม่ผ่านแล้ว ${fmt(tpuRemove.length)} คู่:`)
  tpuRemove.forEach(r => { const c = st.get(`${r.drug_code}|${r.company}`); log(`     ${r.drug_code} ${r.company.slice(0, 25)}  ${r.tpu_code}  (${clean(c['สถานะ'])}: ${clean(c['ธง'])})`) })
}
if (taxRemove.length) {
  log(`  ถอนเลขภาษีที่ไม่มีเอกสาร ${fmt(taxRemove.length)} บริษัท:`)
  taxRemove.forEach(r => log(`     ${r.company}  ${r.tax_id}${taxChecksumOk(r.tax_id) ? '' : '  (checksum ไม่ผ่าน)'}`))
}

// ── ลองออกแฟ้ม 5 งวดล่าสุดที่ปิดแล้ว: ก่อน vs หลังนำเข้า ──
const { data: periods, error: pErr } = await supabase.from('stock_ledger').select('period').eq('status', 'closed').order('period', { ascending: false }).limit(1)
if (pErr) die('อ่านงวดไม่สำเร็จ — ' + pErr.message)
const PERIOD = periods?.[0]?.period
if (PERIOD) {
  const ledger = await db.fetchLedgerPeriod(PERIOD)
  const merge = (olds, news, key) => { const m = new Map(olds.map(r => [key(r), r])); news.forEach(r => m.set(key(r), r)); return [...m.values()] }
  const tpuAfter = merge(oldTpu.filter(r => !removeKeys.has(`${r.drug_code}|${r.company}`)), tpuRows, r => `${r.drug_code}|${normCompany(r.company)}`)
  const taxAfter = taxRows
  const run = (t, x) => buildInventoryReport({ ledgerRows: ledger, tpuRows: t, taxRows: x, period: PERIOD, dateSend: '20000101000000' })
  const count = (rep) => {
    const c = {}
    for (const p of rep.problems) { const k = p.type.replace(/\s*\(.*$/, ''); c[k] = (c[k] || 0) + 1 }
    return c
  }
  const before = run(oldTpu, oldTax), after = run(tpuAfter, taxAfter)
  const cb = count(before), ca = count(after)
  log('')
  log(`  ลองออกแฟ้ม 5 INVENTORY งวด ${PERIOD} (${fmt(after.rows.length)} แถว) — ปัญหา ก่อน → หลังนำเข้า:`)
  for (const k of [...new Set([...Object.keys(cb), ...Object.keys(ca)])].sort()) log(`     ${k.padEnd(34)} ${fmt(cb[k] || 0).padStart(5)} → ${fmt(ca[k] || 0)}`)

  const live = new Set(ledger.filter(r => isDrugKind(r.drug_type) && Number(r.closing_qty) > 0).map(r => `${clean(r.drug_code)}|${normCompany(r.company)}`))
  const notInLedger = tpuRows.filter(r => !live.has(`${r.drug_code}|${r.company}`)).length
  log(`  คู่ที่ผ่านแต่ไม่มีของในงวด ${PERIOD}: ${fmt(notInLedger)} (ไม่ผิด — ใช้ตอนมีของ/ส่งย้อนหลัง)`)
  const liveCompanies = new Set(ledger.map(r => normCompany(r.company)))
  const taxNotLedger = taxRows.filter(r => !liveCompanies.has(r.company))
  if (taxNotLedger.length) log(`  บริษัทในไฟล์เลขภาษีที่ชื่อไม่ตรงทะเบียนงวด ${PERIOD}: ${taxNotLedger.map(r => r.company).join(' · ')}`)
}

if (!args.commit) {
  log('')
  log('  ── ยังไม่ได้เขียนอะไรลงฐานข้อมูล ──')
  log('  ถ้าตัวเลขถูกต้อง สั่ง:  node scripts/import-tpu.mjs --commit')
  log('')
} else if (!tpuChanged.length && !tpuRemove.length && !taxChanged.length && !taxRemove.length) {
  log('')
  log('  ไม่มีอะไรเปลี่ยน — ไม่เขียน')
  log('')
} else {
  log('')
  log('  กำลังสำรองข้อมูลเดิม…')
  try {
    for (const t of ['drug_tpu_map', 'vendor_tax_id']) {
      const bk = await backupTable(supabase, t)
      log(`  ✓ ${t} ${fmt(bk.rows)} แถว → backup/${path.basename(bk.file)}`)
    }
  } catch (e) { die('สำรองข้อมูลไม่สำเร็จ — ' + e.message + '\n  ไม่เขียนทับของเดิม') }

  const auth = { name: `${args.user} (CLI)`, department: 'คลังยา' }
  const src = { file_tpu: path.basename(TPU_CSV), file_tax: path.basename(TAX_CSV), status: PASS }
  try {
    await db.upsertDrugTpuMap(tpuChanged, auth, { ...src, new: tpuChanged.length - tpuReplace.length, replaced: tpuReplace.length })
    await db.deleteDrugTpuMap(tpuRemove, auth, { reason: 'ไฟล์ตรวจรุ่นล่าสุดไม่ผ่าน (ตัวยา/ความแรง/ขนาดบรรจุไม่ตรง TMT)', file_tpu: src.file_tpu })
    await db.upsertVendorTaxIds(taxChanged, auth, { ...src, new: taxChanged.length - taxReplace.length, replaced: taxReplace.length })
    await db.deleteVendorTaxIds(taxRemove.map(r => r.company), auth, { reason: 'ไม่มีเอกสารจริงยืนยัน (หัวบิล/ใบเสนอราคา)' })
  } catch (e) {
    log('  ✗ เขียนไม่สำเร็จ — ' + e.message)
    log('  กู้คืนด้วย:  node scripts/restore.mjs backup/<ไฟล์ข้างบน> --commit')
    process.exit(1)
  }

  const [t2, x2] = await Promise.all([db.fetchDrugTpuMap(), db.fetchVendorTaxIds()])
  const m2 = new Map(t2.map(r => [`${r.drug_code}|${r.company}`, r]))
  const miss = tpuRows.filter(r => !sameTpu(m2.get(`${r.drug_code}|${r.company}`), r)).length
    + t2.filter(r => removeKeys.has(`${r.drug_code}|${r.company}`)).length
  const xm = new Map(x2.map(r => [r.company, r.tax_id]))
  const xmiss = taxRows.filter(r => xm.get(r.company) !== r.tax_id).length + x2.filter(r => !passCompanies.has(r.company)).length
  log('')
  log(miss || xmiss
    ? `  ⚠ เขียนเสร็จแต่ไม่ตรงไฟล์: TPU ไม่ตรง ${miss} · เลขภาษีไม่ตรง ${xmiss}`
    : `  ✓ เสร็จ — ในระบบ TPU ${fmt(t2.length)} คู่ · เลขภาษี ${fmt(x2.length)} บริษัท ตรงไฟล์ทุกแถวที่ผ่าน`)
  log('')
}
