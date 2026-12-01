// requesterReqStatus.js — ขั้นของใบเบิกในมุมผู้เบิก (การ์ด "ใบเบิกของหน่วยงาน" บนหน้าหลัก · user สั่ง 01/12/2569)
// pure module (ไม่ import supabase) — test: npm run test:reqstatus
// ใบที่ "ยังไม่ปิด" = ยังไม่รับยา และไม่ถูกปฏิเสธ · ใบที่จ่ายแล้วต้องให้ใครก็ได้ในหน่วยงานกด "ได้รับยาแล้ว"

export const REQUESTER_STEPS = ['ส่งใบ', 'คลังรับใบ', 'จัดยา', 'ตรวจนับ', 'จ่ายแล้ว'];

const CLOSED = new Set(['received', 'rejected']);

export const isOpenForRequester = (req) => !!req && !CLOSED.has(req.status);

// index ใน REQUESTER_STEPS ของขั้นปัจจุบัน · approved/partial = สถานะยุคก่อนลงชีท ถือเป็น "คลังรับใบ"
export function requesterStepIndex(req) {
  switch (req?.status) {
    case 'picking':   return 2;
    case 'ready':     return 3;
    case 'dispensed': return 4;
    case 'approved':
    case 'partial':   return 1;
    default:          return req?.sheet_entered_at ? 1 : 0;
  }
}

const HEADLINE = [
  'ส่งใบแล้ว รอคลังรับใบ',
  'คลังรับใบแล้ว รอจัดยา',
  'คลังกำลังจัดยา',
  'จัดเสร็จ รอตรวจนับก่อนจ่าย',
  'จ่ายยาแล้ว — ได้รับของแล้วกดยืนยัน',
];
export const requesterHeadline = (req) => HEADLINE[requesterStepIndex(req)];

export const needsReceiveConfirm = (req) => req?.status === 'dispensed';

// ใบที่ต้องกดรับขึ้นก่อน แล้วขั้นที่ไปไกลกว่า แล้วใบเก่ากว่า (รอนานกว่า)
export function sortOpenRequisitions(list) {
  return [...(list || [])].filter(isOpenForRequester).sort((a, b) =>
    (requesterStepIndex(b) - requesterStepIndex(a)) ||
    String(a.created_at || '').localeCompare(String(b.created_at || '')));
}
