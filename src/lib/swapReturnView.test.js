// golden test: src/lib/swapReturnView.js — npm run test:swapview (ข้อมูลสมมติทั้งหมด · repo public)
import {
  swapFmtDeadline, swapFmtExp, swapDueBox, swapNeed, swapGroups, swapCounts, swapKeep,
  buildSwapLineText, buildSwapPrintHtml, SWAP_ACTION_STATUS, swapActionLabel,
} from './swapReturnView.js'

let pass = 0, fail = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : fail++
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ได้ ${JSON.stringify(got)}\n    ควร ${JSON.stringify(want)}`}`)
}
const has = (name, text, part) => eq(name, String(text).includes(part), true)
const hasNot = (name, text, part) => eq(name, String(text).includes(part), false)

const row = (extra) => ({
  id: 1, code: '1990001', name: 'ยาทดสอบ A syrup', lot: 'A2401', exp: '12/5/2027', location: 'E-11',
  qty: 134, unit: '1ขวด', company: 'บริษัท ตัวอย่าง จำกัด', status: 'due', deadline: '2027-01-05',
  daysToDeadline: 12, policyText: 'คืนได้ก่อนหมดอายุ 6 เดือน', avgBaseUnit: 140, baseUnit: 'ขวด',
  coverageDays: 30, willDeplete: false, actionStatus: 'pending', actionDate: null, ...extra,
})

// ── format วันที่ ──
eq('deadline ISO → พ.ศ.', swapFmtDeadline('2027-01-05'), '5/1/2570')
eq('deadline มีเวลา (receive_date timestamp) ยังอ่านได้', swapFmtDeadline('2026-10-16T08:00:00'), '16/10/2569')
eq('deadline ว่าง = -', swapFmtDeadline(null), '-')
eq('exp D/M/ค.ศ. → พ.ศ.', swapFmtExp('12/5/2027'), '12/5/2570')
eq('label สถานะไม่รู้จัก → ยังไม่ทำ', swapActionLabel('xx'), SWAP_ACTION_STATUS.pending)

// ── กล่องนับวัน ──
eq('พ้นกำหนด = เลย N วัน สีแดง', swapDueBox(row({ status: 'overdue', daysToDeadline: -42, deadline: '2026-11-12' })),
  { tone: 'rose', big: 'เลย 42 วัน', small: 'ต้องคืนภายใน 12/11/2569' })
eq('เหลือ ≤14 วัน = ส้ม', swapDueBox(row()).tone, 'orange')
eq('เหลือ >14 วัน = เหลือง', swapDueBox(row({ daysToDeadline: 27 })).tone, 'amber')
eq('ครบกำหนดวันนี้', swapDueBox(row({ daysToDeadline: 0 })).big, 'ครบกำหนดวันนี้')
eq('ไม่มีกำหนดคืน (คืนหลังหมดอายุได้ไม่จำกัด)', swapDueBox(row({ daysToDeadline: null, deadline: null })),
  { tone: 'sky', big: 'คืนได้แล้ว', small: 'ไม่มีกำหนดคืน' })

// ── ควรคืนไหม ──
eq('ไม่มีเบิก 6 เดือน = ควรคืน', swapNeed(row({ avgBaseUnit: null, coverageDays: null })), { kind: 'return', text: '6 เดือนล่าสุดไม่มีการเบิก' })
eq('ใกล้พ้นกำหนด ใช้ไม่ทัน', swapNeed(row({ coverageDays: 120 })).text, 'เบิก ~140 ขวด/เดือน คงเหลือพอ ~4 เดือน ใช้ไม่ทันก่อนกำหนดคืน')
eq('พ้นกำหนดแล้ว ไม่ต่อท้าย "ใช้ไม่ทัน"', swapNeed(row({ status: 'overdue', daysToDeadline: -3, coverageDays: 30 })).text, 'เบิก ~140 ขวด/เดือน คงเหลือพอ ~1 เดือน')
eq('น่าจะใช้หมดเอง = นับเป็นวัน', swapNeed(row({ willDeplete: true, coverageDays: 6 })),
  { kind: 'deplete', text: 'เบิก ~140 ขวด/เดือน คงเหลือพอ ~6 วัน น่าจะใช้หมดเองก่อนกำหนด อาจไม่ต้องคืน' })

