// ใบที่คลังพิมพ์เบิกแทนหน่วยงาน (user สั่ง 21/12/2569) — pure module · golden test รวมใน npm run test:reqsheet
// requisitions.created_by_name / created_by_department มีค่า = เจ้าหน้าที่สร้างใบแทน · ว่าง = หน่วยงานส่งเอง
// (requisition_on_behalf_migration.sql)
const txt = (v) => String(v ?? '').trim()

export const isOnBehalf = (req) => !!(txt(req?.created_by_name) || txt(req?.created_by_department))

// "คลังยา เบิกแทน IPD (ผู้ป่วยใน)"
export const onBehalfText = (req) =>
  isOnBehalf(req) ? `${txt(req.created_by_department) || 'คลังยา'} เบิกแทน ${txt(req.department) || '-'}` : ''

// บรรทัดเต็มบนใบพิมพ์/หัวใบ — เพิ่มชื่อคนพิมพ์
export const onBehalfLine = (req) =>
  isOnBehalf(req) ? [onBehalfText(req), txt(req.created_by_name) && `ผู้พิมพ์ ${txt(req.created_by_name)}`].filter(Boolean).join(' · ') : ''
