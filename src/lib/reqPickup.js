// ผู้มารับยา (requisitions.pickup_*) — คนที่หิ้วของออกจากคลัง แยกจาก received_by (คนกด "ได้รับยาแล้ว")
// เคสหลัก: คนห้องยา G มารับยาของห้องยา 1 (CONTEXT.md §ผู้มารับยา) · pure — ไม่ import supabase

// หน่วยงานที่มักมารับแทนกัน — ช่องหน่วยงานพิมพ์อย่างอื่นได้ (datalist)
export const PICKUP_DEPT_SUGGEST = ['ห้องยา G', 'ห้องยา 1', 'ER (ฉุกเฉิน)', 'IPD (ผู้ป่วยใน)', 'OPD (ผู้ป่วยนอก)'];

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ค่าที่กรอก → แถวที่จะบันทึก · ชื่อว่าง = null (ไม่บันทึก) · หน่วยงานว่าง = หน่วยงานเจ้าของใบ
export function normalizePickup({ name, department } = {}, reqDepartment = '') {
  const n = clean(name);
  if (!n) return null;
  return { pickup_name: n, pickup_department: clean(department) || clean(reqDepartment) || null };
}

export function hasPickup(req) {
  return !!clean(req?.pickup_name);
}

// มารับจากหน่วยงานอื่น (ไม่ใช่หน่วยงานเจ้าของใบ)
export function isCrossDeptPickup(req) {
  const d = clean(req?.pickup_department);
  return hasPickup(req) && !!d && d !== clean(req?.department);
}

// "สมใจ (ห้องยา G)" · หน่วยงานเดียวกับใบ = ชื่ออย่างเดียว · ไม่มี = ''
export function formatPickup(req) {
  if (!hasPickup(req)) return '';
  const n = clean(req.pickup_name);
  return isCrossDeptPickup(req) ? `${n} (${clean(req.pickup_department)})` : n;
}
