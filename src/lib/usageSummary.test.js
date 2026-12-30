// golden test: src/lib/usageSummary.js — npm run test:usagesummary (ข้อมูลสมมติทั้งหมด · repo public)
import {
  thaiYmd, fiscalYearOf, lastSeenLabel, periodRange, loadRange, identify, classifyRows, testReqKeys,
  summarizeUsage, dailyPeople, monthlyPeople,
} from './usageSummary.js';

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : `\n    ได้ ${JSON.stringify(got)}\n    ควร ${JSON.stringify(want)}`}`);
};

const users = [
  { id: 'u1', username: 'adm_1', full_name: 'วีระ ทดลอง', role: 'admin', department: 'คลังยา' },
  { id: 'u2', username: 'piti', full_name: '-', role: 'staff', department: 'คลังยา' },
  { id: 'u3', username: 'chujai', full_name: '', role: 'requester', department: 'ห้องยา ก' },
  { id: 'u4', username: 'test', full_name: '', role: 'requester', department: 'ห้องยา ก' },
  { id: 'u5', username: 'test3', full_name: 'ชื่อเหมือนคนจริง', role: 'requester', department: '' },
];
const kind = (user_name, uid) => identify({ user_name, uid }, users).kind;

// ── เวลาไทย + ช่วง ──
eq('ตัดวันตอนเที่ยงคืนไทย (17:00 UTC)', [thaiYmd('2026-12-29T16:59:59Z'), thaiYmd('2026-12-29T17:00:00Z')], ['2026-12-29', '2026-12-30']);
eq('ปีงบเปลี่ยน 1 ต.ค.', [fiscalYearOf('2026-09-30'), fiscalYearOf('2026-10-01')], [2569, 2570]);
eq('ใช้ล่าสุด วันนี้/วันก่อน', [lastSeenLabel('2026-12-30T03:05:00Z', '2026-12-30'), lastSeenLabel('2026-12-28T06:15:00Z', '2026-12-30')], ['วันนี้ 10:05 น.', '28/12/2569 13:15 น.']);
eq('ช่วง 7 วันรวมวันนี้', periodRange('d7', '2026-12-30'), { from: '2026-12-24', to: '2026-12-30' });
eq('ปีงบปัจจุบันจบที่วันนี้', periodRange('y', '2026-12-30', 2570), { from: '2026-10-01', to: '2026-12-30' });
eq('ปีงบก่อนเต็มปี', periodRange('y', '2026-12-30', 2569), { from: '2025-10-01', to: '2026-09-30' });
eq('ต้นปีงบ โหลดเผื่อ 30 วันย้อนหลัง', loadRange(2570, '2026-10-05'), { from: '2026-09-06', to: '2026-10-05' });
eq('กลางปีงบ โหลดจาก 1 ต.ค.', loadRange(2570, '2026-12-30').from, '2026-10-01');

// ── ใครทำ ──
eq('คนเดียวสองชื่อ (username / ชื่อเต็ม / user_id) = key เดียว',
  [identify({ user_name: 'adm_1' }, users).key, identify({ user_name: 'วีระ ทดลอง' }, users).key, identify({ user_name: 'ชื่อเก่า', uid: 'u1' }, users).key], ['u1', 'u1', 'u1']);
eq('ชื่อเต็มเป็น - ใช้ username', identify({ user_name: 'piti' }, users).name, 'piti');
eq('บัญชีทดสอบทุกแบบ', [kind('test'), kind('TEST'), kind('test2'), kind('ทดสอบชนกัน A'), kind('ชื่อเหมือนคนจริง'), kind('x', 'u4')], Array(6).fill('test'));
eq('สคริปต์/บอท', [kind('PRH0000001 (CLI)'), kind('PRH0000001'), kind('ระบบ (บอท LINE)'), kind('คลังยา (Claude CLI)'), kind('Claude (คลังยา)'), kind('CLI (คน)')], Array(6).fill('system'));
eq('ไม่มีชื่อ ไม่กลายเป็นคน', [kind('-'), kind(''), kind(null)], Array(3).fill('unknown'));
eq('บัญชีที่ลบแล้ว/ชื่อคล้าย test ยังเป็นคน', [kind('คนเก่า'), kind('Testa')], ['person', 'person']);

// ── สรุป ──
let id = 0;
const row = (user_name, action, created_at, x = {}) => ({ id: ++id, user_name, action, created_at, uid: null, req_id: null, req_no: null, ...x });
const T = '2026-12-30T03:00:00Z';
const raw = [
  row('chujai', 'login', '2026-12-30T01:00:00Z', { uid: 'u3' }),
  row('chujai', 'submit_requisition', T, { req_id: '1', req_no: 'R1' }),
  row('piti', 'picking_requisition', T, { req_id: '1' }),
  row('piti', 'picking_requisition', '2026-12-30T04:00:00Z', { req_id: '1' }),
  row('adm_1', 'verify_requisition', T, { req_id: '1' }),
  row('วีระ ทดลอง', 'dispense_requisition', T, { req_id: '1' }),
  row('วีระ ทดลอง', 'analysis_view', T),
  row('PRH0000001', 'received_requisition', T, { req_id: '1' }),
  row('PRH0000001 (CLI)', 'import_inventory', T),
  row('ระบบ (บอท LINE)', 'line_announce', T),
  row('-', 'import_receive', T),
  row('test', 'login', T, { uid: 'u4' }),
  row('test', 'submit_requisition', T, { req_id: '9', req_no: 'R9' }),
  row('piti', 'picking_requisition', T, { req_id: '9' }),
  row('คนเก่า', 'login', '2026-12-29T16:30:00Z'),
];
const c = classifyRows(raw, users);
const testReqs = testReqKeys(raw.filter(r => r.action === 'submit_requisition'), users);
eq('ใบทดสอบ = เฉพาะที่บัญชีทดสอบส่ง (คนจริง/ชื่อคล้าย test ไม่โดน)', [...testReqs, ...testReqKeys([row('Testa', 'submit_requisition', T, { req_id: '7' })], users)], ['id:9', 'no:R9']);
const s = summarizeUsage(c, periodRange('d1', '2026-12-30'), testReqs);
eq('คนวันนี้ 3 คน ไม่รวม test/สคริปต์/เมื่อวาน', [s.people.length, s.requesters, s.others], [3, 1, 2]);
eq('งานรายคน (login/analysis_view ไม่ใช่งาน · ใบทดสอบไม่นับ)', s.people.map(p => [p.key, p.work]).sort(), [['u1', 2], ['u2', 2], ['u3', 1]]);
eq('รวมงาน = ผลบวกรายคน', [s.work, s.idle], [5, 0]);
eq('ใบเบิกนับใบไม่ซ้ำ กดซ้ำ = 1 · ใบที่สคริปต์ลงรับแทนนับขั้นด้วย', s.steps.map(x => x.count), [1, 1, 1, 1, 1]);
eq('ระบบทำให้เอง แยกกลุ่ม', s.auto, [{ label: 'นำเข้าข้อมูลจาก Excel', count: 1 }, { label: 'บอทไลน์และอีเมล', count: 1 }, { label: 'สคริปต์อื่นของคลัง', count: 1 }, { label: 'ไม่ได้บันทึกชื่อผู้ทำ', count: 1 }]);
eq('ใช้ล่าสุดเอาแถวใหม่สุด', s.people.find(p => p.key === 'u2').last, '2026-12-30T04:00:00Z');
const s7 = summarizeUsage(c, periodRange('d7', '2026-12-30'), testReqs);
eq('7 วัน: คนที่เปิดดูอย่างเดียวขึ้นท้าย งาน 0', [s7.people.length, s7.idle, s7.people.at(-1).name], [4, 1, 'คนเก่า']);
eq('ไม่มีข้อมูล', summarizeUsage([], periodRange('d1', '2026-12-30')).work, 0);

// ── กราฟ ──
const d7 = dailyPeople(c, '2026-12-30', 7);
eq('รายวัน 7 แท่ง คนไม่ซ้ำ', d7.map(d => d.count), [0, 0, 0, 0, 0, 1, 3]);
eq('เสาร์-อาทิตย์', d7.filter(d => d.weekend).map(d => d.ymd), ['2026-12-26', '2026-12-27']);
const m70 = monthlyPeople(c, 2570, '2026-12-30', '2026-04-14');
eq('รายเดือน ต.ค. ไม่มีคน = 0 · ม.ค. ยังไม่ถึง = null', [m70[0].count, m70[2].count, m70[3].count, m70[3].gap, m70[3].yearBE], [0, 4, null, 'future', 2570]);
const m69 = monthlyPeople([], 2569, '2026-12-30', '2026-04-14');
eq('ก่อนแอปเริ่มบันทึก = null ไม่ใช่ 0', [m69[5].gap, m69[6].ym, m69[6].count], ['nodata', '2026-04', 0]);

console.log(`\nผ่าน ${pass} / ${pass + fail}`);
if (fail) process.exit(1);
