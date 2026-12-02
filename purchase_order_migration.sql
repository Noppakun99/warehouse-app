-- purchase_order: snapshot "ระบบติดตามการสั่งซื้อและตรวจรับยา" (Apps Script ของจัดซื้อ) — 1 แถวต่อ PO
-- (docs/features/po-view.md · CONTEXT.md §ระบบติดตามการสั่งซื้อ)
--
-- ระบบจัดซื้อเป็นตัวจริง — นำเข้าแบบแทนทั้งชุด (npm run import:po · po_match.py เรียกให้ท้ายรอบ) ห้ามแก้ในแอป
-- แอปอ่านจาก snapshot นี้ ไม่เรียก Apps Script ตรง: URL ของเว็บแอปเขียนลงระบบจัดซื้อได้โดยไม่ล็อกอิน → ห้ามฝังใน bundle
-- ระบบจัดซื้อไม่มีรายการยาราย PO — medicine_text = ข้อความชื่อยาที่จัดซื้อพิมพ์ (ตัดท้าย ไม่ครบ) ใช้ดูประกอบเท่านั้น
-- "มาครบไหม" = total_amount_vat เทียบ Σ receive_logs.total_price_vat ของเลข PO เดียวกัน (purchaseOrder.js)

CREATE TABLE IF NOT EXISTS purchase_order (
  po_number         text PRIMARY KEY,        -- ตามระบบจัดซื้อ เช่น 'PO 086.05/2570'
  po_key            text NOT NULL,           -- normalizePo → '86.05/2570' (= รูปแบบชีทรับยา) ใช้จับคู่ receive_logs.po_number
  company_name      text,
  item_category     text,                    -- ยา / เวชภัณฑ์ …
  medicine_text     text,                    -- Medicine_Name ที่จัดซื้อพิมพ์
  total_amount_vat  numeric,                 -- ยอด PO รวม VAT
  current_status    text,                    -- รอยามาส่ง / รอส่งทำชุดตรวจรับ / รอตรวจรับ / ตรวจรับเรียบร้อย / ส่งบัญชีแล้ว / ยกเลิก …
  po_request_date   date,
  po_issued_date    date,
  delivery_date     date,                    -- วันที่คลังบันทึก "ยามาส่ง" ในระบบจัดซื้อ
  tracker_bill      text,                    -- เลขบิลที่คลังบันทึกในระบบจัดซื้อ
  imported_at       timestamptz DEFAULT now(),
  imported_by       text
);

CREATE INDEX IF NOT EXISTS idx_purchase_order_key ON purchase_order (po_key);

-- RLS public (convention เดิม — ADR-0016: แอปอ่าน/เขียนผ่าน anon key) · ข้อมูลเป็นยอด PO/บริษัท ไม่มีข้อมูลบุคคล
ALTER TABLE purchase_order ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow public all" ON purchase_order FOR ALL USING (true) WITH CHECK (true);
