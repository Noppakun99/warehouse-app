// golden test: src/lib/requesterReqStatus.js — npm run test:reqstatus
import { REQUESTER_STEPS, isOpenForRequester, requesterStepIndex, requesterHeadline, needsReceiveConfirm, sortOpenRequisitions } from './requesterReqStatus.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ได้ ${JSON.stringify(got)}\n    ควร ${JSON.stringify(want)}`}`);
};

console.log('=== requesterStepIndex ===');
eq('pending ยังไม่ลงชีท → ส่งใบ', requesterStepIndex({ status: 'pending' }), 0);
eq('pending ลงชีทแล้ว → คลังรับใบ', requesterStepIndex({ status: 'pending', sheet_entered_at: '2026-12-01T09:00:00Z' }), 1);
eq('approved (ยุคเก่า) → คลังรับใบ', requesterStepIndex({ status: 'approved' }), 1);
eq('partial → คลังรับใบ', requesterStepIndex({ status: 'partial' }), 1);
eq('picking → จัดยา', requesterStepIndex({ status: 'picking' }), 2);
eq('ready → ตรวจนับ', requesterStepIndex({ status: 'ready' }), 3);
eq('dispensed → จ่ายแล้ว (ขั้นสุดท้าย)', requesterStepIndex({ status: 'dispensed' }), REQUESTER_STEPS.length - 1);
eq('สถานะแปลก/ว่าง → ส่งใบ', requesterStepIndex({}), 0);

console.log('=== isOpenForRequester / needsReceiveConfirm ===');
eq('received ปิดแล้ว', isOpenForRequester({ status: 'received' }), false);
eq('rejected ปิดแล้ว', isOpenForRequester({ status: 'rejected' }), false);
eq('dispensed ยังเปิด', isOpenForRequester({ status: 'dispensed' }), true);
eq('null ไม่เปิด', isOpenForRequester(null), false);
eq('dispensed ต้องกดรับ', needsReceiveConfirm({ status: 'dispensed' }), true);
eq('ready ยังกดรับไม่ได้', needsReceiveConfirm({ status: 'ready' }), false);
eq('ข้อความหัว dispensed', requesterHeadline({ status: 'dispensed' }), 'จ่ายยาแล้ว — ได้รับของแล้วกดยืนยัน');

console.log('=== sortOpenRequisitions ===');
const list = [
  { id: 1, status: 'pending', created_at: '2026-11-27T08:00:00Z' },
  { id: 2, status: 'dispensed', created_at: '2026-11-24T08:00:00Z' },
  { id: 3, status: 'received', created_at: '2026-11-20T08:00:00Z' },
  { id: 4, status: 'picking', created_at: '2026-11-26T08:00:00Z' },
  { id: 5, status: 'dispensed', created_at: '2026-11-20T08:00:00Z' },
  { id: 6, status: 'rejected', created_at: '2026-11-21T08:00:00Z' },
];
eq('ต้องกดรับก่อน (เก่าก่อน) → จัดยา → ส่งใบ · ตัดใบปิด', sortOpenRequisitions(list).map(r => r.id), [5, 2, 4, 1]);
eq('ไม่แก้ array เดิม', list.map(r => r.id), [1, 2, 3, 4, 5, 6]);
eq('null → []', sortOpenRequisitions(null), []);

console.log(`\n${pass} ผ่าน · ${fail} ไม่ผ่าน`);
if (fail) process.exit(1);
