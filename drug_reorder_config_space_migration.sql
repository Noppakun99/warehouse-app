-- drug_reorder_config: เพดานพื้นที่เก็บ จากชีท "ขนาดลัง" ของ ยอดคลังยา_69.xlsm (24/12/2569)
-- (docs/features/purchase-request.md · ADR-0030 amendment · memory purchase-ceiling-space)
--
-- ใช้ในการ์ด 7 "เสนอแจ้งซื้อรอบใหม่" (headReports.js spaceCeiling) — สูตรเดียวกับ ceiling() ใน pr.py
-- นำเข้าด้วย npm run import:reorder (อ่านชีท ขนาดลัง พร้อมชีทวิเคราะห์) · รหัสที่ไม่อยู่ในชีท ขนาดลัง = null (ไม่มีเพดาน)
-- แก้ทีละรายการในหน้าวิเคราะห์สั่งซื้อไม่แตะ 3 คอลัมน์นี้ — ตัวจริงคือชีท ขนาดลัง

ALTER TABLE drug_reorder_config
  ADD COLUMN IF NOT EXISTS space_unit  text,     -- หน่วยซื้อที่ชีทขนาดลังใช้ — ไม่ตรงหน่วยซื้อล่าสุดของยา = ไม่ใช้เพดาน (เทียบข้ามหน่วยไม่ได้)
  ADD COLUMN IF NOT EXISTS case_qty    numeric,  -- จำนวนต่อลัง (หน่วย space_unit)
  ADD COLUMN IF NOT EXISTS space_cases numeric;  -- พื้นที่เก็บ (ลัง)

COMMENT ON COLUMN drug_reorder_config.space_unit  IS 'หน่วยซื้อของชีทขนาดลัง (import:reorder)';
COMMENT ON COLUMN drug_reorder_config.case_qty    IS 'จำนวนต่อลัง — ชีทขนาดลัง';
COMMENT ON COLUMN drug_reorder_config.space_cases IS 'พื้นที่เก็บ (ลัง) — ชีทขนาดลัง · null = ไม่มีเพดานพื้นที่';
