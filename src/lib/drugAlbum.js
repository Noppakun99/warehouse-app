// อัลบั้มรูปยา: จัดรูปเป็นชุดต่อยี่ห้อ+บริษัท เรียงตามมุม (drug_image.angle) — pure ห้าม import supabase
// null = รูปเดิมก่อนมีช่องมุม (ส่วนใหญ่เป็นหน้ากล่อง) → ขึ้นก่อนมุมอื่น ยกเว้นมีรูปที่ระบุ "หน้ากล่อง" แล้ว
export const DRUG_ANGLES = [
  { key: 'front', label: 'หน้ากล่อง' },
  { key: 'strip', label: 'แผง/เม็ดยา' },
  { key: 'side',  label: 'ด้านข้าง' },
];
const RANK = { front: 0, strip: 2, side: 3 };
const rankOf = (a) => RANK[a] ?? 1;

export const angleLabel = (key) => DRUG_ANGLES.find(a => a.key === key)?.label || '';

/** ข้อความในทะเบียนรูป (คอลัมน์ "มุมรูป") → key · ว่าง = null · ไม่รู้จัก = undefined ให้ผู้เรียกหยุด */
export function parseAngle(text) {
  const s = String(text ?? '').replace(/\s+/g, '');
  if (!s) return null;
  return DRUG_ANGLES.find(a => a.key === s.toLowerCase() || a.label.replace(/\s+/g, '') === s)?.key;
}

/** [{ key, brand, company, images }] — ลำดับชุดตามรูปแรกที่เจอ (ผู้เรียกเรียงบริษัทที่มีของมาก่อนแล้ว) */
export function groupAlbums(images = []) {
  const map = new Map();
  for (const i of images) {
    const key = `${String(i.brand || '').trim().toLowerCase()}|${String(i.company || '').trim()}`;
    if (!map.has(key)) map.set(key, { key, brand: i.brand, company: i.company, images: [] });
    map.get(key).images.push(i);
  }
  return [...map.values()].map(a => ({
    ...a,
    images: a.images.map((img, n) => ({ img, n })).sort((x, y) => rankOf(x.img.angle) - rankOf(y.img.angle) || x.n - y.n).map(x => x.img),
  }));
}

// ชื่อบริษัทในบิล ("บริษัท พรอส ฟาร์มา จำกัด") กับในทะเบียนรูป ("พรอส ฟาร์มา") เขียนต่างกัน → ตัดคำนำหน้า/ท้าย + ช่องว่างแล้วเทียบแบบมีคำหนึ่งอยู่ในอีกคำ
// รูปที่ระบุผู้ผลิต + "(หัวบิล DKSH)" ต้องนับเป็นของบริษัทในบิล "ดีเคเอสเอช" ด้วย (DKSH = ผู้จัดส่ง ไม่ใช่ผู้ผลิต — user สั่ง 24/12/2569) → แปลง DKSH เป็นชื่อไทยก่อนเทียบ
export const normCo = (s) => String(s || '').replace(/dksh/gi, 'ดีเคเอสเอช').replace(/บริษัท|จำกัด|\(มหาชน\)|\(ประเทศไทย\)|ห้างหุ้นส่วน(สามัญ)?|\s+/g, '');
export const sameCo = (a, b) => { const x = normCo(a), y = normCo(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };

/** รูปเดียวที่ใช้แทนยา: ของบริษัทที่มีของในช่องก่อน แล้วเลือกมุมหน้ากล่อง · ไม่มีรูป = null */
export function pickDrugImage(images = [], suppliers = []) {
  const own = images.filter(i => suppliers.some(s => sameCo(i.company, s)));
  return groupAlbums(own.length ? own : images)[0]?.images[0] ?? null;
}
