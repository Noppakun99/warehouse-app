-- ผู้มารับยา (คนที่หิ้วของออกจากคลัง) แยกจาก received_by (คนที่กด "ได้รับยาแล้ว" = หน่วยงานตรวจของครบ)
-- เคส: คนห้องยา G มารับยาของห้องยา 1 (user สั่ง 18/12/2569 · ทาง ก.+ข.)
--   ข. คลังกด "บันทึกผู้มารับยา" ในหน้าใบเบิก (ขั้นจ่ายออกแล้ว / รับแล้ว) — แก้ค่าเดิมได้
--   ก. ผู้เบิกระบุ "มีคนอื่นมารับแทน" ในกล่องยืนยันรับยา — เฉพาะเมื่อคลังยังไม่บันทึก
-- nullable ทั้งหมด → โค้ดเก่าไม่กระทบ · รันก่อน deploy (fetchDeptOpenRequisitions เลือกคอลัมน์ระบุชื่อ)
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS pickup_name text;
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS pickup_department text;
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS pickup_recorded_by text;
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS pickup_at timestamptz;
