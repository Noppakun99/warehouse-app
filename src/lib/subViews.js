// ทะเบียน "ระบบรอง" (แท็บ/โมดอล/รายงานที่อยู่ข้างในหน้า ไม่มีเมนูของตัวเอง) ให้ช่องค้นหารวมหาเจอและเปิดตรงจุด
// user สั่ง 21/12/2569 "พิมหาใน search ว่า 5แฟ้ม หรือระบบอื่นๆ ที่เป็นระบบรอง" (คิวข้อ 89)
// pure module: ไม่ import supabase/navConfig · test: npm run test:subviews
//
//   page   = page key ที่เปิด (AppRoot switch) · view = ค่าที่ส่งเป็น prop initialView (ไม่มี = แค่เปิดหน้า)
//   parent = เมนูที่ใช้เช็คสิทธิ์ (ค่าเริ่ม = page) · 'dashboard' ไม่มีในเมนู = ทุกคน
//   roles  = จำกัดเพิ่มจากสิทธิ์เมนู ต้องตรงกับเงื่อนไขแท็บ/ปุ่มจริงในหน้านั้น
//   action = ทำ action แทนเปิดหน้า (runFormAction ใน AppRoot)
// เพิ่มแท็บ/โมดอลใหม่ในหน้าไหน → เพิ่มแถวที่นี่ + ให้หน้านั้นอ่าน initialView
const STAFF = ['staff', 'admin'];

export const SUB_VIEWS = [
  { title: 'ออกไฟล์ 5 แฟ้ม (DMSIC)', page: 'ledger', view: 'dmsic', keywords: ['5แฟ้ม', 'ห้าแฟ้ม', '๕แฟ้ม', 'dmsic', 'ศูนย์ข้อมูลข่าวสารเวชภัณฑ์'] },
  { title: 'รายงานส่งหัวหน้า', page: 'head-reports', keywords: ['รายงานหัวหน้า', 'พี่โบว์', 'ส่งหัวหน้า', 'สรุปเบิก รพ.สต.'] },
  { title: 'แบบรายงานส่งบัญชี', page: 'ledger', view: 'report', keywords: ['รายงานคงคลัง', 'รายงานผลการตรวจสอบพัสดุ', 'ปิดยอด', 'สสจ'] },
  { title: 'ทะเบียนคงคลัง ราย lot', page: 'ledger', view: 'lot', keywords: ['ledger', 'รายละเอียดราย lot'] },

  { title: 'จัดตาม PO', page: 'receive', view: 'po', keywords: ['ใบสั่งซื้อ', 'po ค้างส่ง', 'ยายังไม่มาส่ง', 'purchase order'] },
  { title: 'สรุปยอดรับยา', page: 'receive', view: 'summary', keywords: ['กราฟรับยา', 'มูลค่ารับยา'] },
  { title: 'ประวัติส่งบัญชี', page: 'receive-ap', view: 'history', keywords: ['batch', 'ตั้งหนี้', 'บิลส่งบัญชี'] },
  { title: 'สรุปยอดเบิกจ่าย', page: 'dispense', view: 'summary', keywords: ['กราฟเบิก', 'มูลค่าเบิก', 'ยอดเบิกรายหน่วยงาน'] },
  { title: 'ประวัติเบิกของหน่วยงานฉัน', page: 'dispense-mine', parent: 'dispense', roles: ['requester'], keywords: ['ประวัติเบิก'] },
  { title: 'ประวัติใบเบิกออนไลน์', page: 'requisition-history', parent: 'requisition', roles: ['requester'], keywords: ['ใบเบิกของฉัน', 'สถานะใบเบิก'] },
  { title: 'ตะกร้าเบิกยา', page: 'requisition-cart', parent: 'requisition', roles: ['requester'], keywords: ['cart'] },

  { title: 'ค้นยา · สรุปรับ-เบิก', page: 'reorder', view: 'search', keywords: ['อัตราการใช้', 'เรทเบิก'] },
  { title: 'วิเคราะห์สั่งซื้อ', page: 'reorder', view: 'analysis', keywords: ['safety stock', 'จุดสั่งซื้อ', 'reorder'] },
  { title: 'แจ้งซื้อแล้ว', page: 'reorder', view: 'purchase', keywords: ['รายงานแจ้งซื้อ', 'รายงานการซื้อยา'] },
  { title: 'ตรวจสูตรสั่งซื้อ', page: 'reorder', view: 'verify', keywords: ['ตรวจสูตร'] },

  { title: 'ตรวจนับประจำปี', page: 'stockcount', view: 'annual', keywords: ['นับประจำปี', 'annual count'] },
  { title: 'ประวัติตรวจนับ', page: 'stockcount', view: 'history', keywords: ['spot check'] },
  { title: 'ตรวจสอบรายการคืนยา', page: 'return', view: 'review', roles: STAFF, keywords: ['คืนยารอตรวจ'] },
  { title: 'ประวัติคืนยา', page: 'return', view: 'history', keywords: ['ยาเสียหาย'] },
  { title: 'ยืมยาจาก รพ.อื่น', page: 'loan', view: 'borrow', keywords: ['ยืมยา', 'ค้างคืน'] },
  { title: 'ให้ รพ.อื่นยืมยา', page: 'loan', view: 'lend', keywords: ['ให้ยืม'] },

  { title: 'สรุปแผนผังคลังยา', page: 'inventory', view: 'summary', keywords: ['สรุปคลัง'] },
  { title: 'พิมพ์แผนผังคลังยา', page: 'inventory', view: 'mapPrint', keywords: ['ปริ้นแผนผัง', 'พิมพ์ผัง log'] },
  { title: 'ส่งออกการ์ดคลังทุกรายการ', page: 'stockcard', view: 'exportAll', keywords: ['stockcard ทั้งหมด', 'export stockcard'] },
  { title: 'คลังยา / ABC', page: 'analytics', view: 'inventory', keywords: ['abc analysis'] },
  { title: 'แนวโน้มการเบิก', page: 'analytics', view: 'forecast', keywords: ['พยากรณ์', 'forecast'] },
  { title: 'นโยบายคืนยา ค้นตาม Lot', page: 'return-policy', view: 'lot', keywords: ['lot คืนได้ไหม'] },
  { title: 'นโยบายคืนยา ค้นตามบริษัท', page: 'return-policy', view: 'company', keywords: ['บริษัทไม่รับคืน'] },

  { title: 'ยาใกล้หมดอายุ / หมดอายุ', page: 'dashboard', view: 'expiry', keywords: ['expiry', 'exp'] },
  { title: 'ยาต่ำกว่า Safety Stock', page: 'dashboard', view: 'lowStock', keywords: ['ยาใกล้หมดคลัง', 'low stock'] },
  { title: 'รายการยาในคลัง', page: 'dashboard', view: 'stock', keywords: ['ยาคงเหลือ', 'มูลค่าคงคลัง'] },
  { title: 'ยารอตรวจรับ', page: 'dashboard', view: 'pending', keywords: ['รอตรวจรับ'] },
  { title: 'ยาเข้าใหม่ / ตัดออกจากบัญชี', page: 'dashboard', view: 'formulary', roles: STAFF, keywords: ['มติ ptc', 'ยาใหม่', 'ยาออกบัญชี', 'บัญชียาโรงพยาบาล'] },

  { title: 'ตารางการทำงาน', page: 'manual', view: 'schedule', keywords: ['ตารางเวร'] },
  { title: 'Work flow คลัง', page: 'manual', view: 'workflow', roles: STAFF, keywords: ['ขั้นตอนงานคลัง'] },
  { title: 'บันทึกแบบประเมินจากใบกระดาษ', page: 'survey', view: 'paper', roles: STAFF, keywords: ['ใบประเมิน'] },
  { title: 'สรุปผลความพึงพอใจ', page: 'survey', view: 'summary', roles: STAFF, keywords: ['ha27', 'ผลประเมิน'] },
  { title: 'สรุปการใช้งานแอป', page: 'audit', view: 'usage', roles: ['admin'], keywords: ['ผู้เข้าใช้', 'usage'] },
  { title: 'ข้อความไลน์ที่น่าสงสัย', page: 'linetask', view: 'message', keywords: ['line'] },
  { title: 'นำเข้าจาก Excel', action: 'excelSync', roles: STAFF, keywords: ['นำเข้า excel', 'import', 'อัปเดตข้อมูล', 'อัพเดตข้อมูล'] },
];

