-- drug_image: รูปยาในบัตรยา (DrugProfileModal) — 1 แถว = 1 รูป · ไฟล์อยู่ bucket drug-images
-- ผูกกับรหัสยา + ยี่ห้อในรูป เพราะรหัสเดียวเปลี่ยนบริษัทได้ (รูปต้องบอกยี่ห้อเสมอ)
-- ไม่มีข้อมูลบุคคล — anon key เข้าถึงได้ตาม ADR-0016
CREATE TABLE IF NOT EXISTS drug_image (
  id         bigserial PRIMARY KEY,
  drug_code  text NOT NULL,
  brand      text NOT NULL,
  company    text,
  path       text NOT NULL UNIQUE,      -- path ใน bucket drug-images
  sort       int  NOT NULL DEFAULT 0,
  source     text,                      -- ที่มา เช่น LINE OA 18/12/2569
  created_by text,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_drug_image_code ON drug_image (drug_code);
ALTER TABLE drug_image ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Allow public all" ON drug_image FOR ALL USING (true) WITH CHECK (true);

-- จำกัดชนิด/ขนาดไฟล์ที่ bucket · ไม่มี policy แก้/ลบ (ลบรูป = ลบแถวในตาราง)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('drug-images', 'drug-images', true, 2097152, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;
CREATE POLICY "drug images public read" ON storage.objects FOR SELECT USING (bucket_id = 'drug-images');
CREATE POLICY "drug images upload" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'drug-images');
