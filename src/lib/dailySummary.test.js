// dailySummary.test.js — Golden tests สำหรับ supabase/functions/_shared/dailySummary.js
// รัน: node src/lib/dailySummary.test.js  (npm run test:dailysummary)
// กฎ: ต้องผ่าน 100% ก่อน commit
//
// ครอบ: ขั้นอายุคงเหลือ · diffSnapshot (เฉพาะที่แย่ลง) · เวลาไทย · ข้อความสรุปรายวัน + ใบเบิกใหม่ + แก้ใบเบิก

import {
  STAGE_DAYS, stageOf, stageRank, diffSnapshot, bangkokDateTimeLabel,
  REQ_TYPE_LABELS, limitLines, shortCompany, buildSummaryText, buildRequisitionText, buildRequisitionEditText,
} from '../../supabase/functions/_shared/dailySummary.js'
import { REQ_TYPES } from './reqType.js'

let pass = 0, fail = 0
const fails = []

function assertEq(actual, expected, label) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) { pass++; return }
  fail++
  fails.push(`  ✗ ${label}\n     expected: ${JSON.stringify(expected)}\n     actual:   ${JSON.stringify(actual)}`)
}
function assertTrue(v, label) { assertEq(!!v, true, label) }
function section(name) { console.log(`\n=== ${name} ===`) }

// ────────────────────────────────────────────────────────────────────
section('Test 1: stageOf / stageRank — ขอบทุกขั้น')
// ────────────────────────────────────────────────────────────────────
{
  assertEq(STAGE_DAYS, [30, 90, 180, 365], 'ขั้นเรียงร้ายแรงสุดก่อน')
  assertEq(stageOf(-1), 'expired', '-1 วัน = หมดอายุ')
  assertEq(stageOf(0), 30, 'วันนี้หมดอายุ (0) = ขั้น 30 ยังไม่หมด')
  assertEq(stageOf(30), 30, '30 = ขั้น 30')
  assertEq(stageOf(31), 90, '31 = ขั้น 90')
  assertEq(stageOf(90), 90, '90 = ขั้น 90')
  assertEq(stageOf(91), 180, '91 = ขั้น 180')
  assertEq(stageOf(365), 365, '365 = ขั้น 365')
  assertEq(stageOf(366), null, '366 = นอกเกณฑ์')
  assertEq(stageRank('expired'), 0, 'expired ร้ายแรงสุด')
  assertEq(stageRank(30), 1, '30 → 1')
  assertEq(stageRank('365'), 4, 'string "365" (จาก JSON) → 4')
  assertEq(stageRank(null), 99, 'null → 99')
  assertEq(stageRank(45), 99, 'ขั้นไม่รู้จัก → 99')
}

// ────────────────────────────────────────────────────────────────────
section('Test 2: diffSnapshot — แจ้งเฉพาะที่แย่ลง')
// ────────────────────────────────────────────────────────────────────
{
  assertEq(diffSnapshot(null, { stages: { a: 30 } }), null, 'prev null = ครั้งแรก → null')

  const prev = {
    stages: { 'a|1|2027-01-01': 90, 'b|1|2027-06-01': 365, 'c|1|2026-12-20': 30, 'd|1|2027-03-01': 180 },
    instock: ['A', 'B'],
    returnDue: { 'a|1': 'due', 'b|1': 'overdue' },
  }
  const cur = {
    stages: {
      'a|1|2027-01-01': 30,        // แย่ลง 90 → 30
      'b|1|2027-06-01': 365,       // เท่าเดิม
      'c|1|2026-12-20': 'expired', // แย่ลง 30 → หมดอายุ
      'd|1|2027-03-01': 365,       // ดีขึ้น (ขั้น JSON ผิดลำดับ) → ไม่แจ้ง
      'e|1|2027-09-01': 365,       // ใหม่
    },
    stockout: ['A', 'Z'],          // A เคยมีของ · Z ยาใหม่มีแต่รอตรวจรับ
    returnDue: { 'a|1': 'overdue', 'b|1': 'overdue', 'f|1': 'due' },
  }
  const d = diffSnapshot(prev, cur)
  assertEq(d.stageChanges, [
    { key: 'a|1|2027-01-01', from: 90, to: 30 },
    { key: 'c|1|2026-12-20', from: 30, to: 'expired' },
    { key: 'e|1|2027-09-01', from: null, to: 365 },
  ], 'stageChanges = แย่ลง + ใหม่ ไม่รวมเท่าเดิม/ดีขึ้น')
  assertEq(d.stockoutNew, ['A'], 'stockoutNew เฉพาะที่ครั้งก่อนมีของ (Z ไม่โผล่)')
  assertEq(d.returnDueNew, [
    { key: 'a|1', from: 'due', to: 'overdue' },
    { key: 'f|1', from: null, to: 'due' },
  ], 'returnDueNew = ใหม่ + due→overdue ไม่รวม overdue เดิม')

  const empty = diffSnapshot({}, {})
  assertEq(empty, { stageChanges: [], stockoutNew: [], returnDueNew: [] }, 'snapshot ว่างทั้งคู่ไม่ล้ม')

  const fromJson = diffSnapshot(JSON.parse(JSON.stringify({ stages: { k: 90 } })), { stages: { k: 90 } })
  assertEq(fromJson.stageChanges, [], 'ค่าผ่าน JSON เท่าเดิม → ไม่แจ้ง')
}

