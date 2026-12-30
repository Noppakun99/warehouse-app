-- ส่งกลับแก้ไข (ลายเซ็นช่อง 2 · user อนุมัติแผน 30/12/2569 · ADR-0032 ข้อ 5.3)
-- หัวหน้าหน่วยเปิดหน้าเซ็นช่อง 2 แล้วกด "ส่งกลับแก้ไข" + เหตุผล (Edge Function requisition-sign action send_back)
--   ล้างเป็น NULL เมื่อผู้เบิกแก้ใบ หรือหัวหน้าเซ็นช่อง 2 · ไม่ใช่สถานะใบ: คลังเห็นป้ายเตือน แต่ยังทำงานต่อได้
-- nullable ทั้งหมด → โค้ดเก่าไม่กระทบ · รันซ้ำได้ · ต้องรันก่อน deploy function และก่อนขึ้นเว็บ
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS sent_back_at timestamptz;
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS sent_back_by text;
ALTER TABLE requisitions ADD COLUMN IF NOT EXISTS sent_back_reason text;