// ── กลุ่ม + ตัวกรอง ──
const R = [
  row({ id: 1, status: 'overdue', daysToDeadline: -42, deadline: '2026-11-12' }),
  row({ id: 2, daysToDeadline: 27 }),
  row({ id: 3, daysToDeadline: null, deadline: null }),
  row({ id: 4, daysToDeadline: 12, actionStatus: 'notified', actionDate: '2026-12-20' }),
  row({ id: 5, daysToDeadline: 20, willDeplete: true, coverageDays: 6 }),
]
const G = swapGroups(R)
eq('กลุ่มพ้นกำหนด', G.overdue.map(r => r.id), [1])
eq('ใกล้พ้นกำหนด เรียงวันที่ ไม่มีกำหนดไว้ท้าย', G.due.map(r => r.id), [4, 2, 3])
eq('น่าจะใช้หมดเอง แยกกลุ่ม', G.deplete.map(r => r.id), [5])
eq('ตัวเลขแถบกรอง (ไม่นับตัวใช้หมดเอง)', swapCounts(R), { all: 5, overdue: 1, due: 3, todo: 3 })
eq('กรอง ยังไม่ดำเนินการ', R.filter(r => swapKeep(r, 'todo')).map(r => r.id), [1, 2, 3])
eq('กรอง ทั้งหมด', R.filter(r => swapKeep(r, 'all')).length, 5)

// ── ข้อความไลน์ ──
const one = buildSwapLineText([R[3]])
eq('ไลน์ 1 รายการ', one, [
  'ฝากพี่ดำเนินการเปลี่ยน/คืนบริษัท ตามรายการด้านล่างนี้ครับ',
  '',
  '1. ยาทดสอบ A syrup (1990001)',
  '   Lot A2401 EXP 12/5/2570 คงเหลือ 134 ขวด ที่เก็บ E-11',
  '   บริษัท ตัวอย่าง จำกัด ต้องคืนภายใน 5/1/2570 (เหลือ 12 วัน)',
  '   นโยบาย: คืนได้ก่อนหมดอายุ 6 เดือน',
  '   ดำเนินการ: แจ้งบริษัทแล้ว 20/12/2569',
  '   เหตุผล: เบิก ~140 ขวด/เดือน คงเหลือพอ ~1 เดือน ใช้ไม่ทันก่อนกำหนดคืน ครับ',
].join('\n'))
hasNot('1 รายการไม่มีหัวข้อกลุ่ม', one, '【')
const all = buildSwapLineText(R)
has('หลายรายการมีหัวข้อพ้นกำหนด', all, '【พ้นกำหนดคืนแล้ว】')
has('หัวข้อใกล้พ้นกำหนด', all, '【ใกล้พ้นกำหนด】')
has('เลขข้อต่อเนื่องข้ามกลุ่ม (ข้อ 5 = ตัวใช้หมดเอง)', all, '【น่าจะใช้หมดเอง (แจ้งไว้ก่อน)】\n\n5. ')
has('ไม่มีกำหนดคืน', all, 'คืนได้แล้ว ไม่มีกำหนดคืน')
eq('เหตุผลลงท้ายครับทุกข้อ', (all.match(/ ครับ$/gm) || []).length, 5)
hasNot('ยังไม่ทำ ไม่ใส่บรรทัดดำเนินการ', buildSwapLineText([R[1]]), 'ดำเนินการ:')
has('นโยบายหลายบรรทัด ยุบเป็นบรรทัดเดียว', buildSwapLineText([row({ policyText: 'บรรทัด1\nบรรทัด2' })]), 'นโยบาย: บรรทัด1 บรรทัด2\n')
hasNot('ไม่มีที่เก็บ ไม่พิมพ์คำว่าที่เก็บ', buildSwapLineText([row({ location: '' })]), 'ที่เก็บ')

// ── กระดาษพิมพ์ ──
const html = buildSwapPrintHtml(R, '2026-12-24')
eq('หัวตาราง 9 คอลัมน์ ×3 กลุ่ม', (html.match(/<th[ >]/g) || []).length, 27)
has('A4 แนวนอน', html, 'size:A4 landscape')
has('วันที่ข้อมูล', html, 'ข้อมูล ณ 24/12/2569')
has('ช่องเซ็นหัวหน้า', html, 'หัวหน้า<br>')
has('ชื่อไฟล์ PDF', html, '<title>ยาต้องเปลี่ยนคืนบริษัท_24-12-2569</title>')
has('escape ชื่อยา', buildSwapPrintHtml([row({ name: 'ยา <b>' })], '2026-12-24'), 'ยา &lt;b&gt;')
hasNot('ไม่มีกลุ่มว่าง', buildSwapPrintHtml([R[1]], '2026-12-24'), 'พ้นกำหนดคืนแล้ว (')

console.log(`\n${pass} ผ่าน · ${fail} ไม่ผ่าน`)
if (fail) process.exit(1)