// ────────────────────────────────────────────────────────────────────
section('Test 3: bangkokDateTimeLabel + REQ_TYPE_LABELS')
// ────────────────────────────────────────────────────────────────────
{
  assertEq(bangkokDateTimeLabel('2026-12-09T17:05:00Z'), '10/12/2569 00:05', 'UTC 17:05 = ไทยวันถัดไป 00:05')
  assertEq(bangkokDateTimeLabel('2026-12-11T00:59:49.57789+00:00'), '11/12/2569 07:59', 'รูปแบบ created_at จาก Supabase')
  assertEq(bangkokDateTimeLabel('ไม่ใช่วันที่'), '-', 'ค่าเสีย → -')
  assertEq(REQ_TYPE_LABELS, Object.fromEntries(REQ_TYPES.map(t => [t.key, t.label])), 'ตรงกับ REQ_TYPES ใน reqType.js')
}

// ────────────────────────────────────────────────────────────────────
section('Test 4: limitLines')
// ────────────────────────────────────────────────────────────────────
{
  assertEq(limitLines(['a', 'b'], 2), ['a', 'b'], 'ไม่เกิน n คงเดิม')
  assertEq(limitLines(['a', 'b', 'c'], 2), ['a', 'b', '  …และอีก 1 รายการ (ดูในแอป)'], 'เกิน n ต่อท้าย')
  assertEq(limitLines(['a', 'b', 'c'], 1, 'บิล').at(-1), '  …และอีก 2 บิล (ดูในแอป)', 'หน่วยกำหนดเอง')
}

