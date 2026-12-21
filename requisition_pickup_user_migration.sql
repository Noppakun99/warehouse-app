-- ส่งต่อการรับยาให้คนรับ (คิวข้อ 88 · user สั่ง 18/12/2569) — ต่อยอดผู้มารับยา (requisition_pickup_migration.sql)
-- ผู้เบิกเลือกคนรับจากบัญชีในแอป (ทุกหน่วยงาน) → คนรับกด "รับของแล้ว" → ผู้เบิกกด "ยืนยันรับยาถูกต้อง" = received
--   pickup_user_id      = app_users.id ของคนรับที่ผู้เบิกเลือก (ชื่อ/หน่วยงานเก็บใน pickup_name / pickup_department เดิม)
--   pickup_confirmed_at = เวลาที่คนรับกด "รับของแล้ว" (ว่าง = ยังรอคนรับ)
-- สถานะใบไม่เพิ่ม: ยังเป็น dispensed → received · nullable ทั้งหมด → โค้ดเก่าไม่กระทบ · รันก่อน deploy
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS pickup_user_id uuid;
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS pickup_confirmed_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_requisitions_pickup_user ON requisitions (pickup_user_id) WHERE pickup_user_id IS NOT NULL;