export const subViewId = (v) => (v.action ? `a:${v.action}` : `${v.page}:${v.view || ''}`);

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '');

// canSeePage(pageKey) = สิทธิ์เมนูแม่ (role หรือ grant รายคน) — ช่องค้นหาส่งมาจาก NAV_GROUPS
export function visibleSubViews(role, canSeePage) {
  return SUB_VIEWS.filter(v => {
    if (v.roles && !v.roles.includes(role)) return false;
    const parent = v.parent || v.page;
    return !parent || parent === 'dashboard' || canSeePage(parent);
  });
}

// ไม่สนช่องว่าง/ตัวใหญ่ ("5แฟ้ม" = "5 แฟ้ม") · ขึ้นต้นด้วยคำค้น > มีในชื่อ > ตรงคำเรียกอื่น (≥ 2 ตัวอักษร)
//   > คำค้นยาวแบบภาษาพูดที่มีชื่อ/คำเรียกอยู่ข้างใน ("ดึงข้อมูล 5แฟ้ม เดือนนี้" · "ยาexp 90วัน") — คำเรียก ≥ 3 ตัวอักษร (23/12/2569)
export function searchSubViews(views, q, limit = 6) {
  const nq = norm(q);
  if (!nq) return [];
  const score = (v) => {
    const t = norm(v.title);
    if (t.startsWith(nq)) return 0;
    if (t.includes(nq)) return 1;
    if (nq.length >= 2 && v.keywords.some(k => norm(k).includes(nq))) return 2;
    return [v.title, ...v.keywords].some(k => { const nk = norm(k); return nk.length >= 3 && nq.includes(nk); }) ? 3 : -1;
  };
  return views.map(v => ({ v, s: score(v) })).filter(x => x.s >= 0).sort((a, b) => a.s - b.s).slice(0, limit).map(x => x.v);
}