// ────────────────────────────────────────────────────────────────────
section('Test 5: buildSummaryText')
// ────────────────────────────────────────────────────────────────────
{
  const base = {
    dateLabel: '11/12/2026', prevDateLabel: '10/12/2026', nearDays: 180,
    expiredCount: 3, nearCount: 57,
    stageChanges: [
      { name: 'Amoxicillin', lot: 'L1', qtyLabel: '5 กล่อง', expLabel: '1/1/2027', daysLeft: 21, to: 30, tags: '' },
      { name: 'Cefdinir', lot: 'L2', qtyLabel: '2 ขวด', expLabel: '10/12/2026', daysLeft: -1, to: 'expired', tags: ' [ตัดออกจากบัญชี]' },
    ],
    returnDueCount: 2,
    returnDueNew: [
      { name: 'Para', lot: 'P1', company: 'GPO', deadlineLabel: '20/12/2026', daysToDeadline: 9, overdue: false },
      { name: 'Ibu', lot: 'I1', company: 'LBS', deadlineLabel: '1/12/2026', daysToDeadline: -10, overdue: true },
    ],
    stockoutCount: 4,
    stockoutNew: [{ name: 'Lasix', code: '1000137', hasPending: true }],
    pendingCodes: 6, pendingBills: 3,
    pendingOldest: [
      { bill: 'B1', company: 'GPO', receivedLabel: '1/12/2026', waitDays: 10, items: 2 },
      { bill: 'B2', company: 'LBS', receivedLabel: '-', waitDays: null, items: 1 },
    ],
    pendingReqs: 1,
  }

  const diff = buildSummaryText({ ...base, mode: 'diff' })
  const lines = diff.split('\n')
  assertEq(lines[0], '📋 สรุปคลังยาประจำวัน — 11/12/2026', 'บรรทัดหัว')
  assertEq(lines[1], 'เทียบกับสรุปครั้งก่อน 10/12/2026', 'mode diff บอกวันครั้งก่อน')
  assertTrue(diff.includes('🔶 ใกล้หมดอายุภายใน 180 วัน 57 lot · เข้าช่วงใหม่ 1 lot:'), 'ยอดรวมใกล้หมดอายุ + จำนวนเข้าช่วงใหม่')
  assertTrue(diff.includes('❌ หมดอายุค้างคลัง 3 lot · เพิ่งหมดอายุ 1 lot:'), 'ยอดรวมหมดอายุ + เพิ่งหมดอายุ')
  assertTrue(diff.includes('• Amoxicillin lot L1 คงเหลือ 5 กล่อง หมดอายุ 1/1/2027 อีก 21 วัน (เพิ่งเข้าช่วง 30 วัน)'), 'บรรทัดเข้าช่วงใหม่')
  assertTrue(lines.indexOf('• Amoxicillin lot L1 คงเหลือ 5 กล่อง หมดอายุ 1/1/2027 อีก 21 วัน (เพิ่งเข้าช่วง 30 วัน)') === lines.findIndex(l => l.startsWith('🔶')) + 1, 'lot ใกล้หมดอายุอยู่ใต้ 🔶 ทันที')
  assertTrue(lines.findIndex(l => l.startsWith('• Cefdinir')) === lines.findIndex(l => l.startsWith('❌')) + 1, 'lot หมดอายุอยู่ใต้ ❌ ทันที')
  assertTrue(diff.includes('• Cefdinir lot L2 คงเหลือ 2 ขวด หมดอายุ 10/12/2026 (เลยมา 1 วัน) [ตัดออกจากบัญชี]'), 'บรรทัดหมดอายุ + tags')
  assertTrue(diff.includes('↩️ ถึงกำหนดคืนบริษัท 2 lot · ใหม่ 2'), 'หัวข้อคืนบริษัท')
  assertTrue(diff.includes('• Para lot P1 — GPO · คืนภายใน 20/12/2026 (เหลือ 9 วัน)'), 'คืนบริษัทยังไม่เลย')
  assertTrue(diff.includes('• Ibu lot I1 — LBS · เลยกำหนดคืน 1/12/2026'), 'คืนบริษัทเลยกำหนด')
  assertTrue(diff.includes('⛔ ยาไม่มีของให้จ่าย 4 รหัส · หมดเพิ่มจากครั้งก่อน 1 รหัส:'), 'หัวข้อยาหมด')
  assertTrue(diff.includes('• Lasix (1000137) — มีของรอตรวจรับ'), 'เพิ่งหมด + มีรอตรวจรับ')
  assertTrue(diff.includes('📦 ของรอตรวจรับ 6 รหัส · 3 บิล — 2 บิลที่ค้างนานสุด:'), 'หัวข้อรอตรวจรับ')
  assertTrue(diff.includes('• ค้าง 10 วัน · GPO · บิล B1 · 2 รายการ'), 'บิลค้าง')
  assertTrue(diff.includes('• ไม่ทราบวันรับ · LBS · บิล B2 · 1 รายการ'), 'waitDays null')
  assertTrue(diff.includes('📝 ใบเบิกออนไลน์รอลงชีท 1 ใบ'), 'ใบเบิกรอลงชีท')
  const idx = (s) => lines.findIndex(l => l.startsWith(s))
  assertTrue(idx('🔶') < idx('📝') && idx('📝') < idx('↩️') && idx('↩️') < idx('⛔') && idx('⛔') < idx('📦'),
    'ลำดับ: หมดอายุ → ใบเบิกออนไลน์ → คืนบริษัท → ยาหมด → รอตรวจรับ (user สั่ง 14/12/2569)')
  assertEq(lines.at(-1), 'รายการเต็มดูในแอปคลังยา', 'บรรทัดท้าย')

  const noChange = buildSummaryText({ ...base, mode: 'diff', stageChanges: [], returnDueNew: [], stockoutNew: [] })
  assertTrue(noChange.includes('🔶 ใกล้หมดอายุภายใน 180 วัน 57 lot · ไม่มี lot เข้าช่วงใหม่'), 'diff ว่าง → ไม่มี lot เข้าช่วงใหม่')
  assertTrue(noChange.split('\n').includes('❌ หมดอายุค้างคลัง 3 lot'), 'diff ว่าง → ❌ ไม่มีต่อท้าย')
  assertTrue(noChange.includes('↩️ ถึงกำหนดคืนบริษัท 2 lot · ใหม่ 0'), 'คืนบริษัทใหม่ 0')
  assertTrue(!noChange.includes('• Para'), 'ไม่มีรายการคืนใหม่ = ไม่ขึ้นบรรทัด')

  const bl = buildSummaryText({ ...base, mode: 'baseline' })
  assertEq(bl.split('\n')[1], 'ครั้งแรก — เก็บยอดวันนี้เป็นฐานเทียบ ครั้งหน้าแจ้งเฉพาะที่เปลี่ยน', 'baseline บรรทัดสอง')
  assertTrue(!bl.includes('เข้าช่วงใหม่') && !bl.includes('เพิ่งหมดอายุ'), 'baseline ไม่มีเข้าช่วงใหม่')
  assertTrue(bl.split('\n').includes('🔶 ใกล้หมดอายุภายใน 180 วัน 57 lot'), 'baseline ยอดรวมใกล้หมดอายุ')
  assertTrue(!bl.includes('หมดเพิ่มจากครั้งก่อน'), 'baseline ไม่มีหมดเพิ่มจากครั้งก่อน')
  assertTrue(!bl.includes('· ใหม่'), 'baseline ไม่มีคืนบริษัทใหม่')
  assertTrue(bl.includes('↩️ ถึงกำหนดคืนบริษัท 2 lot'), 'baseline ยังมียอดรวมคืนบริษัท')
  assertTrue(bl.includes('· บิล B1 ·'), 'baseline ยังแสดงบิลค้างนานสุด')

  const nh = buildSummaryText({ ...base, mode: 'no_history' })
  assertEq(nh.split('\n')[1], 'อ่านสรุปครั้งก่อนไม่ได้ — แสดงยอดรวมอย่างเดียว', 'no_history บรรทัดสอง')
  assertTrue(!nh.includes('เข้าช่วงใหม่'), 'no_history ไม่มีเข้าช่วงใหม่')

  const zero = buildSummaryText({ ...base, mode: 'diff', returnDueCount: 0, pendingCodes: 0, pendingReqs: null })
  assertTrue(!zero.includes('↩️'), 'returnDueCount 0 ไม่ขึ้นหัวข้อ')
  assertTrue(zero.includes('📦 ไม่มีของรอตรวจรับ'), 'ไม่มีรอตรวจรับ')
  assertTrue(zero.includes('📝 ใบเบิกออนไลน์รอลงชีท นับไม่ได้'), 'pendingReqs null = นับไม่ได้')

  const many = Array.from({ length: 20 }, (_, i) => ({ name: `D${i}`, lot: 'x', qtyLabel: '1', expLabel: '-', daysLeft: 100, to: 180, tags: '' }))
  const cut = buildSummaryText({ ...base, mode: 'diff', stageChanges: many })
  assertTrue(cut.includes('เข้าช่วงใหม่ 20 lot:'), 'นับครบ 20')
  assertTrue(cut.includes('• D14 ') && !cut.includes('• D15 '), 'แสดง 15 รายการแรก (topN เริ่มต้น)')
  assertTrue(cut.includes('…และอีก 5 รายการ (ดูในแอป)'), 'ตัดที่เหลือ')

  const bills = Array.from({ length: 12 }, (_, i) => ({ bill: `X${i}`, company: 'c', receivedLabel: '-', waitDays: i, items: 1 }))
  const cutB = buildSummaryText({ ...base, mode: 'diff', pendingOldest: bills, pendingBills: 12 })
  assertTrue(cutB.includes('บิล X4 ') && !cutB.includes('บิล X5 '), 'บิลแสดง 5 (topPending เริ่มต้น · user สั่ง 24/12/2569)')
  assertTrue(cutB.includes('12 บิล — 5 บิลที่ค้างนานสุด:') && !cutB.includes('…และอีก'), 'ไม่มีบรรทัดและอีก (ยอดบิลรวมอยู่ในหัวข้อแล้ว)')
  assertEq(shortCompany('บริษัท ชุมชนเภสัชกรรม จำกัด (มหาชน)'), 'ชุมชนเภสัชกรรม', 'ตัดบริษัท/จำกัด (มหาชน)')
  assertEq(shortCompany('บริษัท พรอส ฟาร์มา จำกัด'), 'พรอส ฟาร์มา', 'ตัดบริษัท/จำกัด')
  assertEq(shortCompany('องค์การเภสัชกรรม'), 'องค์การเภสัชกรรม', 'ไม่ใช่บริษัท คงเดิม')
  assertEq(shortCompany(''), '-', 'ว่าง = -')
}

// ────────────────────────────────────────────────────────────────────
section('Test 6: buildRequisitionText')
// ────────────────────────────────────────────────────────────────────
{
  const t = buildRequisitionText({
    department: 'ห้องยา G', reqNumber: 'REQ-20261211-6466', reqType: 'drug', items: 2,
    requester: 'jeab', createdAt: '2026-12-11T00:59:49.57789+00:00',
  })
  assertEq(t, [
    '📝 ใบเบิกออนไลน์ใหม่ — ห้องยา G',
    'REQ-20261211-6466 · ใบเบิกยา · 2 รายการ',
    'ผู้เบิก jeab · ส่ง 11/12/2569 07:59',
  ].join('\n'), 'ข้อความเต็ม')
  const blank = buildRequisitionText({ items: 0, createdAt: null })
  assertEq(blank.split('\n')[0], '📝 ใบเบิกออนไลน์ใหม่ — -', 'ไม่มีหน่วยงาน = -')
  assertEq(blank.split('\n')[1], '- · 0 รายการ', 'ไม่มีประเภท = ไม่ขึ้น "ใบเบิก…"')
}

// ────────────────────────────────────────────────────────────────────
section('Test 7: buildRequisitionEditText')
// ────────────────────────────────────────────────────────────────────
{
  const t = buildRequisitionEditText({
    department: 'ห้องยา G', reqNumber: 'REQ-20261222-4042', reqType: 'drug', items: 69,
    editor: 'jeab', editedAt: '2026-12-23T01:47:37.082378+00:00',
    added: ['Amiodarone 150mg/3ml'], removed: ['Para 500mg'],
  })
  assertEq(t, [
    '✏️ แก้ไขใบเบิกออนไลน์ — ห้องยา G',
    'REQ-20261222-4042 · ใบเบิกยา · ตอนนี้ 69 รายการ',
    '+ เพิ่ม Amiodarone 150mg/3ml',
    '− ตัด Para 500mg',
    'ผู้แก้ jeab · แก้ 23/12/2569 08:47',
  ].join('\n'), 'ข้อความเต็ม (เพิ่ม + ตัด)')
  const qtyOnly = buildRequisitionEditText({ items: 3, editedAt: null })
  assertEq(qtyOnly.split('\n')[0], '✏️ แก้ไขใบเบิกออนไลน์ — -', 'ไม่มีหน่วยงาน = -')
  assertEq(qtyOnly.split('\n')[2], 'แก้จำนวน/หมายเหตุ (ดูรายละเอียดในแอป)', 'ไม่มีเพิ่ม/ตัด = แก้จำนวน/หมายเหตุ')
  const many = buildRequisitionEditText({ items: 20, added: Array.from({ length: 12 }, (_, i) => `ยา${i}`) })
  assertTrue(many.includes('+ เพิ่ม ยา9') && !many.includes('+ เพิ่ม ยา10'), 'เพิ่มแสดง 10 รายการ')
  assertTrue(many.includes('…และอีก 2 รายการ (ดูในแอป)'), 'ตัดรายการเพิ่มที่เหลือ')
}

// ────────────────────────────────────────────────────────────────────
console.log(`\nผ่าน ${pass} / ${pass + fail}`)
if (fail) { console.log(fails.join('\n')); process.exit(1) }
